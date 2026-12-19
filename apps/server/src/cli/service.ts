import { PortSchema } from "@specweave-studio/contracts";
import { HostProcessPlatform } from "@specweave-studio/shared/hostProcess";
import { readTailscaleServeRoutes } from "@specweave-studio/tailscale";
import * as Console from "effect/Console";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Path from "effect/Path";
import * as Schema from "effect/Schema";
import * as Terminal from "effect/Terminal";
import { Command, Flag, GlobalFlag, Prompt } from "effect/cli";
import { FetchHttpClient } from "effect/http";

import packageJson from "../../package.json" with { type: "json" };
import * as BootService from "../cloud/bootService.ts";
import { compareExactServiceVersions } from "../cloud/serviceProtocol.ts";
import * as ServerConfig from "../config.ts";
import { resolveServerEnvironmentLabel } from "../environment/ServerEnvironmentLabel.ts";
import * as ProcessRunner from "../processRunner.ts";
import {
  INSTANCE_SETTINGS_FILE,
  InstanceName,
  type InstanceSettings,
  isProcessAlive,
  readInstanceSettingsFile,
  readPersistedServerRuntimeState,
  writeInstanceSettingsFile,
} from "../serverRuntimeState.ts";
import {
  type EnvironmentProbeResult,
  formatPortOwnershipLines,
  type PortOwnershipReport,
  probeEnvironmentDescriptor,
  readPortOwnershipReport,
  serveRouteLocalPort,
} from "../tailscalePublish.ts";
import { projectLocationFlags, resolveCliAuthConfig } from "./config.ts";
import { bearerHeaders, liveServiceAccess, liveServiceClient } from "./liveService.ts";
import {
  formatSharedComputerCheck,
  nodeSharedCheckHost,
  runSharedComputerCheck,
  type ServeRoutesResult,
  type SharedCheckHost,
} from "./sharedComputerCheck.ts";
import { servicePrepareUpdateCommand } from "./servicePrepareUpdate.ts";

export const layer = (config: ServerConfig.ServerConfig["Service"]) =>
  BootService.layer({
    baseDir: config.baseDir,
    logsDir: config.logsDir,
    cliVersion: packageJson.version,
  }).pipe(
    Layer.provide(ProcessRunner.layer),
    // Archive-distributed versions download the release archive here.
    Layer.provide(FetchHttpClient.layer),
  );

export type ServiceReconcileResult =
  | {
      readonly changed: false;
      readonly status: BootService.BootServiceStatus;
    }
  | {
      readonly changed: true;
      readonly previouslyInstalled: boolean;
      readonly plan: BootService.BootServicePlan;
    };

/** Install, update, or repair the service using the CLI version running this command. */
export const reconcileService = Effect.fn("cli.service.reconcile")(function* (options?: {
  readonly allowDowngrade?: boolean;
  readonly start?: boolean;
}) {
  const service = yield* BootService.BootService;
  const status = yield* service.status;
  if (status.installed && status.current) {
    return { changed: false, status } satisfies ServiceReconcileResult;
  }
  if (
    status.installedVersion !== undefined &&
    options?.allowDowngrade !== true &&
    compareExactServiceVersions(packageJson.version, status.installedVersion) < 0
  ) {
    return yield* new BootService.BootServiceDowngradeRefusedError({
      installedVersion: status.installedVersion,
      targetVersion: packageJson.version,
    });
  }
  const plan = yield* service.install(options);
  return {
    changed: true,
    previouslyInstalled: status.installed,
    plan,
  } satisfies ServiceReconcileResult;
});

