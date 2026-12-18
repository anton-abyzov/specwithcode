import { makeIdleAppUpdate, type IdleUpdateSession } from "../updates/idleAppUpdate.ts";
import { prepareIdleAppUpdate } from "../updates/idleAppUpdateRpc.ts";
import * as Cause from "effect/Cause";
import * as Clock from "effect/Clock";
import * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as Ref from "effect/Ref";
import * as Schema from "effect/Schema";
import * as HttpClient from "effect/http/HttpClient";

import { formatStorageFreeSpace } from "@specweave-studio/contracts";
import * as NetService from "@specweave-studio/shared/Net";
import * as Crypto from "effect/Crypto";
import * as Electron from "electron";
import * as ElectronApp from "../electron/ElectronApp.ts";
import * as ElectronDialog from "../electron/ElectronDialog.ts";
import * as ElectronPowerMonitor from "../electron/ElectronPowerMonitor.ts";
import * as ElectronProtocol from "../electron/ElectronProtocol.ts";
import * as ElectronSafeStorage from "../electron/ElectronSafeStorage.ts";
import { installDesktopIpcHandlers } from "../ipc/DesktopIpcHandlers.ts";
import { repairCommandLineToolAtLaunch } from "../ipc/methods/commandLineTool.ts";
import * as DesktopAppActivation from "./DesktopAppActivation.ts";
import * as DesktopAppIdentity from "./DesktopAppIdentity.ts";
import * as DesktopClerk from "./DesktopClerk.ts";
import {
  DesktopSuspendNoticeError,
  notifyServerOfAwayWake,
  notifyServerOfSuspend,
  registerAwayWakeNotice,
  registerHandoffSleepNotice,
} from "./DesktopHandoffSleep.ts";
import * as DesktopApplicationMenu from "../window/DesktopApplicationMenu.ts";
import * as DesktopWindow from "../window/DesktopWindow.ts";
import { broadcastBackendReady, broadcastSystemResume } from "../window/systemResume.ts";
import * as DesktopBackendPool from "../backend/DesktopBackendPool.ts";
import * as DesktopLocalEnvironmentAuth from "../backend/DesktopLocalEnvironmentAuth.ts";
import * as DesktopLocalService from "../backend/DesktopLocalService.ts";
import { embeddedBackendRefusal, reservedServicePorts } from "../backend/localServiceAttach.ts";
import { followLocalService } from "../backend/followLocalService.ts";
import * as DesktopEnvironment from "./DesktopEnvironment.ts";
import * as DesktopConfig from "./DesktopConfig.ts";
import * as DesktopLegacyLocalStorage from "./DesktopLegacyLocalStorage.ts";
import * as DesktopLifecycle from "./DesktopLifecycle.ts";
import * as DesktopLinuxUrlHandler from "./DesktopLinuxUrlHandler.ts";
import * as DesktopObservability from "./DesktopObservability.ts";
import * as DesktopPreReadyPlatform from "./DesktopPreReadyPlatform.ts";
import * as DesktopShutdown from "./DesktopShutdown.ts";
import * as DesktopServerExposure from "../backend/DesktopServerExposure.ts";
import * as DesktopAppSettings from "../settings/DesktopAppSettings.ts";
import * as DesktopShellEnvironment from "../shell/DesktopShellEnvironment.ts";
import * as DesktopState from "./DesktopState.ts";
import * as DesktopRemoteUpdates from "../updates/DesktopRemoteUpdates.ts";
import * as DesktopUpdates from "../updates/DesktopUpdates.ts";
import { updaterSettingsPath } from "../updates/prereleaseSetting.ts";
import * as MacBundleName from "../updates/macBundleName.ts";
import { repairLaunchAgentsAfterRename } from "../updates/macRenameLaunchAgents.ts";
import { repairDockTilesAfterRename } from "../updates/macRenameDockTiles.ts";
import { repairPinnedLaunchersAfterRename } from "../updates/macRenamePinnedLaunchers.ts";
import { refreshMacIconAfterUpdate } from "../updates/macIconRefresh.ts";
import { isDesktopOffscreenTest } from "../electron/DesktopOffscreen.ts";
import { runElectronSelfInstall } from "../install/electronSelfInstall.ts";
import type { SelfInstallOutcome } from "../install/macSelfInstall.ts";
import { macHandsOverAfterInstall, macInstanceLockTiming } from "./macInstanceLock.ts";
import * as DesktopSnapShot from "../snapShot/DesktopSnapShot.ts";
import * as QuickEntry from "../quickEntry/QuickEntryWindow.ts";
import * as DesktopWslBackend from "../wsl/DesktopWslBackend.ts";
import * as DesktopRendererHistory from "../telemetry/DesktopRendererHistory.ts";

const DEFAULT_DESKTOP_BACKEND_PORT = 8319;
const MAX_TCP_PORT = 65_535;
const DESKTOP_BACKEND_PORT_PROBE_HOSTS = ["127.0.0.1", "0.0.0.0", "::"] as const;

const makeDesktopRunId = Crypto.Crypto.pipe(
  Effect.flatMap((crypto) => crypto.randomUUIDv4),
  Effect.map((value) => value.replaceAll("-", "").slice(0, 12)),
);

export class DesktopBackendPortUnavailableError extends Schema.TaggedError<DesktopBackendPortUnavailableError>()(
  "DesktopBackendPortUnavailableError",
  {
    startPort: Schema.Int,
    maxPort: Schema.Int,
    hosts: Schema.Array(Schema.String),
  },
) {
  override get message(): string {
    return `No desktop backend port is available on hosts ${this.hosts.join(", ")} between ${this.startPort} and ${this.maxPort}.`;
  }
}

