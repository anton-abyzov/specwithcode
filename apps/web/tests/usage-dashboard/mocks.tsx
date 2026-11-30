// Synthetic history only. No server, credentials, accounts or store.
import { Atom } from "effect/reactivity";
import {
  EnvironmentId,
  USAGE_CONTRACT_VERSION,
  type UsageBucket,
} from "@specweave-studio/contracts";
import { mergeUsage } from "@specweave-studio/shared/usageMerge";
import { useMemo } from "react";
import { enumerateHourStarts } from "@specweave-studio/shared/usageFormat";
import { deliveredFixtureReport } from "./deliveredFixture";
const id = EnvironmentId.make("dashboard-fixture");
const now = Date.now();
const params = new URLSearchParams(location.search);
const providers = [
  { driver: "claudeAgent", auth: { status: "authenticated", apiKeyBilling: true } },
  {
    driver: "codex",
    auth: { status: "authenticated", type: "chatgpt" },
    usageLimits: {
      checkedAt: new Date(now).toISOString(),
      windows: [
        {
          id: "weekly",
          label: "Weekly",
          kind: "weekly",
          usedPercent: 38,
          resetsAt: new Date(now + 86400000).toISOString(),
        },
      ],
    },
  },
  // The owner's mix on November 30, 2026: three registry agents, and providers
  // that are off or not installed (1571).
  {
    driver: "acpRegistry",
    instanceId: "copilot",
    displayName: "GitHub Copilot",
    iconUrl: "https://cdn.agentclientprotocol.com/registry/v1/latest/github-copilot-cli.svg",
    auth: { status: "authenticated", email: "owner-personal" },
  },
  {
    driver: "acpRegistry",
    instanceId: "copilot-enterprise",
    displayName: "GitHub Copilot Enterprise",
    iconUrl: "https://cdn.agentclientprotocol.com/registry/v1/latest/github-copilot-cli.svg",
    auth: { status: "authenticated", email: "owner-work" },
  },
  {
    driver: "acpRegistry",
    instanceId: "gemini",
    displayName: "Gemini CLI",
    iconUrl: "https://cdn.agentclientprotocol.com/registry/v1/latest/gemini.svg",
    auth: { status: "authenticated" },
  },
  { driver: "antigravity", displayName: "Antigravity", auth: { status: "authenticated" } },
  { driver: "muse", displayName: "Muse Code", auth: { status: "authenticated" } },
  { driver: "cursor", displayName: "Cursor", enabled: false, auth: { status: "unknown" } },
  { driver: "grok", displayName: "Grok", enabled: false, auth: { status: "unknown" } },
  {
    driver: "opencode",
    displayName: "OpenCode",
    installed: false,
    auth: { status: "unknown" },
  },
  { driver: "pi", displayName: "Pi", installed: false, auth: { status: "unknown" } },
].map((p: any) => ({
  enabled: true,
  installed: true,
  ...p,
  displayName:
    p.driver === "claudeAgent" ? "Claude Code" : p.driver === "codex" ? "Codex" : p.displayName,
  instanceId: p.instanceId ?? p.driver,
  status: p.enabled === false ? "disabled" : "ready",
  models: [],
}));
export const environmentPresentations = {
  presentationsAtom: Atom.make(
    new Map([
      [
        id,
        {
          entry: { target: { label: "Fixture machine" } },
          connection: { phase: "connected" },
          serverConfig: {
            providers,
            environment: { capabilities: { usageDeliveredReport: true } },
          },
        },
      ],
    ]),
  ),
};
export const primaryServerKeybindingsAtom = Atom.make([]);
export const serverEnvironment = { refreshProviders: Symbol(), updateSettings: Symbol() };
export const usageDeliveredReport = Symbol("usageDeliveredReport");
export const useAtomCommand = (command?: unknown) =>
  command === usageDeliveredReport
    ? async ({ input }: { input: { sinceDay: string; untilDay: string; timeZone: string } }) => ({
        _tag: "Success",
        // Answers for exactly the asked range, as a real server does.
        value: { ...deliveredFixtureReport(), ...input },
      })
    : async () => {};
