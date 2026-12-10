/**
 * The hourly prune of pre-update database copies (increment 1767).
 *
 * Each update copies the state database to `<home>/backups/pre-*` and prunes
 * the older copies itself. On one Mac that prune stopped for five days over a
 * single receipt and nothing said so: six copies, 91 GB. The storage sweep now
 * runs this release's own `state_backup_prune.py --prune` (shipped beside
 * `bin.mjs` in `studio-updater/`) once an hour, and logs what it removed, each
 * copy it left alone because it could not classify it, and why a pass that
 * removed nothing stopped.
 *
 * The script decides everything: which copies a rollback still needs, the two
 * newest, the one-hour guard, the installation lock. Nothing here names a path.
 */
import { HostProcessPlatform } from "@specweave-studio/shared/hostProcess";
import * as Clock from "effect/Clock";
import * as Context from "effect/Context";
import * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Path from "effect/Path";
import * as Result from "effect/Result";
import * as Schema from "effect/Schema";
import * as NodeOS from "node:os";

import { BACKUP_PRUNE_FILES } from "../../../../scripts/lib/studio-backup-prune.ts";
import { DISK_ROOM_FILES } from "../../../../scripts/lib/studio-disk-room.ts";
import { MAC_SERVICE_UPDATER_FILES } from "../../../../scripts/lib/studio-service-updater.ts";
import * as ServerConfig from "../config.ts";
import { agentIdentityOf } from "../fleet/fleetUpdate.ts";
import { trustedHelperFiles } from "../managedUpdates/ManagedUpdatesService.ts";
import * as ProcessRunner from "../processRunner.ts";

/** What `state_backup_prune.py --prune` prints. */
export const BackupPruneResult = Schema.Struct({
  removed: Schema.Array(Schema.String),
  kept: Schema.Array(Schema.String),
  skipped: Schema.Array(
    Schema.Struct({
      name: Schema.String,
      reason: Schema.String,
      receipt: Schema.optional(Schema.String),
    }),
  ),
  error: Schema.NullOr(Schema.String),
  busy: Schema.Boolean,
  removableBytes: Schema.Number,
  keptBytes: Schema.Number,
  plan: Schema.Boolean,
});
export type BackupPruneResult = typeof BackupPruneResult.Type;

export class BackupRetention extends Context.Service<
  BackupRetention,
  {
    /** What a prune would remove now. Deletes nothing; null when it cannot run here. */
    readonly plan: Effect.Effect<BackupPruneResult | null>;
    /** Prunes now and logs the result; null when it cannot run here. */
    readonly prune: Effect.Effect<BackupPruneResult | null>;
    /** `prune`, at most once per `BACKUP_PRUNE_EVERY`: the storage sweep's call. */
    readonly pruneWhenDue: Effect.Effect<void>;
  }
>()("specweave-studio/homeUsage/backupRetention") {}

export interface BackupRetentionDeps {
  /** The identity whose held copies the script keeps, as the update agent names this machine. */
  readonly identity: string | null;
  /** This release's state_backup_prune.py, or null when it has none. */
  readonly script: Effect.Effect<string | null>;
  readonly run: ProcessRunner.ProcessRunner["Service"]["run"];
}

export const BACKUP_PRUNE_EVERY = Duration.minutes(55);
/** Deleting a 15 GB copy took 15 to 18 s on one Mac; four of them fit well inside this. */
export const BACKUP_PRUNE_TIMEOUT = Duration.minutes(5);
/** The identities the script takes (installation_descriptor.validate_identity). */
const PRUNE_IDENTITY = /^[a-z0-9](?:[a-z0-9-]{0,62}[a-z0-9])?$/;
/** Folder names in the app home that are never an identity (its RESERVED_IDENTITIES, and stage). */
const RESERVED = new Set([
  "backups",
  "install",
  "userdata",
  "dev",
  "caches",
  "runtime",
  "worktrees",
  "stage",
]);

/**
 * The identity whose copies this service may prune: the folder above its state
 * dir, only when that folder sits directly in the user's app home. The script
 * prunes `~/.specwithcode/backups` whatever base folder the service runs from,
 * so a service started with another base folder (a test, a sandbox, the desktop
 * app) gets none.
 */
export const pruneIdentityOf = (input: {
  readonly stateDir: string;
  readonly userHome: string;
  readonly path: Path.Path;
}): string | null => {
  const { path } = input;
  const identityHome = path.dirname(input.stateDir);
  const identity = agentIdentityOf(path, input.stateDir);
  const appHomes = [".specwithcode", ".specweave-studio"].map((name) =>
    path.join(input.userHome, name),
  );
  if (identity === null || !PRUNE_IDENTITY.test(identity) || RESERVED.has(identity)) return null;
  return appHomes.includes(path.dirname(identityHome)) ? identity : null;
};
const decodeResult = Schema.decodeOption(Schema.fromJsonString(BackupPruneResult));