export class DesktopLocalServiceUnresponsiveError extends Schema.TaggedError<DesktopLocalServiceUnresponsiveError>()(
  "DesktopLocalServiceUnresponsiveError",
  {
    pid: Schema.Int,
    origin: Schema.String,
    stateDir: Schema.String,
    /** The home disk, set only when it is nearly full. */
    lowDisk: Schema.optional(Schema.Struct({ freeBytes: Schema.Int, onMac: Schema.Boolean })),
  },
) {
  override get message(): string {
    const unresponsive = `Another Persi process (pid ${this.pid}) owns ${this.stateDir} but does not answer at ${this.origin}.`;
    if (this.lowDisk !== undefined) {
      const machine = this.lowDisk.onMac ? "This Mac" : "This computer";
      return `${machine} is almost out of disk space (${formatStorageFreeSpace(this.lowDisk.freeBytes)} free), which is the likely reason Persi does not respond. ${unresponsive} Free some space, then open the app again. Starting a second server on the same data could damage it.`;
    }
    return `${unresponsive} Wait for it to finish starting or stop it, then open the app again. Starting a second server on the same data could damage it.`;
  }
}

export class DesktopInstalledServiceNotStartedError extends Schema.TaggedError<DesktopInstalledServiceNotStartedError>()(
  "DesktopInstalledServiceNotStartedError",
  {
    stateDir: Schema.String,
    waitedMinutes: Schema.Int,
    reason: Schema.optional(Schema.Literals(["timed-out", "not-running", "not-loaded"])),
  },
) {
  override get message(): string {
    const holds = `The Persi service that holds your projects (${this.stateDir})`;
    const fix = `The app did not open an empty store in its place. Check it with \`specweave-studio triage\` or restart the service, then retry.`;
    if (this.reason === "not-running") {
      return `${holds} keeps stopping right after launchd starts it. ${fix}`;
    }
    if (this.reason === "not-loaded") {
      return `${holds} is installed but launchd does not have it loaded. ${fix}`;
    }
    return `${holds} is installed but has not started after ${this.waitedMinutes} minutes. ${fix}`;
  }
}

export class DesktopEmbeddedBackendRefusedError extends Schema.TaggedError<DesktopEmbeddedBackendRefusedError>()(
  "DesktopEmbeddedBackendRefusedError",
  { reason: Schema.String },
) {
  override get message(): string {
    return `Persi did not start its own server: ${this.reason}. Start the installed service (\`specweave-studio triage\`), then open the app again.`;
  }
}

export class DesktopDevelopmentBackendPortRequiredError extends Schema.TaggedError<DesktopDevelopmentBackendPortRequiredError>()(
  "DesktopDevelopmentBackendPortRequiredError",
  {},
) {
  override get message(): string {
    return "STUDIO_PORT is required in desktop development.";
  }
}

const { logInfo: logBootstrapInfo, logWarning: logBootstrapWarning } =
  DesktopObservability.makeComponentLogger("desktop-bootstrap");

const { logInfo: logStartupInfo, logError: logStartupError } =
  DesktopObservability.makeComponentLogger("desktop-startup");

const resolveDesktopBackendPort = Effect.fn("resolveDesktopBackendPort")(function* (
  configuredPort: Option.Option<number>,
  // Installed services' ports: one of them free now only means the service is
  // between restarts, and taking it would make every restart fail.
  reservedPorts: ReadonlySet<number> = new Set(),
) {
  if (Option.isSome(configuredPort)) {
    return {
      port: configuredPort.value,
      selectedByScan: false,
    } as const;
  }

  const net = yield* NetService.NetService;
  for (let port = DEFAULT_DESKTOP_BACKEND_PORT; port <= MAX_TCP_PORT; port += 1) {
    if (reservedPorts.has(port)) continue;
    let availableOnEveryHost = true;

    for (const host of DESKTOP_BACKEND_PORT_PROBE_HOSTS) {
      if (!(yield* net.canListenOnHost(port, host))) {
        availableOnEveryHost = false;
        break;
      }
    }

    if (availableOnEveryHost) {
      return {
        port,
        selectedByScan: true,
      } as const;
    }
  }

  return yield* new DesktopBackendPortUnavailableError({
    startPort: DEFAULT_DESKTOP_BACKEND_PORT,
    maxPort: MAX_TCP_PORT,
    hosts: DESKTOP_BACKEND_PORT_PROBE_HOSTS,
  });
});

const handleFatalStartupError = Effect.fn("desktop.startup.handleFatalStartupError")(function* (
  stage: string,
  error: unknown,
): Effect.fn.Return<
  void,
  never,
  | DesktopShutdown.DesktopShutdown
  | DesktopState.DesktopState
  | ElectronApp.ElectronApp
  | ElectronDialog.ElectronDialog
> {
  const shutdown = yield* DesktopShutdown.DesktopShutdown;
  const state = yield* DesktopState.DesktopState;
  const electronApp = yield* ElectronApp.ElectronApp;
  const electronDialog = yield* ElectronDialog.ElectronDialog;
  const message = error instanceof Error ? error.message : String(error);
  const detail =
    error instanceof Error && typeof error.stack === "string" ? `\n${error.stack}` : "";
  yield* logStartupError("fatal startup error", {
    stage,
    message,
    ...(detail.length > 0 ? { detail } : {}),
  });
  const wasQuitting = yield* Ref.getAndSet(state.quitting, true);
  if (!wasQuitting) {
    yield* electronDialog.showErrorBox(
      "Persi failed to start",
      `Stage: ${stage}\n${message}${detail}`,
    );
  }
  yield* shutdown.request;
  yield* electronApp.quit;
});

