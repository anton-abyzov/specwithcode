// @effect-diagnostics globalTimers:off - drives the flow with fake PTY callbacks and timers.
import { describe, expect, it, vi } from "vite-plus/test";

import type { McpSignInState } from "@specweave-studio/contracts";

import type { PtyExitEvent, PtyProcess } from "../../terminal/PtyAdapter.ts";
import {
  McpSignInRefused,
  makeMcpSignInFlow,
  mcpLoginArgs,
  mcpLoginFailure,
  readMcpLoginLink,
  readRedirectUrl,
} from "./McpSignInFlow.ts";

const LINK =
  "https://auth.example/oauth/authorize?response_type=code&client_id=https%3A%2F%2Fclient.example%2Fmeta&code_challenge=abc&code_challenge_method=S256&redirect_uri=http%3A%2F%2Flocalhost%3A59745%2Fcallback&state=s1&scope=openid+email+offline_access&resource=https%3A%2F%2Fmcp.example%2Fmcp";
// Shapes recorded from the two logins in a PTY, with the server's address replaced.
const CLAUDE_OUTPUT = `Starting authentication for "fresh"…\r\nVisit this URL to authorize:\r\n  \u001b]8;;${LINK}\u0007${LINK}\u001b]8;;\u0007\r\n\r\nWaiting for authorization… (^C to cancel)\r\n\u001b[1G\u001b[0JOr paste the redirect URL here: \u001b[33G`;
const CODEX_OUTPUT = `Authorize the MCP server by opening this URL in your browser:\r\n${LINK}\r\n\r\nAfter signing in, copy the full URL from your browser's address bar.\r\nCallback URL (input hidden): `;

describe("readMcpLoginLink", () => {
  it("reads the authorize link from both tools' output", () => {
    expect(readMcpLoginLink(CLAUDE_OUTPUT)).toBe(new URL(LINK).href);
    expect(readMcpLoginLink(CODEX_OUTPUT)).toBe(new URL(LINK).href);
  });

  it("waits for the whole link and ignores other addresses", () => {
    expect(readMcpLoginLink(`Visit ${LINK.slice(0, 80)}`)).toBeUndefined();
    expect(readMcpLoginLink("See https://docs.example/mcp for help\n")).toBeUndefined();
  });
});

describe("readRedirectUrl", () => {
  it("accepts a loopback address with code and state", () => {
    expect(readRedirectUrl(" http://localhost:59745/callback?code=c1&state=s1 \n")).toEqual({
      ok: true,
      line: "http://localhost:59745/callback?code=c1&state=s1",
    });
    expect(readRedirectUrl("http://127.0.0.1:62368/callback?code=c&state=s").ok).toBe(true);
    expect(readRedirectUrl("http://[::1]:5000/callback?code=c&state=s").ok).toBe(true);
  });

  it("refuses anything else without quoting it", () => {
    for (const bad of [
      "",
      "c1#s1",
      "https://localhost/callback?code=c&state=s",
      "http://evil.example/callback?code=c&state=s",
      "http://localhost.evil.example/cb?code=c&state=s",
      "http://user:pw@localhost/cb?code=c&state=s",
      "http://localhost/cb?state=s",
      "http://localhost/cb?code=c&state=s\nhttp://localhost/cb?code=d&state=s",
      "http://localhost/cb?error=access_denied&state=s",
    ]) {
      const read = readRedirectUrl(bad);
      expect(read.ok, bad).toBe(false);
      if (!read.ok) expect(read.reason).not.toContain("code=");
    }
  });
});

describe("mcpLoginFailure", () => {
  it("never quotes the link or the prompt", () => {
    const reason = mcpLoginFailure("codex", `${CODEX_OUTPUT}\r\nError: something broke`);
    expect(reason).toBe("Codex could not finish signing in: something broke");
    // Recorded from Codex after a pasted address from another login.
    expect(
      mcpLoginFailure(
        "codex",
        `${CODEX_OUTPUT}\r\nIf the callback page cannot load, paste that URL here anyway.\r\nError: OAuth callback URL does not match this login's redirect URI\r\n`,
      ),
    ).toBe(
      "Codex could not finish signing in: OAuth callback URL does not match this login's redirect URI",
    );
    expect(mcpLoginFailure("claude", "this isn't an interactive terminal")).toContain(
      "without a terminal",
    );
  });
});

class FakePty implements PtyProcess {
  readonly pid = 1;
  readonly written: Array<string> = [];
  killed = false;
  private data: Array<(d: string) => void> = [];
  private exit: Array<(e: PtyExitEvent) => void> = [];
  write(data: string) {
    this.written.push(data);
  }
  resize() {}
  kill() {
    this.killed = true;
  }
  onData(cb: (d: string) => void) {
    this.data.push(cb);
    return () => {
      this.data = this.data.filter((x) => x !== cb);
    };
  }
  onExit(cb: (e: PtyExitEvent) => void) {
    this.exit.push(cb);
    return () => {
      this.exit = this.exit.filter((x) => x !== cb);
    };
  }
  emit(text: string) {
    for (const cb of this.data) cb(text);
  }
  end(exitCode: number) {
    for (const cb of this.exit) cb({ exitCode, signal: null });
  }
}

const flush = () => new Promise((resolve) => setTimeout(resolve, 0));

function setup(after: McpSignInState = "signed-in", timeoutMs = 60_000) {
  const pty = new FakePty();
  const spawned: Array<string> = [];
  const flow = makeMcpSignInFlow({
    spawn: async (tool, args, cwd) => {
      spawned.push(`${tool} ${args.join(" ")} in ${cwd}`);
      return pty;
    },
    check: async () => after,
    timeoutMs,
    newFlowId: () => "f1",
    now: () => 1000,
  });
  return { pty, flow, spawned };
}

