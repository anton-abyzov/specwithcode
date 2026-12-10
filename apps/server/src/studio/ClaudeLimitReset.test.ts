import * as DateTime from "effect/DateTime";
import { describe, expect, it } from "@effect/vitest";
import {
  ProviderDriverKind,
  ProviderInstanceId,
  type ServerProvider,
  type ServerProviderUsageLimits,
} from "@specweave-studio/contracts";
import { HostProcessEnvironment } from "@specweave-studio/shared/hostProcess";
import * as Clock from "effect/Clock";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Settings from "../serverSettings.ts";
import * as Providers from "../provider/ProviderRegistry.ts";
import {
  claudeRateLimitEventToUpdate,
  claudeUsageResponseToLimits,
} from "../provider/claudeUsageLimits.ts";
import {
  applyUsageLimitsUpdate,
  resolveUsageLimitsAfterProbe,
  scopedDenial,
} from "../provider/providerUsageLimits.ts";
import * as Capacity from "./Capacity.ts";
import * as NativeRoute from "./NativeRoute.ts";
import { SwitchFetch } from "./SwitchClient.ts";
import { capacitySnapshot, nativeQuotaDenied } from "./capacitySnapshot.ts";
import { provider, rawAccount, settings } from "./fixtures.ts";

/**
 * The 2026-10-21 incident: native Claude hit its 5-hour limit at 06:44Z with
 * a reset at 09:30Z, and the rejected event carried its utilization only in
 * `unifiedWindows`. Threads never auto-resumed because the start refusal had
 * no reset and the denial outlived it.
 */
const at = (iso: string) => Date.parse(iso);
const iso = (ms: number) => DateTime.formatIso(DateTime.makeUnsafe(ms));
const probedAt = at("2026-10-21T06:30:00Z");
const deniedAt = at("2026-10-21T06:44:00Z");
const beforeReset = at("2026-10-21T09:00:00Z");
const afterReset = at("2026-10-21T09:31:00Z");
const RESET = "2026-10-21T09:30:00.000Z";
const WEEKLY_RESET = "2026-10-26T07:33:20.000Z";
const claudeDriver = ProviderDriverKind.make("claudeAgent");
const names = { overageIncluded: "Fable" } as const;

const incident = {
  status: "rejected" as const,
  rateLimitType: "five_hour" as const,
  resetsAt: 1_792_575_000,
  unifiedWindows: {
    five_hour: { utilization: 1, resetsAt: 1_792_575_000 },
    seven_day: { utilization: 0.42, resetsAt: 1_793_000_000 },
  },
};

const probe = (
  checkedAt: number,
  fiveHour: number,
  options: { readonly sevenDay?: number; readonly fable?: number } = {},
) =>
  claudeUsageResponseToLimits({
    checkedAt: iso(checkedAt),
    response: {
      rate_limits_available: true,
      rate_limits: {
        five_hour: { utilization: fiveHour, resets_at: "2026-10-21T14:00:00Z" },
        seven_day: { utilization: options.sevenDay ?? 42, resets_at: WEEKLY_RESET },
        ...({
          model_scoped: [
            { display_name: "Fable", utilization: options.fable ?? 30, resets_at: WEEKLY_RESET },
          ],
        } as object),
      },
    },
  }).limits;

const deny = (
  event: Parameters<typeof claudeRateLimitEventToUpdate>[0],
  previous: ServerProviderUsageLimits = probe(probedAt, 99),
) =>
  applyUsageLimitsUpdate({
    previous,
    update: claudeRateLimitEventToUpdate(event, names)!,
    checkedAt: iso(deniedAt),
  })!;

const claude = (now: number, usageLimits: ServerProviderUsageLimits): ServerProvider => ({
  ...provider("claudeAgent", "claudeAgent", now),
  usageLimits,
});

const readyCompanion = (now: number) => ({
  accounts: [rawAccount("claude-1", now)],
  policy: { mode: "balanced", preferredProvider: null, selectedAccount: null },
});

