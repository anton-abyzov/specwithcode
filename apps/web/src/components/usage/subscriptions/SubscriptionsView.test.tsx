import {
  EnvironmentId,
  ProviderDriverKind,
  type UsageResetPeriod,
} from "@specweave-studio/contracts";
import type { LimitAccount } from "@specweave-studio/shared/usageLimits";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vite-plus/test";

vi.mock("../../chat/ProviderInstanceIcon", () => ({ ProviderInstanceIcon: () => null }));
vi.mock("../../studio/shell/Tip", () => ({
  Tip: ({ children }: { readonly children: unknown }) => children,
}));

const readUsage = vi.hoisted(() => vi.fn(() => ({ isPending: true })));
vi.mock("../../../state/usage", () => ({ useUsage: readUsage }));
vi.mock("../../../state/environments", () => ({ usePrimaryEnvironmentId: () => null }));
vi.mock("../../../studio/machineNickname", () => ({
  useMachineNicknames: () => (id: string) => id,
}));
vi.mock("../../../hooks/useSettings", () => ({
  usePrimarySettings: () => undefined,
  useUpdatePrimarySettings: () => vi.fn(),
}));
vi.mock("./usageResetLedgerState", () => ({ useUsageResetLedger: () => null }));
vi.mock("./resetAnnouncementsState", () => ({ useResetAnnouncements: () => null }));
vi.mock("../usageLimitHistoryState", () => ({ useUsageLimitHistory: () => null }));
vi.mock("./RegistryAgentsSection", () => ({ RegistryAgentsSection: () => null }));
vi.mock("../UsageLimits", () => ({ barColor: () => "blue" }));

import { SubscriptionsView } from "./SubscriptionsView";
import { SubscriptionsDashboard } from "./SubscriptionsDashboard";
import { SubscriptionRow } from "./SubscriptionRow";
import { selectedResetPeriods } from "../usageLimitSelection";
import { subscriptionRows } from "./subscriptionRows";

const HOUR = 3_600_000;
const DAY = 24 * HOUR;
const now = new Date(2026, 10, 14, 20, 0).getTime();
const iso = (at: number) => new Date(at).toISOString();
const codex = ProviderDriverKind.make("codex");

const account = (
  overrides: Partial<LimitAccount> & Pick<LimitAccount, "limits">,
): LimitAccount => ({
  key: "env-m1:codex",
  driver: codex,
  displayName: null,
  email: "pro@example.com",
  plan: "Pro",
  accentColor: undefined,
  environments: [{ environmentId: EnvironmentId.make("env-m1"), label: "m1" }],
  sourceLabel: null,
  offline: false,
  redeem: null,
  ...overrides,
});

const weekly = (usedPercent: number, resetsIn: number) => ({
  id: "secondary",
  kind: "weekly" as const,
  label: "Weekly",
  windowDurationMins: 10_080,
  usedPercent,
  resetsAt: iso(now + resetsIn),
});

const lost = (endedAt: number, lostPercent: number, lastReadBefore = HOUR): UsageResetPeriod => ({
  accountKey: "codex:pro@example.com",
  driver: codex,
  windowId: "secondary",
  windowKind: "weekly",
  startedAt: iso(endedAt - 7 * DAY),
  endedAt: iso(endedAt),
  lastReadAt: iso(endedAt - lastReadBefore),
  usedPercentAtReset: 100 - lostPercent,
  lostPercent,
  cause: "scheduled",
});

const renderRow = (
  limits: LimitAccount["limits"],
  periods: UsageResetPeriod[] = [],
  extra = {},
) => {
  const [row] = subscriptionRows([account({ limits, ...extra })], periods, {}, now);
  return renderToStaticMarkup(
    <SubscriptionRow row={row!} color="teal" now={now} onSetDay={() => undefined} />,
  );
};

