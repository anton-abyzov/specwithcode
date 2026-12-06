import {
  DesktopQuickAskState,
  DesktopQuickAskThreadTarget,
  DesktopSnapShotShortcutAvailability,
  SnapShotKeyChord,
} from "@specweave-studio/contracts";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";

import * as ElectronWindow from "../../electron/ElectronWindow.ts";
import * as QuickEntry from "../../quickEntry/QuickEntryWindow.ts";
import * as IpcChannels from "../channels.ts";
import * as DesktopIpc from "../DesktopIpc.ts";

class QuickEntryIpcUnauthorizedSenderError extends Schema.TaggedError<QuickEntryIpcUnauthorizedSenderError>()(
  "QuickEntryIpcUnauthorizedSenderError",
  {},
) {
  override get message(): string {
    return "Quick ask request was rejected.";
  }
}

/** The pop-up's own calls: hiding, growing and handing over answer no other window. */
const ensureQuickEntrySender = Effect.fn("desktop.ipc.quickEntry.ensureSender")(function* (
  event: DesktopIpc.DesktopIpcInvokeEvent | undefined,
) {
  const quickEntry = yield* QuickEntry.QuickEntry;
  if (event === undefined || !(yield* quickEntry.isQuickEntrySender(event.sender.id))) {
    return yield* new QuickEntryIpcUnauthorizedSenderError();
  }
  return quickEntry;
});

/**
 * State, the shortcut check and "open now" answer the app's own windows and the pop-up.
 * An installed page or a viewer window has no business probing the system's shortcuts
 * or raising a window over other apps.
 */
const ensureAppSender = Effect.fn("desktop.ipc.quickEntry.ensureAppSender")(function* (
  event: DesktopIpc.DesktopIpcInvokeEvent | undefined,
) {
  const quickEntry = yield* QuickEntry.QuickEntry;
  if (event === undefined) return yield* new QuickEntryIpcUnauthorizedSenderError();
  const appWindows = yield* (yield* ElectronWindow.ElectronWindow).appWindows;
  const fromApp = appWindows.some(
    (window) => !window.isDestroyed() && window.webContents.id === event.sender.id,
  );
  if (!fromApp && !(yield* quickEntry.isQuickEntrySender(event.sender.id))) {
    return yield* new QuickEntryIpcUnauthorizedSenderError();
  }
  return quickEntry;
});

export const getQuickAskState = DesktopIpc.makeIpcMethod({
  channel: IpcChannels.GET_QUICK_ASK_STATE_CHANNEL,
  payload: Schema.Void,
  result: DesktopQuickAskState,
  handler: Effect.fn("desktop.ipc.quickEntry.state")(function* (_, event) {
    return yield* (yield* ensureAppSender(event)).state;
  }),
});

export const checkQuickAskShortcut = DesktopIpc.makeIpcMethod({
  channel: IpcChannels.CHECK_QUICK_ASK_SHORTCUT_CHANNEL,
  payload: SnapShotKeyChord,
  result: DesktopSnapShotShortcutAvailability,
  handler: Effect.fn("desktop.ipc.quickEntry.checkShortcut")(function* (shortcut, event) {
    return yield* (yield* ensureAppSender(event)).checkShortcut(shortcut);
  }),
});

export const showQuickAsk = DesktopIpc.makeIpcMethod({
  channel: IpcChannels.SHOW_QUICK_ASK_CHANNEL,
  payload: Schema.Void,
  result: Schema.Void,
  handler: Effect.fn("desktop.ipc.quickEntry.show")(function* (_, event) {
    yield* (yield* ensureAppSender(event)).show;
  }),
});

export const hideQuickAsk = DesktopIpc.makeIpcMethod({
  channel: IpcChannels.HIDE_QUICK_ASK_CHANNEL,
  payload: Schema.Void,
  result: Schema.Void,
  handler: Effect.fn("desktop.ipc.quickEntry.hide")(function* (_, event) {
    yield* (yield* ensureQuickEntrySender(event)).hide;
  }),
});

export const setQuickAskExpanded = DesktopIpc.makeIpcMethod({
  channel: IpcChannels.SET_QUICK_ASK_EXPANDED_CHANNEL,
  payload: Schema.Boolean,
  result: Schema.Void,
  handler: Effect.fn("desktop.ipc.quickEntry.setExpanded")(function* (expanded, event) {
    yield* (yield* ensureQuickEntrySender(event)).setExpanded(expanded);
  }),
});

export const setQuickAskHeld = DesktopIpc.makeIpcMethod({
  channel: IpcChannels.SET_QUICK_ASK_HELD_CHANNEL,
  payload: Schema.Boolean,
  result: Schema.Void,
  handler: Effect.fn("desktop.ipc.quickEntry.setHeld")(function* (held, event) {
    yield* (yield* ensureQuickEntrySender(event)).setHeld(held);
  }),
});

export const openQuickAskInApp = DesktopIpc.makeIpcMethod({
  channel: IpcChannels.OPEN_QUICK_ASK_IN_APP_CHANNEL,
  payload: DesktopQuickAskThreadTarget,
  result: Schema.Void,
  handler: Effect.fn("desktop.ipc.quickEntry.openInApp")(function* (target, event) {
    yield* (yield* ensureQuickEntrySender(event)).openInApp(target);
  }),
});
