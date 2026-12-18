// Invented Usage > Machines data (increment 1938): eight machines, ten providers, long
// names, two accounts that mask alike, one login held twice, an API-key model and a
// machine out of reach. Every name, address and amount is made up.
import type {
  ServerProvider,
  UsageDay,
  UsageLimitHistorySeries,
  UsageMachineReport,
} from "@specweave-studio/contracts";
import { usageAccountKey } from "@specweave-studio/shared/usageAccountKey";

export const NOW = Date.parse("2026-12-18T15:00:00.000Z");
const HOUR = 3_600_000;
const DAY = 24 * HOUR;
export const SINCE_DAY = "2026-11-19";
export const UNTIL_DAY = "2026-12-18";
const ICON = "https://cdn.agentclientprotocol.com/registry/v1/latest";

export interface FixtureMachine {
  readonly id: string;
  readonly name: string;
  readonly short: string;
  readonly color: "violet" | "teal" | "amber" | "rose" | "blue" | "green" | "orange" | "slate";
  readonly connected: boolean;
  readonly providers: readonly ServerProvider[];
  /** Relative weight of its use. */
  readonly weight: number;
}

function provider(
  over: Partial<ServerProvider> & Pick<ServerProvider, "instanceId" | "driver">,
): ServerProvider {
  return {
    enabled: true,
    installed: true,
    version: null,
    status: "ready",
    auth: { status: "authenticated" },
    checkedAt: new Date(NOW - 5 * 60_000).toISOString(),
    models: [],
    slashCommands: [],
    skills: [],
    ...over,
  } as ServerProvider;
}

const claude = (email: string, label = "Claude Ultra") =>
  provider({
    instanceId: "claudeAgent" as never,
    driver: "claudeAgent" as never,
    auth: { status: "authenticated", email, label } as never,
  });
const codex = (email: string, label = "ChatGPT Pro 500 Subscription") =>
  provider({
    instanceId: "codex" as never,
    driver: "codex" as never,
    auth: { status: "authenticated", email, label } as never,
  });
const antigravity = (email: string) =>
  provider({
    instanceId: "antigravity" as never,
    driver: "antigravity" as never,
    auth: { status: "authenticated", email, label: "Google AI Ultra for Business" } as never,
  });
const registry = (instanceId: string, displayName: string, agent: string, login: string | null) =>
  provider({
    instanceId: instanceId as never,
    driver: "acpRegistry" as never,
    displayName,
    iconUrl: `${ICON}/${agent}.svg`,
    auth: (login ? { status: "authenticated", login } : { status: "unknown" }) as never,
  });
const deepseek = () =>
  provider({
    instanceId: "claudeAgent_deepseek" as never,
    driver: "claudeAgent" as never,
    displayName: "DeepSeek",
    openModelPreset: "deepseek",
    auth: { status: "authenticated", type: "apiKey", label: "Your key" } as never,
  });
const signedOut = (instanceId: string, driver: string) =>
  provider({
    instanceId: instanceId as never,
    driver: driver as never,
    auth: { status: "unauthenticated" } as never,
  });

const A = "alex.rivers@example.com";
const A2 = "alex.rowers@example.com"; // masks like A
const B = "morgan.lee@example.org";
const copilot = (n: string) =>
  registry(`acpRegistry_github_copilot${n}`, "GitHub Copilot", "github-copilot-cli", "octo-dev");
const copilotWork = () =>
  registry(
    "acpRegistry_github_copilot_work",
    "GitHub Copilot",
    "github-copilot-cli",
    "octo-dev-enterprise",
  );
const gemini = () => registry("acpRegistry_gemini_cli", "Gemini CLI", "gemini", null);
const devin = () => registry("acpRegistry_devin", "Devin", "devin", "devin-team-account");
const grok = () =>
  registry(
    "acpRegistry_grok_build",
    "Grok Build Agent With An Unusually Long Registry Name",
    "grok-build",
    "grok-builder",
  );

