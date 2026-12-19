// @effect-diagnostics globalTimers:off -- The first shortcut sync waits for this Mac's service outside any fiber.
/**
 * Ask Persi in the desktop's main process: the one session owner, the settings bridge for the
 * renderer, and the global shortcut.
 *
 * - The bridge exists on macOS only. Each call answers only the main window or a project window
 *   (never an installed page or a screen viewer) and goes main -> this Mac's server with the
 *   owner proof; the renderer never holds a key, a token or the proof.
 * - The shortcut is registered under its own owner while the feature is on and released when it
 *   is off. A press while a session runs brings it forward; it never starts a second one.
 */
// @effect-diagnostics-next-line nodeBuiltinImport:off -- Optional local audio, only in a development home.
import * as NodeFSP from "node:fs/promises";
import { ClientSettingsSchema, DEFAULT_CLIENT_SETTINGS } from "@specweave-studio/contracts";
import { computeFontSizeTransition } from "@specweave-studio/shared/liveAgent/jarvisAssistant";
import {
  isInputCard,
  LIVE_AGENT_SAMPLE_LIMIT,
  parseVoiceSample,
} from "@specweave-studio/shared/liveAgent/protocol";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import * as Electron from "electron";
import { visibleTutorialCard } from "./liveAgentWindows.ts";
import { liveControlGate } from "../window/liveControlGate.ts";
import { DesktopWindow } from "../window/DesktopWindow.ts";

import { LIVE_AGENT_NAME } from "@specweave-studio/shared/liveAgent/names";
import type {
  LiveAgentBridgeError,
  LiveAgentStartRefusal,
} from "@specweave-studio/shared/liveAgent/protocol";

import * as DesktopEnvironment from "../app/DesktopEnvironment.ts";
import { makeLocalPlace } from "../app/DesktopLooseFileGrant.ts";
import { DesktopLocalEnvironmentAuth } from "../backend/DesktopLocalEnvironmentAuth.ts";
import * as DesktopLocalService from "../backend/DesktopLocalService.ts";
import * as ElectronWindow from "../electron/ElectronWindow.ts";
import {
  CLIENT_SETTINGS_CHANGED_CHANNEL,
  LIVE_AGENT_ACTIVATE_CHANNEL,
  LIVE_AGENT_GET_CONFIG_CHANNEL,
  LIVE_AGENT_SHAREABLE_APPS_CHANNEL,
  LIVE_AGENT_PERMISSION_ACTION_CHANNEL,
  LIVE_AGENT_PERMISSIONS_CHANNEL,
  LIVE_AGENT_PLAN_CHOICE_CHANNEL,
  LIVE_AGENT_PLAN_STATUS_CHANNEL,
  LIVE_AGENT_PLAN_VOICE_CHECK_CHANNEL,
  LIVE_AGENT_PLAN_VOICE_CHECK_STEP_CHANNEL,
  LIVE_AGENT_ROUTE_CHECK_CHANNEL,
  LIVE_AGENT_SAVE_CONFIG_CHANNEL,
  LIVE_AGENT_SHORTCUT_TEST_CHANNEL,
  LIVE_AGENT_PROJECT_CHANNEL,
  LIVE_AGENT_NOTICE_CHANNEL,
  LIVE_AGENT_START_CHANNEL,
  LIVE_AGENT_STATUS_CHANNEL,
  LIVE_AGENT_VISION_MODELS_CHANNEL,
} from "../ipc/channels.ts";
import * as DesktopIpc from "../ipc/DesktopIpc.ts";
import * as QuickEntry from "../quickEntry/QuickEntryWindow.ts";
import * as DesktopClientSettings from "../settings/DesktopClientSettings.ts";
import { MacPermissions } from "../permissions/MacPermissions.ts";
import { appGlobalShortcuts } from "../quickEntry/appGlobalShortcuts.ts";
import { listAgentApps, liveControlHelperPath } from "../window/LiveControl.ts";
import { appFileIcon, snapShotIconDataUrl } from "../snapShot/DesktopSnapShot.ts";
import { shareableApps } from "./liveAgentApps.ts";
import { makeVoiceWindowOpener } from "./LiveAgentVoiceWindow.ts";
import { makePlanVoiceCheck, sayClip } from "./liveAgentPlanVoiceCheck.ts";
import { makeLiveAgentSettingsBridge } from "./liveAgentSettingsBridge.ts";
import { LiveAgentServer } from "./LiveAgentServer.ts";
import { LiveAgentSessions, timingLog, type StartResult } from "./LiveAgentSession.ts";
import { localSpeechModelFolder } from "./localSpeechModel.ts";
import { suppressionOwnerOf } from "../snapShot/shortcutSuppression.ts";
import {
  LIVE_AGENT_SHORTCUT_OWNER,
  makeLiveAgentActivation,
  makeLiveAgentShortcut,
} from "./liveAgentShortcut.ts";

