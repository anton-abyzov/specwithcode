import { act } from "react";
import { create, type ReactTestInstance, type ReactTestRenderer } from "react-test-renderer";
import { afterEach, expect, it, vi } from "vite-plus/test";

import { deferredPromise } from "../../../test/deferredPromise";
import { takeHandsResume } from "../settings/liveAgentBridge";
import { SidebarHands } from "./SidebarHands";

const { navigate, notify, rememberOpener } = vi.hoisted(() => ({
  navigate: vi.fn(),
  notify: vi.fn(),
  rememberOpener: vi.fn(),
}));
vi.mock("@tanstack/react-router", () => ({ useNavigate: () => navigate }));
vi.mock("../settings/settingsReturnFocus", () => ({ rememberSettingsOpener: rememberOpener }));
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
vi.mock("../../i18n", () => ({
  useTx: () => (s: string, values?: Record<string, string>) =>
    s.replace(/\{(\w+)\}/g, (all, key: string) => values?.[key] ?? all),
}));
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
// The button's own menu, drawn plainly: a list of rows while open.
vi.mock("../ui/menu", () => ({
  Menu: ({ open, children }: { open: boolean; children: unknown }) =>
    open ? <div role="menu">{children as never}</div> : null,
  MenuPopup: ({ children }: { children: unknown }) => children,
  MenuGroup: ({ children }: { children: unknown }) => children,
  MenuGroupLabel: ({ children }: { children: unknown }) => <span>{children as never}</span>,
  MenuSeparator: () => null,
  MenuItem: ({
    children,
    onClick,
    ...props
  }: {
    children: unknown;
    onClick: () => void;
    "data-hands-menu": string;
  }) => (
    <span role="menuitem" data-hands-menu={props["data-hands-menu"]} onClick={onClick}>
      {children as never}
    </span>
  ),
}));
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