export function formatServiceStatus(
  status: BootService.BootServiceStatus,
  cliVersion: string,
): string {
  if (!status.supported) {
    return "Persi service\n  Status: unavailable on this machine\n  Supported on: Linux with systemd, macOS with launchd, Windows with Task Scheduler";
  }
  if (!status.installed) {
    return "Persi service\n  Status: not installed\n  Next: Run `specweave-studio service install`.";
  }
  const installedVersion = status.installedVersion ?? cliVersion;
  const problems = (status.problems ?? []).map(
    (problem) => `  [${problem}] ${BootService.formatBootServiceProblem(problem)}`,
  );
  if (
    !status.current &&
    status.installedVersion !== undefined &&
    compareExactServiceVersions(status.installedVersion, cliVersion) > 0
  ) {
    return [
      "Persi service",
      `  Status: installed · specweave-studio@${installedVersion} (newer than this specweave-studio@${cliVersion} CLI)`,
      `  Unit: ${status.unitPath}`,
      `  Logs: ${status.logPath}`,
      ...problems,
      `  Next: Run \`specweave-studio update ${installedVersion}\` to match it, or pass \`--allow-downgrade\` to \`specweave-studio service install\` explicitly.`,
    ].join("\n");
  }
  return [
    "Persi service",
    `  Status: ${status.current ? `installed · specweave-studio@${installedVersion}` : "needs an update or repair"}`,
    `  Unit: ${status.unitPath}`,
    `  Logs: ${status.logPath}`,
    ...problems,
    ...(status.current ? [] : ["  Next: Run `specweave-studio service install` to repair it."]),
  ].join("\n");
}

export interface InstanceStatusInput {
  readonly settings: InstanceSettings;
  /** The name this instance shows: the stored one, else the computer's. */
  readonly effectiveName: string;
  /** The port the running server recorded, when one is running. */
  readonly runningPort: number | undefined;
  readonly linger: "on" | "off" | "unknown";
  readonly ownEnvironmentId: string | undefined;
  readonly defaultPort: number;
  readonly defaultPortProbe: EnvironmentProbeResult;
  /** What the last start found about who holds this instance's ports (AC-13). */
  readonly portOwnership?: PortOwnershipReport;
}

/**
 * The Linux lines of `service status` for this OS user's instance (1736
 * AC-05): name, port, linger, and a warning when another instance answers on
 * the default port. Read-only: it never changes a name or runs a command.
 */
export function formatInstanceStatus(input: InstanceStatusInput): string {
  const lines = [
    "This OS user's instance",
    `  Name: ${input.effectiveName} (${input.settings.name === undefined ? "this computer's name; set one with `specweave-studio service install --name`" : "stored"})`,
    `  Port: ${input.settings.port === undefined ? `${input.defaultPort} (default; set one with \`specweave-studio service install --port\`)` : `${input.settings.port} (stored)`}`,
    `  Running on: ${input.runningPort === undefined ? "no running server recorded" : `127.0.0.1:${input.runningPort}`}`,
    input.linger === "on"
      ? "  Linger: on (starts at boot, keeps running after logout)"
      : input.linger === "off"
        ? '  Linger: off. An administrator runs `sudo loginctl enable-linger "<this user>"` once; until then the service stops at logout and does not start at boot.'
        : "  Linger: unknown (the service is not installed, or loginctl did not answer)",
  ];
  const probe = input.defaultPortProbe;
  if (probe._tag === "descriptor" && probe.descriptor.environmentId !== input.ownEnvironmentId) {
    lines.push(
      `  Warning: another Persi instance (environment ${probe.descriptor.environmentId}) answers on 127.0.0.1:${input.defaultPort}. Give this instance its own port with \`specweave-studio service install --port\`.`,
    );
    if (probe.descriptor.label.trim() === input.effectiveName.trim()) {
      lines.push(
        `  Warning: that instance has the same name, "${input.effectiveName}". Give this instance its own with \`specweave-studio service install --name\`.`,
      );
    }
  }
  if (input.portOwnership !== undefined)
    lines.push(...formatPortOwnershipLines(input.portOwnership));
  return lines.join("\n");
}

const lingerOf = (status: BootService.BootServiceStatus): InstanceStatusInput["linger"] => {
  if (!status.installed || status.problems === undefined) return "unknown";
  if (status.problems.includes("linger-disabled")) return "off";
  return status.problems.includes("linger-unavailable") ? "unknown" : "on";
};

