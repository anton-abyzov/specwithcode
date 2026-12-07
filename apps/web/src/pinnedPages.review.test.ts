// Review fixes for 1626 T-04 (Gemini 4 Neon, PR #1247 at 5c6a1fc5f): findings 2, 3 and 5.
import { scopedThreadKey, scopeThreadRef } from "@specweave-studio/client-runtime/environment";
import { type EnvironmentId, ThreadId } from "@specweave-studio/contracts";
import { beforeEach, describe, expect, it } from "vite-plus/test";

import { type ClosedViewEntry, useClosedViewStore } from "./closedViewStore";
import { pageSurface, pageSurfaceId, pinnedPageState, restorePageSurface } from "./pinnedPages";
import { reopenClosedView } from "./reopenClosedView";
import {
  closeRestoredPanels,
  selectThreadRightPanelState,
  useRightPanelStore,
} from "./rightPanelStore";

const ref = scopeThreadRef("env-1" as EnvironmentId, ThreadId.make("thread-A"));
const PAGE_ID = "thread-a-1b2c3d4e-5f60-4a7b-8c9d-0e1f2a3b4c5d-html";
const report = { attachmentId: PAGE_ID, title: "Release report", height: 640 };
const NOT_FOUND = { _tag: "AssetAttachmentNotFoundError" };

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

