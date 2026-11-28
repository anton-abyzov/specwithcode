/**
 * Known MCP servers, bundled with the app: no network is used to show them.
 * An entry is an address a person's tools will call, so each one is reviewed
 * like code and records the vendor page it was checked against and the date.
 * An entry whose vendor page no longer confirms it is removed, never guessed.
 */
export interface CatalogToken {
  /** The header the vendor reads the token from. */
  readonly header: string;
  /** Put before the pasted token, such as "Bearer ". */
  readonly prefix: string;
  /** What to ask the person for. */
  readonly label: string;
}

export interface CatalogEntry {
  /** The server's name in the tools' files. */
  readonly id: string;
  readonly name: string;
  /** One line under the name. */
  readonly line: string;
  /** How sign-in works, shown in the summary. */
  readonly signIn: string;
  /** "browser": the tool opens a sign-in page. "token": a value the person pastes. "none". */
  readonly signInKind: "browser" | "token" | "none";
  /** A plan or account requirement the vendor states, or null. */
  readonly plan: string | null;
  /** Something a person should know before adding it, or null. */
  readonly note: string | null;
  readonly url: string;
  readonly token?: CatalogToken;
  /** The vendor page the address and sign-in were read from. */
  readonly source: string;
  /** The day that page was read, as YYYY-MM-DD. */
  readonly checked: string;
  /** Listed before "Show all". */
  readonly popular: boolean;
}

export const SERVER_CATALOG: ReadonlyArray<CatalogEntry> = [
  {
    id: "higgsfield",
    name: "Higgsfield",
    line: "Images and video. Browser sign-in, uses your Higgsfield credits.",
    signIn: "In the browser, after you add it. No key to paste.",
    signInKind: "browser",
    plan: "Generations use your Higgsfield credits at the standard rates.",
    note: null,
    url: "https://mcp.higgsfield.ai/mcp",
    source: "https://higgsfield.ai/creator-hub/help-center/integrations/what-is-higgsfield-mcp.md",
    checked: "2026-11-28",
    popular: true,
  },
  {
    id: "github",
    name: "GitHub",
    line: "Issues, pull requests, code search. Needs a personal access token.",
    signIn: "With a GitHub personal access token, pasted below.",
    signInKind: "token",
    plan: null,
    note: "GitHub's own guides for Claude Code and Codex use a personal access token.",
    url: "https://api.githubcopilot.com/mcp/",
    token: { header: "Authorization", prefix: "Bearer ", label: "GitHub personal access token" },
    source:
      "https://docs.github.com/en/copilot/how-tos/provide-context/use-mcp/set-up-the-github-mcp-server",
    checked: "2026-11-28",
    popular: true,
  },
  {
    id: "linear",
    name: "Linear",
    line: "Issues and projects. Browser sign-in.",
    signIn: "In the browser, after you add it. No key to paste.",
    signInKind: "browser",
    plan: null,
    note: null,
    url: "https://mcp.linear.app/mcp",
    source: "https://linear.app/docs/mcp",
    checked: "2026-11-28",
    popular: true,
  },
  {
    id: "notion",
    name: "Notion",
    line: "Pages and databases. Browser sign-in.",
    signIn: "In the browser, after you add it. No key to paste.",
    signInKind: "browser",
    plan: null,
    note: "Only members of a workspace can connect; guests are refused.",
    url: "https://mcp.notion.com/mcp",
    source: "https://developers.notion.com/docs/get-started-with-mcp",
    checked: "2026-11-28",
    popular: true,
  },
  {
    id: "sentry",
    name: "Sentry",
    line: "Errors and traces. Browser sign-in.",
    signIn: "In the browser, after you add it. No key to paste.",
    signInKind: "browser",
    plan: null,
    note: null,
    url: "https://mcp.sentry.dev/mcp",
    source: "https://mcp.sentry.dev/",
    checked: "2026-11-28",
    popular: true,
  },
  {
    id: "context7",
    name: "Context7",
    line: "Current library docs. No sign-in.",
    signIn: "None needed. An API key from Context7 raises the limits.",
    signInKind: "none",
    plan: null,
    note: null,
    url: "https://mcp.context7.com/mcp",
    source: "https://context7.com/docs/resources/all-clients",
    checked: "2026-11-28",
    popular: true,
  },
  {
    id: "figma",
    name: "Figma",
    line: "Designs and components. Browser sign-in.",
    signIn: "In the browser, after you add it. No key to paste.",
    signInKind: "browser",
    plan: "How many calls you get depends on your Figma plan and seat.",
    note: "Figma only lets in the AI tools on its own list, such as Claude Code and Cursor.",
    url: "https://mcp.figma.com/mcp",
    source: "https://developers.figma.com/docs/figma-mcp-server/remote-server-installation/",
    checked: "2026-11-28",
    popular: false,
  },
];

export const catalogEntry = (id: string): CatalogEntry | undefined =>
  SERVER_CATALOG.find((entry) => entry.id === id);
