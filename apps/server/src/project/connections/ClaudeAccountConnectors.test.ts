import { describe, expect, it } from "vite-plus/test";

import {
  accountConnectorsStatus,
  ACCOUNT_CONNECTORS_REUSE_MS,
  makeAccountConnectorsReader,
  parseAccountConnectors,
} from "./ClaudeAccountConnectors.ts";
import { endpointMatch } from "./McpEndpoint.ts";
import type { McpToolRun } from "./McpSignInStatus.ts";

/** The shape Claude Code 2.1.331 prints, with fictional servers. */
const OUTPUT = `Checking MCP server health…

claude.ai Example Images: https://mcp.images.example/mcp - ✔ Connected
claude.ai Example Pay: https://mcp.pay.example - ! Needs authentication
claude.ai Marketing Suite: Analytics: https://mcp.suite.example/mcp?token=abc123#part - ✗ Failed to connect
claude.ai Odd One: https://user:secret@odd.example/s/sk_live_123/mcp - ◌ Pending approval
claude.ai Example Images: https://twice.example/mcp - ✔ Connected
claude.ai No Address: stdio thing - ✔ Connected
linear: https://mcp.linear.example/mcp (HTTP) - ✔ Connected
plugin:tools:files: npx -y files-server - ✔ Connected
`;

const ok = (stdout: string): McpToolRun => ({ exitCode: 0, stdout, stderr: "" });

describe("parseAccountConnectors", () => {
  it("reads only the claude.ai lines, with name, scheme and host, and state", () => {
    expect(parseAccountConnectors(OUTPUT)).toEqual([
      {
        name: "Example Images",
        endpointId: expect.stringMatching(/^[a-f0-9]{64}$/),
        address: "https://mcp.images.example",
        state: "connected",
      },
      {
        name: "Example Pay",
        endpointId: expect.stringMatching(/^[a-f0-9]{64}$/),
        address: "https://mcp.pay.example",
        state: "needs_sign_in",
      },
      {
        name: "Marketing Suite: Analytics",
        endpointId: expect.stringMatching(/^[a-f0-9]{64}$/),
        address: "https://mcp.suite.example",
        state: "failed",
      },
      {
        name: "Odd One",
        endpointId: expect.stringMatching(/^[a-f0-9]{64}$/),
        address: "https://odd.example",
        state: "unknown",
      },
    ]);
  });

  it("compares normalized origins and paths without revealing them", () => {
    const [connector] = parseAccountConnectors(
      "claude.ai Example: https://EXAMPLE.org.:443/private/mcp/?key=one - ✔ Connected",
    );
    expect(connector?.endpointId).toBe(
      endpointMatch("https://example.org/private/mcp#two").endpointId,
    );
    for (const other of [
      "https://example.org/other/mcp",
      "http://example.org/private/mcp",
      "https://example.org:8080/private/mcp",
      "bad",
      "file:///private/mcp",
    ])
      expect(connector?.endpointId).not.toBe(endpointMatch(other).endpointId);
    expect(JSON.stringify(connector)).not.toMatch(/private|key=one/);
  });

  it("never carries a query, a fragment or credentials", () => {
    const text = JSON.stringify(parseAccountConnectors(OUTPUT));
    for (const secret of ["abc123", "secret", "user:", "#part"]) expect(text).not.toContain(secret);
  });

  it("drops colour codes and control characters", () => {
    expect(
      parseAccountConnectors(
        "\u001b[32mclaude.ai Tidy\u0007: https://tidy.example/mcp - \u001b[1m✔ Connected\u001b[0m\r\n",
      ),
    ).toEqual([
      {
        name: "Tidy",
        endpointId: expect.stringMatching(/^[a-f0-9]{64}$/),
        address: "https://tidy.example",
        state: "connected",
      },
    ]);
  });
});

describe("accountConnectorsStatus", () => {
  it("tells a missing or failed command from a signed-out one", () => {
    expect(accountConnectorsStatus(ok(OUTPUT))).toBe("read");
    expect(accountConnectorsStatus({ exitCode: null, stdout: "", stderr: "", missing: true })).toBe(
      "unavailable",
    );
    expect(accountConnectorsStatus({ exitCode: null, stdout: "", stderr: "" })).toBe("unavailable");
    expect(
      accountConnectorsStatus({ exitCode: 1, stdout: "", stderr: "Not logged in. Run /login." }),
    ).toBe("signed_out");
  });
});

