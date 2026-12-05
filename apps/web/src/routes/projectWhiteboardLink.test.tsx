// @vitest-environment jsdom
import {
  createMemoryHistory,
  createRootRoute,
  createRouter,
  Outlet,
  RouterProvider,
} from "@tanstack/react-router";
import { act, useEffect, type ComponentType } from "react";
import { beforeEach, describe, expect, it, vi } from "vite-plus/test";

// The real project route, page, panel and viewer guard, with the URL moving.
import { container, root, shell, state } from "../components/studio/ProjectWorkspace.test-fixtures";
import { ViewerOverlayRouteGuard } from "../components/ViewerOverlayRouteGuard";
import { useViewerOverlayStore } from "../viewerOverlayStore";
import { Route } from "./projects.$projectKey";

vi.mock("../studio/hiddenAideRoute", () => ({ useHiddenAideRoute: () => false }));
vi.mock("../studio/chatsProjectRoute", () => ({ useChatsProjectRoute: () => "project" }));
vi.mock("../components/studio/shell/BoardPane", () => ({ BoardPane: () => <p>Board pane</p> }));
vi.mock("../components/studio/shell/ArtifactsPane", async (importOriginal) => ({
  ...(await importOriginal<object>()),
  ArtifactsPane: () => null,
}));
vi.mock("../components/studio/shell/LibraryFileViewer", () => ({
  LibraryFileViewer: function Viewer({ path }: { path: string }) {
    useEffect(() => {
      useViewerOverlayStore.setState({ active: { key: path } as never });
    }, [path]);
    return null;
  },
}));

const library = {
  workspaceRoot: "/scratch/atlas",
  outputs: [],
  reports: [],
  knowledge: [],
  files: [],
};

beforeEach(async () => {
  state.realRouter = true;
  state.libraryPending = true;
  state.specweave = { increments: [] };
  state.shells = [shell("coord"), shell("worker")];
  useViewerOverlayStore.setState({ active: null });
  const component = (
    Route as unknown as { options: { component: { preload?: () => Promise<unknown> } } }
  ).options.component;
  await component.preload?.();
});

async function open(href: string) {
  const rootRoute = createRootRoute({
    component: () => (
      <>
        <ViewerOverlayRouteGuard />
        <Outlet />
      </>
    ),
  });
  const page = (Route as any).update({
    id: "/projects/$projectKey",
    path: "/projects/$projectKey",
    getParentRoute: () => rootRoute,
  });
  const router = createRouter({
    routeTree: rootRoute.addChildren([page]),
    context: { authGateState: { status: "authenticated" } } as never,
    history: createMemoryHistory({ initialEntries: [href] }),
  });
  const render = () =>
    act(async () => {
      const Provider = RouterProvider as ComponentType<{ router: unknown }>;
      root.render(<Provider router={router} />);
      await new Promise((resolve) => setTimeout(resolve, 50));
    });
  await render();
  return {
    router,
    /** The Library answers once the page has settled. */
    load: async () => {
      state.library = library;
      state.libraryPending = false;
      await act(async () => {
        for (const listener of state.libraryListeners) listener();
        await new Promise((resolve) => setTimeout(resolve, 50));
      });
    },
  };
}

describe("a whiteboard link", () => {
  it.each([
    "thread=worker&increment=0040-search",
    "thread=worker&pane=artifacts",
    "thread=worker&pane=board&increment=0040-search",
    "thread=missing&increment=0040-search",
    "thread=worker",
  ])("opens its board and leaves it open (%s)", async (rest) => {
    const { router, load } = await open(`/projects/atlas?${rest}&open=a.excalidraw`);
    expect(router.state.location.search).toHaveProperty("open", "a.excalidraw");
    await load();
    expect(router.state.location.search).not.toHaveProperty("open");
    expect(useViewerOverlayStore.getState().active).toMatchObject({ key: "a.excalidraw" });
    expect(container.textContent).not.toBe("");
  });

  it.each(["open=true", "open=3", "open=..%2Fa.excalidraw", "new=true"])(
    "with a malformed request (%s) opens nothing and does not break the page",
    async (request) => {
      const { router, load } = await open(`/projects/atlas?thread=worker&${request}`);
      await load();
      expect(useViewerOverlayStore.getState().active).toBeNull();
      expect(container.textContent).not.toMatch(/went wrong|is not a function/i);
      expect(router.state.location.search).toHaveProperty("thread", "worker");
      expect(container.querySelector(".project-surface, [data-project-pane]")).not.toBeNull();
    },
  );
});
