import type { ProviderInstanceId, ServerProvider } from "@specweave-studio/contracts";
import { describe, expect, it } from "vite-plus/test";

import { accountIdentity } from "./accountIdentity.ts";
import {
  type QuotaAlertAccount,
  coversQuotaAlertPeriod,
  driftedQuotaAlertPeriods,
  describeQuotaAlert,
  dropSupersededSpentAlerts,
  groupQuotaAlertsBySubscription,
  mergeSameAccountAlerts,
  quotaAlertAccountKeys,
  quotaAlertDismissals,
  type QuotaAlert,
  projectedUnusedPercent,
  quotaAlertAccountKey,
  quotaAlertId,
  quotaAlerts,
  quotaGoingUnused,
  trackAccountPriorities,
  visibleQuotaAlerts,
} from "./quotaAlerts.ts";

const HOUR = 3_600_000;
const DAY = 24 * HOUR;
const now = Date.parse("2026-11-14T20:00:00.000Z");

const account = (extra: Partial<QuotaAlertAccount> = {}): QuotaAlertAccount => ({
  accountKey: "codex:pro@example.com",
  driver: "codex",
  machines: ["m4"],
  offline: false,
  windows: [
    { id: "secondary", title: "Weekly", leftPercent: 62, resetsAt: now + 9 * HOUR, long: true },
  ],
  renewal: null,
  credits: null,
  ...extra,
});

