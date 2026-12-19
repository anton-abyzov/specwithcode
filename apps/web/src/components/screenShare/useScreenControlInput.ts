/**
 * While this device controls another machine (1519): the pointer, wheel and
 * keys over the picture go to that machine. Pointer and wheel input is batched
 * a few dozen times a second; a key or a button goes at once, after the moves
 * queued before it. Keys go only while the picture area has focus, so typing
 * elsewhere in the app stays here. Leaving the picture area, the window or the
 * view lets go of whatever is held.
 *
 * The picture area is not editable, so this Mac's own input method never
 * composes there: the physical key goes, and the controlled Mac's input method
 * makes the characters.
 */
import type { ScreenShareInputEvent } from "@specweave-studio/contracts";
import { useEffect, useRef, type RefObject } from "react";

import {
  characterOf,
  CONTROL_SEND_MS,
  ControlInput,
  ControlSendPacer,
  drainControlInput,
  EDGE_PUSH_Y,
  isControlKey,
  KEEP_HELD_MS,
  pictureRect,
  pointerButton,
  pointerFraction,
} from "./screenControlInput.logic";
import { isMacPlatform } from "@specweave-studio/shared/keybindings";
import { randomUUID } from "../../lib/utils";

/** Events that compose or insert text: none of them act while the picture area holds the keys. */
const TEXT_EVENTS = [
  "keypress",
  "beforeinput",
  "input",
  "compositionstart",
  "compositionupdate",
  "compositionend",
] as const;

