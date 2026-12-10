// The MCP server list (increment 1759) over a stand-in machine like the owner's: many
// Codex plugin servers, a few of the owner's own, one off, one from the project's folder.
// Query: ?theme=light|dark  &search=text
import { createRoot } from "react-dom/client";

import { ServerList } from "../../src/components/connections/ServerList";
import type { ServerListRow } from "../../src/components/connections/serverRows";
import "./fixture.css";

const params = new URLSearchParams(location.search);
document.documentElement.classList.toggle("dark", params.get("theme") === "dark");

const plugin = (
  name: string,
  pluginName: string,
  kind: ServerListRow["kind"] = "http",
  off = false,
): ServerListRow => ({
  name,
  kind,
  off,
  thisProject: false,
  entries: [
    {
      tool: "codex",
      id: `codex:plugin:${name}`,
      state: off ? "disabled" : "configured",
      origin: { kind: "plugin", plugin: pluginName },
      editable: false,
      canTurnOn: true,
    },
  ],
});
const own = (
  name: string,
  tools: ReadonlyArray<"codex" | "claude" | "opencode">,
  kind: ServerListRow["kind"],
  offIn: ReadonlyArray<string> = [],
): ServerListRow => ({
  name,
  kind,
  off: tools.every((tool) => offIn.includes(tool)),
  thisProject: false,
  entries: tools.map((tool) => ({
    tool,
    id: `${tool}:user:${name}`,
    state: offIn.includes(tool) ? "disabled" : "configured",
    origin: { kind: "own" },
    editable: true,
    canTurnOn: true,
  })),
});

const rows: ReadonlyArray<ServerListRow> = [
  plugin("apollo", "Apollo.io"),
  plugin("chatgpt_pets", "Pets"),
  plugin("cloud-environment", "Cloud Environment"),
  plugin("codex_app", "codex-app-tools", "stdio", true),
  plugin("connected_documents", "Spreadsheets"),
  plugin("cua_repl", "Computer Use", "stdio"),
  own("figma", ["codex", "claude"], "http"),
  plugin("github", "GitHub"),
  plugin("gmail", "Gmail"),
  own("higgsfield", ["claude"], "http"),
  own("linear", ["codex", "claude", "opencode"], "http", ["claude"]),
  plugin("notion", "Notion"),
  own("playwright", ["codex"], "stdio", ["codex"]),
  {
    name: "specweave-docs",
    kind: "stdio",
    off: false,
    thisProject: true,
    entries: [
      {
        tool: "claude",
        id: "claude:project:specweave-docs",
        state: "configured",
        origin: { kind: "project" },
        editable: false,
        canTurnOn: false,
      },
    ],
  },
  plugin("slack", "Slack"),
  plugin("stripe", "Stripe"),
  plugin("vercel", "Vercel"),
];

createRoot(document.getElementById("root")!).render(
  <div style={{ maxWidth: 1320, padding: "24px 28px" }}>
    <ServerList rows={rows} machine="Anton M5MAX PROLED" busy={false} canAdd onAct={() => {}} />
  </div>,
);
