// @vitest-environment jsdom
import {
  SCREEN_SHARE_RECORD as records,
  SCREEN_SHARE_UNLOCK_EVERY_MS,
  encodeScreenShareFrame,
  type ScreenShareInputEvent,
  type ScreenShareSessionState,
} from "@specweave-studio/contracts";
import { act, createElement, createRef } from "react";
import { createRoot } from "react-dom/client";
import { describe, expect, it, vi } from "vite-plus/test";
import { ScreenViewerView } from "./ScreenViewer";
import {
  initialScreenViewer,
  reduceScreenViewer as step,
  screenViewerCanAct,
  screenViewerCanRequestControl,
  screenViewerTextReady,
  type ScreenViewerEvent,
  type ScreenViewerModel,
} from "./screenViewer.logic";
import {
  screenViewerLockHint,
  screenViewerLockWords,
  screenViewerOffersLeaveUnlocked,
  screenViewerRelockWords,
} from "./screenViewerLock.logic";

const now = 1_000_000;
const viewport = { width: 800, height: 600, picture: "auto" } as const;
const features = ["viewport", "control", "actions", "text", "lock_screen"];
const plain = ["viewport", "control"];
const live = {
  phase: "live",
  displays: [{ id: "one", label: "Display", primary: true }],
  displayId: "one",
  features,
  endsAt: now + 60_000,
} as const;
const lock = (picture: boolean, state = "locked") => ({
  ...live,
  lockScreen: { picture, state },
});
const record = (type: number, payload: unknown): ScreenViewerEvent => ({
  t: "record",
  type,
  data: new TextEncoder().encode(JSON.stringify(payload)),
  now,
});
const state = (value: ScreenShareSessionState) => record(records.state, value);
const frame = (seq: number): ScreenViewerEvent => ({
  t: "record",
  type: records.frame,
  now,
  data: encodeScreenShareFrame(
    { seq, displayId: "one", width: 800, height: 600 },
    new Uint8Array([1]),
  ),
});
const unlock = { t: "submit_unlock", now } as const;
const key = { t: "key", code: "KeyA", down: true } as const;
const click = { t: "button", button: "left", x: 0.4, y: 0.6, down: true } as const;
const input = (...events: ScreenShareInputEvent[]) =>
  ({
    t: "input",
    displayId: "one",
    events,
    n: 123,
  }) as const;
function start(installed = true, offered = features) {
  const trusted = step(initialScreenViewer(now, installed), {
    t: "handshake",
    code: "012345",
    machineKey: "test-key",
    pinned: true,
  }).model;
  const sized = step(trusted, { t: "viewport", viewport }).model;
  return step(sized, state({ ...live, features: offered }));
}
function control(model: ScreenViewerModel) {
  const requested = step(model, { t: "request_control" }).model;
  return step(requested, record(records.control, { mode: "controlling", text: true })).model;
}

