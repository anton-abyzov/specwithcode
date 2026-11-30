/**
 * Whether Claude Code and Codex on this machine are signed in to a remote MCP
 * server, as each tool reports it. Nothing here reads a token file: Codex says
 * so in `codex mcp list --json` (`auth_status`), Claude Code in
 * `claude mcp get <name>` ("Status: ! Needs authentication"). Wording these
 * tools may change is read by shape, and anything unrecognised is "unknown",
 * never "signed-in". Checked on macOS, November 28, 2026: Codex 0.156.1 reports
 * `o_auth` only when it holds a sign-in and `not_logged_in` for a new server;
 * Claude Code 2.1.331 contacts only the named server.
 *
 * @module project/connections/McpSignInStatus
 */
import * as NodeUtil from "node:util";

import type { McpSignInEntry, McpSignInState, McpSignInTool } from "@specweave-studio/contracts";

/** What one run of a tool's command printed, or null when it could not start. */
export interface McpToolRun {
  readonly exitCode: number | null;
  readonly stdout: string;
  readonly stderr: string;
  /** The command was not found on this machine. */
  readonly missing?: boolean;
}

export interface McpSignInStatusDeps {
  /** Runs the tool's own CLI with these arguments; never through a shell. */
  readonly run: (tool: McpSignInTool, args: ReadonlyArray<string>) => Promise<McpToolRun>;
  /** How many `claude mcp get` run at once; each contacts its server. */
  readonly concurrency?: number;
}

export const CODEX_LIST_ARGS = ["mcp", "list", "--json"] as const;
export const claudeGetArgs = (name: string) => ["mcp", "get", name] as const;

const clean = (text: string) =>
  NodeUtil.stripVTControlCharacters(text)
    .replace(/[^\P{C}\n]/gu, "")
    .trim();

export const HIDDEN_DETAIL = "Details hidden because they may contain a sign-in.";

/** One line, short, with anything that looks like a secret, address credentials or an address query removed. */
export function safeLine(text: string, max = 200): string {
  const line =
    clean(text)
      .split(/\r?\n/u)
      .map((l) => l.trim())
      .find((l) => l.length > 0) ?? "";
  const scrubbed = line
    // Up to the last "@" before the path, so spaces or "@" inside a password go too.
    .replace(/\b([a-z][a-z0-9+.-]*:\/\/)[^/?#]*@/giu, "$1")
    .replace(/(https?:\/\/[^\s?#]+)[?#]\S*/giu, "$1")
    .replace(/\b(authorization)\s*:\s*.*$/giu, "$1: [hidden]")
    .replace(/\b(?:bearer|basic)\s+\S+/giu, "[hidden]")
    .replace(/\b(?:bearer|token|key|secret|code)\s*[:=]\s*\S+/giu, "[hidden]")
    .replace(/\b[A-Za-z0-9_-]{32,}\b/gu, "[hidden]");
  // Address spellings parsers accept (no, one or three slashes) can still carry "user:pass@".
  // Rather than chase each one, a line that still has "@" after a ":" is not shown at all.
  if (/:[^@]*@/u.test(scrubbed)) return HIDDEN_DETAIL;
  return scrubbed.slice(0, max);
}

const CODEX_STATES: Record<string, McpSignInState> = {
  o_auth: "signed-in",
  not_logged_in: "needs-sign-in",
  bearer_token: "uses-key",
  unsupported: "no-sign-in",
};

/** `codex mcp list --json`: each server's `auth_status`, by name. */
export function readCodexAuthStatuses(stdout: string): Map<string, McpSignInState> | null {
  let parsed: unknown;
  try {
    parsed = JSON.parse(stdout);
  } catch {
    return null;
  }
  if (!Array.isArray(parsed)) return null;
  const states = new Map<string, McpSignInState>();
  for (const item of parsed) {
    if (typeof item !== "object" || item === null) continue;
    const { name, auth_status: auth } = item as { name?: unknown; auth_status?: unknown };
    if (typeof name !== "string") continue;
    // An older Codex without the field has not said.
    states.set(name, typeof auth === "string" ? (CODEX_STATES[auth] ?? "unknown") : "unknown");
  }
  return states;
}

/** `claude mcp get <name>`: its "Status:" line. */
export function readClaudeGetStatus(run: McpToolRun): {
  readonly state: McpSignInState;
  readonly detail?: string;
} {
  const text = clean(`${run.stdout}\n${run.stderr}`);
  if (/No MCP server found/iu.test(text))
    return { state: "unknown", detail: "Claude Code has no server by this name here." };
  const status = /^\s*Status:\s*(.+)$/mu.exec(text)?.[1]?.trim();
  if (status === undefined)
    return { state: "unknown", detail: safeLine(text) || "Claude Code did not report a status." };
  if (/needs auth/iu.test(status)) return { state: "needs-sign-in" };
  if (/\bconnected\b/iu.test(status) && !/fail|not connected|disconnected/iu.test(status))
    return { state: "signed-in" };
  if (/fail|error/iu.test(status)) return { state: "failed", detail: safeLine(status) };
  return { state: "unknown", detail: safeLine(status) };
}

const notInstalled = (tool: McpSignInTool) =>
  `${tool === "codex" ? "Codex" : "Claude Code"} is not installed on this machine.`;

async function mapLimit<T, R>(
  items: ReadonlyArray<T>,
  limit: number,
  fn: (item: T) => Promise<R>,
): Promise<R[]> {
  const out = Array.from<R>({ length: items.length });
  let next = 0;
  const worker = async () => {
    while (next < items.length) {
      const index = next++;
      out[index] = await fn(items[index] as T);
    }
  };
  await Promise.all(Array.from({ length: Math.min(limit, items.length) }, worker));
  return out;
}

/** Checks each named server in each tool. Codex is asked once; Claude Code once per server. */
export async function checkMcpSignIn(
  deps: McpSignInStatusDeps,
  servers: ReadonlyArray<{ readonly tool: McpSignInTool; readonly name: string }>,
): Promise<McpSignInEntry[]> {
  const unique = [
    ...new Map(servers.map((s) => [`${s.tool}\u0000${s.name}`, s] as const)).values(),
  ];
  const codexNames = unique.filter((s) => s.tool === "codex");
  let codex: { states: Map<string, McpSignInState> | null; detail?: string } = { states: null };
  if (codexNames.length > 0) {
    const run = await deps.run("codex", CODEX_LIST_ARGS).catch(() => null);
    if (run === null || run.missing) codex = { states: null, detail: notInstalled("codex") };
    else {
      const states = readCodexAuthStatuses(run.stdout);
      codex = states
        ? { states }
        : {
            states: null,
            detail: safeLine(run.stderr) || "Codex did not list its servers.",
          };
    }
  }
  return mapLimit(unique, deps.concurrency ?? 4, async (server): Promise<McpSignInEntry> => {
    if (server.tool === "codex") {
      if (codex.states === null)
        return {
          ...server,
          state: "failed",
          ...(codex.detail ? { detail: codex.detail } : {}),
        };
      const state = codex.states.get(server.name);
      return state === undefined
        ? { ...server, state: "unknown", detail: "Codex has no server by this name here." }
        : { ...server, state };
    }
    const run = await deps.run("claude", claudeGetArgs(server.name)).catch(() => null);
    if (run === null || run.missing)
      return { ...server, state: "failed", detail: notInstalled("claude") };
    const read = readClaudeGetStatus(run);
    return { ...server, ...read };
  });
}