describe("makeMcpSignInFlow", () => {
  it("runs the tool's login, shows the link, hands over the pasted address and verifies", async () => {
    const { pty, flow, spawned } = setup();
    expect(flow.start("claude", "fresh", "/work")).toMatchObject({
      phase: "starting",
      tool: "claude",
    });
    await flush();
    expect(spawned).toEqual([`claude ${mcpLoginArgs("fresh").join(" ")} in /work`]);
    pty.emit(CLAUDE_OUTPUT);
    expect(flow.status()).toMatchObject({ phase: "waiting", link: new URL(LINK).href });

    const pasted = "http://localhost:59745/callback?code=secret-code&state=s1";
    expect(() => flow.submit("f1", "http://evil.example/?code=x&state=y")).toThrow();
    flow.submit("f1", pasted);
    expect(pty.written).toEqual([`${pasted}\r`]);
    expect(JSON.stringify(flow.status())).not.toContain("secret-code");

    pty.end(0);
    await flush();
    expect(flow.status()).toMatchObject({ phase: "succeeded", failure: null });
    expect(pty.killed).toBe(true);
  });

  it("says when Claude Code asks again after an address it cannot use", async () => {
    const { pty, flow } = setup();
    flow.start("claude", "fresh", "/work");
    await flush();
    pty.emit(CLAUDE_OUTPUT);
    flow.submit("f1", "http://localhost:1/callback?code=c&state=wrong");
    // Recorded from Claude Code 2.1.331.
    pty.emit(
      "\r\r\nThat doesn't look like a redirect URL for this sign-in — paste the full address from the browser page this sign-in opened.\r\n\u001b[1G\u001b[0JOr paste the redirect URL here: ",
    );
    expect(flow.status()).toMatchObject({ phase: "waiting" });
    expect(flow.status().message).toContain("did not accept that address");
  });

  it("fails when the tool still reports no sign-in after the login ends", async () => {
    const { pty, flow } = setup("needs-sign-in");
    flow.start("codex", "fresh", "/work");
    await flush();
    pty.emit(CODEX_OUTPUT);
    pty.end(1);
    await flush();
    expect(flow.status()).toMatchObject({ phase: "failed", failure: "failed" });
    expect(flow.status().message).not.toContain("https://");
  });

  it("returns the running flow for the same server and refuses another", async () => {
    const { flow } = setup();
    flow.start("codex", "fresh", "/work");
    expect(flow.start("codex", "fresh", "/work").flowId).toBe("f1");
    expect(() => flow.start("claude", "other", "/work")).toThrow(/already running/);
  });

  it("cancels only its own flow and stops the login", async () => {
    const { pty, flow } = setup();
    flow.start("codex", "fresh", "/work");
    await flush();
    pty.emit(CODEX_OUTPUT);
    expect(flow.cancel("other").phase).toBe("waiting");
    expect(flow.cancel("f1").phase).toBe("cancelled");
    expect(pty.killed).toBe(true);
    expect(() => flow.submit("f1", "http://localhost/cb?code=c&state=s")).toThrow(/no longer/);
  });

  it("stops after its time limit", async () => {
    vi.useFakeTimers();
    try {
      const { pty, flow } = setup("signed-in", 5_000);
      flow.start("codex", "fresh", "/work");
      await vi.advanceTimersByTimeAsync(0);
      pty.emit(CODEX_OUTPUT);
      await vi.advanceTimersByTimeAsync(5_001);
      expect(flow.status()).toMatchObject({ phase: "failed", failure: "timeout" });
      expect(pty.killed).toBe(true);
    } finally {
      vi.useRealTimers();
    }
  });

  it("says when the tool is not installed", async () => {
    const flow = makeMcpSignInFlow({
      spawn: async () => {
        throw new Error("spawn codex ENOENT");
      },
      check: async () => "unknown",
      newFlowId: () => "f2",
    });
    flow.start("codex", "fresh", "/work");
    await flush();
    expect(flow.status()).toMatchObject({ phase: "failed", failure: "not-installed" });
  });

  it("fails a check that never answers, so the next sign-in can start, and lets it be cancelled", async () => {
    vi.useFakeTimers();
    try {
      const pty = new FakePty();
      const flow = makeMcpSignInFlow({
        spawn: async () => pty,
        check: () => new Promise<McpSignInState>(() => {}),
        verifyTimeoutMs: 2_000,
        newFlowId: () => "f3",
      });
      flow.start("codex", "fresh", "/work");
      await vi.advanceTimersByTimeAsync(0);
      pty.emit(CODEX_OUTPUT);
      pty.end(0);
      await vi.advanceTimersByTimeAsync(0);
      expect(flow.status().phase).toBe("verifying");
      await vi.advanceTimersByTimeAsync(2_001);
      expect(flow.status()).toMatchObject({ phase: "failed", failure: "timeout" });
      expect(flow.status().message).toContain("Check sign-in");

      flow.start("codex", "fresh", "/work");
      await vi.advanceTimersByTimeAsync(0);
      pty.emit(CODEX_OUTPUT);
      pty.end(0);
      await vi.advanceTimersByTimeAsync(0);
      expect(flow.cancel("f3").phase).toBe("cancelled");
    } finally {
      vi.useRealTimers();
    }
  });

  it("shows the reason a launch was refused", async () => {
    const flow = makeMcpSignInFlow({
      spawn: async () => {
        throw new McpSignInRefused("Run its mcp login command in a terminal there.");
      },
      check: async () => "unknown",
      newFlowId: () => "f4",
    });
    flow.start("claude", "fresh", "/work");
    await flush();
    expect(flow.status()).toMatchObject({
      phase: "failed",
      failure: "unavailable",
      message: "Run its mcp login command in a terminal there.",
    });
  });
});
