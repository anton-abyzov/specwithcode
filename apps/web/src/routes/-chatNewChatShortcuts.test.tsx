// @vitest-environment jsdom
import { act, createElement, type ComponentType } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, beforeAll, beforeEach, expect, it, vi } from "vite-plus/test";

const shortcut = (key: string) => ({
  key,
  metaKey: false,
  ctrlKey: true,
  shiftKey: false,
  altKey: false,
  modKey: false,
});
const state = vi.hoisted(() => ({
  startNewChat: vi.fn(),
  activeThread: null as { environmentId: string } | null,
  routeThreadRef: null as { environmentId: string; threadId: string } | null,
  legacySidebar: false,
  contextStart: vi.fn(),
}));
const KEYBINDINGS = [
  { command: "chat.new", shortcut: shortcut("n") },
  { command: "chat.newWithoutProject", shortcut: shortcut("k") },
];

vi.mock("@tanstack/react-router", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@tanstack/react-router")>()),
  createFileRoute: () => (config: object) => config,
  useParams: (options: { select: (params: Record<string, string>) => unknown }) =>
    options.select({}),
  useNavigate: () => vi.fn(),
  Outlet: () => null,
  redirect: vi.fn(),
}));
vi.mock("../components/ThreadRouteView", () => ({ ThreadRouteView: () => null }));
vi.mock("../studio/hiddenAideRoute", () => ({ useHiddenAideThread: () => false }));
vi.mock("../hooks/useHandleNewThread", () => ({
  useHandleNewThread: () => ({
    activeDraftThread: null,
    activeThread: state.activeThread,
    defaultProjectRef: null,
    handleNewThread: vi.fn(),
    routeThreadRef: state.routeThreadRef,
  }),
}));
vi.mock("../lib/chatThreadActions", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../lib/chatThreadActions")>()),
  startNewThreadFromContext: state.contextStart,
}));
// Whether a chat can start, and what is said when it cannot, belongs to the hook.
vi.mock("../hooks/useScratchProject", () => ({
  useScratchProject: () => ({ startNewChat: state.startNewChat }),
}));
vi.mock("../state/environments", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../state/environments")>()),
  usePrimaryEnvironmentId: () => "primary",
}));
vi.mock("../state/session", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../state/session")>()),
  useEnvironmentScope: () => false,
}));
vi.mock("../hooks/useSettings", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../hooks/useSettings")>()),
  useLegacySidebarEnabled: () => state.legacySidebar,
}));
vi.mock("@effect/atom-react", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@effect/atom-react")>()),
  useAtomValue: () => KEYBINDINGS,
}));

import { Route } from "./_chat";

let root: ReturnType<typeof createRoot>;
const component = (
  Route as unknown as { component: ComponentType & { preload?: () => Promise<unknown> } }
).component;
const press = (key: string) => {
  const event = new KeyboardEvent("keydown", { key, ctrlKey: true, cancelable: true });
  window.dispatchEvent(event);
  return event;
};
// Importing the route takes far longer than one test's timeout on a loaded release machine.
beforeAll(async () => {
  await component.preload?.();
}, 180_000);
beforeEach(async () => {
  vi.clearAllMocks();
  state.activeThread = null;
  state.routeThreadRef = null;
  state.legacySidebar = false;
  root = createRoot(document.createElement("div"));
});
// Mounted per test, after its state is set: a re-render with the same props skips the route.
const mount = () => act(async () => root.render(createElement(component)));
afterEach(async () => {
  await act(async () => root.unmount());
});

it("hands the New chat shortcut to the one function, with the machine the page belongs to", async () => {
  state.activeThread = { environmentId: "worker" };
  await mount();
  const event = press("n");
  expect(event.defaultPrevented).toBe(true);
  expect(state.startNewChat).toHaveBeenCalledExactlyOnceWith("worker");
});

it.each(["n", "k"])(
  "keeps the page's machine for shortcut %s while that machine is away and its thread is not loaded",
  async (key) => {
    // The address names the machine; the thread itself has not reached this window.
    state.routeThreadRef = { environmentId: "worker", threadId: "thread-1" };
    await mount();
    press(key);
    expect(state.startNewChat).toHaveBeenCalledExactlyOnceWith("worker");
  },
);

it("falls back to this window's own machine when the page belongs to none", async () => {
  await mount();
  press("n");
  expect(state.startNewChat).toHaveBeenCalledExactlyOnceWith("primary");
});

it("takes the chat-without-a-project shortcut even when the chat cannot start, so it is never silent", async () => {
  await mount();
  const event = press("k");
  // The key is taken and the hook is asked; it shows the reason when it cannot start.
  expect(event.defaultPrevented).toBe(true);
  expect(state.startNewChat).toHaveBeenCalledExactlyOnceWith("primary");
});

it("leaves the legacy sidebar's New chat shortcut starting a thread in the current project", async () => {
  state.legacySidebar = true;
  await mount();
  press("n");
  expect(state.startNewChat).not.toHaveBeenCalled();
  expect(state.contextStart).toHaveBeenCalledTimes(1);
});
