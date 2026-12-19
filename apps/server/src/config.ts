/**
 * ServerConfig - Runtime configuration services.
 *
 * Defines process-level server configuration and networking helpers used by
 * startup and runtime layers.
 *
 * @module ServerConfig
 */
import * as Config from "effect/Config";
import * as Context from "effect/Context";
import * as Clock from "effect/Clock";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Layer from "effect/Layer";
import * as LogLevel from "effect/LogLevel";
import * as Path from "effect/Path";
import type * as Redacted from "effect/Redacted";
import * as Schema from "effect/Schema";

import { sweepStalePendingAttachments } from "./attachmentStore.ts";
import { HostProcessPlatform } from "@specweave-studio/shared/hostProcess";
import {
  DEFAULT_SIGNAL_EXPORT,
  DEFAULT_TRACE_SAMPLING,
  type SignalExport,
  type TraceSamplingOptions,
} from "@specweave-studio/shared/observability";
import * as OtelEnvironment from "@specweave-studio/shared/otelEnvironment";

import { STUDIO_DEFAULT_PORT } from "@specweave-studio/shared/studioIdentity";
export const DEFAULT_PORT = STUDIO_DEFAULT_PORT;

/**
 * How the local trace file samples fast successful spans.
 * `STUDIO_TRACE_SAMPLE_RATE` keeps one in that many per span name; 1 writes
 * every span. OTLP export is not sampled.
 */
export const traceSampling: Config.Config<TraceSamplingOptions> = Config.Int(
  "STUDIO_TRACE_SAMPLE_RATE",
).pipe(
  Config.withDefault(DEFAULT_TRACE_SAMPLING.rate),
  Config.map((rate) => ({ ...DEFAULT_TRACE_SAMPLING, rate })),
);

export const RuntimeMode = Schema.Literals(["web", "desktop"]);
export type RuntimeMode = typeof RuntimeMode.Type;

export const StartupPresentation = Schema.Literals(["browser", "headless"]);
export type StartupPresentation = typeof StartupPresentation.Type;

/**
 * ServerDerivedPaths - Derived paths from the base directory.
 */
export interface ServerDerivedPaths {
  readonly stateDir: string;
  readonly dbPath: string;
  readonly keybindingsConfigPath: string;
  readonly settingsPath: string;
  /** Palettes this machine publishes for clients to follow, one file per theme. */
  readonly environmentThemesDir: string;
  /** Studio Mods, one folder per mod (`<modsDir>/<name>/mod.json`). */
  readonly modsDir: string;
  /** Which mod contents the user approved, kept outside the mods folder. */
  readonly modApprovalsPath: string;
  /** Unsent composer drafts, one folder per composer. */
  readonly composerDraftsDir: string;
  readonly providerStatusCacheDir: string;
  readonly worktreesDir: string;
  readonly attachmentsDir: string;
  /** Screenshots the agent asks the collaborative browser to keep for the user. */
  readonly browserArtifactsDir: string;
  /** Artifact snapshots, one folder per snapshot, outside every project (1747). */
  readonly artifactSnapshotsDir: string;
  /** Share bundles: files by hash and one folder per bundle, outside every project (1930). */
  readonly shareBundlesDir: string;
  readonly logsDir: string;
  readonly serverTracePath: string;
  readonly providerLogsDir: string;
  readonly providerEventLogPath: string;
  readonly terminalLogsDir: string;
  readonly anonymousIdPath: string;
  readonly environmentIdPath: string;
  readonly serverRuntimeStatePath: string;
  readonly secretsDir: string;
}

export interface DeriveServerPathsOptions {
  readonly baseDirIsExplicit?: boolean;
}

/**
 * ServerConfig - Service tag for server runtime configuration.
 */
