// @vitest-environment jsdom
import type { EnvironmentId, ScopedThreadRef } from "@specweave-studio/contracts";
import { act } from "react";
import { create, type ReactTestRenderer } from "react-test-renderer";
import { afterEach, beforeEach, expect, it, vi } from "vite-plus/test";

// Each import of the viewer chunk is a new download the test settles by hand.
const chunk = vi.hoisted(() => {
  const calls: Array<{ resolve: () => void; reject: (error: Error) => void }> = [];
  return {
    calls,
    load: () => new Promise<void>((resolve, reject) => calls.push({ resolve, reject })),
  };
});
const panel = vi.hoisted(() => ({ openFile: vi.fn(), openPullRequest: vi.fn() }));
const idle = vi.hoisted(() => ({ run: null as (() => void) | null }));

vi.mock("../rightPanelStore", () => ({
  useRightPanelStore: { getState: () => panel },
}));
vi.mock("./ViewerOverlayHost", async () => {
  await chunk.load();
  return { ViewerOverlayHost: () => "viewer" };
});

// A fresh copy per check: a viewer chunk that loaded once stays loaded.
let DeferredViewerOverlayHost!: typeof import("./DeferredViewerOverlayHost").DeferredViewerOverlayHost;
let openFileInFront!: typeof import("~/lib/openInFront").openFileInFront;
let useFocusedFileStore!: typeof import("~/lib/openInFront").useFocusedFileStore;

const threadRef = { environmentId: "host-1", threadId: "thread-1" } as unknown as ScopedThreadRef;
const file = {
  environmentId: "host-1" as EnvironmentId,
  threadRef,
  cwd: "/repo",
  path: "/repo/notes.md",
  line: undefined,
};

let renderer: ReactTestRenderer | undefined;

const shell = () => (
  <div>
    <span>chat and sidebar</span>
    <DeferredViewerOverlayHost />
  </div>
);
const text = () => JSON.stringify(renderer!.toJSON());
const hostNodes = (id: string) =>
  renderer!.root.findAll(
    (node) => typeof node.type === "string" && node.props["data-testid"] === id,
  );

beforeEach(async () => {
  vi.resetModules();
  ({ DeferredViewerOverlayHost } = await import("./DeferredViewerOverlayHost"));
  ({ openFileInFront, useFocusedFileStore } = await import("~/lib/openInFront"));
  chunk.calls.length = 0;
  panel.openFile.mockClear();
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  vi.stubGlobal("requestIdleCallback", (run: () => void) => {
    idle.run = run;
    return 1;
  });
  vi.stubGlobal("cancelIdleCallback", () => undefined);
  vi.spyOn(console, "error").mockImplementation(() => undefined);
  useFocusedFileStore.setState({ file: null, from: null });
});

afterEach(async () => {
  await act(async () => renderer?.unmount());
  renderer = undefined;
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

// The test runner keeps a mocked chunk once it has loaded, so the check where
// it never loads comes first.
it("closes the file request when the error is dismissed", async () => {
  await act(async () => {
    renderer = create(shell());
  });
  await act(async () => openFileInFront(file, null));
  await act(async () => chunk.calls.at(-1)!.reject(new Error("offline")));
  const dismiss = renderer!.root.findAll(
    (node) => node.type === "button" && node.props["aria-label"] === "Dismiss",
  )[0]!;
  await act(async () => dismiss.props.onClick());
  expect(useFocusedFileStore.getState().file).toBeNull();
  expect(hostNodes("feature-load-error")).toHaveLength(0);
  expect(text()).toContain("chat and sidebar");
});

it("keeps a failed idle preload silent, shows Try again for a failed open, and recovers", async () => {
  await act(async () => {
    renderer = create(shell());
  });
  await act(async () => idle.run?.());
  expect(chunk.calls).toHaveLength(1);
  await act(async () => chunk.calls[0]!.reject(new Error("blocked by a proxy")));
  expect(text()).toContain("chat and sidebar");
  expect(hostNodes("feature-load-error")).toHaveLength(0);

  // Asking for the viewer imports it again, and the file goes to the focused viewer.
  await act(async () => openFileInFront(file, null));
  expect(panel.openFile).not.toHaveBeenCalled();
  expect(chunk.calls).toHaveLength(2);
  await act(async () => chunk.calls[1]!.reject(new Error("still offline")));
  expect(text()).toContain("chat and sidebar");
  expect(hostNodes("feature-load-error")).toHaveLength(1);

  const tryAgain = renderer!.root.findAll(
    (node) => node.type === "button" && node.children.includes("Try again"),
  )[0]!;
  await act(async () => tryAgain.props.onClick());
  expect(chunk.calls).toHaveLength(3);
  await act(async () => chunk.calls[2]!.resolve());
  await act(async () => undefined);
  expect(text()).toContain("viewer");
  expect(text()).toContain("chat and sidebar");
  expect(hostNodes("feature-load-error")).toHaveLength(0);
});
