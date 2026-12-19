import { PortSchema } from "@specweave-studio/contracts";
import {
  isProcessExiting,
  readProcessState,
  type ProcessStateReader,
} from "@specweave-studio/shared/processExitState";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";

import packageJson from "../package.json" with { type: "json" };
import { writeFileStringAtomically } from "./atomicWrite.ts";
import type * as ServerConfig from "./config.ts";
import { formatHostForUrl, isWildcardHost } from "./startupAccess.ts";

export const PersistedServerRuntimeState = Schema.Struct({
  // Schema version of this file, not the server build. See `serverVersion`.
  version: Schema.Literal(1),
  pid: Schema.Int,
  host: Schema.optional(Schema.String),
  port: Schema.Int,
  origin: Schema.String,
  // Present when the server fronts a dev web server (VITE_DEV_SERVER_URL).
  // Dev is single-origin: browsers must pair through this URL, not `origin`.
  devUrl: Schema.optional(Schema.String),
  startedAt: Schema.String,
  /**
   * Set when the boot-service launcher supervises this server. Lets a CLI
   * tell a service-managed server apart from one started by hand, which is
   * the difference between "restart the service" and "stop your terminal".
   */
  serviceManaged: Schema.optional(Schema.Boolean),
  /**
   * The server build that wrote this record. `specweave-studio triage`
   * reports it because the CLI that runs triage can be a different build.
   * Missing on records written by older servers.
   */
  serverVersion: Schema.optional(Schema.String),
});
export type PersistedServerRuntimeState = typeof PersistedServerRuntimeState.Type;

export class ServerRuntimeStateError extends Schema.TaggedError<ServerRuntimeStateError>()(
  "ServerRuntimeStateError",
  {
    operation: Schema.Literals(["persist", "read", "decode", "clear"]),
    statePath: Schema.String,
    cause: Schema.Defect(),
  },
) {
  override get message(): string {
    return `Failed to ${this.operation} server runtime state at ${this.statePath}.`;
  }
}

const decodePersistedServerRuntimeState = Schema.decodeUnknownEffect(
  Schema.fromJsonString(PersistedServerRuntimeState),
);

const runtimeOriginForConfig = (
  config: Pick<ServerConfig.ServerConfig["Service"], "host">,
  port: number,
): PersistedServerRuntimeState["origin"] => {
  const hostname =
    config.host && !isWildcardHost(config.host) ? formatHostForUrl(config.host) : "127.0.0.1";
  return `http://${hostname}:${port}`;
};

export const makePersistedServerRuntimeState = (input: {
  readonly config: Pick<ServerConfig.ServerConfig["Service"], "host" | "devUrl">;
  readonly port: number;
  readonly serviceManaged?: boolean;
}): Effect.Effect<PersistedServerRuntimeState> =>
  Effect.map(DateTime.now, (now) => ({
    version: 1,
    pid: process.pid,
    ...(input.config.host ? { host: input.config.host } : {}),
    port: input.port,
    origin: runtimeOriginForConfig(input.config, input.port),
    ...(input.config.devUrl ? { devUrl: input.config.devUrl.toString() } : {}),
    startedAt: DateTime.formatIso(now),
    ...(input.serviceManaged ? { serviceManaged: true } : {}),
    serverVersion: packageJson.version,
  }));

export const persistServerRuntimeState = (input: {
  readonly path: string;
  readonly state: PersistedServerRuntimeState;
}) =>
  writeFileStringAtomically({
    filePath: input.path,
    contents: `${JSON.stringify(input.state)}\n`,
  }).pipe(
    Effect.mapError(
      (cause) =>
        new ServerRuntimeStateError({
          operation: "persist",
          statePath: input.path,
          cause,
        }),
    ),
  );

export const clearPersistedServerRuntimeState = (path: string) =>
  Effect.gen(function* () {
    const fs = yield* FileSystem.FileSystem;
    yield* fs.remove(path, { force: true }).pipe(
      Effect.mapError(
        (cause) =>
          new ServerRuntimeStateError({
            operation: "clear",
            statePath: path,
            cause,
          }),
      ),
      Effect.catchTags({
        ServerRuntimeStateError: (error) =>
          Effect.logWarning(error.message).pipe(
            Effect.annotateLogs({
              operation: error.operation,
              statePath: error.statePath,
              cause: error,
            }),
          ),
      }),
    );
  });

