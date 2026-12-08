import { createRoot } from "react-dom/client";
import { useState } from "react";

import {
  type AdminAccountsView,
  parseAdminAccountsView,
} from "../../src/components/settings/ConnectAdminFilters.logic";
import { ConnectAdminSettings } from "../../src/components/settings/ConnectAdminSettings";
import "./fixture.css";

// Settings > Connect admin with sample accounts. The filters live in the URL
// like the app's route: ?machines=2-&seen=7d&by=machines&theme=dark.
const params = new URLSearchParams(location.search);
document.documentElement.classList.toggle("dark", params.get("theme") === "dark");

function Page() {
  const [view, setView] = useState<AdminAccountsView>(() =>
    parseAdminAccountsView(Object.fromEntries(new URLSearchParams(location.search))),
  );
  const onViewChange = (next: AdminAccountsView) => {
    const search = new URLSearchParams(next as Record<string, string>);
    const theme = params.get("theme");
    if (theme) search.set("theme", theme);
    history.replaceState(null, "", `?${search.toString()}`);
    setView(next);
  };
  return <ConnectAdminSettings view={view} onViewChange={onViewChange} />;
}

createRoot(document.getElementById("root")!).render(
  <div className="min-h-screen bg-background p-4 sm:p-8">
    <main className="mx-auto max-w-[48rem]">
      <Page />
    </main>
  </div>,
);
