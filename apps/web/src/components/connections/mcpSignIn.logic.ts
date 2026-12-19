import type {
  McpSignInEntry,
  McpSignInState,
  McpSignInTool,
  NativeConnectionsSnapshot,
  NativeTool,
} from "@specweave-studio/contracts";

/** Sign-in applies to servers reached by web address; a local command has none. */
const remote = (transport: string) => transport === "http" || transport === "sse";

export const isSignInTool = (tool: NativeTool): tool is McpSignInTool =>
  tool === "codex" || tool === "claude";

/** The web-address servers each tool declares, by tool. */
export function remoteServers(
  snapshot: NativeConnectionsSnapshot | undefined,
): ReadonlyMap<NativeTool, ReadonlySet<string>> {
  const byTool = new Map<NativeTool, Set<string>>();
  const add = (tool: NativeTool, name: string) => {
    const names = byTool.get(tool) ?? new Set<string>();
    names.add(name);
    byTool.set(tool, names);
  };
  if (!snapshot) return byTool;
  for (const c of snapshot.connections ?? [])
    if (remote(c.transport) && c.state === "configured" && !c.shadowed) add(c.provider, c.name);
  for (const inventory of snapshot.otherTools ?? [])
    for (const c of inventory.connections ?? [])
      if (remote(c.transport) && c.state === "configured") add(inventory.tool, c.name);
  return byTool;
}

/** Most servers one check asks about, as the server's schema allows. */
export const MAX_CHECK = 64;

/** What the check asks: every web-address server of Claude Code and Codex, at most 64. */
export function checkTargets(
  servers: ReadonlyMap<NativeTool, ReadonlySet<string>>,
  only?: string,
): Array<{ tool: McpSignInTool; name: string }> {
  const valid = (tool: McpSignInTool) =>
    (only === undefined
      ? [...(servers.get(tool) ?? [])]
      : servers.get(tool)?.has(only)
        ? [only]
        : []
    ).filter((name) => /^[A-Za-z0-9_][A-Za-z0-9_.:@-]{0,127}$/u.test(name));
  const claude = valid("claude");
  const codex = valid("codex");
  // Alternating, so a long list in one tool never leaves the other unchecked.
  const out: Array<{ tool: McpSignInTool; name: string }> = [];
  for (let index = 0; index < Math.max(claude.length, codex.length); index += 1) {
    if (index < claude.length) out.push({ tool: "claude", name: claude[index]! });
    if (index < codex.length) out.push({ tool: "codex", name: codex[index]! });
  }
  return out.slice(0, MAX_CHECK);
}

export const entryKey = (tool: string, name: string) => `${tool}\u0000${name}`;

export function entriesByKey(
  entries: ReadonlyArray<McpSignInEntry>,
): ReadonlyMap<string, McpSignInEntry> {
  return new Map(entries.map((e) => [entryKey(e.tool, e.name), e]));
}

/** The cell's words. Claude Code's "Connected" also covers a server that needs no sign-in. */
export function stateLabel(tool: McpSignInTool, state: McpSignInState): string {
  switch (state) {
    case "signed-in":
      return tool === "claude" ? "Connected" : "Signed in";
    case "needs-sign-in":
      return "Sign-in needed";
    case "no-sign-in":
      return "No sign-in needed";
    case "uses-key":
      return "Uses a key";
    case "failed":
      return "Could not check";
    case "unknown":
      return "Not reported";
  }
}

export const stateTip: Record<McpSignInState, string> = {
  "signed-in": "The tool holds a sign-in for this server. If the server refuses it, sign in again.",
  "needs-sign-in": "The tool has no sign-in for this server yet.",
  "no-sign-in": "The server does not ask this tool to sign in.",
  "uses-key": "The tool sends a key from its config instead of signing in.",
  failed: "The tool could not be asked. See the reason.",
  unknown: "The tool did not report a sign-in for this server.",
};

/** Whether the cell offers "Sign in". */
export const offersSignIn = (state: McpSignInState) =>
  state === "needs-sign-in" || state === "failed" || state === "unknown";

/**
 * Tools with no sign-in command Persi can run: what the person does there.
 * From the vendors' docs; not run by Persi.
 */
const ELSEWHERE: Partial<
  Record<NativeTool, { readonly kind: "command" | "note"; readonly text: string }>
> = {
  gemini: { kind: "command", text: "/mcp auth {name}" },
  opencode: { kind: "command", text: "opencode mcp auth {name}" },
};

/** For tools with no sign-in command: the instruction, with the server's name filled in. */
export function elsewhere(
  tool: NativeTool,
  name: string,
): { readonly kind: "command" | "note"; readonly text: string } | null {
  const hint = ELSEWHERE[tool];
  return hint ? { kind: hint.kind, text: hint.text.replace("{name}", name) } : null;
}

/** The link with its host split out, so the card can highlight where it goes. */
export function linkParts(
  link: string,
): { readonly before: string; readonly host: string; readonly after: string } | null {
  try {
    const url = new URL(link);
    const start = link.indexOf(url.host);
    if (url.protocol !== "https:" || start < 0) return null;
    return {
      before: link.slice(0, start),
      host: url.host,
      after: link.slice(start + url.host.length),
    };
  } catch {
    return null;
  }
}

/** A punycode or mixed-script host could pose as another site. */
export const lookalikeHost = (host: string) =>
  host.split(".").some((part) => part.startsWith("xn--")) ||
  [...host].some((char) => char.charCodeAt(0) > 0x7e);
