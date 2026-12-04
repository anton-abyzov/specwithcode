import { scopedThreadKey, scopeThreadRef } from "@specweave-studio/client-runtime/environment";
import { type EnvironmentId, ThreadId } from "@specweave-studio/contracts";
import { HTML_RENDER_MAX_HEIGHT } from "@specweave-studio/shared/htmlRender";
import { beforeEach, describe, expect, it } from "vite-plus/test";

import { useClosedViewStore } from "./closedViewStore";
import {
  isMissingPageError,
  PINNED_PAGE_MISSING_TEXT,
  pageSurface,
  pageSurfaceId,
  pinnedPageState,
  restorePageSurface,
} from "./pinnedPages";
import { reopenClosedView } from "./reopenClosedView";
import { selectThreadRightPanelState, useRightPanelStore } from "./rightPanelStore";

const ref = scopeThreadRef("env-1" as EnvironmentId, ThreadId.make("thread-A"));
const key = scopedThreadKey(ref);
const report = {
  attachmentId: "thread-a-1b2c3d4e-5f60-4a7b-8c9d-0e1f2a3b4c5d-html",
  title: "Release report",
  height: 640,
};
const other = {
  attachmentId: "thread-a-9f8e7d6c-5b4a-4392-8170-6f5e4d3c2b1a-html",
  title: "Speed comparison",
  height: 400,
};

const panel = () => selectThreadRightPanelState(useRightPanelStore.getState().byThreadKey, ref);

beforeEach(() => {
  useClosedViewStore.setState({ entries: [] });
  useRightPanelStore.setState({
    byThreadKey: {},
    threadPanelVisibilityByThreadKey: {},
    userActionRevisionByThreadKey: {},
    closeRevisionByThreadKey: {},
  });
});

async function reload(saved: unknown) {
  const values = new Map([["studio:right-panel-state:v2", JSON.stringify(saved)]]);
  const persist = useRightPanelStore.persist;
  const options = persist.getOptions();
  persist.setOptions({
    storage: {
      getItem: (name) => {
        const value = values.get(name);
        return value === undefined ? null : JSON.parse(value);
      },
      setItem: (name, value) => {
        values.set(name, JSON.stringify(value));
      },
      removeItem: (name) => {
        values.delete(name);
      },
    },
  });
  try {
    await persist.rehydrate();
  } finally {
    persist.setOptions({ storage: options.storage });
  }
}

/** What the store writes to storage, as a restart would read it. */
const savedState = () => ({
  version: useRightPanelStore.persist.getOptions().version,
  state: useRightPanelStore.persist.getOptions().partialize!(useRightPanelStore.getState()),
});

