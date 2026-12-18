/**
 * Benchmark hook: lets the hill-climb harness stream domain events through the
 * real event sink (projections, receipts, live shell and thread streams) while a
 * headless browser measures navigation and typing. Streams written by another
 * process never reach the live streams, which only carry this process's commits.
 *
 * Inert in the shipped app: it registers only when the harness preloaded its
 * server probe (`scripts/studio-bench/hillclimb/serverProbe.mjs`, passed with
 * `--import`), which defines `globalThis.__persiBenchProbe`. Nothing else does.
 */
import { OrchestrationV2DomainEvent } from "@specweave-studio/contracts";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Schema from "effect/Schema";

import * as EventSink from "./EventSink.ts";

interface BenchProbe {
  readonly registerEventWriter: (write: (events: unknown) => Promise<number>) => void;
}

const probeOf = (): BenchProbe | undefined => {
  const probe = (globalThis as { __persiBenchProbe?: Partial<BenchProbe> }).__persiBenchProbe;
  return typeof probe?.registerEventWriter === "function" ? (probe as BenchProbe) : undefined;
};

// The harness sends JSON, so decode the JSON form (ISO dates and the like).
const decodeEvents = Schema.decodeUnknownEffect(
  Schema.toCodecJson(Schema.Array(OrchestrationV2DomainEvent)),
);

export const layer = Layer.effectDiscard(
  Effect.gen(function* () {
    const probe = probeOf();
    if (probe === undefined) return;
    const sink = yield* EventSink.EventSinkV2;
    const runPromise = Effect.runPromiseWith(yield* Effect.context<never>());
    // Once the layer closes, its sink is gone: refuse rather than write
    // through it, and leave a writer a rebuilt layer registers alone.
    let closed = false;
    yield* Effect.addFinalizer(() =>
      Effect.sync(() => {
        closed = true;
      }),
    );
    probe.registerEventWriter((events) =>
      closed
        ? Promise.reject(new Error("The bench event writer's server layer has closed."))
        : runPromise(
            decodeEvents(events).pipe(
              Effect.flatMap((decoded) => sink.write({ events: decoded })),
              Effect.map((stored) => stored.length),
            ),
          ),
    );
  }),
);