const start = (input: {
  readonly native: ServerProvider;
  readonly now: number;
  readonly model?: string;
  readonly refresh?: "same" | "timeout";
  /** What the status read taken for this start returns, when not the same snapshot. */
  readonly refreshed?: ServerProvider;
  readonly companion?: "ready" | "unavailable";
  readonly refreshes?: { count: number };
}) =>
  Clock.clockWith((clock) =>
    Effect.flatMap(Capacity.Capacity, (capacity) =>
      capacity.assertNativeStart(
        ProviderInstanceId.make("claudeAgent"),
        "/synthetic/workspace",
        undefined,
        input.model,
      ),
    ).pipe(
      Effect.provideService(
        Clock.Clock,
        Object.assign(Object.create(clock), {
          currentTimeMillis: Effect.succeed(input.now),
          currentTimeMillisUnsafe: () => input.now,
          // The status-check timeout elapses at once instead of after a minute.
          sleep: () => Effect.void,
        }),
      ),
    ),
  ).pipe(
    Effect.provide(
      Capacity.layer.pipe(
        Layer.provide(
          Layer.mergeAll(
            Layer.succeed(NativeRoute.NativeRoute, { verify: () => Effect.succeed(true) }),
            Layer.mock(Settings.ServerSettingsService)({ getSettings: Effect.succeed(settings) }),
            Layer.mock(Providers.ProviderRegistry)({
              getProviders: Effect.succeed([input.native]),
              refreshInstance: () => {
                if (input.refreshes) input.refreshes.count += 1;
                return input.refresh === "timeout"
                  ? Effect.never
                  : Effect.succeed([input.refreshed ?? input.native]);
              },
            }),
            Layer.succeed(HostProcessEnvironment, {}),
            Layer.succeed(SwitchFetch, (async () => {
              if ((input.companion ?? "unavailable") === "unavailable")
                throw new Error("Synthetic companion offline");
              return Response.json(readyCompanion(input.now));
            }) as typeof fetch),
          ),
        ),
      ),
    ),
  );

