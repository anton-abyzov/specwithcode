import * as MacPermissions from "./permissions/MacPermissions.ts";
for (const stream of [process.stdout, process.stderr]) {
  stream.on("error", (err: NodeJS.ErrnoException) => {
    if (err.code !== "EPIPE") throw err;
  });
}

import * as NodeHttpClient from "@effect/platform-node/NodeHttpClient";
import * as NodeRuntime from "@effect/platform-node/NodeRuntime";
import * as NodeServices from "@effect/platform-node/NodeServices";
// @effect-diagnostics-next-line nodeBuiltinImport:off - Version output must flush before Electron exits, without acquiring the runtime.
import * as NodeFS from "node:fs";
import * as NodeOS from "node:os";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";

import * as Electron from "electron";

import * as NetService from "@specweave-studio/shared/Net";
import { HostProcessArchitecture, HostProcessPlatform } from "@specweave-studio/shared/hostProcess";
import type { RemoteStudioRunnerOptions } from "@specweave-studio/ssh/tunnel";
import serverPackageJson from "../../server/package.json" with { type: "json" };

import * as DesktopIpc from "./ipc/DesktopIpc.ts";
import * as ElectronApp from "./electron/ElectronApp.ts";
import * as ElectronDialog from "./electron/ElectronDialog.ts";
import * as ElectronMenu from "./electron/ElectronMenu.ts";
import * as ElectronPowerMonitor from "./electron/ElectronPowerMonitor.ts";
import * as ElectronProtocol from "./electron/ElectronProtocol.ts";
import * as ElectronSafeStorage from "./electron/ElectronSafeStorage.ts";
import * as ElectronShell from "./electron/ElectronShell.ts";
import * as ElectronTheme from "./electron/ElectronTheme.ts";
import * as ElectronMacSwapUpdater from "./electron/ElectronMacSwapUpdater.ts";
import * as ElectronUpdater from "./electron/ElectronUpdater.ts";
import * as ElectronWindow from "./electron/ElectronWindow.ts";
import * as DesktopApp from "./app/DesktopApp.ts";
import * as DesktopAppActivation from "./app/DesktopAppActivation.ts";
import * as DesktopAppIdentity from "./app/DesktopAppIdentity.ts";
import * as DesktopConnectionCatalogStore from "./app/DesktopConnectionCatalogStore.ts";
import * as DesktopClerk from "./app/DesktopClerk.ts";
import * as DesktopApplicationMenu from "./window/DesktopApplicationMenu.ts";
import * as DesktopAssets from "./app/DesktopAssets.ts";
import * as DesktopBackendConfiguration from "./backend/DesktopBackendConfiguration.ts";
import * as DesktopBackendPool from "./backend/DesktopBackendPool.ts";
import * as DesktopLocalEnvironmentAuth from "./backend/DesktopLocalEnvironmentAuth.ts";
import * as DesktopLocalService from "./backend/DesktopLocalService.ts";
import * as DesktopNetworkInterfaces from "./backend/DesktopNetworkInterfaces.ts";
import * as DesktopEnvironment from "./app/DesktopEnvironment.ts";
import * as DesktopLifecycle from "./app/DesktopLifecycle.ts";
import * as DesktopLinuxUrlHandler from "./app/DesktopLinuxUrlHandler.ts";
import * as DesktopLooseFileGrant from "./app/DesktopLooseFileGrant.ts";
import * as DesktopLiveSelection from "./app/DesktopLiveSelection.ts";
import * as DesktopLiveAgent from "./liveAgent/liveAgentIpc.ts";
import * as DesktopOpenFile from "./app/DesktopOpenFile.ts";
import * as DesktopShutdown from "./app/DesktopShutdown.ts";
import * as DesktopObservability from "./app/DesktopObservability.ts";
import * as DesktopServerExposure from "./backend/DesktopServerExposure.ts";
import * as DesktopClientSettings from "./settings/DesktopClientSettings.ts";
import * as DesktopSavedEnvironments from "./settings/DesktopSavedEnvironments.ts";
import * as DesktopSnapShot from "./snapShot/DesktopSnapShot.ts";
import * as QuickEntry from "./quickEntry/QuickEntryWindow.ts";
import * as DesktopAppSettings from "./settings/DesktopAppSettings.ts";
import * as DesktopPreReadyFileSystem from "./app/DesktopPreReadyFileSystem.ts";
import * as DesktopPreReadyPlatform from "./app/DesktopPreReadyPlatform.ts";
import * as DesktopShellEnvironment from "./shell/DesktopShellEnvironment.ts";
import * as DesktopSshEnvironment from "./ssh/DesktopSshEnvironment.ts";
import * as DesktopSshPasswordPrompts from "./ssh/DesktopSshPasswordPrompts.ts";
import * as DesktopState from "./app/DesktopState.ts";
import * as DesktopLegacyLocalStorage from "./app/DesktopLegacyLocalStorage.ts";
import * as DesktopTelemetryPublisher from "./telemetry/DesktopTelemetryPublisher.ts";
import * as DesktopRendererHistory from "./telemetry/DesktopRendererHistory.ts";
import * as DesktopCrashReporter from "./telemetry/DesktopCrashReporter.ts";
import * as DesktopUpdates from "./updates/DesktopUpdates.ts";
import * as BrowserImport from "./preview/BrowserImport/BrowserImport.ts";
import * as ExternalBrowsers from "./preview/ExternalBrowsers.ts";
import * as LinuxBrowserSecret from "./preview/BrowserImport/LinuxBrowserSecret.ts";
import * as BrowserSession from "./preview/BrowserSession.ts";
import * as DesktopBrowserHost from "./preview/DesktopBrowserHost.ts";
import * as PreviewManager from "./preview/Manager.ts";
import * as DesktopWindow from "./window/DesktopWindow.ts";
import * as DesktopWslBackend from "./wsl/DesktopWslBackend.ts";
import * as DesktopWslEnvironment from "./wsl/DesktopWslEnvironment.ts";
import * as DesktopWslServerTree from "./wsl/DesktopWslServerTree.ts";
import * as ArtifactAppGrants from "./artifactApps/ArtifactAppGrants.ts";
import * as ArtifactAppIconFiles from "./artifactApps/ArtifactAppIconFiles.ts";
import * as ArtifactAppInstaller from "./artifactApps/ArtifactAppInstaller.ts";
import * as ArtifactAppPowerService from "./artifactApps/ArtifactAppPowerService.ts";
import * as ArtifactAppPowersHost from "./artifactApps/ArtifactAppPowersHost.ts";
import * as ArtifactAppRecords from "./artifactApps/ArtifactAppRecords.ts";
import * as ArtifactAppRouting from "./artifactApps/ArtifactAppRouting.ts";
import * as ArtifactAppShimRecords from "./artifactApps/ArtifactAppShimRecords.ts";
import * as ArtifactAppShims from "./artifactApps/ArtifactAppShims.ts";
import * as ArtifactAppWindows from "./artifactApps/ArtifactAppWindows.ts";

