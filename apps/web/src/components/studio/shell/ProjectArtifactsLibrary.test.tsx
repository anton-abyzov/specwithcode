// @vitest-environment jsdom
import type { EnvironmentId, ThreadId, ProjectId } from "@specweave-studio/contracts";
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vite-plus/test";

const rowRenders = vi.hoisted(() => ({ count: 0 }));
vi.mock("./ProjectArtifactShelf", () => ({
  ArtifactCard: () => <li>card</li>,
  ArtifactMenu: () => null,
  // Counts row renders: a resize in progress must not re-render the list.
  ArtifactPinButton: () => {
    rowRenders.count += 1;
    return null;
  },
  ArtifactTypeTile: () => null,
  canOpenArtifact: () => true,
}));
vi.mock("./Tip", () => ({ Tip: ({ children }: { children: unknown }) => children }));

import { collectProjectArtifacts, type ProjectArtifact } from "../../../studio/projectArtifacts";
import { ARTIFACT_COLUMN_STORAGE_KEY } from "./artifactColumns";
import { ProjectArtifactsLibrary } from "./ProjectArtifactsLibrary";

const env = "env" as EnvironmentId;

const artifacts: ProjectArtifact[] = collectProjectArtifacts({
  workspaceRoot: "/work/app",
  library: {
    workspaceRoot: "/work/app",
    specweave: true,
    hub: null,
    hubProblem: null,
    artifacts: [],
    folders: [],
    outputs: [
      {
        path: ".specweave/reports/summary.md",
        byteLength: 10,
        modifiedAt: "2026-10-28T12:00:00.000Z",
        increment: null,
      },
    ],
  },
  designs: [],
  threadArtifacts: [],
  threadOf: (id) => ({ environmentId: env, threadId: id as ThreadId, title: "A thread" }),
  pinned: new Set(),
});

let root: Root, container: HTMLDivElement;
let frames: FrameRequestCallback[] = [];

const library = (view: "list" | "grid") => (
  <ProjectArtifactsLibrary
    projectId={"synthetic" as ProjectId}
    environmentId={env}
    workspaceRoot="/work/app"
    artifacts={artifacts}
    loaded
    query=""
    onQueryChange={vi.fn()}
    type="all"
    onTypeChange={vi.fn()}
    recent={false}
    onRecentChange={vi.fn()}
    view={view}
    onViewChange={vi.fn()}
    onPin={vi.fn()}
    open={vi.fn()}
  />
);
const render = (view: "list" | "grid" = "list") => act(async () => root.render(library(view)));

const table = () => container.querySelector<HTMLElement>(".sws-artifact-table")!;
const handle = (column: string) =>
  container.querySelector<HTMLElement>(`[role="separator"][data-column="${column}"]`)!;
const header = (column: string) =>
  container.querySelector<HTMLElement>(`[role="columnheader"][data-artifact-column="${column}"]`)!;
const sortButton = (column: string) => header(column).querySelector("button")!;
const stored = () => localStorage.getItem(ARTIFACT_COLUMN_STORAGE_KEY);
const columnVar = (column: string) =>
  table().style.getPropertyValue(`--sws-artifact-col-${column}`);

function dispatchPointer(target: Element, type: string, clientX: number, pointerId: number) {
  const event = new MouseEvent(type, { bubbles: true, cancelable: true, clientX, button: 0 });
  Object.defineProperty(event, "pointerId", { value: pointerId });
  target.dispatchEvent(event);
}
/** lostpointercapture events a release queued; Chromium sends them with the next pointer event. */
let pendingLost: Array<() => void> = [];
function pointer(target: Element, type: string, clientX: number, pointerId = 1) {
  pendingLost.splice(0).forEach((deliver) => deliver());
  dispatchPointer(target, type, clientX, pointerId);
}
/** A pointer's click (detail 1), as a browser sends it to the element under the finger. */
const tapClick = (target: Element) =>
  target.dispatchEvent(new MouseEvent("click", { bubbles: true, cancelable: true, detail: 1 }));