/** Gathers what `formatInstanceStatus` shows. Asks only the default port on loopback. */
export const readInstanceStatus = Effect.fn("cli.service.read_instance_status")(function* (
  config: Pick<
    ServerConfig.ServerConfig["Service"],
    "baseDir" | "cwd" | "environmentIdPath" | "serverRuntimeStatePath"
  >,
  status: BootService.BootServiceStatus,
) {
  const fs = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;
  const settings = yield* readInstanceSettingsFile(
    fs,
    path.join(config.baseDir, INSTANCE_SETTINGS_FILE),
  );
  const effectiveName = yield* resolveServerEnvironmentLabel({
    cwdBaseName: path.basename(config.cwd),
    storedName: settings.name,
  });
  const runtime = yield* readPersistedServerRuntimeState(config.serverRuntimeStatePath);
  const ownEnvironmentId = (yield* fs
    .readFileString(config.environmentIdPath)
    .pipe(Effect.orElseSucceed(() => ""))).trim();
  const defaultPortProbe = yield* probeEnvironmentDescriptor(
    `http://127.0.0.1:${ServerConfig.DEFAULT_PORT}`,
  );
  const portOwnership = yield* readPortOwnershipReport(config.baseDir);
  return {
    settings,
    effectiveName,
    runningPort:
      Option.isSome(runtime) && isProcessAlive(runtime.value.pid) ? runtime.value.port : undefined,
    linger: lingerOf(status),
    ownEnvironmentId: ownEnvironmentId === "" ? undefined : ownEnvironmentId,
    defaultPort: ServerConfig.DEFAULT_PORT,
    defaultPortProbe,
    portOwnership,
  } satisfies InstanceStatusInput;
});

/** This instance's project folders through the running server, or null when none answers. */
const listOwnProjectRoots = (config: ServerConfig.ServerConfig["Service"]) =>
  Effect.gen(function* () {
    const access = yield* liveServiceAccess(config);
    if (Option.isNone(access)) return null;
    const client = yield* liveServiceClient(access.value.state.origin);
    const snapshot = yield* client.projects.snapshot({
      headers: bearerHeaders(access.value.token),
    });
    return snapshot.projects
      .filter((project) => project.deletedAt === null)
      .flatMap((project) => (project.workspaceRoot === null ? [] : [project.workspaceRoot]));
  }).pipe(
    Effect.timeout("10 seconds"),
    Effect.orElseSucceed((): ReadonlyArray<string> | null => null),
  );

/** Serve's mappings that forward to a port on this computer. */
const readLocalServeRoutes = readTailscaleServeRoutes.pipe(
  Effect.map((routes): ServeRoutesResult => ({
    _tag: "routes",
    routes: routes.flatMap((route) => {
      const targetPort = serveRouteLocalPort(route);
      return targetPort === null ? [] : [{ servePort: route.servePort, targetPort }];
    }),
  })),
  Effect.catch((error) =>
    Effect.succeed<ServeRoutesResult>(
      error._tag === "TailscaleCommandSpawnError" ? { _tag: "absent" } : { _tag: "unreadable" },
    ),
  ),
);

/**
 * `service status --shared` (1736 AC-16): gathers what the shared-computer
 * check reads and returns its text. Read-only; it never runs sudo.
 */
export const readSharedComputerCheck = Effect.fn("cli.service.read_shared_computer_check")(
  function* (
    config: ServerConfig.ServerConfig["Service"],
    status: BootService.BootServiceStatus,
    host: SharedCheckHost = nodeSharedCheckHost(),
  ) {
    const fs = yield* FileSystem.FileSystem;
    const path = yield* Path.Path;
    const settings = yield* readInstanceSettingsFile(
      fs,
      path.join(config.baseDir, INSTANCE_SETTINGS_FILE),
    );
    const runtime = yield* readPersistedServerRuntimeState(config.serverRuntimeStatePath);
    const ownPorts = [ServerConfig.DEFAULT_PORT, config.port];
    if (settings.port !== undefined) ownPorts.push(settings.port);
    if (Option.isSome(runtime)) ownPorts.push(runtime.value.port);
    const [projectRoots, serve] = yield* Effect.all([
      listOwnProjectRoots(config),
      readLocalServeRoutes,
    ]);
    const lines = yield* Effect.promise(() =>
      runSharedComputerCheck({
        host,
        folders: [
          { label: "Base folder", path: config.baseDir },
          { label: "Data folder", path: config.stateDir },
          { label: "Log folder", path: config.logsDir },
        ],
        serviceLogPath: status.logPath,
        projectRoots,
        serve,
        ownPorts,
      }),
    );
    return formatSharedComputerCheck(lines);
  },
);

