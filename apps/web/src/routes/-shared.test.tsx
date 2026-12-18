// @vitest-environment jsdom
import {
  createMemoryHistory,
  createRootRoute,
  createRoute,
  createRouter,
  RouterProvider,
} from "@tanstack/react-router";
import { act, type ReactNode } from "react";
import { createRoot } from "react-dom/client";
import { expect, it, vi } from "vite-plus/test";
import { Route } from "./shared";
vi.spyOn(window, "scrollTo").mockImplementation(() => {});
const viewer = vi.hoisted(() => vi.fn(() => null));
vi.mock("../components/shareBundles/BundleViewer", () => ({ BundleViewer: viewer }));
vi.mock("../components/ui/sidebar", () => ({
  SidebarInset: ({ children }: { children: ReactNode }) => <main>{children}</main>,
}));
vi.mock("../env", () => ({ isElectron: false }));
(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
const id = "a".repeat(32);
const fallback = "/settings/integrations/sharing";
async function visit(address: string) {
  viewer.mockClear();
  const root = createRootRoute();
  const shared = createRoute({
    getParentRoute: () => root,
    path: "shared",
    validateSearch: Route.options.validateSearch!,
    beforeLoad: Route.options.beforeLoad as unknown as (context: { search: object }) => void,
    component: Route.options.component!,
  });
  const settings = createRoute({
    getParentRoute: () => root,
    path: fallback,
    component: () => null,
  });
  const history = createMemoryHistory({ initialEntries: [address] });
  const router = createRouter({ routeTree: root.addChildren([shared, settings]), history });
  const node = createRoot(document.createElement("div"));
  await act(async () => {
    node.render(<RouterProvider router={router} />);
    await router.load();
  });
  await act(async () => {
    await router.load();
  });
  const result = {
    path: router.state.location.pathname,
    length: history.length,
    status: router.state.matches.at(-1)?.status,
    props: viewer.mock.calls.map((args) => Array.from(args)[0]),
  };
  await act(async () => node.unmount());
  return result;
}
it.each([
  "",
  "?machine=local",
  "?bundle=" + id,
  "?machine=local&bundle=bad",
  "?machine=%20&bundle=" + id,
])("replaces invalid search %s without rendering the viewer", async (search) => {
  expect(await visit("/shared" + search)).toEqual({
    path: fallback,
    length: 1,
    status: "success",
    props: [],
  });
});
it("passes only the machine and bundle on load and reload", async () => {
  const address = "/shared?machine=local&bundle=" + id + "&scripts=true&runScripts=true";
  for (let load = 0; load < 2; load++) {
    const result = await visit(address);
    expect(result.path).toBe("/shared");
    expect(result.status).toBe("success");
    expect(result.props.length).toBeGreaterThan(0);
    for (const props of result.props) expect(props).toEqual({ environmentId: "local", id });
  }
});
