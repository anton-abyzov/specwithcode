import { createRoot } from "react-dom/client";
import { AddServerFlow } from "../../src/components/connections/AddServerFlow";
import { homeSnapshot } from "./mocks";
import "./fixture.css";
const params = new URLSearchParams(location.search);
document.documentElement.classList.toggle("dark", params.get("theme") === "dark");
createRoot(document.getElementById("root")!).render(
  <main className="min-h-screen bg-muted/30 text-foreground">
    <div className="mx-auto w-full max-w-3xl space-y-4 bg-background p-4 sm:p-6">
      <header>
        <h1 className="text-xl font-semibold">MCP servers</h1>
        <p className="mt-1 text-sm text-muted-foreground">Set up on Workstation</p>
      </header>
      <AddServerFlow
        environmentId={"local" as never}
        machine="Workstation"
        snapshot={homeSnapshot as never}
        existing={["linear"]}
        onChanged={() => {}}
        onByHand={() => {}}
      />
    </div>
  </main>,
);