export const makeBackupRetention = (deps: BackupRetentionDeps): BackupRetention["Service"] => {
  const run = (plan: boolean) =>
    Effect.gen(function* () {
      const script = yield* deps.script;
      if (script === null || deps.identity === null || !PRUNE_IDENTITY.test(deps.identity))
        return null;
      const output = yield* deps
        .run({
          command: "/usr/bin/python3",
          args: [
            "-B",
            "-E",
            "-s",
            script,
            "--prune",
            ...(plan ? ["--plan"] : []),
            "--identity",
            deps.identity,
          ],
          timeout: BACKUP_PRUNE_TIMEOUT,
          maxOutputBytes: 256 * 1024,
          outputMode: "error",
        })
        .pipe(Effect.result);
      if (Result.isFailure(output)) {
        yield* Effect.logWarning("database backup prune could not run", {
          error: output.failure._tag,
        });
        return null;
      }
      const parsed = decodeResult(output.success.stdout.trim().split("\n").at(-1) ?? "");
      if (Option.isNone(parsed)) {
        yield* Effect.logWarning("database backup prune gave no result", {
          code: output.success.code,
          timedOut: output.success.timedOut,
          stderr: output.success.stderr.slice(-2000),
        });
        return null;
      }
      return parsed.value;
    });
  const prune = Effect.gen(function* () {
    const result = yield* run(false);
    if (result === null) return null;
    if (result.busy) {
      yield* Effect.logInfo("database backup prune skipped: an install or update is running");
      return result;
    }
    // A pass that stopped removed nothing at all: never silent again.
    if (result.error !== null)
      yield* Effect.logWarning("database backup prune stopped", {
        reason: result.error,
        kept: result.kept,
      });
    for (const entry of result.skipped)
      yield* Effect.logWarning("database backup prune left a copy it could not classify", entry);
    if (result.removed.length > 0)
      yield* Effect.logInfo("database backup prune removed old copies", {
        removed: result.removed,
        bytes: result.removableBytes,
        kept: result.kept,
      });
    return result;
  });
  let lastRunAt = Number.NEGATIVE_INFINITY;
  const pruneWhenDue = Effect.gen(function* () {
    const now = yield* Clock.currentTimeMillis;
    if (now - lastRunAt < Duration.toMillis(BACKUP_PRUNE_EVERY)) return;
    lastRunAt = now;
    yield* prune;
  });
  return BackupRetention.of({ plan: run(true), prune, pruneWhenDue });
};

/**
 * This release's own state_backup_prune.py, beside the entry point in
 * `studio-updater/`, when it and every helper it ships with pass the managed
 * helper checks. Only a non-root macOS or Linux service.
 */
export const resolveBackupPruneHelper = (input: { uid: number; entry: string; platform: string }) =>
  Effect.gen(function* () {
    if ((input.platform !== "darwin" && input.platform !== "linux") || input.uid <= 0) return null;
    const path = yield* Path.Path;
    if (!path.isAbsolute(input.entry)) return null;
    const candidate = path.join(
      path.dirname(input.entry),
      "studio-updater",
      "state_backup_prune.py",
    );
    const valid = yield* trustedHelperFiles({
      candidate,
      names: [...BACKUP_PRUNE_FILES, ...DISK_ROOM_FILES, ...MAC_SERVICE_UPDATER_FILES],
      uid: input.uid,
    });
    return valid ? candidate : null;
  });

/** The live service: this release's script, run as this machine's identity. */
export const layer = Layer.effect(
  BackupRetention,
  Effect.gen(function* () {
    const config = yield* ServerConfig.ServerConfig;
    const runner = yield* ProcessRunner.ProcessRunner;
    const path = yield* Path.Path;
    const platform = yield* HostProcessPlatform;
    const helperContext = yield* Effect.context<FileSystem.FileSystem | Path.Path>();
    return makeBackupRetention({
      identity: pruneIdentityOf({ stateDir: config.stateDir, userHome: NodeOS.homedir(), path }),
      // Resolved on each call: an update can replace the release's files while this runs.
      script: Effect.gen(function* () {
        const owner = yield* Effect.try({ try: () => NodeOS.userInfo(), catch: () => null });
        return yield* resolveBackupPruneHelper({
          uid: owner.uid,
          entry: process.argv[1] ?? "",
          platform,
        });
      }).pipe(
        Effect.provide(helperContext),
        Effect.orElseSucceed(() => null),
      ),
      run: runner.run,
    });
  }),
);
