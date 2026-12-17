import { EnvironmentId, WS_METHODS } from "@specweave-studio/contracts";
import { afterEach, describe, expect, it } from "@effect/vitest";
import * as DateTime from "effect/DateTime";
import * as Deferred from "effect/Deferred";
import * as Effect from "effect/Effect";
import * as Fiber from "effect/Fiber";
import * as Schema from "effect/Schema";
import * as TestClock from "effect/testing/TestClock";
import { ClientActivityClientId } from "@specweave-studio/contracts";
import { vi } from "vite-plus/test";

import {
  ACTIVITY_REPORT_REPEAT_MS,
  appClientId,
  createActivityReportDeduper,
  backgroundActivityClientId,
  createActivityReport,
  hostEnvironmentIdOf,
  makeActivityReports,
  REPORT_INTERVAL_MS,
  interactedRecentlyHere,
  noteRealInteraction,
  observeBackgroundActivitySubscription,
  retainedBackgroundScopes,
  wasRecentlyInteracted,
} from "./backgroundActivityReporter.ts";

describe("wasRecentlyInteracted", () => {
  it("expires interaction independently of window focus", () => {
    expect(wasRecentlyInteracted(10_000, 55_000)).toBe(true);
    expect(wasRecentlyInteracted(10_000, 55_001)).toBe(false);
  });

  it("rejects future timestamps", () => {
    expect(wasRecentlyInteracted(10_001, 10_000)).toBe(false);
  });

  it("reads a window as in use only after real input a moment ago", () => {
    noteRealInteraction(null);
    expect(interactedRecentlyHere(10_000)).toBe(false);
    noteRealInteraction(10_000);
    expect(interactedRecentlyHere(55_000)).toBe(true);
    expect(interactedRecentlyHere(55_001)).toBe(false);
    noteRealInteraction(null);
  });

  it.effect("retains an observed subscription until its returned finalizer runs", () =>
    Effect.gen(function* () {
      const environmentId = EnvironmentId.make("environment-observation-test");
      const scope = { type: "vcs-status" as const, cwd: "/repo" };
      const releasePassive = yield* observeBackgroundActivitySubscription({
        environmentId,
        method: WS_METHODS.subscribeVcsStatus,
        input: { cwd: scope.cwd, includeRemote: false },
      });
      expect(retainedBackgroundScopes(environmentId)).toEqual([]);
      const release = yield* observeBackgroundActivitySubscription({
        environmentId,
        method: WS_METHODS.subscribeVcsStatus,
        input: { cwd: scope.cwd },
      });

      expect(retainedBackgroundScopes(environmentId)).toEqual([scope]);

      yield* releasePassive;
      expect(retainedBackgroundScopes(environmentId)).toEqual([scope]);

      yield* release;
      expect(retainedBackgroundScopes(environmentId)).toEqual([]);
    }),
  );

  it.effect("tells the machine which agent's sign-in state is on screen", () =>
    Effect.gen(function* () {
      const environmentId = EnvironmentId.make("environment-sign-in-test");
      const release = yield* observeBackgroundActivitySubscription({
        environmentId,
        method: WS_METHODS.providerAuthSubscribe,
        input: { instanceId: "claudeAgent_work" },
      });
      const again = yield* observeBackgroundActivitySubscription({
        environmentId,
        method: WS_METHODS.providerAuthSubscribe,
        input: { instanceId: "claudeAgent_work" },
      });
      expect(retainedBackgroundScopes(environmentId)).toEqual([
        { type: "provider-status", instanceId: "claudeAgent_work" },
      ]);
      // Two rows for one agent: the signal lasts until the last one is gone.
      yield* release;
      expect(retainedBackgroundScopes(environmentId)).toHaveLength(1);
      yield* again;
      expect(retainedBackgroundScopes(environmentId)).toEqual([]);
    }),
  );
});

