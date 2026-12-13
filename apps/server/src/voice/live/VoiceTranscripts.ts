// @effect-diagnostics nodeBuiltinImport:off - a private Markdown file per session in the state folder; its name hashes the session id with node:crypto.
/**
 * Saved transcripts of live voice sessions (1795 AC-06).
 *
 * When a session with at least one turn ends, its transcript goes to two places:
 * - a Markdown file, `<stateDir>/voice-transcripts/<YYYY-MM-DD-HHmm>-<surface>-<hash>.md`
 *   (folder 0700, file 0600, written to a temp file and renamed). The file is
 *   also rewritten while the session runs, at most every 2 s after a turn
 *   closes, so a server stop loses at most the open turn. Files older than 90
 *   days and beyond the newest 500 are removed at each save.
 * - one calm `system_notice` in Persi's chat, titled "Voice conversation
 *   (transcript, not instructions)", with the summary, the transcript cut to
 *   16 KB, and the file's path. It is committed with no effects, so it starts
 *   no agent run, under a command id derived from the session, so a second
 *   save is a no-op. It is attached only to Persi's latest finished run
 *   (completed, failed, interrupted or cancelled): while that run is still
 *   going, it tries again every 30 s for up to 30 minutes, then keeps the file
 *   only. Persi off, missing or never started, or a chat with no run: file only.
 *
 * Only text is stored, never audio. Logs carry counts and stages, never text.
 * A failure here never reaches the session: its end result and charge stand.
 */
import * as NodeCrypto from "node:crypto";
import * as NodeFSP from "node:fs/promises";
import * as NodePath from "node:path";
import {
  CommandId,
  type OrchestrationV2DomainEvent,
  type OrchestrationV2Run,
} from "@specweave-studio/contracts";
import { runRanAfter } from "@specweave-studio/shared/orchestrationV2ThreadError";
import * as Clock from "effect/Clock";
import * as Context from "effect/Context";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Semaphore from "effect/Semaphore";

import * as ServerConfig from "../../config.ts";
import { thisMachineLabel } from "../../environment/thisMachineLabel.ts";
import * as EventSink from "../../orchestration-v2/EventSink.ts";
import * as IdAllocator from "../../orchestration-v2/IdAllocator.ts";
import * as ProjectStore from "../../orchestration-v2/ProjectStore.ts";
import { ThreadManagementService } from "../../orchestration-v2/ThreadManagementService.ts";
import {
  TRANSCRIPT_TITLE,
  dateParts,
  renderFile,
  renderNotice,
  renderTranscript,
  type LiveTranscriptSnapshot,
} from "./liveTranscript.ts";
import { findPercy, type PercyTarget } from "./percyLink.ts";

export const TRANSCRIPT_DIR = "voice-transcripts";
export const KEEP_DAYS = 90;
export const KEEP_FILES = 500;
/** A running session's file is rewritten at most this often. */
export const PROGRESS_DEBOUNCE_MS = 2_000;
/** While Persi's latest run is still going, the notice waits this long between tries. */
export const NOTICE_RETRY_MS = 30_000;
/** After this long the notice is given up; the file stays. */
export const NOTICE_RETRY_LIMIT_MS = 30 * 60_000;
/** The notice's place in its run; 90-93 and 97-99 are other notices'. */
const NOTICE_ORDINAL = 95;
const FINISHED_KEPT = 64;
const DAY_MS = 24 * 60 * 60_000;
const FILE_NAME = /^\d{4}-\d{2}-\d{2}-\d{4}-[a-z]+-[0-9a-f]{8}\.md$/;
/** A write's temp file, `<transcript>.<pid>.tmp`, left behind by a failed write or a stop. */
const TEMP_NAME = /^\d{4}-\d{2}-\d{2}-\d{4}-[a-z]+-[0-9a-f]{8}\.md\.\d+\.tmp$/;
/** A temp file older than this is no write in progress: prune removes it. */
export const STALE_TEMP_MS = 10 * 60_000;

const TERMINAL: ReadonlySet<OrchestrationV2Run["status"]> = new Set([
  "completed",
  "failed",
  "interrupted",
  "cancelled",
]);