export class ServerConfig extends Context.Service<
  ServerConfig,
  ServerDerivedPaths & {
    readonly logLevel: LogLevel.LogLevel;
    readonly traceMinLevel: LogLevel.LogLevel;
    readonly traceTimingEnabled: boolean;
    readonly traceBatchWindowMs: number;
    readonly traceMaxBytes: number;
    readonly traceMaxFiles: number;
    readonly otlpTracesUrl: string | undefined;
    readonly otlpMetricsUrl: string | undefined;
    readonly otlpLogsUrl: string | undefined;
    /**
     * How each signal is exported. Read instead of a process-wide setting so
     * the wire format, credential, and schedule travel with the endpoint they
     * were configured beside.
     */
    readonly otlpTracesExport: SignalExport;
    readonly otlpMetricsExport: SignalExport;
    readonly otlpLogsExport: SignalExport;
    readonly otelEnvironment: OtelEnvironment.OtelEnvironment;
    readonly mode: RuntimeMode;
    readonly port: number;
    readonly host: string | undefined;
    readonly cwd: string;
    readonly baseDir: string;
    readonly staticDir: string | undefined;
    readonly devUrl: URL | undefined;
    readonly devAuthToken?: Redacted.Redacted<string> | undefined;
    readonly devAllowedOrigins: ReadonlyArray<string>;
    readonly noBrowser: boolean;
    readonly startupPresentation: StartupPresentation;
    readonly desktopBootstrapToken: string | undefined;
    readonly desktopBootstrapSecret?: string | undefined;
    readonly desktopTelemetryFd?: number | undefined;
    readonly desktopTelemetryControlFd?: number | undefined;
    readonly desktopBrowserFd?: number | undefined;
    readonly desktopBrowserControlFd?: number | undefined;
    readonly resourceMonitorPath?: string | undefined;
    readonly autoBootstrapProjectFromCwd: boolean;
    readonly logWebSocketEvents: boolean;
    readonly tailscaleServeEnabled: boolean;
    readonly tailscaleServePort: number;
  }
>()("specweave-studio/config/ServerConfig") {
  /** @deprecated Import and use `layerTest` from this module. */
  static readonly layerTest = (
    cwd: string,
    baseDirOrPrefix: string | { readonly prefix: string },
  ) => layerTest(cwd, baseDirOrPrefix);
}

export const make = (config: ServerConfig["Service"]) => ServerConfig.of(config);

/**
 * Resource attributes shared by every OTLP exporter, so traces, metrics, and
 * logs report the same service identity to the collector.
 */
export const otlpResource = (config: ServerConfig["Service"]) => ({
  serviceName: "studio-server",
  attributes: {
    "service.namespace": "studio",
    "service.runtime": "studio-server",
    "service.mode": config.mode,
  },
});

export const layer = (config: ServerConfig["Service"]) => Layer.succeed(ServerConfig, make(config));

export const deriveServerPaths = Effect.fn(function* (
  baseDir: ServerConfig["Service"]["baseDir"],
  devUrl: ServerConfig["Service"]["devUrl"],
  options: DeriveServerPathsOptions = {},
): Effect.fn.Return<ServerDerivedPaths, never, Path.Path> {
  const { join } = yield* Path.Path;
  const stateDir = join(
    baseDir,
    devUrl !== undefined && !options.baseDirIsExplicit ? "dev" : "userdata",
  );
  const dbPath = join(stateDir, "statev2.sqlite");
  const attachmentsDir = join(stateDir, "attachments");
  const logsDir = join(stateDir, "logs");
  const providerLogsDir = join(logsDir, "provider");
  const providerStatusCacheDir = join(baseDir, "caches");
  return {
    stateDir,
    dbPath,
    keybindingsConfigPath: join(stateDir, "keybindings.json"),
    settingsPath: join(stateDir, "settings.json"),
    environmentThemesDir: join(stateDir, "themes"),
    modsDir: join(stateDir, "mods"),
    modApprovalsPath: join(stateDir, "mod-approvals.json"),
    composerDraftsDir: join(stateDir, "composer-drafts"),
    providerStatusCacheDir,
    worktreesDir: join(baseDir, "worktrees"),
    attachmentsDir,
    browserArtifactsDir: join(stateDir, "browser-artifacts"),
    artifactSnapshotsDir: join(stateDir, "artifact-snapshots"),
    shareBundlesDir: join(stateDir, "share-bundles"),
    logsDir,
    serverTracePath: join(logsDir, "server.trace.ndjson"),
    providerLogsDir,
    providerEventLogPath: join(providerLogsDir, "events.log"),
    terminalLogsDir: join(logsDir, "terminals"),
    anonymousIdPath: join(stateDir, "anonymous-id"),
    environmentIdPath: join(stateDir, "environment-id"),
    serverRuntimeStatePath: join(stateDir, "server-runtime.json"),
    secretsDir: join(stateDir, "secrets"),
  };
});