describe("a real Claude 5-hour rejection", () => {
  const denied = deny(incident);

  it("records the spent window, the other windows and the denial's reset", () => {
    expect(denied.windows.find((window) => window.id === "five_hour")).toMatchObject({
      usedPercent: 100,
      resetsAt: RESET,
    });
    expect(denied.windows.find((window) => window.id === "seven_day")?.usedPercent).toBe(42);
    expect(denied).toMatchObject({
      ordinaryUsageAllowed: false,
      nativeDenialRequiresFullRead: true,
      nativeDenialResetsAt: RESET,
    });
  });

  it.effect("refuses before the reset naming the window and carrying the reset time", () =>
    Effect.gen(function* () {
      expect(
        yield* Effect.flip(start({ native: claude(beforeReset, denied), now: beforeReset })),
      ).toMatchObject({
        _tag: "ProviderSetupError",
        detail: `Claude's 5-hour limit is used up; it resets at ${RESET}.`,
        usageLimit: { resetAt: RESET },
      });
      // A status check that cannot finish before the reset still refuses.
      const timedOut = yield* Effect.flip(
        start({ native: claude(beforeReset, denied), now: beforeReset, refresh: "timeout" }),
      );
      expect(timedOut.detail).toMatch(/status check timed out/);
    }),
  );

  it.effect("stops denying once the reset passes, still re-reading native status first", () =>
    Effect.gen(function* () {
      expect(nativeQuotaDenied(denied, beforeReset)).toBe(true);
      expect(nativeQuotaDenied(denied, afterReset)).toBe(false);
      for (const refresh of ["same", "timeout"] as const) {
        const refreshes = { count: 0 };
        yield* start({ native: claude(afterReset, denied), now: afterReset, refresh, refreshes });
        expect(refreshes.count).toBe(1);
      }
      yield* start({ native: claude(afterReset, denied), now: afterReset, companion: "ready" });
    }),
  );

  it("no longer reports the account exhausted once the reset passes", () => {
    const status = (now: number) =>
      capacitySnapshot({
        raw: readyCompanion(now),
        providers: [claude(now, denied)],
        settings,
        baseEnv: {},
        now,
      }).accounts[0]?.status;
    expect(status(beforeReset)).toBe("exhausted");
    expect(status(afterReset)).toBe("ready");
  });

  it("after the reset, lets only a read with room in every account-wide window replace the denial", () => {
    const resolve = (probed: ServerProviderUsageLimits) =>
      resolveUsageLimitsAfterProbe({ driver: claudeDriver, published: denied, probed });
    // A newer read showing the session still full moves the lapse to its reset.
    for (const now of [beforeReset, afterReset]) {
      const stillFull = resolve(probe(now, 100));
      expect(stillFull).toMatchObject({
        ordinaryUsageAllowed: false,
        nativeDenialResetsAt: "2026-10-21T14:00:00.000Z",
      });
      expect(nativeQuotaDenied(stillFull, afterReset)).toBe(true);
    }
    // A full weekly after the session reset keeps the fence until the weekly resets.
    const weeklyFull = resolve(probe(afterReset, 0, { sevenDay: 100 }));
    expect(weeklyFull).toMatchObject({
      ordinaryUsageAllowed: false,
      nativeDenialResetsAt: WEEKLY_RESET,
    });
    expect(nativeQuotaDenied(weeklyFull, afterReset)).toBe(true);
    expect(nativeQuotaDenied(weeklyFull, at(WEEKLY_RESET) + 1)).toBe(false);
    // A valid read that is incomplete only because a window's reset already
    // passed, with room everywhere, replaces the denial once its reset passed.
    const stale = claudeUsageResponseToLimits({
      checkedAt: iso(afterReset),
      response: {
        rate_limits_available: true,
        rate_limits: {
          five_hour: { utilization: 0, resets_at: "2026-10-21T14:00:00Z" },
          seven_day: { utilization: 42, resets_at: "2026-10-21T09:00:00Z" },
        },
      },
    }).limits;
    expect(stale.unavailable).toBeUndefined();
    expect(stale.nativeAllowanceObservedAt).toBeUndefined();
    expect(resolve(stale)).toBe(stale);
    // A failed read after the reset keeps the history; the denial has lapsed anyway.
    const failed = resolve({
      checkedAt: iso(afterReset),
      windows: [],
      unavailable: { reason: "probeFailed" },
    });
    expect(failed?.ordinaryUsageAllowed).toBe(false);
    expect(nativeQuotaDenied(failed, afterReset)).toBe(false);
  });

  it("keeps denying past the reported reset while a spent weekly it carries is live", () => {
    // The event names only the session; the weekly reading comes from the last probe.
    const weekly = deny(
      Object.assign({}, incident, {
        unifiedWindows: { five_hour: incident.unifiedWindows.five_hour },
      }),
      probe(probedAt, 99, { sevenDay: 100 }),
    );
    expect(weekly.nativeDenialResetsAt).toBe(RESET);
    expect(nativeQuotaDenied(weekly, afterReset)).toBe(true);
    expect(nativeQuotaDenied(weekly, at(WEEKLY_RESET) + 1)).toBe(false);
  });

  it("clears on a complete read whose spent model weekly is the only full window", () => {
    const read = probe(beforeReset, 10, { fable: 100 });
    expect(read.nativeAllowanceObservedAt).toBe(iso(beforeReset));
    const cleared = resolveUsageLimitsAfterProbe({
      driver: claudeDriver,
      published: denied,
      probed: read,
    });
    expect(cleared).toBe(read);
    expect(nativeQuotaDenied(cleared, beforeReset, "claude-opus-5.5")).toBe(false);
    expect(nativeQuotaDenied(cleared, beforeReset, "claude-fable-5")).toBe(true);
    // A full account-wide weekly still keeps the read incomplete.
    expect(probe(beforeReset, 10, { sevenDay: 100 }).nativeAllowanceObservedAt).toBeUndefined();
  });

  it.effect("keeps a denial without a reported reset until a complete read", () =>
    Effect.gen(function* () {
      const { resetsAt: _top, unifiedWindows: _unified, ...bare } = incident;
      const unbounded = deny(bare);
      const later = afterReset + 7 * 86_400_000;
      expect(unbounded.nativeDenialResetsAt).toBeUndefined();
      expect(nativeQuotaDenied(unbounded, later)).toBe(true);
      // The window keeps the reset the last probe read, so the stop still says when.
      expect(
        yield* Effect.flip(start({ native: claude(afterReset, unbounded), now: afterReset })),
      ).toMatchObject({
        detail: "Claude's 5-hour limit is used up; it resets at 2026-10-21T14:00:00.000Z.",
        usageLimit: { resetAt: "2026-10-21T14:00:00.000Z" },
      });
      const stopped = yield* Effect.flip(start({ native: claude(later, unbounded), now: later }));
      expect(stopped.detail).toBe("Claude's usage limit is used up.");
      expect(stopped.usageLimit).toEqual({});
    }),
  );

  it.effect("names the account masked, never in full (1713)", () =>
    Effect.gen(function* () {
      const { resetsAt: _top, unifiedWindows: _unified, ...bare } = incident;
      const native = claude(afterReset, deny(bare));
      const signedIn = {
        ...native,
        auth: {
          ...native.auth,
          status: "authenticated" as const,
          email: "adalovelace@example.com",
        },
      };
      const refused = yield* Effect.flip(start({ native: signedIn, now: afterReset }));
      expect(refused.detail).toBe(
        "Claude's 5-hour limit is used up on ad••••ce@ex••••le.com; it resets at 2026-10-21T14:00:00.000Z.",
      );
      expect(JSON.stringify(refused)).not.toContain("adalovelace");
    }),
  );
});

