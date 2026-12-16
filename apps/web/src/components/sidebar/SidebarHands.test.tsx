import { act } from "react";
import { create, type ReactTestRenderer } from "react-test-renderer";
import { afterEach, expect, it, vi } from "vite-plus/test";

import { deferredPromise } from "../../../test/deferredPromise";
import { SidebarHands } from "./SidebarHands";

const { navigate, notify } = vi.hoisted(() => ({ navigate: vi.fn(), notify: vi.fn() }));
vi.mock("@tanstack/react-router", () => ({ useNavigate: () => navigate }));
vi.mock("../ui/sidebar", () => ({
  SidebarMenuItem: "li",
  useSidebar: () => ({ isMobile: false }),
}));
vi.mock("../ui/tooltip", () => ({
  Tooltip: "div",
  TooltipTrigger: ({ render }: { render: unknown }) => render,
  TooltipPopup: "span",
}));
const host = vi.hoisted(() => ({
  _tag: "PrimaryConnectionTarget",
  httpBaseUrl: "http://127.0.0.1:9000",
}));
vi.mock("../../state/environments", () => ({
  usePrimaryEnvironment: () => ({ environmentId: "this-mac", entry: { target: host } }),
}));
vi.mock("../../i18n", () => ({ useTx: () => (s: string) => s }));
vi.mock("../ui/toast", () => ({
  toastManager: { add: notify },
  stackedThreadToast: (toast: unknown) => toast,
}));

let tree: ReactTestRenderer;
afterEach(() => {
  act(() => tree.unmount());
  vi.unstubAllGlobals();
  host.httpBaseUrl = "http://127.0.0.1:9000";
  vi.clearAllMocks();
});

async function mount() {
  const bridge = {
    getConfig: vi.fn(),
    status: vi.fn(),
    permissions: vi.fn(),
    saveConfig: vi.fn(),
    permissionAction: vi.fn(),
    start: vi.fn(),
  };
  vi.stubGlobal("window", { dispatchEvent: vi.fn(), desktopBridge: { liveAgent: bridge } });
  await act(async () => {
    tree = create(<SidebarHands />);
  });
  return bridge;
}

const click = () => act(async () => tree.root.findByType("button").props.onClick());

it("enters local setup without probing permissions or granting consent from the sidebar", async () => {
  const bridge = await mount();
  expect(bridge.start).not.toHaveBeenCalled();
  bridge.start.mockResolvedValue({ ok: false, error: "consent_required" });
  await click();
  expect(navigate).not.toHaveBeenCalled();
  expect(window.dispatchEvent).toHaveBeenCalledWith(
    expect.objectContaining({ type: "persi-hands-welcome" }),
  );
  expect(bridge.permissions).not.toHaveBeenCalled();
  expect(bridge.permissionAction).not.toHaveBeenCalled();
  expect(bridge.saveConfig).not.toHaveBeenCalled();
});

it("surfaces a desktop hold without entering setup or retrying the start", async () => {
  const bridge = await mount();
  bridge.start.mockResolvedValue({ ok: false, error: "rules_hold" });
  await click();
  expect(bridge.start).toHaveBeenCalledTimes(1);
  expect(navigate).not.toHaveBeenCalled();
  expect(notify).toHaveBeenCalledTimes(1);
});

it("does not offer local control from a remote primary even with the Mac preload", async () => {
  host.httpBaseUrl = "https://another-machine.example";
  await mount();
  expect(tree.toJSON()).toBeNull();
});

it("retains focus and avoids launching twice during a slow start", async () => {
  vi.useFakeTimers();
  try {
    const bridge = await mount();
    const result = deferredPromise<{ ok: true }>();
    bridge.start.mockReturnValue(result.promise);
    const button = tree.root.findByType("button");
    act(() => {
      button.props.onClick();
      button.props.onClick();
    });
    expect(button.props["aria-disabled"]).toBe(true);
    expect(button.props.disabled).toBeFalsy();
    act(() => button.props.onClick());
    expect(bridge.start).toHaveBeenCalledTimes(1);
    expect(JSON.stringify(tree.toJSON())).not.toContain("Opening…");
    act(() => {
      vi.advanceTimersByTime(150);
    });
    expect(JSON.stringify(tree.toJSON())).toContain("Opening…");
    await act(async () => {
      result.resolve({ ok: true });
      await result.promise;
    });
    expect(button.props["aria-busy"]).toBe(false);
    expect(JSON.stringify(tree.toJSON())).not.toContain("Opening…");
  } finally {
    vi.useRealTimers();
  }
});