export class ServiceInstanceNameError extends Schema.TaggedError<ServiceInstanceNameError>()(
  "ServiceInstanceNameError",
  { length: Schema.Number },
) {
  override get message(): string {
    return "The name must be one line of 1 to 64 characters without control characters.";
  }
}

/**
 * Store `--name` and `--port` in the instance's settings file before the
 * service is compared. A port is written into the unit, so a new one
 * reinstalls it; a name is not, so this reports whether it changed and the
 * caller restarts a current service for it to take effect.
 */
export const storeInstanceSettings = Effect.fn("cli.service.store_instance_settings")(function* (
  baseDir: string,
  flags: { readonly name: Option.Option<string>; readonly port: Option.Option<number> },
) {
  const update: { name?: string; port?: number } = {};
  if (Option.isSome(flags.name)) {
    const name = flags.name.value.trim();
    const length = name.length;
    if (!Schema.is(InstanceName)(name)) {
      return yield* new ServiceInstanceNameError({ length });
    }
    update.name = name;
  }
  if (Option.isSome(flags.port)) update.port = flags.port.value;
  if (update.name === undefined && update.port === undefined) return { nameChanged: false };
  const path = yield* Path.Path;
  const fs = yield* FileSystem.FileSystem;
  const filePath = path.join(baseDir, INSTANCE_SETTINGS_FILE);
  const before = yield* readInstanceSettingsFile(fs, filePath);
  yield* writeInstanceSettingsFile(filePath, update);
  return { nameChanged: update.name !== undefined && update.name !== before.name };
});

const runServiceCommandWith = Effect.fn("cli.service.run")(function* <A, E, R>(
  flags: { readonly baseDir: Parameters<typeof resolveCliAuthConfig>[0]["baseDir"] },
  run: (config: ServerConfig.ServerConfig["Service"]) => Effect.Effect<A, E, R>,
) {
  const logLevel = yield* GlobalFlag.LogLevel;
  const config = yield* resolveCliAuthConfig(flags, logLevel);
  return yield* run(config).pipe(Effect.provide(layer(config)));
});

const runServiceCommand = <A, E>(
  flags: { readonly baseDir: Parameters<typeof resolveCliAuthConfig>[0]["baseDir"] },
  run: Effect.Effect<A, E, BootService.BootService>,
) => runServiceCommandWith(flags, () => run);

const serviceReconcileFlags = {
  ...projectLocationFlags,
  allowDowngrade: Flag.Boolean("allow-downgrade").pipe(
    Flag.withDescription("Allow replacing a newer installed service with this older CLI version."),
    Flag.withDefault(false),
  ),
};

const serviceInstallCommand = Command.make("install", {
  ...serviceReconcileFlags,
  name: Flag.String("name").pipe(
    Flag.withDescription(
      "Name this instance shows on other devices. Kept across restarts and updates.",
    ),
    Flag.optional,
  ),
  port: Flag.Int("port").pipe(
    Flag.withSchema(PortSchema),
    Flag.withDescription(
      "Port this instance's server listens on. Kept across restarts and updates.",
    ),
    Flag.optional,
  ),
}).pipe(
  Command.withDescription("Install Persi as a background service for this user."),
  Command.withHandler((flags) =>
    runServiceCommandWith(flags, (config) =>
      Effect.gen(function* () {
        const stored = yield* storeInstanceSettings(config.baseDir, flags);
        const result = yield* reconcileService({ allowDowngrade: flags.allowDowngrade });
        if (!result.changed && stored.nameChanged) {
          // The running server read its name once at start (1736 AC-05).
          const restarted = yield* (yield* BootService.BootService).restart;
          if (restarted) {
            yield* Console.log(
              `Restarted the Persi service on specweave-studio@${packageJson.version} so it shows its new name.`,
            );
            return;
          }
        }
        if (!result.changed) {
          yield* Console.log(
            `Persi service is already installed with specweave-studio@${packageJson.version}.`,
          );
          return;
        }
        yield* Console.log(
          `${result.previouslyInstalled ? "Updated" : "Installed"} Persi service with specweave-studio@${packageJson.version}.\nLogs: ${result.plan.logPath}`,
        );
      }),
    ),
  ),
);