/** The local timing log, beside the app's other logs. Numbers and verbs only. */
export const LIVE_AGENT_TIMING_FILE = "live-agent-timings.jsonl";
export { LIVE_AGENT_SHORTCUT_OWNER };

/** What the menu, the shortcut and the settings page say when start is refused. */
export function startRefusalMessage(error: LiveAgentStartRefusal | LiveAgentBridgeError): string {
  switch (error) {
    case "disabled":
      return `Turn on ${LIVE_AGENT_NAME} in Settings first.`;
    case "not_configured":
    case "not_found":
      return `Choose a model for ${LIVE_AGENT_NAME} in Settings first.`;
    case "consent_required":
      return "Confirm who receives the screen in Settings first.";
    case "permissions":
      return "Allow the permissions Persi asks for, then try again.";
    case "locked":
      return "Unlock this Mac and try again.";
    case "remote_control":
      return "Another of your devices controls this Mac. End that first.";
    case "remote_view":
      return "Another of your devices is viewing this Mac. End that view first.";
    case "showing_remote":
      return "This Mac shows another machine's screen. Close that view first.";
    case "voice_check_open":
      return `Click Stop to finish the voice check, then start ${LIVE_AGENT_NAME}.`;
    case "live_control_on":
      return "Live Control is open. Wait for it to close, then press the shortcut again.";
    case "project_call_on":
      return "A project call is in progress. Wait for the call to end, then press the shortcut again.";
    case "computer_action_on":
      return "A computer action is running. Wait for it to finish, then press the shortcut again.";
    case "busy":
    case "gate_busy":
      return `Wait for the current ${LIVE_AGENT_NAME} check or session to finish.`;
    case "not_macos":
      return `${LIVE_AGENT_NAME} works on macOS only.`;
    case "rules_hold":
      return "Your team rules hold this right now.";
    case "budget":
      return "The spending cap is reached.";
    case "shortcut_taken":
      return "That shortcut is already used by another feature or app. Choose another.";
    default:
      return "Couldn’t reach this Mac’s Persi service. Try again.";
  }
}

export class DesktopLiveAgent extends Context.Service<
  DesktopLiveAgent,
  {
    /**
     * File menu, shortcut and sidebar button: a running session comes forward; a refusal is
     * shown, or `setup` opens when its next step is there.
     */
    readonly open: (setup?: () => void) => Promise<StartResult>;
    readonly start: () => Promise<StartResult>;
  }
>()("@specweave-studio/desktop/liveAgent/liveAgentIpc/DesktopLiveAgent") {}

const forbidden = { ok: false as const, error: "forbidden" as const };

/** Private pre-recorded practice reply. Neither a packaged asset nor a renderer path.
 * No network fallback if playback fails, and no key in the demonstration profile. */
async function readRehearsal(path: string): Promise<string | null> {
  const file = await NodeFSP.open(
    path,
    NodeFSP.constants.O_RDONLY | NodeFSP.constants.O_NOFOLLOW | NodeFSP.constants.O_NONBLOCK,
  );
  try {
    const info = await file.stat();
    if (!info.isFile() || info.size < 4 || info.size > (LIVE_AGENT_SAMPLE_LIMIT * 3) / 4)
      return null;
    const buffer = Buffer.alloc(info.size);
    if ((await file.read(buffer)).bytesRead !== info.size) return null;
    return parseVoiceSample(buffer.toString("base64"));
  } finally {
    await file.close();
  }
}

/** What a note needs of an app window. */
interface LiveAgentNoteWindow {
  isDestroyed(): boolean;
  isFocused(): boolean;
  readonly webContents: {
    isDestroyed(): boolean;
    send(channel: string, ...args: ReadonlyArray<unknown>): void;
  };
}

