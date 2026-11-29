import {
  createMemoryHistory,
  createRootRoute,
  createRoute,
  createRouter,
  Outlet,
  RouterProvider,
} from "@tanstack/react-router";
import { StrictMode } from "react";
import type * as React from "react";
import { createRoot } from "react-dom/client";

import { IntegrationsSettingsPanel } from "../../src/components/settings/IntegrationsSettings";
import { AgentAccessTab } from "../../src/components/settings/integrations/AgentAccessTab";
import { DevicesTab } from "../../src/components/settings/integrations/DevicesTab";
import {
  INTEGRATIONS_TABS,
  type IntegrationsTabId,
} from "../../src/components/settings/integrations/integrationsTabs";
import { McpServersTab } from "../../src/components/settings/integrations/McpServersTab";
import { PreviewRecordingTab } from "../../src/components/settings/integrations/PreviewRecordingTab";
import { setLocalePreference } from "../../src/i18n/locale";
import { applyThemePalette } from "../../src/themePalette";
import "./fixture.css";

const params = new URLSearchParams(location.search);
const dark = params.get("theme") === "dark";
document.documentElement.classList.toggle("dark", dark);
applyThemePalette("studio-chat", dark ? "dark" : "light");
for (const element of [document.documentElement, document.body])
  element.style.backgroundColor = "var(--background)";
const locale = params.get("locale");
if (locale) setLocalePreference(locale as never);

const TAB_PAGES: Record<IntegrationsTabId, () => React.ReactNode> = {
  access: AgentAccessTab,
  mcp: McpServersTab,
  devices: DevicesTab,
  preview: PreviewRecordingTab,
};

const root = createRootRoute({ component: Outlet });
const settings = createRoute({ getParentRoute: () => root, path: "settings" });
const integrations = createRoute({
  getParentRoute: () => settings,
  path: "integrations",
  component: IntegrationsSettingsPanel,
});
const tabs = INTEGRATIONS_TABS.map((tab) =>
  createRoute({
    getParentRoute: () => integrations,
    path: tab.id,
    component: TAB_PAGES[tab.id],
  }),
);
const chrome = createRoute({
  getParentRoute: () => settings,
  path: "chrome",
  component: () => <p>Chrome settings</p>,
});
const router = createRouter({
  routeTree: root.addChildren([settings.addChildren([integrations.addChildren(tabs), chrome])]),
  history: createMemoryHistory({
    initialEntries: [`/settings/integrations/${params.get("tab") ?? "mcp"}`],
  }),
});

createRoot(document.getElementById("root")!).render(
  <StrictMode>
    <div className="flex h-full min-h-0 flex-col">
      <RouterProvider router={router} />
    </div>
  </StrictMode>,
);
