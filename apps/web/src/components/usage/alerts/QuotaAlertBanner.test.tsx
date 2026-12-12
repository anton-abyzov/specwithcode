import {
  type QuotaAlert,
  quotaAlertDismissals,
  quotaAlerts,
  visibleQuotaAlerts,
} from "@specweave-studio/shared/quotaAlerts";
import { act } from "react";
import { renderToStaticMarkup as renderMarkup } from "react-dom/server";
import { create } from "react-test-renderer";
import { beforeEach, describe, expect, it, vi } from "vite-plus/test";

import {
  QuotaAlertBanner,
  alertFamily,
  alertIdentity,
  alertLabel,
  identityTip,
  planLabel,
} from "./QuotaAlertBanner";
import { quotaAlertNotified, recordQuotaAlertNotification } from "./quotaAlertNotifications";

const HOUR = 3_600_000;
// The banner keeps "9 h" on one line with a no-break space; the sentences below use a plain one.
const renderToStaticMarkup = (node: Parameters<typeof renderMarkup>[0]) =>
  renderMarkup(node).replaceAll("\u00a0", " ");
const now = Date.parse("2026-11-14T20:00:00.000Z");

const account = (key: string, resetsIn: number, leftPercent: number) => ({
  accountKey: key,
  driver: "codex",
  machines: ["m4"],
  offline: false,
  windows: [
    { id: "secondary", title: "Weekly", leftPercent, resetsAt: now + resetsIn, long: true },
  ],
  renewal: null,
  credits: null,
});

const render = (alerts: ReturnType<typeof quotaAlerts>) =>
  renderToStaticMarkup(
    <QuotaAlertBanner
      alerts={alerts}
      labelOf={() => "Codex Pro"}
      now={now}
      onOpen={() => undefined}
      onDismiss={() => undefined}
    />,
  );