describe("backgroundActivityClientId", () => {
  const CLIENT_ID_KEY = "specweave-studio.backgroundActivity.clientId";
  const WINDOW_ID_KEY = "specweave-studio.backgroundActivity.windowId";
  const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;

  function memoryStorage(initial: Record<string, string> = {}) {
    const values = new Map(Object.entries(initial));
    return {
      getItem: (key: string) => values.get(key) ?? null,
      setItem: (key: string, value: string) => void values.set(key, value),
    };
  }

  function stubWindow(input: {
    readonly desktop: boolean;
    readonly role: "main" | "project" | "artifact-app";
    readonly localStorage?: ReturnType<typeof memoryStorage>;
    readonly sessionStorage?: ReturnType<typeof memoryStorage> | null;
  }) {
    const stub = {
      ...(input.desktop ? { desktopBridge: { getWindowRole: () => input.role } } : {}),
      localStorage: input.localStorage ?? memoryStorage({ [CLIENT_ID_KEY]: "stored-client" }),
    };
    if (input.sessionStorage === null) {
      Object.defineProperty(stub, "sessionStorage", {
        get: () => {
          throw new Error("storage blocked");
        },
      });
    } else {
      Object.assign(stub, { sessionStorage: input.sessionStorage ?? memoryStorage() });
    }
    vi.stubGlobal("window", stub);
  }

  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it("keeps the stored id for the main window and the browser", () => {
    stubWindow({ desktop: true, role: "main" });
    expect(backgroundActivityClientId()).toBe("stored-client");
    stubWindow({ desktop: false, role: "project" });
    expect(backgroundActivityClientId()).toBe("stored-client");
  });

  it("gives a project window its own id that survives a reload", () => {
    const sessionStorage = memoryStorage();
    stubWindow({ desktop: true, role: "project", sessionStorage });
    const clientId = backgroundActivityClientId();
    const [stored, windowId, ...rest] = clientId.split(":");
    expect(stored).toBe("stored-client");
    expect(windowId).toMatch(UUID);
    expect(rest).toEqual([]);
    expect(sessionStorage.getItem(WINDOW_ID_KEY)).toBe(windowId);

    // A reload keeps session storage, so the same window keeps its id.
    stubWindow({ desktop: true, role: "project", sessionStorage });
    expect(backgroundActivityClientId()).toBe(clientId);
  });

  it("gives an installed-page window its own id, never the main window's", () => {
    stubWindow({ desktop: true, role: "artifact-app" });
    const clientId = backgroundActivityClientId();
    expect(clientId).not.toBe("stored-client");
    expect(clientId.slice("stored-client:".length)).toMatch(UUID);
  });

  it("separates two project windows that share the stored id", () => {
    stubWindow({ desktop: true, role: "project" });
    const first = backgroundActivityClientId();
    stubWindow({ desktop: true, role: "project" });
    const second = backgroundActivityClientId();
    expect(first).not.toBe(second);
    expect(first.startsWith("stored-client:")).toBe(true);
    expect(second.startsWith("stored-client:")).toBe(true);
  });

  it("keeps one id per window when session storage is unavailable", () => {
    stubWindow({ desktop: true, role: "project", sessionStorage: null });
    const clientId = backgroundActivityClientId();
    expect(clientId.slice("stored-client:".length)).toMatch(UUID);
    expect(backgroundActivityClientId()).toBe(clientId);
  });

  it("stays inside the server's client id limit", () => {
    const decode = Schema.decodeUnknownSync(ClientActivityClientId);
    stubWindow({ desktop: true, role: "project" });
    expect(decode(backgroundActivityClientId())).toHaveLength("stored-client:".length + 36);

    const sessionStorage = memoryStorage();
    stubWindow({
      desktop: true,
      role: "project",
      localStorage: memoryStorage({ [CLIENT_ID_KEY]: "s".repeat(128) }),
      sessionStorage,
    });
    const clientId = backgroundActivityClientId();
    expect(decode(clientId)).toHaveLength(128);
    expect(clientId).toBe(`${"s".repeat(91)}:${sessionStorage.getItem(WINDOW_ID_KEY)}`);
    // Shortening is stable: the same window reports the same id every time.
    expect(backgroundActivityClientId()).toBe(clientId);
  });
});

