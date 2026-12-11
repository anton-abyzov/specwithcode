/**
 * The frozen copies behind Slack send cards (1769). Proposing a message stores
 * the exact text, channel, thread and workspace under a digest; the card names
 * that digest, and a send posts only the stored copy, once. An exclusive
 * single-use marker (`ServerSecretStore.create`) is the barrier: it is created
 * before the post and never removed, so a second send of the same copy, a
 * crash mid-request or a second process can never post it again.
 *
 * Modelled on `GmailSendApproval.ts`. Copies expire after two days and are
 * dropped when their card closes without Send (`mcp/toolkits/slack/sendApproval.ts`).
 *
 * @module SlackSendApproval
 */
// @effect-diagnostics-next-line nodeBuiltinImport:off - pure content digests, never credentials in output.
import * as NodeCrypto from "node:crypto";
import { SLACK_MESSAGE_MAX_CHARS, SlackError } from "@specweave-studio/contracts";
import * as Clock from "effect/Clock";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import * as Semaphore from "effect/Semaphore";

import * as ServerSecretStore from "../../auth/ServerSecretStore.ts";

const fail = (detail: string) => new SlackError({ detail });
const encoder = new TextEncoder();
const decoder = new TextDecoder("utf-8", { fatal: true, ignoreBOM: true });
const DAY = 86_400_000;

const Snapshot = Schema.Struct({
  projectId: Schema.String,
  /** The Persi thread the card is in. */
  threadId: Schema.String,
  teamId: Schema.String,
  channelId: Schema.String,
  channelName: Schema.NullOr(Schema.String),
  /** The Slack thread to reply in; null posts to the channel. */
  threadTs: Schema.NullOr(Schema.String),
  text: Schema.String,
  expiresAt: Schema.Number,
});
export type SlackSendSnapshot = typeof Snapshot.Type;
/** What a proposal freezes, apart from where it was proposed and when it expires. */
export type SlackSendSource = Omit<SlackSendSnapshot, "projectId" | "threadId" | "expiresAt">;
type SlackSendPreview = SlackSendSource & { readonly snapshotId: string };

const SnapshotIndexEntry = Schema.Struct({
  id: Schema.String,
  teamId: Schema.String,
  expiresAt: Schema.Number,
});
type SnapshotIndexEntry = typeof SnapshotIndexEntry.Type;
const SnapshotIndex = Schema.Struct({ entries: Schema.Array(SnapshotIndexEntry) });

const decodeSnapshot = Schema.decodeUnknownSync(Schema.fromJsonString(Snapshot));
const decodeSnapshotIndex = Schema.decodeUnknownSync(Schema.fromJsonString(SnapshotIndex));
const encode = (value: unknown) => encoder.encode(JSON.stringify(value));
const digest = (value: SlackSendSnapshot) =>
  NodeCrypto.createHash("sha256")
    .update(JSON.stringify(value, Object.keys(value).sort()))
    .digest("hex");

const SNAPSHOT_ID = /^[a-f0-9]{64}$/u;
const SNAPSHOT_INDEX_NAME = "slack-approval-index-v1";
const snapshotName = (id: string) => `slack-approval-v1-${id}`;
/** A copy's file in the secret store's folder. */
const SNAPSHOT_FILE = /^slack-approval-v1-([a-f0-9]{64})\.bin$/u;
/**
 * One marker per frozen copy. Keyed by the copy's digest, which includes its
 * expiry day, so the same words can be proposed again on a later day.
 */
const attemptName = (snapshotId: string) => `slack-attempt-v1-${snapshotId}`;

/**
 * Characters that hide or reorder what the card shows: controls other than
 * line breaks and tabs, and the direction overrides and isolates (as Gmail's
 * check). Joiners and direction marks stay: emoji and scripts need them.
 */
const HIDDEN_CHARACTERS =
  // eslint-disable-next-line no-control-regex -- the guard exists to reject invisible control characters.
  /[\x00-\x08\x0b\x0c\x0e-\x1f\x7f\u202a-\u202e\u2066-\u2069]/u;