/** Waits until one of the app's windows is visible, plus a moment so a prompt lands over it. */
const whenFirstWindowShown = Effect.gen(function* () {
  while (
    !Electron.BrowserWindow.getAllWindows().some(
      (window) => !window.isDestroyed() && window.isVisible(),
    )
  ) {
    yield* Effect.sleep("500 millis");
  }
  yield* Effect.sleep("2 seconds");
});

const fatalStartupCause = <E>(stage: string, cause: Cause.Cause<E>) =>
  handleFatalStartupError(stage, Cause.pretty(cause)).pipe(Effect.andThen(Effect.failCause(cause)));

export const stopAllPoolInstances = Effect.fn("desktop.app.stopAllPoolInstances")(
  function* (): Effect.fn.Return<void, never, DesktopBackendPool.DesktopBackendPool> {
    // Stop every backend in the pool with a timeout to guarantee the quit
    // path makes progress even if a backend hangs during teardown.
    const pool = yield* DesktopBackendPool.DesktopBackendPool;
    const instances = yield* pool.list;
    yield* Effect.forEach(
      instances,
      (instance) => instance.stop({ timeout: Duration.seconds(5) }),
      { concurrency: "unbounded" },
    );
  },
);

/**
 * Asks whether to look for the local service again: "unavailable" when no
 * dialog could be shown (the caller then fails as before).
 */
const askToRetryLocalService = Effect.fn("desktop.bootstrap.askToRetryLocalService")(function* (
  detail: string,
) {
  const electronDialog = yield* ElectronDialog.ElectronDialog;
  const choice = yield* electronDialog
    .showMessageBox({
      type: "warning",
      title: "Persi service",
      message: "The Persi service is not responding",
      detail,
      buttons: ["Retry", "Quit"],
      defaultId: 0,
      cancelId: 1,
      noLink: true,
    })
    .pipe(Effect.option);
  if (Option.isNone(choice)) return "unavailable" as const;
  return choice.value.response === 0 ? ("retry" as const) : ("quit" as const);
});