describe("SubscriptionRow", () => {
  it("shows the plan, machine, what is left and the countdown, with the expiring window marked", () => {
    const html = renderRow({
      checkedAt: iso(now),
      windows: [weekly(38, 9 * HOUR)],
      resetCredits: { availableCount: 2, nextExpiresAt: iso(new Date(2026, 10, 21).getTime()) },
    });
    expect(html).toContain("Pro");
    expect(html).toContain("p••••o@ex••••le.com");
    expect(html).toContain(">m1<");
    expect(html).toContain("62% left · 9h 0m");
    expect(html).toContain('data-expiring=""');
    expect(html).toContain("2 banked resets, next expires Nov 21");
  });

  it("shows the provider's renewal date, and the last loss as an upper bound when read long before", () => {
    const html = renderRow(
      {
        checkedAt: iso(now),
        windows: [weekly(10, 3 * DAY)],
        renewsAt: iso(new Date(2026, 11, 2, 12).getTime()),
      },
      [lost(now - 4 * DAY, 41, 9 * HOUR)],
    );
    expect(html).toContain("Renews Dec 2 (reported by OpenAI)");
    expect(html).toContain("Set day");
    expect(html).toContain("up to 41%");
  });

  it("keeps an offline machine's last reading and says how old it is", () => {
    const html = renderRow({ checkedAt: iso(now - 3 * HOUR), windows: [weekly(60, 4 * DAY)] }, [], {
      offline: true,
    });
    expect(html).toContain("offline, read 3h 0m ago");
    expect(html).toContain("40% left");
  });
});

const dashboard = (ledger: UsageResetPeriod[] | null) =>
  renderToStaticMarkup(
    <SubscriptionsDashboard
      ledger={ledger}
      rows={[]}
      history={null}
      now={now}
      targets={{}}
      prices={{}}
      labelOf={() => "Codex Pro · m1"}
      colorOf={() => "teal"}
      groupOf={(_accountKey, driver) => ({
        key: String(driver),
        label: "Codex",
        driver,
        iconUrl: null,
      })}
      providerColorOf={() => "teal"}
      machinesOf={() => ["m1"]}
      tokensLostOf={() => null}
      onSetPlan={() => undefined}
    />,
  );

describe("SubscriptionsDashboard", () => {
  it("leads with the score and lists the resets behind it, newest first", () => {
    const html = dashboard([lost(now - 4 * DAY, 41), lost(now - 11 * DAY, 45)]);
    // 59% and 55% used: the mean is 57.
    expect(html).toContain('data-efficiency-score="">57%');
    expect(html).toContain("average over 2 resets");
    expect(html).toContain("Codex Pro · m1");
    expect(html).toContain("1 to 2 of 2 resets");
    const table = html.slice(html.indexOf("data-resets-table"));
    expect(table.indexOf("59%")).toBeLessThan(table.indexOf("55%"));
    expect(html).toContain("At its scheduled time");
  });

  it("gives no score from one reset, and says the loss is an upper bound", () => {
    const html = dashboard([lost(now - 4 * DAY, 90, 9 * HOUR)]);
    expect(html).toContain("Not enough history yet");
    expect(html).not.toContain("data-efficiency-score");
    expect(html).toContain("up to 90%");
    expect(html).toContain("at least</span>10%");
    // One reset is drawn, and said to be one reading, not an average.
    expect(html).toContain("at least 10% at its one reset");
  });
});

it("keeps only the selected agents' reset history, including legacy registry selections", () => {
  const driver = ProviderDriverKind.make("acpRegistry");
  const named = { ...lost(now, 10), driver, accountKey: "acpRegistry:named@example.com" };
  const unknown = { ...lost(now, 20), driver, accountKey: "acpRegistry:unknown@example.com" };
  const periods = [named, unknown, lost(now, 30)];
  const resolve = (key: string) =>
    key === named.accountKey
      ? "acpRegistry:gemini"
      : key === unknown.accountKey
        ? "acpRegistry"
        : "codex";
  const keep = (...keys: string[]) => selectedResetPeriods(periods, new Set(keys), resolve);
  expect(keep()).toEqual(periods);
  expect(keep("acpRegistry")).toEqual([named, unknown]);
  expect(keep("acpRegistry:other")).toEqual([unknown]);
  expect(keep("acpRegistry:gemini")).toEqual([named]);
});

it("scopes subscription token totals to the machines in the Limits view", () => {
  const id = EnvironmentId.make("chosen");
  const machines = new Map([
    [id, { entry: { target: { label: "Selected" } }, serverConfig: null }],
  ]);
  renderToStaticMarkup(<SubscriptionsView presentations={machines} now={now} />);
  expect(readUsage).toHaveBeenLastCalledWith(expect.anything(), new Set([id]));
  renderToStaticMarkup(<SubscriptionsView presentations={new Map()} now={now} />);
  expect(readUsage).toHaveBeenLastCalledWith(expect.anything(), new Set());
});