describe("quotaAlerts", () => {
  it("raises one alert for a window that resets soon with much unused", () => {
    const [alert, ...rest] = quotaAlerts([account()], [], now);
    expect(rest).toEqual([]);
    expect(alert).toMatchObject({
      key: "codex:pro@example.com|window:secondary",
      kind: "window",
      periodEnd: now + 9 * HOUR,
      leftPercent: 62,
    });
    expect(describeQuotaAlert(alert!, "Codex Pro", now)).toBe(
      "Codex Pro on m4: 62% of its weekly quota resets in 9 h",
    );
  });

  it("stays quiet three days out, for an offline machine and for an unnamed account", () => {
    const calm = account({
      windows: [
        { id: "secondary", title: "Weekly", leftPercent: 62, resetsAt: now + 3 * DAY, long: true },
      ],
    });
    expect(quotaAlerts([calm], [], now)).toEqual([]);
    expect(quotaAlerts([account({ offline: true })], [], now)).toEqual([]);
    expect(quotaAlerts([account({ accountKey: null })], [], now)).toEqual([]);
  });

  it("never warns about a 5-hour window, or with under an hour left to act", () => {
    const session = account({
      windows: [
        {
          id: "primary",
          title: "5-hour",
          leftPercent: 62,
          resetsAt: now + 4 * 60_000,
          long: false,
        },
      ],
    });
    expect(quotaAlerts([session], [], now)).toEqual([]);
    const late = account({
      windows: [
        {
          id: "secondary",
          title: "Weekly",
          leftPercent: 62,
          resetsAt: now + 40 * 60_000,
          long: true,
        },
      ],
    });
    expect(quotaAlerts([late], [], now)).toEqual([]);
  });

  it("warns two days out only when the pace so far will leave much unused", () => {
    const weekly = (leftPercent: number) =>
      account({
        windows: [
          {
            id: "secondary",
            title: "Weekly",
            leftPercent,
            resetsAt: now + 2 * DAY - HOUR,
            long: true,
            durationMs: 7 * DAY,
          },
        ],
      });
    // Nothing used in five days: all of it goes.
    expect(quotaAlerts([weekly(100)], [], now).map((entry) => entry.kind)).toEqual(["window"]);
    // 55% left, but 9% a day so far uses another 17%: 38% is projected unused, under the bar.
    expect(projectedUnusedPercent(weekly(55).windows[0]!, now)).toBeCloseTo(37.4, 0);
    expect(quotaAlerts([weekly(55)], [], now)).toEqual([]);
    // The same 55% with nine hours to go is a loss the pace cannot close.
    const soon = account({
      windows: [
        {
          id: "secondary",
          title: "Weekly",
          leftPercent: 55,
          resetsAt: now + 9 * HOUR,
          long: true,
          durationMs: 7 * DAY,
        },
      ],
    });
    expect(quotaAlerts([soon], [], now)).toHaveLength(1);
  });

  it("warns of a banked reset in its last day, not before", () => {
    const quiet = { windows: [] };
    const soon = account({ ...quiet, credits: { count: 2, nextExpiresAt: now + 5 * HOUR } });
    const [alert] = quotaAlerts([soon], [], now);
    expect(alert).toMatchObject({ kind: "bankedReset", count: 2, periodEnd: now + 5 * HOUR });
    expect(describeQuotaAlert(alert!, "Codex Pro", now)).toBe(
      "Codex Pro on m4: 2 banked resets on this account, the next expiring in 5 h",
    );
    // One account on five machines is one subscription with one balance, not five.
    const fleet = account({
      ...quiet,
      machines: ["m4", "linux-mini", "m1", "win", "m3"],
      credits: { count: 3, nextExpiresAt: now + 6 * HOUR, checkedAt: now - 10 * 60_000 },
    });
    expect(
      describeQuotaAlert(quotaAlerts([fleet], [], now)[0]!, "Codex ChatGPT Pro 20x", now),
    ).toBe(
      "Codex ChatGPT Pro 20x on m4, linux-mini and 3 more: 3 banked resets on this account, the next expiring in 6 h",
    );
    // A balance read hours ago says when it was read.
    const old = account({
      ...quiet,
      credits: { count: 1, nextExpiresAt: now + 6 * HOUR, checkedAt: now - 3 * HOUR },
    });
    expect(describeQuotaAlert(quotaAlerts([old], [], now)[0]!, "Codex Pro", now)).toBe(
      "Codex Pro on m4: 1 banked reset on this account, expiring in 6 h (as read 3 h ago)",
    );
    const later = account({ ...quiet, credits: { count: 2, nextExpiresAt: now + 3 * DAY } });
    expect(quotaAlerts([later], [], now)).toEqual([]);
    const unknown = account({ ...quiet, credits: { count: 2, nextExpiresAt: null } });
    expect(quotaAlerts([unknown], [], now)).toEqual([]);
  });

  it("warns of a renewal within a day with quota unused, once, not on top of the window", () => {
    const monthly = (leftPercent: number) => [
      { id: "monthly", title: "Monthly", leftPercent, resetsAt: now + 20 * HOUR, long: true },
    ];
    const renewing = account({ windows: monthly(55), renewal: { at: now + 20 * HOUR } });
    const [alert, ...rest] = quotaAlerts([renewing], [], now);
    expect(rest).toEqual([]);
    expect(alert).toMatchObject({ kind: "renewal", leftPercent: 55 });
    expect(describeQuotaAlert(alert!, "Claude Max", now)).toBe(
      "Claude Max on m4: renews in 20 h with 55% of its monthly quota unused",
    );
    // Nearly spent: nothing to lose.
    expect(
      quotaAlerts([account({ windows: monthly(10), renewal: { at: now + 20 * HOUR } })], [], now),
    ).toEqual([]);
    // One line per subscription: a 5-hour window never adds one.
    const short = quotaAlerts(
      [
        account({
          windows: [
            { id: "primary", title: "5-hour", leftPercent: 70, resetsAt: now + HOUR, long: false },
            ...monthly(55),
          ],
          renewal: { at: now + 20 * HOUR },
        }),
      ],
      [],
      now,
    );
    expect(short.map((entry) => entry.kind)).toEqual(["renewal"]);
  });

  it("carries the window's own reset, which a renewal's time may sit hours from", () => {
    const weekly = [
      { id: "weekly", title: "Weekly", leftPercent: 55, resetsAt: now + 26 * HOUR, long: true },
    ];
    const [alert] = quotaAlerts(
      [account({ windows: weekly, renewal: { at: now + 20 * HOUR } })],
      [],
      now,
    );
    expect(alert).toMatchObject({
      kind: "renewal",
      key: "codex:pro@example.com|window:weekly",
      periodEnd: now + 26 * HOUR,
      renewsAt: now + 20 * HOUR,
      windowId: "weekly",
      windowResetsAt: now + 26 * HOUR,
    });
  });

  it("keeps one identity for a window whether or not its line names the renewal", () => {
    const weekly = [
      {
        id: "weekly",
        title: "Weekly",
        leftPercent: 90,
        resetsAt: now + 30 * HOUR,
        long: true,
        durationMs: 7 * DAY,
      },
    ];
    const subscription = account({ windows: weekly, renewal: { at: now + 28 * HOUR } });
    const [first] = quotaAlerts([subscription], [], now);
    expect(first?.kind).toBe("window");
    // Eight hours on the renewal is within a day and the line changes; the dismissal holds.
    const later = quotaAlerts([subscription], [], now + 8 * HOUR);
    expect(later.map((entry) => entry.kind)).toEqual(["renewal"]);
    expect(visibleQuotaAlerts(later, { [first!.key]: first!.periodEnd })).toEqual([]);
  });

  it("lets the window that resets first speak, renewal or not", () => {
    const windows = [
      {
        id: "weekly",
        title: "Weekly",
        leftPercent: 90,
        resetsAt: now + 10 * HOUR,
        long: true,
        durationMs: 7 * DAY,
      },
      {
        id: "monthly",
        title: "Monthly",
        leftPercent: 50,
        resetsAt: now + 20 * HOUR,
        long: true,
        durationMs: 30 * DAY,
      },
    ];
    const [alert, ...rest] = quotaAlerts(
      [account({ windows, renewal: { at: now + 20 * HOUR } })],
      [],
      now,
    );
    expect(rest).toEqual([]);
    expect(alert).toMatchObject({ kind: "window", windowId: "weekly" });
  });

  it("ignores a window that caps one model only", () => {
    const windows = [
      { id: "secondary", title: "Weekly", leftPercent: 5, resetsAt: now + 24 * HOUR, long: true },
      {
        id: "seven_day_fable",
        title: "Fable weekly",
        leftPercent: 90,
        resetsAt: now + 24 * HOUR,
        long: true,
        scoped: true,
      },
    ];
    expect(quotaAlerts([account({ windows })], [], now)).toEqual([]);
  });

  it("names the window the renewal ends, and stays quiet when none resets with it", () => {
    const windows = [
      { id: "monthly", title: "Monthly", leftPercent: 90, resetsAt: now + 29 * DAY, long: true },
      { id: "weekly", title: "Weekly", leftPercent: 50, resetsAt: now + 18 * HOUR, long: true },
    ];
    const [alert] = quotaAlerts([account({ windows, renewal: { at: now + 20 * HOUR } })], [], now);
    expect(alert).toMatchObject({ kind: "renewal", windowTitle: "Weekly", leftPercent: 50 });
    // A 5-hour window refills long before the renewal, however near its next reset is.
    const session = [
      { id: "primary", title: "5-hour", leftPercent: 70, resetsAt: now + 18 * HOUR, long: false },
    ];
    expect(
      quotaAlerts([account({ windows: session, renewal: { at: now + 20 * HOUR } })], [], now),
    ).toEqual([]);
    // A weekly window that resets well before the renewal is not what the renewal ends.
    const earlier = [{ ...windows[1]!, resetsAt: now + 3 * HOUR }];
    // The window still says so itself.
    expect(
      quotaAlerts([account({ windows: earlier, renewal: { at: now + 23 * HOUR } })], [], now).map(
        (entry) => entry.kind,
      ),
    ).toEqual(["window"]);
    // The monthly window keeps its quota through this renewal.
    expect(
      quotaAlerts(
        [account({ windows: windows.slice(0, 1), renewal: { at: now + 20 * HOUR } })],
        [],
        now,
      ),
    ).toEqual([]);
  });

  it("warns that a promised reset will replace what is left, and says expected", () => {
    const weekly = (extra: object = {}) => [
      {
        id: "secondary",
        title: "Weekly",
        leftPercent: 62,
        resetsAt: now + 4 * DAY,
        long: true,
        durationMs: 7 * DAY,
        ...extra,
      },
    ];
    const promise = {
      id: "p1",
      driver: "codex",
      publishedAt: now - 2 * HOUR,
      sourceUrl: "https://x.com/example/status/9",
    };
    const [alert, ...rest] = quotaAlerts([account({ windows: weekly() })], [], now, [promise]);
    expect(rest).toEqual([]);
    expect(alert).toMatchObject({
      key: "codex:pro@example.com|expected",
      kind: "expectedReset",
      periodEnd: now + 4 * DAY,
      expectedUntil: now + 22 * HOUR,
      windowId: "secondary",
      windowResetsAt: now + 4 * DAY,
      sourceUrl: "https://x.com/example/status/9",
    });
    expect(describeQuotaAlert(alert!, "Codex Pro", now)).toBe(
      "Codex Pro reset expected today: 62% left on m4 will be replaced",
    );
    // A second post about the same reset is the same warning: the dismissal holds.
    const reposted = quotaAlerts([account({ windows: weekly() })], [], now, [
      promise,
      { ...promise, id: "p2", publishedAt: now - HOUR },
    ]);
    expect(reposted).toHaveLength(1);
    expect(visibleQuotaAlerts(reposted, { [alert!.key]: alert!.periodEnd })).toEqual([]);
    // It leads a window that resets sooner than this window does but later than the promise.
    const other = account({
      accountKey: "codex:team@example.com",
      windows: [
        {
          id: "secondary",
          title: "Weekly",
          leftPercent: 90,
          resetsAt: now + 30 * HOUR,
          long: true,
          durationMs: 7 * DAY,
        },
      ],
    });
    const mine = account({ driver: "claudeAgent", windows: weekly() });
    expect(
      quotaAlerts([other, mine], [], now, [{ ...promise, driver: "claudeAgent" }]).map(
        (entry) => entry.kind,
      ),
    ).toEqual(["expectedReset", "window"]);
    // Another provider's promise, an old one, and little left: nothing.
    expect(
      quotaAlerts([account({ windows: weekly() })], [], now, [
        { ...promise, driver: "claudeAgent" },
      ]),
    ).toEqual([]);
    expect(
      quotaAlerts([account({ windows: weekly() })], [], now, [
        { ...promise, publishedAt: now - 25 * HOUR },
      ]),
    ).toEqual([]);
    expect(
      quotaAlerts([account({ windows: weekly({ leftPercent: 12 }) })], [], now, [promise]),
    ).toEqual([]);
    // The window began after the post: the reset has arrived.
    expect(
      quotaAlerts([account({ windows: weekly({ resetsAt: now + 7 * DAY - HOUR }) })], [], now, [
        promise,
      ]),
    ).toEqual([]);
  });

  it("reports an early reset for six hours, after what is about to be lost", () => {
    const early = {
      accountKey: "codex:pro@example.com",
      driver: "codex",
      windowId: "secondary",
      windowTitle: "Weekly",
      endedAt: now - 2 * HOUR,
    };
    const alerts = quotaAlerts([account()], [early], now);
    expect(alerts.map((entry) => entry.kind)).toEqual(["window", "earlyReset"]);
    expect(describeQuotaAlert(alerts[1]!, "Codex Pro", now)).toBe(
      "Codex Pro on m4 reset early: weekly back to 100%",
    );
    expect(quotaAlerts([account()], [{ ...early, endedAt: now - 7 * HOUR }], now)).toHaveLength(1);
    // Signed out since, or only on an offline machine: not this person's news any more.
    expect(quotaAlerts([], [early], now)).toEqual([]);
    expect(quotaAlerts([account({ offline: true })], [early], now)).toEqual([]);
  });
});

