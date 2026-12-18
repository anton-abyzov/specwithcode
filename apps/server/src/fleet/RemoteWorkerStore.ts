import {
  StudioFleetRemoteWorkerState,
  StudioFleetWorkerAccess,
} from "@specweave-studio/contracts/studioFleet";
import * as Context from "effect/Context";
import * as Crypto from "effect/Crypto";
import * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Path from "effect/Path";
import * as Schema from "effect/Schema";
import * as Semaphore from "effect/Semaphore";

import * as ServerConfig from "../config.ts";

/**
 * Workers a coordinator here started on another machine, kept so their
 * completions still reach the coordinator after either server restarts.
 *
 * A JSON file rather than SQLite on purpose: the desktop updater proves the
 * database byte-identical across an update, and a follower writing rows while
 * it runs would fail that proof. Rows are written only on state transitions.
 */
const FILE_NAME = "remote-workers.json";
const PRUNE_AFTER = Duration.days(30);

/**
 * Who started a worker: a thread here, or an MCP client signed in from
 * outside Persi. Only a thread is woken when its worker finishes; a
 * client follows its workers by reading and waiting on them.
 */
export const RemoteWorkerLauncher = Schema.Union([
  Schema.Struct({ kind: Schema.Literal("thread"), threadId: Schema.String }),
  Schema.Struct({
    kind: Schema.Literal("client"),
    /** The MCP client session (OAuth or static token) that launched it. */
    sessionId: Schema.String,
    label: Schema.String,
  }),
]);
export type RemoteWorkerLauncher = typeof RemoteWorkerLauncher.Type;

export const RemoteWorkerRecord = Schema.Struct({
  id: Schema.String,
  /** The launching thread; empty for a worker an MCP client launched. */
  callerThreadId: Schema.String,
  /** Rows written before clients could launch have none: their launcher is `callerThreadId`. */
  launchedBy: Schema.optionalKey(RemoteWorkerLauncher),
  /** The local project it was launched for; empty for a projectless (scratch) launch. */
  projectId: Schema.String,
  machineId: Schema.String,
  environmentId: Schema.String,
  remoteProjectId: Schema.NullOr(Schema.String),
  remoteThreadId: Schema.NullOr(Schema.String),
  title: Schema.String,
  launchStartedAt: Schema.String,
  followedRunId: Schema.NullOr(Schema.String),
  reportBack: Schema.Boolean,
  state: StudioFleetRemoteWorkerState,
  /** The remote thread's last status this server saw. */
  lastStatus: Schema.NullOr(Schema.String),
  deliveredRunIds: Schema.Array(Schema.String),
  /** The run whose wake this server last queued itself, so a lost one can be sent again. */
  lastWakeRunId: Schema.optionalKey(Schema.NullOr(Schema.String)),
  lostContactNotified: Schema.Boolean,
  lastError: Schema.NullOr(Schema.String),
  updatedAt: Schema.String,
  /**
   * A worker this server took on from the coordinator it replaced: that
   * machine's row and the epoch this server claimed for it.
   */
  adoptedFrom: Schema.optionalKey(
    Schema.Struct({ environmentId: Schema.String, rowId: Schema.String, epoch: Schema.Int }),
  ),
  /**
   * The worker's machine did not confirm this server as its coordinator, so
   * this server shows the worker but never steers or follows it.
   */
  readOnly: Schema.optionalKey(Schema.Boolean),
  /**
   * A thread here that was handed off, followed so its result still reaches
   * the thread that launched it. The row is that one delivery: `callerThreadId`
   * is where the result goes and never changes, while the machine and
   * `remoteThreadId` are where the work runs now and move with every further
   * handoff. `remoteThreadId` is the continuation, known before the takeover
   * is sent. See `handoffDelivery.ts` for what counts as the result.
   */
  handoff: Schema.optionalKey(
    Schema.Struct({
      /** The thread on this machine and the epoch of its handoff: the row's identity. */
      sourceThreadId: Schema.String,
      epoch: Schema.Int,
      /**
       * What the follower has not seen yet: the continuation itself (the
       * takeover may still be on its way), or a run in it to wait for (it
       * arrived idle, or its last run was stopped). Absent while a run is followed.
       */
      awaiting: Schema.optionalKey(Schema.Literals(["continuation", "run"])),
      /**
       * The run whose result is owed, by its id: the continuation's first run,
       * or the run that took its place after it was only stopped. Set once it is
       * seen; only its result, or that of the other machine's own continuation
       * of its failure, is delivered.
       */
      runId: Schema.optionalKey(Schema.String),
      /** A failed run whose continuation by the other machine is followed. */
      failedRunId: Schema.optionalKey(Schema.String),
      /** A failed run held back since then, in case the other machine continues it. */
      held: Schema.optionalKey(Schema.Struct({ runId: Schema.String, since: Schema.String })),
      /**
       * Runs older than the other machine lists at once were looked up to this
       * place in the thread, and none of them is the result.
       */
      scanFrom: Schema.optionalKey(Schema.Int),
      /** How many times the work was handed on from the machine first followed. */
      hops: Schema.optionalKey(Schema.Int),
      /**
       * The run that was the result, once the launcher has it. The handoff
       * then owes nothing: a later run there is someone's own message.
       */
      resultRunId: Schema.optionalKey(Schema.String),
      /**
       * The launcher was told the result: when, and under which run's key. One
       * handoff tells it once, under an id that is the row's: what the other
       * machine's continuation of a reported failure ends as is shown on the
       * card and sends no second message.
       */
      woke: Schema.optionalKey(Schema.Struct({ at: Schema.String, key: Schema.String })),
    }),
  ),
  /** The mode it was started with; rows written before this have none. */
  runtimeMode: Schema.optionalKey(StudioFleetWorkerAccess),
  /** The caller's own mode when the machine's worker grant lowered it to `runtimeMode`. */
  loweredFrom: Schema.optionalKey(StudioFleetWorkerAccess),
});
export type RemoteWorkerRecord = typeof RemoteWorkerRecord.Type;

