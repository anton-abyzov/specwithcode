import { installShareDownloads, pickSaveFile } from "./methods/shareBundleDialogs.ts";
import * as Effect from "effect/Effect";

import { receiveProviderAuthCallback, cancelProviderAuthCallback } from "./methods/providerAuth.ts";
import * as DesktopIpc from "./DesktopIpc.ts";
import { installNotificationBadge } from "./methods/notificationBadge.ts";
import { installThreadNotifications } from "./methods/threadNotifications.ts";
import { installKeepAwake } from "./methods/keepAwake.ts";
import { commandLineTool } from "./methods/commandLineTool.ts";
import { installComputerUse } from "./methods/computerUse.ts";
import { installScreenShare } from "./methods/screenShare.ts";
import { installServiceUpdates } from "./methods/serviceUpdates.ts";
import { requestManagedUpdateConsent } from "./methods/managedUpdates.ts";
import { getClientSettings, setClientSettings } from "./methods/clientSettings.ts";
import {
  clearConnectionCatalog,
  getConnectionCatalog,
  setConnectionCatalog,
} from "./methods/connectionCatalog.ts";
import {
  getLocalEnvironmentEnabled,
  getOwnsBundledService,
  setLocalEnvironmentEnabled,
} from "./methods/localEnvironment.ts";
import {
  checkTailscaleHttps,
  getAdvertisedEndpoints,
  getServerExposureState,
  setServerExposureMode,
  setTailscaleServeEnabled,
} from "./methods/serverExposure.ts";
import {
  bootstrapSshBearerSession,
  disconnectSshEnvironment,
  discoverSshHosts,
  ensureSshEnvironment,
  fetchSshEnvironmentDescriptor,
  fetchSshSessionState,
  issueSshWebSocketTicket,
  resolveSshHost,
  resolveSshPasswordPrompt,
} from "./methods/sshEnvironment.ts";
import {
  checkForUpdate,
  checkForUpdateIfStale,
  downloadUpdate,
  getUpdateState,
  installUpdate,
  markRestartTrace,
  setUpdateChannel,
} from "./methods/updates.ts";
import {
  getAppBranding,
  getLocalEnvironmentBootstraps,
  getLocalEnvironmentBearerToken,
  getSystemLocale,
  getWindowFullscreenState,
  openExternal,
  openSystemSettings,
  checkSystemPermission,
  closeSystemSettingsHelper,
  pasteAsText,
  probeRemoteEditors,
  pickFolder,
  pickProjectFavicon,
  pickThemeFiles,
  setTheme,
  showContextMenu,
} from "./methods/window.ts";
import {
  acknowledgeSnapShot,
  checkSnapShotShortcut,
  dismissSnapShotAnimation,
  getSnapShotState,
  setupSnapShot,
  previewSnapShotConfig,
  applySnapShotConfig,
  listPendingSnapShots,
  readSnapShot,
  requestSnapShotPermissions,
  setSnapShotAnimationDestination,
  setSnapShotShortcutSuppressed,
} from "./methods/snapShot.ts";
import {
  checkQuickAskShortcut,
  getQuickAskState,
  hideQuickAsk,
  openQuickAskInApp,
  setQuickAskExpanded,
  setQuickAskHeld,
  showQuickAsk,
} from "./methods/quickEntry.ts";
import * as PreviewIpc from "./methods/preview.ts";
import {
  clearClipboardIfText,
  listExternalBrowsers,
  openInExternalBrowser,
} from "./methods/externalBrowser.ts";
import * as AppActivationIpc from "./methods/appActivation.ts";
import {
  completeLegacyLocalStorage,
  takeLegacyLocalStorage,
} from "./methods/legacyLocalStorage.ts";
import { startFileDrag } from "./methods/fileDrag.ts";
import { takeOpenRequests } from "./methods/openFile.ts";
import { printDocumentPdf } from "./methods/documentPdf.ts";
import { openProjectWindow } from "./methods/projectWindow.ts";
import {
  artifactAppPermissions,
  artifactAppPower,
  getArtifactApp,
  installArtifactApp,
  listArtifactApps,
  uninstallArtifactApp,
} from "./methods/artifactApps.ts";
import { installVoice } from "./methods/voice.ts";
import { getWslState, setWslBackendEnabled, setWslDistro, setWslOnly } from "./methods/wsl.ts";

