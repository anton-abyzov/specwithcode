// @vitest-environment jsdom

import {
  createMemoryHistory,
  createRootRoute,
  createRoute,
  createRouter,
  Outlet,
  RouterProvider,
  useNavigate,
} from "@tanstack/react-router";
import { act, useEffect } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vite-plus/test";

import { parseProjectWorkspaceSearch } from "../../../studio/projectPaneThreads";
import { useBoardIncrementRoute } from "../../../studio/useBoardIncrementRoute";
import { useProjectPaneDeepLink } from "../../../studio/useProjectPaneDeepLink";
import { ViewerOverlayRouteGuard } from "../../ViewerOverlayHost";
import { useViewerOverlayStore } from "../../../viewerOverlayStore";
import { useWhiteboardLinkSettled, whiteboardRequestOf } from "./quickWhiteboard";

let root: Root;
beforeEach(() => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  vi.stubGlobal("scrollTo", () => undefined);
  root = createRoot(document.createElement("div"));
});
afterEach(async () => {
  await act(async () => root.unmount());
  useViewerOverlayStore.setState({ active: null });
  vi.unstubAllGlobals();
});

it.each([
  "thread=t1&pane=artifacts",
  "thread=t1&increment=0040-search",
  "thread=t1&pane=board&increment=0040-search",
])(
  "a board opened by a link (%s) stays open and takes its request out of the URL",
  async (rest) => {
    // The panel clears its thread for a tab, as ProjectWorkspaceSurface does.
    function Page() {
      const search = page.useSearch();
      const navigate = useNavigate();
      const showTab = () => {
        if (search.thread)
          void navigate({
            to: ".",
            search: ({ thread: _thread, ...kept }: Record<string, unknown>) => kept,
          } as never);
      };
      useProjectPaneDeepLink(showTab);
      useBoardIncrementRoute({ available: true, shown: false, show: showTab });
      const request = whiteboardRequestOf(search);
      const settled = useWhiteboardLinkSettled(request);
      useEffect(() => {
        if (request === null || !settled) return;
        void navigate({
          to: ".",
          search: ({ new: _new, open: _open, ...kept }: Record<string, unknown>) => kept,
          replace: true,
        } as never);
        useViewerOverlayStore.setState({ active: { key: "board" } as never });
      }, [navigate, request, settled]);
      return null;
    }
    const rootRoute = createRootRoute({
      component: () => (
        <>
          <ViewerOverlayRouteGuard />
          <Outlet />
        </>
      ),
    });
    const page = createRoute({
      getParentRoute: () => rootRoute,
      path: "/projects/$projectKey",
      validateSearch: parseProjectWorkspaceSearch,
      component: Page,
    });
    const router = createRouter({
      routeTree: rootRoute.addChildren([page]),
      history: createMemoryHistory({ initialEntries: [`/projects/a?${rest}&open=a.excalidraw`] }),
    });
    await act(async () => root.render(<RouterProvider router={router as never} />));
    await vi.waitFor(() =>
      expect(router.state.location.search).not.toHaveProperty("open", "a.excalidraw"),
    );
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 50));
    });
    expect(useViewerOverlayStore.getState().active).not.toBeNull();
  },
);
