import { describe, expect, it } from "vite-plus/test";

import {
  checkMcpSignIn,
  readClaudeGetStatus,
  readCodexAuthStatuses,
  HIDDEN_DETAIL,
  STOPPED_DETAIL,
  safeLine,
  type McpToolRun,
} from "./McpSignInStatus.ts";

const ok = (stdout: string, stderr = ""): McpToolRun => ({ exitCode: 0, stdout, stderr });

// Shapes recorded from Codex 0.156.1 and Claude Code 2.1.331 in a private test home.
const CODEX_LIST = JSON.stringify([
  { name: "local", transport: { type: "stdio", command: "x" }, auth_status: "unsupported" },
  {
    name: "signed",
    transport: { type: "streamable_http", url: "https://a.example/mcp" },
    auth_status: "o_auth",
  },
  {
    name: "fresh",
    transport: { type: "streamable_http", url: "https://b.example/mcp" },
    auth_status: "not_logged_in",
  },
  {
    name: "keyed",
    transport: { type: "streamable_http", url: "https://c.example/mcp" },
    auth_status: "bearer_token",
  },
  { name: "old", transport: { type: "streamable_http", url: "https://d.example/mcp" } },
  {
    name: "future",
    transport: { type: "streamable_http", url: "https://e.example/mcp" },
    auth_status: "device",
  },
]);
const claudeGet = (status: string) =>
  `fresh:\n  Scope: User config (available in all your projects)\n  Status: ${status}\n  Type: http\n  URL: https://b.example/mcp\n\nTo remove this server, run: claude mcp remove fresh -s user\n`;

describe("readCodexAuthStatuses", () => {
  it("maps auth_status, and an absent or new value to unknown", () => {
    const states = readCodexAuthStatuses(CODEX_LIST);
    expect(Object.fromEntries(states ?? [])).toEqual({
      local: "no-sign-in",
      signed: "signed-in",
      fresh: "needs-sign-in",
      keyed: "uses-key",
      old: "unknown",
      future: "unknown",
    });
  });

  it("returns null for output that is not a JSON list", () => {
    expect(readCodexAuthStatuses("Error: config.toml is invalid")).toBeNull();
    expect(readCodexAuthStatuses('{"name":"x"}')).toBeNull();
  });
});

describe("readClaudeGetStatus", () => {
  it("reads the Status line", () => {
    expect(readClaudeGetStatus(ok(claudeGet("! Needs authentication")))).toEqual({
      state: "needs-sign-in",
    });
    expect(readClaudeGetStatus(ok(claudeGet("✔ Connected")))).toEqual({ state: "signed-in" });
    expect(readClaudeGetStatus(ok(claudeGet("✗ Failed to connect"))).state).toBe("failed");
    expect(readClaudeGetStatus(ok(claudeGet("⏸ Pending approval"))).state).toBe("unknown");
  });

  it("never reads a missing or unfamiliar answer as signed in", () => {
    expect(
      readClaudeGetStatus({
        exitCode: 1,
        stdout: "",
        stderr: 'No MCP server found with name: "x".',
      }).state,
    ).toBe("unknown");
    expect(readClaudeGetStatus(ok("something else entirely")).state).toBe("unknown");
    expect(readClaudeGetStatus(ok(claudeGet("Not connected"))).state).toBe("unknown");
    expect(readClaudeGetStatus(ok(claudeGet("Not yet connected"))).state).toBe("unknown");
    expect(
      readClaudeGetStatus({ exitCode: 1, stdout: claudeGet("Not yet connected"), stderr: "" })
        .state,
    ).toBe("unknown");
    expect(readClaudeGetStatus(ok(claudeGet("Connected to proxy, auth pending"))).state).toBe(
      "unknown",
    );
  });
});