export interface VoiceTranscriptsShape {
  /** A turn closed in a running session: the file is rewritten, debounced. */
  readonly progress: (snapshot: LiveTranscriptSnapshot) => Effect.Effect<void>;
  /** The session ended: the file, then the notice. Never fails. */
  readonly save: (snapshot: LiveTranscriptSnapshot) => Effect.Effect<void>;
  /**
   * `save`, forked into this service's own scope: it outlives the session
   * that ended, and the notice's retries stop when the server shuts down.
   */
  readonly saveInBackground: (snapshot: LiveTranscriptSnapshot) => Effect.Effect<void>;
}

export class VoiceTranscripts extends Context.Service<VoiceTranscripts, VoiceTranscriptsShape>()(
  "specweave-studio/voice/live/VoiceTranscripts",
) {}

const sha256 = (text: string) => NodeCrypto.createHash("sha256").update(text, "utf8").digest("hex");

/** The session's short tag: in the file name and the notice's id, never the raw id. */
export const sessionTag = (sessionId: string) => sha256(sessionId).slice(0, 8);

export const transcriptFileName = (snapshot: LiveTranscriptSnapshot, timeZone?: string) =>
  `${dateParts(snapshot.meta.startedAt, timeZone).stamp}-${snapshot.meta.surface}-${sessionTag(snapshot.meta.sessionId)}.md`;

export const noticeCommandId = (sessionId: string) =>
  CommandId.make(`command:voice-transcript:${sha256(sessionId).slice(0, 24)}`);

/** The latest run that started: the queued and the rolled back never count. */
const latestStartedRun = (runs: ReadonlyArray<OrchestrationV2Run>) =>
  runs.reduce<OrchestrationV2Run | undefined>(
    (latest, run) =>
      run.status !== "queued" &&
      run.status !== "rolled_back" &&
      (latest === undefined || runRanAfter(run, latest))
        ? run
        : latest,
    undefined,
  );

/** The transcript folder on disk; tests that move the clock use an in-memory one. */
export interface TranscriptFiles {
  /** Folder 0700, file 0600, written to a temp file and renamed. False when it failed. */
  readonly write: (dir: string, path: string, text: string) => Effect.Effect<boolean>;
  /** How many files it removed; null when the folder could not be read. */
  readonly prune: (dir: string, now: number) => Effect.Effect<number | null>;
}

const writePrivate = (dir: string, path: string, text: string) =>
  Effect.tryPromise(async () => {
    await NodeFSP.mkdir(dir, { recursive: true, mode: 0o700 });
    await NodeFSP.chmod(dir, 0o700);
    const temp = `${path}.${process.pid}.tmp`;
    try {
      await NodeFSP.writeFile(temp, text, { mode: 0o600 });
      await NodeFSP.chmod(temp, 0o600);
      await NodeFSP.rename(temp, path);
    } catch (error) {
      // Never leave the text behind in a file prune would not count.
      await NodeFSP.rm(temp, { force: true }).catch(() => undefined);
      throw error;
    }
  }).pipe(
    Effect.as(true),
    Effect.orElseSucceed(() => false),
  );

/**
 * Removes transcripts older than `KEEP_DAYS` and beyond the newest `KEEP_FILES`,
 * and temp files a failed write or a stop left behind (not counted in the result).
 */
export const pruneTranscripts = (dir: string, now: number) =>
  Effect.tryPromise(async () => {
    const all = await NodeFSP.readdir(dir);
    await Promise.all(
      all
        .filter((name) => TEMP_NAME.test(name))
        .map(async (name) => {
          const path = NodePath.join(dir, name);
          const stat = await NodeFSP.stat(path).catch(() => null);
          if (stat !== null && now - stat.mtimeMs > STALE_TEMP_MS)
            await NodeFSP.rm(path, { force: true });
        }),
    );
    const names = all.filter((name) => FILE_NAME.test(name));
    const files = await Promise.all(
      names.map(async (name) => {
        const path = NodePath.join(dir, name);
        // Removed since the folder was read (another save's prune): nothing to count.
        const stat = await NodeFSP.stat(path).catch((error: NodeJS.ErrnoException) => {
          if (error.code === "ENOENT") return null;
          throw error;
        });
        return stat === null ? null : { path, modified: stat.mtimeMs };
      }),
    ).then((found) => found.filter((file) => file !== null));
    files.sort((a, b) => b.modified - a.modified);
    const removed = files.filter(
      (file, index) => index >= KEEP_FILES || now - file.modified > KEEP_DAYS * DAY_MS,
    );
    await Promise.all(removed.map((file) => NodeFSP.rm(file.path, { force: true })));
    return removed.length;
  }).pipe(Effect.orElseSucceed(() => null));

