import {
  SCREEN_SHARE_ASK_SETUP_EVERY_MS,
  type ScreenShareViewerDevice,
} from "@specweave-studio/contracts";
import { describe, expect, it } from "vite-plus/test";

import { ScreenShareRelay, type ScreenSharePeer } from "./ScreenShareRelay.ts";

const DEVICE: ScreenShareViewerDevice = {
  thumbprint: "thumb",
  label: "Work laptop",
  shortId: "7F3A",
  kind: "connect",
};
const OTHER: ScreenShareViewerDevice = { ...DEVICE, thumbprint: "thumb-2", label: "Phone" };

function peer() {
  const texts: Array<string> = [];
  const end: ScreenSharePeer = {
    sendText: (text) => void texts.push(text),
    sendBinary: () => undefined,
    close: () => undefined,
    bufferedBytes: () => 0,
  };
  return { end, json: () => texts.map((text) => JSON.parse(text) as Record<string, unknown>) };
}

const status = (value: object) => JSON.stringify({ t: "status", status: value });
const missing = {
  screenRecording: true,
  control: "not_trusted",
  controlList: "device_control",
  controlWasAllowed: false,
};

function attached() {
  let now = 1_000_000;
  const relay = new ScreenShareRelay({ now: () => now });
  const host = peer();
  const hostIn = relay.attachHost(host.end, "proof");
  return { relay, host, hostIn, advance: (ms: number) => void (now += ms) };
}

describe("ScreenShareRelay readiness (1519)", () => {
  it("says the app is not running, connecting, or attached with what it reported", () => {
    const relay = new ScreenShareRelay();
    expect(relay.readiness()).toEqual({ app: "not_running", supported: false, enabled: false });
    const { relay: other, hostIn } = attached();
    expect(other.readiness()).toEqual({ app: "connecting", supported: false, enabled: false });
    hostIn.text(status({ enabled: true, supported: true, busy: false, readiness: missing }));
    expect(other.readiness()).toEqual({
      app: "attached",
      supported: true,
      enabled: true,
      readiness: missing,
    });
  });

  it("drops readiness with a wrong type or an overlong string, and keeps the status", () => {
    const { relay, hostIn } = attached();
    hostIn.text(
      status({
        enabled: true,
        supported: true,
        busy: false,
        readiness: { ...missing, control: 7 },
      }),
    );
    expect(relay.readiness()).toEqual({ app: "attached", supported: true, enabled: true });
    hostIn.text(
      status({
        enabled: true,
        supported: true,
        busy: false,
        readiness: { ...missing, controlList: "x".repeat(41) },
      }),
    );
    expect(relay.readiness()).toEqual({ app: "attached", supported: true, enabled: true });
    expect(relay.status().host).toBe(true);
  });

  it("sends one ask per device in the window, and only to an app that reports readiness", () => {
    const { relay, host, hostIn, advance } = attached();
    expect(relay.askSetup(DEVICE)).toEqual({ asked: false, reason: "not_running" });
    // An app from before 1519 reports no readiness and would drop the ask.
    hostIn.text(status({ enabled: false, supported: true, busy: false }));
    expect(relay.askSetup(DEVICE)).toEqual({ asked: false, reason: "old_app" });
    hostIn.text(status({ enabled: false, supported: true, busy: false, readiness: missing }));
    expect(relay.askSetup(DEVICE)).toEqual({ asked: true });
    expect(host.json().at(-1)).toEqual({ t: "setup_request", device: DEVICE });
    expect(relay.askSetup(DEVICE)).toEqual({ asked: false, reason: "too_soon" });
    // Another device has its own window.
    expect(relay.askSetup(OTHER)).toEqual({ asked: true });
    advance(SCREEN_SHARE_ASK_SETUP_EVERY_MS);
    expect(relay.askSetup(DEVICE)).toEqual({ asked: true });
    expect(host.json().filter((message) => message.t === "setup_request")).toHaveLength(3);
  });

  it("does not ask a machine that has nothing left to set up", () => {
    const { relay, host, hostIn } = attached();
    hostIn.text(
      status({
        enabled: true,
        supported: true,
        busy: false,
        readiness: { ...missing, control: null },
      }),
    );
    expect(relay.askSetup(DEVICE)).toEqual({ asked: false, reason: "nothing_missing" });
    expect(host.json().some((message) => message.t === "setup_request")).toBe(false);
  });

  it("does not ask a machine that cannot share its screen", () => {
    const { relay, host, hostIn } = attached();
    hostIn.text(status({ enabled: false, supported: false, busy: false, readiness: missing }));
    expect(relay.askSetup(DEVICE)).toEqual({ asked: false, reason: "nothing_missing" });
    expect(host.json().some((message) => message.t === "setup_request")).toBe(false);
  });
});