describe("QuotaAlertBanner", () => {
  it("offers to use the quota only where a boost can run, and names a running one", () => {
    const alerts = quotaAlerts([account("codex:a@x.dev", 9 * HOUR, 62)], [], now);
    const banner = (props: object) =>
      renderToStaticMarkup(
        <QuotaAlertBanner
          alerts={alerts}
          labelOf={() => "Codex Pro"}
          now={now}
          onOpen={() => undefined}
          onDismiss={() => undefined}
          onBoost={() => undefined}
          onEndBoost={() => undefined}
          {...props}
        />,
      );
    expect(banner({ canBoost: () => true })).toContain(
      "Use it for new worker threads until it resets",
    );
    expect(banner({ canBoost: () => false })).not.toContain("Use it for new worker threads");
    const running = banner({
      canBoost: () => true,
      boosts: [{ accountKey: "codex:a@x.dev", label: "Codex Pro", until: now + 9 * HOUR }],
    });
    expect(running).toContain("New worker threads use Codex Pro until");
    expect(running).toContain("End now");
    // Already running for this account: no second start.
    expect(running).not.toContain("Use it for new worker threads until it resets");
  });

  it("keeps Grok Build and its Cursor account apart, Claude and Claude Agent together (1755)", () => {
    const line = (driver: string) => ({
      ...quotaAlerts([account("k", 9 * HOUR, 62)], [], now)[0]!,
      driver,
    });
    expect(alertFamily(undefined, line("grok"))).not.toBe(alertFamily(undefined, line("cursor")));
    expect(alertFamily(undefined, line("claudeAgent"))).toBe(
      alertFamily(undefined, line("claude")),
    );
  });

  it("links to the subscriptions from a running boost with no line left (1755)", () => {
    const html = renderToStaticMarkup(
      <QuotaAlertBanner
        alerts={[]}
        labelOf={() => "Codex Pro"}
        now={now}
        onOpen={() => undefined}
        onDismiss={() => undefined}
        boosts={[{ accountKey: "codex:a@x.dev", label: "Codex Pro", until: now + HOUR }]}
      />,
    );
    expect(html).toContain("See subscriptions");
  });

  it("names a plan once, without repeating the provider", () => {
    expect(planLabel("Claude", "Claude Ultra Subscription")).toBe("Claude Ultra");
    expect(planLabel("Codex", "Pro")).toBe("Codex Pro");
    expect(planLabel("Claude", undefined)).toBe("Claude");
    // 1697: an auth label is not a plan.
    expect(planLabel("Grok Build", "Grok account")).toBe("Grok Build");
    expect(planLabel("Grok Build", "Account")).toBe("Grok Build");
    expect(planLabel("Claude", "Max")).toBe("Claude Max");
    expect(planLabel("GitHub Copilot Enterprise", undefined)).toBe("GitHub Copilot Enterprise");
    // 1713: the registry's Claude agent on a Claude plan names the plan once.
    expect(planLabel("Claude Agent", "Claude Ultra")).toBe("Claude Ultra");
    expect(planLabel("Codex", "Pro subscription")).toBe("Codex Pro");
  });

  it("shows one card per subscription, the three soonest, and counts the rest (1755)", () => {
    const alerts = quotaAlerts(
      [
        account("codex:a@x.dev", 9 * HOUR, 62),
        account("codex:b@x.dev", 3 * HOUR, 80),
        account("codex:c@x.dev", 20 * HOUR, 45),
        account("codex:d@x.dev", 30 * HOUR, 40),
      ],
      [],
      now,
    );
    const html = render(alerts);
    expect(html.indexOf("80%")).toBeLessThan(html.indexOf("62%"));
    expect(html.indexOf("62%")).toBeLessThan(html.indexOf("45%"));
    expect(html).not.toContain("40%");
    expect(html).toContain("and 1 more subscription");
    expect(html.match(/data-quota-alert-subscription=/g)).toHaveLength(3);
    expect(html.match(/data-quota-alert-dismiss=/g)).toHaveLength(3);
  });

  it("hides one subscription's lines with its own button, the others stay (1755)", () => {
    const alerts = quotaAlerts(
      [
        account("codex:a@x.dev", 9 * HOUR, 62),
        account("codex:b@x.dev", 3 * HOUR, 80),
        account("codex:c@x.dev", 20 * HOUR, 45),
      ],
      [],
      now,
    );
    let dismissed: readonly QuotaAlert[] = [];
    let tree: ReturnType<typeof create> | undefined;
    act(() => {
      tree = create(
        <QuotaAlertBanner
          alerts={alerts}
          labelOf={() => "Codex Pro"}
          // Two lines of one login share a card.
          subscriptionOf={(alert) =>
            alert.accountKey === "codex:c@x.dev" ? "codex:a@x.dev" : alert.accountKey
          }
          now={now}
          onOpen={() => undefined}
          onDismiss={(some) => {
            dismissed = some;
          }}
        />,
      );
    });
    const buttons = tree!.root.findAll(
      (node) => node.type === "button" && node.props["data-quota-alert-dismiss"] === "",
    );
    expect(buttons).toHaveLength(2);
    expect(buttons[0]!.props["aria-label"]).toBe("Hide Codex Pro until it changes");
    // The first card is b (soonest); the second holds a and c.
    act(() => buttons[1]!.props.onClick());
    expect(dismissed.map((alert) => alert.accountKey).toSorted()).toEqual([
      "codex:a@x.dev",
      "codex:c@x.dev",
    ]);
    const saved = quotaAlertDismissals(dismissed);
    expect(visibleQuotaAlerts(alerts, saved).map((alert) => alert.accountKey)).toEqual([
      "codex:b@x.dev",
    ]);
  });

  it("renders nothing with no alert, or once every alert is dismissed for its period", () => {
    expect(render([])).toBe("");
    const alerts = quotaAlerts([account("codex:a@x.dev", 9 * HOUR, 62)], [], now);
    const dismissed = { [alerts[0]!.key]: alerts[0]!.periodEnd };
    expect(render(visibleQuotaAlerts(alerts, dismissed))).toBe("");
  });
});

describe("quota alert notification record", () => {
  beforeEach(() => {
    const store = new Map<string, string>();
    vi.stubGlobal("localStorage", {
      getItem: (key: string) => store.get(key) ?? null,
      setItem: (key: string, value: string) => void store.set(key, value),
    });
  });

  it("lets one period notify once and the next period again", () => {
    const key = "codex:a@x.dev|window:secondary";
    expect(quotaAlertNotified(key, now)).toBe(false);
    expect(recordQuotaAlertNotification(key, now)).toBe(true);
    expect(quotaAlertNotified(key, now)).toBe(true);
    // The same reset re-read three seconds later is the same period.
    expect(quotaAlertNotified(key, now + 3000)).toBe(true);
    expect(quotaAlertNotified(key, now + 5 * HOUR)).toBe(false);
  });
});