describe("visibleQuotaAlerts", () => {
  it("holds a dismissal for its period and shows the next one", () => {
    const alerts = quotaAlerts([account()], [], now);
    const key = alerts[0]!.key;
    expect(visibleQuotaAlerts(alerts, {})).toHaveLength(1);
    expect(visibleQuotaAlerts(alerts, { [key]: now + 9 * HOUR })).toEqual([]);
    // Last week's dismissal does not hide this week's alert.
    expect(visibleQuotaAlerts(alerts, { [key]: now + 9 * HOUR - 7 * DAY })).toHaveLength(1);
    expect(quotaAlertId(alerts[0]!)).toBe(`${key}@${now + 9 * HOUR}`);
  });

  it("keeps a dismissal when a re-read moves the same reset a few seconds", () => {
    const alerts = quotaAlerts([account()], [], now);
    const key = alerts[0]!.key;
    const dismissed = { [key]: alerts[0]!.periodEnd };
    const drifted = quotaAlerts(
      [
        account({
          windows: [
            {
              id: "secondary",
              title: "Weekly",
              leftPercent: 62,
              resetsAt: now + 9 * HOUR + 3000,
              long: true,
            },
          ],
        }),
      ],
      [],
      now,
    );
    expect(visibleQuotaAlerts(drifted, dismissed)).toEqual([]);
    expect(coversQuotaAlertPeriod(dismissed[key], now + 9 * HOUR + 5 * HOUR)).toBe(false);
    expect(coversQuotaAlertPeriod(undefined, now)).toBe(false);
    // The record follows the re-read, so a second small drift is still the same period.
    expect(driftedQuotaAlertPeriods(drifted, dismissed)).toEqual({ [key]: now + 9 * HOUR + 3000 });
    expect(driftedQuotaAlertPeriods(alerts, dismissed)).toEqual({});
  });
});

