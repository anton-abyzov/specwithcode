// @vitest-environment jsdom
import type { EnvironmentId, ThreadId } from "@specweave-studio/contracts";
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

describe("resizable artifact columns", () => {
  it("gives Thread, Modified and Size a labelled separator at their defaults", async () => {
    await render();
    expect(
      [...container.querySelectorAll('[role="separator"]')].map((n) =>
        n.getAttribute("data-column"),
      ),
    ).toEqual(["thread", "modified", "size"]);
    const thread = handle("thread");
    expect(thread.getAttribute("aria-label")).toBe("Resize Thread column");
    expect(thread.getAttribute("aria-orientation")).toBe("vertical");
    expect(thread.getAttribute("aria-valuenow")).toBe("150");
    expect(thread.getAttribute("aria-valuemin")).toBe("96");
    expect(thread.getAttribute("aria-valuemax")).toBe("360");
    expect(thread.tabIndex).toBe(0);
    // The separator sits beside the sort button, not inside it, and the header keeps its name.
    expect(sortButton("thread").contains(thread)).toBe(false);
    // First in the header, as on screen, so focus and reading order follow the gap it sits in.
    expect(header("thread").firstElementChild).toBe(thread);
    expect(
      [
        ...container.querySelectorAll('.sws-library-head [tabindex="0"], .sws-library-head button'),
      ].map((node) => node.getAttribute("data-column") ?? node.textContent),
    ).toEqual(["Name", "thread", "Thread", "modified", "Modified", "size", "Size"]);
    expect(header("thread").getAttribute("aria-label")).toBe("Thread");
    expect(header("name").querySelector('[role="separator"]')).toBeNull();
    // Five head cells, the separators inside them, so the narrow nth-child rules still match.
    expect(container.querySelector(".sws-library-head")!.children).toHaveLength(5);
    expect(columnVar("thread")).toBe("150px");
  });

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

  it("leaves modified, vertical and unrelated keys alone", async () => {
    await render();
    const thread = handle("thread");
    for (const init of [
      { key: "ArrowLeft", metaKey: true },
      { key: "ArrowLeft", altKey: true },
      { key: "ArrowUp" },
      { key: "End" },
    ]) {
      await press(thread, init);
    }
    expect(thread.getAttribute("aria-valuenow")).toBe("150");
    expect(stored()).toBeNull();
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

  it("swallows a touch drag's late click, which lands after the drag has ended", async () => {
    await render();
    const size = handle("size");
    await act(async () => {
      pointer(size, "pointerdown", 500);
      pointer(size, "pointermove", 512);
      pointer(size, "pointerup", 512);
    });
    expect(JSON.parse(stored()!)).toEqual({ size: 56 });
    // Chromium sends a tap's click after a zero-delay timer, at the lift point.
    await act(async () => new Promise((done) => setTimeout(done, 0)));
    await act(async () => tapClick(sortButton("size")));
    expect(header("size").getAttribute("aria-sort")).toBe("none");
    // A keyboard click is the person's own, even inside the guard.
    await act(async () => {
      pointer(size, "pointerdown", 512);
      pointer(size, "pointermove", 530);
      pointer(size, "pointerup", 530);
    });
    await act(async () => sortButton("modified").click());
    expect(header("modified").getAttribute("aria-sort")).toBe("ascending");
    // The guard runs out: a stray click half a second later sorts.
    const now = performance.now();
    const clock = vi.spyOn(performance, "now").mockReturnValue(now + 600);
    await act(async () => tapClick(sortButton("size")));
    expect(header("size").getAttribute("aria-sort")).not.toBe("none");
    clock.mockRestore();
  });

  it("clamps a drag at the column's limits", async () => {
    await render();
    const size = handle("size");
    await act(async () => {
      pointer(size, "pointerdown", 500);
      pointer(size, "pointermove", 900);
      pointer(size, "pointerup", 900);
    });
    expect(size.getAttribute("aria-valuenow")).toBe("56");
    expect(stored()).toBe(JSON.stringify({ size: 56 }));
  });

  it("ignores a second pointer while one drag runs", async () => {
    await render();
    await act(async () => {
      pointer(handle("thread"), "pointerdown", 500, 1);
      pointer(handle("size"), "pointerdown", 600, 2);
      pointer(handle("size"), "pointermove", 560, 2);
      pointer(handle("size"), "pointerup", 560, 2);
    });
    expect(document.body.style.cursor).toBe("col-resize");
    await act(async () => {
      pointer(handle("thread"), "pointermove", 480, 1);
      pointer(handle("thread"), "pointerup", 480, 1);
    });
    expect(JSON.parse(stored()!)).toEqual({ thread: 170 });
  });

  it("puts the column back on Escape and keeps the key from the pane", async () => {
    await render();
    const outside = vi.fn();
    document.addEventListener("keydown", outside);
    const thread = handle("thread");
    await act(async () => {
      pointer(thread, "pointerdown", 500);
      pointer(thread, "pointermove", 440);
    });
    await act(async () => frames.splice(0).forEach((frame) => frame(0)));
    expect(columnVar("thread")).toBe("210px");
    await act(async () => {
      window.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true }));
    });
    // Over at once, before the pointer moves again (the browser's own event is still queued).
    expect(pendingLost).toHaveLength(1);
    expect(columnVar("thread")).toBe("150px");
    expect(document.body.style.cursor).toBe("");
    expect(document.body.style.userSelect).toBe("");
    expect(thread.hasAttribute("data-dragging")).toBe(false);
    expect(outside).not.toHaveBeenCalled();
    // The next Escape is the pane's again.
    await act(async () => {
      document.body.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true }));
    });
    expect(outside).toHaveBeenCalledTimes(1);
    await act(async () => {
      pointer(thread, "pointermove", 420);
      pointer(thread, "pointerup", 400);
    });
    expect(stored()).toBeNull();
    expect(columnVar("thread")).toBe("150px");
    expect(thread.getAttribute("aria-valuenow")).toBe("150");
    document.removeEventListener("keydown", outside);
    // With no drag, Escape on the handle goes on as usual.
    await key(thread, "keydown", { key: "Escape" });
    expect(stored()).toBeNull();
  });

  it("stores nothing for a tap", async () => {
    await render();
    const thread = handle("thread");
    await act(async () => {
      pointer(thread, "pointerdown", 500);
      pointer(thread, "pointerup", 501);
    });
    expect(stored()).toBeNull();
    expect(columnVar("thread")).toBe("150px");
  });

  it("leaves no body styles behind when the table goes away mid-drag", async () => {
    await render();
    await act(async () => {
      pointer(handle("thread"), "pointerdown", 500);
      pointer(handle("thread"), "pointermove", 400);
    });
    await render("grid");
    expect(container.querySelector(".sws-artifact-table")).toBeNull();
    expect(document.body.style.cursor).toBe("");
    expect(document.body.style.userSelect).toBe("");
    expect(stored()).toBeNull();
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

  it("renders defaults over a corrupt value and still saves the next resize", async () => {
    const error = vi.spyOn(console, "error").mockImplementation(() => undefined);
    localStorage.setItem(ARTIFACT_COLUMN_STORAGE_KEY, "abc");
    await render();
    expect(handle("thread").getAttribute("aria-valuenow")).toBe("150");
    await press(handle("thread"), { key: "ArrowLeft" });
    expect(JSON.parse(stored()!)).toEqual({ thread: 158 });
    error.mockRestore();
  });

  it("keeps a resize for the session when storage refuses the write", async () => {
    const error = vi.spyOn(console, "error").mockImplementation(() => undefined);
    const setItem = vi.spyOn(Storage.prototype, "setItem").mockImplementation(() => {
      throw new Error("QuotaExceededError");
    });
    await render();
    await press(handle("thread"), { key: "ArrowLeft" });
    expect(handle("thread").getAttribute("aria-valuenow")).toBe("158");
    expect(columnVar("thread")).toBe("158px");
    setItem.mockRestore();
    error.mockRestore();
  });

  it("keeps another column's refused width when a later reset lands", async () => {
    const error = vi.spyOn(console, "error").mockImplementation(() => undefined);
    const setItem = vi.spyOn(Storage.prototype, "setItem").mockImplementation(() => {
      throw new Error("QuotaExceededError");
    });
    await render();
    await press(handle("thread"), { key: "ArrowLeft" });
    expect(handle("thread").getAttribute("aria-valuenow")).toBe("158");
    // Size is already at its default, so its reset "lands" in storage.
    await press(handle("size"), { key: "Home" });
    expect(handle("thread").getAttribute("aria-valuenow")).toBe("158");
    expect(columnVar("thread")).toBe("158px");
    setItem.mockRestore();
    error.mockRestore();
  });

  describe("in a pane narrower than a stored width", () => {
    /** 700px of row content: the 30% share holds Thread to 210px though 360px is stored. */
    /** A column's drawn width, or a function of the table's width variables, as a grid draws. */
    let drawnWidths: Record<string, number | (() => number)> = {};
    const defaults: Record<string, number> = { thread: 150, modified: 96, size: 64 };
    const varOf = (column: string) =>
      Number.parseFloat(columnVar(column)) || (defaults[column] as number);
    let rowWidth = 700;
    beforeEach(() => {
      drawnWidths = { name: 160, thread: 210, modified: 96, size: 64 };
      rowWidth = 700;
      vi.spyOn(HTMLElement.prototype, "getBoundingClientRect").mockImplementation(function (
        this: HTMLElement,
      ) {
        const entry = drawnWidths[this.dataset.artifactColumn ?? ""] ?? 0;
        const width = typeof entry === "function" ? entry() : entry;
        return {
          x: 0,
          y: 0,
          top: 0,
          left: 0,
          right: width,
          bottom: 20,
          width,
          height: 20,
        } as DOMRect;
      });
      Object.defineProperty(HTMLElement.prototype, "clientWidth", {
        configurable: true,
        get(this: HTMLElement) {
          return this.classList.contains("sws-library-head") ? rowWidth : 0;
        },
      });
      localStorage.setItem(ARTIFACT_COLUMN_STORAGE_KEY, JSON.stringify({ thread: 360 }));
    });
    afterEach(() => {
      delete (HTMLElement.prototype as { clientWidth?: number }).clientWidth;
      vi.restoreAllMocks();
    });

    it("keeps the stored width when a drag never moves the edge", async () => {
      await render();
      const thread = handle("thread");
      await act(async () => {
        pointer(thread, "pointerdown", 500);
        pointer(thread, "pointermove", 380);
        pointer(thread, "pointerup", 380);
      });
      expect(JSON.parse(stored()!)).toEqual({ thread: 360 });
      // Still a drag: its click sorts nothing.
      await act(async () => tapClick(sortButton("thread")));
      expect(header("thread").getAttribute("aria-sort")).toBe("none");
    });

    it("keeps the stored width at a fractional cap, by drag and by key", async () => {
      // 702px of row content: the 30% cap draws Thread at 210.6px at most.
      rowWidth = 702;
      const threadDrawn = () => Math.min(varOf("thread"), 210.6);
      drawnWidths = {
        name: () => 370.6 - threadDrawn(),
        thread: threadDrawn,
        modified: 96,
        size: 64,
      };
      await render();
      const thread = handle("thread");
      await act(async () => {
        pointer(thread, "pointerdown", 500);
        pointer(thread, "pointermove", 380);
        pointer(thread, "pointerup", 380);
      });
      expect(JSON.parse(stored()!)).toEqual({ thread: 360 });
      await press(thread, { key: "ArrowLeft" });
      expect(JSON.parse(stored()!)).toEqual({ thread: 360 });
      // Narrowing from there still works, from the drawn width.
      await press(thread, { key: "ArrowRight" });
      expect(JSON.parse(stored()!)).toEqual({ thread: 203 });
    });

    it("holds a drag to the room left when the pane shrinks under it", async () => {
      localStorage.clear();
      rowWidth = 1000;
      const wideThread = () => Math.min(varOf("thread"), 300);
      drawnWidths = { name: () => 650 - wideThread(), thread: wideThread, modified: 96, size: 64 };
      await render();
      const thread = handle("thread");
      await act(async () => {
        pointer(thread, "pointerdown", 500);
        pointer(thread, "pointermove", 450);
      });
      await act(async () => frames.splice(0).forEach((frame) => frame(0)));
      expect(thread.getAttribute("aria-valuenow")).toBe("200");
      // The pane narrows mid-drag: 700px of row, Thread capped at 210px, Name taking the rest
      // of 370px.
      rowWidth = 700;
      const threadDrawn = () => Math.min(varOf("thread"), 210);
      drawnWidths = {
        name: () => 370 - threadDrawn(),
        thread: threadDrawn,
        modified: 96,
        size: 64,
      };
      await act(async () => pointer(thread, "pointermove", 300));
      await act(async () => frames.splice(0).forEach((frame) => frame(0)));
      expect(thread.getAttribute("aria-valuenow")).toBe("210");
      await act(async () => pointer(thread, "pointerup", 300));
      expect(JSON.parse(stored()!)).toEqual({ thread: 210 });
    });

    it("keeps the stored width when the pane shrinks under a widening drag", async () => {
      // Thread is stored at 360 but drawn at its 300px cap in a 1000px row.
      rowWidth = 1000;
      drawnWidths = { name: 500, thread: 300, modified: 96, size: 64 };
      await render();
      const thread = handle("thread");
      await act(async () => {
        pointer(thread, "pointerdown", 500);
        pointer(thread, "pointermove", 420);
      });
      await act(async () => frames.splice(0).forEach((frame) => frame(0)));
      // The pane shrinks: Thread draws at its new 210px cap, whatever is asked of it.
      rowWidth = 700;
      drawnWidths = {
        name: 160,
        thread: () => Math.min(varOf("thread"), 210),
        modified: 96,
        size: 64,
      };
      await act(async () => pointer(thread, "pointerup", 420));
      expect(JSON.parse(stored()!)).toEqual({ thread: 360 });
    });

    it("announces the measured width while the pointer is held still", async () => {
      let notify: (() => void) | null = null;
      vi.stubGlobal(
        "ResizeObserver",
        class {
          constructor(callback: () => void) {
            notify = callback;
          }
          observe() {}
          disconnect() {}
        },
      );
      localStorage.clear();
      rowWidth = 1000;
      drawnWidths = { name: 500, thread: 150, modified: 96, size: 64 };
      await render();
      const thread = handle("thread");
      await act(async () => {
        pointer(thread, "pointerdown", 500);
        pointer(thread, "pointermove", 350);
      });
      await act(async () => frames.splice(0).forEach((frame) => frame(0)));
      drawnWidths = { name: 340, thread: 300, modified: 96, size: 64 };
      await act(async () => notify?.());
      expect(thread.getAttribute("aria-valuenow")).toBe("300");
      // The pane shrinks; the pointer does not move. Name takes what Thread leaves of 370px.
      rowWidth = 700;
      const threadDrawn = () => Math.min(varOf("thread"), 210);
      drawnWidths = {
        name: () => 370 - threadDrawn(),
        thread: threadDrawn,
        modified: 96,
        size: 64,
      };
      await act(async () => notify?.());
      expect(thread.getAttribute("aria-valuenow")).toBe("210");
      await act(async () => pointer(thread, "pointerup", 350));
      expect(JSON.parse(stored()!)).toEqual({ thread: 210 });
    });

    it("stores what the pane draws when it shrinks under a held arrow key", async () => {
      localStorage.clear();
      rowWidth = 1000;
      const wideThread = () => Math.min(varOf("thread"), 300);
      drawnWidths = { name: () => 650 - wideThread(), thread: wideThread, modified: 96, size: 64 };
      await render();
      const thread = handle("thread");
      await key(thread, "keydown", { key: "ArrowLeft", shiftKey: true });
      expect(thread.getAttribute("aria-valuenow")).toBe("182");
      // 533px of row: the 30% share caps Thread at 159.9px; Name takes what Thread leaves. What
      // is stored is what the grid drew, rounded.
      rowWidth = 533;
      const threadDrawn = () => Math.min(varOf("thread"), 159.9);
      drawnWidths = {
        name: () => 319.8 - threadDrawn(),
        thread: threadDrawn,
        modified: 96,
        size: 64,
      };
      await key(thread, "keyup", { key: "ArrowLeft", shiftKey: true });
      expect(JSON.parse(stored()!)).toEqual({ thread: 160 });
    });

    it("keeps a narrowing key press whose space a neighbour takes", async () => {
      // Every column stored wide, the table 616px: the grid draws Size at 72px and Thread takes
      // whatever Size gives up, so Name never has room to spare.
      localStorage.setItem(
        ARTIFACT_COLUMN_STORAGE_KEY,
        JSON.stringify({ thread: 360, modified: 240, size: 140 }),
      );
      rowWidth = 616;
      const sizeDrawn = () => Math.min(varOf("size"), 72);
      drawnWidths = {
        name: 160,
        thread: () => 160 + (72 - sizeDrawn()),
        modified: 120,
        size: sizeDrawn,
      };
      await render();
      const size = handle("size");
      await key(size, "keydown", { key: "ArrowRight" });
      expect(columnVar("size")).toBe("64px");
      await key(size, "keyup", { key: "ArrowRight" });
      expect(columnVar("size")).toBe("64px");
      // 64px is Size's default, so storage drops it.
      expect(JSON.parse(stored()!)).toEqual({ thread: 360, modified: 240 });
    });

    it("keeps the stored width when a drag goes back to where it started", async () => {
      localStorage.setItem(
        ARTIFACT_COLUMN_STORAGE_KEY,
        JSON.stringify({ thread: 360, modified: 240, size: 140 }),
      );
      rowWidth = 616;
      const sizeDrawn = () => Math.min(varOf("size"), 72);
      drawnWidths = {
        name: 160,
        thread: () => 160 + (72 - sizeDrawn()),
        modified: 120,
        size: sizeDrawn,
      };
      await render();
      const size = handle("size");
      await act(async () => {
        pointer(size, "pointerdown", 500);
        pointer(size, "pointermove", 508);
      });
      await act(async () => frames.splice(0).forEach((frame) => frame(0)));
      expect(size.getAttribute("aria-valuenow")).toBe("64");
      await act(async () => pointer(size, "pointermove", 500));
      await act(async () => frames.splice(0).forEach((frame) => frame(0)));
      expect(size.getAttribute("aria-valuenow")).toBe("72");
      await act(async () => pointer(size, "pointerup", 500));
      expect(JSON.parse(stored()!)).toEqual({ thread: 360, modified: 240, size: 140 });
      expect(columnVar("size")).toBe("140px");
    });

    it("lets an arrow key take back what the previous press gave a neighbour", async () => {
      localStorage.setItem(
        ARTIFACT_COLUMN_STORAGE_KEY,
        JSON.stringify({ thread: 360, modified: 240, size: 140 }),
      );
      rowWidth = 616;
      const sizeDrawn = () => Math.min(varOf("size"), 72);
      drawnWidths = {
        name: 160,
        thread: () => 160 + (72 - sizeDrawn()),
        modified: 120,
        size: sizeDrawn,
      };
      let notify: (() => void) | null = null;
      vi.stubGlobal(
        "ResizeObserver",
        class {
          constructor(callback: () => void) {
            notify = callback;
          }
          observe() {}
          disconnect() {}
        },
      );
      await render();
      const size = handle("size");
      expect(size.getAttribute("aria-valuemax")).toBe("72");
      await key(size, "keydown", { key: "ArrowRight" });
      await act(async () => notify?.());
      expect(size.getAttribute("aria-valuenow")).toBe("64");
      // The range ends where growing stops: 72px, which the next press reaches again.
      expect(size.getAttribute("aria-valuemax")).toBe("72");
      // Measuring the maximum leaves the table's width as it was.
      expect(columnVar("size")).toBe("64px");
      await key(size, "keydown", { key: "ArrowLeft", repeat: true });
      await act(async () => notify?.());
      expect(size.getAttribute("aria-valuenow")).toBe("72");
      expect(size.getAttribute("aria-valuemax")).toBe("72");
      // At the end of the range, another growing press changes nothing.
      await key(size, "keydown", { key: "ArrowLeft", repeat: true });
      await act(async () => notify?.());
      expect(size.getAttribute("aria-valuenow")).toBe("72");
      await key(size, "keyup", { key: "ArrowLeft" });
      expect(JSON.parse(stored()!)).toEqual({ thread: 360, modified: 240, size: 140 });
    });

    it("reports the drawn width and the widest the grid draws it", async () => {
      vi.stubGlobal(
        "ResizeObserver",
        class {
          observe() {}
          disconnect() {}
        },
      );
      await render();
      expect(handle("thread").getAttribute("aria-valuenow")).toBe("210");
      // Asked for its 360px maximum, the grid still draws Thread at its 210px cap.
      expect(handle("thread").getAttribute("aria-valuemax")).toBe("210");
      expect(columnVar("thread")).toBe("360px");
      expect(handle("size").getAttribute("aria-valuenow")).toBe("64");
    });
  });

  it("takes another window's change to a different column", async () => {
    await render();
    await press(handle("thread"), { key: "ArrowLeft" });
    await act(async () => {
      localStorage.setItem(ARTIFACT_COLUMN_STORAGE_KEY, JSON.stringify({ thread: 158, size: 100 }));
      window.dispatchEvent(new StorageEvent("storage", { key: ARTIFACT_COLUMN_STORAGE_KEY }));
    });
    expect(handle("size").getAttribute("aria-valuenow")).toBe("100");
    await press(handle("modified"), { key: "ArrowRight" });
    expect(JSON.parse(stored()!)).toEqual({ thread: 158, modified: 88, size: 100 });
  });

  it("follows another list's reset back to empty storage", async () => {
    await act(async () =>
      root.render(
        <>
          <div data-list="a">{library("list")}</div>
          <div data-list="b">{library("list")}</div>
        </>,
      ),
    );
    const handleIn = (list: string, column: string) =>
      container.querySelector<HTMLElement>(
        `[data-list="${list}"] [role="separator"][data-column="${column}"]`,
      )!;
    // The first resize starts from empty storage.
    await press(handleIn("a", "thread"), { key: "ArrowLeft", shiftKey: true });
    expect(JSON.parse(stored()!)).toEqual({ thread: 182 });
    expect(handleIn("b", "thread").getAttribute("aria-valuenow")).toBe("182");
    await press(handleIn("b", "thread"), { key: "Home" });
    expect(stored()).toBeNull();
    expect(handleIn("a", "thread").getAttribute("aria-valuenow")).toBe("150");
    // Another window leaves a corrupt value: both show the default.
    const error = vi.spyOn(console, "error").mockImplementation(() => undefined);
    await act(async () => {
      localStorage.setItem(ARTIFACT_COLUMN_STORAGE_KEY, "abc");
      window.dispatchEvent(new StorageEvent("storage", { key: ARTIFACT_COLUMN_STORAGE_KEY }));
    });
    expect(handleIn("a", "thread").getAttribute("aria-valuenow")).toBe("150");
    error.mockRestore();
  });

  it("drops a refused write's session width once storage moves on", async () => {
    const error = vi.spyOn(console, "error").mockImplementation(() => undefined);
    const setItem = vi.spyOn(Storage.prototype, "setItem").mockImplementationOnce(() => {
      throw new Error("QuotaExceededError");
    });
    await render();
    await press(handle("thread"), { key: "ArrowLeft" });
    expect(handle("thread").getAttribute("aria-valuenow")).toBe("158");
    // Another window writes, then clears: this one follows storage both times.
    await act(async () => {
      localStorage.setItem(ARTIFACT_COLUMN_STORAGE_KEY, JSON.stringify({ size: 100 }));
      window.dispatchEvent(new StorageEvent("storage", { key: ARTIFACT_COLUMN_STORAGE_KEY }));
    });
    expect(handle("thread").getAttribute("aria-valuenow")).toBe("150");
    await act(async () => {
      localStorage.removeItem(ARTIFACT_COLUMN_STORAGE_KEY);
      window.dispatchEvent(new StorageEvent("storage", { key: ARTIFACT_COLUMN_STORAGE_KEY }));
    });
    expect(handle("thread").getAttribute("aria-valuenow")).toBe("150");
    expect(handle("size").getAttribute("aria-valuenow")).toBe("64");
    setItem.mockRestore();
    error.mockRestore();
  });
});