export const installDesktopIpcHandlers = Effect.fn("desktop.ipc.installHandlers")(function* () {
  const ipc = yield* DesktopIpc.DesktopIpc;
  yield* installNotificationBadge();
  yield* installThreadNotifications();
  yield* installKeepAwake();
  yield* ipc.handle(commandLineTool);
  yield* installComputerUse();
  yield* installScreenShare();
  yield* installVoice();
  yield* installServiceUpdates();
  yield* ipc.handle(requestManagedUpdateConsent);
  yield* PreviewIpc.installPreviewEventForwarding();

  yield* ipc.handle(AppActivationIpc.setReady);
  yield* ipc.handle(AppActivationIpc.complete);

  yield* ipc.handleSync(takeLegacyLocalStorage);
  yield* ipc.handle(completeLegacyLocalStorage);
  yield* ipc.handleSync(getAppBranding);
  yield* ipc.handleSync(getSystemLocale);
  yield* ipc.handleSync(getWindowFullscreenState);
  yield* ipc.handleSync(getLocalEnvironmentBootstraps);
  yield* ipc.handleSync(getLocalEnvironmentEnabled);
  yield* ipc.handle(setLocalEnvironmentEnabled);
  yield* ipc.handle(getOwnsBundledService);
  yield* ipc.handle(getLocalEnvironmentBearerToken);

  yield* ipc.handle(getClientSettings);
  yield* ipc.handle(setClientSettings);
  yield* ipc.handle(getConnectionCatalog);
  yield* ipc.handle(getSnapShotState);
  yield* ipc.handle(setupSnapShot);
  yield* ipc.handle(previewSnapShotConfig);
  yield* ipc.handle(applySnapShotConfig);
  yield* ipc.handle(requestSnapShotPermissions);
  yield* ipc.handle(checkSnapShotShortcut);
  yield* ipc.handle(setSnapShotShortcutSuppressed);
  yield* ipc.handle(listPendingSnapShots);
  yield* ipc.handle(readSnapShot);
  yield* ipc.handle(setSnapShotAnimationDestination);
  yield* ipc.handle(dismissSnapShotAnimation);
  yield* ipc.handle(acknowledgeSnapShot);
  yield* ipc.handle(getQuickAskState);
  yield* ipc.handle(checkQuickAskShortcut);
  yield* ipc.handle(showQuickAsk);
  yield* ipc.handle(hideQuickAsk);
  yield* ipc.handle(setQuickAskExpanded);
  yield* ipc.handle(setQuickAskHeld);
  yield* ipc.handle(openQuickAskInApp);
  yield* ipc.handle(setConnectionCatalog);
  yield* ipc.handle(clearConnectionCatalog);

  yield* ipc.handle(discoverSshHosts);
  yield* ipc.handle(resolveSshHost);
  yield* ipc.handle(ensureSshEnvironment);
  yield* ipc.handle(disconnectSshEnvironment);
  yield* ipc.handle(fetchSshEnvironmentDescriptor);
  yield* ipc.handle(bootstrapSshBearerSession);
  yield* ipc.handle(fetchSshSessionState);
  yield* ipc.handle(issueSshWebSocketTicket);
  yield* ipc.handle(resolveSshPasswordPrompt);

  yield* ipc.handle(getServerExposureState);
  yield* ipc.handle(setServerExposureMode);
  yield* ipc.handle(setTailscaleServeEnabled);
  yield* ipc.handle(getAdvertisedEndpoints);
  yield* ipc.handle(checkTailscaleHttps);

  yield* ipc.handle(getWslState);
  yield* ipc.handle(setWslBackendEnabled);
  yield* ipc.handle(setWslDistro);
  yield* ipc.handle(setWslOnly);

  yield* ipc.handle(pickSaveFile);
  yield* installShareDownloads();
  yield* ipc.handle(pickFolder);
  yield* ipc.handle(pickProjectFavicon);
  yield* ipc.handle(pickThemeFiles);
  yield* ipc.handle(setTheme);
  yield* ipc.handle(showContextMenu);
  yield* ipc.handle(openExternal);
  yield* ipc.handle(listExternalBrowsers);
  yield* ipc.handle(openInExternalBrowser);
  yield* ipc.handle(clearClipboardIfText);
  yield* ipc.handle(receiveProviderAuthCallback);
  yield* ipc.handle(cancelProviderAuthCallback);
  yield* ipc.handle(openSystemSettings);
  yield* ipc.handle(checkSystemPermission);
  yield* ipc.handle(closeSystemSettingsHelper);
  yield* ipc.handle(pasteAsText);
  yield* ipc.handle(openProjectWindow);
  yield* ipc.handle(installArtifactApp);
  yield* ipc.handle(uninstallArtifactApp);
  yield* ipc.handle(listArtifactApps);
  yield* ipc.handle(getArtifactApp);
  yield* ipc.handle(artifactAppPermissions);
  yield* ipc.handle(artifactAppPower);
  yield* ipc.handle(startFileDrag);
  yield* ipc.handle(takeOpenRequests);
  yield* ipc.handle(printDocumentPdf);
  yield* ipc.handle(probeRemoteEditors);
  yield* ipc.handle(getUpdateState);
  yield* ipc.handle(setUpdateChannel);
  yield* ipc.handle(downloadUpdate);
  yield* ipc.handle(installUpdate);
  yield* ipc.handle(checkForUpdate);
  yield* ipc.handle(checkForUpdateIfStale);
  yield* ipc.handle(markRestartTrace);
  for (const previewMethod of PreviewIpc.methods) {
    yield* ipc.handle(previewMethod);
  }
  yield* ipc.handle(PreviewIpc.listBrowserImportSources);
  yield* ipc.handle(PreviewIpc.importBrowserCookies);
});