import { configureDesktopOffscreenTest } from "./electron/DesktopOffscreen.ts";
import { installDesktopProcessErrorGuards } from "./electron/DesktopProcessErrorGuard.ts";

// Older desktops may launch this executable as a standalone pairing CLI.
// Fail before starting a window or attempting another local service attach.
if (process.argv[1] === "pair" && process.argv.includes("--base-dir")) {
  Electron.app.exit(1);
}

configureDesktopOffscreenTest();
installDesktopProcessErrorGuards();
// Before anything yields: the open-url that launched the app is dropped unless someone listens.
const earlyArtifactAppLaunches = ArtifactAppRouting.bufferEarlyArtifactAppLaunches(Electron.app);
// The same for a board opened from Finder: macOS sends `open-file` before the app is ready.
const earlyOpenFiles = DesktopOpenFile.bufferEarlyOpenFiles(Electron.app);

if (process.argv.includes("--version")) {
  try {
    NodeFS.writeSync(process.stdout.fd, `${Electron.app.getVersion()}\n`);
  } catch (error) {
    if (!(error instanceof Error) || !("code" in error) || error.code !== "EPIPE") throw error;
  }
  Electron.app.exit(0);
}

const layerDesktopEnvironment = Layer.unwrap(
  Effect.gen(function* () {
    const metadata = yield* Effect.service(ElectronApp.ElectronApp).pipe(
      Effect.flatMap((app) => app.metadata),
    );
    const platform = yield* HostProcessPlatform;
    const processArch = yield* HostProcessArchitecture;
    return DesktopEnvironment.layer({
      dirname: __dirname,
      homeDirectory: NodeOS.homedir(),
      platform,
      processArch,
      ...metadata,
    });
  }),
);

