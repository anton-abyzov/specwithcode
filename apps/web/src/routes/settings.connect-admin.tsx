import { createFileRoute } from "@tanstack/react-router";
import { useCallback } from "react";

import { ConnectAdminSettings } from "../components/settings/ConnectAdminSettings";
import {
  type AdminAccountsView,
  parseAdminAccountsView,
} from "../components/settings/ConnectAdminFilters.logic";

const VIEW_KEYS = new Set([
  "machines",
  "phones",
  "founder",
  "plan",
  "limit",
  "joined",
  "seen",
  "by",
  "dir",
]);

function SettingsConnectAdminRoute() {
  const view = Route.useSearch();
  const navigate = Route.useNavigate();
  // The filters are a view of the URL, not history: changing them replaces the entry.
  // The Settings scope keys (project, machine) stay as they were.
  const onViewChange = useCallback(
    (next: AdminAccountsView) =>
      void navigate({
        to: "/settings/connect-admin",
        search: (previous: Record<string, unknown>) => ({
          ...Object.fromEntries(Object.entries(previous).filter(([key]) => !VIEW_KEYS.has(key))),
          ...next,
        }),
        replace: true,
      }),
    [navigate],
  );
  return <ConnectAdminSettings view={view} onViewChange={onViewChange} />;
}

export const Route = createFileRoute("/settings/connect-admin")({
  // `?machines=2-&seen=7d&by=machines`: a bookmarkable view of the Accounts list.
  validateSearch: (raw: Record<string, unknown>): AdminAccountsView => parseAdminAccountsView(raw),
  component: SettingsConnectAdminRoute,
});
