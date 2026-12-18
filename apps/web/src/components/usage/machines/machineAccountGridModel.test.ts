import type { ServerProvider } from "@specweave-studio/contracts";
import type { ShareReport } from "@specweave-studio/shared/usageMachineShare";
import { describe, expect, it } from "vite-plus/test";

import { buildAccountGrid, type GridMachineSource } from "./machineAccountGridModel";

function provider(
  overrides: Partial<Omit<ServerProvider, "auth">> & {
    readonly auth?: Partial<ServerProvider["auth"]>;
  },
): ServerProvider {
  const { auth, ...rest } = overrides;
  return {
    instanceId: "claudeAgent",
    driver: "claudeAgent",
    enabled: true,
    installed: true,
    version: "1",
    status: "ready",
    checkedAt: "2026-11-30T12:00:00.000Z",
    models: [],
    ...rest,
    auth: { status: "authenticated", ...auth },
  } as unknown as ServerProvider;
}

function report(cells: ReadonlyArray<{ accountKey: string; day: string; costUsd: number }>) {
  return {
    cells: cells.map((cell) => ({ ...cell, tokens: 100, model: "m", origin: "app" })),
  } as unknown as ShareReport;
}

const claude = (email: string, label = "Claude Max") => provider({ auth: { email, label } });
const codex = (email: string) =>
  provider({
    instanceId: "codex",
    driver: "codex",
    auth: { email, label: "ChatGPT Pro" },
  } as never);

const range = { drivers: new Set<string>(), sinceDay: "2026-11-01", untilDay: "2026-11-30" };