const provider = (
  instanceId: string,
  driver: string,
  email: string,
  models: readonly string[],
  extra: Partial<ServerProvider> = {},
): ServerProvider =>
  ({
    instanceId: instanceId as ProviderInstanceId,
    driver: driver as ServerProvider["driver"],
    provider: driver,
    enabled: true,
    installed: true,
    status: "ready",
    auth: { status: "authenticated", email },
    models: models.map((slug) => ({ slug, name: slug, isCustom: false })),
    ...extra,
  }) as unknown as ServerProvider;

describe("trackAccountPriorities and track-scoped quotaAlerts", () => {
  const claude = provider("claudeAgent", "claudeAgent", "me@example.com", [
    "claude-opus-5-5",
    "claude-sonnet-5-5",
    "claude-fable-5-2",
  ]);
  const codex = provider("codex", "codex", "me@example.com", [
    "gpt-6.2-sol",
    "gpt-6.2-astra",
    "gpt-6-luna",
  ]);
  const copilot = provider("acpRegistry_copilot", "acp", "me@example.com", [
    "gemini-4-neon",
    "gpt-6.2-sol",
  ]);
  const grok = provider("grok", "grok", "me@example.com", ["grok-4.7", "grok-4.6"]);

  it("includes only accounts serving active tracks and orders Daily > Complex > Review", () => {
    const priorities = trackAccountPriorities({
      providerLists: [[claude, codex, copilot, grok]],
      now,
    });
    expect(priorities.has("claudeAgent:me@example.com")).toBe(true);
    expect(priorities.has("codex:me@example.com")).toBe(true);
    expect(priorities.has("acp:me@example.com")).toBe(true);
    // Grok is not on Daily, Complex or Review by default.
    expect(priorities.has("grok:me@example.com")).toBe(false);
    // Claude is first on Daily, ahead of Codex.
    expect(priorities.get("claudeAgent:me@example.com")!).toBeLessThan(
      priorities.get("codex:me@example.com")!,
    );
  });

  it("includes an account once added to a custom track or pinned as defaultModelSelection", () => {
    const custom = trackAccountPriorities({
      providerLists: [[claude, grok]],
      modelLanes: {
        routine: [{ instanceId: "grok" as ProviderInstanceId, model: "grok-4.7" }],
        complex: [],
      },
      now,
    });
    expect(custom.has("grok:me@example.com")).toBe(true);
    expect(custom.get("grok:me@example.com")!).toBeLessThan(
      custom.get("claudeAgent:me@example.com")!,
    );

    const pinned = trackAccountPriorities({
      providerLists: [[claude, grok]],
      threadModelMode: "model",
      defaultModelSelection: { instanceId: "grok" as ProviderInstanceId, model: "grok-4.7" },
      now,
    });
    expect(pinned.get("grok:me@example.com")).toBe(0);

    // A project pinned to one model keeps its account in the top band even
    // when the machine itself runs on tracks.
    const projectPinned = trackAccountPriorities({
      providerLists: [[claude, grok]],
      threadModelMode: "tracks",
      pinnedModelSelections: [{ instanceId: "grok" as ProviderInstanceId, model: "grok-4.7" }],
      now,
    });
    expect(projectPinned.get("grok:me@example.com")).toBe(0);
  });

  it("filters off-track accounts and ranks track priority ahead of sooner resets", () => {
    const priorities = trackAccountPriorities({
      providerLists: [[claude, codex, grok]],
      now,
    });
    const grokAccount = account({
      accountKey: "grok:me@example.com",
      driver: "grok",
      windows: [
        { id: "weekly", title: "Weekly", leftPercent: 85, resetsAt: now + 5 * HOUR, long: true },
      ],
    });
    const codexAccount = account({
      accountKey: "codex:me@example.com",
      driver: "codex",
      windows: [
        { id: "secondary", title: "Weekly", leftPercent: 70, resetsAt: now + 8 * HOUR, long: true },
      ],
    });
    const claudeAccount = account({
      accountKey: "claudeAgent:me@example.com",
      driver: "claudeAgent",
      windows: [
        { id: "weekly", title: "Weekly", leftPercent: 60, resetsAt: now + 30 * HOUR, long: true },
      ],
    });
    const grokEarly = {
      accountKey: "grok:me@example.com",
      driver: "grok",
      windowId: "weekly",
      windowTitle: "Weekly",
      endedAt: now - HOUR,
    };
    const claudeEarly = {
      accountKey: "claudeAgent:me@example.com",
      driver: "claudeAgent",
      windowId: "weekly",
      windowTitle: "Weekly",
      endedAt: now - HOUR,
    };

    const alerts = quotaAlerts(
      [grokAccount, codexAccount, claudeAccount],
      [grokEarly, claudeEarly],
      now,
      [],
      {
        trackPriorities: priorities,
      },
    );
    // Grok is completely absent (neither window nor early reset).
    expect(alerts.some((entry) => entry.accountKey === "grok:me@example.com")).toBe(false);
    // Claude (Daily #0) leads Codex even though Codex resets sooner; earlyReset news stays last.
    expect(alerts.map((entry) => `${entry.accountKey}:${entry.kind}`)).toEqual([
      "claudeAgent:me@example.com:window",
      "codex:me@example.com:window",
      "claudeAgent:me@example.com:earlyReset",
    ]);
  });

  it("respects subscriptionTargets planned share so spare subscriptions stay quiet", () => {
    const spareWindow = {
      id: "secondary",
      title: "Weekly",
      leftPercent: 85,
      resetsAt: now + 10 * HOUR,
      long: true,
    };
    // With default 100% target, 85% left warns.
    expect(quotaGoingUnused(spareWindow, now)).toBe(true);
    // With a 30% spare target, 15% used is only 15 points under target (< 40).
    expect(quotaGoingUnused(spareWindow, now, 30)).toBe(false);
    // With a 70% target and 90% left (10% used), 60 points under target (>= 40) still warns.
    expect(quotaGoingUnused({ ...spareWindow, leftPercent: 90 }, now, 70)).toBe(true);

    const spare = account({
      accountKey: "codex:me@example.com",
      windows: [spareWindow],
    });
    expect(quotaAlerts([spare], [], now, [], { targets: { "codex:me@example.com": 30 } })).toEqual(
      [],
    );
  });

  it("excludes instances that lack the selected model or are held (API-key / per-token)", () => {
    const m4Grok = provider("grok", "grok", "m4@example.com", ["grok-4.6"]);
    const remoteGrok = provider("grok", "grok", "remote@example.com", ["grok-4.7"]);
    const daily = trackAccountPriorities({
      providerLists: [[m4Grok], [remoteGrok]],
      modelLanes: {
        routine: [{ instanceId: "grok" as ProviderInstanceId, model: "grok-4.7" }],
        complex: [],
      },
      now,
    });
    expect(daily.has("grok:m4@example.com")).toBe(false);
    expect(daily.get("grok:remote@example.com")).toBe(1000);

    const pinned = trackAccountPriorities({
      providerLists: [[m4Grok], [remoteGrok]],
      threadModelMode: "model",
      defaultModelSelection: { instanceId: "grok" as ProviderInstanceId, model: "grok-4.7" },
      now,
    });
    expect(pinned.has("grok:m4@example.com")).toBe(false);
    expect(pinned.get("grok:remote@example.com")).toBe(0);

    const apiKeyCodex = provider("codex", "codex", "api@example.com", ["gpt-6.2-sol"], {
      auth: { status: "authenticated", type: "apiKey", email: "api@example.com" },
    });
    const subCodex = provider("codex", "codex", "sub@example.com", ["gpt-6.2-sol"]);
    const mixed = trackAccountPriorities({
      providerLists: [[apiKeyCodex], [subCodex]],
      modelLanes: {
        routine: [{ instanceId: "codex" as ProviderInstanceId, model: "gpt-6.2-sol" }],
        complex: [],
      },
      now,
    });
    expect(mixed.has("codex:api@example.com")).toBe(false);
    expect(mixed.get("codex:sub@example.com")).toBe(1000);
  });
});