/**
 * What a session tells the person in words of its own: `{ note }` on the notice channel to the
 * focused app window. Only confirmations expire. A window shows notes only once its page has
 * said so (`listens`): the sign-in and pairing pages and a page from before this shape have not.
 * With no such window in front, the first one that listens keeps the note and a notification says
 * it now. Never a dialog: a message box with no parent window is app-modal on macOS, so the main
 * process, its timers and a session start all wait for the click.
 */
export function makeLiveAgentNote<Window extends LiveAgentNoteWindow>(options: {
  readonly windows: () => Promise<ReadonlyArray<Window>>;
  readonly listens: (window: Window) => boolean;
  readonly banner: (body: string) => void;
}): (message: string, confirmation?: boolean) => void {
  return (message, confirmation) => {
    void options.windows().then(
      (windows) => {
        const listening = windows.filter(
          (window) =>
            !window.isDestroyed() && !window.webContents.isDestroyed() && options.listens(window),
        );
        const front = listening.find((window) => window.isFocused());
        (front ?? listening[0])?.webContents.send(LIVE_AGENT_NOTICE_CHANNEL, {
          note: message,
          ...(confirmation ? { confirmation: true } : {}),
        });
        if (!front) options.banner(message);
      },
      () => options.banner(message),
    );
  };
}

export function makeProjectCalls(list: () => Promise<readonly Electron.BrowserWindow[]>) {
  // A request belongs to one app window. Neither a second window nor a
  // navigation can claim its approval or deliver an answer for it.
  const projectCalls = new Map<
    string,
    {
      owner: Electron.BrowserWindow;
      authorize: (title: string) => Promise<boolean>;
      finish: (answer: string) => void;
    }
  >();
  const projectRequest: NonNullable<
    import("./jarvisPreferences.ts").PersiAppControl["projectRequest"]
  > = async (text, signal, authorize, id) => {
    const windows = (await list()).filter(
      (w) => !w.isDestroyed() && w.isVisible() && !w.isMinimized(),
    );
    const owner =
      windows.find((w) => w.isFocused()) ?? (windows.length === 1 ? windows[0] : undefined);
    const unavailable = "Focus one Persi project window and try again.";
    if (!owner || signal.aborted) return unavailable;
    const contents = owner.webContents;
    const initial = URL.parse(contents.getURL());
    return new Promise<string>((resolve) => {
      const finish = (answer: string) => {
        if (!projectCalls.delete(id)) return;
        clearTimeout(timer);
        signal.removeEventListener("abort", stop);
        contents.removeListener("destroyed", stop);
        contents.removeListener("did-navigate", stop);
        contents.removeListener("did-navigate-in-page", onInPage);
        contents.removeListener("render-process-gone", stop);
        resolve(answer);
      };
      const stop = () => {
        finish(unavailable);
        if (!contents.isDestroyed()) contents.send(LIVE_AGENT_PROJECT_CHANNEL, id);
      };
      const onInPage = (_event: unknown, url: string, isMainFrame: boolean) => {
        if (!isMainFrame) return;
        const next = URL.parse(url);
        if (
          !next ||
          !initial ||
          next.origin !== initial.origin ||
          next.pathname !== initial.pathname
        )
          stop();
      };
      const timer = setTimeout(stop, 4000);
      projectCalls.set(id, {
        owner,
        authorize: (project) => {
          clearTimeout(timer);
          return authorize(project);
        },
        finish,
      });
      signal.addEventListener("abort", stop, { once: true });
      contents.once("destroyed", stop);
      contents.once("did-navigate", stop);
      contents.on("did-navigate-in-page", onInPage);
      contents.once("render-process-gone", stop);
      contents.send(LIVE_AGENT_PROJECT_CHANNEL, id, text);
    });
  };
  const reply = async (input: unknown, owner: Electron.BrowserWindow) => {
    if (!input || typeof input !== "object" || !("id" in input) || typeof input.id !== "string")
      return false;
    const call = projectCalls.get(input.id);
    if (!call || call.owner !== owner) return false;
    if ("project" in input && typeof input.project === "string")
      return call.authorize(input.project);
    if ("answer" in input && typeof input.answer === "string") {
      call.finish(input.answer);
      return true;
    }
    return false;
  };
  return { projectRequest, reply };
}

