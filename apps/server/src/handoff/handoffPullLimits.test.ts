import { EnvironmentId, ThreadId } from "@specweave-studio/contracts";
import { assert, describe, it } from "@effect/vitest";
import * as Deferred from "effect/Deferred";
import * as Effect from "effect/Effect";
import * as Fiber from "effect/Fiber";

import { makePullLimits } from "./handoffPullLimits.ts";

const ENV = EnvironmentId.make("env:source");
const THREAD = ThreadId.make("thread:source");

describe("handoffPullLimits", () => {
  it.effect(
    "enforces active limits and handles overlapping pulls without losing or leaking caps",
    () =>
      Effect.gen(function* () {
        const pullLimits = makePullLimits();
        const firstStarted = yield* Deferred.make<void>();
        const releaseFirst = yield* Deferred.make<void>();
        const secondStarted = yield* Deferred.make<void>();
        const releaseSecond = yield* Deferred.make<void>();

        const fiberA = yield* pullLimits
          .withLimits(
            { sourceEnvironmentId: ENV, sourceThreadId: THREAD },
            { runtimeMode: "auto", interactionMode: "default" },
            Deferred.succeed(firstStarted, undefined).pipe(
              Effect.andThen(Deferred.await(releaseFirst)),
            ),
          )
          .pipe(Effect.forkChild);
        yield* Deferred.await(firstStarted);

        // Overlapping narrower pull for the same source thread.
        const fiberB = yield* pullLimits
          .withLimits(
            { sourceEnvironmentId: ENV, sourceThreadId: THREAD },
            { runtimeMode: "approval-required", interactionMode: "plan" },
            Deferred.succeed(secondStarted, undefined).pipe(
              Effect.andThen(Deferred.await(releaseSecond)),
            ),
          )
          .pipe(Effect.forkChild);
        yield* Deferred.await(secondStarted);

        // While both are active, the narrower limit refuses auto/default.
        assert.isDefined(
          pullLimits.check({ sourceEnvironmentId: ENV }, { sourceThreadId: THREAD }, "auto", {
            interactionMode: "default",
          }),
        );

        // First pull exits before second: second's narrower limit must stay active!
        yield* Deferred.succeed(releaseFirst, undefined);
        yield* Fiber.join(fiberA);
        assert.isDefined(
          pullLimits.check({ sourceEnvironmentId: ENV }, { sourceThreadId: THREAD }, "auto", {
            interactionMode: "default",
          }),
        );
        assert.isUndefined(
          pullLimits.check(
            { sourceEnvironmentId: ENV },
            { sourceThreadId: THREAD },
            "approval-required",
            { interactionMode: "plan" },
          ),
        );

        // Once second exits too, no stale limit remains.
        yield* Deferred.succeed(releaseSecond, undefined);
        yield* Fiber.join(fiberB);
        assert.isUndefined(
          pullLimits.check(
            { sourceEnvironmentId: ENV },
            { sourceThreadId: THREAD },
            "full-access",
            {
              interactionMode: "default",
            },
          ),
        );
      }),
  );
});