describe("makeAccountConnectorsReader", () => {
  const reader = (runs: McpToolRun[]) => {
    let now = 1_000_000;
    const calls: string[][] = [];
    const made = makeAccountConnectorsReader({
      run: async (args) => {
        calls.push([...args]);
        return runs[Math.min(calls.length, runs.length) - 1]!;
      },
    });
    return {
      read: (fresh: boolean) => made.read(fresh, now),
      calls,
      pass: (ms: number) => (now += ms),
    };
  };

  it("runs `claude mcp list` with a fixed argument list", async () => {
    const { read, calls } = reader([ok(OUTPUT)]);
    const answer = await read(false);
    expect(calls).toEqual([["mcp", "list"]]);
    expect(answer.status).toBe("read");
    expect(answer.connectors).toHaveLength(4);
    expect(answer.checkedAt).toBe(1_000_000);
  });

  it("reuses an answer for a minute, and not when a fresh one is asked for", async () => {
    const { read, calls, pass } = reader([ok(OUTPUT)]);
    await read(false);
    pass(ACCOUNT_CONNECTORS_REUSE_MS - 1);
    await read(false);
    expect(calls).toHaveLength(1);
    await read(true);
    expect(calls).toHaveLength(2);
    pass(ACCOUNT_CONNECTORS_REUSE_MS);
    await read(false);
    expect(calls).toHaveLength(3);
  });

  it("shares one run between plain askers that overlap", async () => {
    const { read, calls } = reader([ok(OUTPUT)]);
    const [first, second] = await Promise.all([read(false), read(false)]);
    expect(calls).toHaveLength(1);
    expect(second).toBe(first);
  });

  it("gives a fresh ask its own run after the one in flight, shared by later fresh asks", async () => {
    const { read, calls } = reader([ok(""), ok(OUTPUT)]);
    const [early, fresh, alsoFresh] = await Promise.all([read(false), read(true), read(true)]);
    expect(calls).toHaveLength(2);
    expect(early.connectors).toHaveLength(0);
    expect(fresh.connectors).toHaveLength(4);
    expect(alsoFresh).toBe(fresh);
    // The queue is empty again: the next fresh ask runs at once.
    await read(true);
    expect(calls).toHaveLength(3);
  });

  it("queues another run for a fresh ask made while the queued run is itself in flight", async () => {
    const gates: Array<() => void> = [];
    const made = makeAccountConnectorsReader({
      run: () => new Promise((done) => gates.push(() => done(ok(OUTPUT)))),
    });
    const open = async () => {
      // Let the queued run start before the next gate is looked for.
      for (let turn = 0; turn < 5; turn += 1) await Promise.resolve();
      gates.shift()!();
    };
    const first = made.read(false, 1);
    const second = made.read(true, 2);
    await open();
    await first;
    // The second run is in flight now: a fresh ask must not be handed it.
    for (let turn = 0; turn < 5; turn += 1) await Promise.resolve();
    expect(gates).toHaveLength(1);
    const third = made.read(true, 3);
    // A plain ask meanwhile waits for the run in flight instead of the kept answer.
    const plain = made.read(false, 3);
    await open();
    expect((await second).checkedAt).toBe(2);
    expect(await plain).toBe(await second);
    await open();
    expect((await third).checkedAt).toBe(3);
    expect(gates).toHaveLength(0);
  });

  it("never runs two at once, even for an ask made the moment a run ends", async () => {
    const gates: Array<() => void> = [];
    let atOnce = 0;
    let most = 0;
    const made = makeAccountConnectorsReader({
      run: () =>
        new Promise((done) => {
          most = Math.max(most, (atOnce += 1));
          gates.push(() => {
            atOnce -= 1;
            done(ok(OUTPUT));
          });
        }),
    });
    const first = made.read(false, 1);
    // Attached before the fresh ask, so it runs first when the first run ends.
    const eager = first.then(() => made.read(true, 5));
    const second = made.read(true, 2);
    gates.shift()!();
    await first;
    for (let turn = 0; turn < 10; turn += 1) await Promise.resolve();
    expect(gates).toHaveLength(1);
    // A plain ask now waits for the run in flight, not for the answer kept from the first.
    const plain = made.read(false, 6);
    gates.shift()!();
    expect((await second).checkedAt).toBe(2);
    expect(await plain).toBe(await second);
    for (let turn = 0; turn < 10; turn += 1) await Promise.resolve();
    gates.shift()!();
    expect((await eager).checkedAt).toBe(5);
    expect(most).toBe(1);
    expect(gates).toHaveLength(0);
  });

  it("never reuses a read that failed", async () => {
    const { read, calls } = reader([
      { exitCode: 1, stdout: "", stderr: "Please run /login" },
      ok(OUTPUT),
    ]);
    expect((await read(false)).status).toBe("signed_out");
    expect((await read(false)).status).toBe("read");
    expect(calls).toHaveLength(2);
  });

  it("reports a command that is missing, timed out or signed out, with no connectors", async () => {
    for (const [run, status] of [
      [{ exitCode: null, stdout: "", stderr: "", missing: true }, "unavailable"],
      [{ exitCode: null, stdout: OUTPUT, stderr: "" }, "unavailable"],
      [{ exitCode: 1, stdout: "", stderr: "Please run /login" }, "signed_out"],
    ] as const) {
      const answer = await reader([run]).read(true);
      expect(answer).toMatchObject({ status, connectors: [] });
    }
  });

  it("answers unavailable when the command cannot be started at all", async () => {
    const made = makeAccountConnectorsReader({
      run: async () => {
        throw new Error("spawn failed");
      },
    });
    expect(await made.read(true, 5)).toEqual({
      status: "unavailable",
      checkedAt: 5,
      connectors: [],
    });
  });
});