describe("safeLine", () => {
  it("keeps one line and drops queries and secret-shaped values", () => {
    expect(
      safeLine(
        "\u001b[31mfailed at https://x.example/cb?code=abc&state=def token=sk-123\u001b[0m\nsecond",
      ),
    ).toBe("failed at https://x.example/cb [hidden]");
    expect(safeLine("id ABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789")).toBe("id [hidden]");
    expect(safeLine("401 with Bearer abc123XYZ from the server")).toBe(
      "401 with [hidden] from the server",
    );
    expect(safeLine("sent Authorization: Basic dXNlcjpwYXNz")).toBe("sent Authorization: [hidden]");
  });

  it("shows nothing of output that has an @ anywhere, since an address may carry a sign-in", () => {
    for (const text of [
      "Error: could not open https://user:private-pass@mcp.example/mcp",
      "dial wss://only-token@mcp.example:8443/ws?x=1 failed",
      "open https://user:dummy pass@mcp.example/mcp",
      "Error: could not open https:///user:dummy@mcp.example/mcp",
      "Error: dial https:/demo:sample bearer @mcp.example/mcp",
      // The "@" on a later line still counts: only the first line would be shown.
      "Error: dial https:/demo:sample\n@mcp.example/mcp",
      "contact ops@example.com",
    ])
      expect(safeLine(text)).toBe(HIDDEN_DETAIL);
    // A line picked out of longer output is judged by the whole output.
    expect(
      safeLine(
        "Error: dial https:/demo:sample",
        200,
        "Error: dial https:/demo:sample\n@mcp.example/mcp",
      ),
    ).toBe(HIDDEN_DETAIL);
    expect(safeLine("failed at https://mcp.example/mcp")).toBe("failed at https://mcp.example/mcp");
  });
});

describe("a stopped run", () => {
  it("shows none of the output it left, which may end before an address's @", async () => {
    const cut: McpToolRun = {
      exitCode: null,
      stdout: "",
      stderr: "Error: could not open https://user:private-pass",
    };
    expect(
      readClaudeGetStatus({ ...cut, stdout: "Status: failed https://user:private-pass" }),
    ).toEqual({ state: "failed", detail: STOPPED_DETAIL });
    expect(readClaudeGetStatus(cut)).toEqual({ state: "unknown", detail: STOPPED_DETAIL });
    const [entry] = await checkMcpSignIn({ run: async () => cut }, [
      { tool: "codex", name: "remote" },
    ]);
    expect(entry).toMatchObject({ state: "failed", detail: STOPPED_DETAIL });
  });
});

describe("checkMcpSignIn", () => {
  it("asks Codex once and Claude Code once per server", async () => {
    const calls: Array<string> = [];
    const entries = await checkMcpSignIn(
      {
        run: async (tool, args) => {
          calls.push(`${tool} ${args.join(" ")}`);
          if (tool === "codex") return ok(CODEX_LIST);
          return ok(claudeGet(args[2] === "fresh" ? "! Needs authentication" : "✔ Connected"));
        },
      },
      [
        { tool: "codex", name: "signed" },
        { tool: "codex", name: "fresh" },
        { tool: "codex", name: "gone" },
        { tool: "claude", name: "fresh" },
        { tool: "claude", name: "signed" },
        { tool: "claude", name: "signed" },
      ],
    );
    expect(calls.toSorted()).toEqual([
      "claude mcp get fresh",
      "claude mcp get signed",
      "codex mcp list --json",
    ]);
    expect(entries.map((e) => `${e.tool}:${e.name}:${e.state}`)).toEqual([
      "codex:signed:signed-in",
      "codex:fresh:needs-sign-in",
      "codex:gone:unknown",
      "claude:fresh:needs-sign-in",
      "claude:signed:signed-in",
    ]);
  });

  it("says a tool is not installed when its command is missing", async () => {
    const entries = await checkMcpSignIn(
      { run: async () => ({ exitCode: null, stdout: "", stderr: "", missing: true }) },
      [
        { tool: "codex", name: "a" },
        { tool: "claude", name: "a" },
      ],
    );
    expect(entries).toEqual([
      {
        tool: "codex",
        name: "a",
        state: "failed",
        detail: "Codex is not installed on this machine.",
      },
      {
        tool: "claude",
        name: "a",
        state: "failed",
        detail: "Claude Code is not installed on this machine.",
      },
    ]);
  });
});