describe("activity report presence", () => {
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  function stubPage() {
    vi.stubGlobal("window", {
      localStorage: {
        getItem: () => "stored-client",
        setItem: () => undefined,
      },
    });
    vi.stubGlobal("document", { visibilityState: "hidden", hasFocus: () => false });
  }

  it("sends the last real interaction and this app's own machine", () => {
    stubPage();
    const environmentId = EnvironmentId.make("env-remote");
    const host = EnvironmentId.make("env-host");
    const report = createActivityReport(environmentId, 1_000, 5_000, {
      lastUserInteractionAtMs: 4_000,
      hostEnvironmentId: host,
    });
    expect(report.hostEnvironmentId).toBe(host);
    expect(report.lastInteractionAt && DateTime.toEpochMillis(report.lastInteractionAt)).toBe(
      4_000,
    );
  });

  it("claims no interaction before the first one, and no host without a primary", () => {
    stubPage();
    const report = createActivityReport(EnvironmentId.make("env-remote"), 1_000, 5_000, {
      lastUserInteractionAtMs: null,
      hostEnvironmentId: null,
    });
    expect("lastInteractionAt" in report).toBe(false);
    expect("hostEnvironmentId" in report).toBe(false);
  });

  it("names the primary entry as this app's machine", () => {
    const primary = EnvironmentId.make("env-primary");
    expect(
      hostEnvironmentIdOf(
        new Map([
          [EnvironmentId.make("env-saved"), { target: { _tag: "SavedConnectionTarget" } }],
          [primary, { target: { _tag: "PrimaryConnectionTarget" } }],
        ]),
      ),
    ).toBe(primary);
    expect(
      hostEnvironmentIdOf(
        new Map([[EnvironmentId.make("env-saved"), { target: { _tag: "SavedConnectionTarget" } }]]),
      ),
    ).toBeNull();
  });

  it("reads every window of one app as that app", () => {
    expect(appClientId("stored-client")).toBe("stored-client");
    expect(appClientId("stored-client:3f0c")).toBe("stored-client");
  });
});