describe("spent limits (1697)", () => {
  const SUB = `copilot:sha256:${"a".repeat(64)}`;

  it("says a model family's limit is used up and when it comes back, with no time to act needed", () => {
    const claude = account({
      accountKey: "claudeAgent:me@example.com",
      driver: "claudeAgent",
      machines: ["m1"],
      windows: [
        { id: "seven_day", title: "Weekly", leftPercent: 28, resetsAt: now + 5 * DAY, long: true },
        {
          id: "seven_day_fable",
          title: "Fable weekly",
          leftPercent: 0,
          spent: true,
          resetsAt: now + 5 * DAY,
          long: true,
          scoped: true,
        },
      ],
    });
    const [alert, ...rest] = quotaAlerts([claude], [], now);
    expect(rest).toEqual([]);
    expect(alert).toMatchObject({
      key: "claudeAgent:me@example.com|spent:seven_day_fable",
      kind: "spent",
      periodEnd: now + 5 * DAY,
      scoped: true,
    });
    expect(describeQuotaAlert(alert!, "Claude Max", now)).toBe(
      "Claude Max on m1: Fable weekly limit used up, back in 5 days",
    );
  });

  it("prefers the account-wide window and names Copilot's included models", () => {
    const copilot = account({
      accountKey: `acpRegistry:subscription:${SUB}`,
      driver: "acpRegistry",
      machines: [],
      stillRuns: true,
      windows: [
        {
          id: "premium_interactions",
          title: "Premium requests",
          leftPercent: 0,
          spent: true,
          resetsAt: now + 17 * DAY,
          long: true,
        },
      ],
    });
    const [alert] = quotaAlerts([copilot], [], now);
    expect(describeQuotaAlert(alert!, "GitHub Copilot Enterprise", now)).toBe(
      "GitHub Copilot Enterprise: premium requests used up, back in 17 days; included models still run",
    );
    const both = account({
      windows: [
        {
          id: "a",
          title: "Fable weekly",
          leftPercent: 0,
          spent: true,
          resetsAt: now + 6 * DAY,
          long: true,
          scoped: true,
        },
        {
          id: "b",
          title: "Weekly",
          leftPercent: 0,
          spent: true,
          resetsAt: now + 2 * DAY,
          long: true,
        },
      ],
    });
    expect(quotaAlerts([both], [], now)[0]?.windowId).toBe("b");
  });

  it("never calls a rounded 0% left, a short window or Cursor's Overall spent", () => {
    const rounded = account({
      windows: [{ id: "w", title: "Weekly", leftPercent: 0, resetsAt: now + 3 * DAY, long: true }],
    });
    expect(quotaAlerts([rounded], [], now)).toEqual([]);
    const short = account({
      windows: [
        {
          id: "s",
          title: "5-hour",
          leftPercent: 0,
          spent: true,
          resetsAt: now + 3 * HOUR,
          long: false,
        },
      ],
    });
    expect(quotaAlerts([short], [], now)).toEqual([]);
    const overall = account({
      stillRuns: true,
      windows: [
        {
          id: "overall",
          title: "Overall",
          leftPercent: 0,
          spent: true,
          accountWide: false,
          resetsAt: now + 3 * DAY,
          long: true,
        },
      ],
    });
    expect(quotaAlerts([overall], [], now)).toEqual([]);
  });

  it("shows one line for one subscription read by two instances", () => {
    const copy = account({
      accountKey: "claudeAgent:me@example.com",
      windows: [
        {
          id: "w",
          title: "Weekly",
          leftPercent: 0,
          spent: true,
          resetsAt: now + 3 * DAY,
          long: true,
        },
      ],
    });
    expect(quotaAlerts([copy, { ...copy, machines: ["m2"] }], [], now)).toHaveLength(1);
  });

  it("stays quiet when the limit is back within the hour, and sorts after losses", () => {
    const soon = account({
      windows: [
        {
          id: "w",
          title: "Weekly",
          leftPercent: 0,
          spent: true,
          resetsAt: now + 30 * 60_000,
          long: true,
        },
      ],
    });
    expect(quotaAlerts([soon], [], now)).toEqual([]);
    const spent = account({
      accountKey: "codex:b@example.com",
      windows: [
        {
          id: "w",
          title: "Weekly",
          leftPercent: 0,
          spent: true,
          resetsAt: now + 3 * HOUR,
          long: true,
        },
      ],
    });
    expect(quotaAlerts([spent, account()], [], now).map((alert) => alert.kind)).toEqual([
      "window",
      "spent",
    ]);
  });

  it("keys a Copilot account by its subscription, so it can be on a track", () => {
    const copilot = provider("acpRegistry_github_copilot", "acpRegistry", "", ["gpt-6.2-sol"], {
      auth: { status: "authenticated" },
      usageLimits: { subscriptionKey: SUB, windows: [] },
    } as unknown as Partial<ServerProvider>);
    expect(quotaAlertAccountKey(copilot.driver, copilot.auth.email, copilot.usageLimits)).toBe(
      `acpRegistry:subscription:${SUB}`,
    );
    // The same subscription may be seen on a machine with an email and one without.
    expect(quotaAlertAccountKey(copilot.driver, "Me@Example.com", copilot.usageLimits)).toBe(
      `acpRegistry:subscription:${SUB}`,
    );
    expect(quotaAlertAccountKey(copilot.driver, "Me@Example.com", undefined)).toBe(
      "acpRegistry:me@example.com",
    );
    const priorities = trackAccountPriorities({
      providerLists: [[copilot]],
      modelLanes: {
        routine: [{ instanceId: copilot.instanceId, model: "gpt-6.2-sol" }],
        complex: [],
      },
      now,
    });
    expect(priorities.has(`acpRegistry:subscription:${SUB}`)).toBe(true);
  });
});

