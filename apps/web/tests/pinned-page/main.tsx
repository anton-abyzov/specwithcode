import { createRoot } from "react-dom/client";
import {
  createMemoryHistory,
  createRootRoute,
  createRouter,
  RouterProvider,
} from "@tanstack/react-router";
import { HtmlRenderFrame } from "../../src/components/chat/HtmlRenderFrame";
import { PinnedPageTab } from "../../src/components/chat/PinnedPageTab";
import { RightPanelTabs } from "../../src/components/RightPanelTabs";
import { ViewerOverlayHost } from "../../src/components/ViewerOverlayHost";
import { AnchoredToastProvider, ToastProvider } from "../../src/components/ui/toast";
import { useClosedViewStore } from "../../src/closedViewStore";
import { selectThreadRightPanelState, useRightPanelStore } from "../../src/rightPanelStore";
import "./fixture.css";

// The transcript with two published pages beside the thread's real right panel.
// `?theme=dark` for the dark theme. The panel store saves to this page's
// localStorage, so a reload stands in for an app restart.
const search = new URLSearchParams(location.search);
// `?damaged=1`: before the stores load, save a damaged page tab and a damaged closed tab, as a
// hand-edited or older profile might hold. Both must be dropped on load, never thrown on.
if (search.has("damaged")) {
  const bad = { id: "page:x", kind: "page", threadId: "fixture-thread", reference: "x" };
  localStorage.setItem(
    "studio:right-panel-state:v2",
    JSON.stringify({
      version: 15,
      state: {
        byThreadKey: {
          "fixture:fixture-thread": { isOpen: false, activeSurfaceId: "page:x", surfaces: [bad] },
        },
        threadPanelVisibilityByThreadKey: {},
      },
    }),
  );
  localStorage.setItem(
    "studio:closed-views:v2",
    JSON.stringify({
      version: 2,
      state: {
        entries: [
          {
            id: "bad",
            kind: "panel-tab",
            threadRef: { environmentId: "fixture", threadId: "fixture-thread" },
            surface: { id: "page:x", kind: "page", threadId: "fixture-thread" },
          },
        ],
      },
    }),
  );
}
document.documentElement.classList.toggle("dark", search.get("theme") === "dark");
const threadRef = { environmentId: "fixture", threadId: "fixture-thread" } as never;
const PAGES = [
  {
    attachmentId: "fixture-thread-3f6a1c2e-9b7d-4e21-8a55-0c4d2e7f9a10-html",
    title: "Season setup and registration",
    height: 1500,
  },
  {
    attachmentId: "fixture-thread-0a0e0000-0000-4000-8000-00000000901e-html",
    title: "Old draft",
    height: 600,
  },
  {
    attachmentId: "fixture-thread-0ff11000-0000-4000-8000-0000000000ff-html",
    title: "Weekly numbers",
    height: 600,
  },
  {
    attachmentId: "fixture-thread-de1e7ed0-0000-4000-8000-000000000de1-html",
    title: "Deleted notes",
    height: 600,
  },
  {
    attachmentId: "fixture-thread-57a9e000-0000-4000-8000-0000000057a9-html",
    title: "Launch deck",
    height: 600,
    stage: true as const,
  },
];

function Panel() {
  const panel = useRightPanelStore((state) =>
    selectThreadRightPanelState(state.byThreadKey, threadRef),
  );
  const active = panel.surfaces.find((surface) => surface.id === panel.activeSurfaceId);
  if (!panel.isOpen || !active) return null;
  return (
    <div style={{ flex: "none" }} className="flex min-h-0 border-s border-border">
      <RightPanelTabs
        mode="inline"
        open
        keybindings={[] as never}
        getShortcutContext={() => ({}) as never}
        surfaces={panel.surfaces}
        environmentId={"fixture" as never}
        activeSurfaceId={active.id}
        pendingSurfaceIds={new Set()}
        previewSessions={{}}
        desktopByTabId={{}}
        terminalLabelsById={new Map()}
        onActivate={(surface) =>
          useRightPanelStore.getState().activateSurface(threadRef, surface.id)
        }
        onCloseSurface={(surface) =>
          useRightPanelStore.getState().closeSurface(threadRef, surface.id)
        }
        onCloseOtherSurfaces={() => {}}
        onCloseSurfacesToRight={() => {}}
        onCloseAllSurfaces={() => useRightPanelStore.getState().closeAllSurfaces(threadRef)}
        onCopyFilePath={() => {}}
        onAddBrowser={() => {}}
        onAddBrowserInProfile={() => {}}
        onAddTerminal={() => {}}
        onAddDiff={() => {}}
        onAddFiles={() => {}}
        onAddPullRequest={() => {}}
        onAddPullRequests={() => {}}
        onAddDevice={() => {}}
        browserAvailable={false}
        terminalAvailable={false}
        diffAvailable={false}
        filesAvailable={false}
        pullRequestAvailable={false}
        pullRequestsAvailable={false}
        deviceAvailable={false}
      >
        {active.kind === "page" ? (
          <PinnedPageTab
            key={active.id}
            environmentId={"fixture" as never}
            surface={active}
            threadRef={threadRef}
            onClose={() => useRightPanelStore.getState().closeSurface(threadRef, active.id)}
          />
        ) : null}
      </RightPanelTabs>
    </div>
  );
}

function Root() {
  return (
    <ToastProvider>
      <AnchoredToastProvider>
        <div className="flex h-screen min-h-0">
          <main className="min-w-0 flex-1 overflow-auto" style={{ padding: "32px 28px" }}>
            <p style={{ marginBottom: 20, color: "var(--muted-foreground)" }}>
              Season setup · Conversation
            </p>
            {PAGES.map((page) => (
              <div key={page.attachmentId} style={{ marginBottom: 24 }}>
                <HtmlRenderFrame
                  environmentId={"fixture" as never}
                  htmlRender={page}
                  threadRef={threadRef}
                />
              </div>
            ))}
          </main>
          <Panel />
        </div>
        <ViewerOverlayHost />
      </AnchoredToastProvider>
    </ToastProvider>
  );
}

const router = createRouter({
  routeTree: createRootRoute({ component: Root }),
  history: createMemoryHistory({ initialEntries: ["/"] }),
});
Object.assign(window, {
  showPanel: () => useRightPanelStore.getState().show(threadRef),
  panelState: () =>
    selectThreadRightPanelState(useRightPanelStore.getState().byThreadKey, threadRef),
  closedViews: () => useClosedViewStore.getState().entries,
});
createRoot(document.getElementById("root")!).render(<RouterProvider router={router} />);