const key = (target: Element, type: "keydown" | "keyup", init: KeyboardEventInit) =>
  act(async () => {
    target.dispatchEvent(new KeyboardEvent(type, { bubbles: true, cancelable: true, ...init }));
  });
const press = async (target: Element, init: KeyboardEventInit) => {
  await key(target, "keydown", init);
  await key(target, "keyup", init);
};

beforeEach(() => {
  (globalThis as any).IS_REACT_ACT_ENVIRONMENT = true;
  localStorage.clear();
  frames = [];
  pendingLost = [];
  rowRenders.count = 0;
  vi.stubGlobal("requestAnimationFrame", (callback: FrameRequestCallback) => {
    frames.push(callback);
    return frames.length;
  });
  vi.stubGlobal("cancelAnimationFrame", () => undefined);
  // jsdom has no pointer capture. A release queues lostpointercapture until the next pointer
  // event, as Chromium does, rather than sending it at once.
  const captured = new WeakMap<Element, number>();
  Element.prototype.setPointerCapture = function (this: Element, id: number) {
    captured.set(this, id);
  };
  Element.prototype.hasPointerCapture = function (this: Element, id: number) {
    return captured.get(this) === id;
  };
  Element.prototype.releasePointerCapture = function (this: Element, id: number) {
    if (captured.get(this) !== id) return;
    captured.delete(this);
    pendingLost.push(() => dispatchPointer(this, "lostpointercapture", 0, id));
  };
  container = document.createElement("div");
  document.body.append(container);
  root = createRoot(container);
});
afterEach(async () => {
  await act(async () => root.unmount());
  container.remove();
  vi.unstubAllGlobals();
});

it("keeps selection in the header when switching between list and grid", async () => {
  await render();
  const checkbox = () => container.querySelector<HTMLElement>('[role="checkbox"]')!;
  await act(async () => checkbox().click());
  expect(container.textContent).toContain("Share… (1)");
  await render("grid");
  expect(checkbox().getAttribute("aria-checked")).toBe("true");
  await act(async () => checkbox().click());
  expect(container.textContent).not.toContain("Share… (1)");
});

