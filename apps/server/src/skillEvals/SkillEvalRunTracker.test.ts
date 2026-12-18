// @effect-diagnostics-next-line nodeBuiltinImport:off -- fixtures are laid out synchronously in temp folders.
import * as NodeFS from "node:fs";
import * as NodeOS from "node:os";
// @effect-diagnostics-next-line nodeBuiltinImport:off -- fixture paths.
import * as NodePath from "node:path";

import * as NodeCrypto from "@effect/platform-node/NodeCrypto";
import * as NodeServices from "@effect/platform-node/NodeServices";
import { it } from "@effect/vitest";
import {
  ProjectId,
  ProviderInstanceId,
  type SkillEvalCase,
  type SkillEvalRun,
  type SkillEvalRunConfig,
  type SkillEvalRunEvent,
  type SkillEvalsError,
} from "@specweave-studio/contracts";
import { createModelSelection } from "@specweave-studio/shared/model";
import * as Deferred from "effect/Deferred";
import * as Effect from "effect/Effect";
import * as Fiber from "effect/Fiber";
import * as Layer from "effect/Layer";
import * as Stream from "effect/Stream";
import { afterEach, describe, expect } from "vite-plus/test";

import type { SkillEvalArmRequest, SkillEvalArmResult } from "./SkillEvalArmRunner.ts";
import type { SkillEvalArmInit } from "./skillEvalArmStream.ts";
import {
  makeSkillEvalRunTracker,
  planSkillEvalCells,
  type SkillEvalProvider,
  type SkillEvalRunTrackerShape,
} from "./SkillEvalRunTracker.ts";
import { seededRandom } from "./skillEvalSplit.ts";
import {
  completedDevFloor,
  makeSkillEvalStore,
  type SkillEvalLocation,
  type SkillEvalStoreShape,
} from "./SkillEvalStore.ts";

const layer = Layer.merge(NodeServices.layer, NodeCrypto.layer);
const temps: Array<string> = [];
afterEach(() => {
  for (const folder of temps.splice(0)) NodeFS.rmSync(folder, { recursive: true, force: true });
});
const tempFolder = (prefix: string) => {
  const folder = NodeFS.realpathSync(NodeFS.mkdtempSync(NodePath.join(NodeOS.tmpdir(), prefix)));
  temps.push(folder);
  return folder;
};

const SKILL = "unit-converter";
const EXPECTED = "EXPECTED-SENTINEL-4471";
const WRONG = "ANSWER-SENTINEL-8812";
const modelSelection = createModelSelection(ProviderInstanceId.make("claude"), "claude-haiku-4-5");
const provider: SkillEvalProvider = {
  ok: true,
  instanceId: "claude",
  binaryPath: "claude",
  environment: {},
};

const evalCase = (id: string, overrides: Partial<SkillEvalCase> = {}): SkillEvalCase => ({
  id,
  prompt: `Question ${id} about the ${id.length > 3 ? id : `${id} ${id} ${id}`} topic ${id}.`,
  expected: EXPECTED,
  grader: "exact",
  checks: [],
  split: null,
  source: "hand-written",
  tags: [],
  verified: true,
  ...overrides,
});

/** Distinct prompts so no dev/holdout pair is a near duplicate. */
const WORDS =
  "alpha bravo charlie delta echo foxtrot golf hotel india juliet kilo lima mike november oscar papa quebec romeo sierra tango".split(
    " ",
  );
const distinctCases = (count: number) =>
  Array.from({ length: count }, (_, index) =>
    evalCase(`c${index}`, {
      prompt: `${WORDS[index]} ${WORDS[(index * 7 + 3) % WORDS.length]} question number ${index} ${WORDS[(index * 3 + 1) % WORDS.length]}`,
    }),
  );

const config = (overrides: Partial<SkillEvalRunConfig> = {}): SkillEvalRunConfig => ({
  repeats: 3,
  minGainPoints: 10,
  modelSelection,
  stage: "dev",
  acknowledgedCases: true,
  ...overrides,
});

const init = (arm: SkillEvalArmRequest["arm"]): SkillEvalArmInit => ({
  apiKeySource: "none",
  model: "claude-haiku-4-5",
  skills: arm === "with" ? [SKILL, "built-in-help"] : ["built-in-help"],
  tools: ["Skill", "Read"],
  mcpServers: [],
  externalPlugins: [],
});