async function reloadClosedViews(entries: unknown[]) {
  const values = new Map([
    ["studio:closed-views:v2", JSON.stringify({ version: 2, state: { entries } })],
  ]);
  const persist = useClosedViewStore.persist;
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

const pageEntry = (id: string, surface: unknown) => ({
  id,
  kind: "panel-tab",
  threadRef: ref,
  surface,
});

describe("finding 5: only this thread's html attachments", () => {
  it("accepts only `<thread segment>-<uuid>-html` ids", () => {
    expect(pageSurface("thread-A", report)).not.toBeNull();
    // An image or other file attachment of the same thread: no `-html` suffix.
    expect(
      pageSurface("thread-A", {
        ...report,
        attachmentId: "thread-a-1b2c3d4e-5f60-4a7b-8c9d-0e1f2a3b4c5d",
      }),
    ).toBeNull();
    expect(
      pageSurface("thread-A", {
        ...report,
        attachmentId: "thread-a-1b2c3d4e-5f60-4a7b-8c9d-0e1f2a3b4c5d-png",
      }),
    ).toBeNull();
    expect(pageSurface("thread-A", { ...report, attachmentId: "ok-html" })).toBeNull();
  });

  it("refuses another thread's page saved under this thread", () => {
    const threadB = "thread-b-1b2c3d4e-5f60-4a7b-8c9d-0e1f2a3b4c5d-html";
    expect(pageSurface("thread-A", { ...report, attachmentId: threadB })).toBeNull();
    expect(
      restorePageSurface(
        {
          id: pageSurfaceId(threadB),
          kind: "page",
          threadId: "thread-A",
          reference: { ...report, attachmentId: threadB },
        },
        "thread-A",
      ),
    ).toBeNull();
  });

  it("uses the server's segment for unusual thread ids", () => {
    const id = "Thread.With Spaces_9";
    const attachmentId = "thread-with-spaces_9-1b2c3d4e-5f60-4a7b-8c9d-0e1f2a3b4c5d-html";
    expect(pageSurface(id, { ...report, attachmentId })).not.toBeNull();
  });
});

describe("finding 2: closed page tabs are validated on every load", () => {
  it("drops a damaged version-2 page entry and strips unknown fields from a good one", async () => {
    await reloadClosedViews([
      pageEntry("bad-no-reference", { id: `page:${PAGE_ID}`, kind: "page", threadId: "thread-A" }),
      pageEntry("bad-string-reference", {
        id: `page:${PAGE_ID}`,
        kind: "page",
        threadId: "thread-A",
        reference: "x",
      }),
      pageEntry("good", {
        ...pageSurface("thread-A", report),
        sandbox: "allow-same-origin",
        reference: { ...report, stage: true },
      }),
    ]);

    const entries = useClosedViewStore.getState().entries;
    expect(entries.map((entry) => entry.id)).toEqual(["good"]);
    expect((entries[0] as Extract<ClosedViewEntry, { kind: "panel-tab" }>).surface).toEqual(
      pageSurface("thread-A", report),
    );
  });

  it("reopen refuses an invalid page reference, removes the entry and never throws", async () => {
    useClosedViewStore.setState({
      entries: [
        pageEntry("broken", {
          id: `page:${PAGE_ID}`,
          kind: "page",
          threadId: "thread-A",
        }) as ClosedViewEntry,
      ],
    });
    const [entry] = useClosedViewStore.getState().entries;
    await expect(
      reopenClosedView(entry!, { workspaceAvailable: true, openPreview: (() => {}) as never }),
    ).resolves.toBe(false);
    expect(useClosedViewStore.getState().entries).toEqual([]);
    expect(panel().surfaces).toEqual([]);
  });

  it("openPage ignores a reference that is not an object", () => {
    expect(() => useRightPanelStore.getState().openPage(ref, null as never)).not.toThrow();
    expect(pageSurface("thread-A", undefined as never)).toBeNull();
    expect(panel().surfaces).toEqual([]);
  });
});

describe("finding 3: a cached link to a deleted page", () => {
  it("says missing when the mount check finds the attachment gone, even with a cached link", () => {
    expect(
      pinnedPageState({
        src: "https://host/asset",
        failed: false,
        check: { error: NOT_FOUND },
      }),
    ).toBe("missing");
  });

  it("shows the page while the check runs or after it finds the page", () => {
    expect(pinnedPageState({ src: "https://host/asset", failed: false })).toBe("ready");
    expect(
      pinnedPageState({ src: "https://host/asset", failed: false, check: { url: "https://x" } }),
    ).toBe("ready");
  });

  it("uses the check's link when the cached link failed but the page exists", () => {
    expect(pinnedPageState({ src: null, failed: true, check: { url: "https://host/fresh" } })).toBe(
      "ready",
    );
  });

  it("keeps a page that cannot be reached right now", () => {
    expect(
      pinnedPageState({
        src: null,
        failed: true,
        check: { error: { _tag: "EnvironmentConnectionError" } },
      }),
    ).toBe("unavailable");
    expect(pinnedPageState({ src: null, failed: true })).toBe("checking");
  });
});

// Review 6 finding 2: a page tab comes back only into the thread it was saved for.
describe("restored page tabs belong to the owning thread", () => {
  const savedForA = () => pageSurface("thread-A", report)!;

  it("restorePageSurface refuses a page saved for another thread", () => {
    expect(restorePageSurface(savedForA(), "thread-A")).toEqual(savedForA());
    expect(restorePageSurface(savedForA(), "thread-B")).toBeNull();
  });

  it("the right panel drops a page tab saved under another thread's panel", () => {
    const refB = scopeThreadRef("env-1" as EnvironmentId, ThreadId.make("thread-B"));
    const restored = closeRestoredPanels({
      [scopedThreadKey(refB)]: {
        isOpen: true,
        activeSurfaceId: savedForA().id,
        surfaces: [savedForA(), { id: "diff", kind: "diff" }],
      },
      [scopedThreadKey(ref)]: { isOpen: true, activeSurfaceId: null, surfaces: [savedForA()] },
    });
    expect(restored[scopedThreadKey(refB)]?.surfaces).toEqual([{ id: "diff", kind: "diff" }]);
    expect(restored[scopedThreadKey(ref)]?.surfaces).toEqual([savedForA()]);
  });

  it("closed-tab history drops a page entry whose thread is not the page's", async () => {
    const refB = scopeThreadRef("env-1" as EnvironmentId, ThreadId.make("thread-B"));
    await reloadClosedViews([
      { id: "foreign", kind: "panel-tab", threadRef: refB, surface: savedForA() },
      pageEntry("own", savedForA()),
    ]);
    expect(useClosedViewStore.getState().entries.map((entry) => entry.id)).toEqual(["own"]);
  });

  it("reopen refuses a page entry whose thread is not the page's", async () => {
    const refB = scopeThreadRef("env-1" as EnvironmentId, ThreadId.make("thread-B"));
    useClosedViewStore.setState({
      entries: [{ id: "foreign", kind: "panel-tab", threadRef: refB, surface: savedForA() }],
    });
    const [entry] = useClosedViewStore.getState().entries;
    await expect(
      reopenClosedView(entry!, { workspaceAvailable: true, openPreview: (() => {}) as never }),
    ).resolves.toBe(false);
    expect(useClosedViewStore.getState().entries).toEqual([]);
    expect(
      selectThreadRightPanelState(useRightPanelStore.getState().byThreadKey, refB).surfaces,
    ).toEqual([]);
  });
});
