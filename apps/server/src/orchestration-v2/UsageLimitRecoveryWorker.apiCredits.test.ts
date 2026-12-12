import { assert, it } from "@effect/vitest";
import { ProviderInstanceId, RunId, ThreadId } from "@specweave-studio/contracts";
import * as Effect from "effect/Effect";
import * as TestClock from "effect/testing/TestClock";

import { claudeLimitStop, claudeSweepHarness } from "./UsageLimitRecoveryWorker.testkit.ts";

const claudeMax = ProviderInstanceId.make("claudeAgent");
const claudeApi = ProviderInstanceId.make("claude-api");
const threadId = ThreadId.make("claude-limited");

/** A thread the API-credit rule moved from its Max subscription to an API key, stopped there. */
const onApiCredits = (resetMs: number) => ({
  ...claudeLimitStop(resetMs),
  providerInstanceId: claudeApi,
});
const subscriptionRun = {
  id: RunId.make("subscription-run"),
  ordinal: 1,
  providerInstanceId: claudeMax,
  modelSelection: { instanceId: claudeMax, model: "claude-opus-5-5" },
  userMessageId: "message-1",
};
/** The continuation the API-credit rule sent: `limit-api:<thread>:<stopped run>`. */
const detourRun = {
  id: RunId.make("failed-run"),
  ordinal: 2,
  providerInstanceId: claudeApi,
  modelSelection: { instanceId: claudeApi, model: "claude-opus-5-5" },
  userMessageId: `limit-api:${threadId}:subscription-run`,
};
/** The same stop on an API-key instance a person chose. */
const chosenRun = { ...detourRun, userMessageId: "message-2" };

const switchRule = (providerLimitUseApiCredits: boolean) => ({
  providerLimitAction: "switch" as const,
  providerLimitWaitUnderMinutes: 10,
  providerLimitUseApiCredits,
});

const sweepAtReset = (input: {
  readonly useApiCredits: boolean;
  readonly runs: ReadonlyArray<Record<string, unknown>>;
}) =>
  Effect.gen(function* () {
    // A short API rate-limit reset, inside the project's 10-minute wait.
    const resetMs = 2 * 60_000;
    const { state, sweep } = claudeSweepHarness({
      thread: onApiCredits(resetMs),
      runs: input.runs as never,
      settings: switchRule(input.useApiCredits),
    });
    yield* sweep;
    yield* TestClock.adjust("3 minutes");
    yield* sweep;
    yield* sweep;
    return state.commands;
  });

it.effect("leaves a stopped API-credit detour to the way back when the rule is off", () =>
  Effect.gen(function* () {
    const commands = yield* sweepAtReset({
      useApiCredits: false,
      runs: [subscriptionRun, detourRun],
    });
    assert.deepEqual(commands, []);
  }),
);

it.effect("still resumes a detour the rule allows, and an API instance a person chose", () =>
  Effect.gen(function* () {
    const allowed = yield* sweepAtReset({
      useApiCredits: true,
      runs: [subscriptionRun, detourRun],
    });
    assert.isTrue(allowed.some((command) => command.type === "message.dispatch"));
    const chosen = yield* sweepAtReset({
      useApiCredits: false,
      runs: [subscriptionRun, chosenRun],
    });
    assert.isTrue(chosen.some((command) => command.type === "message.dispatch"));
  }),
);