describe("alertLabel (1571)", () => {
  it("names a registry account by its agent, not ACP Registry", () => {
    const alert = { driver: "acpRegistry" } as Parameters<typeof alertLabel>[1];
    const account = {
      driver: "acpRegistry",
      displayName: "GitHub Copilot Enterprise",
      iconUrl: "https://cdn.agentclientprotocol.com/registry/v1/latest/github-copilot-cli.svg",
      limits: { windows: [] },
    } as unknown as Parameters<typeof alertLabel>[0];
    // 1713: the instance's own name is the account's, not the plan's.
    expect(alertLabel(account, alert)).toBe("GitHub Copilot");
    expect(alertIdentity(account, { ...alert, machines: ["m4"] }).text).toBe("Enterprise");
    expect(alertLabel({ ...account!, displayName: "Work agent" } as typeof account, alert)).toBe(
      "GitHub Copilot",
    );
    expect(alertLabel(undefined, alert)).toBe("Registry agent");
    expect(alertLabel(undefined, { driver: "codex" } as typeof alert)).toBe("Codex");
  });
});

describe("the banner names the account, masked (1713)", () => {
  const now = Date.parse("2026-12-08T18:00:00Z");
  const account = (email: string, plan: string, displayName: string | null = null) =>
    ({
      driver: "claudeAgent",
      displayName,
      email,
      plan,
      environments: [],
      limits: { windows: [], planLabel: plan },
    }) as unknown as Parameters<typeof alertLabel>[0];
  const spent = (accountKey: string, machines: string[], inHours: number) =>
    ({
      key: `${accountKey}|spent:weekly`,
      periodEnd: now + inHours * HOUR,
      kind: "spent",
      accountKey,
      driver: "claudeAgent",
      machines,
      windowId: "weekly",
      windowResetsAt: now + inHours * HOUR,
      windowTitle: "Fable weekly",
      leftPercent: 0,
      scoped: true,
    }) as Parameters<typeof alertLabel>[1];
  const accounts = {
    a: account("adalovelace@example.com", "Claude Ultra"),
    b: account("jane.doe@work.example", "Claude Ultra", "Claude Work"),
  };
  const alerts = [spent("a", ["m4", "m5", "mini"], 9), spent("b", ["win"], 96)];
  const render = () =>
    renderToStaticMarkup(
      <QuotaAlertBanner
        alerts={alerts}
        labelOf={(alert) => alertLabel(accounts[alert.accountKey as "a"], alert)}
        identityOf={(alert) => alertIdentity(accounts[alert.accountKey as "a"], alert)}
        now={now}
        onOpen={() => undefined}
        onDismiss={() => undefined}
      />,
    );

  it("tells two lines on one plan apart and lists the machines", () => {
    const html = render().replace(/<[^>]+>/g, "");
    expect(html).toContain("ad••••ce@ex••••le.com");
    expect(html).toContain(" on m4, m5 and mini: Fable weekly limit used up, back in 9 h");
    expect(html).toContain("Work · ja••••oe@w••••k.example");
    expect(html).toContain(" on win: Fable weekly limit used up, back in 4 days");
    expect(html).not.toContain("one account, signed in");
    expect(html).not.toContain("Claude Work Claude Ultra");
  });

  it("keeps the full address out of the page and its tooltip", () => {
    expect(render()).not.toContain("adalovelace@example.com");
    expect(render()).toContain('data-quota-alert-account="email"');
    const work = alertIdentity(accounts.b, alerts[1]!);
    expect(identityTip(work, ["win"])).toBe("Work · ja••••oe@w••••k.example, signed in on win");
  });

  it("does not repeat a name the plan already says, and falls back to the login", () => {
    const enterprise = {
      ...accounts.a,
      displayName: "Claude Enterprise",
      plan: "Claude Enterprise",
      limits: { windows: [], planLabel: "Claude Enterprise" },
    } as unknown as typeof accounts.a;
    expect(alertIdentity(enterprise, alerts[0]!).text).toBe("ad••••ce@ex••••le.com");
    const copilot = {
      driver: "acpRegistry",
      displayName: "GitHub Copilot",
      iconUrl: "https://cdn.agentclientprotocol.com/registry/v1/latest/github-copilot-cli.svg",
      login: "octocat",
      environments: [],
      limits: { windows: [] },
    } as unknown as typeof accounts.a;
    expect(alertIdentity(copilot, { ...alerts[0]!, driver: "acpRegistry" }).text).toBe("octocat");
  });
});
