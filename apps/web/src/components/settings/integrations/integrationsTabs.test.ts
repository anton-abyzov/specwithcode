// @effect-diagnostics-next-line nodeBuiltinImport:off -- a test that reads source files.
import * as NodePath from "node:path";
import * as NodeURL from "node:url";
import {
  createMemoryHistory,
  createRootRoute,
  createRoute,
  createRouter,
} from "@tanstack/react-router";
import { describe, expect, it } from "vite-plus/test";

import { Route as IntegrationsIndexRoute } from "../../../routes/settings.integrations.index";
import { retainSettingsScope, validateSettingsRouteSearch } from "../settingsScopeNavigation";
import {
  INTEGRATIONS_MACHINE_TAB_PATHS,
  INTEGRATIONS_TABS,
  integrationsTabForAnchor,
  integrationsTabPath,
} from "./integrationsTabs";

const SETTINGS_DIR = NodePath.resolve(
  NodePath.dirname(NodeURL.fileURLToPath(import.meta.url)),
  "..",
);

const shippedRedirect = IntegrationsIndexRoute.options.beforeLoad as unknown as (context: {
  readonly location: { readonly hash: string; readonly search: object };
}) => void;

function createIntegrationsRouter(initialEntry: string) {
  const root = createRootRoute();
  const settings = createRoute({
    getParentRoute: () => root,
    path: "settings",
    validateSearch: validateSettingsRouteSearch,
    search: { middlewares: [retainSettingsScope] },
  });
  const integrations = createRoute({ getParentRoute: () => settings, path: "integrations" });
  const index = createRoute({
    getParentRoute: () => integrations,
    path: "/",
    // The shipped redirect, on a tree small enough to load in a unit test.
    beforeLoad: (context) => shippedRedirect(context),
  });
  const tabs = INTEGRATIONS_TABS.map((tab) =>
    createRoute({ getParentRoute: () => integrations, path: tab.id }),
  );
  return createRouter({
    routeTree: root.addChildren([
      settings.addChildren([integrations.addChildren([index, ...tabs])]),
    ]),
    history: createMemoryHistory({ initialEntries: [initialEntry] }),
  });
}

type TestRouter = ReturnType<typeof createIntegrationsRouter>;

/** The test router records a redirect instead of following it. */
async function follow(router: TestRouter) {
  let followed: unknown = null;
  for (let hops = 0; router.state.redirect && router.state.redirect !== followed; hops += 1) {
    if (hops > 3) throw new Error("redirect loop");
    followed = router.state.redirect;
    await router.navigate(router.state.redirect.options);
  }
}

describe("Integrations tabs", () => {
  it("sends the old section anchors to their tabs and anything else to the first", () => {
    expect(integrationsTabForAnchor("#mcp-connections")).toBe("mcp");
    expect(integrationsTabForAnchor("#browser-access")).toBe("access");
    expect(integrationsTabForAnchor("#agent-browser-profile")).toBe("access");
    expect(integrationsTabForAnchor("#devices")).toBe("devices");
    expect(integrationsTabForAnchor("#device-hosts")).toBe("devices");
    expect(integrationsTabForAnchor("#browser")).toBe("preview");
    expect(integrationsTabForAnchor("#browser-default-zoom")).toBe("preview");
    expect(integrationsTabForAnchor("")).toBe("access");
    expect(integrationsTabForAnchor("#no-such-row")).toBe("access");
  });

  it("routes Sharing search results to the selected machine", async () => {
    const router = createIntegrationsRouter("/settings/integrations?machine=mini#sharing");
    await router.load();
    await follow(router);
    expect(router.state.location.pathname).toBe("/settings/integrations/sharing");
    expect(router.state.location.search).toEqual({ machine: "mini" });
    expect(INTEGRATIONS_MACHINE_TAB_PATHS).toContain("/settings/integrations/sharing");
  });
  it("opens the Slack tab for its search rows", () => {
    expect(integrationsTabForAnchor("#slack")).toBe("slack");
    expect(integrationsTabForAnchor("#slack-project-access")).toBe("slack");
    expect(integrationsTabPath("slack")).toBe("/settings/integrations/slack");
    expect(INTEGRATIONS_MACHINE_TAB_PATHS).toContain("/settings/integrations/slack");
  });

  it("redirects an old row link to its tab and keeps the machine and the row", async () => {
    const router = createIntegrationsRouter("/settings/integrations?machine=mini#mcp-connections");
    await router.load();
    await follow(router);
    expect(router.state.location.pathname).toBe("/settings/integrations/mcp");
    expect(router.state.location.search).toEqual({ machine: "mini" });
    expect(router.state.location.hash).toBe("mcp-connections");
  });

  it("moves a settings-search result between tabs without dropping the machine", async () => {
    const router = createIntegrationsRouter("/settings/integrations/mcp?machine=mini");
    await router.load();
    // Settings search still navigates to the page with the row as the hash.
    await router.navigate({
      to: "/settings/integrations",
      hash: "browser-recording-frame-rate",
      replace: true,
    } as never);
    await follow(router);
    expect(router.state.location.pathname).toBe("/settings/integrations/preview");
    expect(router.state.location.search).toEqual({ machine: "mini" });
    expect(router.state.location.hash).toBe("browser-recording-frame-rate");
  });
});
