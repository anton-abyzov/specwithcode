// @effect-diagnostics globalTimers:off -- The first shortcut sync waits for this Mac's service outside any fiber.
/**
 * Persi Hands in the desktop's main process: the one session owner, the settings bridge for the
 * renderer, and the global shortcut.
 *
 * - The bridge exists on macOS only. Each call answers only the main window or a project window
 *   (never an installed page or a screen viewer) and goes main -> this Mac's server with the
 *   owner proof; the renderer never holds a key, a token or the proof.
 * - The shortcut is registered under its own owner while the feature is on and released when it
 *   is off. A press while a session runs brings it forward; it never starts a second one.
 */
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Schema from "effect/Schema";
import * as Electron from "electron";

import { LIVE_AGENT_NAME } from "@specweave-studio/shared/liveAgent/names";
import type {
  LiveAgentBridgeError,
  LiveAgentConfig,
  LiveAgentStartRefusal,
} from "@specweave-studio/shared/liveAgent/protocol";

import * as DesktopEnvironment from "../app/DesktopEnvironment.ts";
import { makeLocalPlace } from "../app/DesktopLooseFileGrant.ts";
import { DesktopLocalEnvironmentAuth } from "../backend/DesktopLocalEnvironmentAuth.ts";
import * as ElectronDialog from "../electron/ElectronDialog.ts";
import * as ElectronWindow from "../electron/ElectronWindow.ts";
import {
  LIVE_AGENT_GET_CONFIG_CHANNEL,
  LIVE_AGENT_PERMISSION_ACTION_CHANNEL,
  LIVE_AGENT_PERMISSIONS_CHANNEL,
  LIVE_AGENT_SAVE_CONFIG_CHANNEL,
  LIVE_AGENT_START_CHANNEL,
  LIVE_AGENT_STATUS_CHANNEL,
} from "../ipc/channels.ts";
import * as DesktopIpc from "../ipc/DesktopIpc.ts";
import { appGlobalShortcuts } from "../quickEntry/appGlobalShortcuts.ts";
import { LiveAgentServer } from "./LiveAgentServer.ts";
import { LiveAgentSessions, timingLog, type StartResult } from "./LiveAgentSession.ts";
import {
  LIVE_AGENT_SHORTCUT_OWNER,
  makeLiveAgentShortcut,
  shortcutAfter,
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
    case "gate_busy":
      return "Stop Live Control, the project call or the running computer action first.";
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
    /** File menu and shortcut: a running session comes forward; a refusal is shown. */
    readonly open: () => void;
    readonly start: () => Promise<StartResult>;
  }
>()("@specweave-studio/desktop/liveAgent/liveAgentIpc/DesktopLiveAgent") {}

const forbidden = { ok: false as const, error: "forbidden" as const };