describe("buildAccountGrid", () => {
  it("uses only the selected days or this machine's per-account reset totals", () => {
    const accountKey = "claudeAgent:test@example.com";
    const machines = [
      {
        machineId: "a",
        name: "A",
        online: true,
        providers: [claude("test@example.com")],
        report: report([
          { accountKey, day: "2026-11-01", costUsd: 80 },
          { accountKey, day: "2026-11-30", costUsd: 5 },
        ]),
      },
    ];
    const input = { ...range, sinceDay: "2026-11-30", machines };
    expect(buildAccountGrid(input).rows[0]?.cells[0]?.usage?.costUsd).toBe(5);
    expect(
      buildAccountGrid({
        ...input,
        resetUsage: [
          { accountKey, machineId: "a", tokens: 20, costUsd: 2 },
          { accountKey, machineId: "b", tokens: 100, costUsd: 10 },
        ],
      }).rows[0]?.cells[0]?.usage?.costUsd,
    ).toBe(2);
  });
  it("keeps a DeepSeek preset out of the Claude account and column", () => {
    const deep = provider({
      instanceId: "claudeAgent_deepseek",
      openModelPreset: "deepseek",
      displayName: "DeepSeek",
    } as never);
    const grid = buildAccountGrid({
      ...range,
      machines: [
        {
          machineId: "one",
          name: "Machine",
          online: true,
          providers: [deep, claude("test@example.com")],
          report: report([
            { accountKey: "claudeAgent:test@example.com", day: "2026-11-20", costUsd: 5 },
            { accountKey: "deepseek:instance:claudeAgent_deepseek", day: "2026-11-20", costUsd: 8 },
          ]),
        },
      ],
    });
    expect(grid.columns.map((c) => c.label)).toEqual(["Claude", "DeepSeek"]);
    expect(grid.rows[0]?.cells.map((c) => [c?.usage?.costUsd, c?.otherUsage?.costUsd])).toEqual([
      [5, 0],
      [8, 0],
    ]);
  });
  it("lays machines against providers with account, plan, sign-in and the period's use", () => {
    const machines: GridMachineSource[] = [
      {
        machineId: "studio",
        name: "studio",
        online: true,
        providers: [claude("admin@example.com"), codex("anton@example.com")],
        report: report([
          // Use charged to an earlier account of the same provider still counts here.
          { accountKey: "claudeAgent:sales@example.com", day: "2026-11-20", costUsd: 5 },
          { accountKey: "claudeAgent:admin@example.com", day: "2026-11-29", costUsd: 7 },
          { accountKey: "claudeAgent:unknown", day: "2026-11-02", costUsd: 1 },
          { accountKey: "claudeAgent:admin@example.com", day: "2026-10-31", costUsd: 100 },
          { accountKey: "codex:anton@example.com", day: "2026-11-29", costUsd: 2 },
        ]),
      },
      {
        machineId: "laptop",
        name: "Laptop",
        online: true,
        providers: [claude("dana@work.example.com")],
        report: null,
      },
    ];
    const grid = buildAccountGrid({ machines, ...range });
    expect(grid.columns.map((column) => column.label)).toEqual(["Claude", "Codex"]);
    expect(grid.rows[0]!.cells[0]).toEqual({
      accounts: [
        {
          email: "a••••n@ex••••le.com #1",
          plan: "Claude Max",
          signIn: "in",
          instance: null,
          perToken: false,
        },
      ],
      // The signed-in account's own use, and what earlier or unnamed accounts used here.
      usage: { costUsd: 7, tokens: 100, requests: 0, unpricedRequests: 0 },
      otherUsage: { costUsd: 6, tokens: 200, requests: 0, unpricedRequests: 0 },
    });
    expect(grid.rows[0]!.cells[1]!.accounts[0]!.email).toBe("a••••n@ex••••le.com #2");
    expect(grid.rows[0]!.cells[1]!.usage).toMatchObject({ costUsd: 2, tokens: 100 });
    expect(grid.rows[1]!.cells[0]!.accounts[0]!.email).toBe("d••••a@••••.ex••••le.com");
    // No report: the account still shows, the use is unknown rather than zero.
    expect(grid.rows[1]!.cells[0]!.usage).toBeNull();
    expect(grid.rows[1]!.cells[0]!.otherUsage).toBeNull();
    expect(grid.rows[1]!.cells[1]).toBeNull();
  });

  it("shows an offline machine's last known account and when it was read", () => {
    const grid = buildAccountGrid({
      machines: [
        {
          machineId: "linux",
          name: "linux-box",
          online: false,
          providers: [
            provider({
              checkedAt: "2026-11-27T15:00:00.000Z",
              auth: { status: "unknown" },
              lastKnownAuth: { status: "authenticated", email: "admin@example.com" },
            } as never),
          ],
          report: null,
        },
      ],
      ...range,
    });
    expect(grid.rows[0]).toMatchObject({
      online: false,
      readAt: "2026-11-27T15:00:00.000Z",
      cells: [{ accounts: [{ email: "a••••n@ex••••le.com", signIn: "in" }] }],
    });
  });

  it("lists every account of a provider a machine has twice, signed-in first, and skips disabled ones", () => {
    const grid = buildAccountGrid({
      machines: [
        {
          machineId: "lab",
          name: "lab",
          online: true,
          providers: [
            provider({
              instanceId: "claude_two",
              displayName: "Claude work",
              auth: { status: "unauthenticated" },
            } as never),
            provider({ displayName: "Claude", auth: { email: "a@example.com" } } as never),
            provider({ instanceId: "claude_off", enabled: false } as never),
          ],
          report: null,
        },
      ],
      ...range,
    });
    expect(grid.rows[0]!.cells[0]!.accounts).toEqual([
      {
        email: "a••••@ex••••le.com",
        plan: null,
        signIn: "in",
        instance: "Claude",
        perToken: false,
      },
      { email: null, plan: null, signIn: "out", instance: "Claude work", perToken: false },
    ]);
  });

  it("counts requests and requests without a price, and names a per-token sign-in", () => {
    const grid = buildAccountGrid({
      machines: [
        {
          machineId: "desk",
          name: "desk",
          online: true,
          providers: [
            provider({
              instanceId: "claudeAgent_deepseek",
              displayName: "DeepSeek",
              openModelPreset: "deepseek",
              auth: { status: "authenticated", type: "apiKey", label: "Your key" },
            } as never),
          ],
          report: {
            cells: [
              {
                day: range.sinceDay,
                accountKey: "deepseek:instance:claudeAgent_deepseek",
                model: "deepseek-v4",
                origin: "app",
                tokens: 50,
                costUsd: 0.5,
                requests: 3,
                unpricedRequests: 1,
                sessions: 1,
              },
            ],
          } as never,
        },
      ],
      ...range,
    });
    const cell = grid.rows[0]!.cells[0]!;
    expect(cell.accounts[0]!.perToken).toBe(true);
    expect(cell.usage).toEqual({ costUsd: 0.5, tokens: 50, requests: 3, unpricedRequests: 1 });
  });

  it("does not call a local open-model runtime billed per token", () => {
    const grid = buildAccountGrid({
      machines: [
        {
          machineId: "desk",
          name: "desk",
          online: true,
          providers: [
            provider({
              instanceId: "claudeAgent_ollama",
              displayName: "Ollama",
              openModelPreset: "ollama",
              // A failed status check leaves no "local" auth type; the preset still says local.
              auth: { status: "unknown", type: "status-check-failed" },
            } as never),
          ],
          report: {
            cells: [
              {
                day: range.sinceDay,
                accountKey: "ollama:instance:claudeAgent_ollama",
                model: "qwen3",
                origin: "app",
                tokens: 50,
                costUsd: 0,
                requests: 3,
                unpricedRequests: 3,
                sessions: 1,
              },
            ],
          } as never,
        },
      ],
      ...range,
    });
    expect(grid.rows[0]!.cells[0]!.accounts[0]!.perToken).toBe(false);
  });

  it("leaves out a provider no machine is signed in to or used", () => {
    const grid = buildAccountGrid({
      machines: [
        {
          machineId: "studio",
          name: "studio",
          online: true,
          providers: [
            claude("a@example.com"),
            provider({ instanceId: "muse", driver: "muse", displayName: "Muse" } as never),
          ],
          report: report([]),
        },
      ],
      ...range,
    });
    expect(grid.columns.map((column) => column.key)).toEqual(["claudeAgent"]);
  });

  it("names an unseen machine's accounts from its kept report", () => {
    const grid = buildAccountGrid({
      machines: [
        {
          machineId: "win",
          name: "win",
          online: false,
          providers: [],
          report: {
            readAt: "2026-11-28T09:00:00.000Z",
            accounts: [
              { accountKey: "claudeAgent:a@example.com", driver: "claudeAgent", signedIn: true },
              { accountKey: "codex:old@example.com", driver: "codex", signedIn: false },
            ],
            cells: [
              {
                accountKey: "claudeAgent:a@example.com",
                day: "2026-11-20",
                costUsd: 4,
                tokens: 10,
              },
            ],
          } as unknown as ShareReport,
        },
      ],
      ...range,
    });
    expect(grid.columns.map((column) => column.label)).toEqual(["Claude"]);
    expect(grid.rows[0]).toMatchObject({
      readAt: "2026-11-28T09:00:00.000Z",
      cells: [
        {
          accounts: [{ email: "a••••@ex••••le.com", signIn: "reported" }],
          usage: { costUsd: 4, tokens: 10 },
        },
      ],
    });
  });

  it("gives each hosted agent its own column and only its own use", () => {
    const copilot = provider({
      instanceId: "acpRegistry_copilot",
      driver: "acpRegistry",
      displayName: "GitHub Copilot",
      auth: { login: "alexrivers" },
    } as never);
    const devin = provider({
      instanceId: "acpRegistry_devin",
      driver: "acpRegistry",
      displayName: "Devin",
      auth: { status: "unauthenticated" },
    } as never);
    const grid = buildAccountGrid({
      machines: [
        {
          machineId: "studio",
          name: "studio",
          online: true,
          providers: [copilot, devin],
          report: report([
            { accountKey: "acpRegistry:login:alexrivers", day: "2026-11-20", costUsd: 3 },
            { accountKey: "acpRegistry:instance:acpRegistry_devin", day: "2026-11-20", costUsd: 4 },
          ]),
        },
      ],
      ...range,
    });
    expect(grid.columns.map((column) => column.label)).toEqual(["Devin", "GitHub Copilot"]);
    expect(grid.rows[0]!.cells.map((cell) => cell!.usage!.costUsd)).toEqual([4, 3]);
    expect(grid.rows[0]!.cells[1]!.accounts[0]!.email).toBe("alexrivers");
  });

  it("keeps the columns the Providers filter names, one registry agent at a time", () => {
    const copilot = provider({
      instanceId: "acpRegistry_copilot",
      driver: "acpRegistry",
      displayName: "GitHub Copilot",
      auth: { login: "alexrivers" },
    } as never);
    const machines: GridMachineSource[] = [
      {
        machineId: "studio",
        name: "studio",
        online: true,
        providers: [claude("admin@example.com"), copilot],
        report: null,
      },
    ];
    const only = (key: string) =>
      buildAccountGrid({ machines, ...range, drivers: new Set([key]) }).columns.map(
        (column) => column.key,
      );
    expect(only("acpRegistry:copilot")).toEqual(["acpRegistry:copilot"]);
    expect(only("claudeAgent")).toEqual(["claudeAgent"]);
    expect(only("acpRegistry")).toEqual(["acpRegistry:copilot"]);
    expect(only("acpRegistry:other")).toEqual([]);
  });
});
