// @vitest-environment jsdom

import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vite-plus/test";
import { scopeThreadRef } from "@specweave-studio/client-runtime/environment";
import { type EnvironmentId, ThreadId } from "@specweave-studio/contracts";

import type { ViewerFileTarget } from "~/viewerOverlayStore";

const state = vi.hoisted(() => ({
  read: vi.fn(),
  refresh: vi.fn(),
  openFile: vi.fn(),
  markdown: vi.fn(),
  body: vi.fn(),
  isNotFile: false,
  isPending: false,
  error: null as string | null,
  data: { contents: "export const watcher = true;\n", truncated: false } as {
    contents: string;
    truncated: boolean;
  } | null,
}));
vi.mock("../files/LinkedFileBody", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../files/LinkedFileBody")>();
  return {
    ...actual,
    LinkedFileBody: (props: Parameters<typeof actual.LinkedFileBody>[0]) => {
      state.body(props);
      return actual.LinkedFileBody(props);
    },
  };
});
vi.mock("../files/projectFilesQueryState", () => ({
  useProjectFileQuery: (environmentId: string, cwd: string, path: string | null) => {
    state.read(environmentId, cwd, path);
    return {
      data: state.data,
      error: state.error,
      readError: null,
      isNotFile: state.isNotFile,
      isPending: state.isPending,
      refresh: state.refresh,
    };
  },
}));
vi.mock("../files/AttachmentFilePreview", () => ({
  ReadOnlySourcePreview: (props: { name: string; text: string }) => (
    <pre data-source={props.name}>{props.text}</pre>
  ),
}));
vi.mock("~/components/ChatMarkdown", () => ({
  default: (props: object) => {
    state.markdown(props);
    return null;
  },
}));
vi.mock("../pullRequest/PullRequestDetailPanel", () => ({ PullRequestDetailPanel: () => null }));
vi.mock("~/rightPanelStore", () => ({
  useRightPanelStore: { getState: () => ({ openFile: state.openFile }) },
}));

import { ViewerLinkedPane } from "./ViewerLinkedPane";

const environmentId = "library-host" as EnvironmentId;
// A link in a Library document: the Library's server reads it, and no thread owns it.
const libraryFile: ViewerFileTarget = {
  environmentId,
  threadRef: null,
  cwd: "/repo",
  path: "src/permissionWatcher.ts",
  line: undefined,
};

let root: Root;
let content: HTMLDivElement;
let actions: HTMLDivElement;
beforeEach(() => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  state.read.mockClear();
  state.openFile.mockClear();
  state.markdown.mockClear();
  state.body.mockClear();
  state.refresh.mockClear();
  state.isNotFile = false;
  state.isPending = false;
  state.error = null;
  state.data = { contents: "export const watcher = true;\n", truncated: false };
  actions = document.createElement("div");
  document.body.append(actions);
  content = document.createElement("div");
  root = createRoot(content);
});
afterEach(async () => {
  await act(() => root.unmount());
  actions.remove();
  vi.unstubAllGlobals();
});

const render = (file: ViewerFileTarget) =>
  act(() =>
    root.render(<ViewerLinkedPane target={{ kind: "file", file }} actionsSlot={actions} />),
  );
const buttons = () =>
  Array.from(actions.querySelectorAll("button"), (button) => button.textContent);

it("reads a file no thread owns from its own server, with no Open in panel", async () => {
  await render(libraryFile);
  expect(state.read).toHaveBeenCalledWith(environmentId, "/repo", "src/permissionWatcher.ts");
  expect(buttons()).not.toContain("Open in panel");
});

it("keeps Open in panel for a file opened from a thread", async () => {
  const threadRef = scopeThreadRef(environmentId, ThreadId.make("thread-1"));
  await render({ ...libraryFile, threadRef });
  expect(buttons()).toContain("Open in panel");
  const open = Array.from(actions.querySelectorAll("button")).find(
    (button) => button.textContent === "Open in panel",
  );
  await act(() => open!.click());
  expect(state.openFile).toHaveBeenCalledWith(threadRef, "src/permissionWatcher.ts", undefined);
});