/** Why `text` cannot be sent as a plain-text Slack message, or null when it can. */
export function slackSendTextProblem(text: string): string | null {
  if (text.trim() === "") return "The message is empty.";
  if (text.length > SLACK_MESSAGE_MAX_CHARS) {
    return `A Slack message here is at most ${SLACK_MESSAGE_MAX_CHARS} characters.`;
  }
  if (text.includes("\r")) {
    return "Send plain text without carriage returns; use plain line breaks.";
  }
  if (HIDDEN_CHARACTERS.test(text)) {
    return "Send plain text only: the message holds control or direction-override characters that would hide or reorder what the card shows.";
  }
  return null;
}

export class SlackSendApproval extends Context.Service<
  SlackSendApproval,
  {
    /** Freezes a copy for the card in `threadId`; the same copy gets the same id. */
    readonly prepare: (
      projectId: string,
      threadId: string,
      source: SlackSendSource,
    ) => Effect.Effect<SlackSendPreview, SlackError>;
    /**
     * Posts the frozen copy once. `check` runs every refusable check (the
     * workspace and channel as they are now) before the single-use marker, so
     * a refusal leaves the copy sendable; `send` runs only after the marker.
     */
    readonly consume: <A>(
      projectId: string,
      threadId: string,
      snapshotId: string,
      check: (snapshot: SlackSendSnapshot) => Effect.Effect<void, SlackError>,
      send: (snapshot: SlackSendSnapshot) => Effect.Effect<A, SlackError>,
    ) => Effect.Effect<A, SlackError>;
    readonly discard: (snapshotId: string) => Effect.Effect<void>;
    readonly purgeExpired: (now?: number) => Effect.Effect<void>;
    /** Drops every copy for a workspace, as when it is removed from this machine. */
    readonly purgeWorkspace: (teamId: string) => Effect.Effect<void>;
  }
>()("specweave-studio/integrations/slack/SlackSendApproval") {}