/** The with arm answers right and loads the skill; the others answer wrong. */
const answer = (request: SkillEvalArmRequest): SkillEvalArmResult => ({
  _tag: "Completed",
  outcome: "answered",
  text: request.arm === "with" ? EXPECTED : WRONG,
  outputTokens: 40,
  durationMs: 1200,
  stopReason: "end_turn",
  skillInvoked: request.arm === "with",
  init: init(request.arm),
  outsideReadsDenied: 0,
});

interface Harness {
  readonly tracker: SkillEvalRunTrackerShape;
  readonly store: SkillEvalStoreShape;
  readonly calls: Array<SkillEvalArmRequest>;
  readonly location: SkillEvalLocation;
  readonly stateDir: string;
  readonly save: (cases: ReadonlyArray<SkillEvalCase>) => Effect.Effect<string, SkillEvalsError>;
  readonly digest: Effect.Effect<string, SkillEvalsError>;
}

const harness = (
  decide: (request: SkillEvalArmRequest, call: number) => Effect.Effect<SkillEvalArmResult> = (
    request,
  ) => Effect.succeed(answer(request)),
) =>
  Effect.gen(function* () {
    const stateDir = tempFolder("tracker-state-");
    const project = tempFolder("tracker-project-");
    const store = yield* makeSkillEvalStore(stateDir);
    const calls: Array<SkillEvalArmRequest> = [];
    let ids = 0;
    const tracker = yield* makeSkillEvalRunTracker({
      store,
      runArm: (request) =>
        Effect.suspend(() => {
          calls.push(request);
          return decide(request, calls.length);
        }),
      admit: () => Effect.succeed(null),
      makeRunId: Effect.sync(() => `run-${++ids}`),
    });
    const location: SkillEvalLocation = {
      ref: { projectId: ProjectId.make("project-1"), skill: SKILL },
      skillFolder: NodePath.join(project, ".claude", "skills", SKILL),
      skillName: SKILL,
      cwd: project,
      savable: false,
      targetPath: null,
      key: "unit-converter-test",
    };
    const digest = store.loadCases(location).pipe(Effect.map((loaded) => loaded.caseSet.digest));
    const save = (cases: ReadonlyArray<SkillEvalCase>) =>
      store.saveCases(location, cases, { confirm: true }).pipe(Effect.andThen(digest));
    return { tracker, store, calls, location, stateDir, save, digest } satisfies Harness;
  });

const finished = (tracker: SkillEvalRunTrackerShape, runId: string) =>
  tracker.stream.pipe(
    Stream.filter((event) => event.run.runId === runId && event.run.status !== "running"),
    Stream.runHead,
    Effect.map((head) => {
      if (head._tag === "None") throw new Error("The stream ended before the run finished.");
      return head.value.run;
    }),
  );

const startRun = (h: Harness, overrides: Partial<SkillEvalRunConfig> = {}, digest?: string) =>
  Effect.gen(function* () {
    const result = yield* h.tracker.start({
      location: h.location,
      config: config(overrides),
      caseSetDigest: digest ?? (yield* h.digest),
      provider,
    });
    if (result.status !== "started") throw new Error(`refused: ${result.refusal.reason}`);
    return yield* finished(h.tracker, result.runId);
  });

/** Cases whose prompts share no word, so no split can find near duplicates. */
const uniqueCases = (count: number) =>
  Array.from({ length: count }, (_, index) =>
    evalCase(`u${index}`, {
      prompt: `q${index}a q${index}b q${index}c q${index}d q${index}e`,
    }),
  );

const DEV_REASON = "Dev runs guide your edits. Run the holdout for the verdict.";