/**
 * Spotlight would otherwise index every file of every agent worktree as it is
 * checked out, competing with the checkout for disk. Best-effort and macOS
 * only: a failure here never blocks startup. Append mode keeps any existing
 * file as it is.
 */
export const SPOTLIGHT_NEVER_INDEX_FILE = ".metadata_never_index";

export const markWorktreesRootUnindexed = Effect.fn("markWorktreesRootUnindexed")(function* (
  worktreesDir: string,
) {
  if ((yield* HostProcessPlatform) !== "darwin") return;
  const fs = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;
  yield* fs
    .writeFileString(path.join(worktreesDir, SPOTLIGHT_NEVER_INDEX_FILE), "", { flag: "a" })
    .pipe(Effect.ignore);
});

/**
 * The instance's own folders, private to its OS user (1736 AC-04): created at
 * mode 700 and then chmodded, because creating a folder that exists does not
 * tighten it. The umask stays as it is, so files agents and builds create in
 * projects keep their usual modes. Windows has no POSIX modes. A folder this
 * user may not chmod (another owner, or a vfat or NTFS mount) is logged and
 * left as it is, so the start does not fail on it.
 */
export const makePrivateDirectories = (
  fs: FileSystem.FileSystem,
  platform: NodeJS.Platform,
  directories: ReadonlyArray<string>,
) =>
  Effect.forEach(
    directories,
    (directory) =>
      fs.makeDirectory(directory, { recursive: true, mode: 0o700 }).pipe(
        Effect.andThen(
          platform === "win32"
            ? Effect.void
            : fs.chmod(directory, 0o700).pipe(
                Effect.catch((cause) =>
                  Effect.logWarning("Could not make a folder private to this user", {
                    directory,
                    reason: cause.message,
                  }),
                ),
              ),
        ),
      ),
    { discard: true },
  );

/** A file of the instance's own, such as the service log: created if missing, mode 600. */
export const makePrivateFile = (
  fs: FileSystem.FileSystem,
  platform: NodeJS.Platform,
  filePath: string,
) =>
  fs
    .writeFileString(filePath, "", { flag: "a", mode: 0o600 })
    .pipe(Effect.andThen(platform === "win32" ? Effect.void : fs.chmod(filePath, 0o600)));

/** Whether a file of the instance's own is readable or writable by others (not 600 or tighter). */
export const fileOpenToOthers = (
  fs: FileSystem.FileSystem,
  platform: NodeJS.Platform,
  filePath: string,
) =>
  platform === "win32"
    ? Effect.succeed(false)
    : fs.stat(filePath).pipe(
        Effect.map((info) => (info.mode & 0o077) !== 0),
        Effect.orElseSucceed(() => false),
      );

/**
 * A new mode 600 file beside the old one, holding its contents, renamed over
 * it (1736 AC-11). Unlike a chmod, a descriptor another user opened before
 * keeps the old inode and sees nothing written to the path from now on.
 */
export const replaceWithPrivateCopy = (
  fs: FileSystem.FileSystem,
  filePath: string,
  directory: string,
) =>
  Effect.scoped(
    Effect.gen(function* () {
      const previous = yield* fs.readFile(filePath);
      const tempPath = yield* fs.makeTempFileScoped({ directory, prefix: ".private-copy-" });
      yield* fs.writeFile(tempPath, previous, { mode: 0o600 });
      yield* fs.chmod(tempPath, 0o600);
      yield* fs.rename(tempPath, filePath);
    }),
  );

