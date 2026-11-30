// Synthetic data only: no server, account, provider or store.
import type { ServerProvider } from "@specweave-studio/contracts";
import type { ShareReport } from "@specweave-studio/shared/usageMachineShare";
import { createRoot } from "react-dom/client";

import { MachineAccountGrid } from "../../src/components/usage/machines/MachineAccountGrid";
import { buildAccountGrid } from "../../src/components/usage/machines/machineAccountGridModel";
import { applyThemePalette } from "../../src/themePalette";
import "./fixture.css";

const params = new URLSearchParams(location.search);
const dark = params.get("theme") === "dark";
document.documentElement.classList.toggle("dark", dark);
applyThemePalette("studio-chat", dark ? "dark" : "light");

function provider(
  driver: string,
  auth: Partial<ServerProvider["auth"]>,
  extra: Record<string, unknown> = {},
): ServerProvider {
  return {
    instanceId: driver,
    driver,
    enabled: true,
    installed: true,
    version: "1",
    status: "ready",
    checkedAt: "2026-11-27T15:00:00.000Z",
    models: [],
    ...extra,
    auth: { status: "authenticated", ...auth },
  } as unknown as ServerProvider;
}

const claude = (email: string, plan = "Claude Max 20x") =>
  provider("claudeAgent", { email, label: plan });
const codex = (email: string) => provider("codex", { email, label: "ChatGPT Pro" });
const copilot = (login: string) =>
  provider(
    "acpRegistry",
    { login, label: "Copilot Enterprise" },
    {
      instanceId: "acpRegistry_copilot",
      displayName: "GitHub Copilot",
    },
  );

function report(rows: ReadonlyArray<readonly [string, number]>): ShareReport {
  return {
    cells: rows.map(([accountKey, costUsd]) => ({
      day: "2026-11-20",
      accountKey,
      costUsd,
      tokens: Math.round(costUsd * 1000),
      model: "m",
      origin: "app",
    })),
  } as unknown as ShareReport;
}

const grid = buildAccountGrid({
  drivers: new Set(params.get("driver") ? [params.get("driver")!] : []),
  sinceDay: "2026-11-01",
  untilDay: "2026-11-30",
  machines: [
    {
      machineId: "m4",
      name: "m4",
      online: true,
      providers: [claude("admin@example.com"), codex("owner@example.com"), copilot("alexrivers")],
      report: report([
        ["claudeAgent:admin@example.com", 9_120.4],
        ["claudeAgent:unknown", 3_651.25],
        ["codex:owner@example.com", 412.08],
        ["acpRegistry:login:alexrivers", 38.5],
      ]),
    },
    {
      machineId: "m5",
      name: "M5",
      online: true,
      providers: [claude("owner.name@example.org", "Claude Ultra"), codex("owner@example.com")],
      report: report([
        ["claudeAgent:owner.name@example.org", 6_836.43],
        ["codex:owner@example.com", 235.51],
      ]),
    },
    {
      machineId: "m1",
      name: "m1",
      online: true,
      providers: [
        claude("marketing@example.com"),
        provider("codex", { status: "unauthenticated" }),
      ],
      report: report([["claudeAgent:marketing@example.com", 693]]),
    },
    {
      machineId: "m3",
      name: "m3",
      online: true,
      providers: [claude("admin@example.com"), codex("owner@example.com"), copilot("alexrivers")],
      report: report([["claudeAgent:admin@example.com", 204.78]]),
    },
    {
      machineId: "linux-mini",
      name: "linux-mini",
      online: false,
      providers: [
        provider(
          "claudeAgent",
          { status: "unknown" },
          {
            lastKnownAuth: {
              status: "authenticated",
              email: "admin@example.com",
              label: "Claude Max 20x",
            },
          },
        ),
        codex("owner@example.com"),
      ],
      report: report([["claudeAgent:admin@example.com", 1_027.03]]),
    },
    {
      machineId: "win",
      name: "win",
      online: true,
      providers: [claude("owner.name@example.org", "Claude Ultra")],
      report: report([]),
    },
  ],
});

const COLORS: Record<string, string> = {
  m4: "rose",
  m5: "violet",
  m1: "orange",
  m3: "slate",
  "linux-mini": "blue",
  win: "teal",
};
const identityOf = (machineId: string) =>
  ({ name: machineId, color: COLORS[machineId] ?? "slate" }) as never;

createRoot(document.getElementById("root")!).render(
  <div style={{ padding: 24, maxWidth: 1100 }}>
    <MachineAccountGrid grid={grid} identityOf={identityOf} rangeLabel="Nov 1 to Nov 30" />
  </div>,
);