/** @public Service construction is part of the canonical Effect module API. */
export const make = Effect.gen(function* () {
  const desktop = yield* DesktopWindow;
  const environment = yield* DesktopEnvironment.DesktopEnvironment;
  const ipc = yield* DesktopIpc.DesktopIpc;
  const electronWindow = yield* ElectronWindow.ElectronWindow;
  const place = yield* makeLocalPlace;
  const local = yield* DesktopLocalEnvironmentAuth;
  const localService = yield* DesktopLocalService.DesktopLocalService;
  const run = Effect.runPromiseWith(yield* Effect.context<never>());

  const server = new LiveAgentServer({
    place: () => run(place.pipe(Effect.orElseSucceed(() => null))),
    token: () => run(local.getBearerToken.pipe(Effect.orElseSucceed(() => ""))),
  });
  /** The pages that show a session's notes, by the id of their web contents. */
  const notePages = new Set<number>();
  const notePagesWatched = new WeakSet<Electron.WebContents>();
  const notify = makeLiveAgentNote({
    windows: () => run(electronWindow.appWindows),
    listens: (window) => notePages.has(window.webContents.id),
    banner: (body) => {
      if (Electron.Notification.isSupported())
        new Electron.Notification({ title: LIVE_AGENT_NAME, body, silent: true }).show();
    },
  });
  const rehearsal =
    environment.isDevelopment && !environment.isPackaged && environment.platform === "darwin"
      ? yield* Effect.promise(() =>
          readRehearsal(environment.path.join(environment.baseDir, "hands-rehearsal.mp3")).catch(
            () => null,
          ),
        )
      : null;
  // ChatGPT voice's WebRTC peer, in a hidden window that is never shown (1953).
  const voiceWindow = makeVoiceWindowOpener(
    environment.path.join(environment.dirname, "live-agent-voice-preload.cjs"),
  );

  const clientSettingsOpt = yield* Effect.serviceOption(
    DesktopClientSettings.DesktopClientSettings,
  );
  const quickEntryOpt = yield* Effect.serviceOption(QuickEntry.QuickEntry);
  const encodeClientSettings = Schema.encodeEffect(ClientSettingsSchema);
  const appVersion = readDesktopAppVersion();

  const projectCalls = makeProjectCalls(() => run(electronWindow.appWindows));
  const sessions = new LiveAgentSessions({
    openSettings: () =>
      run(desktop.dispatchMenuAction("open-jarvis-preferences", { reveal: true, target: "main" })),
    appControl: {
      projectRequest: projectCalls.projectRequest,
      ...(appVersion ? { appVersion } : {}),
      readWindowContext: async () => {
        const windows = await run(electronWindow.appWindows).catch(() => []);
        const liveWindows = windows.filter((window) => !window.isDestroyed());
        const focusedWindow = liveWindows.find((window) => window.isFocused());
        const primary = focusedWindow ?? liveWindows[0];
        let fontSizeInterface: number = DEFAULT_CLIENT_SETTINGS.fontSizeInterface;
        if (Option.isSome(clientSettingsOpt)) {
          const saved = await run(clientSettingsOpt.value.get).catch(() => Option.none());
          if (Option.isSome(saved)) {
            fontSizeInterface = saved.value.fontSizeInterface;
          }
        }
        return {
          windowTitle: primary ? primary.getTitle() || null : null,
          focused: Boolean(focusedWindow),
          fontSizeInterface,
        };
      },
      setFontSizeInterface: async (intent) => {
        if (Option.isNone(clientSettingsOpt)) {
          throw new Error("Client settings store unavailable");
        }
        const store = clientSettingsOpt.value;
        const state: {
          transition: ReturnType<typeof computeFontSizeTransition> | null;
          written: typeof DEFAULT_CLIENT_SETTINGS | null;
        } = { transition: null, written: null };
        const verified = store.update
          ? await run(
              store.update((saved) => {
                const base = Option.isSome(saved) ? saved.value : DEFAULT_CLIENT_SETTINGS;
                const nextTransition = computeFontSizeTransition(base.fontSizeInterface, intent);
                state.transition = nextTransition;
                if (nextTransition.status !== "changed") return null;
                state.written = { ...base, fontSizeInterface: nextTransition.next };
                return state.written;
              }),
            )
          : await (async () => {
              const saved = await run(store.get);
              const base = Option.isSome(saved) ? saved.value : DEFAULT_CLIENT_SETTINGS;
              const nextTransition = computeFontSizeTransition(base.fontSizeInterface, intent);
              state.transition = nextTransition;
              if (nextTransition.status !== "changed") return saved;
              state.written = { ...base, fontSizeInterface: nextTransition.next };
              await run(store.set(state.written));
              return run(store.get);
            })();
        const transition = state.transition;
        if (!transition) {
          return {
            transition: { status: "unchanged", current: DEFAULT_CLIENT_SETTINGS.fontSizeInterface },
            effectiveSize: null,
          };
        }
        if (transition.status !== "changed") {
          return {
            transition,
            effectiveSize: Option.isSome(verified) ? verified.value.fontSizeInterface : null,
          };
        }
        if (Option.isSome(verified)) {
          const encoded = await run(encodeClientSettings(verified.value));
          const appWindows = await run(electronWindow.appWindows).catch(() => []);
          const quickWindows = Option.isSome(quickEntryOpt)
            ? Option.toArray(await run(quickEntryOpt.value.window).catch(() => Option.none()))
            : [];
          for (const window of [...appWindows, ...quickWindows]) {
            await run(
              Effect.try(() => {
                if (window.isDestroyed() || window.webContents.isDestroyed()) return;
                window.webContents.send(CLIENT_SETTINGS_CHANGED_CHANNEL, encoded);
              }).pipe(
                Effect.catch((cause) =>
                  Effect.logWarning("Could not share client settings with a window", cause),
                ),
              ),
            );
          }
          return { transition, effectiveSize: verified.value.fontSizeInterface };
        }
        // Treat missing post-write readback as unverified (null) and never broadcast unverified values.
        return { transition, effectiveSize: null };
      },
      zoomWindow: (direction) => run(desktop.zoomMain(direction)),
      openAppearanceSettings: () =>
        run(
          desktop.dispatchMenuAction("open-appearance-settings", { reveal: true, target: "main" }),
        ),
    },
    ...(rehearsal ? { rehearsal } : {}),
    host: environment,
    voiceWindow,
    hostGranted: (name) =>
      name === "screen"
        ? Electron.systemPreferences.getMediaAccessStatus("screen") === "granted"
        : Electron.systemPreferences.isTrustedAccessibilityClient(false),
    server,
    // The home of the server this app talks to: an attached service's own, else this app's.
    speechModelFolder: () =>
      run(localService.attached).then((attached) =>
        localSpeechModelFolder(
          Option.isSome(attached) ? attached.value.baseDir : environment.baseDir,
        ),
      ),
    notify,
    // The pill or the text window's close button: saved like a Settings change, display only.
    saveDisplay: (patch) => settings.saveConfig(patch),
    record: timingLog(environment.path.join(environment.logDir, LIVE_AGENT_TIMING_FILE)),
    // The pill names the talk shortcut only while this app holds it and a press reaches it: not
    // while Settings records a new chord (M3-07).
    talkShortcut: () => shortcut.active(),
  });

  // Never start on the transient enabled state between a write and a shortcut rollback.
  const start = (): Promise<StartResult> =>
    settings.saving() ? Promise.resolve({ ok: false, error: "unavailable" }) : sessions.start();
  // Only app windows receive these messages. A press while Persi is in the background
  // must not pull focus away from the call or action that owns the screen.
  const tested = (shortcut: string, taken = false) => {
    void run(electronWindow.appWindows).then((windows) => {
      for (const window of windows)
        if (!window.isDestroyed() && !window.webContents.isDestroyed())
          window.webContents.send(LIVE_AGENT_SHORTCUT_TEST_CHANNEL, shortcut, taken);
    });
  };
  let lastNotice: { error: string; at: number } | undefined;
  const refused = (error: LiveAgentBridgeError) => {
    // A separate held-input safety prompt is already on screen.
    if (error === "gate_busy" && liveControlGate.releasePending) return;
    const at = performance.now();
    if (lastNotice?.error === error && at - lastNotice.at < 3000) return;
    lastNotice = { error, at };
    void run(electronWindow.appWindows).then((windows) => {
      const available = windows.filter((window) => !window.isDestroyed());
      const focused = available.find((window) => window.isFocused());
      (focused ?? available[0])?.webContents.send(LIVE_AGENT_NOTICE_CHANNEL, error);
      if (!focused && Electron.Notification.isSupported())
        new Electron.Notification({
          title: LIVE_AGENT_NAME,
          body: startRefusalMessage(error),
          silent: true,
        }).show();
    });
  };
  const opened = () => {
    void sessions.listen(true, true);
  };
  const { open, press, test, lost } = makeLiveAgentActivation({ start, tested, opened, refused });
  const shortcut = makeLiveAgentShortcut(
    appGlobalShortcuts,
    (chord) =>
      press(chord, () => {
        void run(
          desktop
            .dispatchMenuAction("open-live-agent-settings", { reveal: true })
            .pipe(Effect.ignore),
        );
      }),
    environment.platform,
    () => sessions.syncShortcut(),
  );
  const settings = makeLiveAgentSettingsBridge(server, shortcut, (config) =>
    sessions.configSaved(config),
  );

  if (environment.platform === "darwin") {
    const macPermissions = yield* MacPermissions;
    /** Only the app's own windows: an installed page or a screen viewer gets nothing. */
    const fromAppWindow = (event: DesktopIpc.DesktopIpcInvokeEvent | undefined) =>
      Effect.map(electronWindow.appWindows, (windows) =>
        event === undefined
          ? undefined
          : windows.find(
              (window) => !window.isDestroyed() && window.webContents.id === event.sender.id,
            ),
      );
    // Every payload is checked here by the shared parsers, so the IPC schema passes it through.
    const method = (
      channel: string,
      call: (input: unknown, owner: Electron.BrowserWindow) => Promise<unknown>,
    ) =>
      ipc.handle(
        DesktopIpc.makeIpcMethod({
          channel,
          payload: Schema.Unknown,
          result: Schema.Unknown,
          handler: (input, event) =>
            Effect.flatMap(fromAppWindow(event), (owner): Effect.Effect<unknown> =>
              owner
                ? Effect.promise(() =>
                    call(input, owner).catch(() => ({ ok: false as const, error: "unavailable" })),
                  )
                : Effect.succeed(forbidden),
            ),
        }),
      );
    yield* method(LIVE_AGENT_PROJECT_CHANNEL, projectCalls.reply);
    yield* method(LIVE_AGENT_SHORTCUT_TEST_CHANNEL, async (active, owner) => {
      if (typeof active !== "boolean") return forbidden;
      test(suppressionOwnerOf(owner).contents, active);
      sessions.syncShortcut();
      return { ok: true, value: null };
    });
    // A page says when it starts and stops showing notes. A reload forgets it until it says so again.
    yield* method(LIVE_AGENT_NOTICE_CHANNEL, async (listening, owner) => {
      if (typeof listening !== "boolean") return forbidden;
      const contents = owner.webContents;
      const id = contents.id;
      if (!listening) notePages.delete(id);
      else {
        notePages.add(id);
        if (!notePagesWatched.has(contents)) {
          notePagesWatched.add(contents);
          contents.on("did-navigate", () => notePages.delete(id));
          contents.once("destroyed", () => notePages.delete(id));
        }
      }
      return { ok: true, value: null };
    });
    const unsubscribe = shortcut.onLost((chord) => {
      lost(chord);
      sessions.syncShortcut();
    });
    yield* method(LIVE_AGENT_GET_CONFIG_CHANNEL, settings.getConfig);
    yield* method(LIVE_AGENT_SHAREABLE_APPS_CHANNEL, async () => ({
      ok: true,
      value: await shareableApps(
        async (signal) => liveControlHelperPath(environment, signal),
        async (path) => snapShotIconDataUrl(await appFileIcon(path, environment.platform)) ?? null,
        listAgentApps,
      ),
    }));
    yield* method(LIVE_AGENT_SAVE_CONFIG_CHANNEL, settings.saveConfig);
    yield* method(LIVE_AGENT_VISION_MODELS_CHANNEL, (version) => server.visionModels(version));
    yield* method(LIVE_AGENT_ROUTE_CHECK_CHANNEL, (request) => server.routeCheck(request));
    yield* method(LIVE_AGENT_STATUS_CHANNEL, () => server.status());
    yield* method(LIVE_AGENT_PLAN_STATUS_CHANNEL, (recheck) => server.planStatus(recheck === true));
    yield* method(LIVE_AGENT_PLAN_CHOICE_CHANNEL, (choice) => server.planChoose(choice));
    // "Check ChatGPT voice": `true` only from its button, since it uses plan voice allowance. It
    // runs in the same hidden voice window a session uses, and only against this Mac's service.
    const planVoiceCheck = makePlanVoiceCheck({
      server,
      window: voiceWindow,
      clip: sayClip,
      after: (ms, run) => {
        const timer = setTimeout(run, ms);
        return () => clearTimeout(timer);
      },
      sessionOpen: () => sessions.running,
    });
    yield* method(LIVE_AGENT_PLAN_VOICE_CHECK_CHANNEL, (run, owner) =>
      planVoiceCheck(run === true, (step) => {
        if (!owner.isDestroyed() && !owner.webContents.isDestroyed())
          owner.webContents.send(LIVE_AGENT_PLAN_VOICE_CHECK_STEP_CHANNEL, step);
      }),
    );
    const readPermissions = () => sessions.permissions();
    yield* method(LIVE_AGENT_PERMISSIONS_CHANNEL, readPermissions);
    // Either setup surface may close during helper startup or a voice download. Its
    // cancellation is confined to this invocation in this window, never a live session.
    const checks = new Map<Electron.WebContents, { id: string; controller: AbortController }>();
    yield* method(LIVE_AGENT_PERMISSION_ACTION_CHANNEL, async (input, owner) => {
      const ask =
        typeof input === "object" && input !== null ? (input as Record<string, unknown>) : {};
      if (
        ask.inline !== undefined ||
        ask.practiceId !== undefined ||
        ask.action === "cancelVoiceCheck" ||
        ask.action === "voiceCheck" ||
        ask.action === "elevenLabsCheck" ||
        ask.action === "rehearsalCheck"
      ) {
        const id = ask.practiceId;
        const sender = owner.webContents;
        if (ask.name !== "microphone" || typeof id !== "string" || !/^[a-f0-9-]{36}$/i.test(id))
          return { ok: false, error: "bad_request" };
        const inline = ask.inline;
        if (
          inline !== undefined &&
          inline !== "reply" &&
          !(inline === "silent" && ask.action === "voiceCheck")
        )
          return { ok: false, error: "bad_request" };
        const current = checks.get(sender);
        if (ask.action === "cancelVoiceCheck") {
          if (current?.id === id) current.controller.abort();
          return { ok: true, value: null };
        }
        if (
          ask.action !== "voiceCheck" &&
          ask.action !== "elevenLabsCheck" &&
          ask.action !== "rehearsalCheck"
        )
          return { ok: false, error: "bad_request" };
        // An aborted probe is already stopping. Sessions waits for its helper
        // to exit before starting the next one, even after a window reload.
        if (current && !current.controller.signal.aborted) return { ok: false, error: "busy" };
        const controller = new AbortController();
        checks.set(sender, { id, controller });
        const stop = () => controller.abort();
        sender.once("destroyed", stop);
        sender.once("render-process-gone", stop);
        sender.once("did-navigate", stop);
        try {
          const publish = (...payload: (number | string)[]) => {
            if (sender.isDestroyed()) return stop();
            if (!controller.signal.aborted) {
              try {
                sender.send(LIVE_AGENT_PERMISSION_ACTION_CHANNEL, id, ...payload);
              } catch {
                stop();
              }
            }
          };
          return await sessions.permissionAction(ask.name, ask.action, {
            signal: controller.signal,
            onReady: () => publish(),
            ...(inline ? { inline, onSignal: publish } : {}),
          });
        } finally {
          if (checks.get(sender)?.controller === controller) checks.delete(sender);
          sender.removeListener("destroyed", stop);
          sender.removeListener("render-process-gone", stop);
          sender.removeListener("did-navigate", stop);
        }
      }
      const name = ask.name;
      if (ask.action === "openPane" && (name === "screen" || name === "accessibility")) {
        const fresh = await readPermissions();
        if (
          !fresh.ok ||
          owner.isDestroyed() ||
          !["missing", "denied", "relaunch"].includes(fresh.value.permissions[name])
        )
          return fresh;
      }
      const result = await sessions.permissionAction(name, ask.action);
      // The native checklist opens the pane. Only the running bundle may be
      // dragged from the companion card. Never accept a renderer-supplied path.
      if (
        result.ok &&
        ask.action === "openPane" &&
        !owner.isDestroyed() &&
        (name === "screen" || name === "accessibility") &&
        ["missing", "denied"].includes(result.value.permissions[name])
      ) {
        const pane = name === "screen" ? "screen-recording" : "accessibility";
        // Only poll Electron's non-prompting status while the app is in the
        // background. On return, setup verifies the native helper before advancing.
        await run(macPermissions.showHelper(pane, owner, undefined, undefined, true));
      }
      return result;
    });
    // The sidebar button goes through the same activation as the menu and the shortcut. Its own
    // window opens setup and tells a refusal, so main does neither. Like the menu, it never
    // listens. Answers once the panel is up, so the first-call steps point at a running session.
    yield* method(LIVE_AGENT_ACTIVATE_CHANNEL, async (input) => {
      if (input !== undefined) return { ok: false, error: "bad_request" };
      const result = await open(() => undefined, false, true);
      if (!result.ok) return result;
      const error = await sessions.panelError();
      return error === null ? result : { ok: false, error };
    });
    yield* method(LIVE_AGENT_START_CHANNEL, async (input, owner) => {
      if (settings.saving()) return { ok: false, error: "unavailable" };
      if (input === undefined) return sessions.startForPanel();
      // "Show the bar": the text field takes the keyboard; no microphone choice rides on it.
      if (
        typeof input === "object" &&
        input !== null &&
        !Array.isArray(input) &&
        Object.hasOwn(input, "input") &&
        (input as { input?: unknown }).input === true
      ) {
        if (Object.keys(input).length === 1) return sessions.startForPanel(undefined, true);
        if (
          Object.keys(input).length !== 2 ||
          !("card" in input) ||
          !Object.hasOwn(input, "card") ||
          !isInputCard(input.card)
        )
          return { ok: false, error: "bad_request" };
        // The renderer knows the card in CSS pixels. Only its owning window knows the global
        // desktop coordinates and zoom. Snapshot both before the helper starts.
        return sessions.startForPanel(
          undefined,
          visibleTutorialCard(
            input.card,
            owner.getContentBounds(),
            owner.webContents.getZoomFactor(),
          ),
        );
      }
      if (!input || typeof input !== "object" || Array.isArray(input))
        return { ok: false, error: "bad_request" };
      const keys = Object.keys(input);
      const { listen, reviewedVersion } = input as Record<string, unknown>;
      if (
        !keys.length ||
        keys.some((key) => key !== "listen" && key !== "reviewedVersion") ||
        (keys.includes("listen") && typeof listen !== "boolean") ||
        (keys.includes("reviewedVersion") &&
          (typeof reviewedVersion !== "number" ||
            !Number.isSafeInteger(reviewedVersion) ||
            reviewedVersion < 0))
      )
        return { ok: false, error: "bad_request" };
      return sessions.startForPanel(
        keys.includes("listen") ? (listen as boolean) : undefined,
        false,
        keys.includes("reviewedVersion") ? (reviewedVersion as number) : undefined,
      );
    });

    // The shortcut needs the app ready and this Mac's service up; try a few times.
    let tries = 0;
    let cancelled = false;
    let retry: ReturnType<typeof setTimeout> | undefined;
    const first = async () => {
      if (cancelled) return;
      const config = await settings.getConfig();
      if (cancelled) return;
      if (config.ok && config.value.shortcutTaken) lost(config.value.shortcut);
      if (config.ok && (!config.value.enabled || !appGlobalShortcuts().isRecordingSuppressed()))
        return;
      if (++tries < 8) retry = setTimeout(() => void first(), 15_000);
    };
    void Electron.app.whenReady().then(first);
    yield* Effect.addFinalizer(() =>
      Effect.sync(() => {
        cancelled = true;
        clearTimeout(retry);
        sessions.stop();
        unsubscribe();
        settings.close();
      }),
    );
  }

  return DesktopLiveAgent.of({ open, start });
});

export const layer = Layer.effect(DesktopLiveAgent, make);

function readDesktopAppVersion(): string | undefined {
  try {
    return Electron.app?.getVersion?.() || undefined;
  } catch {
    return undefined;
  }
}