describe("resizable artifact columns", () => {
  it("resizes with the arrow keys, stops at the limits and stores on key up", async () => {
    await render();
    const thread = handle("thread");
    const rendersBefore = rowRenders.count;
    await key(thread, "keydown", { key: "ArrowLeft" });
    await key(thread, "keydown", { key: "ArrowLeft", repeat: true });
    await key(thread, "keydown", { key: "ArrowRight", repeat: true });
    expect(thread.getAttribute("aria-valuenow")).toBe("158");
    expect(columnVar("thread")).toBe("158px");
    expect(stored()).toBeNull();
    // A held key redraws the edge and its value, never the rows.
    expect(rowRenders.count).toBe(rendersBefore);
    await key(thread, "keyup", { key: "ArrowLeft" });
    expect(JSON.parse(stored()!)).toEqual({ thread: 158 });

    await press(thread, { key: "ArrowRight", shiftKey: true });
    expect(thread.getAttribute("aria-valuenow")).toBe("126");

    const size = handle("size");
    await press(size, { key: "ArrowRight", shiftKey: true });
    expect(size.getAttribute("aria-valuenow")).toBe("56");
    await press(size, { key: "ArrowRight" });
    expect(size.getAttribute("aria-valuenow")).toBe("56");
    expect(JSON.parse(stored()!)).toEqual({ thread: 126, size: 56 });
  });

  it("restores the default on Home and on double-click, without sorting", async () => {
    await render();
    const thread = handle("thread");
    await press(thread, { key: "ArrowLeft", shiftKey: true });
    await press(handle("size"), { key: "ArrowLeft" });
    await press(thread, { key: "Home" });
    expect(thread.getAttribute("aria-valuenow")).toBe("150");
    expect(JSON.parse(stored()!)).toEqual({ size: 72 });

    await act(async () => {
      handle("size").dispatchEvent(new MouseEvent("dblclick", { bubbles: true }));
    });
    expect(handle("size").getAttribute("aria-valuenow")).toBe("64");
    expect(stored()).toBeNull();
    expect(header("size").getAttribute("aria-sort")).toBe("none");
  });

  it("drags from the column's start edge, stores once and never sorts", async () => {
    await render();
    const thread = handle("thread");
    await act(async () => pointer(thread, "pointerdown", 500));
    expect(document.body.style.cursor).toBe("col-resize");
    await act(async () => pointer(thread, "pointermove", 470));
    await act(async () => frames.splice(0).forEach((frame) => frame(0)));
    // Live on the table, not in storage, while the drag runs.
    expect(columnVar("thread")).toBe("180px");
    expect(stored()).toBeNull();
    await act(async () => {
      pointer(thread, "pointermove", 460);
      pointer(thread, "pointerup", 460);
      // A browser that sends the click to the button under the pointer.
      tapClick(sortButton("size"));
    });
    expect(JSON.parse(stored()!)).toEqual({ thread: 190 });
    expect(thread.getAttribute("aria-valuenow")).toBe("190");
    expect(header("size").getAttribute("aria-sort")).toBe("none");
    expect(document.body.style.cursor).toBe("");
    expect(document.body.style.userSelect).toBe("");
    // The next ordinary click, with its own press, still sorts.
    await act(async () => {
      pointer(sortButton("size"), "pointerdown", 600);
      pointer(sortButton("size"), "pointerup", 600);
      tapClick(sortButton("size"));
    });
    expect(header("size").getAttribute("aria-sort")).not.toBe("none");
  });

  it("brings stored widths back on the next mount, clamped column by column", async () => {
    localStorage.setItem(
      ARTIFACT_COLUMN_STORAGE_KEY,
      JSON.stringify({ thread: 1e9, modified: "200", size: 90, name: 10 }),
    );
    await render();
    expect(handle("thread").getAttribute("aria-valuenow")).toBe("360");
    expect(handle("modified").getAttribute("aria-valuenow")).toBe("96");
    expect(columnVar("size")).toBe("90px");
    expect(columnVar("modified")).toBe("96px");
  });
});

describe("Other projects chip", () => {
  const foreign: ProjectArtifact = {
    ...artifacts[0]!,
    id: "file:.specweave/increments/1832/reports/plan.md",
    title: "plan.md",
    increment: "1832",
    otherProject: { id: "tidebreak", title: "Tidebreak Run" },
  };
  const renderWith = (
    list: ReadonlyArray<ProjectArtifact>,
    otherProjects: { count: number; on: boolean; onChange: (on: boolean) => void },
  ) =>
    act(async () =>
      root.render(
        <ProjectArtifactsLibrary
          environmentId={env}
          workspaceRoot="/work/app"
          artifacts={list}
          loaded
          query=""
          onQueryChange={vi.fn()}
          type="all"
          onTypeChange={vi.fn()}
          recent={false}
          onRecentChange={vi.fn()}
          otherProjects={otherProjects}
          view="list"
          onViewChange={vi.fn()}
          onPin={vi.fn()}
          open={vi.fn()}
        />,
      ),
    );
  const chip = () => container.querySelector<HTMLButtonElement>("[data-artifacts-others]");

  it("shows only when other projects have files, with their count, and toggles", async () => {
    await renderWith(artifacts, { count: 0, on: false, onChange: vi.fn() });
    expect(chip()).toBeNull();

    const onChange = vi.fn();
    await renderWith(artifacts, { count: 3, on: false, onChange });
    expect(chip()!.textContent).toBe("Other projects3");
    expect(chip()!.getAttribute("aria-pressed")).toBe("false");
    await act(async () => chip()!.click());
    expect(onChange).toHaveBeenCalledWith(true);
  });

  it("names the other project where the thread goes", async () => {
    await renderWith([foreign], { count: 1, on: true, onChange: vi.fn() });
    expect(chip()!.getAttribute("aria-pressed")).toBe("true");
    const project = container.querySelector("[data-artifact-project]")!;
    expect(project.textContent).toBe("Tidebreak Run");
    expect(project.closest("button")).toBeNull();
  });
});