// The remote runs the exact release this app is on, from its self-contained
// archive, so it needs neither Node nor npm. Development points the remote at
// a source checkout instead so the two sides can be iterated together.
const resolveDesktopSshCliRunner = (
  environment: DesktopEnvironment.DesktopEnvironment["Service"],
): RemoteStudioRunnerOptions => {
  const devRemoteEntryPath = Option.getOrUndefined(environment.devRemoteStudioServerEntryPath);
  if (environment.isDevelopment && devRemoteEntryPath !== undefined) {
    return {
      nodeScriptPath: devRemoteEntryPath,
      nodeEngineRange: serverPackageJson.engines.node,
    };
  }
  return { archiveVersion: environment.appVersion };
};

const layerDesktopSshEnvironment = Layer.unwrap(
  Effect.gen(function* () {
    const environment = yield* DesktopEnvironment.DesktopEnvironment;
    return DesktopSshEnvironment.layer({
      resolveCliRunner: Effect.succeed(resolveDesktopSshCliRunner(environment)),
    });
  }),
);

const layerElectron = Layer.mergeAll(
  ElectronApp.layer,
  ElectronDialog.layer,
  ElectronMenu.layer,
  ElectronPowerMonitor.layer,
  ElectronProtocol.layer,
  ElectronSafeStorage.layer,
  ElectronShell.layer,
  ElectronTheme.layer,
  // Squirrel.Mac only installs updates signed like the running app, so
  // unsigned Mac builds install by swapping the app bundle instead.
  ElectronMacSwapUpdater.shouldUseMacSwapUpdater()
    ? ElectronMacSwapUpdater.layer
    : ElectronUpdater.layer,
  // Desktop IPC answers only app windows, so it reads the same window service.
  DesktopIpc.layer(Electron.ipcMain).pipe(Layer.provideMerge(ElectronWindow.layer)),
);

const layerDesktopFoundation = Layer.mergeAll(
  MacPermissions.layer,
  DesktopState.layer,
  DesktopShutdown.layer,
  DesktopLegacyLocalStorage.layer,
  DesktopAppSettings.layer,
  DesktopClientSettings.layer,
  DesktopConnectionCatalogStore.layer.pipe(Layer.provideMerge(DesktopSavedEnvironments.layer)),
  DesktopAssets.layer,
  DesktopObservability.layer,
  DesktopRendererHistory.layer,
  // Crash reports: on by default, off via STUDIO_CRASH_REPORTS=false or the
  // server setting. Never blocks startup; sends are detached and time-boxed.
  DesktopCrashReporter.layer,
).pipe(Layer.provideMerge(layerDesktopEnvironment));

const layerDesktopSsh = layerDesktopSshEnvironment.pipe(
  Layer.provideMerge(DesktopSshPasswordPrompts.layer()),
);

const layerDesktopServerExposure = DesktopServerExposure.layer.pipe(
  Layer.provideMerge(DesktopNetworkInterfaces.layer),
  Layer.provideMerge(layerDesktopFoundation),
);