const bootstrap = Effect.gen(function* () {
  const state = yield* DesktopState.DesktopState;
  const environment = yield* DesktopEnvironment.DesktopEnvironment;
  const desktopSettings = yield* DesktopAppSettings.DesktopAppSettings;
  const desktopWindow = yield* DesktopWindow.DesktopWindow;
  const snapShot = yield* DesktopSnapShot.DesktopSnapShot;
  const appActivation = yield* DesktopAppActivation.DesktopAppActivation;
  yield* logBootstrapInfo("bootstrap start");

  const settings = yield* desktopSettings.get;
  // The renderer is served from the bundled client (or Vite in development)
  // rather than through the local backend, so the window can open without one.
  const electronProtocol = yield* ElectronProtocol.ElectronProtocol;
  yield* electronProtocol.registerDesktopProtocol({
    scheme: ElectronProtocol.getDesktopScheme(environment.isDevelopment),
    ...(environment.isDevelopment
      ? { targetOrigin: Option.getOrThrow(environment.devServerUrl) }
      : { assetDirectory: environment.clientAssetsDir }),
    clerkFrontendApiHostname: DesktopClerk.desktopClerkFrontendApiHostname,
  });
  yield* installDesktopIpcHandlers();
  yield* logBootstrapInfo("bootstrap ipc handlers registered");
  // Before any window: the preload merges these items before the app reads storage.
  yield* (yield* DesktopLegacyLocalStorage.DesktopLegacyLocalStorage).load(
    yield* (yield* DesktopAppIdentity.DesktopAppIdentity).resolveUserDataPath,
  );

  yield* snapShot.initialize;
  // After capture, so a chord both were given stays capture's, as it was before.
  yield* (yield* QuickEntry.QuickEntry).initialize;

  if (!settings.localEnvironmentEnabled) {
    yield* logBootstrapInfo("bootstrap skipping local environment (disabled in settings)");
    if (!(yield* Ref.get(state.quitting))) {
      yield* desktopWindow.createMainIfBackendReady;
    }
    return;
  }

  // One writer per Studio home: when the installed service (or any live
  // server) already owns this store, use it as the local environment instead
  // of starting a second backend on the same database.
  if (!environment.isDevelopment) {
    const localService = yield* DesktopLocalService.DesktopLocalService;
    // Waiting for a service update or start can take minutes: show that, not nothing.
    const discoverLocalService = localService.discover({
      onInstallWait: desktopWindow.showServiceUpdateSplash,
      onServiceStartWait: desktopWindow.showServiceStartSplash,
    });
    let discovery = yield* discoverLocalService;
    // A service that holds the person's projects but does not answer is never
    // replaced by an empty workspace: say what is wrong and offer Retry until it
    // answers or the person quits.
    // Discovery found no live owner, but a service receipt (one written meanwhile,
    // or a service whose process stopped between checks) still claims the
    // person's projects: that is the same problem, not a reason to open a home.
    const homeRefusal = Effect.gen(function* () {
      const refusal = embeddedBackendRefusal({
        services: yield* localService.installedServices,
        stateDir: environment.stateDir,
        port: 0,
        defaultHome: localService.usesDefaultHome,
      });
      return refusal === null ? null : new DesktopEmbeddedBackendRefusedError({ reason: refusal });
    });
    while (true) {
      const problem =
        discovery._tag === "running"
          ? null
          : discovery._tag === "none"
            ? yield* homeRefusal
            : discovery._tag === "service-not-started"
              ? new DesktopInstalledServiceNotStartedError({
                  stateDir: discovery.stateDir,
                  waitedMinutes: DesktopLocalService.SERVICE_START_WAIT_LIMIT_MINUTES,
                  reason: discovery.reason,
                })
              : new DesktopLocalServiceUnresponsiveError({
                  pid: discovery.runtime.pid,
                  origin: discovery.runtime.origin,
                  stateDir: discovery.stateDir,
                  ...(discovery.lowDiskFreeBytes === undefined
                    ? {}
                    : {
                        lowDisk: {
                          freeBytes: discovery.lowDiskFreeBytes,
                          onMac: environment.platform === "darwin",
                        },
                      }),
                });
      if (problem === null) break;
      yield* logBootstrapWarning("the local Studio service is not available", {
        reason: problem.message,
      });
      if (yield* Ref.get(state.quitting)) return;
      const answer = yield* askToRetryLocalService(problem.message);
      if (answer === "unavailable") return yield* problem;
      // A quit that arrived while the dialog was open wins over Retry.
      if (yield* Ref.get(state.quitting)) return;
      if (answer === "quit") {
        yield* Ref.set(state.quitting, true);
        yield* (yield* DesktopShutdown.DesktopShutdown).request;
        yield* (yield* ElectronApp.ElectronApp).quit;
        return;
      }
      discovery = yield* discoverLocalService;
    }
    if (discovery._tag === "running") {
      yield* localService.attach(discovery.service);
      yield* (yield* DesktopServerExposure.DesktopServerExposure).attachLocalService({
        port: discovery.service.runtime.port,
      });
      yield* logBootstrapInfo("bootstrap attached to the running Studio server", {
        pid: discovery.service.runtime.pid,
        origin: discovery.service.httpBaseUrl.href,
        baseDir: discovery.service.baseDir,
        serviceManaged: discovery.service.runtime.serviceManaged,
        installedService: discovery.service.installedService === true,
        serverVersion: discovery.service.descriptor.serverVersion,
      });
      if (!(yield* Ref.get(state.quitting))) {
        yield* desktopWindow.handleBackendReady(discovery.service.httpBaseUrl);
        yield* appActivation.start.pipe(
          Effect.catch((error) =>
            logStartupError("desktop app control socket unavailable", { error }),
          ),
        );
      }
      const exposure = yield* DesktopServerExposure.DesktopServerExposure;
      // A service that restarts on another port (a fleet update hands off to a
      // server on the default port) would leave every window calling the old one.
      yield* Effect.forkScoped(
        followLocalService({
          attached: localService.attached,
          answers: localService.answers,
          relocate: localService.relocate,
          recovered: (service) =>
            logBootstrapInfo("the Studio server answers again", {
              origin: service.httpBaseUrl.href,
            }).pipe(
              Effect.andThen(
                Effect.sync(() => broadcastBackendReady(Electron.BrowserWindow.getAllWindows())),
              ),
            ),
          reattach: (service) =>
            Effect.gen(function* () {
              if (yield* Ref.get(state.quitting)) return;
              yield* exposure.attachLocalService({ port: service.runtime.port });
              yield* localService.attach(service);
              yield* logBootstrapInfo("followed the Studio server to its new address", {
                pid: service.runtime.pid,
                origin: service.httpBaseUrl.href,
                serverVersion: service.descriptor.serverVersion,
              });
              // Windows read the address again on their next topology poll; this
              // wakes their reconnect now. No reload, so drafts and files stay.
              // Every open window hears it, installed pages included, and none
              // is opened: after the last window closed the app runs on, and a
              // routine restart must not bring a window back.
              yield* Effect.sync(() =>
                broadcastBackendReady(Electron.BrowserWindow.getAllWindows()),
              );
            }).pipe(
              // Logged, then failed again, so the next check retries it.
              Effect.catchCause((cause) =>
                logBootstrapWarning("could not follow the Studio server to its new address", {
                  origin: service.httpBaseUrl.href,
                  cause: String(cause),
                }).pipe(Effect.andThen(Effect.failCause(cause))),
              ),
            ),
        }),
      );
      return;
    }
  }

  // The backend inherits this process's environment, and its agents look up
  // their CLIs on PATH: wait for the login-shell refresh before starting it.
  yield* (yield* DesktopShellEnvironment.DesktopShellEnvironment).awaitInstalled;

  const pool = yield* DesktopBackendPool.DesktopBackendPool;
  const primaryBackend = yield* pool.primary;
  const serverExposure = yield* DesktopServerExposure.DesktopServerExposure;
  const wslBackend = yield* DesktopWslBackend.DesktopWslBackend;

  if (environment.isDevelopment && Option.isNone(environment.configuredBackendPort)) {
    return yield* new DesktopDevelopmentBackendPortRequiredError();
  }

  // Never beside an installed service: not on its port, not on its home, and on
  // the default home not at all (discovery already waited for it; this also
  // covers a receipt written meanwhile and development builds).
  const localServices = yield* DesktopLocalService.DesktopLocalService;
  const installedServices = yield* localServices.installedServices;
  const backendPortSelection = yield* resolveDesktopBackendPort(
    environment.configuredBackendPort,
    new Set([
      ...reservedServicePorts(installedServices),
      // A receipt without a port: the fleet installer's default is this one.
      ...(installedServices.some((service) => service.port === undefined)
        ? [DEFAULT_DESKTOP_BACKEND_PORT]
        : []),
    ]),
  );
  const backendPort = backendPortSelection.port;
  const refusal = embeddedBackendRefusal({
    services: installedServices,
    stateDir: environment.stateDir,
    port: backendPort,
    defaultHome: localServices.usesDefaultHome && !environment.isDevelopment,
  });
  if (refusal !== null) {
    return yield* new DesktopEmbeddedBackendRefusedError({ reason: refusal });
  }
  yield* logBootstrapInfo(
    backendPortSelection.selectedByScan
      ? "selected backend port via sequential scan"
      : "using configured backend port",
    {
      port: backendPort,
      ...(backendPortSelection.selectedByScan ? { startPort: DEFAULT_DESKTOP_BACKEND_PORT } : {}),
    },
  );

  if (settings.serverExposureMode !== environment.defaultDesktopSettings.serverExposureMode) {
    yield* logBootstrapInfo("bootstrap restoring persisted server exposure mode", {
      mode: settings.serverExposureMode,
    });
  }
  const serverExposureState = yield* serverExposure.configureFromSettings({ port: backendPort });
  const backendConfig = yield* serverExposure.backendConfig;
  yield* logBootstrapInfo("bootstrap resolved backend endpoint", {
    baseUrl: backendConfig.httpBaseUrl.href,
  });
  if (serverExposureState.endpointUrl) {
    yield* logBootstrapInfo("bootstrap enabled network access", {
      endpointUrl: serverExposureState.endpointUrl,
    });
  } else if (
    settings.serverExposureMode === "network-accessible" &&
    serverExposureState.mode === "local-only"
  ) {
    yield* logBootstrapWarning(
      "bootstrap fell back to local-only because no advertised network host was available",
    );
  }

  if (!(yield* Ref.get(state.quitting))) {
    // The main window waits for the primary backend. In wsl-only mode that is
    // the WSL backend, which can be slow to cold-boot — show a "Connecting to
    // WSL" splash immediately so the app feels responsive instead of presenting
    // no window until WSL is ready. (Dual mode opens fast off the Windows
    // primary, so no splash there.)
    if (settings.wslOnly === true && settings.wslBackendEnabled === true) {
      yield* desktopWindow.showConnectingSplash;
    }
    // This backend quits with the app, so an app restart may stop its work first.
    yield* localServices.markSpawned;
    yield* primaryBackend.start;
    yield* logBootstrapInfo("bootstrap backend start requested");
    yield* appActivation.start.pipe(
      Effect.tap(() => logBootstrapInfo("desktop app control socket ready")),
      Effect.catch((error) => logStartupError("desktop app control socket unavailable", { error })),
    );
    // Bring up the WSL backend if the user previously enabled it. The
    // primary is already starting; reconcile fires off the WSL register
    // in parallel rather than blocking primary readiness on a possibly
    // slow first wsl.exe spawn.
    yield* Effect.forkScoped(wslBackend.reconcile);
  }
}).pipe(Effect.withSpan("desktop.bootstrap"));