export const MACHINES: readonly FixtureMachine[] = [
  {
    id: "env-studio",
    name: "Studio Mac",
    short: "SM",
    color: "violet",
    connected: true,
    weight: 10,
    providers: [
      claude(A),
      codex(B),
      antigravity(A),
      copilot(""),
      copilot("_2"),
      gemini(),
      deepseek(),
    ],
  },
  {
    id: "env-travel",
    name: "Travel Laptop With A Very Long Machine Name",
    short: "TL",
    color: "rose",
    connected: true,
    weight: 6,
    providers: [
      claude(A2, "Claude Max Twenty Times Annual"),
      codex(B),
      antigravity(A),
      copilotWork(),
      gemini(),
      devin(),
      grok(),
    ],
  },
  {
    id: "env-build",
    name: "Build Server",
    short: "BS",
    color: "amber",
    connected: true,
    weight: 3,
    providers: [claude(A), codex(B), copilot(""), grok()],
  },
  {
    id: "env-win",
    name: "Windows Desktop",
    short: "WD",
    color: "teal",
    connected: true,
    weight: 1,
    providers: [
      claude(A2),
      codex(B),
      antigravity(A),
      signedOut("acpRegistry_gemini_cli", "acpRegistry"),
    ],
  },
  {
    id: "env-mini",
    name: "Linux Mini",
    short: "LM",
    color: "blue",
    connected: true,
    weight: 0.5,
    providers: [signedOut("claudeAgent", "claudeAgent"), codex(B), antigravity(A), devin()],
  },
  {
    id: "env-imac",
    name: "Office iMac",
    short: "OI",
    color: "green",
    connected: true,
    weight: 0,
    providers: [claude(A), codex(B), deepseek()],
  },
  {
    id: "env-spare",
    name: "Spare Mac mini",
    short: "SP",
    color: "slate",
    connected: true,
    weight: 0.2,
    providers: [claude(A), codex(B)],
  },
  {
    id: "env-cloud",
    name: "cloud-runner-env-0a1b2c3d",
    short: "CR",
    color: "orange",
    connected: false,
    weight: 2,
    providers: [],
  },
];

const MODELS: Record<string, readonly string[]> = {
  claudeAgent: ["claude-opus-5-5", "claude-sonnet-5-5", "claude-haiku-5-5"],
  codex: ["gpt-6.3-astra", "gpt-6.2-sol"],
  antigravity: ["gemini-4-neon"],
  acpRegistry: ["copilot-default"],
  deepseek: ["deepseek-v4"],
};
const PRICE: Record<string, number> = {
  claudeAgent: 0.000018,
  codex: 0.000011,
  antigravity: 0.000006,
  acpRegistry: 0,
  deepseek: 0.0000009,
};
const PROJECTS = [
  { projectId: "p-specweave", title: "specweave" },
  { projectId: "p-site", title: "Marketing site with a long project title for wrapping" },
  { projectId: "p-mobile", title: "Mobile app" },
];

/** Deterministic noise in [0, 1). */
function noise(seed: number): number {
  const x = Math.sin(seed * 12.9898) * 43758.5453;
  return x - Math.floor(x);
}

function dayOf(at: number): UsageDay {
  return new Date(at).toISOString().slice(0, 10) as UsageDay;
}

