import { assert, describe, it } from "@effect/vitest";
import * as Clock from "effect/Clock";
import * as Deferred from "effect/Deferred";
import * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";
import * as Fiber from "effect/Fiber";
import * as FileSystem from "effect/FileSystem";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Sink from "effect/Sink";
import * as Stream from "effect/Stream";
import * as TestClock from "effect/testing/TestClock";
import { HttpClient, HttpClientRequest, HttpClientResponse } from "effect/http";
import { ChildProcess, ChildProcessSpawner } from "effect/process";

import * as DesktopObservability from "../app/DesktopObservability.ts";
import * as DesktopBrowserHost from "../preview/DesktopBrowserHost.ts";
import * as DesktopTelemetryPublisher from "../telemetry/DesktopTelemetryPublisher.ts";
import * as DesktopWslEnvironment from "../wsl/DesktopWslEnvironment.ts";
import {
  backendHoldApplies,
  backendLivenessFromEnv,
  backendLivenessStep,
  DEFAULT_BACKEND_LIVENESS,
  initialBackendLivenessState,
  watchBackendLiveness,
  type BackendLivenessState,
} from "./backendLiveness.ts";
import * as DesktopBackendManager from "./DesktopBackendManager.ts";

const limits = { intervalMs: 10_000, missLimit: 9 };

/** Feeds one check per entry: `[seconds since start, answered, held?]`. */
const feed = (checks: ReadonlyArray<readonly [number, boolean, boolean?]>) => {
  let state: BackendLivenessState = initialBackendLivenessState(0);
  let unresponsiveAt: number | undefined;
  for (const [second, answered, held] of checks) {
    const step = backendLivenessStep(state, {
      ...limits,
      now: second * 1_000,
      answered,
      held: held ?? false,
    });
    state = step.state;
    if (step.unresponsive && unresponsiveAt === undefined) unresponsiveAt = second;
  }
  return { state, unresponsiveAt };
};
const misses = (from: number, count: number) =>
  Array.from({ length: count }, (_, index) => [from + index * 10, false] as const);

describe("backend liveness step", () => {
  it("calls a backend unresponsive at the ninth miss in a row, not before", () => {
    assert.strictEqual(feed(misses(10, 8)).unresponsiveAt, undefined);
    const result = feed(misses(10, 9));
    assert.strictEqual(result.unresponsiveAt, 90);
    assert.strictEqual(result.state.misses, 9);
    assert.strictEqual(result.state.lastAnswerAt, 0);
  });

  it("starts over when the backend answers", () => {
    const result = feed([...misses(10, 8), [90, true], ...misses(100, 8)]);
    assert.strictEqual(result.unresponsiveAt, undefined);
    assert.strictEqual(result.state.misses, 8);
    assert.strictEqual(result.state.lastAnswerAt, 90_000);
  });

  it("does not add misses across a gap in the checks: the computer slept", () => {
    // Eight misses, an hour without any check, then the check after the wake misses too.
    const result = feed([...misses(10, 8), [3_690, false]]);
    assert.strictEqual(result.unresponsiveAt, undefined);
    assert.strictEqual(result.state.misses, 1);
    // It still ends a backend that stays silent after the wake.
    assert.strictEqual(
      feed([...misses(10, 8), [3_690, false], ...misses(3_700, 8)]).unresponsiveAt,
      3_770,
    );
  });

  it("does not add misses across a clock that moved back", () => {
    const result = feed([...misses(10, 8), [5, false]]);
    assert.strictEqual(result.unresponsiveAt, undefined);
    assert.strictEqual(result.state.misses, 1);
  });

  it("does not count while the backend says it blocks on purpose", () => {
    const held = Array.from({ length: 30 }, (_, index) => [10 + index * 10, false, true] as const);
    const result = feed([...held, ...misses(310, 8)]);
    assert.strictEqual(result.unresponsiveAt, undefined);
    assert.strictEqual(result.state.misses, 8);
  });
});