const make = Effect.gen(function* () {
  const secrets = yield* ServerSecretStore.ServerSecretStore;
  const maybeFs = yield* Effect.serviceOption(FileSystem.FileSystem);
  const indexLock = Semaphore.makeUnsafe(1);
  /** Set once every copy found on disk is in the index; checked again after each restart. */
  let reconciledDisk = false;
  const storeError = () =>
    fail("The stored copy of the Slack message could not be verified. Nothing was posted.");
  const readIndex = secrets.get(SNAPSHOT_INDEX_NAME).pipe(
    Effect.map((stored): ReadonlyArray<SnapshotIndexEntry> => {
      if (Option.isNone(stored)) return [];
      try {
        return decodeSnapshotIndex(decoder.decode(stored.value)).entries;
      } catch {
        return [];
      }
    }),
    Effect.orElseSucceed((): ReadonlyArray<SnapshotIndexEntry> => []),
  );
  const writeIndex = (entries: ReadonlyArray<SnapshotIndexEntry>) =>
    entries.length === 0
      ? secrets.remove(SNAPSHOT_INDEX_NAME).pipe(Effect.mapError(storeError))
      : secrets.set(SNAPSHOT_INDEX_NAME, encode({ entries })).pipe(Effect.mapError(storeError));
  const tryRemoveSnapshot = (id: string) =>
    secrets.remove(snapshotName(id)).pipe(
      Effect.as(true),
      Effect.catch(() => Effect.succeed(false)),
    );
  /**
   * Adds copies on disk that the index does not name (a lost or corrupt index,
   * a crash between the two writes), so sweeps and purges still find them. As
   * `GmailSendApproval.ts`; a copy that cannot be read is treated as expired.
   */
  const reconcileUnindexedUnlocked = (
    entries: ReadonlyArray<SnapshotIndexEntry>,
  ): Effect.Effect<ReadonlyArray<SnapshotIndexEntry>> =>
    Effect.gen(function* () {
      if (reconciledDisk || secrets.directory === undefined || Option.isNone(maybeFs)) {
        return entries;
      }
      const directory = yield* maybeFs.value.readDirectory(secrets.directory).pipe(Effect.option);
      if (Option.isNone(directory)) return entries;
      const known = new Set(entries.map((entry) => entry.id));
      const discovered: Array<SnapshotIndexEntry> = [];
      let hadError = false;
      for (const file of directory.value) {
        const match = SNAPSHOT_FILE.exec(file);
        if (match === null) continue;
        const id = match[1]!;
        if (known.has(id)) continue;
        const stored = yield* secrets.get(snapshotName(id)).pipe(Effect.option);
        if (Option.isNone(stored)) {
          hadError = true;
          continue;
        }
        if (Option.isNone(stored.value)) continue;
        try {
          const snapshot = decodeSnapshot(decoder.decode(stored.value.value));
          discovered.push({ id, teamId: snapshot.teamId, expiresAt: snapshot.expiresAt });
        } catch {
          discovered.push({ id, teamId: "", expiresAt: 0 });
        }
      }
      if (discovered.length === 0) {
        if (!hadError) reconciledDisk = true;
        return entries;
      }
      const merged = [...entries, ...discovered];
      const wrote = yield* writeIndex(merged).pipe(
        Effect.as(true),
        Effect.catch(() => Effect.succeed(false)),
      );
      if (wrote && !hadError) reconciledDisk = true;
      return merged;
    });
  /** Removes the matching copies; an entry whose file could not be removed stays for a later sweep. */
  const removeWhereUnlocked = (matches: (entry: SnapshotIndexEntry) => boolean) =>
    Effect.gen(function* () {
      const entries = yield* reconcileUnindexedUnlocked(yield* readIndex);
      const removedIds = new Set<string>();
      for (const entry of entries.filter(matches)) {
        if (yield* tryRemoveSnapshot(entry.id)) removedIds.add(entry.id);
      }
      if (removedIds.size > 0) {
        yield* writeIndex(entries.filter((entry) => !removedIds.has(entry.id))).pipe(Effect.ignore);
      }
    });
  const purgeExpiredUnlocked = (providedNow?: number) =>
    Effect.gen(function* () {
      const now = providedNow ?? (yield* Clock.currentTimeMillis);
      yield* removeWhereUnlocked((entry) => entry.expiresAt <= now);
    });
  const purgeExpired: SlackSendApproval["Service"]["purgeExpired"] = (providedNow) =>
    indexLock.withPermits(1)(purgeExpiredUnlocked(providedNow));
  const purgeWorkspace: SlackSendApproval["Service"]["purgeWorkspace"] = (teamId) =>
    indexLock.withPermits(1)(removeWhereUnlocked((entry) => entry.teamId === teamId));
  const discard: SlackSendApproval["Service"]["discard"] = (snapshotId) =>
    indexLock.withPermits(1)(
      Effect.gen(function* () {
        if (!SNAPSHOT_ID.test(snapshotId)) return;
        // The file goes whatever the index says: a lost index must not keep the copy.
        if (!(yield* tryRemoveSnapshot(snapshotId))) return;
        const entries = yield* readIndex;
        const next = entries.filter((entry) => entry.id !== snapshotId);
        if (next.length !== entries.length) yield* writeIndex(next).pipe(Effect.ignore);
      }),
    );
  // Expired copies left by a stopped server go at start, without waiting for a proposal.
  yield* purgeExpired().pipe(Effect.ignore);

  const prepare: SlackSendApproval["Service"]["prepare"] = (projectId, threadId, source) =>
    indexLock.withPermits(1)(
      Effect.gen(function* () {
        const problem = slackSendTextProblem(source.text);
        if (problem !== null) return yield* fail(problem);
        const now = yield* Clock.currentTimeMillis;
        yield* purgeExpiredUnlocked(now);
        const snapshot: SlackSendSnapshot = {
          projectId,
          threadId,
          teamId: source.teamId,
          channelId: source.channelId,
          channelName: source.channelName,
          threadTs: source.threadTs,
          text: source.text,
          expiresAt: (Math.floor(now / DAY) + 2) * DAY,
        };
        const snapshotId = digest(snapshot);
        const attempted = yield* secrets
          .get(attemptName(snapshotId))
          .pipe(Effect.mapError(storeError));
        if (Option.isSome(attempted)) {
          return yield* fail(
            "This exact message was already sent from this thread, or its send was attempted. Check the channel in Slack before anything else.",
          );
        }
        // The same proposal writes the same bytes, so a retry is harmless.
        yield* secrets
          .set(snapshotName(snapshotId), encode(snapshot))
          .pipe(Effect.mapError(storeError));
        const entries = yield* readIndex;
        if (!entries.some((entry) => entry.id === snapshotId)) {
          yield* writeIndex([
            ...entries,
            { id: snapshotId, teamId: snapshot.teamId, expiresAt: snapshot.expiresAt },
          ]).pipe(
            Effect.tapError(() => secrets.remove(snapshotName(snapshotId)).pipe(Effect.ignore)),
          );
        }
        return {
          teamId: snapshot.teamId,
          channelId: snapshot.channelId,
          channelName: snapshot.channelName,
          threadTs: snapshot.threadTs,
          text: snapshot.text,
          snapshotId,
        };
      }),
    );

  const consume: SlackSendApproval["Service"]["consume"] = (
    projectId,
    threadId,
    snapshotId,
    check,
    send,
  ) =>
    Effect.gen(function* () {
      if (!SNAPSHOT_ID.test(snapshotId)) {
        return yield* fail("Show a new card; this approval has no frozen copy of the message.");
      }
      yield* purgeExpired().pipe(Effect.ignore);
      const stored = yield* secrets.get(snapshotName(snapshotId)).pipe(Effect.mapError(storeError));
      if (Option.isNone(stored)) {
        return yield* fail(
          "The approved copy is gone: it was sent, expired or its card closed. Nothing was posted. Show a new card.",
        );
      }
      const snapshot = yield* Effect.try({
        try: () => decodeSnapshot(decoder.decode(stored.value)),
        catch: storeError,
      });
      const now = yield* Clock.currentTimeMillis;
      if (
        digest(snapshot) !== snapshotId ||
        snapshot.projectId !== projectId ||
        snapshot.threadId !== threadId ||
        snapshot.expiresAt <= now
      ) {
        return yield* fail(
          "This approval is stale or belongs to another thread or project. Nothing was posted. Show a new card.",
        );
      }
      const problem = slackSendTextProblem(snapshot.text);
      if (problem !== null) return yield* fail(problem);
      yield* check(snapshot);
      // The exclusive create is the send barrier. Never remove or retry it, after a crash,
      // a lost response, a failed record update or a second process on the same store.
      yield* secrets
        .create(attemptName(snapshotId), encode({ state: "sending", at: now }))
        .pipe(
          Effect.mapError(() =>
            fail(
              "This approved message already has a send attempt, or its record could not be created. Check the channel in Slack; do not retry.",
            ),
          ),
        );
      yield* discard(snapshotId);
      return yield* send(snapshot).pipe(
        Effect.tap(() =>
          secrets
            .set(attemptName(snapshotId), encode({ state: "sent", at: now }))
            .pipe(Effect.ignore),
        ),
        Effect.catch((error) =>
          secrets.set(attemptName(snapshotId), encode({ state: "ambiguous", at: now })).pipe(
            Effect.ignore,
            Effect.flatMap(() =>
              Effect.fail(
                fail(
                  `Slack did not confirm the post. It may have been posted; check the channel in Slack before anything else, and do not send it again. ${error.detail}`,
                ),
              ),
            ),
          ),
        ),
      );
    });

  return SlackSendApproval.of({ prepare, consume, discard, purgeExpired, purgeWorkspace });
});

export const layer = Layer.effect(SlackSendApproval, make);
