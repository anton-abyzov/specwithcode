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
  holdsPress,
  isControlKey,
  pointerButton,
  pointerFraction,
} from "./screenControlInput.logic";

export function useScreenControlInput(input: {
  readonly enabled: boolean;
  readonly canvasRef: RefObject<HTMLCanvasElement | null>;
  /** The element that takes focus, and keys, while controlling. */
  readonly focusRef: RefObject<HTMLElement | null>;
  /** The display shown; input is for it only. */
  readonly displayId: string | null;
  /** The machine reads scroll phases, wheel steps and pinch (`gestures`). */
  readonly gestures?: boolean;
  /** `pressedAt`: when the first key or button press in these events happened (`performance.now()`). */
  readonly send: (
    displayId: string,
    events: ReadonlyArray<ScreenShareInputEvent>,
    pressedAt?: number,
  ) => void;
  /** Whether keys go to the other machine now: the picture area has focus. */
  readonly onKeyboard?: (here: boolean) => void;
}): void {
  const { enabled, canvasRef, focusRef, displayId } = input;
  const gestures = input.gestures === true;
  const sendRef = useRef(input.send);
  sendRef.current = input.send;
  const keyboardRef = useRef(input.onKeyboard);
  keyboardRef.current = input.onKeyboard;

  useEffect(() => {
    const canvas = canvasRef.current;
    const area = focusRef.current;
    if (!enabled || canvas === null || area === null || displayId === null) return;
    const pending = new ControlInput();
    // When the first press waiting to be sent happened, so input to picture counts the wait.
    let pressedAt: number | undefined;
    const pressed = () => {
      pressedAt ??= performance.now();
    };
    const flush = () => {
      pending.tick(performance.now());
      for (let events = pending.take(); events.length > 0; events = pending.take()) {
        // A flush can make several records: the press time goes with the first one holding a press.
        const press = holdsPress(events);
        sendRef.current(displayId, events, press ? pressedAt : undefined);
        if (press) pressedAt = undefined;
      }
    };
    const timer = setInterval(flush, CONTROL_SEND_MS);
    const at = (event: { clientX: number; clientY: number }) =>
      pointerFraction(event.clientX, event.clientY, canvas.getBoundingClientRect());

    const onPointerMove = (event: PointerEvent) => {
      const place = at(event);
      if (place !== null) pending.push({ t: "move", ...place });
    };
    const onPointerDown = (event: PointerEvent) => {
      const button = pointerButton(event.button);
      const place = at(event);
      if (button === null || place === null) return;
      event.preventDefault();
      area.focus({ preventScroll: true });
      canvas.setPointerCapture(event.pointerId);
      pressed();
      pending.push({ t: "button", button, down: true, ...place });
    };
    const onPointerUp = (event: PointerEvent) => {
      const button = pointerButton(event.button);
      const place = at(event);
      if (button === null || place === null) return;
      pending.push({ t: "button", button, down: false, ...place });
    };
    const onWheel = (event: WheelEvent) => {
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
    const key = (down: boolean) => (event: KeyboardEvent) => {
      // Control+Option+Escape stays here: it gives the keyboard back to this window.
      if (event.code === "Escape" && event.ctrlKey && event.altKey) {
        event.preventDefault();
        event.stopPropagation();
        if (down) area.blur();
        return;
      }
      if (!isControlKey(event.code)) return;
      // The key is the other machine's now, not this window's shortcut.
      event.preventDefault();
      event.stopPropagation();
      if (down) pressed();
      pending.push({ t: "key", code: event.code, down });
    };
    const onKeyDown = key(true);
    const onKeyUp = key(false);
    const letGo = () => {
      pending.releaseAll();
      flush();
    };
    const onAreaFocus = () => keyboardRef.current?.(true);
    const onAreaBlur = () => {
      letGo();
      keyboardRef.current?.(false);
    };
    const onVisibility = () => {
      if (document.hidden) letGo();
    };

    canvas.addEventListener("pointermove", onPointerMove);
    canvas.addEventListener("pointerdown", onPointerDown);
    canvas.addEventListener("pointerup", onPointerUp);
    canvas.addEventListener("pointercancel", letGo);
    canvas.addEventListener("wheel", onWheel, { passive: false });
    canvas.addEventListener("contextmenu", onContextMenu);
    area.addEventListener("keydown", onKeyDown);
    area.addEventListener("keyup", onKeyUp);
    area.addEventListener("focus", onAreaFocus);
    area.addEventListener("blur", onAreaBlur);
    window.addEventListener("blur", letGo);
    document.addEventListener("visibilitychange", onVisibility);
    area.focus({ preventScroll: true });
    // Already focused (a new display, the same area): no focus event comes, so say it here.
    keyboardRef.current?.(document.activeElement === area);
    return () => {
      canvas.removeEventListener("pointermove", onPointerMove);
      canvas.removeEventListener("pointerdown", onPointerDown);
      canvas.removeEventListener("pointerup", onPointerUp);
      canvas.removeEventListener("pointercancel", letGo);
      canvas.removeEventListener("wheel", onWheel);
      canvas.removeEventListener("contextmenu", onContextMenu);
      area.removeEventListener("keydown", onKeyDown);
      area.removeEventListener("keyup", onKeyUp);
      area.removeEventListener("focus", onAreaFocus);
      area.removeEventListener("blur", onAreaBlur);
      window.removeEventListener("blur", letGo);
      document.removeEventListener("visibilitychange", onVisibility);
      letGo();
      clearInterval(timer);
      keyboardRef.current?.(false);
    };
  }, [enabled, canvasRef, focusRef, displayId, gestures]);
}