describe("backend liveness settings", () => {
  it("reports by default, restarts only when asked to", () => {
    assert.strictEqual(DEFAULT_BACKEND_LIVENESS.restart, false);
    assert.deepEqual(backendLivenessFromEnv({ STUDIO_BACKEND_LIVENESS: " Restart " }), {
      ...DEFAULT_BACKEND_LIVENESS,
      restart: true,
    });
  });

  it("is on unless turned off", () => {
    assert.strictEqual(backendLivenessFromEnv({}), DEFAULT_BACKEND_LIVENESS);
    assert.strictEqual(
      backendLivenessFromEnv({ STUDIO_BACKEND_LIVENESS: "1" }),
      DEFAULT_BACKEND_LIVENESS,
    );
    assert.strictEqual(backendLivenessFromEnv({ STUDIO_BACKEND_LIVENESS: "0" }), undefined);
    assert.strictEqual(backendLivenessFromEnv({ STUDIO_BACKEND_LIVENESS: " Off " }), undefined);
  });

  it("checks every 10 s, waits 5 s for an answer, and allows nine misses", () => {
    assert.strictEqual(Duration.toMillis(DEFAULT_BACKEND_LIVENESS.interval), 10_000);
    assert.strictEqual(Duration.toMillis(DEFAULT_BACKEND_LIVENESS.requestTimeout), 5_000);
    assert.strictEqual(DEFAULT_BACKEND_LIVENESS.missLimit, 9);
  });
});

describe("backend hold marker", () => {
  const now = Date.parse("2026-12-05T21:00:00Z");
  it("counts only for the running backend and only while recent", () => {
    const fresh = { markerText: "4242\n", markerWrittenAt: now - 60_000, pid: 4242, now };
    assert.isTrue(backendHoldApplies(fresh));
    assert.isFalse(backendHoldApplies({ ...fresh, pid: 4243 }));
    assert.isFalse(backendHoldApplies({ ...fresh, markerWrittenAt: now - 31 * 60_000 }));
    assert.isFalse(backendHoldApplies({ ...fresh, markerWrittenAt: undefined }));
    assert.isFalse(backendHoldApplies({ ...fresh, markerText: "" }));
  });
});

const advance = (seconds: number) =>
  Effect.forEach(Array.from({ length: seconds / 5 }), () => TestClock.adjust(Duration.seconds(5)), {
    discard: true,
  });

describe("backend liveness watch", () => {
  it.effect("keeps watching a backend that answers", () =>
    Effect.gen(function* () {
      let checks = 0;
      const fiber = yield* watchBackendLiveness({
        settings: DEFAULT_BACKEND_LIVENESS,
        check: Effect.sync(() => {
          checks += 1;
          return true;
        }),
      }).pipe(Effect.forkChild);

      yield* advance(600);

      assert.strictEqual(checks, 60);
      assert.isUndefined(fiber.pollUnsafe());
      yield* Fiber.interrupt(fiber);
    }),
  );

  it.effect("returns after nine checks without an answer, ten seconds apart", () =>
    Effect.gen(function* () {
      const startedAt: Array<number> = [];
      let answering = true;
      const fiber = yield* watchBackendLiveness({
        settings: DEFAULT_BACKEND_LIVENESS,
        check: Effect.gen(function* () {
          startedAt.push(yield* Clock.currentTimeMillis);
          if (answering) return true;
          // No answer: the request runs into its timeout.
          yield* Effect.sleep(DEFAULT_BACKEND_LIVENESS.requestTimeout);
          return false;
        }),
      }).pipe(Effect.forkChild);

      yield* advance(30);
      answering = false;
      yield* advance(90);
      assert.isUndefined(fiber.pollUnsafe());
      yield* advance(5);

      const result = yield* Fiber.join(fiber);
      assert.deepEqual(result, { misses: 9, silentMs: 95_000 });
      assert.deepEqual(
        startedAt.map((at) => at / 1_000),
        [10, 20, 30, 40, 50, 60, 70, 80, 90, 100, 110, 120],
      );
    }),
  );

  it.effect("asks whether the backend holds only when it did not answer", () =>
    Effect.gen(function* () {
      let asked = 0;
      let held = true;
      const fiber = yield* watchBackendLiveness({
        settings: DEFAULT_BACKEND_LIVENESS,
        check: Effect.succeed(false),
        isHeld: Effect.sync(() => {
          asked += 1;
          return held;
        }),
      }).pipe(Effect.forkChild);

      yield* advance(300);
      assert.strictEqual(asked, 30);
      assert.isUndefined(fiber.pollUnsafe());

      held = false;
      yield* advance(90);
      assert.strictEqual((yield* Fiber.join(fiber)).misses, 9);
    }),
  );
});

const baseConfig: DesktopBackendManager.DesktopBackendStartConfig = {
  executablePath: "/electron",
  args: ["/server/bin.mjs", "--bootstrap-fd", "3"],
  entryPath: "/server/bin.mjs",
  cwd: "/server",
  env: { ELECTRON_RUN_AS_NODE: "1" },
  bootstrap: {
    mode: "desktop",
    noBrowser: true,
    port: 8319,
    studioHome: "/tmp/studio",
    host: "127.0.0.1",
    desktopBootstrapToken: "token",
    tailscaleServeEnabled: false,
    tailscaleServePort: 443,
  },
  bootstrapDelivery: "fd3",
  extendEnv: true,
  httpBaseUrl: new URL("http://127.0.0.1:8319"),
  captureOutput: true,
  preflightFailure: Option.none(),
};

