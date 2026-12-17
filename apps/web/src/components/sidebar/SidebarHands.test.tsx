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
vi.mock("../ui/popover", () => ({
  Popover: ({
    open,
    children,
    onOpenChange,
  }: {
    open: boolean;
    children: unknown;
    onOpenChange: (open: boolean, details: { reason?: string }) => void;
  }) => (open ? <section data-change={onOpenChange}>{children as never}</section> : null),
  PopoverPopup: ({ children, ...props }: Record<string, unknown>) => (
    <div data-first-call={props["data-first-call"] as string}>{children as never}</div>
  ),
}));
vi.mock("../ui/button", () => ({ Button: "button" }));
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

async function mount(storage?: Map<string, string>) {
  const bridge = {
    getConfig: vi.fn(),
    status: vi.fn(),
    permissions: vi.fn(),
    saveConfig: vi.fn(),
    permissionAction: vi.fn(),
    start: vi.fn(),
  };
  vi.stubGlobal("window", {
    dispatchEvent: vi.fn(),
    desktopBridge: { liveAgent: bridge },
    ...(storage
      ? {
          localStorage: {
            getItem: (key: string) => storage.get(key) ?? null,
            setItem: (key: string, value: string) => storage.set(key, value),
          },
        }
      : {}),
  });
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

const guide = (kind: "hint" | "coach") =>
  tree.root.findAll((el) => el.props["data-first-call"] === kind && el.type === "div");
const press = (label: string) =>
  act(async () => {
    const button = tree.root
      .findAllByType("button")
      .find((el) => el.children.includes(label) || el.props["aria-label"] === label);
    expect(button, label).toBeDefined();
    button!.props.onClick();
  });

it("shows the first-call hint from a local flag alone, and never again once dismissed", async () => {
  const storage = new Map<string, string>();
  const bridge = await mount(storage);
  expect(guide("hint")).toHaveLength(1);
  // The hint asks the Mac nothing: no settings, no status, no screen.
  expect(bridge.getConfig).not.toHaveBeenCalled();
  expect(bridge.status).not.toHaveBeenCalled();
  expect(bridge.start).not.toHaveBeenCalled();
  await press("Got it");
  expect(guide("hint")).toHaveLength(0);
  act(() => tree.unmount());
  await mount(storage);
  expect(guide("hint")).toHaveLength(0);
});

it("closes the hint on a click elsewhere, and shows it on one launch only even when left alone", async () => {
  const storage = new Map<string, string>();
  await mount(storage);
  expect(guide("hint")).toHaveLength(1);
  const popover = () =>
    tree.root.find(
      (el) =>
        el.type === "section" &&
        el.findAll((c) => c.props["data-first-call"] === "hint").length > 0,
    );
  act(() => popover().props["data-change"](false, { reason: "outside-press" }));
  expect(guide("hint")).toHaveLength(0);
  // Left alone on the next launch it still never returns: it showed once.
  act(() => tree.unmount());
  const fresh = new Map<string, string>();
  await mount(fresh);
  expect(guide("hint")).toHaveLength(1);
  act(() => tree.unmount());
  await mount(fresh);
  expect(guide("hint")).toHaveLength(0);
});

it("coaches once after the first start that runs, and not after a refused one", async () => {
  const storage = new Map<string, string>();
  const bridge = await mount(storage);
  bridge.start.mockResolvedValue({ ok: false, error: "consent_required" });
  await act(async () => tree.root.findAllByType("button")[0]!.props.onClick());
  // Clicking the launcher answers the hint; setup opened instead of a session.
  expect(guide("hint")).toHaveLength(0);
  expect(guide("coach")).toHaveLength(0);
  bridge.start.mockResolvedValue({ ok: true, value: { state: "started" } });
  await act(async () => tree.root.findAllByType("button")[0]!.props.onClick());
  expect(guide("coach")).toHaveLength(1);
  await press("Close tips");
  expect(guide("coach")).toHaveLength(0);
  act(() => tree.unmount());
  const again = await mount(storage);
  again.start.mockResolvedValue({ ok: true, value: { state: "started" } });
  await act(async () => tree.root.findAllByType("button")[0]!.props.onClick());
  expect(guide("coach")).toHaveLength(0);
});

it("opens setup for missing macOS access instead of a dead-end notice", async () => {
  const bridge = await mount();
  bridge.start.mockResolvedValue({ ok: false, error: "permissions" });
  await click();
  expect(window.dispatchEvent).toHaveBeenCalledWith(
    expect.objectContaining({ type: "persi-hands-welcome" }),
  );
  expect(notify).not.toHaveBeenCalled();
});