describe("lock-screen negotiation and input", () => {
  it("requires both an earlier opt-in and the current feature, and retries on the first placard", () => {
    const optIn = { t: "send", type: records.viewport, body: { ...viewport, lockScreen: true } };
    const regular = { t: "send", type: records.viewport, body: viewport };
    const browser = start(false);
    expect(browser.effects).toContainEqual(regular);
    expect(step(browser.model, state(lock(true))).model.phase).toMatchObject({
      locked: true,
      lockScreen: null,
    });
    const old = start(true, plain);
    expect(old.effects).toContainEqual(regular);
    const promoted = step(old.model, state(lock(true)));
    expect(promoted.model.phase).toMatchObject({ locked: true, lockScreen: null });
    expect(promoted.effects).toContainEqual(optIn);
    const first = start();
    expect(first.effects).toContainEqual(optIn);
    expect(step(first.model, state(live)).effects).toEqual([]);
    const placard = step(first.model, state({ phase: "locked" }));
    expect(placard.effects).toContainEqual(optIn);
    expect(step(placard.model, state({ phase: "locked" })).effects).not.toContainEqual(optIn);
    const active = step(placard.model, state(lock(false))).model;
    expect(screenViewerCanRequestControl(active)).toBe(true);
    expect(step(active, unlock).effects).toEqual([]);
    const lost = step(control(active), state({ ...lock(true), features: plain })).model;
    expect(lost.phase).toMatchObject({ locked: true, lockScreen: null });
    expect(lost.lockOptIn).toBe(false);
    expect(step(lost, unlock).effects).toEqual([]);
    expect(step(lost, input(key)).effects).toEqual([]);
  });

  it("clears each old picture and allows clicks only after the lock frame", () => {
    const desktop = step(control(start().model), frame(1)).model;
    expect(desktop.hasPicture).toBe(true);
    const first = step(desktop, state(lock(true)));
    expect(first.effects).toContainEqual({ t: "clear_picture" });
    expect(first.model.hasPicture).toBe(false);
    expect(step(first.model, input(click)).effects).toEqual([]);
    const visible = step(first.model, frame(2));
    expect(visible.effects.map((effect) => effect.t)).toEqual(["draw", "send"]);
    const stopped = step(visible.model, { t: "stop_control" });
    expect(stopped.effects).toContainEqual({ t: "clear_picture" });
    expect(stopped.model.hasPicture).toBe(false);
    const blocked = step(
      visible.model,
      state({ ...lock(true), features: ["viewport", "lock_screen"] }),
    );
    expect(blocked.model.hasPicture).toBe(false);
    expect(step(blocked.model, unlock).effects).toEqual([]);
    expect(step(stopped.model, frame(3)).effects.map((effect) => effect.t)).toEqual(["send"]);
    expect(step(visible.model, input(click)).effects).toEqual([
      { t: "send", type: records.input, body: { displayId: "one", events: [click] } },
    ]);
    const gone = step(visible.model, state(lock(false)));
    expect(gone.effects).toContainEqual({ t: "clear_picture" });
    expect(step(gone.model, frame(3)).effects).toEqual([
      { t: "send", type: records.frameReceived, body: { seq: 3 } },
    ]);
    expect(step(gone.model, input(click, key)).effects).toEqual([
      { t: "send", type: records.input, body: { displayId: "one", events: [key] } },
    ]);
    expect(step(visible.model, state(live)).model.hasPicture).toBe(false);
  });

  it("disables apps, Actions and numbered Type text but preserves ordinary layout characters", () => {
    const locked = control(step(start().model, state(lock(false, "future"))).model);
    expect(locked.phase).toMatchObject({ lockScreen: { state: "locked" } });
    expect(locked.actions).toBeUndefined();
    expect(screenViewerCanAct(locked)).toBe(false);
    expect(screenViewerTextReady(locked)).toBe(false);
    expect(step(locked, { t: "action", action: { name: "apps" } }).effects).toEqual([]);
    const typed = input({ t: "text", text: "é" });
    expect(step(locked, { ...typed, typing: { run: 1, seq: 1 } }).effects).toEqual([]);
    expect(step(locked, typed).effects).toEqual([
      { t: "send", type: records.input, body: { displayId: "one", events: typed.events } },
    ]);
  });

  it("blocks further presses during authentication and pauses, with releases still allowed", () => {
    const locked = control(step(start().model, state(lock(false))).model);
    const sent = step(locked, unlock);
    expect(sent.effects).toEqual([{ t: "send_unlock" }]);
    const release = { ...key, down: false };
    const paused = step(
      locked,
      state({
        ...live,
        lockScreen: { state: "paused", picture: false, pausedUntil: now + 90_000 },
      }),
    ).model;
    expect(screenViewerLockWords(paused, now)?.time).toBe("2 min");
    for (const model of [
      sent.model,
      paused,
      step(locked, state(lock(false, "unlocking"))).model,
      step(locked, record(records.control, { mode: "controlling", blocked: "locked" })).model,
    ]) {
      expect(step(model, input(key, click)).effects).toEqual([]);
      expect(step(model, input(release)).effects).toEqual([
        { t: "send", type: records.input, body: { displayId: "one", events: [release] } },
      ]);
      expect(step(model, unlock).effects).toEqual([]);
    }
    const failed = step(sent.model, state(lock(false, "still_locked"))).model;
    expect(
      step(failed, { ...unlock, now: now + SCREEN_SHARE_UNLOCK_EVERY_MS - 1 }).effects,
    ).toEqual([]);
    expect(step(failed, { ...unlock, now: now + SCREEN_SHARE_UNLOCK_EVERY_MS }).effects).toEqual([
      { t: "send_unlock" },
    ]);
  });

  it("retains progress when the last rejection is repeated during a retry", () => {
    const rejected = control(step(start().model, state(lock(false, "still_locked"))).model);
    const retry = step(rejected, unlock);
    expect(retry.effects).toEqual([{ t: "send_unlock" }]);
    const repeated = step(retry.model, state(lock(true, "still_locked"))).model;
    expect(repeated.unlockPending).toBe(true);
    expect(screenViewerLockWords(repeated, now)?.status).toBe("Unlocking {machine}…");
    expect(step(repeated, input(key)).effects).toEqual([]);
    const confirmed = step(repeated, state(lock(false, "unlocking"))).model;
    expect(confirmed.unlockPending).toBe(false);
    expect(screenViewerLockWords(confirmed, now)?.status).toBe("Unlocking {machine}…");
    const failed = step(confirmed, state(lock(false, "still_locked"))).model;
    expect(failed.unlockPending).toBe(false);
    expect(step(failed, input(key)).effects.length).toBe(1);
    expect(step(repeated, state(live)).model.unlockPending).toBe(false);
  });

  it("clears cancelled progress on either control exit without shortening the retry delay", () => {
    const locked = control(step(start().model, state(lock(false))).model);
    const sent = step(locked, unlock).model;
    expect(sent.unlockPending).toBe(true);
    for (const exit of [
      { t: "stop_control" } as const,
      record(records.control, { mode: "viewing" }),
    ]) {
      const stopped = step(sent, exit).model;
      expect(stopped.control.mode).toBe("viewing");
      expect(stopped.unlockPending).toBe(false);
      const resumed = control(stopped);
      expect(screenViewerLockWords(resumed, now)?.status).toBe(
        "Wait a few seconds before the next try.",
      );
      expect(
        step(resumed, { ...unlock, now: now + SCREEN_SHARE_UNLOCK_EVERY_MS - 1 }).effects,
      ).toEqual([]);
      expect(
        screenViewerLockWords(step(resumed, state(lock(false, "unlocking"))).model, now)?.status,
      ).toBe("Unlocking {machine}…");
    }
  });

  it("offers Leave unlocked only while armed, with a plain End by default", () => {
    const { model } = start();
    const armed = step(model, state({ ...live, relock: "armed" })).model;
    const failed = step(model, state({ ...live, relock: "failed" })).model;
    expect(screenViewerOffersLeaveUnlocked(armed)).toBe(true);
    expect(screenViewerRelockWords(failed)).toContain("did not lock");
    for (const [from, choice] of [
      [model, true],
      [failed, true],
      [armed, false],
      [armed, true],
    ] as const) {
      const end = step(from, choice ? { t: "end_here", leaveUnlocked: true } : { t: "end_here" });
      expect(end.effects).toContainEqual({
        t: "send",
        type: records.end,
        body: choice && from === armed ? { leaveUnlocked: true } : {},
      });
    }
  });

  it("explains the missing grant to a linked viewer and the installed app requirement to a tab", () => {
    const hint = (installed: boolean) =>
      screenViewerLockHint(
        step(
          start(installed, [...plain, "lock_screen_available"]).model,
          state({ phase: "locked" }),
        ).model,
      );
    expect(hint(true)).toContain("Settings > Machines > Screen sharing");
    expect(hint(false)).toContain("desktop app");
  });
});