async function mount(storage?: Map<string, string>, shared = false) {
  const bridge = {
    getConfig: vi.fn().mockResolvedValue({
      ok: true,
      value: { enabled: true, shortcut: "CommandOrControl+Shift+Space" },
    }),
    status: vi.fn(),
    permissions: vi.fn(),
    saveConfig: vi.fn(),
    permissionAction: vi.fn(),
    start: vi.fn(),
    // The desktop's shared activation; without it the button falls back to `start`.
    ...(shared ? { activate: vi.fn() } : {}),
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

it("reports a failed Claude access check without trying a second start or changing the route", async () => {
  const bridge = await mount(undefined, true);
  bridge.activate!.mockResolvedValue({ ok: false, error: "provider_auth" });
  await click();
  expect(bridge.activate).toHaveBeenCalledTimes(1);
  expect(bridge.start).not.toHaveBeenCalled();
  expect(bridge.saveConfig).not.toHaveBeenCalled();
  expect(window.dispatchEvent).not.toHaveBeenCalled();
  expect(notify).toHaveBeenCalledWith(
    expect.objectContaining({ description: expect.stringContaining("Anthropic API key") }),
  );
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

const text = () => JSON.stringify(tree.toJSON());
it("dismisses first-call tips when navigating elsewhere in the app", async () => {
  const bridge = await mount(new Map());
  bridge.start.mockResolvedValue({ ok: true, value: { state: "started" } });
  await act(async () => tree.root.findAllByType("button")[0]!.props.onClick());
  expect(guide("coach")).toHaveLength(1);
  const coach = tree.root.find(
    (el) =>
      el.type === "section" && el.findAll((c) => c.props["data-first-call"] === "coach").length > 0,
  );
  act(() => coach.props["data-change"](false, { reason: "outside-press" }));
  expect(guide("coach")).toHaveLength(0);
});

const coachWords = () =>
  guide("coach")
    .flatMap((el) => el.findAll((c) => typeof c.children[0] === "string"))
    .map((c) => c.children.join(""))
    .join(" ");

it("tells him where to type in each step and never points at Persi's own chat", async () => {
  const storage = new Map<string, string>();
  const bridge = await mount(storage);
  bridge.start.mockResolvedValue({ ok: true, value: { state: "started" } });
  await act(async () => tree.root.findAllByType("button")[0]!.props.onClick());
  expect(guide("coach")).toHaveLength(1);
  const seen: string[] = [];
  for (let step = 0; step < 5; step++) {
    const words = coachWords();
    seen.push(words);
    // Where to type, and the talk shortcut, are named in every step.
    expect(words).toContain("Click in the Persi Jarvis bar, type it and press Return.");
    expect(words).toContain("Or press Command + Shift + Space and say it.");
    expect(words).not.toMatch(/\bchat\b|composer|Type “/i);
    if (step < 4) await press("Next");
  }
  expect(seen[1]).toContain("Show the bar");
  // The window step: Persi Jarvis suggests a window, never asks him to pick one first.
  expect(seen[4]).toContain("Make this window bigger.");
  expect(seen[4]).toContain("Persi Jarvis suggests one");
  expect(seen[4]).not.toMatch(/Click a Calendar window first|(?:click|select) (?:a|the) window/i);
  expect(seen[0]).toContain("Show the bar");
  expect(text()).not.toContain("Studio");
});

it("Show the bar asks the Mac to put the keyboard in the bar, and says so when it cannot", async () => {
  const storage = new Map<string, string>();
  const bridge = await mount(storage);
  bridge.start.mockResolvedValue({ ok: true, value: { state: "started" } });
  await act(async () => tree.root.findAllByType("button")[0]!.props.onClick());
  bridge.start.mockClear();
  bridge.start.mockResolvedValue({ ok: true, value: { state: "focused", input: true } });
  await press("Show the bar");
  expect(bridge.start).toHaveBeenCalledTimes(1);
  expect(bridge.start).toHaveBeenCalledWith({ input: true });
  // Never a listen: the microphone stays as he left it.
  expect(bridge.start.mock.calls[0]![0]).not.toHaveProperty("listen");
  expect(text()).not.toMatch(/could not (?:show|take)/);
  // An older helper answers input false: the bar runs, only the keyboard did not reach it.
  bridge.start.mockResolvedValue({ ok: true, value: { state: "focused", input: false } });
  await press("Show the bar");
  expect(text()).toContain(
    "The bar is open, but it could not take the keyboard. Click in it to type.",
  );
  // A refused start: the bar may not be on screen, so the card never says it is.
  bridge.start.mockResolvedValue({ ok: false, error: "unavailable" });
  await press("Show the bar");
  expect(text()).toContain(
    "Persi Jarvis could not show the bar. If you don't see it, click the Persi Jarvis button.",
  );
  expect(text()).not.toContain("The bar is open");
  // The line belongs to the step it was pressed on.
  await press("Next");
  await press("Next");
  expect(text()).not.toMatch(/could not (?:show|take)/);
  // The coach is still open: pressing it never ends the steps.
  expect(guide("coach")).toHaveLength(1);
});

it("the hint names the bar and the shortcut once known, and asks the Mac nothing itself", async () => {
  const bridge = await mount(new Map());
  expect(guide("hint")).toHaveLength(1);
  const words = guide("hint")[0]!
    .findAll((c) => typeof c.children[0] === "string")
    .map((c) => c.children.join(""))
    .join(" ");
  expect(words).toContain("the Persi Jarvis bar appears. Click in it to type");
  expect(words).toContain("never on Persi");
  expect(bridge.getConfig).not.toHaveBeenCalled();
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

it("opens the model and safety check from the button's own menu, without starting or checking anything", async () => {
  const bridge = await mount();
  const planStatus = vi.fn();
  Object.assign(bridge, { planStatus });
  bridge.getConfig.mockResolvedValue({
    ok: true,
    value: { provider: "codex-plan", model: "gpt-6.1-terra", decider: "planner" },
  });
  // Nothing is read to draw the button.
  expect(bridge.getConfig).not.toHaveBeenCalled();
  const button = tree.root.findByType("button");
  expect(JSON.stringify(tree.toJSON())).toContain(
    "Right-click to change the model or the action risk check.",
  );
  await act(async () => button.props.onContextMenu({ preventDefault: vi.fn() }));
  const rows = () =>
    tree.root.findAll((node) => node.props.role === "menuitem" && typeof node.type === "string");
  const textOf = (node: ReactTestInstance): string =>
    node.children.map((child) => (typeof child === "string" ? child : textOf(child))).join("");
  const rowText = (name: string) =>
    textOf(rows().find((row) => row.props["data-hands-menu"] === name)!);
  expect(bridge.getConfig).toHaveBeenCalledTimes(1);
  expect(rowText("model")).toContain("Change model…");
  // This file's translator leaves {model} unfilled; the row names the plan and the role.
  expect(rowText("model")).toContain("on your ChatGPT plan · Picks each step");
  expect(rowText("check")).toContain("Change action risk check…");
  expect(rowText("check")).toContain("Same model · Rates each step for risk");
  await act(async () =>
    rows()
      .find((row) => row.props["data-hands-menu"] === "check")!
      .props.onClick(),
  );
  expect(navigate).toHaveBeenCalledExactlyOnceWith({
    to: "/settings/jarvis",
    // This Mac by name, with no project: Settings never opens on another scope.
    search: { machine: "this-mac", project: undefined, checkout: undefined },
    hash: "live-agent-decider",
    state: { settingsTargetHighlight: true },
  });
  // The button, not the menu row, is what closing Settings returns to: recorded before leaving.
  expect(rememberOpener).toHaveBeenCalledOnce();
  expect(rememberOpener.mock.invocationCallOrder[0]).toBeLessThan(
    navigate.mock.invocationCallOrder[0]!,
  );
  expect(tree.root.findAll((node) => node.props.role === "menu")).toHaveLength(0);
  // The keyboard opens it too; the model row goes to the plan's own row.
  await act(async () =>
    button.props.onKeyDown({ key: "F10", shiftKey: true, preventDefault: vi.fn() }),
  );
  await act(async () =>
    rows()
      .find((row) => row.props["data-hands-menu"] === "model")!
      .props.onClick(),
  );
  expect(navigate).toHaveBeenLastCalledWith(expect.objectContaining({ hash: "live-agent-plan" }));
  expect(bridge.start).not.toHaveBeenCalled();
  expect(planStatus).not.toHaveBeenCalled();
  expect(bridge.saveConfig).not.toHaveBeenCalled();
});

it("starts through the shortcut's activation and opens no window once set up", async () => {
  const bridge = await mount(undefined, true);
  const activate = bridge.activate!;
  activate.mockResolvedValueOnce({ ok: true, value: { state: "started" } });
  await click();
  // Clicked again while it runs: the same session comes forward.
  activate.mockResolvedValueOnce({ ok: true, value: { state: "focused" } });
  await click();
  expect(activate).toHaveBeenCalledTimes(2);
  expect(activate.mock.calls).toEqual([[], []]);
  expect(bridge.start).not.toHaveBeenCalled();
  expect(window.dispatchEvent).not.toHaveBeenCalledWith(
    expect.objectContaining({ type: "persi-hands-welcome" }),
  );
  expect(notify).not.toHaveBeenCalled();
});

it.each(["consent_required", "not_configured"])(
  "opens setup on the needed step, not on Welcome, each time a %s start is refused",
  async (error) => {
    const bridge = await mount(undefined, true);
    bridge.activate!.mockResolvedValue({ ok: false, error });
    for (const _ of [1, 2]) {
      await click();
      expect(window.dispatchEvent).toHaveBeenLastCalledWith(
        expect.objectContaining({ type: "persi-hands-welcome" }),
      );
      expect(takeHandsResume()).toBe(true);
    }
    expect(bridge.start).not.toHaveBeenCalled();
    expect(bridge.saveConfig).not.toHaveBeenCalled();
    expect(notify).not.toHaveBeenCalled();
  },
);

it("opens the whole welcome for a first run, with no step skipped", async () => {
  const bridge = await mount(undefined, true);
  bridge.activate!.mockResolvedValue({ ok: false, error: "disabled" });
  await click();
  expect(window.dispatchEvent).toHaveBeenLastCalledWith(
    expect.objectContaining({ type: "persi-hands-welcome" }),
  );
  expect(takeHandsResume()).toBe(false);
});

it("tells a refusal that setup cannot fix once, from the button", async () => {
  const bridge = await mount(undefined, true);
  bridge.activate!.mockResolvedValue({ ok: false, error: "rules_hold" });
  await click();
  expect(notify).toHaveBeenCalledTimes(1);
  expect(window.dispatchEvent).not.toHaveBeenCalledWith(
    expect.objectContaining({ type: "persi-hands-welcome" }),
  );
});