describe("completedDevFloor", () => {
  const base: SkillEvalRun = {
    runId: "dev-1",
    skill: { projectId: ProjectId.make("project-1"), skill: SKILL },
    config: config(),
    caseSetDigest: "v1-a",
    status: "completed",
    refusal: null,
    budget: { planned: 3, used: 3, cap: 3 },
    cells: (["with", "without", "control"] as const).map((arm) => ({
      caseId: "a",
      arm,
      repeat: 0,
      outcome: "pass" as const,
      outputTokens: 1,
      durationMs: 1,
      skillInvoked: arm === "with",
    })),
    summary: null,
    startedAt: "2026-12-18T00:00:00.000Z",
    finishedAt: "2026-12-18T00:01:00.000Z",
  };
  const withFloor = (run: SkillEvalRun, floor: number): SkillEvalRun => ({
    ...run,
    summary: { measuredFloor: floor } as SkillEvalRun["summary"],
  });

  it("accepts only a completed dev run on the digest that ran every cell", () => {
    const full = withFloor(base, 7);
    expect(completedDevFloor([full], "v1-a")).toBe(7);
    expect(completedDevFloor([full], "v1-b")).toBeNull();
    for (const status of ["cancelled", "stopped-usage-limit", "stopped-budget"] as const) {
      expect(completedDevFloor([{ ...full, status }], "v1-a")).toBeNull();
    }
    // A completed record with a cell that never ran (saved before the budget status) is not accepted.
    const partial = {
      ...full,
      cells: full.cells.map((c, i) => (i === 0 ? { ...c, outcome: "not-run" as const } : c)),
    };
    expect(completedDevFloor([partial, withFloor(base, 4)], "v1-a")).toBe(4);
    expect(
      completedDevFloor([{ ...full, config: config({ stage: "holdout" }) }], "v1-a"),
    ).toBeNull();
  });
});

describe("planSkillEvalCells", () => {
  it("runs every arm once per case and repeat, in a seeded random order", () => {
    const cases = [evalCase("a"), evalCase("b")];
    const plan = planSkillEvalCells(cases, 3, "dev", seededRandom(7));
    expect(plan).toHaveLength(18);
    for (let repeat = 0; repeat < 3; repeat += 1) {
      for (const id of ["a", "b"]) {
        const arms = plan
          .filter((c) => c.repeat === repeat && c.evalCase.id === id)
          .map((c) => c.arm);
        expect([...arms].sort()).toEqual(["control", "with", "without"]);
      }
    }
    const orders = new Set(
      plan
        .map((_, index) => index)
        .filter((i) => i % 3 === 0)
        .map((i) =>
          plan
            .slice(i, i + 3)
            .map((c) => c.arm)
            .join(","),
        ),
    );
    expect(orders.size).toBeGreaterThan(1);
    expect(planSkillEvalCells(cases, 3, "holdout", seededRandom(7))).toHaveLength(12);
  });
});