const layerDesktopPreview = PreviewManager.layer.pipe(
  Layer.provideMerge(DesktopBrowserHost.layer),
  // Merged rather than provided so the IPC handlers can reach the import
  // service alongside the manager; both sit on the same BrowserSession.
  Layer.provideMerge(BrowserImport.layer.pipe(Layer.provide(LinuxBrowserSecret.layer))),
  // Opens links and pages in an installed browser profile; the window's link
  // handler and the IPC handlers both reach it from here.
  Layer.provideMerge(ExternalBrowsers.layer),
  Layer.provideMerge(BrowserSession.layer),
  Layer.provideMerge(layerDesktopFoundation),
);

const layerDesktopWindow = DesktopWindow.layer.pipe(
  Layer.provideMerge(layerDesktopServerExposure),
  Layer.provideMerge(layerDesktopPreview),
);

const layerDesktopSnapShot = DesktopSnapShot.layer.pipe(
  Layer.provideMerge(layerDesktopWindow),
  Layer.provideMerge(layerDesktopFoundation),
);
// The quick pop-up: its own window and shortcut, beside capture.
const layerDesktopQuickEntry = QuickEntry.layer.pipe(Layer.provideMerge(layerDesktopSnapShot));
const layerDesktopAppActivation = DesktopAppActivation.layer.pipe(
  Layer.provide(layerDesktopWindow),
);

// Pool layer instantiates the backend factory once for the Windows
// primary instance and exposes it via pool.primary. Consumers go through
// the pool now; the legacy DesktopBackendManager service is gone. The
// WSL second instance gets registered later in the migration. See
// DesktopBackendPool.ts header for the full rollout plan.
const layerDesktopBackend = DesktopBackendPool.layer.pipe(
  Layer.provideMerge(DesktopAppIdentity.layer),
  Layer.provideMerge(DesktopBackendConfiguration.layer),
  Layer.provideMerge(DesktopWslEnvironment.layer),
  Layer.provideMerge(DesktopWslServerTree.layer),
  Layer.provideMerge(DesktopTelemetryPublisher.layer),
  Layer.provideMerge(layerDesktopWindow),
);

// WSL orchestrator hangs off the backend layer because it needs the
// pool + configuration + serverExposure; it pulls NetService and the
// foundation services through the same provideMerge chain.
const layerDesktopWslBackend = DesktopWslBackend.layer.pipe(
  Layer.provideMerge(layerDesktopBackend),
);

// The installed Studio service may already own this machine's Studio home; the
// desktop then attaches to it instead of starting a second backend on one store.
const layerDesktopLocalService = DesktopLocalService.layer.pipe(
  Layer.provideMerge(layerDesktopFoundation),
);

const layerDesktopLocalEnvironmentAuth = DesktopLocalEnvironmentAuth.layer.pipe(
  Layer.provideMerge(layerDesktopBackend),
  Layer.provideMerge(layerDesktopLocalService),
);

// Installed pages. One record store for the process: each built store has its own write lock.
const layerArtifactAppRecords = Layer.unwrap(
  Effect.gen(function* () {
    const environment = yield* DesktopEnvironment.DesktopEnvironment;
    // Beside desktop-settings.json and the other desktop stores.
    return ArtifactAppRecords.layer(
      environment.path.join(environment.stateDir, ArtifactAppRecords.ARTIFACT_APPS_RECORD_FILE),
    );
  }),
);

// The person's answers about a page's desktop powers, beside the record of installs.
const layerArtifactAppGrants = Layer.unwrap(
  Effect.gen(function* () {
    const environment = yield* DesktopEnvironment.DesktopEnvironment;
    return ArtifactAppGrants.layer(
      environment.path.join(environment.stateDir, ArtifactAppGrants.ARTIFACT_APP_GRANTS_FILE),
    );
  }),
);