export const nodeTranscriptFiles: TranscriptFiles = {
  write: writePrivate,
  prune: pruneTranscripts,
};

type NoticeResult = "attached" | "busy" | "no-percy" | "no-run";

export const makeVoiceTranscripts = (options: {
  readonly stateDir: string;
  /** For tests; the machine's own zone otherwise. */
  readonly timeZone?: string;
  /** For tests; this machine's nickname or host label otherwise. */
  readonly machine?: Effect.Effect<string | undefined>;
  /** For tests; the real folder otherwise. */
  readonly files?: TranscriptFiles;
}) =>
  Effect.gen(function* () {
    // The services and settings this layer was built with; a save runs
    // detached from the session that asked for it.
    const context = yield* Effect.context<
      | EventSink.EventSinkV2
      | IdAllocator.IdAllocatorV2
      | ThreadManagementService
      | ProjectStore.ProjectStoreV2
    >();
    const eventSink = yield* EventSink.EventSinkV2;
    const ids = yield* IdAllocator.IdAllocatorV2;
    const threads = yield* ThreadManagementService;
    const scope = yield* Effect.scope;
    const dir = NodePath.join(options.stateDir, TRANSCRIPT_DIR);
    const files = options.files ?? nodeTranscriptFiles;
    const writes = yield* Semaphore.make(1);
    /** The newest unsaved snapshot per running session, while its write waits. */
    const pending = new Map<string, LiveTranscriptSnapshot>();
    const finished = new Set<string>();
    const machine = (options.machine ?? thisMachineLabel).pipe(
      Effect.provideContext(context),
      Effect.orElseSucceed(() => undefined),
    );

    const pathOf = (snapshot: LiveTranscriptSnapshot) =>
      NodePath.join(dir, transcriptFileName(snapshot, options.timeZone));

    const render = (snapshot: LiveTranscriptSnapshot) =>
      Effect.map(machine, (label) => {
        const renderOptions = { machine: label, timeZone: options.timeZone };
        const rendered = renderTranscript(snapshot, renderOptions);
        return {
          rendered,
          file: renderFile(rendered, snapshot, sessionTag(snapshot.meta.sessionId), renderOptions),
        };
      });

    const writeFile = (snapshot: LiveTranscriptSnapshot, path: string, text: string) =>
      writes.withPermits(1)(
        Effect.suspend(() =>
          // A running session's write never lands over its final one.
          snapshot.meta.endedBy === null && finished.has(snapshot.meta.sessionId)
            ? Effect.succeed(false)
            : files.write(dir, path, text),
        ),
      );

    const progress: VoiceTranscriptsShape["progress"] = (snapshot) =>
      Effect.suspend(() => {
        const key = snapshot.meta.sessionId;
        if (finished.has(key)) return Effect.void;
        const waiting = pending.has(key);
        pending.set(key, snapshot);
        if (waiting) return Effect.void;
        const flush = Effect.suspend(() => {
          const latest = pending.get(key);
          pending.delete(key);
          if (latest === undefined || finished.has(key)) return Effect.void;
          return render(latest).pipe(
            Effect.flatMap(({ file }) => writeFile(latest, pathOf(latest), file)),
            Effect.flatMap((written) =>
              written || finished.has(key)
                ? Effect.void
                : Effect.logWarning("voice.transcript.failed", { stage: "progress" }),
            ),
            Effect.catchCause(() =>
              Effect.logWarning("voice.transcript.failed", { stage: "progress" }),
            ),
          );
        });
        return Effect.forkIn(Effect.andThen(Effect.sleep(PROGRESS_DEBOUNCE_MS), flush), scope).pipe(
          Effect.asVoid,
        );
      });

    const commitNotice = (
      target: PercyTarget,
      run: OrchestrationV2Run,
      snapshot: LiveTranscriptSnapshot,
      message: string,
    ) =>
      Effect.gen(function* () {
        const now = yield* DateTime.now;
        const commandId = noticeCommandId(snapshot.meta.sessionId);
        const threadId = target.threadId;
        const event: OrchestrationV2DomainEvent = {
          id: yield* ids.allocate.event({ threadId, commandId }),
          type: "turn-item.updated",
          threadId,
          runId: run.id,
          providerInstanceId: run.providerInstanceId,
          occurredAt: now,
          ...(run.rootNodeId === null ? {} : { nodeId: run.rootNodeId }),
          payload: {
            id: ids.derive.runSignalTurnItem({
              runId: run.id,
              signal: `voice-transcript-${sessionTag(snapshot.meta.sessionId)}`,
            }),
            threadId,
            runId: run.id,
            nodeId: run.rootNodeId,
            providerThreadId: run.providerThreadId,
            providerTurnId: null,
            nativeItemRef: null,
            parentItemId: null,
            ordinal: run.ordinal * 100 + NOTICE_ORDINAL,
            status: "completed",
            title: TRANSCRIPT_TITLE,
            startedAt: now,
            completedAt: now,
            updatedAt: now,
            type: "system_notice",
            message,
          },
        };
        yield* eventSink.commitCommand({
          commandId,
          threadId,
          commandType: "voice.transcript.notice",
          acceptedAt: now,
          events: [event],
          // A note in the chat, not a message: nothing is sent to any agent.
          effects: [],
        });
      });

    const tryNotice = (snapshot: LiveTranscriptSnapshot, message: string) =>
      Effect.gen(function* () {
        const target = yield* findPercy.pipe(Effect.orElseSucceed(() => null));
        if (target === null) return "no-percy" as const;
        const { runs } = yield* threads.getProjectThreadRecords(target, ["runs"]);
        const run = latestStartedRun(runs);
        if (run === undefined) return "no-run" as const;
        // Never inside a turn still going: agents read that turn's items.
        if (!TERMINAL.has(run.status)) return "busy" as const;
        yield* commitNotice(target, run, snapshot, message);
        return "attached" as const;
      });

    const notice = (snapshot: LiveTranscriptSnapshot, message: string) =>
      Effect.gen(function* () {
        const giveUpAt = (yield* Clock.currentTimeMillis) + NOTICE_RETRY_LIMIT_MS;
        while (true) {
          const result: NoticeResult = yield* tryNotice(snapshot, message);
          if (result !== "busy") return result;
          if ((yield* Clock.currentTimeMillis) + NOTICE_RETRY_MS > giveUpAt) return "gave-up";
          yield* Effect.sleep(NOTICE_RETRY_MS);
        }
      });

    const save: VoiceTranscriptsShape["save"] = (snapshot) =>
      Effect.gen(function* () {
        const key = snapshot.meta.sessionId;
        finished.add(key);
        if (finished.size > FINISHED_KEPT) {
          const oldest = finished.values().next();
          if (oldest.done !== true) finished.delete(oldest.value);
        }
        pending.delete(key);
        const { rendered, file } = yield* render(snapshot);
        const path = pathOf(snapshot);
        const written = yield* writeFile(snapshot, path, file);
        if (!written) yield* Effect.logWarning("voice.transcript.failed", { stage: "file" });
        else if ((yield* files.prune(dir, yield* Clock.currentTimeMillis)) === null) {
          yield* Effect.logWarning("voice.transcript.failed", { stage: "prune" });
        }
        yield* Effect.logInfo("voice.transcript.saved", {
          turns: rendered.turns,
          characters: rendered.characters,
          file: written,
        });
        const result = yield* notice(snapshot, renderNotice(rendered, path)).pipe(
          Effect.catchCause(() =>
            Effect.as(Effect.logWarning("voice.transcript.failed", { stage: "notice" }), "failed"),
          ),
        );
        yield* Effect.logInfo("voice.transcript.notice", {
          attached: result === "attached",
          result,
        });
      }).pipe(
        Effect.provideContext(context),
        Effect.catchCause(() => Effect.logWarning("voice.transcript.failed", { stage: "save" })),
      );

    const saveInBackground: VoiceTranscriptsShape["saveInBackground"] = (snapshot) =>
      // Interruptible even when the caller is not (a session's end is one
      // uninterruptible step), so closing the scope stops a waiting retry.
      Effect.forkIn(Effect.interruptible(save(snapshot)), scope).pipe(Effect.asVoid);

    return VoiceTranscripts.of({ progress, save, saveInBackground });
  });

/** The server's transcripts, under `<stateDir>/voice-transcripts/`. */
export const layer = Layer.effect(
  VoiceTranscripts,
  Effect.flatMap(ServerConfig.ServerConfig, (config) =>
    makeVoiceTranscripts({ stateDir: config.stateDir }),
  ),
);