// Kept one release for muscle memory and old docs. It did what `specweave-studio service
// install` does; the way to move to a newer release is `specweave-studio update`.
const serviceUpdateCommand = Command.make("update", serviceReconcileFlags).pipe(
  Command.withDescription("Deprecated. Run `specweave-studio update` to move to a newer release."),
  Command.unlisted,
  Command.withHandler((flags) =>
    runServiceCommand(
      flags,
      Effect.gen(function* () {
        yield* Console.log(
          "`specweave-studio service update` is deprecated: run `specweave-studio update` to move to a newer release, or `specweave-studio service install` to repair the service. Repairing now.",
        );
        const result = yield* reconcileService({ allowDowngrade: flags.allowDowngrade });
        if (!result.changed) {
          yield* Console.log(
            `Persi service is already using specweave-studio@${packageJson.version}.`,
          );
          return;
        }
        yield* Console.log(
          `${result.previouslyInstalled ? "Updated" : "Installed"} Persi service with specweave-studio@${packageJson.version}.\nLogs: ${result.plan.logPath}`,
        );
      }),
    ),
  ),
);

const serviceRestartCommand = Command.make("restart", projectLocationFlags).pipe(
  Command.withDescription(
    "Restart the background service. Picks up a version installed by `specweave-studio update` that was not restarted at the time.",
  ),
  Command.withHandler((flags) =>
    runServiceCommand(
      flags,
      Effect.gen(function* () {
        const service = yield* BootService.BootService;
        const status = yield* service.status;
        const restarted = yield* service.restart;
        yield* Console.log(
          restarted
            ? `Restarted the Persi service${status.installedVersion === undefined ? "" : ` on specweave-studio@${status.installedVersion}`}.`
            : "Persi service is not installed.",
        );
      }),
    ),
  ),
);

const serviceUninstallCommand = Command.make("uninstall", projectLocationFlags).pipe(
  Command.withDescription("Stop and remove the Persi background service."),
  Command.withHandler((flags) =>
    runServiceCommand(
      flags,
      Effect.gen(function* () {
        const service = yield* BootService.BootService;
        const removed = yield* service.uninstall;
        yield* Console.log(
          removed ? "Removed the Persi service." : "Persi service is not installed.",
        );
      }),
    ),
  ),
);

const serviceStatusCommand = Command.make("status", {
  ...projectLocationFlags,
  shared: Flag.Boolean("shared").pipe(
    Flag.withDescription(
      "Check this user's setup on a computer another person also uses (Linux). Read-only.",
    ),
    Flag.withDefault(false),
  ),
}).pipe(
  Command.withDescription("Show whether the Persi background service is installed."),
  Command.withHandler((flags) =>
    runServiceCommandWith(flags, (config) =>
      Effect.gen(function* () {
        const service = yield* BootService.BootService;
        const status = yield* service.status;
        const platform = yield* HostProcessPlatform;
        if (flags.shared) {
          if (platform !== "linux") {
            yield* Console.log(
              "The shared-computer check runs on Linux. On macOS and Windows each person signs in to their own account; see docs/user/share-a-computer.md.",
            );
            return;
          }
          const report = yield* readSharedComputerCheck(config, status).pipe(
            Effect.provide(Layer.mergeAll(ProcessRunner.layer, FetchHttpClient.layer)),
          );
          yield* Console.log(report);
          return;
        }
        yield* Console.log(formatServiceStatus(status, packageJson.version));
        // Only when asked, never at service start (1736 AC-05).
        if (platform !== "linux") return;
        const instance = yield* readInstanceStatus(config, status).pipe(
          Effect.provide(Layer.mergeAll(ProcessRunner.layer, FetchHttpClient.layer)),
        );
        yield* Console.log(formatInstanceStatus(instance));
      }),
    ),
  ),
);