/** A backend process that only ends when it is signalled. */
const makeHungProcess = (pid: number, kills: Array<ChildProcess.KillOptions | undefined>) =>
  Effect.gen(function* () {
    const ended = yield* Deferred.make<void>();
    return ChildProcessSpawner.makeHandle({
      pid: ChildProcessSpawner.ProcessId(pid),
      stdout: Stream.empty,
      stderr: Stream.empty,
      all: Stream.empty,
      exitCode: Deferred.await(ended).pipe(Effect.as(ChildProcessSpawner.ExitCode(1))),
      isRunning: Effect.succeed(true),
      kill: (options) =>
        Effect.sync(() => kills.push(options)).pipe(
          Effect.andThen(Deferred.succeed(ended, void 0)),
        ),
      stdin: Sink.drain,
      getInputFd: () => Sink.drain,
      getOutputFd: () => Stream.empty,
      unref: Effect.succeed(Effect.void),
    });
  });

/** Answers until `silent()` says otherwise, then never answers again. */
const layerHttpClient = (silent: () => boolean) =>
  Layer.succeed(
    HttpClient.HttpClient,
    HttpClient.make((request: HttpClientRequest.HttpClientRequest) =>
      silent()
        ? Effect.never
        : Effect.succeed(HttpClientResponse.fromWeb(request, new Response(null, { status: 200 }))),
    ),
  );

