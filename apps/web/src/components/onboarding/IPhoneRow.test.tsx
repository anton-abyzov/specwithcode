import { act } from "react";
import { type ReactTestRenderer } from "react-test-renderer";
import { afterEach, beforeEach, describe, expect, it, vi } from "vite-plus/test";

import { iphoneRowState, openIphoneMirroring } from "./IPhoneRow";

describe("iphoneRowState", () => {
  it.each([
    ["Mac apps allowed", { screenRecording: true, accessibility: true }, "ready"],
    ["neither", { screenRecording: false, accessibility: false }, "needs-mac-apps"],
    ["Accessibility missing", { screenRecording: true, accessibility: false }, "needs-mac-apps"],
    ["Screen Recording missing", { screenRecording: false, accessibility: true }, "needs-mac-apps"],
  ] as const)("%s", (_name, status, state) => {
    expect(iphoneRowState({ status, error: null })).toBe(state);
  });

  it("a failed check wins over an earlier granted answer", () => {
    const status = { screenRecording: true, accessibility: true };
    expect(iphoneRowState({ status, error: "Could not check permissions." })).toBe(
      "could-not-check",
    );
  });
});

let renderer: ReactTestRenderer;
beforeEach(() => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
});
afterEach(async () => {
  await act(() => renderer?.unmount());
  vi.unstubAllGlobals();
});

describe("openIphoneMirroring", () => {
  it("is false without the bridge or when the call fails", async () => {
    vi.stubGlobal("window", { desktopBridge: undefined });
    await expect(openIphoneMirroring()).resolves.toBe(false);
    vi.stubGlobal("window", {
      desktopBridge: { openIphoneMirroring: () => Promise.reject(new Error("no")) },
    });
    await expect(openIphoneMirroring()).resolves.toBe(false);
  });
});
