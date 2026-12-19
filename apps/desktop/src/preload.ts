import type {
  DesktopArtifactAppPowerEvent,
  DesktopBridge,
  DesktopLiveAgentBridge,
  DesktopLiveAgentResult,
  ScreenCaptureKeyMessage,
  DesktopConnectSignInState,
  DesktopPreviewPointerEvent,
  DesktopPreviewRecordingInputEvent,
  DesktopPreviewRecordingFrame,
  DesktopPreviewTabState,
  DesktopQuickAskState,
  DesktopSnapShotEvent,
  DesktopThreadNotificationTarget,
} from "@specweave-studio/contracts";
import { exposeClerkBridge } from "@clerk/electron/preload";
import { contextBridge, ipcRenderer, webFrame, webUtils } from "electron";

import { coalescedRead } from "./coalescedRead.ts";
import * as IpcChannels from "./ipc/channels.ts";
import { mergeLegacyLocalStorage } from "./legacyLocalStorageMerge.ts";
import { systemLocaleRead } from "./systemLocaleRead.ts";

const SNAP_SHOT_EVENT_TYPES = new Set([
  "requested",
  "started",
  "ready",
  "failed",
  "shortcut-changed",
]);
function isSnapShotEvent(value: unknown): value is DesktopSnapShotEvent {
  if (typeof value !== "object" || value === null) return false;
  const { type, id } = value as { type?: unknown; id?: unknown };
  return (
    typeof type === "string" &&
    SNAP_SHOT_EVENT_TYPES.has(type) &&
    (id === undefined || typeof id === "string")
  );
}

// The renderer's connection poll reads the local environment list from several
// modules in one pass, and each `sendSync` blocks its main thread. Callers within
// a second share one read; a backend that becomes ready drops it at once.
const LOCAL_ENVIRONMENT_BOOTSTRAPS_SHARE_MS = 1_000;
const localEnvironmentBootstraps = coalescedRead({
  read: (): ReturnType<DesktopBridge["getLocalEnvironmentBootstraps"]> => {
    const result = ipcRenderer.sendSync(IpcChannels.GET_LOCAL_ENVIRONMENT_BOOTSTRAPS_CHANNEL);
    return Array.isArray(result)
      ? (result as ReturnType<DesktopBridge["getLocalEnvironmentBootstraps"]>)
      : [];
  },
  windowMs: LOCAL_ENVIRONMENT_BOOTSTRAPS_SHARE_MS,
  now: () => performance.now(),
});
ipcRenderer.on(IpcChannels.BACKEND_READY_CHANNEL, () => localEnvironmentBootstraps.clear());
// Changing this setting relaunches the app, so one read lasts the window's life.
const localEnvironmentEnabled = coalescedRead({
  read: () => ipcRenderer.sendSync(IpcChannels.GET_LOCAL_ENVIRONMENT_ENABLED_CHANNEL) !== false,
  windowMs: Number.POSITIVE_INFINITY,
  now: () => 0,
});
// Every formatted date reads the locale; one read lasts until the window regains focus.
const systemLocale = systemLocaleRead({
  read: () => ipcRenderer.sendSync(IpcChannels.GET_SYSTEM_LOCALE_CHANNEL),
  focusTarget: window,
});

// Every state the main process may send; a new one must be added here to pass.
const CONNECT_SIGN_IN_STATES = {
  waiting: true,
  replaced: true,
  "open-failed": true,
  "timed-out": true,
  completed: true,
} satisfies Record<DesktopConnectSignInState, true>;
function isConnectSignInState(value: unknown): value is DesktopConnectSignInState {
  return typeof value === "string" && Object.hasOwn(CONNECT_SIGN_IN_STATES, value);
}

exposeClerkBridge({ passkeys: true });

// Runs before any app script reads localStorage. See DesktopLegacyLocalStorage.
try {
  const legacyItems: unknown = ipcRenderer.sendSync(IpcChannels.TAKE_LEGACY_LOCAL_STORAGE_CHANNEL);
  if (typeof legacyItems === "object" && legacyItems !== null) {
    if (mergeLegacyLocalStorage(window.localStorage, legacyItems as Record<string, string>)) {
      void ipcRenderer.invoke(IpcChannels.COMPLETE_LEGACY_LOCAL_STORAGE_CHANNEL);
    }
  }
} catch {
  // Best effort: the app still starts on the V2 profile's own storage.
}

// oxlint-disable-next-line studio/no-global-process-runtime -- Electron exposes the client platform in its sandboxed preload process.
const clientPlatform = process.platform;
// Set by the shell when it creates the window (DESKTOP_WINDOW_ROLE_ARGUMENT).
const windowRole = process.argv.includes("--studio-window-role=quick-ask")
  ? "quick-ask"
  : process.argv.includes("--studio-window-role=artifact-app")
    ? "artifact-app"
    : process.argv.includes("--studio-window-role=screen-viewer")
      ? "screen-viewer"
      : process.argv.includes("--studio-window-role=project")
        ? "project"
        : "main";
// The project a project window was opened for (DESKTOP_WINDOW_PROJECT_ARGUMENT).
const WINDOW_PROJECT_ARGUMENT = "--studio-window-project=";
const windowProjectKey = (() => {
  const argument = process.argv.find((value) => value.startsWith(WINDOW_PROJECT_ARGUMENT));
  if (argument === undefined) return null;
  try {
    return decodeURIComponent(argument.slice(WINDOW_PROJECT_ARGUMENT.length)) || null;
  } catch {
    return null;
  }
})();

if (clientPlatform === "darwin") {
  // Native window buttons do not scale with Chromium zoom. Keep their reserved
  // space in native points, including when a zoomed page is reloaded.
  const syncWindowControlInset = () => {
    document.documentElement.style.setProperty(
      "--desktop-window-controls-inset",
      `${90 / webFrame.getZoomFactor()}px`,
    );
  };
  window.addEventListener("DOMContentLoaded", syncWindowControlInset, { once: true });
  window.addEventListener("resize", syncWindowControlInset);
}

function unwrapEnsureSshEnvironmentResult(result: unknown) {
  if (
    typeof result === "object" &&
    result !== null &&
    "type" in result &&
    result.type === IpcChannels.SSH_PASSWORD_PROMPT_CANCELLED_RESULT
  ) {
    const message =
      "message" in result && typeof result.message === "string"
        ? result.message
        : "SSH authentication cancelled.";
    throw new Error(message);
  }
  return result as Awaited<ReturnType<DesktopBridge["ensureSshEnvironment"]>>;
}

// Clicked thread notifications. The shell holds a click until a window takes
// it; this document asks once it loads and again whenever the shell says one
// is waiting, and keeps it until the thread notification coordinator listens.
const threadOpenListeners = new Set<(target: DesktopThreadNotificationTarget) => void>();
let bufferedThreadOpen: { target: DesktopThreadNotificationTarget; at: number } | null = null;
// Matches how long the shell holds a click; an older one would open a thread
// the user has long moved on from.
const BUFFERED_THREAD_OPEN_TTL_MS = 60_000;
function takeThreadNotificationOpen() {
  void ipcRenderer.invoke(IpcChannels.TAKE_THREAD_NOTIFICATION_OPEN_CHANNEL).then(
    (target: unknown) => {
      if (typeof target !== "object" || target === null) return;
      const { environmentId, threadId, projectId } = target as {
        environmentId?: unknown;
        threadId?: unknown;
        projectId?: unknown;
      };
      if (typeof environmentId !== "string" || typeof threadId !== "string") return;
      const open = {
        environmentId,
        threadId,
        ...(typeof projectId === "string" ? { projectId } : {}),
      };
      if (threadOpenListeners.size === 0) {
        // @effect-diagnostics-next-line globalDate:off -- Native preload event timestamps share the renderer wall clock.
        bufferedThreadOpen = { target: open, at: Date.now() };
        return;
      }
      for (const listener of threadOpenListeners) listener(open);
    },
    () => undefined,
  );
}
ipcRenderer.on(IpcChannels.THREAD_NOTIFICATION_OPEN_CHANNEL, takeThreadNotificationOpen);
takeThreadNotificationOpen();

