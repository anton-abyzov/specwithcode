/**
 * While this device controls another machine (1519): the pointer, wheel and
 * keys over the picture go to that machine, batched a few dozen times a
 * second. Keys go only while the picture area has focus, so typing elsewhere
 * in the app stays here. Leaving the picture area, the window or the view lets
 * go of whatever is held.
 */
import type { ScreenShareInputEvent } from "@specweave-studio/contracts";
import { useEffect, useRef, type RefObject } from "react";

import {
  CONTROL_SEND_MS,
  ControlInput,
  EDGE_PUSH_MS,
  EDGE_PUSH_Y,
  isControlKey,
  KEEP_HELD_MS,
  pointerButton,
  pointerFraction,
} from "./screenControlInput.logic";
import { isMacPlatform } from "@specweave-studio/shared/keybindings";
import { randomUUID } from "../../lib/utils";

export function useScreenControlInput(input: {
  readonly token: string;
  readonly sendShortcuts: boolean;
  readonly onCapture: (state: "armed" | "disarmed" | "needsAccess") => void;
  readonly onToggleCapture: () => void;
  readonly enabled: boolean;
  readonly canvasRef: RefObject<HTMLCanvasElement | null>;
  /** The element that takes focus, and keys, while controlling. */
  readonly focusRef: RefObject<HTMLElement | null>;
  /** The display shown; input is for it only. */
  readonly displayId: string | null;
  /** The machine reads scroll phases, wheel steps and pinch (`gestures`). */
  readonly gestures?: boolean;
  /** The machine reads newer keys, repeats and Caps Lock (`keys2`). */
  readonly keys2?: boolean;
  /**
   * The machine reads `actions`, and with them a pointer pushed past the picture's bottom
   * (an auto-hidden Dock shows): the pointer below the picture, on this window, pushes.
   */
  readonly edge?: boolean;
  /** `pressedAt`: when the first key or button press in these events happened (`performance.now()`). */
  readonly send: (
    displayId: string,
    events: ReadonlyArray<ScreenShareInputEvent>,
    pressedAt?: number,
  ) => void;
  /** Whether keys go to the other machine now: the picture area has focus. */
  readonly onKeyboard?: (here: boolean) => void;
  /** 1519: a key was pressed for the other machine, now, before it waits to be sent. */
  readonly onKeyPress?: () => void;
  /** 1519: a key the other machine cannot take was pressed; it did nothing here either. */
  readonly onUnsentKey?: () => void;
}): void {
  const { enabled, canvasRef, focusRef, displayId } = input;
  const { token, sendShortcuts, onCapture } = input;
  const toggleRef = useRef(input.onToggleCapture);
  toggleRef.current = input.onToggleCapture;
  const gestures = input.gestures === true;
  const keys2 = input.keys2 === true;
  const edge = input.edge === true;
  const sendRef = useRef(input.send);
  sendRef.current = input.send;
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
    const pending = new ControlInput({ keys2, capsEachEdge: isMacPlatform(navigator.platform) });
    let sentAt = performance.now();
    const flush = () => {
      const now = performance.now();
      pending.tick(now);
      // Each record goes with the time of its first press, so input to picture counts the wait.
      for (let record = pending.takeRecord(); record.events.length > 0;) {
        sendRef.current(displayId, record.events, record.pressedAt);
        sentAt = now;
        record = pending.takeRecord();
      }
      // Something held with nothing else to send: an empty record keeps the machine holding it.
      // Only this side can tell a hold (key repeat off, a long drag) from a missed key-up, and it
      // lets go of what the browser says is up, on blur, on a hidden page and on capture loss.
      if (pending.held && now - sentAt >= KEEP_HELD_MS) {
        sendRef.current(displayId, []);
        sentAt = now;
      }
    };
    const timer = setInterval(flush, CONTROL_SEND_MS);
    const at = (event: { clientX: number; clientY: number }) =>
      pointerFraction(event.clientX, event.clientY, canvas.getBoundingClientRect());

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
    const onPointerMove = (event: PointerEvent) => {
      reconcile(event);
      const place = at(event);
      if (place !== null) pending.push({ t: "move", ...place });
    };
    // Leaving the picture through an edge puts the machine's pointer on that edge.
    const onPointerLeave = (event: PointerEvent) => {
      const place = at(event);
      if (place !== null) pending.push({ t: "move", ...place });
    };
    // Below the picture, anywhere on this window: a push past the bottom, a few times a second.
    let pushedAt = 0;
    const onWindowMove = (event: PointerEvent) => {
      if (!edge || event.target === canvas || pending.buttonsHeld) return;
      const rect = canvas.getBoundingClientRect();
      if (event.clientY <= rect.bottom || event.clientX < rect.left || event.clientX > rect.right)
        return;
      const now = performance.now();
      if (now - pushedAt < EDGE_PUSH_MS) return;
      pushedAt = now;
      const place = at(event);
      if (place !== null) pending.push({ t: "move", x: place.x, y: EDGE_PUSH_Y });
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
    };
    const onPointerUp = (event: PointerEvent) => {
      const button = pointerButton(event.button);
      reconcile(event, button ?? undefined);
      const place = at(event);
      if (button === null || place === null) return;
      pending.push({ t: "button", button, down: false, ...place });
    };
    // The picture lost the pointer: its mouse-up may come where this page never hears it, so the
    // buttons go up now rather than being kept held there.
    const onLostCapture = () => pending.releaseButtons();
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
      if (!sendShortcuts || !bridge?.captureKeys || !pictureFocused() || focus) return;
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
        if (!isControlKey(message.code, keys2)) {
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
          pending.setCaptured(armed);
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
        if (down && !event.repeat) toggleRef.current();
        return;
      }
      if (!isControlKey(event.code, keys2)) {
        // A key the machine cannot take does not act on this window either (a context menu
        // key, a media key): the person hears once that it was not sent.
        event.preventDefault();
        event.stopPropagation();
        if (down && !event.repeat) unsentRef.current?.();
        reconcile(event);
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
    };
    const onKeyDown = key(true);
    const onKeyUp = key(false);
    const letGo = () => {
      pending.releaseAll();
      flush();
    };
    const onAreaFocus = () => {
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
    window.addEventListener("pointermove", onWindowMove);
    canvas.addEventListener("pointerdown", onPointerDown);
    canvas.addEventListener("pointerup", onPointerUp);
    canvas.addEventListener("pointercancel", letGo);
    canvas.addEventListener("lostpointercapture", onLostCapture);
    canvas.addEventListener("wheel", onWheel, { passive: false });
    canvas.addEventListener("contextmenu", onContextMenu);
    area.addEventListener("keydown", onKeyDown);
    area.addEventListener("keyup", onKeyUp);
    area.addEventListener("focus", onAreaFocus);
    area.addEventListener("blur", onAreaBlur);
    window.addEventListener("blur", onAreaBlur);
    const windowFocused = () => {
      if (pictureFocused()) onAreaFocus();
    };
    window.addEventListener("focus", windowFocused);
    document.addEventListener("visibilitychange", onVisibility);
    area.focus({ preventScroll: true });
    // Already focused (a new display, the same area): no focus event comes, so say it here.
    keyboardRef.current?.(document.activeElement === area);
    startCapture();
    return () => {
      canvas.removeEventListener("pointermove", onPointerMove);
      canvas.removeEventListener("pointerleave", onPointerLeave);
      window.removeEventListener("pointermove", onWindowMove);
      canvas.removeEventListener("pointerdown", onPointerDown);
      canvas.removeEventListener("pointerup", onPointerUp);
      canvas.removeEventListener("pointercancel", letGo);
      canvas.removeEventListener("lostpointercapture", onLostCapture);
      canvas.removeEventListener("wheel", onWheel);
      canvas.removeEventListener("contextmenu", onContextMenu);
      area.removeEventListener("keydown", onKeyDown);
      area.removeEventListener("keyup", onKeyUp);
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
    canvasRef,
    focusRef,
    displayId,
    gestures,
    keys2,
    edge,
    token,
    sendShortcuts,
    onCapture,
  ]);
}