describe("pinned pages", () => {
  it("pins a page as a tab titled with the page title and selects it", () => {
    useRightPanelStore.getState().openPage(ref, report);

    expect(panel()).toEqual({
      isOpen: true,
      activeSurfaceId: pageSurfaceId(report.attachmentId),
      surfaces: [
        {
          id: `page:${report.attachmentId}`,
          kind: "page",
          threadId: "thread-A",
          reference: report,
        },
      ],
    });
  });

  it("focuses the existing tab when the same page is pinned again", () => {
    const store = useRightPanelStore.getState();
    store.openPage(ref, report);
    store.openPage(ref, other);
    store.openPage(ref, { ...report, title: "Release report (again)" });

    expect(panel().surfaces.map((surface) => surface.id)).toEqual([
      pageSurfaceId(report.attachmentId),
      pageSurfaceId(other.attachmentId),
    ]);
    expect(panel().activeSurfaceId).toBe(pageSurfaceId(report.attachmentId));
  });

  it("unpins with the tab's close button and can reopen it from closed tabs", async () => {
    const store = useRightPanelStore.getState();
    store.openPage(ref, report);
    store.closeSurface(ref, pageSurfaceId(report.attachmentId));
    expect(panel().surfaces).toEqual([]);

    const [closed] = useClosedViewStore.getState().entries;
    expect(closed).toBeDefined();
    await reopenClosedView(closed!, {
      workspaceAvailable: true,
      openPreview: () => {
        throw new Error("a page tab opens no browser");
      },
    } as never);
    expect(panel().surfaces.map((surface) => surface.id)).toEqual([
      pageSurfaceId(report.attachmentId),
    ]);
  });

  it("keeps the tab after a restart; the panel comes back closed with the tab inside", async () => {
    useRightPanelStore.getState().openPage(ref, report);
    const saved = savedState();
    useRightPanelStore.setState({ byThreadKey: {} });

    await reload(saved);

    expect(panel()).toEqual({
      isOpen: false,
      activeSurfaceId: pageSurfaceId(report.attachmentId),
      surfaces: [pageSurface("thread-A", report)],
    });
    useRightPanelStore.getState().show(ref);
    expect(panel().isOpen).toBe(true);
  });

  it("drops a damaged saved page tab and keeps the others", async () => {
    const good = pageSurface("thread-A", report)!;
    await reload({
      version: useRightPanelStore.persist.getOptions().version,
      state: {
        byThreadKey: {
          [key]: {
            isOpen: false,
            activeSurfaceId: good.id,
            surfaces: [
              good,
              {
                id: "page:../../etc/passwd",
                kind: "page",
                threadId: "thread-A",
                reference: { attachmentId: "../../etc/passwd", title: "x" },
              },
              {
                id: "page:other",
                kind: "page",
                threadId: "thread-A",
                reference: { attachmentId: "mismatch.html", title: "x" },
              },
              {
                id: "page:x-html",
                kind: "page",
                reference: { attachmentId: "x-html", title: "x" },
              },
              { id: "diff", kind: "diff" },
            ],
          },
        },
        threadPanelVisibilityByThreadKey: {},
      },
    });

    expect(panel().surfaces).toEqual([good, { id: "diff", kind: "diff" }]);
  });

  it("refuses references that cannot name an attachment and bounds the rest", () => {
    expect(pageSurface("thread-A", { attachmentId: "../secret", title: "x" })).toBeNull();
    expect(pageSurface("thread-A", { attachmentId: "a/b-html", title: "x" })).toBeNull();
    expect(pageSurface("thread-A", { attachmentId: "report.html", title: "x" })).toBeNull();
    expect(pageSurface("", report)).toBeNull();
    expect(
      pageSurface("thread-A", { attachmentId: report.attachmentId, title: "   ", height: 99_999 })
        ?.reference,
    ).toEqual({ attachmentId: report.attachmentId, title: "Page", height: HTML_RENDER_MAX_HEIGHT });

    useRightPanelStore.getState().openPage(ref, { attachmentId: "../secret", title: "x" });
    expect(panel().surfaces).toEqual([]);
  });

  it("rebuilds a restored surface field by field, without extra fields", () => {
    const restored = restorePageSurface(
      {
        ...pageSurface("thread-A", report),
        sandbox: "allow-same-origin",
        reference: { ...report, stage: true, url: "https://example.com" },
      },
      "thread-A",
    );
    expect(restored).toEqual(pageSurface("thread-A", report));
  });

  it("calls a page missing only when the server says its attachment is gone", () => {
    expect(pinnedPageState({ src: null, failed: false })).toBe("loading");
    expect(pinnedPageState({ src: "https://host/asset", failed: false })).toBe("ready");
    // A failed link is asked for once more before anything is said.
    expect(pinnedPageState({ src: null, failed: true })).toBe("checking");
    expect(
      pinnedPageState({
        src: null,
        failed: true,
        check: { error: { _tag: "AssetAttachmentNotFoundError" } },
      }),
    ).toBe("missing");
    // No connection yet, no file access, or anything else: the page stays, with a retry.
    for (const error of [{ _tag: "EnvironmentConnectionError" }, new Error("offline"), "no link"]) {
      expect(pinnedPageState({ src: null, failed: true, check: { error } })).toBe("unavailable");
    }
    expect(isMissingPageError({ _tag: "AssetAttachmentNotFoundError" })).toBe(true);
    expect(isMissingPageError(null)).toBe(false);
    expect(PINNED_PAGE_MISSING_TEXT).toBe("This page is no longer available");
  });
});
