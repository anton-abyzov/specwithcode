import { scopedThreadKey, scopeThreadRef } from "@specweave-studio/client-runtime/environment";
import { type EnvironmentId, ThreadId } from "@specweave-studio/contracts";
import { assert, beforeEach, describe, it } from "vite-plus/test";

import { useClosedViewStore } from "../closedViewStore";
import {
  closeRestoredPanels,
  modPaneSurfaceId,
  selectThreadRightPanelState,
  type ThreadRightPanelState,
  useRightPanelStore,
  withModPanes,
} from "../rightPanelStore";
import { modPanePlacement, planModPaneSync } from "./ModPaneTab";
import { useModsStore } from "./modsStore";

const ref = scopeThreadRef("env-1" as EnvironmentId, ThreadId.make("thread-A"));
const usage = { mod: "usage-pane", id: "usage", title: "Usage" };
const queue = { mod: "review-queue", id: "queue", title: "Review queue" };
const EMPTY: ThreadRightPanelState = { isOpen: false, activeSurfaceId: null, surfaces: [] };
const ids = (state: ThreadRightPanelState) => state.surfaces.map((surface) => surface.id);
const panel = () => selectThreadRightPanelState(useRightPanelStore.getState().byThreadKey, ref);

beforeEach(() => {
  useClosedViewStore.setState({ entries: [] });
  useRightPanelStore.setState({
    byThreadKey: {},
    threadPanelVisibilityByThreadKey: {},
    userActionRevisionByThreadKey: {},
    closeRevisionByThreadKey: {},
  });
  useModsStore.setState({ panes: [], commands: [], channels: {} });
});

describe("mod pane placement", () => {
  it("is a tab beside an open thread, and the dialog on a narrow window or with no thread", () => {
    assert.deepEqual(modPanePlacement({ threadRef: ref, narrow: false }), {
      kind: "tab",
      threadRef: ref,
    });
    assert.deepEqual(modPanePlacement({ threadRef: ref, narrow: true }), { kind: "dialog" });
    assert.deepEqual(modPanePlacement({ threadRef: null, narrow: false }), { kind: "dialog" });
  });
});

describe("withModPanes", () => {
  it("opens the panel on a pane to reveal, beside the tabs already there", () => {
    const start: ThreadRightPanelState = {
      isOpen: false,
      activeSurfaceId: "diff",
      surfaces: [{ id: "diff", kind: "diff" }],
    };
    const next = withModPanes(start, [usage], modPaneSurfaceId(usage));
    assert.deepEqual(ids(next), ["diff", modPaneSurfaceId(usage)]);
    assert.isTrue(next.isOpen);
    assert.equal(next.activeSurfaceId, modPaneSurfaceId(usage));
  });

  it("adds a pane without opening the panel or taking the selection when nothing is revealed", () => {
    const start: ThreadRightPanelState = {
      isOpen: false,
      activeSurfaceId: "diff",
      surfaces: [{ id: "diff", kind: "diff" }],
    };
    const next = withModPanes(start, [usage], null);
    assert.deepEqual(ids(next), ["diff", modPaneSurfaceId(usage)]);
    assert.isFalse(next.isOpen);
    assert.equal(next.activeSurfaceId, "diff");
  });

  it("drops the tab of a pane that is gone, follows a new title and returns the same state when nothing changed", () => {
    const both = withModPanes(EMPTY, [usage, queue], modPaneSurfaceId(queue));
    assert.strictEqual(withModPanes(both, [usage, queue], null), both);

    const renamed = withModPanes(both, [{ ...usage, title: "Usage today" }, queue], null);
    const surface = renamed.surfaces.find((entry) => entry.id === modPaneSurfaceId(usage));
    assert.equal(surface?.kind === "mod-pane" ? surface.title : null, "Usage today");

    // The selected pane's mod stopped: the selection moves to a tab that is left.
    const left = withModPanes(both, [usage], null);
    assert.deepEqual(ids(left), [modPaneSurfaceId(usage)]);
    assert.equal(left.activeSurfaceId, modPaneSurfaceId(usage));
    // The last tab going away closes the panel instead of leaving it open and empty.
    const none = withModPanes(left, [], null);
    assert.deepEqual(ids(none), []);
    assert.isFalse(none.isOpen);
    assert.isNull(none.activeSurfaceId);
  });
});

