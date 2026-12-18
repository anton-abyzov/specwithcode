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
import { makeSkillEvalStore, type SkillEvalLocation } from "./SkillEvalStore.ts";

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
    return { tracker, calls, location, stateDir, save, digest } satisfies Harness;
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

  it.effect("caps spawned calls at the budget, retries included", () =>
    Effect.gen(function* () {
      const h = yield* harness(() =>
        Effect.succeed({ _tag: "TransportError", detail: "socket closed", durationMs: 5 }),
      );
      yield* h.save([evalCase("a"), evalCase("b")]);
      const run = yield* startRun(h);
      expect(run.budget).toEqual({ planned: 18, used: 18, cap: 18 });
      expect(h.calls).toHaveLength(18);
      // Each cell took 3 tries, so 6 cells ran and were excluded; the rest were not run.
      expect(run.cells.filter((c) => c.outcome === "excluded")).toHaveLength(6);
      expect(run.cells.filter((c) => c.outcome === "not-run")).toHaveLength(12);
      expect(run.status).toBe("completed");
      expect(run.summary?.verdict).toBeNull();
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