export const ensureServerDirectories = Effect.fn(function* (derivedPaths: ServerDerivedPaths) {
  const fs = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;

  // The base folder holds the worktrees folder (deriveServerPaths).
  yield* makePrivateDirectories(fs, yield* HostProcessPlatform, [
    path.dirname(derivedPaths.worktreesDir),
    derivedPaths.stateDir,
    derivedPaths.logsDir,
  ]);
  yield* Effect.all(
    [
      fs.makeDirectory(derivedPaths.stateDir, { recursive: true, mode: 0o700 }),
      fs.makeDirectory(derivedPaths.logsDir, { recursive: true, mode: 0o700 }),
      fs.makeDirectory(derivedPaths.providerLogsDir, { recursive: true, mode: 0o700 }),
      fs.makeDirectory(derivedPaths.terminalLogsDir, { recursive: true, mode: 0o700 }),
      fs.makeDirectory(derivedPaths.attachmentsDir, { recursive: true, mode: 0o700 }),
      fs.makeDirectory(derivedPaths.worktreesDir, { recursive: true, mode: 0o700 }),
      fs.makeDirectory(path.dirname(derivedPaths.keybindingsConfigPath), {
        recursive: true,
        mode: 0o700,
      }),
      fs.makeDirectory(path.dirname(derivedPaths.settingsPath), { recursive: true, mode: 0o700 }),
      fs.makeDirectory(derivedPaths.providerStatusCacheDir, { recursive: true, mode: 0o700 }),
      fs.makeDirectory(path.dirname(derivedPaths.anonymousIdPath), {
        recursive: true,
        mode: 0o700,
      }),
      fs.makeDirectory(path.dirname(derivedPaths.serverRuntimeStatePath), {
        recursive: true,
        mode: 0o700,
      }),
    ],
    { concurrency: "unbounded" },
  );
  yield* markWorktreesRootUnindexed(derivedPaths.worktreesDir);

  const swept = sweepStalePendingAttachments({
    attachmentsDir: derivedPaths.attachmentsDir,
    nowMs: yield* Clock.currentTimeMillis,
  });
  if (swept.deleted > 0) {
    yield* Effect.logInfo("Removed expired attachment uploads.", { deleted: swept.deleted });
  }
});

const makeTest = Effect.fn("ServerConfig.makeTest")(function* (
  cwd: string,
  baseDirOrPrefix: string | { readonly prefix: string },
) {
  const devUrl = undefined;
  const fs = yield* FileSystem.FileSystem;
  const baseDir =
    typeof baseDirOrPrefix === "string"
      ? baseDirOrPrefix
      : yield* fs.makeTempDirectoryScoped({ prefix: baseDirOrPrefix.prefix });
  const derivedPaths = yield* deriveServerPaths(baseDir, devUrl);
  yield* ensureServerDirectories(derivedPaths);

  return ServerConfig.of({
    logLevel: "Error",
    traceMinLevel: "Info",
    traceTimingEnabled: true,
    traceBatchWindowMs: 200,
    traceMaxBytes: 10 * 1024 * 1024,
    traceMaxFiles: 10,
    otlpTracesUrl: undefined,
    otlpMetricsUrl: undefined,
    otlpLogsUrl: undefined,
    otlpTracesExport: DEFAULT_SIGNAL_EXPORT,
    otlpMetricsExport: DEFAULT_SIGNAL_EXPORT,
    otlpLogsExport: DEFAULT_SIGNAL_EXPORT,
    otelEnvironment: OtelEnvironment.none,
    cwd,
    baseDir,
    ...derivedPaths,
    mode: "web",
    autoBootstrapProjectFromCwd: false,
    logWebSocketEvents: false,
    tailscaleServeEnabled: false,
    tailscaleServePort: 443,
    port: 0,
    host: undefined,
    desktopBootstrapToken: undefined,
    desktopTelemetryFd: undefined,
    desktopTelemetryControlFd: undefined,
    desktopBrowserFd: undefined,
    desktopBrowserControlFd: undefined,
    resourceMonitorPath: undefined,
    staticDir: undefined,
    devUrl,
    devAllowedOrigins: [],
    noBrowser: false,
    startupPresentation: "browser",
  });
});

export const layerTest = (cwd: string, baseDirOrPrefix: string | { readonly prefix: string }) =>
  Layer.effect(ServerConfig, makeTest(cwd, baseDirOrPrefix));

export const resolveStaticDir = Effect.fn(function* () {
  const { join, resolve } = yield* Path.Path;
  const { exists } = yield* FileSystem.FileSystem;
  const bundledClient = resolve(join(import.meta.dirname, "client"));
  const bundledStat = yield* exists(join(bundledClient, "index.html")).pipe(
    Effect.orElseSucceed(() => false),
  );
  if (bundledStat) {
    return bundledClient;
  }

  const monorepoClient = resolve(join(import.meta.dirname, "../../web/dist"));
  const monorepoStat = yield* exists(join(monorepoClient, "index.html")).pipe(
    Effect.orElseSucceed(() => false),
  );
  if (monorepoStat) {
    return monorepoClient;
  }
  return undefined;
});