describe("a model-scoped Claude rejection", () => {
  const denied = deny({
    status: "rejected",
    rateLimitType: "seven_day_overage_included",
    resetsAt: 1_793_000_000,
  });
  // What builds before this one recorded for the same event: the account denied.
  const legacy = applyUsageLimitsUpdate({
    previous: probe(probedAt, 99),
    update: {
      windows: denied.windows.filter((window) => window.id === "seven_day_fable"),
      ordinaryUsageAllowed: false,
      nativeDenialRequiresFullRead: true,
      rateLimitReachedType: "rate_limit_reached",
      nativeDenialResetsAt: WEEKLY_RESET,
    },
    checkedAt: iso(deniedAt),
  })!;

  it.effect("refuses starts on that model only, naming the model weekly", () =>
    Effect.gen(function* () {
      expect(denied.ordinaryUsageAllowed).toBeUndefined();
      expect(denied.nativeDenialRequiresFullRead).toBeUndefined();
      expect(denied.windows.find((window) => window.id === "seven_day_fable")).toMatchObject({
        usedPercent: 100,
        resetsAt: WEEKLY_RESET,
      });
      const native = claude(beforeReset, denied);
      for (const model of [undefined, "claude-opus-5.5"]) {
        expect(nativeQuotaDenied(denied, beforeReset, model)).toBe(false);
        yield* start({ native, now: beforeReset, ...(model ? { model } : {}) });
      }
      expect(nativeQuotaDenied(denied, beforeReset, "claude-fable-5")).toBe(true);
      expect(
        yield* Effect.flip(start({ native, now: beforeReset, model: "claude-fable-5" })),
      ).toMatchObject({
        detail: `Claude's weekly Fable limit is used up; it resets at ${WEEKLY_RESET}.`,
        usageLimit: { resetAt: WEEKLY_RESET },
      });
    }),
  );

  // The plan has no 5-hour limit, so no read is ever a complete allowance.
  it.effect("admits that model on the first start after its weekly was reset", () =>
    Effect.gen(function* () {
      const weeklyOnly = (fable: number) =>
        claudeUsageResponseToLimits({
          checkedAt: iso(beforeReset),
          response: {
            rate_limits_available: true,
            rate_limits: {
              seven_day: { utilization: 20, resets_at: WEEKLY_RESET },
              ...({
                model_scoped: [
                  { display_name: "Fable", utilization: fable, resets_at: WEEKLY_RESET },
                ],
              } as object),
            },
          },
        }).limits;
      const native = claude(beforeReset, denied);
      const model = "claude-fable-5";
      yield* start({
        native,
        now: beforeReset,
        model,
        refreshed: claude(beforeReset, weeklyOnly(3)),
      });
      expect(
        yield* Effect.flip(
          start({
            native,
            now: beforeReset,
            model,
            refreshed: claude(beforeReset, weeklyOnly(100)),
          }),
        ),
      ).toMatchObject({ usageLimit: { resetAt: WEEKLY_RESET } });
    }),
  );

  it("leaves the account ready", () => {
    expect(
      capacitySnapshot({
        raw: readyCompanion(beforeReset),
        providers: [claude(beforeReset, denied)],
        settings,
        baseEnv: {},
        now: beforeReset,
      }).accounts[0]?.status,
    ).toBe("ready");
  });

  it("replaces an account denial an older build recorded for it on the next valid read", () => {
    const resolve = (probed: ServerProviderUsageLimits) =>
      resolveUsageLimitsAfterProbe({ driver: claudeDriver, published: legacy, probed });
    expect(legacy).toMatchObject({
      ordinaryUsageAllowed: false,
      nativeDenialResetsAt: WEEKLY_RESET,
    });
    expect(nativeQuotaDenied(legacy, beforeReset, "claude-opus-5.5")).toBe(true);
    // A plan without a 5-hour limit reads complete on its weekly alone.
    const spent = claudeUsageResponseToLimits({
      checkedAt: iso(beforeReset),
      response: {
        rate_limits_available: true,
        rate_limits: {
          seven_day: { utilization: 20, resets_at: WEEKLY_RESET },
          ...({
            model_scoped: [{ display_name: "Fable", utilization: 100, resets_at: WEEKLY_RESET }],
          } as object),
        },
      },
    }).limits;
    expect(spent.nativeAllowanceObservedAt).toBe(iso(beforeReset));
    const healed = resolve(spent);
    expect(healed).toBe(spent);
    expect(nativeQuotaDenied(healed, beforeReset, "claude-opus-5.5")).toBe(false);
    expect(nativeQuotaDenied(healed, beforeReset, "claude-fable-5")).toBe(true);
    // A spent account-wide window, a failed read or an older read keeps it.
    expect(resolve(probe(beforeReset, 10, { sevenDay: 100, fable: 100 }))).toMatchObject({
      ordinaryUsageAllowed: false,
    });
    expect(
      resolve({ checkedAt: iso(beforeReset), windows: [], unavailable: { reason: "probeFailed" } }),
    ).toBe(legacy);
    expect(resolve(probe(deniedAt - 1, 10))).toBe(legacy);
  });

  // The person reset the model weekly early: Claude takes the model again
  // while the record an older build kept still says the account is denied.
  it.effect("admits every model on the first start after an early reset of that record", () =>
    Effect.gen(function* () {
      const reset = claudeUsageResponseToLimits({
        checkedAt: iso(beforeReset),
        response: {
          rate_limits_available: true,
          rate_limits: {
            seven_day: { utilization: 24, resets_at: WEEKLY_RESET },
            ...({
              model_scoped: [{ display_name: "Fable", utilization: 7, resets_at: WEEKLY_RESET }],
            } as object),
          },
        },
      }).limits;
      const healed = resolveUsageLimitsAfterProbe({
        driver: claudeDriver,
        published: legacy,
        probed: reset,
      })!;
      expect(healed).toBe(reset);
      const native = claude(beforeReset, legacy);
      for (const model of ["claude-opus-5.5", "claude-fable-5"]) {
        expect(nativeQuotaDenied(legacy, beforeReset, model)).toBe(true);
        expect(nativeQuotaDenied(healed, beforeReset, model)).toBe(false);
        yield* start({ native, now: beforeReset, model, refreshed: claude(beforeReset, healed) });
        // A read that could not replace the record admits nothing.
        yield* Effect.flip(start({ native, now: beforeReset, model }));
      }
    }),
  );

  it("is recorded on an account whose last read had no usage data", () => {
    const unsupported: ServerProviderUsageLimits = {
      checkedAt: iso(probedAt),
      windows: [],
      unavailable: { reason: "unsupported" },
    };
    const recorded = deny(
      { status: "rejected", rateLimitType: "seven_day_overage_included", resetsAt: 1_793_000_000 },
      unsupported,
    );
    expect(nativeQuotaDenied(recorded, beforeReset, "claude-fable-5")).toBe(true);
    expect(nativeQuotaDenied(recorded, beforeReset, "claude-opus-5.5")).toBe(false);
    // A later read without usage data keeps the row and still refuses that model.
    const again = resolveUsageLimitsAfterProbe({
      driver: claudeDriver,
      published: recorded,
      probed: { ...unsupported, checkedAt: iso(beforeReset) },
    })!;
    expect(again.unavailable).toEqual({ reason: "unsupported" });
    expect(nativeQuotaDenied(again, beforeReset, "claude-fable-5")).toBe(true);
    expect(nativeQuotaDenied(again, beforeReset, "claude-opus-5.5")).toBe(false);
  });

  // December 9 2026 on an Ultra account (no 5-hour limit): an older build
  // recorded a Fable rejection as an account denial until the weekly reset.
  // Its Fable row resets 328 ms before that second, and the person then used
  // a banked reset (weekly 16%, Fable 9%). Every model must start again.
  it.effect("clears an Ultra account denial on the first read after a banked reset", () =>
    Effect.gen(function* () {
      const ultraRead = (weekly: number, fable: number, checkedAt: number) =>
        claudeUsageResponseToLimits({
          checkedAt: iso(checkedAt),
          response: {
            rate_limits_available: true,
            rate_limits: {
              seven_day: { utilization: weekly, resets_at: "2026-10-26T07:33:19.672Z" },
              ...({
                model_scoped: [
                  {
                    display_name: "Fable",
                    utilization: fable,
                    resets_at: "2026-10-26T07:33:19.672Z",
                  },
                ],
              } as object),
            },
          },
        }).limits;
      const stuck = applyUsageLimitsUpdate({
        previous: ultraRead(66, 100, probedAt),
        update: {
          windows: [],
          ordinaryUsageAllowed: false,
          nativeDenialRequiresFullRead: true,
          rateLimitReachedType: "rate_limit_reached",
          nativeDenialResetsAt: WEEKLY_RESET,
        },
        checkedAt: iso(deniedAt),
      })!;
      expect(nativeQuotaDenied(stuck, beforeReset, "claude-opus-5.5")).toBe(true);
      // Still spent Fable: the read clears the account, Fable alone stays refused.
      const spent = resolveUsageLimitsAfterProbe({
        driver: claudeDriver,
        published: stuck,
        probed: ultraRead(66, 100, beforeReset),
      })!;
      expect(nativeQuotaDenied(spent, beforeReset, "claude-opus-5.5")).toBe(false);
      expect(nativeQuotaDenied(spent, beforeReset, "claude-fable-5")).toBe(true);
      // After the banked reset: everything runs.
      const reset = resolveUsageLimitsAfterProbe({
        driver: claudeDriver,
        published: stuck,
        probed: ultraRead(16, 9, beforeReset),
      })!;
      const native = claude(beforeReset, stuck);
      for (const model of ["claude-opus-5.5", "claude-fable-5"]) {
        expect(nativeQuotaDenied(reset, beforeReset, model)).toBe(false);
        yield* start({ native, now: beforeReset, model, refreshed: claude(beforeReset, reset) });
      }
    }),
  );

  it("names a model weekly whose read reset is a fraction of a second off the rejection's", () => {
    const offBy = applyUsageLimitsUpdate({
      previous: probe(probedAt, 99),
      update: {
        windows: [
          {
            id: "seven_day_fable",
            kind: "weekly",
            label: "Weekly · Fable",
            modelScope: "Fable",
            usedPercent: 100,
            windowDurationMins: 10080,
            resetsAt: "2026-10-26T07:33:19.672Z",
          },
        ],
        ordinaryUsageAllowed: false,
        nativeDenialRequiresFullRead: true,
        rateLimitReachedType: "rate_limit_reached",
        nativeDenialResetsAt: WEEKLY_RESET,
      },
      checkedAt: iso(deniedAt),
    })!;
    expect(scopedDenial(offBy, beforeReset)).toBe(true);
  });

  it("keeps an account denial that did not come from a model weekly", () => {
    const fiveHour = deny(incident);
    const read = claudeUsageResponseToLimits({
      checkedAt: iso(beforeReset),
      response: {
        rate_limits_available: true,
        rate_limits: { seven_day: { utilization: 20, resets_at: WEEKLY_RESET } },
      },
    }).limits;
    expect(
      resolveUsageLimitsAfterProbe({ driver: claudeDriver, published: fiveHour, probed: read }),
    ).toMatchObject({ ordinaryUsageAllowed: false });
  });

  it("expires with the window's own reset", () => {
    for (const model of [undefined, "claude-opus-5.5", "claude-fable-5"]) {
      expect(nativeQuotaDenied(denied, at(WEEKLY_RESET) + 1, model)).toBe(false);
      expect(nativeQuotaDenied(legacy, at(WEEKLY_RESET) + 1, model)).toBe(false);
    }
  });
});