export function useScreenControlInput(input: {
  readonly token: string;
  readonly sendShortcuts: boolean;
  readonly onCapture: (state: "armed" | "disarmed" | "needsAccess") => void;
  readonly onToggleCapture: () => void;
  readonly enabled: boolean;
  /** With a local form, only an explicit click or focus puts keys on the remote screen. */
  readonly autoFocus?: boolean;
  readonly canvasRef: RefObject<HTMLCanvasElement | null>;
  /** The element that takes focus, and keys, while controlling. */
  readonly focusRef: RefObject<HTMLElement | null>;
  /** The display shown; input is for it only. */
  readonly displayId: string | null;
  /** The machine reads scroll phases, wheel steps and pinch (`gestures`). */
  readonly gestures?: boolean;
  /** The machine reads newer keys, repeats and Caps Lock (`keys2`). */
  readonly keys2?: boolean;
  /** The machine reads `keepPressed` on a Command key-up (`held_keys`). */
  readonly heldKeys?: boolean;
  /** The machine reads Fn (`fn`). */
  readonly fn?: boolean;
  /** Desktop control with `actions`: hovering at the picture's bottom can reveal the Dock. */
  readonly edge?: boolean;
  /**
   * 1519 `text`: type as characters. A key that types a character on this device's layout, with
   * no Command or Control held, goes as that text; shortcuts and keys that type no character go
   * as keys. Only for a machine that announced `text`.
   */
  readonly characters?: boolean;
  /** `pressedAt`: when the first key or button press in these events happened (`performance.now()`). */
  readonly send: (
    displayId: string,
    events: ReadonlyArray<ScreenShareInputEvent>,
    pressedAt?: number,
  ) => void;
  /** An earlier record has not gone yet: what is queued here waits, in order, for the next tick. */
  readonly busy?: () => boolean;
  /** Whether keys go to the other machine now: the picture area has focus. */
  readonly onKeyboard?: (here: boolean) => void;
  /** 1519: a key was pressed for the other machine, now, before it waits to be sent. */
  readonly onKeyPress?: () => void;
  /** 1519: a key the other machine cannot take was pressed; it did nothing here either. */
  readonly onUnsentKey?: () => void;
}): void {
  const { enabled, canvasRef, focusRef, displayId } = input;
  const { token, sendShortcuts, onCapture } = input;
  const autoFocus = input.autoFocus !== false;
  const toggleRef = useRef(input.onToggleCapture);
  toggleRef.current = input.onToggleCapture;
  const gestures = input.gestures === true;
  const keys2 = input.keys2 === true;
  const heldKeys = input.heldKeys === true;
  const fn = input.fn === true;
  const edge = input.edge === true;
  const characters = input.characters === true;
  const sendRef = useRef(input.send);
  sendRef.current = input.send;
  const busyRef = useRef(input.busy);
  busyRef.current = input.busy;
  const keyboardRef = useRef(input.onKeyboard);
  keyboardRef.current = input.onKeyboard;
  const keyPressRef = useRef(input.onKeyPress);
  keyPressRef.current = input.onKeyPress;
  const unsentRef = useRef(input.onUnsentKey);
  unsentRef.current = input.onUnsentKey;

  useEffect(() => {
    const canvas = canvasRef.current;
    const area = focusRef.current;
    if (!enabled || canvas === null || area === null || displayId === null) return;
    const pending = new ControlInput({
      keys2,
      heldKeys,
      fn,
      capsEachEdge: isMacPlatform(navigator.platform),
    });
    const pacer = new ControlSendPacer();
    let sentAt = performance.now();
    // `force`: control ends or the view goes away, so what is queued goes past the pacer.
    const flush = (force = false) => {
      const now = performance.now();
      pending.tick(now);
      const busy = busyRef.current?.() === true;
      // Each record goes with the time of its first press, so input to picture counts the wait.
      for (const record of drainControlInput(pending, pacer, now, force, busy)) {
        sendRef.current(displayId, record.events, record.pressedAt);
        sentAt = now;
      }
      // Something held with nothing else to send: an empty record keeps the machine holding it.
      // Only this side can tell a hold (key repeat off, a long drag) from a missed key-up, and it
      // lets go of what the browser says is up, on blur, on a hidden page and on capture loss.
      if (
        pending.held &&
        !pending.pending &&
        !busy &&
        now - sentAt >= KEEP_HELD_MS &&
        (force || pacer.take(now))
      ) {
        sendRef.current(displayId, []);
        sentAt = now;
      }
    };
    // A key or button goes now, not at the next tick: the moves queued before it go first, in
    // the same record. Past the pacer's limit it waits for the next tick, still in order.
    const sendNow = () => {
      if (pending.urgent) flush();
    };
    const timer = setInterval(flush, CONTROL_SEND_MS);
    const picture = () => pictureRect(canvas.getBoundingClientRect(), canvas.width, canvas.height);
    const at = (event: { clientX: number; clientY: number }) =>
      pointerFraction(event.clientX, event.clientY, picture());

    // A modifier or button the browser says is up is let go there too: its release was lost.
    // Runs before the event's own input is queued; `except` is that event's own key or button.
    const reconcile = (event: MouseEvent | KeyboardEvent, except?: string) =>
      pending.reconcile(
        {
          shiftKey: event.shiftKey,
          ctrlKey: event.ctrlKey,
          altKey: event.altKey,
          metaKey: event.metaKey,
          ...("buttons" in event ? { buttons: event.buttons } : {}),
        },
        except,
      );
    // In "View in this window" a fast exit can land on the dialog's border or its
    // sibling backdrop in the same tick. Accept only this viewer's own empty margins.
    const dialog = area.closest("[data-screen-viewer-overlay]");
    const marginRoot = dialog?.parentElement ?? area;
    const backdrop = dialog?.parentElement?.querySelector(":scope > .viewer-overlay-backdrop");
    const isMargin = (target: EventTarget | null) =>
      target === area || (target !== null && (target === dialog || target === backdrop));

    // A full-height viewer has no row below the frame. Include the last CSS pixel and
    // allow for subpixel layout. Mark each edge move before coalescing so a later sample
    // in the same tick keeps both its current x and the push.
    const move = (event: PointerEvent, source: "picture" | "leave" | "margin") => {
      const rect = picture();
      const place = pointerFraction(event.clientX, event.clientY, rect);
      if (place === null) return;
      const push =
        edge &&
        (source !== "leave" || event.relatedTarget === null || isMargin(event.relatedTarget)) &&
        event.pointerType === "mouse" &&
        event.buttons === 0 &&
        !pending.buttonsHeld &&
        event.clientX >= rect.left &&
        event.clientX < rect.left + rect.width &&
        event.clientY >= rect.top + rect.height - 2;
      // y > 1 is a command even for a plain pointerleave or captured drag.
      if (push || source !== "margin")
        pending.push({ t: "move", x: place.x, y: push ? EDGE_PUSH_Y : Math.min(1, place.y) });
    };
    const onPointerMove = (event: PointerEvent) => {
      reconcile(event);
      move(event, "picture");
      // A modifier or button found up goes now; a plain move waits for the tick.
      sendNow();
    };
    const onPointerLeave = (event: PointerEvent) => {
      move(event, "leave");
    };
    const onMarginMove = (event: PointerEvent) => {
      if (isMargin(event.target)) move(event, "margin");
    };
    const onPointerDown = (event: PointerEvent) => {
      const button = pointerButton(event.button);
      reconcile(event, button ?? undefined);
      const place = at(event);
      if (button === null || place === null) return;
      event.preventDefault();
      area.focus({ preventScroll: true });
      canvas.setPointerCapture(event.pointerId);
      pending.push({ t: "button", button, down: true, ...place }, performance.now());
      sendNow();
    };
    const onPointerUp = (event: PointerEvent) => {
      const button = pointerButton(event.button);
      reconcile(event, button ?? undefined);
      const place = at(event);
      if (button === null || place === null) return;
      pending.push({ t: "button", button, down: false, ...place });
      sendNow();
    };
    // The picture lost the pointer: its mouse-up may come where this page never hears it, so the
    // buttons go up now rather than being kept held there.
    const onLostCapture = () => {
      pending.releaseButtons();
      sendNow();
    };
    const onWheel = (event: WheelEvent) => {
      reconcile(event);
      const place = at(event);
      if (place === null) return;
      event.preventDefault();
      // Chromium's older fields tell a trackpad from a notched wheel.
      const legacy = event as WheelEvent & { wheelDeltaX?: number; wheelDeltaY?: number };
      pending.wheel(
        {
          deltaX: event.deltaX,
          deltaY: event.deltaY,
          deltaMode: event.deltaMode,
          wheelDeltaX: legacy.wheelDeltaX,
          wheelDeltaY: legacy.wheelDeltaY,
          ctrlKey: event.ctrlKey,
        },
        place,
        performance.now(),
        gestures,
      );
    };
    const onContextMenu = (event: Event) => event.preventDefault();
    let armed = false;
    let focus: string | null = null;
    // A helper that went away on its own is started again after this, while the picture has focus.
    let retryAt = Number.POSITIVE_INFINITY;
    const bridge = window.desktopBridge?.screenShare;
    const pictureFocused = () =>
      document.activeElement === area && document.hasFocus() && !document.hidden;
    const pulse = () => {
      if (focus === null && Date.now() >= retryAt) {
        retryAt = Number.POSITIVE_INFINITY;
        startCapture();
        return;
      }
      if (focus && pictureFocused())
        void bridge
          ?.captureKeys?.({ token, focus, on: true, heartbeat: Date.now() })
          .catch(() => {});
    };
    const startCapture = () => {
      // 1519: keys typed as characters need this device's layout, which only the picture's own
      // key events carry; the capture tap sends physical keys, so it stays off in that mode.
      if (!sendShortcuts || characters || !bridge?.captureKeys || !pictureFocused() || focus)
        return;
      focus = randomUUID();
      pulse();
    };
    const stopCapture = () => {
      if (focus)
        void bridge
          ?.captureKeys?.({ token, focus, on: false, heartbeat: Date.now() })
          .catch(() => {});
      focus = null;
      retryAt = Number.POSITIVE_INFINITY;
      const wasArmed = armed;
      armed = false;
      pending.setCaptured(false);
      if (wasArmed) onCapture("disarmed");
    };
    const unsubscribe = bridge?.onCaptureKey?.((origin, message) => {
      if (origin !== focus || !pictureFocused()) return;
      if (message.t === "key") {
        if (!armed) return;
        if (!isControlKey(message.code, keys2, fn)) {
          unsentRef.current?.();
          return;
        }
        if (message.down) keyPressRef.current?.();
        pending.key(message, performance.now());
      } else if (message.t === "escape") area.blur();
      else if (message.t === "toggle") toggleRef.current();
      else {
        // A tap reset lets go here (keys may have gone up unseen); the tap then sends the
        // modifiers still down again.
        letGo();
        if (message.t !== "reset") {
          armed = message.t === "armed";
          pending.setCaptured(armed, message.t === "armed" && message.sampling === true);
          onCapture(message.t);
          // The helper went away on its own (a stall, the lease, secure input here): a fresh
          // one starts after 2 seconds while the picture still has focus.
          if (message.t === "disarmed") {
            focus = null;
            retryAt = Date.now() + 2_000;
          }
        }
      }
    });
    const heartbeat = setInterval(pulse, 250);
    const key = (down: boolean) => (event: KeyboardEvent) => {
      if (event.target !== area || document.activeElement !== area) return;
      // Control+Option+Escape stays here: it gives the keyboard back to this window.
      if (event.code === "Escape" && event.ctrlKey && event.altKey) {
        event.preventDefault();
        event.stopPropagation();
        if (down) area.blur();
        return;
      }
      if (armed) {
        event.preventDefault();
        event.stopPropagation();
        return;
      }
      if (bridge?.captureKeys && event.code === "KeyK" && event.ctrlKey && event.altKey) {
        event.preventDefault();
        event.stopPropagation();
        // As characters the capture is off and its switch disabled: the chord changes nothing,
        // so a later switch back to keys finds the setting the person left.
        if (down && !event.repeat && !characters) toggleRef.current();
        return;
      }
      // What the browser says is held now comes first: an Option let go while this window did
      // not hear it ends an Option+Tab chord here and there before the key is looked at, so the
      // chord's Command does not make a plain key a shortcut.
      if (characters && down) reconcile(event, event.code);
      // A Command held on the machine (an Option+Tab chord holds one there) makes this key a
      // shortcut there: it goes as a key, as Command+key does here.
      const command = event.metaKey || pending.commandThere;
      if (characters && down) {
        // A dead key here starts this layout's accent: it goes nowhere, and the next key brings
        // the accented letter, if the browser composed one.
        if (event.key === "Dead" && !command && !event.ctrlKey) {
          event.preventDefault();
          event.stopPropagation();
          return;
        }
        const character = characterOf({
          key: event.key,
          metaKey: command,
          ctrlKey: event.ctrlKey,
          isComposing: event.isComposing,
        });
        if (character !== null) {
          // The character goes as text; nothing is held for it, so its key-up is not sent.
          event.preventDefault();
          event.stopPropagation();
          keyPressRef.current?.();
          reconcile(event);
          pending.text(character, performance.now());
          sendNow();
          return;
        }
      }
      if (!isControlKey(event.code, keys2, fn)) {
        // A key the machine cannot take does not act on this window either (a context menu
        // key, a media key): the person hears once that it was not sent.
        event.preventDefault();
        event.stopPropagation();
        if (down && !event.repeat) unsentRef.current?.();
        reconcile(event);
        sendNow();
        return;
      }
      // The key is the other machine's now, not this window's shortcut.
      event.preventDefault();
      event.stopPropagation();
      if (down) keyPressRef.current?.();
      reconcile(event, event.code);
      pending.key(
        {
          code: event.code,
          down,
          repeat: event.repeat,
          caps: event.getModifierState("CapsLock"),
        },
        performance.now(),
      );
      sendNow();
    };
    const onKeyDown = key(true);
    const onKeyUp = key(false);
    const letGo = () => {
      pending.releaseAll();
      flush(true);
    };
    // Nothing that composes or inserts text gets past the picture area: it is not editable, so
    // this Mac's input method has nothing to compose into, and what still comes stops here.
    const swallowText = (event: Event) => {
      if (event.target !== area) return;
      if (event.cancelable) event.preventDefault();
      event.stopPropagation();
    };
    // A text field this page focused before keeps the page's selection after focus moves here,
    // and an input method that composes against the selection would write into it: the
    // selection goes, so nothing on this page is a place to compose into.
    const dropSelection = () => {
      if (document.activeElement === area) document.getSelection()?.removeAllRanges();
    };
    const onAreaFocus = () => {
      dropSelection();
      keyboardRef.current?.(true);
      startCapture();
    };
    const onAreaBlur = () => {
      stopCapture();
      letGo();
      keyboardRef.current?.(false);
    };
    const onVisibility = () => {
      if (document.hidden) onAreaBlur();
    };

    canvas.addEventListener("pointermove", onPointerMove);
    canvas.addEventListener("pointerleave", onPointerLeave);
    marginRoot.addEventListener("pointermove", onMarginMove);
    canvas.addEventListener("pointerdown", onPointerDown);
    canvas.addEventListener("pointerup", onPointerUp);
    canvas.addEventListener("pointercancel", letGo);
    canvas.addEventListener("lostpointercapture", onLostCapture);
    canvas.addEventListener("wheel", onWheel, { passive: false });
    canvas.addEventListener("contextmenu", onContextMenu);
    area.addEventListener("keydown", onKeyDown);
    area.addEventListener("keyup", onKeyUp);
    for (const type of TEXT_EVENTS) area.addEventListener(type, swallowText);
    area.addEventListener("focus", onAreaFocus);
    area.addEventListener("blur", onAreaBlur);
    window.addEventListener("blur", onAreaBlur);
    const windowFocused = () => {
      if (pictureFocused()) onAreaFocus();
    };
    window.addEventListener("focus", windowFocused);
    document.addEventListener("visibilitychange", onVisibility);
    if (autoFocus) area.focus({ preventScroll: true });
    dropSelection();
    // Already focused (a new display, the same area): no focus event comes, so say it here.
    keyboardRef.current?.(document.activeElement === area);
    startCapture();
    return () => {
      canvas.removeEventListener("pointermove", onPointerMove);
      canvas.removeEventListener("pointerleave", onPointerLeave);
      marginRoot.removeEventListener("pointermove", onMarginMove);
      canvas.removeEventListener("pointerdown", onPointerDown);
      canvas.removeEventListener("pointerup", onPointerUp);
      canvas.removeEventListener("pointercancel", letGo);
      canvas.removeEventListener("lostpointercapture", onLostCapture);
      canvas.removeEventListener("wheel", onWheel);
      canvas.removeEventListener("contextmenu", onContextMenu);
      area.removeEventListener("keydown", onKeyDown);
      area.removeEventListener("keyup", onKeyUp);
      for (const type of TEXT_EVENTS) area.removeEventListener(type, swallowText);
      area.removeEventListener("focus", onAreaFocus);
      area.removeEventListener("blur", onAreaBlur);
      window.removeEventListener("blur", onAreaBlur);
      window.removeEventListener("focus", windowFocused);
      stopCapture();
      unsubscribe?.();
      clearInterval(heartbeat);
      document.removeEventListener("visibilitychange", onVisibility);
      letGo();
      clearInterval(timer);
      keyboardRef.current?.(false);
    };
  }, [
    enabled,
    autoFocus,
    canvasRef,
    focusRef,
    displayId,
    gestures,
    keys2,
    heldKeys,
    fn,
    edge,
    characters,
    token,
    sendShortcuts,
    onCapture,
  ]);
}
