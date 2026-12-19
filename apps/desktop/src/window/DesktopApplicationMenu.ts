import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";

import type * as Electron from "electron";

import {
  DESKTOP_AWAY_BACK_ACTION,
  DESKTOP_AWAY_START_ACTION,
  DESKTOP_FEEDBACK_ACTIONS,
} from "@specweave-studio/contracts";

import { makeComponentLogger } from "../app/DesktopObservability.ts";
import * as ElectronDialog from "../electron/ElectronDialog.ts";
import * as ElectronMenu from "../electron/ElectronMenu.ts";
import * as DesktopEnvironment from "../app/DesktopEnvironment.ts";
import { HANDOFF_MACHINE_ACTION } from "../app/DesktopHandoffSleep.ts";
import * as DesktopUpdates from "../updates/DesktopUpdates.ts";
import * as DesktopWindow from "./DesktopWindow.ts";
import { openLiveControl } from "./LiveControl.ts";
import { DesktopLiveSelection } from "../app/DesktopLiveSelection.ts";
import { DesktopLiveAgent } from "../liveAgent/liveAgentIpc.ts";
import { LIVE_AGENT_MENU_LABEL } from "@specweave-studio/shared/liveAgent/names";
import * as QuickEntry from "../quickEntry/QuickEntryWindow.ts";

export class DesktopApplicationMenuActionError extends Schema.TaggedError<DesktopApplicationMenuActionError>()(
  "DesktopApplicationMenuActionError",
  {
    action: Schema.String,
    cause: Schema.Defect(),
  },
) {
  override get message(): string {
    return `Desktop menu action "${this.action}" failed.`;
  }
}

export class DesktopApplicationMenu extends Context.Service<
  DesktopApplicationMenu,
  {
    readonly configure: Effect.Effect<void>;
  }
>()("@specweave-studio/desktop/window/DesktopApplicationMenu") {}

type DesktopApplicationMenuRuntimeServices =
  | DesktopUpdates.DesktopUpdates
  | DesktopWindow.DesktopWindow
  | ElectronDialog.ElectronDialog;

const { logInfo: logUpdaterInfo } = makeComponentLogger("desktop-updater");

const { logError: logMenuError } = makeComponentLogger("desktop-menu");

const dispatchMenuAction = Effect.fn("desktop.menu.dispatchMenuAction")(function* (
  action: string,
): Effect.fn.Return<void, DesktopWindow.DesktopWindowError, DesktopWindow.DesktopWindow> {
  const desktopWindow = yield* DesktopWindow.DesktopWindow;
  yield* desktopWindow.dispatchMenuAction(action, {
    reveal: action !== "paste-as-text",
  });
});

const zoomMainWindow = Effect.fn("desktop.menu.zoomMainWindow")(function* (
  direction: DesktopWindow.MainWindowZoomDirection,
): Effect.fn.Return<void, never, DesktopWindow.DesktopWindow> {
  const desktopWindow = yield* DesktopWindow.DesktopWindow;
  yield* desktopWindow.zoomMain(direction);
});

const checkForUpdatesFromMenu = Effect.gen(function* () {
  const updates = yield* DesktopUpdates.DesktopUpdates;
  const electronDialog = yield* ElectronDialog.ElectronDialog;
  const result = yield* updates.check("menu");
  const updateState = result.state;

  if (updateState.status === "up-to-date") {
    yield* electronDialog.showMessageBox({
      type: "info",
      title: "You're up to date!",
      message: `Persi ${updateState.currentVersion} is currently the newest version available.`,
      buttons: ["OK"],
    });
  } else if (updateState.status === "error") {
    yield* electronDialog.showMessageBox({
      type: "warning",
      title: "Update check failed",
      message: "Could not check for updates.",
      detail: updateState.message ?? "An unknown error occurred. Please try again later.",
      buttons: ["OK"],
    });
  }
}).pipe(Effect.withSpan("desktop.menu.checkForUpdates"));

const handleCheckForUpdatesMenuClick = Effect.gen(function* () {
  const updates = yield* DesktopUpdates.DesktopUpdates;
  const electronDialog = yield* ElectronDialog.ElectronDialog;
  const disabledReason = yield* updates.disabledReason;
  if (Option.isSome(disabledReason)) {
    yield* logUpdaterInfo("manual update check requested, but updates are disabled", {
      disabledReason: disabledReason.value,
    });
    yield* electronDialog.showMessageBox({
      type: "info",
      title: "Updates unavailable",
      message: "Automatic updates are not available right now.",
      detail: disabledReason.value,
      buttons: ["OK"],
    });
    return;
  }

  const desktopWindow = yield* DesktopWindow.DesktopWindow;
  yield* desktopWindow.ensureMain;
  yield* checkForUpdatesFromMenu;
}).pipe(Effect.withSpan("desktop.menu.handleCheckForUpdatesClick"));