/** One Ask Persi call; anything but a well-formed answer reads as unavailable. */
async function liveAgentCall(channel: string, payload?: unknown): Promise<DesktopLiveAgentResult> {
  try {
    const result: unknown = await ipcRenderer.invoke(channel, payload);
    if (typeof result === "object" && result !== null && "ok" in result) {
      if (result.ok === true && "value" in result) return { ok: true, value: result.value };
      if (result.ok === false && "error" in result && typeof result.error === "string")
        return { ok: false, error: result.error };
    }
  } catch {
    // The main process refused the sender or the call failed.
  }
  return { ok: false, error: "unavailable" };
}

// Serialize the two edges. A strict-mode remount must not be unguarded by a late release.
let shortcutTests = 0;
let shortcutEdge = Promise.resolve(true);
function setShortcutTest(active: boolean) {
  shortcutEdge = shortcutEdge.then(async () => {
    const wanted = shortcutTests > 0;
    if (active !== wanted) return true;
    return (await liveAgentCall(IpcChannels.LIVE_AGENT_SHORTCUT_TEST_CHANNEL, active)).ok;
  });
}

contextBridge.exposeInMainWorld("desktopBridge", {
  getAppBranding: () => {
    const result = ipcRenderer.sendSync(IpcChannels.GET_APP_BRANDING_CHANNEL);
    if (typeof result !== "object" || result === null) {
      return null;
    }
    return result as ReturnType<DesktopBridge["getAppBranding"]>;
  },
  getPathForFile: (file: File) => webUtils.getPathForFile(file),
  getClientPlatform: () => clientPlatform,
  getWindowRole: () => windowRole,
  getWindowProjectKey: () => windowProjectKey,
  setNotificationBadge: (badge) =>
    ipcRenderer.invoke(IpcChannels.SET_NOTIFICATION_BADGE_CHANNEL, badge),
  setKeepAwake: (state) => ipcRenderer.invoke(IpcChannels.SET_KEEP_AWAKE_CHANNEL, state),
  screenShare: {
    getState: () => ipcRenderer.invoke(IpcChannels.SCREEN_SHARE_GET_STATE_CHANNEL),
    setEnabled: (enabled) =>
      ipcRenderer.invoke(IpcChannels.SCREEN_SHARE_SET_ENABLED_CHANNEL, enabled),
    removeGrant: (thumbprint) =>
      ipcRenderer.invoke(IpcChannels.SCREEN_SHARE_REMOVE_GRANT_CHANNEL, thumbprint),
    setUnlock: (thumbprint, on) =>
      ipcRenderer.invoke(IpcChannels.SCREEN_SHARE_SET_UNLOCK_CHANNEL, { thumbprint, on }),
    beginView: (input) => ipcRenderer.invoke(IpcChannels.SCREEN_SHARE_BEGIN_VIEW_CHANNEL, input),
    endView: (token, receipt) =>
      ipcRenderer.invoke(
        IpcChannels.SCREEN_SHARE_END_VIEW_CHANNEL,
        receipt === undefined ? token : { token, receipt },
      ),
    noteView: (token, receipt) =>
      ipcRenderer.invoke(IpcChannels.SCREEN_SHARE_NOTE_VIEW_CHANNEL, { token, receipt }),
    openViewer: (input) => ipcRenderer.invoke(IpcChannels.SCREEN_SHARE_OPEN_VIEWER_CHANNEL, input),
    ...(clientPlatform === "darwin"
      ? {
          captureKeys: (lease) =>
            ipcRenderer.invoke(IpcChannels.SCREEN_SHARE_CAPTURE_CHANNEL, lease),
          onCaptureKey: (listener) => {
            const receive = (
              _event: Electron.IpcRendererEvent,
              focus: string,
              message: ScreenCaptureKeyMessage,
            ) => listener(focus, message);
            ipcRenderer.on(IpcChannels.SCREEN_SHARE_CAPTURE_EVENT, receive);
            return () => {
              ipcRenderer.removeListener(IpcChannels.SCREEN_SHARE_CAPTURE_EVENT, receive);
            };
          },
        }
      : {}),
    keysToMachine: (on) => ipcRenderer.invoke(IpcChannels.SCREEN_SHARE_KEYS_TO_MACHINE_CHANNEL, on),
  },
  commandLineTool: (action) => ipcRenderer.invoke(IpcChannels.COMMAND_LINE_TOOL_CHANNEL, action),
  // Ask Persi settings: the main process asks this Mac's server; no key reaches this page.
  ...(clientPlatform === "darwin"
    ? {
        liveAgent: {
          testShortcut: (listener) => {
            const channel = IpcChannels.LIVE_AGENT_SHORTCUT_TEST_CHANNEL;
            const pressed = (_event: Electron.IpcRendererEvent, chord: unknown, taken: unknown) => {
              if (typeof chord === "string" && typeof taken === "boolean") listener(chord, taken);
            };
            ipcRenderer.on(channel, pressed);
            if (++shortcutTests === 1) setShortcutTest(true);
            let active = true;
            return () => {
              if (!active) return;
              active = false;
              ipcRenderer.removeListener(channel, pressed);
              if (--shortcutTests === 0) setShortcutTest(false);
            };
          },
          onProjectRequest: (listener) => {
            const channel = IpcChannels.LIVE_AGENT_PROJECT_CHANNEL;
            const active = new Map<string, () => void>();
            const receive = (_event: Electron.IpcRendererEvent, id: string, text?: string) => {
              if (typeof id !== "string") return;
              if (typeof text !== "string") {
                active.get(id)?.();
                active.delete(id);
                return;
              }
              if (active.has(id)) return;
              const cancel = listener(
                text,
                async (project) =>
                  (await ipcRenderer.invoke(channel, { id, project }).catch(() => false)) === true,
                async (answer) => {
                  if (!active.delete(id)) return false;
                  return (
                    (await ipcRenderer.invoke(channel, { id, answer }).catch(() => false)) === true
                  );
                },
              );
              active.set(id, cancel);
            };
            ipcRenderer.on(channel, receive);
            return () => {
              ipcRenderer.removeListener(channel, receive);
              for (const cancel of active.values()) cancel();
              active.clear();
            };
          },
          onNotice: (listener, note) => {
            const channel = IpcChannels.LIVE_AGENT_NOTICE_CHANNEL;
            const notice = (_event: Electron.IpcRendererEvent, error: unknown) => {
              if (typeof error === "string") listener(error);
              else if (typeof note === "function") {
                // A session's own words, as `{ note }`. A page from before them passes no `note`.
                const text = (error as { note?: unknown } | null)?.note;
                if (typeof text === "string") {
                  if ((error as { confirmation?: unknown }).confirmation === true) note(text, true);
                  else note(text);
                }
              }
            };
            ipcRenderer.on(channel, notice);
            // Only a page that shows notes is sent them. An app from before notes has no handler.
            const shows = (listening: boolean) =>
              typeof note === "function" &&
              void ipcRenderer.invoke(channel, listening).catch(() => undefined);
            shows(true);
            return () => {
              ipcRenderer.removeListener(channel, notice);
              shows(false);
            };
          },
          getConfig: async () => {
            // Never invite a test before the main process has accepted this window's claim.
            if (shortcutTests && !(await shortcutEdge)) {
              setShortcutTest(true);
              return { ok: false, error: "unavailable" };
            }
            return liveAgentCall(IpcChannels.LIVE_AGENT_GET_CONFIG_CHANNEL);
          },
          shareableApps: () => liveAgentCall(IpcChannels.LIVE_AGENT_SHAREABLE_APPS_CHANNEL),
          saveConfig: (patch) => liveAgentCall(IpcChannels.LIVE_AGENT_SAVE_CONFIG_CHANNEL, patch),
          visionModels: (version) =>
            liveAgentCall(IpcChannels.LIVE_AGENT_VISION_MODELS_CHANNEL, version),
          routeCheck: (request) =>
            liveAgentCall(IpcChannels.LIVE_AGENT_ROUTE_CHECK_CHANNEL, request),
          status: () => liveAgentCall(IpcChannels.LIVE_AGENT_STATUS_CHANNEL),
          planStatus: (recheck) =>
            liveAgentCall(IpcChannels.LIVE_AGENT_PLAN_STATUS_CHANNEL, recheck === true),
          planChoose: (choice) => liveAgentCall(IpcChannels.LIVE_AGENT_PLAN_CHOICE_CHANNEL, choice),
          planVoiceCheck: async (run, onStep) => {
            const channel = IpcChannels.LIVE_AGENT_PLAN_VOICE_CHECK_STEP_CHANNEL;
            const step = (_event: unknown, value: unknown) => {
              if (typeof value === "string" && value.length <= 32) onStep?.(value);
            };
            if (run && onStep) ipcRenderer.on(channel, step);
            try {
              return await liveAgentCall(
                IpcChannels.LIVE_AGENT_PLAN_VOICE_CHECK_CHANNEL,
                run === true,
              );
            } finally {
              ipcRenderer.removeListener(channel, step);
            }
          },
          permissions: () => liveAgentCall(IpcChannels.LIVE_AGENT_PERMISSIONS_CHANNEL),
          permissionAction: async (name, action, practice) => {
            const channel = IpcChannels.LIVE_AGENT_PERMISSION_ACTION_CHANNEL;
            if (!practice) return liveAgentCall(channel, { name, action });
            const ready = (_event: unknown, id: unknown, signal?: number | string) => {
              if (id !== practice.id) return;
              if (signal === undefined) practice.onReady();
              else if (
                practice.inline &&
                (typeof signal === "number"
                  ? Number.isInteger(signal) && signal >= 0 && signal <= 100
                  : [
                      "listening",
                      "recognizing",
                      "heard",
                      "day",
                      "sunset",
                      "night",
                      "missed",
                      "silence",
                      "unavailable",
                      "noPermission",
                      "noRecognizer",
                      "noMicrophone",
                      "playbackFailed",
                    ].includes(signal) ||
                    // The words this window's own check recognized, to show; one line, at most 600.
                    (typeof signal === "string" &&
                      signal.startsWith("said:") &&
                      signal.length <= 605 &&
                      !/[\p{Cc}\p{Cf}\p{Zl}\p{Zp}]/u.test(signal)))
              )
                practice.onSignal?.(signal);
            };
            ipcRenderer.on(channel, ready);
            try {
              return await liveAgentCall(channel, {
                name,
                action,
                practiceId: practice.id,
                ...(practice.inline ? { inline: practice.inline } : {}),
              });
            } finally {
              ipcRenderer.removeListener(channel, ready);
            }
          },
          cancelVoiceCheck: (practiceId) =>
            liveAgentCall(IpcChannels.LIVE_AGENT_PERMISSION_ACTION_CHANNEL, {
              name: "microphone",
              action: "cancelVoiceCheck",
              practiceId,
            }),
          start: (options) => liveAgentCall(IpcChannels.LIVE_AGENT_START_CHANNEL, options),
          activate: () => liveAgentCall(IpcChannels.LIVE_AGENT_ACTIVATE_CHANNEL),
        } satisfies DesktopLiveAgentBridge,
      }
    : {}),
  ...(clientPlatform === "darwin"
    ? {
        runComputerUseAction: async (action) => {
          const result = await ipcRenderer.invoke(
            IpcChannels.RUN_COMPUTER_USE_ACTION_CHANNEL,
            action,
          );
          if (!result.ok) throw new Error(result.error);
          return result.result;
        },
        getComputerUsePermissions: () =>
          ipcRenderer.invoke(IpcChannels.GET_COMPUTER_USE_PERMISSIONS_CHANNEL, undefined),
        requestComputerUsePermission: (permission) =>
          ipcRenderer.invoke(IpcChannels.REQUEST_COMPUTER_USE_PERMISSION_CHANNEL, permission),
        resetComputerUsePermission: async (permission) => {
          const result = await ipcRenderer.invoke(
            IpcChannels.RESET_COMPUTER_USE_PERMISSION_CHANNEL,
            permission,
          );
          if (!result.ok) throw new Error(result.error);
          return result.permissions;
        },
        relaunchForComputerUse: () =>
          ipcRenderer.invoke(IpcChannels.RELAUNCH_FOR_COMPUTER_USE_CHANNEL, undefined),
        saveFirstRunResume: (marker) =>
          ipcRenderer.invoke(IpcChannels.SAVE_FIRST_RUN_RESUME_CHANNEL, marker),
        takeFirstRunResume: () =>
          ipcRenderer.invoke(IpcChannels.TAKE_FIRST_RUN_RESUME_CHANNEL, undefined),
        getIphoneMirroring: () =>
          ipcRenderer.invoke(IpcChannels.GET_IPHONE_MIRRORING_CHANNEL, undefined),
        openIphoneMirroring: () =>
          ipcRenderer.invoke(IpcChannels.OPEN_IPHONE_MIRRORING_CHANNEL, undefined),
      }
    : {}),
  // Voice settings only an earlier Mac build ever saved.
  ...(clientPlatform === "darwin"
    ? {
        readLegacyVoicePreferences: () => ipcRenderer.invoke(IpcChannels.VOICE_READ_LEGACY_CHANNEL),
        forgetLegacyVoicePreferences: () =>
          ipcRenderer.invoke(IpcChannels.VOICE_FORGET_LEGACY_CHANNEL),
      }
    : {}),
  // Voice runs on Apple's on-device speech on macOS and on whisper.cpp and Piper
  // on Linux; other platforms get no voice bridge, so the app shows no controls.
  ...(clientPlatform === "darwin" || clientPlatform === "linux"
    ? {
        listLocalVoices: () => ipcRenderer.invoke(IpcChannels.VOICE_LIST_LOCAL_CHANNEL),
        readVoiceVocabulary: () => ipcRenderer.invoke(IpcChannels.VOICE_VOCABULARY_READ_CHANNEL),
        saveVoiceVocabulary: (input) =>
          ipcRenderer.invoke(IpcChannels.VOICE_VOCABULARY_SAVE_CHANNEL, input),
        previewLocalVoice: async (input) => {
          const result = await ipcRenderer.invoke(IpcChannels.VOICE_PREVIEW_LOCAL_CHANNEL, input);
          if (!result.ok) throw new Error(result.error);
          return result.audio;
        },
        getVoiceStatus: () => ipcRenderer.invoke(IpcChannels.VOICE_GET_STATUS_CHANNEL),
        requestVoiceAccess: () => ipcRenderer.invoke(IpcChannels.VOICE_REQUEST_ACCESS_CHANNEL),
        updateProjectCall: (frame) =>
          ipcRenderer.invoke(IpcChannels.PROJECT_CALL_UPDATE_CHANNEL, frame),
        onProjectCallStop: (listener) => {
          const stop = (_event: unknown, id: unknown) => {
            if (typeof id === "string") listener(id);
          };
          ipcRenderer.on(IpcChannels.PROJECT_CALL_STOP_CHANNEL, stop);
          return () => {
            ipcRenderer.removeListener(IpcChannels.PROJECT_CALL_STOP_CHANNEL, stop);
          };
        },
        setVoiceCallActive: (state) =>
          ipcRenderer.invoke(IpcChannels.VOICE_SET_CALL_ACTIVE_CHANNEL, state),
        transcribeVoice: async (input) => {
          const result = await ipcRenderer.invoke(IpcChannels.VOICE_TRANSCRIBE_CHANNEL, input);
          if (result?.ok !== true) throw new Error(result?.error ?? "Could not transcribe.");
          return result.text;
        },
        synthesizeVoice: async (input) => {
          const result = await ipcRenderer.invoke(IpcChannels.VOICE_SYNTHESIZE_CHANNEL, input);
          if (result?.ok !== true)
            throw new Error(result?.error ?? "Could not read the reply aloud.");
          return result.audio;
        },
        recordVoiceReply: (input) =>
          ipcRenderer.invoke(IpcChannels.VOICE_RECORD_REPLY_CHANNEL, input),
        openMicrophoneSettings: () =>
          ipcRenderer.invoke(IpcChannels.VOICE_OPEN_MICROPHONE_SETTINGS_CHANNEL),
      }
    : {}),
  getNotificationOwner: () =>
    ipcRenderer.sendSync(IpcChannels.GET_NOTIFICATION_OWNER_CHANNEL) !== false,
  onNotificationOwnerChange: (listener) => {
    const handler = (_event: Electron.IpcRendererEvent, owner: unknown) => {
      if (typeof owner !== "boolean") return;
      listener(owner);
    };
    ipcRenderer.on(IpcChannels.NOTIFICATION_OWNER_CHANNEL, handler);
    return () => ipcRenderer.removeListener(IpcChannels.NOTIFICATION_OWNER_CHANNEL, handler);
  },
  showThreadNotification: async (input) =>
    (await ipcRenderer.invoke(IpcChannels.SHOW_THREAD_NOTIFICATION_CHANNEL, input)) === true,
  closeThreadNotification: async (tag) => {
    await ipcRenderer.invoke(IpcChannels.CLOSE_THREAD_NOTIFICATION_CHANNEL, tag);
  },
  onThreadNotificationOpen: (listener) => {
    threadOpenListeners.add(listener);
    // A click that came in before anything listened, for example while the
    // window was still loading.
    const buffered = bufferedThreadOpen;
    bufferedThreadOpen = null;
    // @effect-diagnostics-next-line globalDate:off -- Native preload event timestamps share the renderer wall clock.
    if (buffered && Date.now() - buffered.at <= BUFFERED_THREAD_OPEN_TTL_MS) {
      listener(buffered.target);
    }
    return () => {
      threadOpenListeners.delete(listener);
    };
  },
  openProjectWindow: (input) => ipcRenderer.invoke(IpcChannels.OPEN_PROJECT_WINDOW_CHANNEL, input),
  installArtifactApp: (input) =>
    ipcRenderer.invoke(IpcChannels.INSTALL_ARTIFACT_APP_CHANNEL, input),
  uninstallArtifactApp: (input) =>
    ipcRenderer.invoke(IpcChannels.UNINSTALL_ARTIFACT_APP_CHANNEL, input),
  listArtifactApps: () => ipcRenderer.invoke(IpcChannels.LIST_ARTIFACT_APPS_CHANNEL),
  getArtifactApp: () => ipcRenderer.invoke(IpcChannels.GET_ARTIFACT_APP_CHANNEL),
  artifactAppPermissions: (input) =>
    ipcRenderer.invoke(IpcChannels.ARTIFACT_APP_PERMISSIONS_CHANNEL, input),
  artifactAppPower: (input) => ipcRenderer.invoke(IpcChannels.ARTIFACT_APP_POWER_CHANNEL, input),
  onArtifactAppPowerEvent: (listener) => {
    const handler = (_event: Electron.IpcRendererEvent, payload: unknown) => {
      // The shell only sends these two; anything else is dropped here.
      const event = payload as DesktopArtifactAppPowerEvent | null;
      if (
        typeof event !== "object" ||
        event === null ||
        typeof event.attachmentId !== "string" ||
        (event.method !== "app/tray/clicked" && event.method !== "app/shortcut/pressed")
      ) {
        return;
      }
      listener(event);
    };
    ipcRenderer.on(IpcChannels.ARTIFACT_APP_POWER_EVENT_CHANNEL, handler);
    return () => ipcRenderer.removeListener(IpcChannels.ARTIFACT_APP_POWER_EVENT_CHANNEL, handler);
  },
  onArtifactAppUninstallRequest: (listener) => {
    // The page shows the confirm only when the main process hands it over; a request
    // it already answered natively is refused, so no second confirm opens.
    const handler = (_event: Electron.IpcRendererEvent, requestId: unknown) => {
      void ipcRenderer
        .invoke(IpcChannels.ARTIFACT_APP_UNINSTALL_ACK_CHANNEL, requestId)
        .then((accepted: unknown) => {
          if (accepted === true) listener();
        })
        .catch(() => undefined);
    };
    ipcRenderer.on(IpcChannels.ARTIFACT_APP_UNINSTALL_REQUEST_CHANNEL, handler);
    return () =>
      ipcRenderer.removeListener(IpcChannels.ARTIFACT_APP_UNINSTALL_REQUEST_CHANNEL, handler);
  },
  startFileDrag: (path) => ipcRenderer.invoke(IpcChannels.START_FILE_DRAG_CHANNEL, { path }),
  takeOpenRequests: () => ipcRenderer.invoke(IpcChannels.TAKE_OPEN_REQUESTS_CHANNEL, undefined),
  onOpenRequest: (listener) => {
    const handler = () => listener();
    ipcRenderer.on(IpcChannels.OPEN_REQUEST_CHANNEL, handler);
    return () => ipcRenderer.removeListener(IpcChannels.OPEN_REQUEST_CHANNEL, handler);
  },
  printDocumentPdf: (input) => ipcRenderer.invoke(IpcChannels.PRINT_DOCUMENT_PDF_CHANNEL, input),
  onNotificationBadgeClear: (listener) => {
    const handler = () => listener();
    ipcRenderer.on(IpcChannels.SET_NOTIFICATION_BADGE_CHANNEL, handler);
    return () => ipcRenderer.removeListener(IpcChannels.SET_NOTIFICATION_BADGE_CHANNEL, handler);
  },
  onFrameEscape: (listener) => {
    const handler = () => listener();
    ipcRenderer.on(IpcChannels.FRAME_ESCAPE_CHANNEL, handler);
    return () => ipcRenderer.removeListener(IpcChannels.FRAME_ESCAPE_CHANNEL, handler);
  },
  onTrackpadScrollEnd: (listener) => {
    const handler = () => listener();
    ipcRenderer.on(IpcChannels.TRACKPAD_SCROLL_END_CHANNEL, handler);
    return () => ipcRenderer.removeListener(IpcChannels.TRACKPAD_SCROLL_END_CHANNEL, handler);
  },
  getSystemLocale: () => systemLocale.get(),
  getLocalEnvironmentBootstraps: () => localEnvironmentBootstraps.get(),
  getLocalEnvironmentBearerToken: () =>
    ipcRenderer.invoke(IpcChannels.GET_LOCAL_ENVIRONMENT_BEARER_TOKEN_CHANNEL),
  getLocalEnvironmentEnabled: () => localEnvironmentEnabled.get(),
  setLocalEnvironmentEnabled: (enabled) =>
    ipcRenderer
      .invoke(IpcChannels.SET_LOCAL_ENVIRONMENT_ENABLED_CHANNEL, enabled)
      .finally(() => localEnvironmentEnabled.clear()),
  ownsBundledService: () => ipcRenderer.invoke(IpcChannels.GET_OWNS_BUNDLED_SERVICE_CHANNEL),
  getClientSettings: () => ipcRenderer.invoke(IpcChannels.GET_CLIENT_SETTINGS_CHANNEL),
  setClientSettings: (settings) =>
    ipcRenderer.invoke(IpcChannels.SET_CLIENT_SETTINGS_CHANNEL, settings),
  onClientSettingsChange: (listener) => {
    const handler = (_event: Electron.IpcRendererEvent, settings: unknown) => {
      if (typeof settings !== "object" || settings === null) return;
      listener(settings as Parameters<typeof listener>[0]);
    };
    ipcRenderer.on(IpcChannels.CLIENT_SETTINGS_CHANGED_CHANNEL, handler);
    return () => ipcRenderer.removeListener(IpcChannels.CLIENT_SETTINGS_CHANGED_CHANNEL, handler);
  },
  requestSnapShotPermissions: (includeAccessibility) =>
    ipcRenderer.invoke(IpcChannels.REQUEST_SNAP_SHOT_PERMISSIONS_CHANNEL, includeAccessibility),
  getSnapShotState: () => ipcRenderer.invoke(IpcChannels.GET_SNAP_SHOT_STATE_CHANNEL),
  setupSnapShot: (action) => ipcRenderer.invoke(IpcChannels.SETUP_SNAP_SHOT_CHANNEL, action),
  previewSnapShotConfig: (request) =>
    ipcRenderer.invoke(IpcChannels.PREVIEW_SNAP_SHOT_CONFIG_CHANNEL, request),
  applySnapShotConfig: (id) => ipcRenderer.invoke(IpcChannels.APPLY_SNAP_SHOT_CONFIG_CHANNEL, id),
  checkSnapShotShortcut: (shortcut) =>
    ipcRenderer.invoke(IpcChannels.CHECK_SNAP_SHOT_SHORTCUT_CHANNEL, shortcut),
  setSnapShotShortcutSuppressed: (suppressed) =>
    ipcRenderer.invoke(IpcChannels.SET_SNAP_SHOT_SHORTCUT_SUPPRESSED_CHANNEL, suppressed),
  getQuickAskState: () => ipcRenderer.invoke(IpcChannels.GET_QUICK_ASK_STATE_CHANNEL),
  checkQuickAskShortcut: (shortcut) =>
    ipcRenderer.invoke(IpcChannels.CHECK_QUICK_ASK_SHORTCUT_CHANNEL, shortcut),
  showQuickAsk: () => ipcRenderer.invoke(IpcChannels.SHOW_QUICK_ASK_CHANNEL),
  hideQuickAsk: () => ipcRenderer.invoke(IpcChannels.HIDE_QUICK_ASK_CHANNEL),
  setQuickAskExpanded: (expanded) =>
    ipcRenderer.invoke(IpcChannels.SET_QUICK_ASK_EXPANDED_CHANNEL, expanded),
  setQuickAskHeld: (held) => ipcRenderer.invoke(IpcChannels.SET_QUICK_ASK_HELD_CHANNEL, held),
  openQuickAskInApp: (target) =>
    ipcRenderer.invoke(IpcChannels.OPEN_QUICK_ASK_IN_APP_CHANNEL, target),
  onQuickAskShown: (listener) => {
    const handler = () => listener();
    ipcRenderer.on(IpcChannels.QUICK_ASK_SHOWN_CHANNEL, handler);
    return () => ipcRenderer.removeListener(IpcChannels.QUICK_ASK_SHOWN_CHANNEL, handler);
  },
  onQuickAskStateChanged: (listener) => {
    const handler = (_event: Electron.IpcRendererEvent, state: unknown) => {
      if (typeof state !== "object" || state === null) return;
      listener(state as DesktopQuickAskState);
    };
    ipcRenderer.on(IpcChannels.QUICK_ASK_STATE_CHANGED_CHANNEL, handler);
    return () => ipcRenderer.removeListener(IpcChannels.QUICK_ASK_STATE_CHANGED_CHANNEL, handler);
  },
  listPendingSnapShots: () => ipcRenderer.invoke(IpcChannels.LIST_PENDING_SNAP_SHOTS_CHANNEL),
  readSnapShot: (id) => ipcRenderer.invoke(IpcChannels.READ_SNAP_SHOT_CHANNEL, id),
  setSnapShotAnimationDestination: (destination) =>
    ipcRenderer.invoke(IpcChannels.SET_SNAP_SHOT_ANIMATION_DESTINATION_CHANNEL, destination),
  dismissSnapShotAnimation: (id) =>
    ipcRenderer.invoke(IpcChannels.DISMISS_SNAP_SHOT_ANIMATION_CHANNEL, id),
  acknowledgeSnapShot: (id) => ipcRenderer.invoke(IpcChannels.ACKNOWLEDGE_SNAP_SHOT_CHANNEL, id),
  getConnectionCatalog: () => ipcRenderer.invoke(IpcChannels.GET_CONNECTION_CATALOG_CHANNEL),
  setConnectionCatalog: (catalog) =>
    ipcRenderer.invoke(IpcChannels.SET_CONNECTION_CATALOG_CHANNEL, catalog),
  clearConnectionCatalog: () => ipcRenderer.invoke(IpcChannels.CLEAR_CONNECTION_CATALOG_CHANNEL),
  discoverSshHosts: () => ipcRenderer.invoke(IpcChannels.DISCOVER_SSH_HOSTS_CHANNEL),
  resolveSshHost: (alias) => ipcRenderer.invoke(IpcChannels.RESOLVE_SSH_HOST_CHANNEL, alias),
  ensureSshEnvironment: async (target, options) =>
    unwrapEnsureSshEnvironmentResult(
      await ipcRenderer.invoke(IpcChannels.ENSURE_SSH_ENVIRONMENT_CHANNEL, {
        target,
        ...(options === undefined ? {} : { options }),
      }),
    ),
  disconnectSshEnvironment: (target) =>
    ipcRenderer.invoke(IpcChannels.DISCONNECT_SSH_ENVIRONMENT_CHANNEL, target),
  fetchSshEnvironmentDescriptor: (httpBaseUrl) =>
    ipcRenderer.invoke(IpcChannels.FETCH_SSH_ENVIRONMENT_DESCRIPTOR_CHANNEL, { httpBaseUrl }),
  bootstrapSshBearerSession: (httpBaseUrl, credential) =>
    ipcRenderer.invoke(IpcChannels.BOOTSTRAP_SSH_BEARER_SESSION_CHANNEL, {
      httpBaseUrl,
      credential,
    }),
  fetchSshSessionState: (httpBaseUrl, bearerToken) =>
    ipcRenderer.invoke(IpcChannels.FETCH_SSH_SESSION_STATE_CHANNEL, { httpBaseUrl, bearerToken }),
  issueSshWebSocketTicket: (httpBaseUrl, bearerToken) =>
    ipcRenderer.invoke(IpcChannels.ISSUE_SSH_WEBSOCKET_TOKEN_CHANNEL, { httpBaseUrl, bearerToken }),
  onSshPasswordPrompt: (listener) => {
    const wrappedListener = (_event: Electron.IpcRendererEvent, request: unknown) => {
      if (typeof request !== "object" || request === null) return;
      listener(request as Parameters<typeof listener>[0]);
    };

    ipcRenderer.on(IpcChannels.SSH_PASSWORD_PROMPT_CHANNEL, wrappedListener);
    return () => {
      ipcRenderer.removeListener(IpcChannels.SSH_PASSWORD_PROMPT_CHANNEL, wrappedListener);
    };
  },
  resolveSshPasswordPrompt: (requestId, password) =>
    ipcRenderer.invoke(IpcChannels.RESOLVE_SSH_PASSWORD_PROMPT_CHANNEL, { requestId, password }),
  getServerExposureState: () => ipcRenderer.invoke(IpcChannels.GET_SERVER_EXPOSURE_STATE_CHANNEL),
  setServerExposureMode: (mode) =>
    ipcRenderer.invoke(IpcChannels.SET_SERVER_EXPOSURE_MODE_CHANNEL, mode),
  setTailscaleServeEnabled: (input) =>
    ipcRenderer.invoke(IpcChannels.SET_TAILSCALE_SERVE_ENABLED_CHANNEL, input),
  getAdvertisedEndpoints: () => ipcRenderer.invoke(IpcChannels.GET_ADVERTISED_ENDPOINTS_CHANNEL),
  checkTailscaleHttps: () => ipcRenderer.invoke(IpcChannels.CHECK_TAILSCALE_HTTPS_CHANNEL),
  getWslState: () => ipcRenderer.invoke(IpcChannels.GET_WSL_STATE_CHANNEL),
  setWslBackendEnabled: (enabled) =>
    ipcRenderer.invoke(IpcChannels.SET_WSL_BACKEND_ENABLED_CHANNEL, enabled),
  setWslDistro: (distro) => ipcRenderer.invoke(IpcChannels.SET_WSL_DISTRO_CHANNEL, distro),
  setWslOnly: (enabled) => ipcRenderer.invoke(IpcChannels.SET_WSL_ONLY_CHANNEL, enabled),
  downloadShareZip: (url) => ipcRenderer.invoke(IpcChannels.DOWNLOAD_SHARE_ZIP_CHANNEL, url),
  pickSaveFile: (title) => ipcRenderer.invoke(IpcChannels.PICK_SAVE_FILE_CHANNEL, title),
  pickFolder: (options) => ipcRenderer.invoke(IpcChannels.PICK_FOLDER_CHANNEL, options),
  pickProjectFavicon: (initialPath) =>
    ipcRenderer.invoke(IpcChannels.PICK_PROJECT_FAVICON_CHANNEL, initialPath),
  pickThemeFiles: () => ipcRenderer.invoke(IpcChannels.PICK_THEME_FILES_CHANNEL, undefined),
  setTheme: (theme) => ipcRenderer.invoke(IpcChannels.SET_THEME_CHANNEL, theme),
  showContextMenu: (items, position) =>
    ipcRenderer.invoke(IpcChannels.CONTEXT_MENU_CHANNEL, {
      items,
      ...(position === undefined ? {} : { position }),
    }),
  receiveProviderAuthCallback: (url: string) =>
    ipcRenderer.invoke(IpcChannels.RECEIVE_PROVIDER_AUTH_CALLBACK_CHANNEL, url),
  cancelProviderAuthCallback: (url: string) =>
    ipcRenderer.invoke(IpcChannels.CANCEL_PROVIDER_AUTH_CALLBACK_CHANNEL, url),
  openExternal: (url: string) => ipcRenderer.invoke(IpcChannels.OPEN_EXTERNAL_CHANNEL, url),
  listExternalBrowsers: () =>
    ipcRenderer.invoke(IpcChannels.LIST_EXTERNAL_BROWSERS_CHANNEL, undefined),
  openInExternalBrowser: (input) =>
    ipcRenderer.invoke(IpcChannels.OPEN_IN_EXTERNAL_BROWSER_CHANNEL, input),
  clearClipboardIfText: (text) =>
    ipcRenderer.invoke(IpcChannels.CLEAR_CLIPBOARD_IF_TEXT_CHANNEL, text),
  checkSystemPermission: (pane: string) =>
    ipcRenderer.invoke(IpcChannels.CHECK_SYSTEM_PERMISSION_CHANNEL, pane),
  openSystemSettings: (request) =>
    ipcRenderer.invoke(IpcChannels.OPEN_SYSTEM_SETTINGS_CHANNEL, request),
  closeSystemSettingsHelper: () =>
    ipcRenderer.invoke(IpcChannels.CLOSE_SYSTEM_SETTINGS_HELPER_CHANNEL, undefined),
  probeRemoteEditors: () => ipcRenderer.invoke(IpcChannels.PROBE_REMOTE_EDITORS_CHANNEL, undefined),
  pasteAsText: () => ipcRenderer.invoke(IpcChannels.PASTE_AS_TEXT_CHANNEL, undefined),
  onMenuAction: (listener) => {
    const wrappedListener = (_event: Electron.IpcRendererEvent, action: unknown) => {
      if (typeof action !== "string") return;
      listener(action);
    };

    ipcRenderer.on(IpcChannels.MENU_ACTION_CHANNEL, wrappedListener);
    return () => {
      ipcRenderer.removeListener(IpcChannels.MENU_ACTION_CHANNEL, wrappedListener);
    };
  },
  onBackendReady: (listener) => {
    const wrappedListener = () => listener();
    ipcRenderer.on(IpcChannels.BACKEND_READY_CHANNEL, wrappedListener);
    return () => {
      ipcRenderer.removeListener(IpcChannels.BACKEND_READY_CHANNEL, wrappedListener);
    };
  },
  onSystemResume: (listener) => {
    const wrappedListener = () => listener();
    ipcRenderer.on(IpcChannels.SYSTEM_RESUME_CHANNEL, wrappedListener);
    return () => {
      ipcRenderer.removeListener(IpcChannels.SYSTEM_RESUME_CHANNEL, wrappedListener);
    };
  },
  onConnectSignInState: (listener) => {
    const wrappedListener = (_event: Electron.IpcRendererEvent, state: unknown) => {
      if (!isConnectSignInState(state)) return;
      listener(state);
    };

    ipcRenderer.on(IpcChannels.CONNECT_SIGN_IN_STATE_CHANNEL, wrappedListener);
    return () => {
      ipcRenderer.removeListener(IpcChannels.CONNECT_SIGN_IN_STATE_CHANNEL, wrappedListener);
    };
  },
  onSnapShotEvent: (listener) => {
    const wrappedListener = (_event: Electron.IpcRendererEvent, event: unknown) => {
      if (!isSnapShotEvent(event)) return;
      listener(event);
    };

    ipcRenderer.on(IpcChannels.SNAP_SHOT_EVENT_CHANNEL, wrappedListener);
    return () => {
      ipcRenderer.removeListener(IpcChannels.SNAP_SHOT_EVENT_CHANNEL, wrappedListener);
    };
  },
  onQuitShortcut: (listener) => {
    const wrappedListener = (_event: Electron.IpcRendererEvent, hint: unknown) => {
      if (typeof hint !== "object" || hint === null || !("state" in hint)) return;
      if (hint.state === "up") {
        listener({ state: "up" });
        return;
      }
      if (
        hint.state === "down" &&
        "mode" in hint &&
        (hint.mode === "hold" || hint.mode === "double-click")
      ) {
        listener({ state: "down", mode: hint.mode });
      }
    };

    ipcRenderer.on(IpcChannels.QUIT_SHORTCUT_CHANNEL, wrappedListener);
    return () => {
      ipcRenderer.removeListener(IpcChannels.QUIT_SHORTCUT_CHANNEL, wrappedListener);
    };
  },
  getWindowFullscreenState: () =>
    ipcRenderer.sendSync(IpcChannels.GET_WINDOW_FULLSCREEN_STATE_CHANNEL) === true,
  onWindowFullscreenStateChange: (listener) => {
    const wrappedListener = (_event: Electron.IpcRendererEvent, fullscreen: unknown) => {
      if (typeof fullscreen !== "boolean") return;
      listener(fullscreen);
    };

    ipcRenderer.on(IpcChannels.WINDOW_FULLSCREEN_STATE_CHANNEL, wrappedListener);
    return () => {
      ipcRenderer.removeListener(IpcChannels.WINDOW_FULLSCREEN_STATE_CHANNEL, wrappedListener);
    };
  },
  getUpdateState: () => ipcRenderer.invoke(IpcChannels.UPDATE_GET_STATE_CHANNEL),
  setUpdateChannel: (channel) =>
    ipcRenderer.invoke(IpcChannels.UPDATE_SET_CHANNEL_CHANNEL, channel),
  checkForUpdate: () => ipcRenderer.invoke(IpcChannels.UPDATE_CHECK_CHANNEL),
  checkForUpdateIfStale: () => ipcRenderer.invoke(IpcChannels.UPDATE_CHECK_IF_STALE_CHANNEL),
  downloadUpdate: () => ipcRenderer.invoke(IpcChannels.UPDATE_DOWNLOAD_CHANNEL),
  installUpdate: (options) => ipcRenderer.invoke(IpcChannels.UPDATE_INSTALL_CHANNEL, options),
  markRestartTrace: (mark) => ipcRenderer.invoke(IpcChannels.UPDATE_RESTART_TRACE_CHANNEL, mark),
  onUpdateState: (listener) => {
    const wrappedListener = (_event: Electron.IpcRendererEvent, state: unknown) => {
      if (typeof state !== "object" || state === null) return;
      listener(state as Parameters<typeof listener>[0]);
    };

    ipcRenderer.on(IpcChannels.UPDATE_STATE_CHANNEL, wrappedListener);
    return () => {
      ipcRenderer.removeListener(IpcChannels.UPDATE_STATE_CHANNEL, wrappedListener);
    };
  },
  getUpdatePreferences: () => ipcRenderer.invoke(IpcChannels.UPDATE_GET_PREFERENCES_CHANNEL),
  setUpdatePreferences: (patch) =>
    ipcRenderer.invoke(IpcChannels.UPDATE_SET_PREFERENCES_CHANNEL, patch),
  getServiceUpdateState: () => ipcRenderer.invoke(IpcChannels.SERVICE_UPDATE_GET_STATE_CHANNEL),
  checkServiceUpdate: () => ipcRenderer.invoke(IpcChannels.SERVICE_UPDATE_CHECK_CHANNEL),
  installServiceUpdate: (options) =>
    ipcRenderer.invoke(IpcChannels.SERVICE_UPDATE_INSTALL_CHANNEL, options),
  cancelServiceUpdate: () => ipcRenderer.invoke(IpcChannels.SERVICE_UPDATE_CANCEL_CHANNEL),
  repairServiceUpdateAgent: () => ipcRenderer.invoke(IpcChannels.SERVICE_UPDATE_REPAIR_CHANNEL),
  postponeAutomaticServiceUpdate: () =>
    ipcRenderer.invoke(IpcChannels.SERVICE_UPDATE_POSTPONE_CHANNEL),
  serviceUpdateRun: (action) => ipcRenderer.invoke(IpcChannels.SERVICE_UPDATE_RUN_CHANNEL, action),
  requestManagedUpdateConsent: (input) =>
    ipcRenderer.invoke(IpcChannels.MANAGED_UPDATE_CONSENT_CHANNEL, input),
  onServiceUpdateState: (listener) => {
    const wrappedListener = (_event: Electron.IpcRendererEvent, state: unknown) => {
      if (typeof state !== "object" || state === null) return;
      listener(state as Parameters<typeof listener>[0]);
    };

    ipcRenderer.on(IpcChannels.SERVICE_UPDATE_STATE_CHANNEL, wrappedListener);
    return () => {
      ipcRenderer.removeListener(IpcChannels.SERVICE_UPDATE_STATE_CHANNEL, wrappedListener);
    };
  },
  appActivation: {
    setReady: (ready) =>
      ipcRenderer.invoke(IpcChannels.DESKTOP_APP_ACTIVATION_READY_CHANNEL, ready),
    complete: (response) =>
      ipcRenderer.invoke(IpcChannels.DESKTOP_APP_ACTIVATION_COMPLETE_CHANNEL, response),
    onRequest: (listener) => {
      const wrappedListener = (_event: Electron.IpcRendererEvent, request: unknown) => {
        if (typeof request !== "object" || request === null) return;
        listener(request as Parameters<typeof listener>[0]);
      };
      ipcRenderer.on(IpcChannels.DESKTOP_APP_ACTIVATION_REQUEST_CHANNEL, wrappedListener);
      return () => {
        ipcRenderer.removeListener(
          IpcChannels.DESKTOP_APP_ACTIVATION_REQUEST_CHANNEL,
          wrappedListener,
        );
      };
    },
  },
  preview: {
    setForwardedShortcuts: (shortcuts) =>
      ipcRenderer.invoke(IpcChannels.PREVIEW_SET_FORWARDED_SHORTCUTS_CHANNEL, shortcuts),
    createTab: (tabId, defaults) =>
      ipcRenderer.invoke(IpcChannels.PREVIEW_CREATE_TAB_CHANNEL, {
        tabId,
        zoomFactor: defaults?.zoomFactor,
        serverTab: defaults?.serverTab,
        colorScheme: defaults?.colorScheme,
      }),
    closeTab: (tabId) => ipcRenderer.invoke(IpcChannels.PREVIEW_CLOSE_TAB_CHANNEL, { tabId }),
    registerWebview: (tabId, webContentsId) =>
      ipcRenderer.invoke(IpcChannels.PREVIEW_REGISTER_WEBVIEW_CHANNEL, { tabId, webContentsId }),
    navigate: (tabId, url) =>
      ipcRenderer.invoke(IpcChannels.PREVIEW_NAVIGATE_CHANNEL, { tabId, url }),
    goBack: (tabId) => ipcRenderer.invoke(IpcChannels.PREVIEW_GO_BACK_CHANNEL, { tabId }),
    goForward: (tabId) => ipcRenderer.invoke(IpcChannels.PREVIEW_GO_FORWARD_CHANNEL, { tabId }),
    refresh: (tabId) => ipcRenderer.invoke(IpcChannels.PREVIEW_REFRESH_CHANNEL, { tabId }),
    zoomIn: (tabId) => ipcRenderer.invoke(IpcChannels.PREVIEW_ZOOM_IN_CHANNEL, { tabId }),
    zoomOut: (tabId) => ipcRenderer.invoke(IpcChannels.PREVIEW_ZOOM_OUT_CHANNEL, { tabId }),
    resetZoom: (tabId) => ipcRenderer.invoke(IpcChannels.PREVIEW_RESET_ZOOM_CHANNEL, { tabId }),
    setZoomFactor: (tabId, zoomFactor) =>
      ipcRenderer.invoke(IpcChannels.PREVIEW_SET_ZOOM_FACTOR_CHANNEL, { tabId, zoomFactor }),
    hardReload: (tabId) => ipcRenderer.invoke(IpcChannels.PREVIEW_HARD_RELOAD_CHANNEL, { tabId }),
    setColorScheme: (tabId, colorScheme) =>
      ipcRenderer.invoke(IpcChannels.PREVIEW_SET_COLOR_SCHEME_CHANNEL, { tabId, colorScheme }),
    setAudioMuted: (tabId, audioMuted) =>
      ipcRenderer.invoke(IpcChannels.PREVIEW_SET_AUDIO_MUTED_CHANNEL, { tabId, audioMuted }),
    openDevTools: (tabId) =>
      ipcRenderer.invoke(IpcChannels.PREVIEW_OPEN_DEVTOOLS_CHANNEL, { tabId }),
    listBrowserImportSources: () => ipcRenderer.invoke(IpcChannels.PREVIEW_IMPORT_SOURCES_CHANNEL),
    importBrowserCookies: (input) =>
      ipcRenderer.invoke(IpcChannels.PREVIEW_IMPORT_COOKIES_CHANNEL, input),
    clearCookies: (environmentId, profileId) =>
      ipcRenderer.invoke(IpcChannels.PREVIEW_CLEAR_COOKIES_CHANNEL, { environmentId, profileId }),
    clearCache: (environmentId, profileId) =>
      ipcRenderer.invoke(IpcChannels.PREVIEW_CLEAR_CACHE_CHANNEL, { environmentId, profileId }),
    getPreviewConfig: (environmentId, profileId) =>
      ipcRenderer.invoke(IpcChannels.PREVIEW_GET_CONFIG_CHANNEL, { environmentId, profileId }),
    setAnnotationTheme: (theme) =>
      ipcRenderer.invoke(IpcChannels.PREVIEW_SET_ANNOTATION_THEME_CHANNEL, { theme }),
    setAnnotationSendEnabled: (tabId, enabled) =>
      ipcRenderer.invoke(IpcChannels.PREVIEW_SET_ANNOTATION_SEND_ENABLED_CHANNEL, {
        tabId,
        enabled,
      }),
    pickElement: (tabId) => ipcRenderer.invoke(IpcChannels.PREVIEW_PICK_ELEMENT_CHANNEL, { tabId }),
    cancelPickElement: (tabId) =>
      ipcRenderer.invoke(IpcChannels.PREVIEW_CANCEL_PICK_ELEMENT_CHANNEL, { tabId }),
    captureScreenshot: (tabId) =>
      ipcRenderer.invoke(IpcChannels.PREVIEW_CAPTURE_SCREENSHOT_CHANNEL, { tabId }),
    revealArtifact: (path) =>
      ipcRenderer.invoke(IpcChannels.PREVIEW_REVEAL_ARTIFACT_CHANNEL, { path }),
    copyArtifactToClipboard: (path) =>
      ipcRenderer.invoke(IpcChannels.PREVIEW_COPY_ARTIFACT_CHANNEL, { path }),
    pictureInPicture: {
      open: (tabId) =>
        ipcRenderer.invoke(IpcChannels.PREVIEW_PICTURE_IN_PICTURE_OPEN_CHANNEL, { tabId }),
      close: (tabId) =>
        ipcRenderer.invoke(IpcChannels.PREVIEW_PICTURE_IN_PICTURE_CLOSE_CHANNEL, { tabId }),
    },
    recording: {
      onInput: (listener) => {
        const wrappedListener = (_event: Electron.IpcRendererEvent, event: unknown) => {
          if (typeof event !== "object" || event === null) return;
          listener(event as DesktopPreviewRecordingInputEvent);
        };
        ipcRenderer.on(IpcChannels.PREVIEW_RECORDING_INPUT_CHANNEL, wrappedListener);
        return () =>
          ipcRenderer.removeListener(IpcChannels.PREVIEW_RECORDING_INPUT_CHANNEL, wrappedListener);
      },
      startScreencast: (tabId) =>
        ipcRenderer.invoke(IpcChannels.PREVIEW_RECORDING_START_CHANNEL, { tabId }),
      stopScreencast: (tabId) =>
        ipcRenderer.invoke(IpcChannels.PREVIEW_RECORDING_STOP_CHANNEL, { tabId }),
      save: (tabId, mimeType, data) =>
        ipcRenderer.invoke(IpcChannels.PREVIEW_RECORDING_SAVE_CHANNEL, {
          tabId,
          mimeType,
          data,
        }),
      onFrame: (listener) => {
        const wrappedListener = (_event: Electron.IpcRendererEvent, frame: unknown) => {
          if (typeof frame !== "object" || frame === null) return;
          listener(frame as DesktopPreviewRecordingFrame);
        };
        ipcRenderer.on(IpcChannels.PREVIEW_RECORDING_FRAME_CHANNEL, wrappedListener);
        return () =>
          ipcRenderer.removeListener(IpcChannels.PREVIEW_RECORDING_FRAME_CHANNEL, wrappedListener);
      },
    },
    onStateChange: (listener) => {
      const wrappedListener = (
        _event: Electron.IpcRendererEvent,
        tabId: unknown,
        state: unknown,
      ) => {
        if (typeof tabId !== "string" || typeof state !== "object" || state === null) return;
        listener(tabId, state as DesktopPreviewTabState);
      };
      ipcRenderer.on(IpcChannels.PREVIEW_STATE_CHANGE_CHANNEL, wrappedListener);
      return () =>
        ipcRenderer.removeListener(IpcChannels.PREVIEW_STATE_CHANGE_CHANNEL, wrappedListener);
    },
    onPointerEvent: (listener) => {
      const wrappedListener = (_event: Electron.IpcRendererEvent, pointerEvent: unknown) => {
        if (typeof pointerEvent !== "object" || pointerEvent === null) return;
        listener(pointerEvent as DesktopPreviewPointerEvent);
      };
      ipcRenderer.on(IpcChannels.PREVIEW_POINTER_EVENT_CHANNEL, wrappedListener);
      return () =>
        ipcRenderer.removeListener(IpcChannels.PREVIEW_POINTER_EVENT_CHANNEL, wrappedListener);
    },
  },
} satisfies DesktopBridge);
