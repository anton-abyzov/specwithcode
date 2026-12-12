// @vitest-environment jsdom
import { it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import * as Tracer from "effect/Tracer";
import { act } from "react";
import { createRoot } from "react-dom/client";
import { expect, vi } from "vite-plus/test";

import * as ClientTracer from "../../observability/clientTracer";
import { RunningThreadKeepAlive } from "./RunningThreadKeepAlive";

const samples: Effect.Effect<void>[] = [];
vi.mock("../../lib/runtime", () => ({
  runtime: {
    runFork: (effect: Effect.Effect<void>) => samples.push(effect),
  },
}));
vi.mock("../../state/threads", async () => {
  const { Atom } = await import("effect/reactivity");
  return {
    runningThreadKeepAliveAtom: Atom.make(0),
    threadRetentionCounts: () => ({
      mounted: 2,
      idle: 3,
      runningKeepAlive: 1,
      hiddenPages: 1,
      hiddenThreads: 2,
    }),
  };
});

it.effect("samples only when tracing is enabled and stops with the desktop mount", () =>
  Effect.gen(function* () {
    vi.useFakeTimers({ toFake: ["setInterval", "clearInterval"] });
    vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
    const root = createRoot(document.createElement("div"));
    const spans: Tracer.NativeSpan[] = [];
    try {
      yield* Effect.promise(async () => {
        await act(async () => root.render(<RunningThreadKeepAlive />));
      });
      vi.advanceTimersByTime(60_000);
      ClientTracer.setDelegate(
        Tracer.make({
          span(options) {
            const span = new Tracer.NativeSpan(options);
            spans.push(span);
            return span;
          },
        }),
      );
      vi.advanceTimersByTime(60_000);
      expect(samples).toHaveLength(1);
      yield* Effect.provide(samples[0]!, ClientTracer.layer);
      expect(spans[0]!.name).toBe("web.threadRetention");
      expect(Object.fromEntries(spans[0]!.attributes)).toEqual({
        mounted: 2,
        idle: 3,
        runningKeepAlive: 1,
        hiddenPages: 1,
        hiddenThreads: 2,
      });
      yield* Effect.promise(async () => {
        await act(async () => root.render(null));
      });
      vi.advanceTimersByTime(60_000);
      expect(samples).toHaveLength(1);
    } finally {
      yield* Effect.promise(async () => {
        await act(async () => root.unmount());
      });
      ClientTracer.setDelegate(null);
      vi.useRealTimers();
      vi.unstubAllGlobals();
    }
  }),
);