const startup = Effect.gen(function* () {
  const appIdentity = yield* DesktopAppIdentity.DesktopAppIdentity;
  const applicationMenu = yield* DesktopApplicationMenu.DesktopApplicationMenu;
  const electronApp = yield* ElectronApp.ElectronApp;
  const lifecycle = yield* DesktopLifecycle.DesktopLifecycle;
  const linuxUrlHandler = yield* DesktopLinuxUrlHandler.DesktopLinuxUrlHandler;
  const clerk = yield* DesktopClerk.DesktopClerk;
  const shellEnvironment = yield* DesktopShellEnvironment.DesktopShellEnvironment;
  const desktopSettings = yield* DesktopAppSettings.DesktopAppSettings;
  const preReadyElectronOptions = yield* DesktopPreReadyPlatform.DesktopPreReadyElectronOptions;
  const safeStorage = yield* ElectronSafeStorage.ElectronSafeStorage;
  const updates = yield* DesktopUpdates.DesktopUpdates;
  const environment = yield* DesktopEnvironment.DesktopEnvironment;

  // On macOS this applies the last probe's values and refreshes them in the
  // background; bootstrap awaits the refresh before it spawns a backend.
  yield* shellEnvironment.installIntoProcess;
  const hasCommandLinePasswordStore =
    preReadyElectronOptions.linuxPasswordStoreCommandLine !== null;
  const linuxElectronOptions =
    environment.platform === "linux" && !hasCommandLinePasswordStore
      ? DesktopPreReadyPlatform.resolveEarlyLinuxElectronOptionsFromProcess()
      : preReadyElectronOptions.linux;
  if (linuxElectronOptions !== null && !hasCommandLinePasswordStore) {
    if (
      linuxElectronOptions.passwordStore !== null ||
      preReadyElectronOptions.linux?.passwordStore !== null
    ) {
      yield* electronApp.removeCommandLineSwitch("password-store");
    }
    if (linuxElectronOptions.passwordStore !== null) {
      yield* electronApp.appendCommandLineSwitch(
        "password-store",
        linuxElectronOptions.passwordStore,
      );
    }
  }
  const userDataPath = yield* appIdentity.resolveUserDataPath;
  yield* electronApp.setPath("userData", userDataPath);
  yield* logStartupInfo("runtime logging configured", { logDir: environment.logDir });
  yield* desktopSettings.load;

  if (linuxElectronOptions !== null) {
    yield* logStartupInfo("linux password store configured", {
      passwordStore: hasCommandLinePasswordStore
        ? "command-line"
        : (linuxElectronOptions.passwordStore ?? "electron-default"),
      xdgCurrentDesktop: process.env.XDG_CURRENT_DESKTOP ?? null,
      xdgSessionDesktop: process.env.XDG_SESSION_DESKTOP ?? null,
    });
  }

  yield* appIdentity.configureBeforeReady;
  yield* lifecycle.register;
  yield* clerk.configure;

  yield* electronApp.whenReady.pipe(
    Effect.withSpan("desktop.electron.whenReady"),
    Effect.catchCause((cause) => fatalStartupCause("whenReady", cause)),
  );
  yield* logStartupInfo("app ready");
  // Opened from the disk image (or a translocated copy): offer to install into
  // Applications before anything records this path, starts the backend or
  // checks for updates. Installing relaunches from Applications.
  const selfInstallContext = yield* Effect.context<never>();
  const selfInstall = yield* Effect.promise(() =>
    runElectronSelfInstall({
      platform: environment.platform,
      isPackaged: environment.isPackaged,
      workDir: userDataPath,
      log: (message, data) => {
        void Effect.runPromiseWith(selfInstallContext)(logStartupInfo(message, data ?? {}));
      },
    }),
  ).pipe(
    Effect.catchCause((cause) =>
      logStartupError("app install step unavailable", { cause: Cause.pretty(cause) }).pipe(
        Effect.as<SelfInstallOutcome>({ kind: "continue", reason: "error" }),
      ),
    ),
  );
  if (selfInstall.kind === "exit") {
    yield* logStartupInfo("quitting for the installed app", { reason: selfInstall.reason });
    yield* electronApp.exit(0);
    return yield* Effect.never;
  }
  // A disk-image copy kept running ("Not now") takes the lock only now, after
  // its install dialogs: with a Persi already open on this profile, that one
  // comes forward and this copy quits, so the Dock shows one Persi.
  if (
    macHandsOverAfterInstall(
      macInstanceLockTiming({
        platform: environment.platform,
        isPackaged: environment.isPackaged,
        execPath: process.execPath,
      }),
      Electron.app,
    )
  ) {
    yield* logStartupInfo("another Persi is open with this profile; handing over to it");
    yield* electronApp.exit(0);
    return yield* Effect.never;
  }
  // An install updated from a release with an earlier bundle name (such as
  // "SpecWeave Studio (Alpha).app") renames itself before anything starts:
  // a script moves the bundle once this process has exited and reopens it.
  const bundleRename = yield* Effect.sync(() =>
    MacBundleName.startBundleRenameIfNeeded({
      platform: environment.platform,
      isPackaged: environment.isPackaged,
      execPath: process.execPath,
      appVersion: environment.appVersion,
      pid: process.pid,
      workDir: userDataPath,
      env: process.env,
    }),
  ).pipe(
    Effect.catchCause((cause) =>
      logStartupError("app bundle rename unavailable", { cause: Cause.pretty(cause) }).pipe(
        Effect.as<MacBundleName.BundleRenamePlan>({ kind: "skip", reason: "error" }),
      ),
    ),
  );
  if (bundleRename.kind === "rename") {
    yield* logStartupInfo("renaming app bundle", {
      from: bundleRename.current,
      to: bundleRename.target,
    });
    yield* electronApp.exit(0);
    return yield* Effect.never;
  }
  // After that rename, background jobs that ran from the old bundle path run from this one.
  const repairAgentsAfterRename = Effect.sync(() =>
    repairLaunchAgentsAfterRename({
      platform: environment.platform,
      isPackaged: environment.isPackaged,
      execPath: process.execPath,
    }),
  ).pipe(
    Effect.flatMap((result) =>
      result.rewritten.length > 0
        ? logStartupInfo("pointed launch agents at the renamed app", { ...result })
        : Effect.void,
    ),
    Effect.catchCause((cause) =>
      logStartupError("could not update launch agents after the rename", {
        cause: Cause.pretty(cause),
      }),
    ),
  );
  // A service installed from the bundled command starts through a launcher that names the old executable.
  const repairLaunchersAfterRename = Effect.sync(() =>
    repairPinnedLaunchersAfterRename({
      platform: environment.platform,
      isPackaged: environment.isPackaged,
      execPath: process.execPath,
      baseDir: environment.baseDir,
    }),
  ).pipe(
    Effect.flatMap((rewritten) =>
      rewritten.length > 0
        ? logStartupInfo("pointed service launchers at the renamed app", { rewritten })
        : Effect.void,
    ),
    Effect.catchCause((cause) =>
      logStartupError("could not update service launchers after the rename", {
        cause: Cause.pretty(cause),
      }),
    ),
  );
  // Launchers first: an agent reloaded below may start the service through one.
  yield* repairLaunchersAfterRename;
  yield* repairAgentsAfterRename;
  // An update that renamed the bundle left Dock tiles on the deleted old bundle.
  yield* Effect.forkScoped(
    Effect.promise(() =>
      repairDockTilesAfterRename({
        platform: environment.platform,
        isPackaged: environment.isPackaged,
        execPath: process.execPath,
      }),
    ).pipe(
      Effect.flatMap((repaired) =>
        repaired.length > 0
          ? logStartupInfo("pointed Dock tiles at the renamed app", { repaired })
          : Effect.void,
      ),
      Effect.catchCause((cause) =>
        logStartupError("could not update Dock tiles after the rename", {
          cause: Cause.pretty(cause),
        }),
      ),
    ),
  );
  // The first launch of each version re-registers the bundle so macOS draws its current icon.
  const iconRefreshContext = yield* Effect.context<never>();
  yield* Effect.forkScoped(
    Effect.promise(() =>
      refreshMacIconAfterUpdate({
        platform: environment.platform,
        isPackaged: environment.isPackaged,
        execPath: process.execPath,
        appVersion: environment.appVersion,
        stateDir: environment.stateDir,
        canAsk: !isDesktopOffscreenTest(),
        whenWindowShown: () => Effect.runPromiseWith(iconRefreshContext)(whenFirstWindowShown),
        ask: async (prompt) =>
          (
            await Electron.dialog.showMessageBox({
              type: "info",
              message: prompt.title,
              detail: prompt.detail,
              buttons: [...prompt.buttons],
              defaultId: 0,
              cancelId: 1,
              noLink: true,
            })
          ).response,
        log: (message, data) => {
          void Effect.runPromiseWith(iconRefreshContext)(logStartupInfo(message, data ?? {}));
        },
      }),
    ).pipe(
      Effect.catchCause((cause) =>
        logStartupError("could not refresh the app icon", { cause: Cause.pretty(cause) }),
      ),
    ),
  );
  // After a manual install both apps can sit side by side; the older copy goes to the Trash.
  yield* Effect.forkScoped(
    Effect.promise(() =>
      MacBundleName.trashLegacySiblings({
        platform: environment.platform,
        isPackaged: environment.isPackaged,
        execPath: process.execPath,
        trashItem: (path) => Electron.shell.trashItem(path),
      }),
    ).pipe(
      Effect.flatMap((removed) =>
        removed.length > 0
          ? logStartupInfo("moved earlier app copies to the Trash", { removed })
          : Effect.void,
      ),
      Effect.catchCause((cause) =>
        logStartupError("could not remove an earlier app copy", { cause: Cause.pretty(cause) }),
      ),
      // Again once the earlier copies are gone, for a command, a launcher or a background job
      // that pointed into one of them.
      Effect.andThen(repairLaunchersAfterRename),
      Effect.andThen(repairAgentsAfterRename),
      Effect.andThen(repairCommandLineToolAtLaunch()),
      Effect.catchCause((cause) =>
        logStartupError("could not repair the specwithcode command", {
          cause: Cause.pretty(cause),
        }),
      ),
    ),
  );
  // A specwithcode command that points into a copy of the app that is gone (moved or deleted) is
  // pointed at this app right away, not only after the slower trash step above.
  yield* Effect.forkScoped(
    repairCommandLineToolAtLaunch().pipe(
      Effect.catchCause((cause) =>
        logStartupError("could not repair the specwithcode command", {
          cause: Cause.pretty(cause),
        }),
      ),
    ),
  );
  if (environment.platform === "linux") {
    const selectedBackend = yield* safeStorage.selectedStorageBackend;
    yield* logStartupInfo("safe storage ready", {
      backend: Option.getOrElse(selectedBackend, () => "unknown"),
    });
  }
  yield* appIdentity.configure;
  yield* applicationMenu.configure;
  // "Include pre-releases" is the attached service's setting when there is one: the windows show
  // and change that service's settings, not the app's own. Registered before configure, whose
  // first check may run before bootstrap has found the service; until then nothing is taken or
  // dropped on the app's own file.
  const settingsLocalService = yield* DesktopLocalService.DesktopLocalService;
  yield* updates.registerServerSettingsPath(
    Effect.gen(function* () {
      const attached = yield* settingsLocalService.attached;
      return updaterSettingsPath(
        {
          attached: Option.getOrNull(attached),
          ownsBundledService: yield* settingsLocalService.ownsBundledService,
          localEnvironmentEnabled: (yield* desktopSettings.get).localEnvironmentEnabled,
        },
        environment.path.join,
      );
    }),
  );
  yield* updates.configure;
  // A Mac that slept through the hourly poll checks again on wake, unlock or
  // when a Studio window comes forward, so a downloaded update is usually
  // waiting behind "Restart to update" by the time someone sits down.
  const powerMonitor = yield* ElectronPowerMonitor.ElectronPowerMonitor;
  const updateContext = yield* Effect.context<never>();
  const FOCUS_STALE_CHECK_MIN_INTERVAL_MS = 60_000;
  let lastFocusStaleCheckAt = 0;
  const checkIfStale = (reason: string) => () => {
    void Effect.runPromiseWith(updateContext)(
      Effect.gen(function* () {
        if (reason === "focus") {
          const now = yield* Clock.currentTimeMillis;
          if (now - lastFocusStaleCheckAt < FOCUS_STALE_CHECK_MIN_INTERVAL_MS) return;
          lastFocusStaleCheckAt = now;
        }
        yield* updates.checkIfStale(reason);
      }),
    );
  };
  // Waking also has every window check its connections now: sockets to other
  // machines rarely survive a sleep, and a window in the background would
  // otherwise wait out its retry timer.
  const wakeWindows = () => {
    broadcastSystemResume(Electron.BrowserWindow.getAllWindows());
  };
  yield* powerMonitor.onSimpleEvent("resume", () => {
    checkIfStale("resume")();
    wakeWindows();
  });
  yield* powerMonitor.onSimpleEvent("unlock-screen", () => {
    checkIfStale("unlock")();
    wakeWindows();
  });
  // Before this Mac sleeps the main process tells its server, with the desktop
  // service credential, so coordinator standbys hear of the sleep with no window
  // open. Sleep moves no thread.
  const handoffWindow = yield* DesktopWindow.DesktopWindow;
  const sleepLocalService = yield* DesktopLocalService.DesktopLocalService;
  const sleepPool = yield* DesktopBackendPool.DesktopBackendPool;
  const sleepAuth = yield* DesktopLocalEnvironmentAuth.DesktopLocalEnvironmentAuth;
  const sleepHttpClient = yield* HttpClient.HttpClient;
  const localServer = Effect.gen(function* () {
    const attached = yield* sleepLocalService.attached;
    const primaryConfig = Option.isSome(attached)
      ? Option.none()
      : yield* (yield* sleepPool.primary).currentConfig;
    const httpBaseUrl = Option.isSome(attached)
      ? attached.value.httpBaseUrl
      : Option.isSome(primaryConfig)
        ? primaryConfig.value.httpBaseUrl
        : null;
    if (httpBaseUrl === null) {
      return yield* new DesktopSuspendNoticeError({ reason: "no local server is running" });
    }
    return { httpBaseUrl, bearerToken: yield* sleepAuth.getBearerToken };
  });
  const idleSettings = yield* DesktopAppSettings.DesktopAppSettings;
  const idleConfig = yield* DesktopConfig.DesktopConfig;
  const idleUpdater = makeIdleAppUpdate({
    preferences: idleSettings.get.pipe(
      Effect.map((value) => ({
        ...value.updatePreferences,
        automaticUpdatesAllowed: !idleConfig.disableAutoUpdate,
      })),
    ),
    state: updates.getState,
    idleSeconds: powerMonitor.getSystemIdleTime,
    session: Effect.gen(function* () {
      // Every backend the updater stops needs an idle lease. Secondary/WSL
      // backends currently have separate auth, so defer rather than stop them.
      if ((yield* sleepPool.list).length > 1) return null;
      const target = yield* localServer;
      return {
        prepare: (input: Parameters<IdleUpdateSession["prepare"]>[0]) =>
          prepareIdleAppUpdate(target, input).pipe(
            Effect.provideService(HttpClient.HttpClient, sleepHttpClient),
          ),
        current: Effect.gen(function* () {
          if ((yield* sleepPool.list).length > 1) return false;
          const current = yield* localServer;
          return (
            current.httpBaseUrl.href === target.httpBaseUrl.href &&
            current.bearerToken === target.bearerToken
          );
        }).pipe(Effect.catchCause(() => Effect.succeed(false))),
      };
    }).pipe(Effect.catchCause(() => Effect.succeed(null))),
    install: (version, beforeQuit, afterFailure) =>
      updates.installPrepared(version, { beforeQuit, afterFailure }),
  });
  yield* idleUpdater.tick.pipe(
    Effect.andThen(Effect.sleep(Duration.seconds(30))),
    Effect.forever,
    Effect.forkScoped,
  );
  // A sleep is only told to this Mac's server, so coordinator standbys never read it
  // as silence; it moves nothing (1390 AC-36). On wake or unlock (macOS) the server
  // settles a lid close an earlier release sent, and the wake card shows if work moved.
  const awayOnMac = environment.platform === "darwin";
  const handoffDispatch = (action: string) =>
    handoffWindow.dispatchMenuAction(action, { reveal: false, target: "main" });
  yield* registerHandoffSleepNotice(
    powerMonitor,
    notifyServerOfSuspend(localServer).pipe(
      Effect.provideService(HttpClient.HttpClient, sleepHttpClient),
    ),
  );
  if (awayOnMac) {
    yield* registerAwayWakeNotice(
      powerMonitor,
      handoffDispatch,
      powerMonitor.isOnBatteryPower.pipe(
        Effect.flatMap((onBattery) => notifyServerOfAwayWake(localServer, onBattery)),
        Effect.provideService(HttpClient.HttpClient, sleepHttpClient),
      ),
    );
  }
  yield* electronApp.on("browser-window-focus", checkIfStale("focus"));
  yield* DesktopRemoteUpdates.listen;
  yield* linuxUrlHandler.register;
  yield* bootstrap.pipe(Effect.catchCause((cause) => fatalStartupCause("bootstrap", cause)));
}).pipe(Effect.withSpan("desktop.startup"));

const scopedProgram = Effect.scoped(
  Effect.gen(function* () {
    const runId = yield* makeDesktopRunId;
    yield* Effect.annotateLogsScoped({ scope: "desktop", runId });
    yield* Effect.annotateCurrentSpan({ scope: "desktop", runId });

    const shutdown = yield* DesktopShutdown.DesktopShutdown;
    const rendererHistory = yield* DesktopRendererHistory.DesktopRendererHistory;

    yield* Effect.addFinalizer(() =>
      // Stop every backend in the pool, not just the primary. The
      // electronApp.quit() path can race ahead of the layer-scope
      // cascade, so leaving the WSL instance for its parent scope
      // finalizer means it gets hard-killed by the OS instead of
      // receiving SIGTERM + grace.
      stopAllPoolInstances().pipe(
        Effect.ensuring(rendererHistory.shutdown),
        Effect.ensuring(shutdown.markComplete),
      ),
    );

    yield* startup;
    yield* shutdown.awaitRequest;
  }),
);

export const program = scopedProgram.pipe(Effect.withSpan("desktop.app"));