describe("alerts name the account (1713)", () => {
  const now = Date.parse("2026-12-08T18:00:00Z");
  const HOUR_MS = 3_600_000;
  const spent = (accountKey: string, machines: string[], inMs: number): QuotaAlert => ({
    key: `${accountKey}|spent:weekly`,
    periodEnd: now + inMs,
    kind: "spent",
    accountKey,
    driver: accountKey.split(":")[0]!,
    machines,
    windowId: "weekly",
    windowResetsAt: now + inMs,
    windowTitle: "Fable weekly",
    leftPercent: 0,
    scoped: true,
  });

  it("says which account and lists its machines instead of counting them", () => {
    const alert = spent("claudeAgent:adalovelace@example.com", ["m4", "m5", "mini"], 9 * HOUR_MS);
    const identity = accountIdentity({
      email: "adalovelace@example.com",
      machines: alert.machines,
    });
    expect(describeQuotaAlert(alert, "Claude Ultra", now, identity)).toBe(
      "Claude Ultra · ad••••ce@ex••••le.com on m4, m5 and mini: Fable weekly limit used up, back in 9 h",
    );
  });

  it("folds one login read through two drivers into one line, the later reset speaking", () => {
    const a = spent("claudeAgent:adalovelace@example.com", ["m4", "m5"], 9 * HOUR_MS);
    const b = spent("acpRegistry:adalovelace@example.com", ["win"], 96 * HOUR_MS);
    const other = spent("claudeAgent:jane@work.example", ["win"], 9 * HOUR_MS);
    const identityOf = (alert: QuotaAlert) =>
      `claude|${alert.accountKey.split(":").slice(1).join(":")}`;
    const merged = mergeSameAccountAlerts([a, other, b], identityOf);
    expect(merged).toHaveLength(2);
    // The key is the same whichever reading arrives first; the later period speaks.
    expect(merged[0]).toMatchObject({
      key: b.key,
      accountKey: b.accountKey,
      periodEnd: b.periodEnd,
      machines: ["m4", "m5", "win"],
      mergedKeys: [{ key: a.key, periodEnd: a.periodEnd, accountKey: a.accountKey }],
    });
    expect(mergeSameAccountAlerts([b, other, a], identityOf)[0]!.key).toBe(b.key);
    expect(merged[1]).toBe(other);
    expect(quotaAlertAccountKeys(merged[0]!)).toEqual([b.accountKey, a.accountKey]);
    // One dismissal covers both readings, each for its own period.
    const dismissed = quotaAlertDismissals(merged);
    expect(dismissed).toEqual({
      [b.key]: b.periodEnd,
      [a.key]: a.periodEnd,
      [other.key]: other.periodEnd,
    });
    // A reading dismissed while the other machine was away keeps the folded line hidden.
    const alone = mergeSameAccountAlerts([a], identityOf);
    expect(visibleQuotaAlerts(merged, quotaAlertDismissals(alone))).toEqual([other]);
    // A folded reading's drift is followed too.
    expect(driftedQuotaAlertPeriods(merged, { [a.key]: a.periodEnd - 60_000 })).toEqual({
      [a.key]: a.periodEnd,
    });
  });

  it("keeps each folded reading's own period, so an earlier dismissal holds (round 2)", () => {
    // The registry reading (smaller key) ends first and was dismissed while m4 was away.
    const early = spent("acpRegistry:adalovelace@example.com", ["win"], 9 * HOUR_MS);
    const late = spent("claudeAgent:adalovelace@example.com", ["m4"], 96 * HOUR_MS);
    const identityOf = (alert: QuotaAlert) =>
      `claude|${alert.accountKey.split(":").slice(1).join(":")}`;
    const [merged] = mergeSameAccountAlerts([early, late], identityOf);
    // The later reading speaks whole: its key, account, driver and period together.
    expect(merged).toMatchObject({
      key: late.key,
      accountKey: late.accountKey,
      driver: "claudeAgent",
      periodEnd: late.periodEnd,
      mergedKeys: [{ key: early.key, periodEnd: early.periodEnd, accountKey: early.accountKey }],
    });
    expect(visibleQuotaAlerts([merged!], { [early.key]: early.periodEnd })).toEqual([]);
  });

  it("never folds lines without an identity or with different ones", () => {
    const a = spent("claudeAgent:credential:x", ["m4"], 9 * HOUR_MS);
    const b = spent("claudeAgent:credential:y", ["win"], 96 * HOUR_MS);
    expect(mergeSameAccountAlerts([a, b], () => null)).toEqual([a, b]);
  });
});