/** Who launched the row's worker, for rows written before and after clients could. */
export const launcherOf = (row: RemoteWorkerRecord): RemoteWorkerLauncher =>
  row.launchedBy ?? { kind: "thread", threadId: row.callerThreadId };

export const sameLauncher = (left: RemoteWorkerLauncher, right: RemoteWorkerLauncher) =>
  left.kind === "thread"
    ? right.kind === "thread" && left.threadId === right.threadId
    : right.kind === "client" && left.sessionId === right.sessionId;

const StoreFile = Schema.Struct({
  version: Schema.Literal(1),
  workers: Schema.Array(RemoteWorkerRecord),
});
const StoreFileJson = Schema.fromJsonString(StoreFile);
const decodeStoreFile = Schema.decodeUnknownEffect(StoreFileJson);
const encodeStoreFile = Schema.encodeEffect(StoreFileJson);

export class RemoteWorkerStoreError extends Schema.TaggedError<RemoteWorkerStoreError>()(
  "RemoteWorkerStoreError",
  { operation: Schema.Literals(["read", "write"]), cause: Schema.Defect() },
) {
  override get message(): string {
    return `Could not ${this.operation} the remote worker records.`;
  }
}

export class RemoteWorkerStore extends Context.Service<
  RemoteWorkerStore,
  {
    readonly list: Effect.Effect<ReadonlyArray<RemoteWorkerRecord>, RemoteWorkerStoreError>;
    /** Applies `change` to the row with `id` (or inserts it when `change` returns one for undefined). */
    readonly modify: (
      id: string,
      change: (current: RemoteWorkerRecord | undefined) => RemoteWorkerRecord | undefined,
    ) => Effect.Effect<RemoteWorkerRecord | undefined, RemoteWorkerStoreError>;
    /** Drops settled rows untouched for 30 days. */
    readonly prune: (now: number) => Effect.Effect<number, RemoteWorkerStoreError>;
  }
>()("specweave-studio/fleet/RemoteWorkerStore") {}

const make = Effect.gen(function* () {
  const fileSystem = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;
  const crypto = yield* Crypto.Crypto;
  const config = yield* ServerConfig.ServerConfig;
  const filePath = path.join(config.stateDir, FILE_NAME);
  const lock = yield* Semaphore.make(1);

  // The app polls this per project; an unchanged file is not read or decoded again.
  let decoded: {
    readonly stamp: string;
    readonly workers: ReadonlyArray<RemoteWorkerRecord>;
  } | null = null;
  const read = Effect.gen(function* () {
    const exists = yield* fileSystem.exists(filePath);
    if (!exists) return [] as ReadonlyArray<RemoteWorkerRecord>;
    const info = yield* fileSystem.stat(filePath);
    const stamp = `${Option.getOrNull(info.mtime)?.getTime()}:${info.size}`;
    if (decoded?.stamp === stamp) return decoded.workers;
    const text = yield* fileSystem.readFileString(filePath);
    const workers = (yield* decodeStoreFile(text)).workers;
    decoded = { stamp, workers };
    return workers;
  }).pipe(Effect.mapError((cause) => new RemoteWorkerStoreError({ operation: "read", cause })));

  const write = (workers: ReadonlyArray<RemoteWorkerRecord>) =>
    Effect.gen(function* () {
      const text = yield* encodeStoreFile({ version: 1, workers });
      const temporary = `${filePath}.${(yield* crypto.randomUUIDv4).slice(0, 8)}.tmp`;
      yield* Effect.scoped(
        Effect.gen(function* () {
          const file = yield* fileSystem.open(temporary, { flag: "w", mode: 0o600 });
          yield* file.writeAll(new TextEncoder().encode(text));
          yield* file.sync;
        }),
      );
      yield* fileSystem.chmod(temporary, 0o600);
      yield* fileSystem.rename(temporary, filePath);
    }).pipe(Effect.mapError((cause) => new RemoteWorkerStoreError({ operation: "write", cause })));

  const list: RemoteWorkerStore["Service"]["list"] = lock.withPermit(read);

  const modify: RemoteWorkerStore["Service"]["modify"] = (id, change) =>
    lock.withPermit(
      Effect.gen(function* () {
        const workers = yield* read;
        const index = workers.findIndex((worker) => worker.id === id);
        const next = change(index === -1 ? undefined : workers[index]);
        if (next === undefined) return index === -1 ? undefined : workers[index];
        const updated =
          index === -1
            ? [...workers, next]
            : workers.map((worker, position) => (position === index ? next : worker));
        yield* write(updated);
        return next;
      }),
    );

  const prune: RemoteWorkerStore["Service"]["prune"] = (now) =>
    lock.withPermit(
      Effect.gen(function* () {
        const workers = yield* read;
        const kept = workers.filter(
          (worker) =>
            !["idle", "stopped", "disposed", "launch_unknown", "paused_auth"].includes(
              worker.state,
            ) || now - Date.parse(worker.updatedAt) < Duration.toMillis(PRUNE_AFTER),
        );
        if (kept.length !== workers.length) yield* write(kept);
        return workers.length - kept.length;
      }),
    );

  return RemoteWorkerStore.of({ list, modify, prune });
});

export const layer = Layer.effect(RemoteWorkerStore, make);