describe("activity report repeats", () => {
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  function stubPage(focused: boolean) {
    vi.stubGlobal("window", {
      localStorage: { getItem: () => "stored-client", setItem: () => undefined },
    });
    vi.stubGlobal("document", { visibilityState: "visible", hasFocus: () => focused });
  }

  const machines = Array.from({ length: 6 }, (_, index) => EnvironmentId.make(`env-${index}`));

  it("sends a burst of unchanged reports once per machine, and the renewal tick always", () => {
    stubPage(true);
    const deduper = createActivityReportDeduper();
    let sends = 0;
    // 20 triggers (focus, online, catalog and scope changes) over 9.5 s that
    // change nothing the report says: 120 sends before 1902.
    for (let trigger = 0; trigger < 20; trigger += 1) {
      const at = 10_000 + trigger * 500;
      for (const environmentId of machines) {
        const report = createActivityReport(environmentId, 10_000, at);
        if (!deduper.shouldSend(environmentId, report, at)) continue;
        sends += 1;
        deduper.accepted(environmentId, report, at, deduper.begin(environmentId));
      }
    }
    expect(sends).toBe(machines.length);
    // Typing or moving the pointer through a burst is not a new report either.
    const typedAt = 10_000 + 9_000;
    const typing = createActivityReport(machines[0]!, typedAt, typedAt + 100, {
      lastUserInteractionAtMs: typedAt,
      hostEnvironmentId: null,
    });
    deduper.accepted(machines[0]!, typing, typedAt + 100, deduper.begin(machines[0]!));
    const stillTyping = createActivityReport(machines[0]!, typedAt + 400, typedAt + 500, {
      lastUserInteractionAtMs: typedAt + 400,
      hostEnvironmentId: null,
    });
    expect(deduper.shouldSend(machines[0]!, stillTyping, typedAt + 500)).toBe(false);
    // The 25 s tick renews the 45 s lease whatever it says.
    const tick = 10_000 + 25_000;
    expect(
      deduper.shouldSend(machines[0]!, createActivityReport(machines[0]!, 10_000, tick), tick),
    ).toBe(true);
    expect(ACTIVITY_REPORT_REPEAT_MS).toBeLessThan(25_000);
  });

  it("reports focus again while a blur is in flight and ignores its late result", () => {
    const id = machines[0]!;
    const deduper = createActivityReportDeduper();
    stubPage(true);
    const focused = createActivityReport(id, 10_000, 10_000);
    deduper.accepted(id, focused, 10_000, deduper.begin(id));
    stubPage(false);
    const blurred = createActivityReport(id, 10_000, 10_100);
    const pending = deduper.begin(id);
    stubPage(true);
    const returned = createActivityReport(id, 10_000, 10_200);
    expect(deduper.shouldSend(id, returned, 10_200)).toBe(true);
    deduper.accepted(id, returned, 10_200, deduper.begin(id));
    deduper.accepted(id, blurred, 10_100, pending);
    expect(deduper.shouldSend(id, returned, 10_300)).toBe(false);
  });

  it("sends at once when the report changes, and again after a failed send", () => {
    stubPage(true);
    const deduper = createActivityReportDeduper();
    const focused = createActivityReport(machines[0]!, 10_000, 10_000);
    const send = deduper.begin(machines[0]!);
    deduper.accepted(machines[0]!, focused, 10_000, send);
    stubPage(false);
    expect(
      deduper.shouldSend(machines[0]!, createActivityReport(machines[0]!, 10_000, 10_100), 10_100),
    ).toBe(true);
    deduper.forget(machines[0]!, send);
    stubPage(true);
    expect(
      deduper.shouldSend(machines[0]!, createActivityReport(machines[0]!, 10_000, 10_200), 10_200),
    ).toBe(true);
  });

  it.effect("keeps renewing healthy machines every tick while another machine stalls", () =>
    Effect.gen(function* () {
      stubPage(true);
      const [healthy, stalled] = [machines[0]!, machines[1]!];
      const renewedAt: number[] = [];
      const reports = makeActivityReports({
        reports: (at) =>
          Effect.succeed([
            [healthy, createActivityReport(healthy, at, at)],
            [stalled, createActivityReport(stalled, at, at)],
          ] as const),
        // A half-open socket: the stalled machine's send never answers.
        send: (environmentId, input) =>
          environmentId === stalled
            ? Effect.never
            : Effect.sync(() => renewedAt.push(DateTime.toEpochMillis(input.observedAt))),
      });
      yield* Effect.forkChild(reports.renewals);
      for (let step = 0; step < 8; step += 1) yield* TestClock.adjust("12500 millis");
      expect(renewedAt).toEqual([0, 1, 2, 3, 4].map((tick) => tick * REPORT_INTERVAL_MS));
    }),
  );

  it.effect("never lets an older send overwrite what a newer one told the machine", () =>
    Effect.gen(function* () {
      const machine = machines[0]!;
      let focused = true;
      vi.stubGlobal("window", {
        localStorage: { getItem: () => "stored-client", setItem: () => undefined },
      });
      vi.stubGlobal("document", { visibilityState: "visible", hasFocus: () => focused });
      const sent: boolean[] = [];
      const slowRenewal = yield* Deferred.make<void>();
      const reports = makeActivityReports({
        reports: (at) =>
          Effect.succeed([[machine, createActivityReport(machine, at, at)]] as const),
        send: (_environmentId, input) =>
          Effect.suspend(() => {
            sent.push(input.focused);
            return sent.length === 1 ? Deferred.await(slowRenewal) : Effect.void;
          }),
      });
      // The renewal says focused and waits; a blur report says unfocused and lands first.
      const renewal = yield* Effect.forkChild(reports.report(true));
      yield* Effect.yieldNow;
      focused = false;
      yield* reports.report(false);
      yield* Deferred.succeed(slowRenewal, undefined);
      yield* Fiber.join(renewal);
      // Focus comes back a moment later: the machine must hear it.
      focused = true;
      yield* reports.report(false);
      expect(sent).toEqual([true, false, true]);
    }),
  );
});