describe("backend process liveness", () => {
  it.effect("ends a ready backend that stops answering and says why", () =>
    Effect.gen(function* () {
      const kills: Array<ChildProcess.KillOptions | undefined> = [];
      let silent = false;
      let reported: unknown;
      const layerSpawner = Layer.succeed(
        ChildProcessSpawner.ChildProcessSpawner,
        ChildProcessSpawner.make(() => makeHungProcess(123, kills)),
      );

      const fiber = yield* DesktopBackendManager.runBackendProcess({
        ...baseConfig,
        desktopTelemetryStream: Stream.empty,
        liveness: { ...DEFAULT_BACKEND_LIVENESS, restart: true },
        onUnresponsive: (info, ending) => Effect.sync(() => void (reported = { ...info, ending })),
      }).pipe(
        Effect.scoped,
        Effect.provide(
          Layer.merge(
            layerSpawner,
            layerHttpClient(() => silent),
          ),
        ),
        Effect.forkChild,
      );

      yield* advance(60);
      assert.deepEqual(kills, []);
      silent = true;
      yield* advance(90);
      assert.deepEqual(kills, []);
      yield* advance(5);

      const exit = yield* Fiber.join(fiber);
      assert.strictEqual(kills.length, 1);
      assert.strictEqual(kills[0]?.killSignal, "SIGTERM");
      assert.strictEqual(
        Duration.toMillis(Duration.fromInputUnsafe(kills[0]?.forceKillAfter ?? 0)),
        2_000,
      );
      assert.deepEqual(reported, { misses: 9, silentMs: 95_000, ending: true });
      assert.isTrue(Option.isNone(exit.code));
      assert.strictEqual(
        exit.reason,
        "unresponsive: no answer for 95 s (9 checks in a row); ended by the app",
      );
    }),
  );

  it.effect("by default reports a silent backend once per outage and leaves it running", () =>
    Effect.gen(function* () {
      const kills: Array<ChildProcess.KillOptions | undefined> = [];
      let silent = false;
      const reports: Array<boolean> = [];
      const layerSpawner = Layer.succeed(
        ChildProcessSpawner.ChildProcessSpawner,
        ChildProcessSpawner.make(() => makeHungProcess(123, kills)),
      );

      const fiber = yield* DesktopBackendManager.runBackendProcess({
        ...baseConfig,
        desktopTelemetryStream: Stream.empty,
        liveness: DEFAULT_BACKEND_LIVENESS,
        onUnresponsive: (_info, ending) => Effect.sync(() => void reports.push(ending)),
      }).pipe(
        Effect.scoped,
        Effect.provide(
          Layer.merge(
            layerSpawner,
            layerHttpClient(() => silent),
          ),
        ),
        Effect.forkChild,
      );

      yield* advance(30);
      silent = true;
      yield* advance(100);
      assert.deepEqual(reports, [false]);
      // Still silent ten minutes later: the same outage, no second report, no kill.
      yield* advance(600);
      assert.deepEqual(reports, [false]);
      assert.deepEqual(kills, []);
      // It answers again, then goes silent again: a new outage.
      silent = false;
      yield* advance(30);
      silent = true;
      yield* advance(110);
      assert.deepEqual(reports, [false, false]);
      assert.deepEqual(kills, []);
      yield* Fiber.interrupt(fiber);
    }),
  );

  it.effect("leaves a silent backend alone when the check is off", () =>
    Effect.gen(function* () {
      const kills: Array<ChildProcess.KillOptions | undefined> = [];
      let silent = false;
      const layerSpawner = Layer.succeed(
        ChildProcessSpawner.ChildProcessSpawner,
        ChildProcessSpawner.make(() => makeHungProcess(123, kills)),
      );

      const fiber = yield* DesktopBackendManager.runBackendProcess({
        ...baseConfig,
        desktopTelemetryStream: Stream.empty,
      }).pipe(
        Effect.scoped,
        Effect.provide(
          Layer.merge(
            layerSpawner,
            layerHttpClient(() => silent),
          ),
        ),
        Effect.forkChild,
      );

      yield* advance(10);
      silent = true;
      yield* advance(600);

      assert.deepEqual(kills, []);
      yield* Fiber.interrupt(fiber);
    }),
  );

  it.effect("restarts the backend and keeps its last output", () =>
    Effect.scoped(
      Effect.gen(function* () {
        const kills: Array<ChildProcess.KillOptions | undefined> = [];
        const persisted: Array<string> = [];
        let spawned = 0;
        let silent = false;
        const stubLog: DesktopObservability.DesktopBackendOutputLogShape = {
          beginSession: () => Effect.void,
          writeOutputChunk: () => Effect.void,
          persistFailureSnapshot: () => Effect.void,
          persistFailure: ({ details }) => Effect.sync(() => void persisted.push(details)),
          discardSession: Effect.void,
        };
        const layerServices = Layer.mergeAll(
          FileSystem.layerNoop({ exists: () => Effect.succeed(true) }),
          Layer.succeed(
            ChildProcessSpawner.ChildProcessSpawner,
            ChildProcessSpawner.make(() => {
              spawned += 1;
              // The new backend answers again.
              if (spawned > 1) silent = false;
              return makeHungProcess(100 + spawned, kills);
            }),
          ),
          layerHttpClient(() => silent),
          Layer.succeed(DesktopObservability.DesktopBackendOutputLogFactory, {
            forInstance: () => Effect.succeed(stubLog),
          } satisfies DesktopObservability.DesktopBackendOutputLogFactory["Service"]),
          Layer.succeed(DesktopTelemetryPublisher.DesktopTelemetryPublisher, {
            latest: Effect.succeedNone,
            changes: Stream.empty,
            encoded: Stream.empty,
            handleControlForSource: () => Effect.void,
            removeControlSource: () => Effect.void,
            publishUpdateReport: () => Effect.void,
            updateRequests: Stream.empty,
            updateCommits: Stream.empty,
            updateCancellations: Stream.empty,
          }),
          DesktopBrowserHost.layer,
          DesktopWslEnvironment.layerTest({}),
        );
        let readyCount = 0;
        let shutdownCount = 0;
        const instance = yield* DesktopBackendManager.makeBackendInstance({
          id: DesktopBackendManager.PRIMARY_INSTANCE_ID,
          label: Effect.succeed("This machine"),
          configResolve: Effect.succeed(baseConfig),
          onReady: () => Effect.sync(() => void (readyCount += 1)),
          onShutdown: () => Effect.sync(() => void (shutdownCount += 1)),
          livenessEnv: { STUDIO_BACKEND_LIVENESS: "restart" },
        }).pipe(Effect.provide(layerServices));

        yield* instance.start;
        yield* advance(30);
        assert.strictEqual(readyCount, 1);
        assert.strictEqual((yield* instance.snapshot).activePid.pipe(Option.getOrUndefined), 101);

        silent = true;
        yield* advance(95);
        assert.strictEqual(kills.length, 1);
        assert.deepEqual(persisted, [
          "pid=101 unresponsive: no answer for 95 s (9 checks in a row); ended by the app",
        ]);
        assert.strictEqual(shutdownCount, 1);

        yield* advance(10);
        const snapshot = yield* instance.snapshot;
        assert.strictEqual(spawned, 2);
        assert.strictEqual(snapshot.activePid.pipe(Option.getOrUndefined), 102);
        assert.isTrue(snapshot.ready);
        assert.strictEqual(readyCount, 2);
      }),
    ),
  );
});