export const useMachineIdentities = () => (_id: string, label?: string) => ({
  name: label ?? "Fixture machine",
});
export const isElectron = false;
export const SidebarInset = ({ children, className, ...props }: any) => (
  <main {...props} className={`relative flex min-w-0 w-full flex-1 flex-col ${className ?? ""}`}>
    {children}
  </main>
);
const LIMIT_ROWS = [
  ["Fixture M4", "Claude", "Weekly", 67],
  ["Fixture M4", "Codex", "Weekly", 10],
  ["Fixture Pro", "Codex", "Weekly", 10],
  ["Fixture M1", "Claude", "5-hour", 100],
] as const;
// Synthetic rows standing in for the real Limits section, which reads live sign-ins.
export const UsageLimitsSection = () => (
  <section className="flex flex-col gap-2" data-testid="limits-fixture">
    <p className="text-sm text-muted-foreground">Limits fixture (synthetic rows)</p>
    {LIMIT_ROWS.map(([machine, provider, window, left]) => (
      <div
        key={`${machine}:${provider}`}
        className="grid grid-cols-[12rem_6rem_6rem_1fr_5rem] items-center gap-3 rounded-lg border px-4 py-3 text-sm"
      >
        <span className="text-foreground">{machine}</span>
        <span>{provider}</span>
        <span className="text-muted-foreground">{window}</span>
        <span className="h-1.5 rounded-full bg-muted">
          <span
            className="block h-full rounded-full bg-foreground/70"
            style={{ width: `${left}%` }}
          />
        </span>
        <span className="text-right tabular-nums">{left}% left</span>
      </div>
    ))}
  </section>
);
export const UsagePriceOverrides = () => null;
export const ensureLocalApi = () => ({ shell: { openExternal: () => {} } });
export const useNavigate = () => () => {};
export const useCanGoBack = () => false;
export const usePrimarySettings = () => "locale";
export const useEnvironmentScope = () => true;
export const useEnvironmentsWithScope = (
  environments: ReadonlyArray<{ readonly environmentId: string }>,
) => new Set(environments.map(({ environmentId }) => environmentId));
export const readEnvironmentScope = () => true;
export function mergeAnsweredUsage(
  environments: any[],
  keepBucket?: (bucket: UsageBucket) => boolean,
) {
  return mergeUsage(
    environments.map((e) => ({
      ...e,
      summary: {
        ...e.summary,
        buckets: keepBucket ? e.summary.buckets.filter(keepBucket) : e.summary.buckets,
      },
    })),
    USAGE_CONTRACT_VERSION,
  );
}
export function useUsage(window: any) {
  return useMemo(() => {
    const buckets: any[] = [];
    const days = [];
    for (
      let d = new Date(window.sinceDay + "T00:00:00Z");
      d.toISOString().slice(0, 10) <= window.untilDay;
      d.setUTCDate(d.getUTCDate() + 1)
    )
      days.push(d.toISOString().slice(0, 10));
    const periods = window.sinceTime
      ? enumerateHourStarts(window.sinceTime, window.untilTime).map((hourStart) => ({
          day: new Intl.DateTimeFormat("en-CA", {
            timeZone: window.timeZone,
            year: "numeric",
            month: "2-digit",
            day: "2-digit",
          }).format(new Date(hourStart)),
          hourStart,
        }))
      : days.map((day) => ({ day, hourStart: undefined }));
    periods.forEach(({ day, hourStart }, index) =>
      ["claude", "codex"].forEach((provider, n) => {
        if (params.has("insufficient") && index < periods.length - 2) return;
        const value = 12 + ((index * 17 + n * 11) % 60);
        const unpriced =
          params.has("unpriced") ||
          (provider === "claude" &&
            (index === 0 || (params.has("partial-cost") && index % 9 === 0)));
        buckets.push({
          sourceId: provider,
          provider,
          day,
          ...(hourStart ? { hourStart } : {}),
          model:
            provider === "claude"
              ? ["claude-opus-5.5", "claude-sonnet-5.5", "claude-haiku-5.5"][index % 3]
              : ["gpt-6.1-sol", "gpt-6-astra", "gpt-6-luna"][index % 3],
          serviceTier: "standard",
          speed: "standard",
          records: 12,
          unpricedRecords: unpriced ? 12 : 0,
          sessions: 12,
          costSource: unpriced ? "unpriced" : "modelPriced",
          costUsd: unpriced ? 0 : value,
          totals: {
            uncachedInputTokens: value * 13000,
            cachedInputTokens: value * 9000,
            cacheCreationTokens: value * 1000,
            outputTokens: value * 1800,
            reasoningTokens: 0,
          },
          categoryCostUsd: {
            input: unpriced ? 0 : value * 0.15,
            cacheRead: unpriced ? 0 : value * 0.35,
            cacheWrite: unpriced ? 0 : value * 0.2,
            output: unpriced ? 0 : value * 0.2,
          },
          cacheSavingsUsd: unpriced ? 0 : value * 0.3,
        });
      }),
    );
    const sources = ["claude", "codex"].map((provider) => ({
      sourceId: provider,
      distinctSessions: 64,
      status: params.has("partial") ? "partial" : "ok",
      message: null,
      scannedFiles: 64,
      skippedFiles: 0,
      malformedRecords: 0,
      fingerprint: {
        provider,
        hostId: "fixture",
        resolvedHomePath: "/fixture/" + provider,
        volumeId: provider,
      },
    }));
    const environments = [
      {
        environmentId: id,
        label: "Fixture machine",
        canReadDiagnostics: true,
        isPending: false,
        error: null,
        needsCursorKeychainAccess: false,
        summary: {
          contractVersion: USAGE_CONTRACT_VERSION,
          readAt: new Date(now - (params.has("stale") ? 2 * 60 * 60_000 : 0)).toISOString(),
          ...window,
          buckets,
          sources,
          pricing: { status: "fresh", source: "fixture", fetchedAt: null, knownModels: 2 },
          scanDurationMs: 1,
        },
      },
    ];
    return {
      merged: mergeAnsweredUsage(environments),
      environments,
      selectedEnvironments: environments,
      isPending: false,
      isPartial: false,
      refresh: async () => {},
    };
  }, [window]);
}
export const SidebarContent = ({ children, className }: any) => (
  <div className={className}>{children}</div>
);
export const SidebarGroup = ({ children, className }: any) => (
  <div className={className}>{children}</div>
);
export const SidebarMenu = ({ children, className }: any) => (
  <ul className={className}>{children}</ul>
);
export const SidebarMenuItem = ({ children, className }: any) => (
  <li className={className}>{children}</li>
);
export const SidebarMenuButton = ({ children, isActive, className, ...props }: any) => (
  <button type="button" data-active={isActive || undefined} className={className} {...props}>
    {children}
  </button>
);
export const ResetCredits = () => null;
export const useParams = () => ({});
export const environmentServerConfigsAtom = Atom.make(new Map());
export const environmentSummaries = {
  environmentIdsAtom: Atom.make([]),
  identitiesAtom: Atom.make(new Map()),
  pullRequestsSupportedAtom: Atom.make(false),
  machineByIdAtom: Atom.make(new Map()),
  connectedEnvironmentIdsAtom: Atom.make([]),
};
export const awaitEnvironmentScope = async () => true;
export const useEnvironmentPresentation = () => null;
export const usePreparedConnection = () => null;
