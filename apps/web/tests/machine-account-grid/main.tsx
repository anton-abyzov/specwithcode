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

const grok = (email: string) => provider("grok", { email, label: "SuperGrok" });
const cursor = (email: string) => provider("cursor", { email, label: "Cursor Ultra" });
const antigravity = (email: string) => provider("antigravity", { email, label: "Google AI Ultra" });
const opencode = () => provider("opencode", { status: "unauthenticated" });
// Agents with no account to show: left out of the grid.
const devin = () =>
  provider("acpRegistry", {}, { instanceId: "acpRegistry_devin", displayName: "Devin" });
const muse = () => provider("muse", {}, { displayName: "Muse" });
const all = (claudeAccount: ServerProvider) => [
  claudeAccount,
  codex("owner@example.com"),
  grok("owner@example.com"),
  cursor("owner@example.com"),
  antigravity("owner@example.com"),
  copilot("alexrivers"),
  opencode(),
  devin(),
  muse(),
];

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
      machineId: "studio",
      name: "studio",
      online: true,
      providers: all(claude("admin@example.com")),
      report: report([
        ["claudeAgent:admin@example.com", 9_120.4],
        ["claudeAgent:marketing@example.com", 1_210.11],
        ["grok:owner@example.com", 61.2],
        ["claudeAgent:unknown", 3_651.25],
        ["codex:owner@example.com", 412.08],
        ["acpRegistry:login:alexrivers", 38.5],
      ]),
    },
    {
      machineId: "laptop",
      name: "Laptop",
      online: true,
      providers: all(claude("owner.name@example.org", "Claude Ultra")),
      report: report([
        ["claudeAgent:owner.name@example.org", 6_836.43],
        ["codex:owner@example.com", 235.51],
      ]),
    },
    {
      machineId: "lab",
      name: "lab",
      online: true,
      providers: [
        claude("marketing@example.com"),
        provider("codex", { status: "unauthenticated" }),
      ],
      report: report([["claudeAgent:marketing@example.com", 693]]),
    },
    {
      machineId: "desk",
      name: "desk",
      online: true,
      providers: [claude("admin@example.com"), codex("owner@example.com"), copilot("alexrivers")],
      report: report([["claudeAgent:admin@example.com", 204.78]]),
    },
    {
      machineId: "linux-box",
      name: "linux-box",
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
  studio: "rose",
  laptop: "violet",
  lab: "orange",
  desk: "slate",
  "linux-box": "blue",
  win: "teal",
};
const identityOf = (machineId: string) =>
  ({ name: machineId, color: COLORS[machineId] ?? "slate" }) as never;

createRoot(document.getElementById("root")!).render(
  <div style={{ padding: 24 }}>
    <MachineAccountGrid grid={grid} identityOf={identityOf} rangeLabel="Nov 1 to Nov 30" />
  </div>,
);
