import { describe, expect, it } from "@effect/vitest";
import {
  ProviderDriverKind,
  ProviderInstanceId,
  type ServerProvider,
} from "@specweave-studio/contracts";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as Fiber from "effect/Fiber";
import * as TestClock from "effect/testing/TestClock";

import {
  MAX_REVIEWER_USAGE_REFRESHES,
  refreshReviewerUsage,
  staleReviewerInstances,
} from "./reviewerUsageRefresh.ts";

const now = Date.parse("2026-12-04T08:00:00.000Z");
const minutes = (n: number) => DateTime.formatIso(DateTime.makeUnsafe(now - n * 60_000));

function provider(id: string, ageMinutes: number, over: object = {}): ServerProvider {
  return {
    instanceId: ProviderInstanceId.make(id),
    driver: ProviderDriverKind.make("acpRegistry"),
    enabled: true,
    installed: true,
    status: "ready",
    auth: { status: "authenticated" },
    checkedAt: minutes(0),
    version: null,
    models: [{ slug: "gemini-4-neon", name: "Gemini 4 Neon", isCustom: false, capabilities: null }],
    slashCommands: [],
    skills: [],
    usageLimits: {
      checkedAt: minutes(ageMinutes),
      windows: [
        {
          id: "seven_day",
          kind: "weekly",
          label: "Weekly",
          usedPercent: 40,
          resetsAt: "2026-12-10T00:00:00.000Z",
        },
      ],
      ...over,
    },
  } as ServerProvider;
}

const pick = (id: string) => ({ instanceId: ProviderInstanceId.make(id), model: "gemini-4-neon" });

describe("staleReviewerInstances", () => {
  it("names accounts whose reading is stale or failed, once each, in order", () => {
    const providers = [
      provider("fresh", 1),
      provider("stale", 6),
      provider("failed", 1, { unavailable: { reason: "probeFailed" } }),
    ];
    expect(
      staleReviewerInstances({
        providers,
        candidates: [pick("failed"), pick("gone"), pick("stale"), pick("stale"), pick("fresh")],
        nowMs: now,
      }),
    ).toEqual(["failed", "stale"]);
  });

  it("reads nothing that cannot change the pick", () => {
    const claude = {
      ...provider("claude", 9),
      models: [{ slug: "claude-opus-5-5", name: "Opus 5.5", isCustom: false, capabilities: null }],
    } as ServerProvider;
    const author = { instanceId: ProviderInstanceId.make("claude"), model: "claude-opus-5-5" };
    const neverRead = provider("muse", 0, { windows: [], unavailable: { reason: "probeFailed" } });
    const providers = [claude, neverRead, provider("stale", 6), provider("fresh", 1)];
    expect(
      staleReviewerInstances({
        providers: [...providers, provider("behind", 9)],
        // The author's own family, an account that reports no usage, a stale
        // reviewer, one with known room, and one behind it.
        candidates: [author, pick("muse"), pick("stale"), pick("fresh"), pick("behind")],
        author,
        nowMs: now,
      }),
    ).toEqual(["stale"]);
    // With room already known at the head of the order nothing is read.
    expect(
      staleReviewerInstances({
        providers,
        candidates: [pick("fresh"), pick("stale")],
        author,
        nowMs: now,
      }),
    ).toEqual([]);
  });

  it("reads at most a few accounts for one pick", () => {
    const ids = ["a", "b", "c", "d", "e", "f"];
    expect(
      staleReviewerInstances({
        providers: ids.map((id) => provider(id, 9)),
        candidates: ids.map(pick),
        nowMs: now,
      }),
    ).toHaveLength(MAX_REVIEWER_USAGE_REFRESHES);
  });
});

describe("refreshReviewerUsage", () => {
  it.effect("returns the list as given when no reading is stale", () =>
    Effect.gen(function* () {
      const providers = [provider("fresh", 1)];
      let refreshed = 0;
      const result = yield* refreshReviewerUsage({
        registry: {
          getProviders: Effect.succeed([]),
          refreshInstance: () => Effect.sync(() => (refreshed += 1)).pipe(Effect.as([])),
        },
        providers,
        candidates: [pick("fresh")],
        nowMs: now,
      });
      expect(result).toBe(providers);
      expect(refreshed).toBe(0);
    }),
  );

  it.effect("reads a stale account again and answers with the new list", () =>
    Effect.gen(function* () {
      const after = [provider("copilot", 0)];
      const asked: string[] = [];
      const result = yield* refreshReviewerUsage({
        registry: {
          getProviders: Effect.succeed(after),
          refreshInstance: (id, options) =>
            Effect.sync(() => {
              // A plain status check: it reads usage again without dropping the agent probe.
              expect(options).toBeUndefined();
              asked.push(id);
              return after;
            }),
        },
        providers: [provider("copilot", 6)],
        candidates: [pick("copilot")],
        nowMs: now,
      });
      expect(asked).toEqual(["copilot"]);
      expect(result).toBe(after);
    }),
  );

  it.effect("waits a bounded time and leaves a slow read running", () =>
    Effect.gen(function* () {
      const before = [provider("copilot", 6)];
      let finished = false;
      const fiber = yield* refreshReviewerUsage({
        registry: {
          getProviders: Effect.succeed(before),
          refreshInstance: () =>
            Effect.sleep("30 seconds").pipe(
              Effect.andThen(Effect.sync(() => (finished = true))),
              Effect.as(before),
            ),
        },
        providers: before,
        candidates: [pick("copilot")],
        nowMs: now,
      }).pipe(Effect.forkChild);
      yield* TestClock.adjust("4 seconds");
      // The pick goes on with the list it has.
      expect(yield* Fiber.join(fiber)).toBe(before);
      expect(finished).toBe(false);
      yield* TestClock.adjust("30 seconds");
      expect(finished).toBe(true);
    }),
  );
});