/**
 * Report whether the pid recorded in a persisted runtime state is still
 * running. Signal 0 delivers nothing; it only reports whether the pid exists.
 * EPERM means it exists but belongs to another user, which still counts as
 * alive. A process that is exiting or a zombie still answers signal 0 but
 * serves nothing and never exits on its own when a thread is stuck in the
 * kernel (macOS shows it as `?E`), so it counts as gone; otherwise a stuck
 * server blocks every restart.
 */
export const isProcessAlive = (
  pid: number,
  readState: ProcessStateReader = readProcessState,
): boolean => {
  try {
    process.kill(pid, 0);
  } catch (error) {
    if (!(error instanceof Error && "code" in error && error.code === "EPERM")) return false;
  }
  return !isProcessExiting(pid, readState);
};

export const readPersistedServerRuntimeState = (path: string) =>
  Effect.gen(function* () {
    const fs = yield* FileSystem.FileSystem;
    const raw = yield* fs.readFileString(path).pipe(
      Effect.matchEffect({
        onFailure: (cause) =>
          cause.reason._tag === "NotFound"
            ? Effect.succeed(Option.none<string>())
            : Effect.fail(
                new ServerRuntimeStateError({
                  operation: "read",
                  statePath: path,
                  cause,
                }),
              ),
        onSuccess: (contents) => Effect.succeedSome(contents),
      }),
    );
    if (Option.isNone(raw)) {
      return Option.none<PersistedServerRuntimeState>();
    }

    const trimmed = raw.value.trim();
    if (trimmed.length === 0) {
      return Option.none<PersistedServerRuntimeState>();
    }

    return yield* decodePersistedServerRuntimeState(trimmed).pipe(
      Effect.asSome,
      Effect.mapError(
        (cause) =>
          new ServerRuntimeStateError({
            operation: "decode",
            statePath: path,
            cause,
          }),
      ),
    );
  }).pipe(
    Effect.catchTags({
      ServerRuntimeStateError: (error) =>
        Effect.logWarning(error.message).pipe(
          Effect.annotateLogs({
            operation: error.operation,
            statePath: error.statePath,
            cause: error,
          }),
          Effect.as(Option.none<PersistedServerRuntimeState>()),
        ),
    }),
  );

/**
 * The name and port one instance keeps across restarts and `specweave-studio
 * update` (1736 AC-05). `service install --name --port` writes it in the base
 * folder; the boot service puts the port in the unit it writes, and the label
 * resolver prefers the name. A second OS user on one computer sets both so the
 * two instances neither share a port nor a name.
 */
export const INSTANCE_SETTINGS_FILE = "instance-settings.json";
export const INSTANCE_NAME_MAX_LENGTH = 64;

/** Trimmed, one line, no control characters. */
export const InstanceName = Schema.String.check(
  Schema.isMaxLength(INSTANCE_NAME_MAX_LENGTH),
  Schema.isPattern(/^\S(?:[^\p{Cc}]*\S)?$/u),
);

export const InstanceSettings = Schema.Struct({
  name: Schema.optional(InstanceName),
  port: Schema.optional(PortSchema),
});
export type InstanceSettings = typeof InstanceSettings.Type;

const decodeInstanceSettings = Schema.decodeUnknownOption(Schema.fromJsonString(InstanceSettings));

/** The stored settings, or none for a missing, unreadable or invalid file; never fails. */
export const readInstanceSettingsFile = (
  fs: FileSystem.FileSystem,
  filePath: string,
): Effect.Effect<InstanceSettings> =>
  fs.readFileString(filePath).pipe(
    Effect.map((raw) => Option.getOrElse(decodeInstanceSettings(raw.trim()), () => ({}))),
    Effect.orElseSucceed(() => ({})),
  );

/** Merge the given name and port into the stored settings and write them atomically. */
export const writeInstanceSettingsFile = (filePath: string, update: InstanceSettings) =>
  Effect.gen(function* () {
    const fs = yield* FileSystem.FileSystem;
    const merged: InstanceSettings = {
      ...(yield* readInstanceSettingsFile(fs, filePath)),
      ...update,
    };
    yield* writeFileStringAtomically({
      filePath,
      // @effect-diagnostics-next-line preferSchemaOverJson:off - validated, flat settings document.
      contents: `${JSON.stringify(merged, null, 2)}\n`,
    });
    return merged;
  });