/** @public Service construction is part of the canonical Effect module API. */
export const make = Effect.gen(function* () {
  const electronMenu = yield* ElectronMenu.ElectronMenu;
  const connectedSelection = Option.getOrUndefined(
    yield* Effect.serviceOption(DesktopLiveSelection),
  );
  const liveAgent = Option.getOrUndefined(yield* Effect.serviceOption(DesktopLiveAgent));
  const environment = yield* DesktopEnvironment.DesktopEnvironment;
  // Off macOS Electron's app name stays on the pre-rename identity (see
  // DesktopEnvironment), so the menu names the product from the display name.
  const appName = environment.displayName;
  const context = yield* Effect.context<DesktopApplicationMenuRuntimeServices>();
  const runPromise = Effect.runPromiseWith(context);

  const runMenuEffect = <E>(
    action: string,
    effect: Effect.Effect<void, E, DesktopApplicationMenuRuntimeServices>,
  ) => {
    void runPromise(
      effect.pipe(
        Effect.annotateLogs({ action }),
        Effect.withSpan("desktop.menu.action"),
        Effect.catchCause((cause) => {
          const error = new DesktopApplicationMenuActionError({ action, cause });
          return logMenuError(error.message, { error });
        }),
      ),
    );
  };

  const configure = Effect.gen(function* () {
    const checkForUpdatesClick = () => {
      runMenuEffect("check-for-updates", handleCheckForUpdatesMenuClick);
    };
    const feedbackClick = (action: string) => () => {
      runMenuEffect(action, dispatchMenuAction(action));
    };
    // The way to the pop-up on a desktop with no global shortcut. Absent in tests that
    // build the menu without it.
    const quickAskClick = () => {
      runMenuEffect(
        "quick-ask",
        Effect.serviceOption(QuickEntry.QuickEntry).pipe(
          Effect.flatMap((quickEntry) =>
            Option.isSome(quickEntry) ? quickEntry.value.show : Effect.void,
          ),
        ),
      );
    };
    const askProjectClick = feedbackClick("ask-project-persi");
    const openLiveAgentClick =
      environment.platform === "darwin" && liveAgent
        ? () =>
            void liveAgent.open(() => {
              runMenuEffect(
                "open-live-agent-settings",
                dispatchMenuAction("open-live-agent-settings"),
              );
            })
        : undefined;
    const liveControlClick = () => {
      void openLiveControl(
        environment,
        (message) =>
          runMenuEffect(
            "live-control",
            Effect.gen(function* () {
              const dialog = yield* ElectronDialog.ElectronDialog;
              yield* dialog.showMessageBox({
                type: "info",
                title: "Live Control",
                message,
                buttons: ["OK"],
              });
            }),
          ),
        connectedSelection?.ask,
        openLiveAgentClick ?? askProjectClick,
      );
    };
    const settingsClick = () => {
      runMenuEffect("open-settings", dispatchMenuAction("open-settings"));
    };
    const handOffMachineClick = () => {
      runMenuEffect(HANDOFF_MACHINE_ACTION, dispatchMenuAction(HANDOFF_MACHINE_ACTION));
    };
    const awayClick = (action: string) => () => {
      runMenuEffect(action, dispatchMenuAction(action));
    };
    // Chromium already pastes as plain text for this chord, so the accelerator
    // needs nothing from the menu: the composer and the terminal each arm
    // themselves from the same keydown. Routing it through the renderer anyway
    // lands a second, injected paste and doubles the text. Only a menu click,
    // which produces no keystroke for them to see, needs that round trip.
    const pasteAsTextClick = (
      _item: Electron.MenuItem,
      _window: Electron.BaseWindow | undefined,
      event: Electron.KeyboardEvent,
    ) => {
      if (event.triggeredByAccelerator === true) return;
      runMenuEffect("paste-as-text", dispatchMenuAction("paste-as-text"));
    };
    const zoomClick = (direction: DesktopWindow.MainWindowZoomDirection) => () => {
      runMenuEffect(`zoom-${direction}`, zoomMainWindow(direction));
    };
    const template: Electron.MenuItemConstructorOptions[] = [];

    if (environment.platform === "darwin") {
      template.push({
        label: appName,
        submenu: [
          { role: "about", label: `About ${appName}` },
          {
            label: "Check for Updates...",
            click: checkForUpdatesClick,
          },
          { type: "separator" },
          {
            label: "Send Feedback",
            submenu: [
              { label: "Report a Bug...", click: feedbackClick(DESKTOP_FEEDBACK_ACTIONS.bug) },
              { label: "Suggest an Idea...", click: feedbackClick(DESKTOP_FEEDBACK_ACTIONS.idea) },
              {
                label: "Ask a Question...",
                click: feedbackClick(DESKTOP_FEEDBACK_ACTIONS.question),
              },
            ],
          },
          { type: "separator" },
          {
            label: "Settings...",
            accelerator: "CmdOrCtrl+,",
            click: settingsClick,
          },
          { type: "separator" },
          { role: "services" },
          { type: "separator" },
          { role: "hide", label: `Hide ${appName}` },
          { role: "hideOthers" },
          { role: "unhide" },
          { type: "separator" },
          { role: "quit", label: `Quit ${appName}` },
        ],
      });
    }

    template.push(
      {
        label: "File",
        submenu: [
          ...(environment.platform === "darwin"
            ? []
            : [
                {
                  label: "Settings...",
                  accelerator: "CmdOrCtrl+,",
                  click: settingsClick,
                },
                { type: "separator" as const },
              ]),
          { label: "Quick Ask", click: quickAskClick },
          ...(openLiveAgentClick ? [] : [{ label: LIVE_AGENT_MENU_LABEL, click: askProjectClick }]),
          ...(environment.platform === "darwin"
            ? [
                {
                  label: "Live Control…",
                  accelerator: "Control+Command+L",
                  click: liveControlClick,
                },
                // No accelerator: its shortcut is global, from its settings, and a menu chord
                // would keep the registry from taking it.
                ...(openLiveAgentClick
                  ? [
                      {
                        label: LIVE_AGENT_MENU_LABEL,
                        click: openLiveAgentClick,
                      },
                    ]
                  : []),
              ]
            : []),
          { type: "separator" as const },
          { label: "Move Running Threads...", click: handOffMachineClick },
          { label: "Leave This Machine...", click: awayClick(DESKTOP_AWAY_START_ACTION) },
          { label: "Bring Work Back", click: awayClick(DESKTOP_AWAY_BACK_ACTION) },
          { type: "separator" as const },
          { role: environment.platform === "darwin" ? "close" : "quit" },
        ],
      },
      {
        label: "Edit",
        submenu: [
          { role: "undo" },
          { role: "redo" },
          { type: "separator" },
          { role: "cut" },
          { role: "copy" },
          { role: "paste" },
          {
            label: "Paste as Text",
            accelerator: "CmdOrCtrl+Shift+V",
            click: pasteAsTextClick,
          },
          { role: "delete" },
          { type: "separator" },
          { role: "selectAll" },
          ...(environment.platform === "darwin"
            ? [
                { type: "separator" as const },
                {
                  label: "Speech",
                  submenu: [{ role: "startSpeaking" as const }, { role: "stopSpeaking" as const }],
                },
              ]
            : []),
        ],
      },
      {
        label: "View",
        submenu: [
          { role: "reload" },
          { role: "forceReload" },
          { role: "toggleDevTools" },
          { type: "separator" },
          /*
            Not the zoom roles: those act on the focused webContents, so with
            an embedded preview WebContentsView focused they zoom the guest
            page and the app UI appears stuck. These always zoom the main
            window (see DesktopWindow.zoomMain).
          */
          { label: "Actual Size", accelerator: "CmdOrCtrl+0", click: zoomClick("reset") },
          { label: "Zoom In", accelerator: "CmdOrCtrl+=", click: zoomClick("in") },
          {
            label: "Zoom In",
            accelerator: "CmdOrCtrl+Plus",
            visible: false,
            click: zoomClick("in"),
          },
          { label: "Zoom Out", accelerator: "CmdOrCtrl+-", click: zoomClick("out") },
          { type: "separator" },
          { role: "togglefullscreen" },
        ],
      },
      { role: "windowMenu" },
      {
        role: "help",
        submenu: [
          {
            label: "Check for Updates...",
            click: checkForUpdatesClick,
          },
        ],
      },
    );

    yield* electronMenu.setApplicationMenu(template);
  }).pipe(Effect.withSpan("desktop.menu.configure"));

  return DesktopApplicationMenu.of({
    configure,
  });
});

export const layer = Layer.effect(DesktopApplicationMenu, make);