it("keeps a file opened from another machine off the thread's panel and links", async () => {
  // A thread on this machine opened the file from the office machine.
  const threadRef = scopeThreadRef(environmentId, ThreadId.make("thread-1"));
  const office = "office-host" as EnvironmentId;
  const fromOffice = { ...libraryFile, environmentId: office, threadRef, cwd: "" };
  await render({ ...fromOffice, path: "/Users/me/reports/notes.md" });
  // ProjectReadFileInput.cwd requires a non-empty string even for absolute host paths.
  expect(state.read).toHaveBeenCalledWith(
    office,
    "/Users/me/reports",
    "/Users/me/reports/notes.md",
  );
  expect(buttons()).not.toContain("Open in panel");
  // Its own links read the office machine, not the thread's.
  expect(state.markdown).toHaveBeenCalledWith(
    expect.objectContaining({ environmentId: office, threadRef: undefined }),
  );
  // Previews keep the thread: an absolute path is signed by the office machine for it.
  expect(state.body).toHaveBeenCalledWith(
    expect.objectContaining({ environmentId: office, threadRef }),
  );
});

it("shows View source and derives a non-empty read cwd for a threadless local HTML file", async () => {
  await render({
    environmentId,
    threadRef: null,
    cwd: "",
    path: "/tmp/gallery/gallery.html",
    line: undefined,
  });
  expect(state.read).toHaveBeenCalledWith(
    environmentId,
    "/tmp/gallery",
    "/tmp/gallery/gallery.html",
  );
  expect(buttons()).toContain("View source");
  expect(buttons()).not.toContain("Open in panel");
});

it("treats a relative file with no folder as unresolved instead of spinning forever", async () => {
  await render({
    environmentId,
    threadRef: null,
    cwd: "",
    path: "docs/notes.md",
    line: undefined,
  });
  expect(state.read).toHaveBeenCalledWith(environmentId, "", null);
  expect(state.body).not.toHaveBeenCalled();
  expect(content.textContent).toContain("docs/notes.md");
});

it("passes imageBaseDir for Windows-host absolute markdown files opened without a thread", async () => {
  await render({
    environmentId,
    threadRef: null,
    cwd: "",
    path: "C:\\Users\\demo\\notes.md",
    line: undefined,
  });
  expect(state.read).toHaveBeenCalledWith(
    environmentId,
    "C:\\Users\\demo",
    "C:\\Users\\demo\\notes.md",
  );
  expect(state.markdown).toHaveBeenCalledWith(
    expect.objectContaining({ imageBaseDir: "C:\\Users\\demo" }),
  );
});

it("shows a Retry action when file loading fails", async () => {
  state.data = null;
  state.error = "Reading the file took too long. Try again.";
  await render({ ...libraryFile, path: "docs/guide.md" });
  expect(content.textContent).toContain("Reading the file took too long. Try again.");
  const retry = Array.from(content.querySelectorAll("button")).find((button) =>
    button.textContent?.includes("Retry"),
  );
  expect(retry).toBeDefined();
  await act(() => retry!.click());
  expect(state.refresh).toHaveBeenCalledTimes(1);
});

it("recovers from a stalled Loading state with a Retry button after 10 seconds", async () => {
  vi.useFakeTimers();
  try {
    state.data = null;
    state.isPending = true;
    await render({ ...libraryFile, path: "docs/guide.md" });
    expect(content.textContent).toContain("Loading…");
    await act(async () => {
      await vi.advanceTimersByTimeAsync(10_000);
    });
    expect(content.querySelector('[data-report-file-stalled="true"]')).not.toBeNull();
    const retry = Array.from(content.querySelectorAll("button")).find((button) =>
      button.textContent?.includes("Retry"),
    );
    expect(retry).toBeDefined();
    await act(() => retry!.click());
    expect(state.refresh).toHaveBeenCalledTimes(1);
    // If the transport stays stalled on the retried request, Retry returns after another 10s.
    expect(content.querySelector('[data-report-file-stalled="true"]')).toBeNull();
    await act(async () => {
      await vi.advanceTimersByTimeAsync(10_000);
    });
    expect(content.querySelector('[data-report-file-stalled="true"]')).not.toBeNull();
    const secondRetry = Array.from(content.querySelectorAll("button")).find((button) =>
      button.textContent?.includes("Retry"),
    );
    expect(secondRetry).toBeDefined();
    await act(() => secondRetry!.click());
    expect(state.refresh).toHaveBeenCalledTimes(2);
  } finally {
    vi.useRealTimers();
  }
});

it("does not spin forever on Loading when the query is idle with no content", async () => {
  state.data = null;
  state.isPending = false;
  await render({ ...libraryFile, path: "docs/guide.md" });
  expect(content.querySelector('[data-report-file-stalled="true"]')).not.toBeNull();
  expect(content.textContent).toContain("This document did not load.");
});