describe("stale spent readings and per-subscription groups (1755)", () => {
  const fable = (leftPercent: number, resetsAt = now + 3 * DAY) => ({
    id: "seven_day_fable",
    title: "Fable weekly",
    leftPercent,
    ...(leftPercent === 0 ? { spent: true } : {}),
    resetsAt,
    long: true,
    scoped: true,
  });
  const onWin = account({
    accountKey: "claude:me@example.com",
    driver: "claude",
    machines: ["win"],
    checkedAt: now - 5 * HOUR,
    windows: [fable(0)],
  });
  const login = (key: string) => (key.endsWith("me@example.com") ? "claude|me@example.com" : null);

  it("says how old a spent reading is once it is over an hour old", () => {
    const [alert] = quotaAlerts([onWin], [], now);
    expect(alert?.checkedAt).toBe(now - 5 * HOUR);
    expect(describeQuotaAlert(alert!, "Claude Ultra", now)).toBe(
      "Claude Ultra on win: Fable weekly limit used up, back in 3 days (as read 5 h ago)",
    );
    const fresh = quotaAlerts([{ ...onWin, checkedAt: now - 10 * 60_000 }], [], now)[0]!;
    expect(describeQuotaAlert(fresh, "Claude Ultra", now)).toBe(
      "Claude Ultra on win: Fable weekly limit used up, back in 3 days",
    );
  });

  it("drops a spent line once a reading of the same login shows a new period with room", () => {
    // A banked reset started the week over: the window resets a week from now.
    const onM5 = account({
      accountKey: "claudeAgent:me@example.com",
      driver: "claudeAgent",
      machines: ["M5"],
      checkedAt: now - 2 * 60_000,
      windows: [fable(91, now + 7 * DAY)],
    });
    const alerts = quotaAlerts([onWin, onM5], [], now);
    expect(alerts.map((alert) => alert.kind)).toEqual(["spent"]);
    expect(dropSupersededSpentAlerts(alerts, [onWin, onM5], login)).toEqual([]);
  });

  it("keeps a spent line when the other reading is older, offline, spent too or another login", () => {
    const other = (extra: Partial<QuotaAlertAccount>) =>
      account({
        accountKey: "claudeAgent:me@example.com",
        driver: "claudeAgent",
        machines: ["M5"],
        checkedAt: now - 2 * 60_000,
        windows: [fable(91, now + 7 * DAY)],
        ...extra,
      });
    const alerts = quotaAlerts([onWin], [], now);
    for (const reading of [
      // A fresh stamp on an old window carried along (same period): proves nothing.
      other({ windows: [fable(91)] }),
      other({ windows: [fable(91, now + 3 * DAY + 30_000)] }),
      other({ windows: [{ ...fable(91, now + 7 * DAY), scoped: false }] }),
      other({ offline: true }),
      other({ windows: [fable(0, now + 7 * DAY)] }),
      other({ accountKey: "claudeAgent:someone@example.com" }),
    ]) {
      expect(dropSupersededSpentAlerts(alerts, [onWin, reading], login)).toHaveLength(1);
    }
  });

  it("groups lines by subscription, each group dismissible on its own", () => {
    const copilot = account({
      accountKey: "copilot:subscription:abc",
      driver: "copilot",
      machines: ["M5", "m3"],
      stillRuns: true,
      windows: [
        {
          id: "premium",
          title: "Premium requests",
          leftPercent: 0,
          spent: true,
          resetsAt: now + 22 * DAY,
          long: true,
        },
      ],
    });
    const claude = {
      ...onWin,
      windows: [
        ...onWin.windows,
        {
          id: "seven_day",
          title: "Weekly",
          leftPercent: 70,
          resetsAt: now + 20 * HOUR,
          long: true,
        },
      ],
    };
    const alerts = quotaAlerts([claude, copilot], [], now);
    const groups = groupQuotaAlertsBySubscription(alerts, (alert) => login(alert.accountKey));
    expect(groups.map((group) => [group.key, group.alerts.map((alert) => alert.kind)])).toEqual([
      ["claude|me@example.com", ["window", "spent"]],
      ["account|copilot:subscription:abc", ["spent"]],
    ]);
    // Dismissing Copilot's group leaves every Claude line.
    const dismissed = quotaAlertDismissals(groups[1]!.alerts);
    expect(visibleQuotaAlerts(alerts, dismissed).map((alert) => alert.accountKey)).toEqual([
      "claude:me@example.com",
      "claude:me@example.com",
    ]);
    // A new period (Copilot's renewal moved on) shows it again.
    const renewed = quotaAlerts(
      [{ ...copilot, windows: [{ ...copilot.windows[0]!, resetsAt: now + 52 * DAY }] }],
      [],
      now,
    );
    expect(visibleQuotaAlerts(renewed, dismissed)).toHaveLength(1);
  });

  it("a folded spent line says the age of its newest reading", () => {
    const older = { ...onWin, checkedAt: now - 5 * HOUR };
    const newer = account({
      accountKey: "acpRegistry:me@example.com",
      driver: "acpRegistry",
      machines: ["M5"],
      checkedAt: now - 60_000,
      windows: [fable(0)],
    });
    const merged = mergeSameAccountAlerts(quotaAlerts([older, newer], [], now), () => "claude|me");
    expect(merged).toHaveLength(1);
    expect(merged[0]!.checkedAt).toBe(now - 60_000);
    expect(describeQuotaAlert(merged[0]!, "Claude Ultra", now)).not.toContain("as read");
  });
});