export function reportOf(machine: FixtureMachine, index: number): UsageMachineReport {
  const keys = machine.providers
    .filter((entry) => entry.auth.status === "authenticated")
    .map((entry) => ({ key: usageAccountKey(entry), entry }));
  const cells: UsageMachineReport["cells"][number][] = [];
  const hourly: UsageMachineReport["hourly"][number][] = [];
  const start = Date.parse(`${SINCE_DAY}T12:00:00.000Z`);
  for (let day = 0; day < 30; day += 1) {
    keys.forEach(({ key, entry }, k) => {
      if (machine.weight === 0) return;
      const family = entry.openModelPreset ?? entry.driver;
      const quiet = family === "antigravity" || (family === "acpRegistry" && k % 2 === 1);
      if (quiet && day % 9 !== 0) return;
      const burst = day > 22 && day < 27 ? 4 : 1;
      MODELS[family]!.forEach((model, m) => {
        const tokens = Math.round(
          (machine.weight * burst * 900_000 * noise(index * 97 + day * 13 + k * 7 + m)) / (m + 1),
        );
        if (tokens === 0) return;
        const origin = m === 0 && k === 0 && day % 3 === 0 ? "native" : "app";
        const requests = Math.max(1, Math.round(tokens / 40_000));
        cells.push({
          day: dayOf(start + day * DAY),
          accountKey: key,
          model,
          origin,
          ...(origin === "app"
            ? { projectId: PROJECTS[(day + m) % PROJECTS.length]!.projectId }
            : {}),
          tokens,
          costUsd: Math.round(tokens * (PRICE[family] ?? 0) * 100) / 100,
          requests,
          unpricedRequests: family === "acpRegistry" ? requests : 0,
          sessions: 1,
        } as never);
      });
    });
  }
  // Hourly use for the last fourteen days, for the outside estimate and the reset cut.
  const hourlySinceMs = NOW - 14 * DAY;
  for (let at = hourlySinceMs - (hourlySinceMs % HOUR); at < NOW; at += HOUR) {
    keys.forEach(({ key, entry }, k) => {
      if (machine.weight === 0 || (entry.openModelPreset ?? entry.driver) !== "claudeAgent") return;
      const tokens = Math.round(machine.weight * 30_000 * noise(at / HOUR + index + k));
      hourly.push({
        hourStartMs: at,
        accountKey: key,
        origin: "app",
        tokens,
        costUsd: Math.round(tokens * PRICE.claudeAgent! * 100) / 100,
        requests: 1,
      } as never);
    });
  }
  return {
    version: 2,
    readAt: new Date(NOW - 60_000).toISOString(),
    timeZone: "UTC",
    sinceDay: SINCE_DAY as UsageDay,
    untilDay: UNTIL_DAY as UsageDay,
    accounts: keys.map(({ key, entry }) => ({
      accountKey: key,
      driver: entry.driver,
      ...(entry.displayName ? { label: entry.displayName } : {}),
      identity: "recorded",
      signedIn: true,
    })) as never,
    sources: [],
    projects: PROJECTS as never,
    cells,
    hourly,
    hourlySinceMs,
  } as UsageMachineReport;
}

/** The out-of-reach machine's report, kept from an earlier visit. */
export const KEPT_REPORT = (() => {
  const machine = { ...MACHINES[7]!, providers: [claude(A), codex(B)] };
  return { ...reportOf(machine, 7), readAt: new Date(NOW - 7 * DAY).toISOString() };
})();

/** The Claude account's weekly limit, so its bar can show use on no reporting machine. */
export const HISTORIES: ReadonlyArray<ReadonlyArray<UsageLimitHistorySeries>> = [
  [
    {
      accountKey: `claudeAgent:${A}`,
      driver: "claudeAgent",
      windowId: "seven_day",
      windowKind: "weekly",
      windowDurationMins: 7 * 24 * 60,
      samples: Array.from({ length: 14 * 24 + 1 }, (_, hour) => {
        const at = NOW - 14 * DAY + hour * HOUR;
        const resetAt = NOW - 4 * DAY;
        const since = at >= resetAt ? at - resetAt : at - (resetAt - 7 * DAY);
        return {
          at: new Date(at).toISOString(),
          usedPercent: Math.min(100, (since / HOUR) * 0.55),
          resetsAt: new Date(at >= resetAt ? resetAt + 7 * DAY : resetAt).toISOString(),
        };
      }),
    } as unknown as UsageLimitHistorySeries,
  ],
];
