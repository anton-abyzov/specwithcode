import {
  ProviderInstanceId,
  RunId,
  ThreadId,
  type ServerProvider,
} from "@specweave-studio/contracts";
import * as DateTime from "effect/DateTime";
import { describe, expect, it } from "vite-plus/test";

import { provider } from "../studio/fixtures.ts";
import { limitFallbackReturnCommand } from "./limitFallbackReturn.ts";
import { usageReadReleasesHold } from "./ProviderFallbackWorker.ts";
import { apiCreditOrigin, LIMIT_FALLBACK_MESSAGE_PREFIX } from "./providerOpenFailure.ts";
import { limitSourceHolds, NO_LIMIT_SOURCE_HOLDS, heldSourceKeys } from "./limitSourceHolds.ts";
import { fallbackSelectionKey } from "@specweave-studio/shared/providerFallback";

/**
 * 1684, the owner's thread on December 6, 2026: Fable 5.2 on Claude Code spent
 * its weekly (reset two days out), the `switch` rule moved the thread to the
 * same model on Grok Build (a Cursor account), and that refused with no reset
 * time. Then Claude Code was signed in to another account with room. The
 * thread must go home at once: the reset, the hold and the missing Fable
 * window all describe the account that was signed out.
 */
const MIN = 60_000;
const FABLE = "claude-fable-5-2";
const claudeId = ProviderInstanceId.make("claudeAgent");
const grokId = ProviderInstanceId.make("grok");
const iso = (ms: number) => DateTime.formatIso(DateTime.makeUnsafe(ms));

const homeStopMs = Date.parse("2026-12-06T05:50:00.000Z");
const grokStopMs = Date.parse("2026-12-06T06:30:00.000Z"); // 1:30 AM EST
const changedMs = Date.parse("2026-12-06T06:35:00.000Z"); // the reconnect
const nowMs = changedMs + MIN;
const oldReset = "2026-12-09T02:00:00.000Z";

const thread = {
  id: ThreadId.make("t1"),
  providerInstanceId: grokId,
  modelSelection: { instanceId: grokId, model: FABLE },
  status: "failed" as const,
  lastErrorClass: "usage_limit" as const,
  latestRunId: RunId.make("r4"),
  latestRunCompletedAt: DateTime.makeUnsafe(grokStopMs),
  activeRunId: null,
  pendingRuntimeRequest: null,
  settledOverride: null,
};

const run = (
  id: string,
  ordinal: number,
  instanceId: ProviderInstanceId,
  message: string,
  completedMs: number,
) => ({
  id: RunId.make(id),
  ordinal,
  providerInstanceId: instanceId,
  modelSelection: { instanceId, model: FABLE },
  userMessageId: message as never,
  status: "failed" as const,
  startedAt: DateTime.makeUnsafe(completedMs - MIN),
  completedAt: DateTime.makeUnsafe(completedMs),
});

// 12:59, 1:05 and 1:25 AM: the stop on Grok Build and its timed retries.
const runs = [
  run("r1", 1, claudeId, "m1", homeStopMs),
  run("r2", 2, grokId, `${LIMIT_FALLBACK_MESSAGE_PREFIX}t1:r1`, homeStopMs + 9 * MIN),
  run("r3", 3, grokId, "limit-resume:t1:r2:NaN:a", homeStopMs + 15 * MIN),
  run("r4", 4, grokId, "limit-resume:t1:r3:NaN:b", grokStopMs),
];

/** Claude Code as it reads at `at`; `changed` stamps the move to another account. */
const claude = (
  at: number,
  options: {
    readonly weekly?: number;
    readonly fable?: number | null;
    readonly changed?: number | null;
    readonly complete?: boolean;
  } = {},
): ServerProvider => {
  const base = provider(claudeId, "claudeAgent", at);
  const fable = options.fable === undefined ? null : options.fable;
  return {
    ...base,
    displayName: "Claude Code",
    models: [{ slug: FABLE, name: "Claude Fable 5.2", isCustom: false, capabilities: null }],
    usageLimits: {
      checkedAt: iso(at),
      ...(options.complete === false ? {} : { nativeAllowanceObservedAt: iso(at) }),
      ordinaryUsageAllowed: true,
      ...(options.changed == null ? {} : { accountChangedAt: iso(options.changed) }),
      windows: [
        {
          id: "seven_day",
          kind: "weekly",
          label: "Weekly",
          usedPercent: options.weekly ?? 1,
          resetsAt: "2026-12-12T14:00:00.000Z",
        },
        ...(fable === null
          ? []
          : [
              {
                id: "seven_day_fable",
                kind: "weekly" as const,
                label: "Weekly · Fable",
                modelScope: "Fable",
                usedPercent: fable,
                resetsAt: oldReset,
              },
            ]),
      ],
    },
  } as ServerProvider;
};
const grok = provider(grokId, "grok", nowMs);

const origin = () => ({
  ...apiCreditOrigin(thread, runs, LIMIT_FALLBACK_MESSAGE_PREFIX)!,
  resetAt: oldReset,
});