it("keeps login input outside the remote keyboard area and clears the field on submit and loss of control", () => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  const host = document.body.appendChild(document.createElement("div"));
  const root = createRoot(host);
  const areaRef = createRef<HTMLDivElement>();
  const canvasRef = createRef<HTMLCanvasElement>();
  const onUnlock = vi.fn((bytes: Uint8Array) => {
    expect(host.querySelector("input")!.value).toBe("");
    expect(bytes).toHaveLength(256);
    expect(bytes[0]).toBe(3);
    bytes.fill(0);
  });
  const noop = () => {};
  const render = (model: ScreenViewerModel, withHandler = true) =>
    act(() =>
      root.render(
        createElement(ScreenViewerView, {
          model,
          machine: "Office Mac",
          now,
          canvasRef,
          areaRef,
          ...(withHandler && { onUnlock }),
          onRequestControl: noop,
          onEnd: noop,
          onClose: noop,
          onRetry: noop,
          onTypedCode: noop,
          onChooseDisplay: noop,
          onForgetKey: noop,
          onAction: noop,
          onStopControl: noop,
        }),
      ),
    );
  try {
    const viewing = step(start().model, state(lock(false))).model;
    render(viewing);
    expect(host.textContent).toContain("Request control");
    expect(host.querySelector("input")).toBeNull();
    const controlling = control(viewing);
    render(controlling);
    expect(host.querySelector("[data-screen-status]")?.textContent).toBe("Locked");
    expect(host.querySelector("[data-screen-actions]")).toBeNull();
    const input = host.querySelector<HTMLInputElement>('input[type="password"]')!;
    expect(input.autocomplete).toBe("off");
    expect(input.hasAttribute("value")).toBe(false);
    expect(areaRef.current!.contains(input)).toBe(false);
    expect(document.activeElement).toBe(input);
    const remoteKey = vi.fn();
    areaRef.current!.addEventListener("keydown", remoteKey);
    input.dispatchEvent(new KeyboardEvent("keydown", { code: "KeyA", bubbles: true }));
    expect(remoteKey).not.toHaveBeenCalled();
    const submit = () =>
      act(() => {
        input.form!.dispatchEvent(new Event("submit", { bubbles: true, cancelable: true }));
      });
    input.value = "é".repeat(101);
    submit();
    expect(input.value).toBe("");
    expect(onUnlock).not.toHaveBeenCalled();
    expect(host.textContent).toContain("too long to send");
    input.value = "aé";
    submit();
    expect(onUnlock).toHaveBeenCalledOnce();
    input.value = "scratch";
    const painted = step(step(controlling, state(lock(true))).model, frame(1)).model;
    render(painted);
    expect(host.querySelector("input")).toBe(input);
    expect(document.activeElement).toBe(input);
    expect(canvasRef.current!.classList.contains("hidden")).toBe(false);
    render(viewing);
    expect(input.value).toBe("");
    expect(host.querySelector("input")).toBeNull();
    render(controlling);
    const again = host.querySelector<HTMLInputElement>('input[type="password"]')!;
    act(() => {
      again.form!.dispatchEvent(new Event("submit", { bubbles: true, cancelable: true }));
    });
    expect(host.querySelector('[role="alert"]')?.textContent).toContain("Enter a password");
    render(viewing);
    render(controlling);
    expect(host.querySelector('[role="alert"]')).toBeNull();
    expect(host.querySelector("input")?.getAttribute("aria-invalid")).toBe("false");
    render(controlling, false);
    expect(host.querySelector("input")).toBeNull();
    expect(host.querySelector("[data-screen-message]")?.textContent).toContain(
      "Office Mac is locked",
    );
    render(step(start(false).model, state(lock(true))).model);
    expect(host.querySelector("[data-screen-lock-panel]")).toBeNull();
    expect(canvasRef.current!.classList.contains("hidden")).toBe(true);
  } finally {
    act(() => root.unmount());
    host.remove();
    vi.unstubAllGlobals();
  }
});