export const offerServiceDuringOnboarding = Effect.gen(function* () {
  const service = yield* BootService.BootService;
  const status = yield* service.status;
  const { supported, installed, current } = status;
  if (!supported) {
    return false;
  }
  if (installed && current) {
    yield* Console.log("Persi is already set up to run in the background on this machine.");
    return true;
  }
  for (const problem of status.problems ?? []) {
    yield* Console.warn(`[${problem}] ${BootService.formatBootServiceProblem(problem)}`);
  }
  if (
    installed &&
    status.installedVersion !== undefined &&
    compareExactServiceVersions(status.installedVersion, packageJson.version) > 0
  ) {
    yield* Console.log(
      `A newer specweave-studio@${status.installedVersion} background service is installed. Leaving it unchanged.`,
    );
    // This CLI cannot verify the newer service. Keep the manual fallback available.
    return false;
  }
  // A LaunchAgent, like the per-user Windows task, starts at login and dies
  // at logout; neither has an enable-linger equivalent without an
  // administrator. Do not promise more than that.
  const platform = yield* HostProcessPlatform;
  const wanted = yield* Prompt.run(
    Prompt.Confirm({
      message: installed
        ? "The installed Persi service needs an update or repair. Update it now?"
        : platform === "darwin"
          ? "Run Persi in the background whenever you log in to this Mac? " +
            "It stays reachable through Persi while you are logged in."
          : platform === "win32"
            ? "Run Persi in the background whenever you sign in to Windows? " +
              "It stays reachable through Persi while you are signed in."
            : "Run Persi in the background whenever this machine boots? " +
              "It stays reachable through Persi even after you log out.",
      initial: true,
    }),
  );
  if (!wanted) {
    return false;
  }
  const result = yield* reconcileService();
  if (result.changed) {
    yield* Console.log(
      `Background service ${result.previouslyInstalled ? "updated" : "installed"}. Logs: ${result.plan.logPath}`,
    );
  }
  return true;
});

export const recoverServiceOnboardingOffer = <R>(
  offer: Effect.Effect<boolean, BootService.BootServiceError | Terminal.QuitError, R>,
) =>
  offer.pipe(
    Effect.catchTags({
      QuitError: () => Effect.succeed(false),
      BootServiceUnsupportedError: (error) =>
        Console.log(`Skipping background setup: ${error.message}`).pipe(Effect.as(false)),
      BootServiceCommandError: (error) =>
        Console.warn(`Background setup did not finish: ${error.message}`).pipe(Effect.as(false)),
      BootServiceInstallError: (error) =>
        Console.warn(`Background setup did not finish: ${error.message}`).pipe(Effect.as(false)),
      BootServicePrerequisiteError: (error) =>
        Console.warn(`Background setup did not finish: ${error.message}`).pipe(Effect.as(false)),
      BootServiceUpdatePendingError: (error) =>
        Console.warn(`Background setup did not finish: ${error.message}`).pipe(Effect.as(false)),
      BootServiceDowngradeRefusedError: (error) =>
        Console.warn(`Background setup did not finish: ${error.message}`).pipe(Effect.as(false)),
    }),
  );

export const serviceCommand = Command.make("service").pipe(
  Command.withDescription("Manage the Persi background service."),
  Command.withSubcommands([
    serviceInstallCommand,
    serviceRestartCommand,
    serviceUninstallCommand,
    serviceStatusCommand,
    servicePrepareUpdateCommand,
    serviceUpdateCommand,
  ]),
);