describe("the way home after the home instance moved to another account (1684)", () => {
  it("records when the home stop ended", () => {
    expect(origin()).toMatchObject({
      stoppedRunId: "r1",
      modelSelection: { instanceId: claudeId, model: FABLE },
      stoppedAtMs: homeStopMs,
    });
  });

  it("stays on the fallback while home is still the account that stopped it", () => {
    // The owner's bug, as it was: a read of the account with room but no Fable
    // window of its own, the old reset two days out, and no account change.
    expect(limitFallbackReturnCommand(thread, origin(), [claude(nowMs), grok], nowMs)).toBeNull();
  });

  it("goes home with a continuation once another account with room is signed in", () => {
    const home = claude(nowMs, { changed: changedMs });
    expect(limitFallbackReturnCommand(thread, origin(), [home, grok], nowMs)).toEqual({
      type: "message.dispatch",
      commandId: "limit-return:t1:r4",
      messageId: "limit-return:t1:r4",
      threadId: "t1",
      manualContinuationOfRunId: "r4",
      modelSelection: { instanceId: claudeId, model: FABLE },
      text: "Continue where you left off.",
      attachments: [],
      dispatchMode: { type: "start_immediately" },
      createdBy: "user",
      creationSource: "server",
    });
  });

  it("goes home even after an earlier way back stopped there on the old account", () => {
    const stoppedHome = {
      ...origin(),
      stoppedOnWayBack: true,
      wayBackStoppedAtMs: homeStopMs + 20 * MIN,
    };
    expect(
      limitFallbackReturnCommand(thread, stoppedHome, [claude(nowMs), grok], nowMs),
    ).toBeNull();
    expect(
      limitFallbackReturnCommand(
        thread,
        stoppedHome,
        [claude(nowMs, { changed: changedMs }), grok],
        nowMs,
      ),
    ).not.toBeNull();
  });

  it("keeps waiting when the change proves nothing", () => {
    const at = (home: ServerProvider) =>
      limitFallbackReturnCommand(thread, origin(), [home, grok], nowMs);
    // A change from before the stop is the account that stopped it.
    expect(at(claude(nowMs, { changed: homeStopMs - MIN }))).toBeNull();
    // The new account is spent too.
    expect(at(claude(nowMs, { changed: changedMs, weekly: 100 }))).toBeNull();
    expect(at(claude(nowMs, { changed: changedMs, fable: 100 }))).toBeNull();
    // No complete read of the new account yet, or one that is too old.
    expect(at(claude(nowMs, { changed: changedMs, complete: false }))).toBeNull();
    expect(
      limitFallbackReturnCommand(
        thread,
        origin(),
        [claude(changedMs, { changed: changedMs }), grok],
        changedMs + 6 * MIN,
      ),
    ).toBeNull();
    // An earlier way back that stopped after the change: that account refused.
    expect(
      limitFallbackReturnCommand(
        thread,
        { ...origin(), stoppedOnWayBack: true, wayBackStoppedAtMs: changedMs + 30_000 },
        [claude(nowMs, { changed: changedMs }), grok],
        nowMs,
      ),
    ).toBeNull();
  });
});

describe("a source hold after its instance moved to another account (1684)", () => {
  const homeStop = {
    ...thread,
    providerInstanceId: claudeId,
    modelSelection: { instanceId: claudeId, model: FABLE },
    latestRunId: RunId.make("r1"),
    latestRunCompletedAt: DateTime.makeUnsafe(homeStopMs),
    usageLimitResetAt: oldReset,
  };
  const grokStop = { ...thread, usageLimitResetAt: null };
  const claudeKey = fallbackSelectionKey({ instanceId: claudeId, model: FABLE });
  const grokKey = fallbackSelectionKey({ instanceId: grokId, model: FABLE });
  const held = limitSourceHolds(NO_LIMIT_SOURCE_HOLDS, [homeStop, grokStop], grokStopMs + MIN);

  it("holds both sources of the model after their stops", () => {
    expect([...heldSourceKeys(held, grokStopMs + MIN)].sort()).toEqual([claudeKey, grokKey].sort());
  });

  it("releases the home source for the new account, on a reseller too", () => {
    const grokChanged = {
      ...grok,
      usageLimits: {
        ...grok.usageLimits!,
        checkedAt: iso(nowMs),
        nativeAllowanceObservedAt: iso(nowMs),
        accountChangedAt: iso(changedMs),
        windows: [{ id: "plan", kind: "weekly" as const, label: "Plan", usedPercent: 2 }],
      },
    } as ServerProvider;
    const providers = [claude(nowMs, { changed: changedMs }), grokChanged];
    const after = limitSourceHolds(held, [], nowMs, usageReadReleasesHold(providers, nowMs));
    expect(heldSourceKeys(after, nowMs).size).toBe(0);
  });

  it("keeps a reseller held on a read alone", () => {
    const grokRead = {
      ...grok,
      usageLimits: {
        ...grok.usageLimits!,
        checkedAt: iso(nowMs),
        nativeAllowanceObservedAt: iso(nowMs),
        windows: [{ id: "plan", kind: "weekly" as const, label: "Plan", usedPercent: 2 }],
      },
    } as ServerProvider;
    const after = limitSourceHolds(
      held,
      [],
      nowMs,
      usageReadReleasesHold([claude(nowMs), grokRead], nowMs),
    );
    expect([...heldSourceKeys(after, nowMs)]).toContain(grokKey);
  });
});

it("does not bounce home on a stale read or one already at the configured threshold", () => {
  const rule = { providerLimitAction: "switch", providerLimitSwitchAtPercent: 90 } as const;
  const go = (home: ServerProvider) =>
    limitFallbackReturnCommand(thread, origin(), [home, grok], nowMs, 0, rule);
  expect(go(claude(nowMs, { fable: 89 }))).not.toBeNull();
  expect(go(claude(nowMs, { fable: 90 }))).toBeNull();
  expect(go(claude(nowMs - 6 * MIN, { fable: 10 }))).toBeNull();
});