describe("SkillEvalRunTracker", () => {
  it.effect("refuses before any call", () =>
    Effect.gen(function* () {
      const h = yield* harness();
      const refusal = (
        overrides: Partial<SkillEvalRunConfig> = {},
        options: { digest?: string; provider?: SkillEvalProvider } = {},
      ) =>
        Effect.gen(function* () {
          const result = yield* h.tracker.start({
            location: h.location,
            config: config(overrides),
            caseSetDigest: options.digest ?? (yield* h.digest),
            provider: options.provider ?? provider,
          });
          return result.status === "refused" ? result.refusal.reason : "started";
        });

      expect(yield* refusal()).toBe("no_cases");
      yield* h.save([evalCase("a", { verified: false, source: "generated", draftedBy: "haiku" })]);
      expect(yield* refusal()).toBe("unverified_cases");
      yield* h.save([evalCase("a")]);
      expect(yield* refusal({}, { digest: "v1-stale" })).toBe("digest_mismatch");
      expect(yield* refusal({ acknowledgedCases: false })).toBe("not_acknowledged");
      expect(
        yield* refusal(
          {},
          { provider: { ok: false, refusal: { reason: "per_token_source", detail: "API key." } } },
        ),
      ).toBe("per_token_source");
      expect(yield* refusal({ stage: "holdout" })).toBe("split_not_frozen");
      yield* h.save([
        evalCase("a", { grader: "structured", checks: [{ path: "a..b", equals: 1 }] }),
      ]);
      expect(yield* refusal()).toBe("invalid_grader");

      // 15 cases with a hand-set split whose dev and holdout sides share a prompt.
      const leaky = distinctCases(15).map((c, index) => ({
        ...c,
        prompt: index === 0 || index === 14 ? "The very same prompt on both sides." : c.prompt,
        split: index < 9 ? ("dev" as const) : ("holdout" as const),
      }));
      yield* h.save(leaky);
      expect(yield* refusal()).toBe("near_duplicate_split");
      expect(h.calls).toHaveLength(0);
    }).pipe(Effect.scoped, Effect.provide(layer)),
  );

  it.effect("refuses a substring grader read from a skill folder file", () =>
    Effect.gen(function* () {
      const h = yield* harness();
      const target = NodePath.join(h.location.skillFolder, "evals", "evals.json");
      NodeFS.mkdirSync(NodePath.dirname(target), { recursive: true });
      NodeFS.writeFileSync(
        target,
        JSON.stringify({
          skill_name: SKILL,
          evals: [
            { id: 1, prompt: "One?", expected_output: "1", grader: "contains", verified: true },
          ],
        }),
      );
      const location = { ...h.location, savable: true, targetPath: target };
      const store = yield* makeSkillEvalStore(h.stateDir);
      const digest = (yield* store.loadCases(location)).caseSet.digest;
      const result = yield* h.tracker.start({
        location,
        config: config(),
        caseSetDigest: digest,
        provider,
      });
      expect(result).toMatchObject({ status: "refused", refusal: { reason: "substring_grader" } });
    }).pipe(Effect.scoped, Effect.provide(layer)),
  );

  it.effect("caps spawned calls at the budget, retries included, and ends as stopped-budget", () =>
    Effect.gen(function* () {
      // The with arm never connects, so its retries eat the budget.
      const h = yield* harness((request) =>
        Effect.succeed(
          request.arm === "with"
            ? { _tag: "TransportError", detail: "socket closed", durationMs: 5 }
            : answer(request),
        ),
      );
      yield* h.save([evalCase("a"), evalCase("b")]);
      const run = yield* startRun(h);
      expect(run.budget).toEqual({ planned: 18, used: 18, cap: 18 });
      expect(h.calls).toHaveLength(18);
      expect(run.status).toBe("stopped-budget");
      const notRun = run.cells.filter((c) => c.outcome === "not-run").length;
      expect(notRun).toBeGreaterThan(0);
      expect(run.summary?.notRunCells).toBe(notRun);
      expect(run.summary?.verdict).toBeNull();
      expect(run.summary?.reasons).toContain(`Run did not finish: ${notRun} of 18 calls not made.`);
    }).pipe(Effect.scoped, Effect.provide(layer)),
  );

  it.effect("takes the holdout floor only from a dev run that ran every cell", () =>
    Effect.gen(function* () {
      const h = yield* harness((request) =>
        Effect.succeed(
          request.arm === "with"
            ? { _tag: "TransportError", detail: "socket closed", durationMs: 5 }
            : answer(request),
        ),
      );
      yield* h.save(uniqueCases(15));
      const dev = yield* startRun(h);
      expect(dev.status).toBe("stopped-budget");
      expect(dev.summary?.measuredFloor).not.toBeNull();
      const holdout = yield* h.tracker.start({
        location: h.location,
        config: config({ stage: "holdout" }),
        caseSetDigest: yield* h.digest,
        provider,
      });
      expect(holdout).toMatchObject({ status: "refused", refusal: { reason: "no_dev_floor" } });
    }).pipe(Effect.scoped, Effect.provide(layer)),
  );

  it.effect("stops the whole run on the first usage limit", () =>
    Effect.gen(function* () {
      const h = yield* harness((request, call) =>
        Effect.succeed(
          call === 3 ? { _tag: "UsageLimit", detail: "You hit your limit." } : answer(request),
        ),
      );
      yield* h.save([evalCase("a"), evalCase("b")]);
      const run = yield* startRun(h);
      expect(run.status).toBe("stopped-usage-limit");
      expect(h.calls.length).toBeLessThanOrEqual(4);
      expect(run.cells.filter((c) => c.outcome === "not-run").length).toBeGreaterThanOrEqual(14);
    }).pipe(Effect.scoped, Effect.provide(layer)),
  );

  it.effect("judges the verdict gates on the whole suite, not the stage slice", () =>
    Effect.gen(function* () {
      const h = yield* harness();
      yield* h.save(uniqueCases(30));
      const dev = yield* startRun(h);
      expect(dev.status).toBe("completed");
      // A dev run of a split suite is directional and stores no verdict at all.
      expect(dev.summary?.directional).toBe(true);
      expect(dev.summary?.verdict).toBeNull();
      expect(dev.summary?.devOfSplit).toBe(true);
      expect(dev.summary?.reasons).toEqual([DEV_REASON]);
      const holdout = yield* startRun(h, { stage: "holdout" }, dev.caseSetDigest);
      expect(holdout.status).toBe("completed");
      // The 30-case suite has a split: its 12-case holdout is not "below 15 cases".
      expect(holdout.summary?.groups).toBeGreaterThanOrEqual(10);
      expect(holdout.summary?.verdict).toBe("helps");
      expect(holdout.summary?.directional).toBe(false);
      expect(holdout.summary?.reasons.join(" ")).not.toContain("Below 15");
    }).pipe(Effect.scoped, Effect.provide(layer)),
  );

  it.effect("keeps holdout looks on the earlier case set next to the new count", () =>
    Effect.gen(function* () {
      const h = yield* harness();
      yield* h.save(uniqueCases(30));
      const dev = yield* startRun(h);
      const first = yield* startRun(h, { stage: "holdout" }, dev.caseSetDigest);
      expect(first.summary?.holdoutLooks).toBe(1);
      expect(first.summary?.earlierHoldoutLooks).toBeUndefined();
      // One more case is a new case set: its own count starts again at zero.
      yield* h.save(uniqueCases(31));
      const devAgain = yield* startRun(h);
      expect(devAgain.caseSetDigest).not.toBe(dev.caseSetDigest);
      const second = yield* startRun(h, { stage: "holdout" }, devAgain.caseSetDigest);
      expect(second.summary?.holdoutLooks).toBe(1);
      expect(second.summary?.earlierHoldoutLooks).toBe(1);
    }).pipe(Effect.scoped, Effect.provide(layer)),
  );

  it.effect("voids the whole run when a Read outside the arm folder returned content", () =>
    Effect.gen(function* () {
      const h = yield* harness((request, call) =>
        Effect.succeed(
          call === 3
            ? {
                _tag: "CellVoided",
                detail: "A Read outside the arm folder returned content.",
                durationMs: 10,
              }
            : answer(request),
        ),
      );
      yield* h.save([evalCase("a"), evalCase("b")]);
      const run = yield* startRun(h);
      expect(run.status).toBe("refused");
      expect(run.refusal).toEqual({
        reason: "read_outside_arm",
        detail: "A Read outside the arm folder returned content.",
      });
      expect(run.summary).toBeNull();
      expect(run.cells.some((c) => c.outcome === "excluded")).toBe(false);
    }).pipe(Effect.scoped, Effect.provide(layer)),
  );

  it.effect("compares every cell's setup with the first, control and late cells included", () =>
    Effect.gen(function* () {
      const drift = [
        { arm: "control", init: { ...init("control"), model: "claude-other" } },
        {
          arm: "with",
          init: { ...init("with"), tools: ["Read", "Skill", "Skill"], model: "claude-other" },
        },
      ] as const;
      for (const change of drift) {
        let seen = 0;
        const h = yield* harness((request) => {
          if (request.arm !== change.arm) return Effect.succeed(answer(request));
          seen += 1;
          // The third cell of that arm drifts: not the first one compared.
          return Effect.succeed(
            seen === 3 ? { ...answer(request), init: change.init } : answer(request),
          );
        });
        yield* h.save([evalCase("a"), evalCase("b")]);
        const run = yield* startRun(h);
        expect(run.status).toBe("refused");
        expect(run.refusal?.reason).toBe("arm_mismatch");
        expect(run.summary).toBeNull();
      }
    }).pipe(Effect.scoped, Effect.provide(layer)),
  );

  it.effect(
    "checks every cell against built-in skills even when the first without cell fails",
    () =>
      Effect.gen(function* () {
        let withoutCalls = 0;
        const h = yield* harness((request) => {
          if (request.arm === "without") {
            withoutCalls += 1;
            // The first without cell times out before its setup; the next one works.
            if (withoutCalls === 1) {
              return Effect.succeed({ ...answer(request), outcome: "timeout", init: null });
            }
          }
          return Effect.succeed(answer(request));
        });
        yield* h.save([evalCase("a"), evalCase("b")]);
        const run = yield* startRun(h);
        expect(run.status).toBe("completed");
        const others = h.calls.filter((request) => request.arm !== "without");
        expect(others.length).toBeGreaterThan(0);
        expect(others.every((request) => request.builtInSkills !== undefined)).toBe(true);
      }).pipe(Effect.scoped, Effect.provide(layer)),
  );

  it.effect("voids the run when no without cell ever reports its setup", () =>
    Effect.gen(function* () {
      const h = yield* harness((request) =>
        Effect.succeed(
          request.arm === "without"
            ? { _tag: "TransportError", detail: "reset", durationMs: 1 }
            : answer(request),
        ),
      );
      yield* h.save([evalCase("a")]);
      const run = yield* startRun(h);
      expect(run.status).toBe("refused");
      expect(run.refusal?.reason).toBe("init_missing");
      expect(h.calls.every((request) => request.arm === "without")).toBe(true);
    }).pipe(Effect.scoped, Effect.provide(layer)),
  );

  it.effect("spawns nothing after a stop, even for a cell already waiting for a permit", () =>
    Effect.gen(function* () {
      const gate = yield* Deferred.make<void>();
      const OTHER = "other-skill";
      let ownCalls = 0;
      const h = yield* harness((request) => {
        if (request.skillName === OTHER)
          return Deferred.await(gate).pipe(Effect.as(answer(request)));
        ownCalls += 1;
        if (ownCalls === 2) {
          // Give the second worker time to queue for the permit this call holds.
          return Effect.gen(function* () {
            for (let i = 0; i < 20; i += 1) yield* Effect.yieldNow;
            return { _tag: "UsageLimit", detail: "You hit your limit." } as const;
          });
        }
        return Effect.succeed(answer(request));
      });
      // Another skill on the same Claude instance holds one of the 2 permits.
      const other: SkillEvalLocation = {
        ...h.location,
        ref: { ...h.location.ref, skill: OTHER },
        skillName: OTHER,
        skillFolder: `${h.location.skillFolder}-other`,
        key: "other-skill-test",
      };
      yield* h.store.saveCases(other, [evalCase("z")], { confirm: true });
      const otherDigest = (yield* h.store.loadCases(other)).caseSet.digest;
      const blocker = yield* h.tracker.start({
        location: other,
        config: config(),
        caseSetDigest: otherDigest,
        provider,
      });
      while (!h.calls.some((request) => request.skillName === OTHER)) yield* Effect.yieldNow;

      yield* h.save([evalCase("a"), evalCase("b"), evalCase("c")]);
      const run = yield* startRun(h);
      expect(run.status).toBe("stopped-usage-limit");
      expect(ownCalls).toBe(2);
      expect(run.budget.used).toBe(2);
      if (blocker.status === "started") yield* h.tracker.cancel(blocker.runId);
    }).pipe(Effect.scoped, Effect.provide(layer)),
  );

  it.effect("publishes no snapshot per skipped cell after a stop, and used never goes back", () =>
    Effect.gen(function* () {
      const h = yield* harness((request, call) =>
        Effect.succeed(
          call === 3 ? { _tag: "UsageLimit", detail: "You hit your limit." } : answer(request),
        ),
      );
      yield* h.save(uniqueCases(10));
      const events: Array<SkillEvalRunEvent> = [];
      const collector = yield* h.tracker.stream.pipe(
        Stream.runForEach((event) => Effect.sync(() => events.push(event))),
        Effect.forkChild,
      );
      yield* Effect.yieldNow;
      const run = yield* startRun(h);
      yield* Effect.yieldNow;
      yield* Fiber.interrupt(collector);
      expect(run.status).toBe("stopped-usage-limit");
      expect(run.cells.filter((c) => c.outcome === "not-run").length).toBeGreaterThan(80);
      const runEvents = events.filter((e) => e.run.runId === run.runId);
      // 90 cells, at most a handful of which ran: snapshots stay near the calls made.
      expect(runEvents.length).toBeLessThan(15);
      const used = runEvents.map((e) => e.run.budget.used);
      expect(used).toEqual([...used].sort((a, b) => a - b));
    }).pipe(Effect.scoped, Effect.provide(layer)),
  );

  it.effect("voids the run when the arm runner reports an isolation failure", () =>
    Effect.gen(function* () {
      const h = yield* harness((request, call) =>
        Effect.succeed(
          call === 2
            ? { _tag: "RunVoided", refusal: { reason: "per_token_source", detail: "API key." } }
            : answer(request),
        ),
      );
      yield* h.save([evalCase("a")]);
      const run = yield* startRun(h);
      expect(run.status).toBe("refused");
      expect(run.refusal?.reason).toBe("per_token_source");
      expect(run.summary).toBeNull();
    }).pipe(Effect.scoped, Effect.provide(layer)),
  );

  it.effect("cancels a running run", () =>
    Effect.gen(function* () {
      const gate = yield* Deferred.make<void>();
      const h = yield* harness((request, call) =>
        call === 1
          ? Effect.succeed(answer(request))
          : Deferred.await(gate).pipe(Effect.as(answer(request))),
      );
      yield* h.save([evalCase("a"), evalCase("b")]);
      const result = yield* h.tracker.start({
        location: h.location,
        config: config(),
        caseSetDigest: yield* h.digest,
        provider,
      });
      if (result.status !== "started") throw new Error("refused");
      const done = yield* finished(h.tracker, result.runId).pipe(Effect.forkChild);
      // Let the first cell finish and the next two block.
      while (h.calls.length < 3) yield* Effect.yieldNow;
      expect(yield* h.tracker.cancel(result.runId)).toBe(true);
      const run = yield* Fiber.join(done);
      expect(run.status).toBe("cancelled");
      expect(run.cells.filter((c) => c.outcome === "pass" || c.outcome === "fail")).toHaveLength(1);
      expect(run.cells.every((c) => c.outcome !== "running" && c.outcome !== "pending")).toBe(true);
      expect(yield* h.tracker.cancel(result.runId)).toBe(false);
    }).pipe(Effect.scoped, Effect.provide(layer)),
  );

  it.effect("counts holdout looks per digest and shows aggregates only on holdout", () =>
    Effect.gen(function* () {
      const h = yield* harness();
      yield* h.save(distinctCases(15));
      const dev = yield* startRun(h);
      expect(dev.status).toBe("completed");
      expect(dev.cells.every((c) => c.arm !== "control" || c.outcome === "fail")).toBe(true);
      expect(dev.summary?.measuredFloor).toBe(0);
      expect(dev.summary?.cases.length).toBeGreaterThan(0);
      // The dev run drew and froze the split; the holdout runs use the frozen digest.
      const frozen = yield* h.digest;
      expect(frozen).toBe(dev.caseSetDigest);
      const holdoutCases =
        dev.config.stage === "dev" ? 15 - new Set(dev.cells.map((c) => c.caseId)).size : 0;

      const first = yield* startRun(h, { stage: "holdout" }, frozen);
      expect(first.status).toBe("completed");
      expect(first.budget.planned).toBe(holdoutCases * 3 * 2);
      expect(first.cells.some((c) => c.arm === "control")).toBe(false);
      expect(first.summary?.holdoutLooks).toBe(1);
      expect(first.summary?.cases).toEqual([]);
      expect(first.cells.every((c) => c.detail === undefined)).toBe(true);
      const second = yield* startRun(h, { stage: "holdout" }, frozen);
      expect(second.summary?.holdoutLooks).toBe(2);
      // Holdout answers never reach the disk.
      const outputs = NodePath.join(
        h.stateDir,
        "skill-evals",
        "runs",
        first.runId,
        "outputs.jsonl",
      );
      expect(NodeFS.existsSync(outputs)).toBe(false);
      expect(
        NodeFS.existsSync(
          NodePath.join(h.stateDir, "skill-evals", "runs", dev.runId, "outputs.jsonl"),
        ),
      ).toBe(true);
    }).pipe(Effect.scoped, Effect.provide(layer)),
  );

  it.effect("counts a holdout look only when the holdout run completes", () =>
    Effect.gen(function* () {
      let limitAt: number | null = null;
      const h = yield* harness((request, call) =>
        Effect.succeed(
          limitAt !== null && call >= limitAt
            ? { _tag: "UsageLimit", detail: "You hit your limit." }
            : answer(request),
        ),
      );
      yield* h.save(distinctCases(15));
      const dev = yield* startRun(h);
      expect(dev.status).toBe("completed");
      // The holdout stops on a usage limit after a few graded cells.
      limitAt = h.calls.length + 4;
      const stopped = yield* startRun(h, { stage: "holdout" }, dev.caseSetDigest);
      expect(stopped.status).toBe("stopped-usage-limit");
      expect(stopped.cells.some((c) => c.outcome === "pass" || c.outcome === "fail")).toBe(true);
      expect(yield* h.store.holdoutLooks(dev.caseSetDigest)).toBe(0);
      limitAt = null;
      const completed = yield* startRun(h, { stage: "holdout" }, dev.caseSetDigest);
      expect(completed.status).toBe("completed");
      expect(completed.summary?.holdoutLooks).toBe(1);
    }).pipe(Effect.scoped, Effect.provide(layer)),
  );

  it.effect("refuses a holdout run with no dev floor on the frozen digest", () =>
    Effect.gen(function* () {
      const h = yield* harness();
      const cases = distinctCases(15).map((c, index) => ({
        ...c,
        split: index < 9 ? ("dev" as const) : ("holdout" as const),
      }));
      yield* h.save(cases);
      const store = yield* makeSkillEvalStore(h.stateDir);
      yield* store.freezeSplit(h.location, cases);
      const result = yield* h.tracker.start({
        location: h.location,
        config: config({ stage: "holdout" }),
        caseSetDigest: yield* h.digest,
        provider,
      });
      expect(result).toMatchObject({ status: "refused", refusal: { reason: "no_dev_floor" } });
    }).pipe(Effect.scoped, Effect.provide(layer)),
  );

  it.effect("publishes a snapshot after every cell, with no answer or expected text", () =>
    Effect.gen(function* () {
      const h = yield* harness();
      yield* h.save([evalCase("a")]);
      const events: Array<SkillEvalRunEvent> = [];
      const collector = yield* h.tracker.stream.pipe(
        Stream.runForEach((event) => Effect.sync(() => events.push(event))),
        Effect.forkChild,
      );
      yield* Effect.yieldNow;
      const run = yield* startRun(h);
      yield* Effect.yieldNow;
      yield* Fiber.interrupt(collector);
      expect(run.status).toBe("completed");
      const runEvents = events.filter((e) => e.run.runId === run.runId);
      // Each of the 9 cells goes running and then done, plus budget, start and finish snapshots.
      expect(runEvents.length).toBeGreaterThanOrEqual(9 * 2 + 2);
      const text = JSON.stringify(runEvents);
      expect(text).not.toContain(EXPECTED);
      expect(text).not.toContain(WRONG);
      const last = runEvents.at(-1)?.run as SkillEvalRun;
      expect(last.summary?.cases[0]).toMatchObject({ with: { passes: 3, counted: 3 } });
      expect(last.summary?.engagedRate).toBe(1);
      // The run record fixed repeats and the smallest gain before any call.
      const record = JSON.parse(
        NodeFS.readFileSync(
          NodePath.join(h.stateDir, "skill-evals", "runs", run.runId, "run.json"),
          "utf8",
        ),
      );
      expect(record.config).toMatchObject({ repeats: 3, minGainPoints: 10 });
    }).pipe(Effect.scoped, Effect.provide(layer)),
  );

  it.effect("refuses a second run of the same skill while one is going", () =>
    Effect.gen(function* () {
      const gate = yield* Deferred.make<void>();
      const h = yield* harness((request) => Deferred.await(gate).pipe(Effect.as(answer(request))));
      yield* h.save([evalCase("a")]);
      const digest = yield* h.digest;
      const first = yield* h.tracker.start({
        location: h.location,
        config: config(),
        caseSetDigest: digest,
        provider,
      });
      expect(first.status).toBe("started");
      const second = yield* h.tracker.start({
        location: h.location,
        config: config(),
        caseSetDigest: digest,
        provider,
      });
      expect(second).toMatchObject({ status: "refused", refusal: { reason: "run_in_progress" } });
      if (first.status === "started") yield* h.tracker.cancel(first.runId);
    }).pipe(Effect.scoped, Effect.provide(layer)),
  );
});
