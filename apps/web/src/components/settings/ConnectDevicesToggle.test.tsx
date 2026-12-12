// @vitest-environment jsdom
import type { ConnectDevicesSnapshot } from "@specweave-studio/contracts/connectDevices";
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vite-plus/test";

import { ConnectDevicesList } from "../devices/ConnectDeviceViews";

const actions = {
  onApprove: vi.fn(async () => null),
  onDeny: vi.fn(async () => undefined),
  onRemove: vi.fn(async () => undefined),
  onConfirmReview: vi.fn(async () => undefined),
  onRepair: vi.fn(async () => undefined),
};

const devices = Array.from({ length: 5 }, (_, index) => ({
  key: `k${index}`,
  kind: "connect" as const,
  label: `Mac ${index}`,
  deviceType: "desktop",
  system: "macOS",
  approvedAt: "2026-11-13T15:00:00.000Z",
  approvedBy: "the update",
  keptByUpdate: true,
}));

const snapshot = (needsReview: boolean): ConnectDevicesSnapshot => ({
  machine: "m4",
  health: "ok",
  devices,
  pending: [],
  needsReview,
  notices: [],
  canApprove: true,
  canRepair: true,
});

let container: HTMLDivElement;
let root: Root;
beforeEach(() => {
  Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
  container = document.createElement("div");
  document.body.append(container);
  root = createRoot(container);
});
afterEach(() => {
  act(() => root.unmount());
  container.remove();
});

const render = (needsReview: boolean) =>
  act(() => root.render(<ConnectDevicesList snapshot={snapshot(needsReview)} actions={actions} />));
const toggle = () => container.querySelector<HTMLButtonElement>("[data-connect-devices-allowed]")!;
const rows = () => container.querySelectorAll("[data-connect-device]").length;

describe("Allowed toggle (1710)", () => {
  it("opens while devices need a check, folds once the list is right, and a click wins", () => {
    render(true);
    expect(toggle().getAttribute("aria-expanded")).toBe("true");
    expect(rows()).toBe(5);
    // "The list is right": nothing needs a check, so a long list folds.
    render(false);
    expect(toggle().getAttribute("aria-expanded")).toBe("false");
    expect(rows()).toBe(0);
    act(() => toggle().click());
    expect(toggle().getAttribute("aria-expanded")).toBe("true");
    expect(rows()).toBe(5);
    // The owner's choice holds when the list refreshes.
    render(false);
    expect(rows()).toBe(5);
    act(() => toggle().click());
    expect(rows()).toBe(0);
  });
});
