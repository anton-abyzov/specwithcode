import { EnvironmentId, ProviderDriverKind } from "@specweave-studio/contracts";
import type { LimitAccount } from "@specweave-studio/shared/usageLimits";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vite-plus/test";

vi.mock("../../chat/ProviderInstanceIcon", () => ({ ProviderInstanceIcon: () => null }));
vi.mock("../../studio/shell/Tip", () => ({
  Tip: ({ children }: { readonly children: unknown }) => children,
}));

import { SubscriptionRow } from "./SubscriptionRow";
import { subscriptionRows } from "./subscriptionRows";

const HOUR = 3_600_000;
const DAY = 24 * HOUR;
const now = new Date(2026, 10, 14, 20, 0).getTime();
const iso = (at: number) => new Date(at).toISOString();

const account = (
  overrides: Partial<LimitAccount> & Pick<LimitAccount, "limits">,
): LimitAccount => ({
  key: "env-m1:cursor",
  driver: ProviderDriverKind.make("cursor"),
  displayName: null,
  email: "me@example.com",
  plan: "Pro",
  accentColor: undefined,
  environments: [{ environmentId: EnvironmentId.make("env-m1"), label: "m1" }],
  sourceLabel: null,
  offline: false,
  redeem: null,
  ...overrides,
});

const renderAccount = (
  overrides: Partial<LimitAccount> & Pick<LimitAccount, "limits">,
  renewalDays: Record<string, number> = {},
) => {
  const [row] = subscriptionRows([account(overrides)], [], renewalDays, now);
  return renderToStaticMarkup(
    <SubscriptionRow row={row!} color="teal" now={now} onSetDay={() => undefined} />,
  );
};

describe("SubscriptionRow renewal", () => {
  const windows = [
    { id: "includedPool", kind: "weekly" as const, label: "Included usage", usedPercent: 10 },
  ];

  it("shows the day the person set as theirs, with Change", () => {
    const html = renderAccount(
      { limits: { checkedAt: iso(now), windows, renewsAt: iso(now + 20 * DAY) } },
      { "cursor:me@example.com": 17 },
    );
    expect(html).toContain("Renews Nov 17 (set by you)");
    expect(html).toContain("Change");
    expect(html).not.toContain("reported by");
  });

  it("shows a reported date as the vendor's and still offers Set day", () => {
    const html = renderAccount({
      limits: {
        checkedAt: iso(now),
        windows: [
          { id: "autoPercentUsed", kind: "monthly", label: "Cursor Models", usedPercent: 10 },
        ],
        renewsAt: iso(new Date(2026, 11, 2, 12).getTime()),
      },
    });
    expect(html).toContain("Renews Dec 2 (reported by Cursor)");
    expect(html).toContain("Set day");
    expect(html).toContain("Usage resets monthly with your billing cycle.");
  });

  it("still shows a reported date on a row with nothing to key a day by, without an editor", () => {
    const html = renderAccount({
      driver: ProviderDriverKind.make("opencode"),
      email: undefined,
      limits: { checkedAt: iso(now), windows, renewsAt: iso(new Date(2026, 11, 2, 12).getTime()) },
    });
    expect(html).toContain("Renews Dec 2 (reported by OpenCode)");
    expect(html).not.toContain("Set day");
    expect(html).not.toContain("No renewal day");
  });

  it("says a reading with nothing to key a day by cannot hold one", () => {
    const html = renderAccount({
      driver: ProviderDriverKind.make("acpRegistry"),
      email: undefined,
      limits: { checkedAt: iso(now), windows },
    });
    expect(html).toContain("No renewal day: this account reports nothing to save it under.");
    expect(html).not.toContain("Set day");
  });
});