describe("mod pane tabs in the store", () => {
  it("syncs as an automatic update: it never counts as the person's panel choice", () => {
    const store = useRightPanelStore.getState();
    store.syncModPanes(ref, [usage], modPaneSurfaceId(usage));
    assert.deepEqual(ids(panel()), [modPaneSurfaceId(usage)]);
    assert.isTrue(panel().isOpen);
    assert.equal(useRightPanelStore.getState().getUserActionRevision(ref), 0);
  });

  it("is never saved and never offered for reopening", () => {
    const store = useRightPanelStore.getState();
    store.open(ref, "diff");
    store.syncModPanes(ref, [usage], modPaneSurfaceId(usage));
    const saved = closeRestoredPanels(useRightPanelStore.getState().byThreadKey);
    assert.deepEqual(saved[scopedThreadKey(ref)]?.surfaces, [{ id: "diff", kind: "diff" }]);
    assert.isNull(saved[scopedThreadKey(ref)]?.activeSurfaceId);

    useRightPanelStore.getState().closeSurface(ref, modPaneSurfaceId(usage));
    assert.deepEqual(useClosedViewStore.getState().entries, []);
  });

  it("reveals a pane the person asked for as their own choice", () => {
    useRightPanelStore.getState().revealModPane(ref, usage);
    assert.equal(panel().activeSurfaceId, modPaneSurfaceId(usage));
    assert.isTrue(panel().isOpen);
    assert.equal(useRightPanelStore.getState().getUserActionRevision(ref), 1);
  });
});

describe("planModPaneSync", () => {
  const set = (...values: string[]) => new Set(values);
  const usageId = modPaneSurfaceId(usage);
  const queueId = modPaneSurfaceId(queue);

  it("opens the panel on a pane no thread has shown yet", () => {
    assert.deepEqual(
      planModPaneSync({ panes: [usage], surfaceIds: set(), given: set(), seen: set() }),
      { closed: [], keep: [usage], revealId: usageId, seen: set(usageId) },
    );
  });

  it("brings panes along to another thread without opening anything", () => {
    assert.deepEqual(
      planModPaneSync({
        panes: [usage, queue],
        surfaceIds: set(),
        given: set(),
        seen: set(usageId, queueId),
      }),
      { closed: [], keep: [usage, queue], revealId: null, seen: set(usageId, queueId) },
    );
  });

  it("closes the pane whose tab the person closed, and keeps the rest", () => {
    assert.deepEqual(
      planModPaneSync({
        panes: [usage, queue],
        surfaceIds: set(queueId),
        given: set(usageId, queueId),
        seen: set(usageId, queueId),
      }),
      { closed: [usage], keep: [queue], revealId: null, seen: set(queueId) },
    );
  });

  it("opens the panel again for a pane that closed and came back", () => {
    // Shown once, then gone: its tab was closed, or its mod restarted after an edit.
    const shown = planModPaneSync({ panes: [usage], surfaceIds: set(), given: set(), seen: set() });
    const gone = planModPaneSync({
      panes: [],
      surfaceIds: set(),
      given: set(usageId),
      seen: shown.seen,
    });
    assert.deepEqual([...gone.seen], []);
    const back = planModPaneSync({
      panes: [usage],
      surfaceIds: set(),
      given: set(),
      seen: gone.seen,
    });
    assert.equal(back.revealId, usageId);
  });
});

describe("raisePane", () => {
  it("puts a pane last, where the dialog shows it", () => {
    const store = useModsStore.getState();
    store.openPane("usage-pane", "usage", "Usage");
    store.openPane("review-queue", "queue", "Review queue");
    useModsStore.getState().raisePane("usage-pane", "usage");
    assert.deepEqual(
      useModsStore.getState().panes.map((pane) => pane.id),
      ["queue", "usage"],
    );
  });
});