/** @public Service construction is part of the canonical Effect module API. */
export const make = Effect.gen(function* () {
  const environment = yield* DesktopEnvironment.DesktopEnvironment;
  const ipc = yield* DesktopIpc.DesktopIpc;
  const electronWindow = yield* ElectronWindow.ElectronWindow;
  const dialog = yield* ElectronDialog.ElectronDialog;
  const place = yield* makeLocalPlace;
  const local = yield* DesktopLocalEnvironmentAuth;
  const run = Effect.runPromiseWith(yield* Effect.context<never>());

  const server = new LiveAgentServer({
    place: () => run(place.pipe(Effect.orElseSucceed(() => null))),
    token: () => run(local.getBearerToken.pipe(Effect.orElseSucceed(() => ""))),
  });
  const notify = (message: string) =>
    void run(
      dialog
        .showMessageBox({ type: "info", title: LIVE_AGENT_NAME, message, buttons: ["OK"] })
        .pipe(Effect.ignore),
    );
  const sessions = new LiveAgentSessions({
    host: environment,
    server,
    notify,
    record: timingLog(environment.path.join(environment.logDir, LIVE_AGENT_TIMING_FILE)),
  });

  const open = () => {
    if (sessions.focus()) return;
    void sessions.start().then(
      (result) => {
        if (!result.ok) notify(startRefusalMessage(result.error));
      },
      () => notify(startRefusalMessage("unavailable")),
    );
  };

  const shortcut = makeLiveAgentShortcut(appGlobalShortcuts, open, environment.platform);
  const syncShortcut = (config: LiveAgentConfig) => {
    if (environment.platform !== "darwin") return;
    // A chord refused at start leaves the menu item as the way in.
    shortcut.sync(config);
  };

  if (environment.platform === "darwin") {
    /** Only the app's own windows: an installed page or a screen viewer gets nothing. */
    const fromAppWindow = (event: DesktopIpc.DesktopIpcInvokeEvent | undefined) =>
      Effect.map(
        electronWindow.appWindows,
        (windows) =>
          event !== undefined &&
          windows.some(
            (window) => !window.isDestroyed() && window.webContents.id === event.sender.id,
          ),
      );
    // Every payload is checked here by the shared parsers, so the IPC schema passes it through.
    const method = (channel: string, call: (input: unknown) => Promise<unknown>) =>
      ipc.handle(
        DesktopIpc.makeIpcMethod({
          channel,
          payload: Schema.Unknown,
          result: Schema.Unknown,
          handler: (input, event) =>
            Effect.flatMap(fromAppWindow(event), (allowed): Effect.Effect<unknown> =>
              allowed
                ? Effect.promise(() =>
                    call(input).catch(() => ({ ok: false as const, error: "unavailable" })),
                  )
                : Effect.succeed(forbidden),
            ),
        }),
      );
    yield* method(LIVE_AGENT_GET_CONFIG_CHANNEL, async () => {
      const result = await server.getConfig();
      if (result.ok) syncShortcut(result.value);
      return result;
    });
    yield* method(LIVE_AGENT_SAVE_CONFIG_CHANNEL, async (patch) => {
      // The chord the save would make active is taken before the save and kept only when the
      // save holds (L1): no other app can claim it in between, and a patch that only turns the
      // feature on is checked too. A chord another feature or app holds refuses the save.
      let wanted = shortcutAfter(patch, null);
      if (wanted === undefined) {
        const current = await server.getConfig().catch(() => null);
        if (!current?.ok) return { ok: false as const, error: "unavailable" as const };
        wanted = shortcutAfter(patch, current.value) ?? null;
      }
      const reservation = shortcut.reserve(wanted);
      if (!reservation.ok) return { ok: false as const, error: "shortcut_taken" as const };
      // Whatever the answer, the running session's grant may now be over; a saved change stops a
      // running session at once (H-03, H6).
      const result = await server.saveConfig(patch).catch(() => null);
      sessions.configSaved(result?.ok ? result.value : null);
      if (!result?.ok) reservation.rollback();
      if (result === null) return { ok: false as const, error: "unavailable" as const };
      // The reserved chord becomes the active one. Only when the service saved another chord
      // than the one reserved does this fall back to taking that chord now.
      if (!result.ok) return result;
      if (reservation.commit(result.value)) return result;
      // Recording temporarily releases every OS shortcut. Roll back to the previous
      // registration even when the registry is waiting to restore it.
      const prior = shortcut.retained();
      if (prior !== null && prior !== result.value.shortcut) {
        const restored = await server.saveConfig({ shortcut: prior }).catch(() => null);
        sessions.configSaved(restored?.ok ? restored.value : null);
      }
      return { ok: false as const, error: "shortcut_taken" as const };
    });
    yield* method(LIVE_AGENT_STATUS_CHANNEL, () => server.status());
    yield* method(LIVE_AGENT_PERMISSIONS_CHANNEL, () => sessions.permissions());
    yield* method(LIVE_AGENT_PERMISSION_ACTION_CHANNEL, (input) => {
      const ask =
        typeof input === "object" && input !== null ? (input as Record<string, unknown>) : {};
      return sessions.permissionAction(ask.name, ask.action);
    });
    yield* method(LIVE_AGENT_START_CHANNEL, () => sessions.start());

    // The shortcut needs the app ready and this Mac's service up; try a few times.
    let tries = 0;
    let cancelled = false;
    let retry: ReturnType<typeof setTimeout> | undefined;
    const first = async () => {
      if (cancelled) return;
      const config = await server.getConfig();
      if (cancelled) return;
      if (config.ok && (!config.value.enabled || !appGlobalShortcuts().isRecordingSuppressed()))
        return syncShortcut(config.value);
      if (++tries < 8) retry = setTimeout(() => void first(), 15_000);
    };
    void Electron.app.whenReady().then(first);
    yield* Effect.addFinalizer(() =>
      Effect.sync(() => {
        cancelled = true;
        clearTimeout(retry);
        sessions.stop();
        shortcut.release();
      }),
    );
  }

  return DesktopLiveAgent.of({ open, start: () => sessions.start() });
});

export const layer = Layer.effect(DesktopLiveAgent, make);
