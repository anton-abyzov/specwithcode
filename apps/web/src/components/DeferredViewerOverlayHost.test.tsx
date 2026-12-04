// @vitest-environment jsdom
import type { EnvironmentId, ScopedThreadRef } from "@specweave-studio/contracts";
import { act } from "react";
import { create, type ReactTestRenderer } from "react-test-renderer";
import { afterEach, beforeEach, expect, it, vi } from "vite-plus/test";

const chunk = vi.hoisted(() => {
  let release!: () => void;
  const gate = new Promise<void>((resolve) => {
    release = resolve;
  });
  return { gate, release, mounted: 0 };
});
const panel = vi.hoisted(() => ({ openFile: vi.fn(), openPullRequest: vi.fn() }));

vi.mock("../rightPanelStore", () => ({
  useRightPanelStore: { getState: () => panel },
}));
// The viewer chunk stays held until the test releases it.
vi.mock("./ViewerOverlayHost", async () => {
  await chunk.gate;
  return {
    ViewerOverlayHost: () => {
      chunk.mounted += 1;
      return "viewer";
    },
  };
});

const { DeferredViewerOverlayHost } = await import("./DeferredViewerOverlayHost");
const { openFileInFront, useFocusedFileStore } = await import("~/lib/openInFront");

const threadRef = { environmentId: "host-1", threadId: "thread-1" } as unknown as ScopedThreadRef;
const file = {
  environmentId: "host-1" as EnvironmentId,
  threadRef,
  cwd: "/repo",
  path: "/repo/notes.md",
  line: undefined,
};

let renderer: ReactTestRenderer | undefined;

beforeEach(() => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  // No idle callback during the check: only a request mounts the viewer.
  vi.stubGlobal("requestIdleCallback", () => 1);
  vi.stubGlobal("cancelIdleCallback", () => undefined);
  useFocusedFileStore.setState({ file: null, from: null });
});

afterEach(async () => {
  await act(async () => renderer?.unmount());
  renderer = undefined;
  vi.unstubAllGlobals();
});

it("sends a file opened before the viewer chunk loads to the focused viewer, then mounts it", async () => {
  const addListener = vi.spyOn(document, "addEventListener");
  await act(async () => {
    renderer = create(<DeferredViewerOverlayHost />);
  });
  // The click that opens a file is remembered from shell mount.
  expect(addListener).toHaveBeenCalledWith("click", expect.any(Function), true);
  expect(renderer!.toJSON()).toBeNull();

  await act(async () => openFileInFront(file, null));
  expect(panel.openFile).not.toHaveBeenCalled();
  expect(useFocusedFileStore.getState().file).toEqual(file);
  expect(chunk.mounted).toBe(0);

  await act(async () => {
    chunk.release();
    await chunk.gate;
  });
  await act(async () => undefined);
  expect(chunk.mounted).toBeGreaterThan(0);
  expect(renderer!.toJSON()).toBe("viewer");
});