// What the shell keeps about macOS shim launchers (their code hashes) and the pages to reopen.
const layerArtifactAppShimRecords = Layer.unwrap(
  Effect.gen(function* () {
    const environment = yield* DesktopEnvironment.DesktopEnvironment;
    return ArtifactAppShimRecords.layer(environment.stateDir);
  }),
);

// Each installed page's own icon, drawn once and kept beside the shim records.
const layerArtifactAppIconFiles = Layer.unwrap(
  Effect.gen(function* () {
    const environment = yield* DesktopEnvironment.DesktopEnvironment;
    return ArtifactAppIconFiles.layer(environment.stateDir, NodeOS.release()).pipe(
      Layer.provide(ArtifactAppPowersHost.layerElectron),
    );
  }),
);

const layerArtifactApps = Layer.mergeAll(
  ArtifactAppShims.layer.pipe(Layer.provide(ArtifactAppShims.layerElectronShimServer)),
  ArtifactAppPowerService.layer.pipe(Layer.provide(ArtifactAppPowersHost.layerElectron)),
  ArtifactAppRouting.layer(earlyArtifactAppLaunches),
).pipe(
  // One installer: the shim server checks shims against the launchers it wrote.
  Layer.provideMerge(ArtifactAppInstaller.layer),
  Layer.provideMerge(layerArtifactAppIconFiles),
  // One host for all: the consent dialog uses the install confirmation's dialog seam.
  Layer.provide(ArtifactAppInstaller.layerElectronHost),
  Layer.provideMerge(ArtifactAppWindows.layer),
  Layer.provideMerge(layerArtifactAppGrants),
  Layer.provideMerge(layerArtifactAppShimRecords),
  Layer.provideMerge(layerArtifactAppRecords),
);

const layerDesktopApplication = Layer.mergeAll(
  DesktopLifecycle.layer,
  layerDesktopAppActivation,
  DesktopApplicationMenu.layer.pipe(Layer.provide(DesktopLiveSelection.layer)),
  DesktopLinuxUrlHandler.layer,
  DesktopOpenFile.layer(earlyOpenFiles),
  // Asks this machine's server for a one-file grant on a board Finder opened (1728).
  DesktopLooseFileGrant.layer,
  DesktopShellEnvironment.layer,
  layerDesktopSsh,
  layerArtifactApps,
).pipe(
  // Persi Hands on macOS: the session owner, its settings bridge and shortcut (1884).
  Layer.provideMerge(DesktopLiveAgent.layer),
  Layer.provideMerge(layerDesktopQuickEntry),
  Layer.provideMerge(DesktopUpdates.layer),
  Layer.provideMerge(layerDesktopWslBackend),
  Layer.provideMerge(layerDesktopLocalEnvironmentAuth),
);

// Clerk resolves userData before Electron is ready, so it gets the synchronous FileSystem.
const layerDesktopClerk = DesktopClerk.layer.pipe(
  Layer.provide(DesktopPreReadyFileSystem.layer),
  Layer.provideMerge(ElectronShell.layer),
  Layer.provideMerge(layerDesktopEnvironment),
  Layer.provideMerge(NodeServices.layer),
  Layer.provideMerge(ElectronApp.layer),
);

const layerDesktopApplicationRuntime = layerDesktopApplication.pipe(
  Layer.provideMerge(NodeServices.layer),
  Layer.provideMerge(NodeHttpClient.layerUndici),
  Layer.provideMerge(NetService.layer),
  Layer.provideMerge(layerElectron),
);

// Acquire strict pre-ready setup before Clerk. Nothing before the Clerk bridge
// may yield, or Electron can emit ready before Clerk registers its scheme.
const layerDesktopRuntime = layerDesktopClerk.pipe(
  Layer.flatMap((clerkContext) =>
    layerDesktopApplicationRuntime.pipe(Layer.provideMerge(Layer.succeedContext(clerkContext))),
  ),
  Layer.provideMerge(DesktopPreReadyPlatform.layer),
);

DesktopApp.program.pipe(Effect.provide(layerDesktopRuntime), NodeRuntime.runMain);
