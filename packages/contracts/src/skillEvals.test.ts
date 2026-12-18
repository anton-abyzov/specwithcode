import * as Schema from "effect/Schema";
import { describe, expect, it } from "vite-plus/test";

import {
  AuthFilesystemReadScope,
  AuthFilesystemWriteScope,
  AuthOrchestrationOperateScope,
} from "./auth.ts";
import { clientRpcRequiredScopes } from "./clientRpcPermissions.ts";
import { WS_METHODS, WsRpcGroup } from "./rpc.ts";

import {
  fromVskillEvals,
  SkillEvalCase,
  SkillEvalCaseSet,
  SkillEvalCell,
  SkillEvalRun,
  SkillEvalRunConfig,
  SkillEvalRunEvent,
  SkillEvalRunSummary,
  SkillEvalsCancelInput,
  SkillEvalsDraftCasesInput,
  SkillEvalsDraftCasesResult,
  SkillEvalsReadInput,
  SkillEvalsReadResult,
  SkillEvalsSaveCasesInput,
  SkillEvalsSaveCasesResult,
  SkillEvalsStartInput,
  SkillEvalsStartResult,
  skillEvalCallBudget,
  VskillEvalsFile,
} from "./skillEvals.ts";

const ok = <S extends Schema.Top>(schema: S, value: unknown) =>
  expect(() => Schema.decodeUnknownSync(schema as never)(value)).not.toThrow();
const bad = <S extends Schema.Top>(schema: S, value: unknown) =>
  expect(() => Schema.decodeUnknownSync(schema as never)(value)).toThrow();

const decodeCell = Schema.decodeUnknownSync(SkillEvalCell);
const decodeVskillFile = Schema.decodeSync(VskillEvalsFile);

const ref = { projectId: "project-1", skill: "sample-skill" };
const modelSelection = { instanceId: "claude", model: "claude-sonnet" };
const exactCase = {
  id: "case-1",
  prompt: "Reply with the word OK.",
  expected: "OK",
  grader: "exact",
  checks: [],
  split: "dev",
  source: "hand-written",
  group: "seed-1",
  tags: ["short"],
  verified: true,
};
const structuredCase = {
  ...exactCase,
  id: "case-2",
  expected: '{"status":"ok"}',
  grader: "structured",
  checks: [{ path: "status", equals: "ok" }],
  split: "holdout",
  source: "generated",
  draftedBy: "claude-sonnet",
  verified: false,
  veto: true,
};
const caseSet = {
  skill: ref,
  cases: [exactCase, structuredCase],
  digest: "sha256-abc",
  frozenSplit: true,
  storage: "skill-folder",
  savable: true,
  targetPath: "/tmp/project/.claude/skills/sample-skill/evals/evals.json",
};
const config = {
  repeats: 3,
  minGainPoints: 10,
  modelSelection,
  stage: "dev",
  acknowledgedCases: true,
};
const cell = {
  caseId: "case-1",
  arm: "with",
  repeat: 0,
  outcome: "pass",
  outputTokens: 12,
  durationMs: 900,
  skillInvoked: true,
};
const summary = {
  passRate: { with: 0.9, without: 0.5, control: 0.55 },
  delta: 40,
  intervalLow: 20,
  intervalHigh: 60,
  groups: 12,
  measuredFloor: 8,
  controlDelta: -5,
  verdict: "helps",
  directional: false,
  syntheticOnly: false,
  reasons: ["The interval is above zero."],
  engagedRate: 0.95,
  excludedRate: 0,
  holdoutLooks: 1,
  tradeOffs: {
    with: { outputTokensPerCase: 200, secondsPerCase: 6 },
    without: { outputTokensPerCase: 100, secondsPerCase: 4 },
    outputTokensRatio: 2,
    secondsRatio: 1.5,
  },
  cases: [
    {
      caseId: "case-1",
      group: "seed-1",
      with: { passes: 3, counted: 3 },
      without: { passes: 1, counted: 3 },
      control: { passes: 2, counted: 3 },
      difference: 66.7,
    },
  ],
};
const run = {
  runId: "run_1",
  skill: ref,
  config,
  caseSetDigest: "sha256-abc",
  status: "running",
  refusal: null,
  budget: { planned: 18, used: 1, cap: 18 },
  cells: [cell],
  summary,
  startedAt: "2026-12-17T10:00:00.000Z",
  finishedAt: null,
};

describe("skill eval schemas", () => {
  it("decodes cases and refuses malformed ones", () => {
    ok(SkillEvalCase, exactCase);
    ok(SkillEvalCase, structuredCase);
    bad(SkillEvalCase, { ...exactCase, grader: "substring" });
    bad(SkillEvalCase, { ...structuredCase, checks: [] });
    bad(SkillEvalCase, { ...exactCase, id: "../escape" });
    bad(SkillEvalCase, { ...exactCase, source: "imported" });
  });

  it("decodes a case set and ties the target path to savable", () => {
    ok(SkillEvalCaseSet, caseSet);
    ok(SkillEvalCaseSet, { ...caseSet, storage: "app-data", savable: false, targetPath: null });
    bad(SkillEvalCaseSet, { ...caseSet, targetPath: null });
    bad(SkillEvalCaseSet, { ...caseSet, savable: false });
    ok(SkillEvalCaseSet, { ...caseSet, earlierHoldoutLooks: 2 });
    bad(SkillEvalCaseSet, { ...caseSet, earlierHoldoutLooks: -1 });
  });

  it("decodes the run config and allows only 3 or 5 repeats", () => {
    ok(SkillEvalRunConfig, config);
    ok(SkillEvalRunConfig, { ...config, repeats: 5, stage: "holdout" });
    bad(SkillEvalRunConfig, { ...config, repeats: 4 });
    bad(SkillEvalRunConfig, { ...config, minGainPoints: 0 });
  });

  it("decodes cells without any output text", () => {
    ok(SkillEvalCell, cell);
    ok(SkillEvalCell, { ...cell, arm: "control", outcome: "not-run", detail: "Usage limit." });
    bad(SkillEvalCell, { ...cell, outcome: "error" });
    bad(SkillEvalCell, { ...cell, repeat: -1 });
    const decoded = decodeCell({ ...cell, output: "secret answer" });
    expect("output" in decoded).toBe(false);
  });

  it("decodes summaries, including a withheld verdict", () => {
    ok(SkillEvalRunSummary, summary);
    ok(SkillEvalRunSummary, {
      ...summary,
      verdict: null,
      delta: null,
      intervalLow: null,
      intervalHigh: null,
      tradeOffs: null,
      cases: [],
    });
    bad(SkillEvalRunSummary, { ...summary, verdict: "maybe" });
    bad(SkillEvalRunSummary, { ...summary, engagedRate: 1.2 });
  });

  it("decodes an unfinished run: not-run count, budget stop and an outside read", () => {
    ok(SkillEvalRunSummary, { ...summary, verdict: null, notRunCells: 41 });
    ok(SkillEvalRunSummary, { ...summary, earlierHoldoutLooks: 3 });
    ok(SkillEvalRunSummary, { ...summary, devOfSplit: true });
    bad(SkillEvalRunSummary, { ...summary, devOfSplit: "yes" });
    // A dev run of a split has no verdict and keeps the saturation fact; old runs lack it.
    ok(SkillEvalRunSummary, { ...summary, verdict: null, devOfSplit: true, bareSaturated: true });
    bad(SkillEvalRunSummary, { ...summary, bareSaturated: "yes" });
    bad(SkillEvalRunSummary, { ...summary, earlierHoldoutLooks: 1.5 });
    bad(SkillEvalRunSummary, { ...summary, notRunCells: -1 });
    ok(SkillEvalRun, { ...run, status: "stopped-budget" });
    ok(SkillEvalRun, {
      ...run,
      status: "refused",
      refusal: { reason: "read_outside_arm" },
      summary: null,
    });
  });

  it("decodes runs and stream events", () => {
    ok(SkillEvalRun, run);
    ok(SkillEvalRun, {
      ...run,
      status: "refused",
      refusal: { reason: "unverified_cases" },
      summary: null,
      cells: [],
    });
    bad(SkillEvalRun, { ...run, status: "paused" });
    bad(SkillEvalRun, { ...run, budget: { planned: 1, used: 0 } });
    ok(SkillEvalRunEvent, { type: "snapshot", run });
    bad(SkillEvalRunEvent, { type: "delta", run });
  });

  it("decodes the RPC payloads", () => {
    ok(SkillEvalsReadInput, ref);
    bad(SkillEvalsReadInput, { ...ref, skill: "--flag" });
    ok(SkillEvalsReadResult, { caseSet, runs: [run] });
    bad(SkillEvalsReadResult, { runs: [] });
    ok(SkillEvalsSaveCasesInput, { ...ref, cases: [exactCase], confirm: false });
    bad(SkillEvalsSaveCasesInput, { ...ref, cases: [exactCase] });
    ok(SkillEvalsSaveCasesResult, {
      saved: false,
      diff: "+ case-1",
      targetPath: caseSet.targetPath,
      caseSet,
    });
    bad(SkillEvalsSaveCasesResult, { saved: false, diff: null, caseSet });
    ok(SkillEvalsDraftCasesInput, { ...ref, count: 5, modelSelection });
    bad(SkillEvalsDraftCasesInput, { ...ref, count: 0, modelSelection });
    ok(SkillEvalsDraftCasesResult, { cases: [structuredCase] });
    ok(SkillEvalsDraftCasesResult, { cases: [structuredCase], modelCalls: 2 });
    bad(SkillEvalsDraftCasesResult, { cases: [structuredCase], modelCalls: -1 });
    bad(SkillEvalsDraftCasesResult, { cases: [{ id: "x" }] });
    ok(SkillEvalsStartInput, { ...ref, config, caseSetDigest: "sha256-abc" });
    bad(SkillEvalsStartInput, { ...ref, caseSetDigest: "sha256-abc" });
    ok(SkillEvalsStartResult, { status: "started", runId: "run_1" });
    ok(SkillEvalsStartResult, {
      status: "refused",
      refusal: { reason: "per_token_source", detail: "An API key was found." },
    });
    bad(SkillEvalsStartResult, { status: "refused" });
    ok(SkillEvalsCancelInput, { runId: "run_1" });
    bad(SkillEvalsCancelInput, { runId: "../run" });
  });

  it("computes the call budget for dev and holdout", () => {
    expect(skillEvalCallBudget(20, 5, "dev")).toBe(300);
    expect(skillEvalCallBudget(20, 3, "holdout")).toBe(120);
  });
});

describe("vskill evals.json compatibility", () => {
  const vskillFile = {
    skill_name: "sample-skill",
    evals: [
      {
        id: 1,
        name: "Greets in French",
        prompt: "Say hello in French.",
        expected_output: "Bonjour",
        files: [],
        assertions: [{ id: "a1", text: "The answer is in French", type: "boolean" }],
      },
      {
        id: 2,
        name: "Counts words",
        prompt: "How many words are in 'one two three'?",
        expected_output: "3",
        files: ["input.txt"],
        assertions: [],
      },
    ],
  };

  it("maps vskill evals to unverified hand-written exact cases", () => {
    const file = decodeVskillFile(vskillFile);
    const cases = fromVskillEvals(file);
    expect(cases).toHaveLength(2);
    for (const value of cases) ok(SkillEvalCase, value);
    expect(cases[0]).toEqual({
      id: "1",
      name: "Greets in French",
      prompt: "Say hello in French.",
      expected: "Bonjour",
      grader: "exact",
      checks: [],
      split: null,
      source: "hand-written",
      tags: [],
      verified: false,
    });
  });

  it("refuses a file that is not in the vskill shape", () => {
    bad(VskillEvalsFile, { skill_name: "x", evals: [{ id: 1, prompt: "p" }] });
  });
});

describe("skill eval RPCs", () => {
  it("are served by the WebSocket group", () => {
    const tags = new Set(WsRpcGroup.requests.keys());
    for (const tag of [
      "projects.skillEvalsRead",
      "projects.skillEvalsSaveCases",
      "projects.skillEvalsDraftCases",
      "projects.skillEvalsStart",
      "projects.skillEvalsCancel",
      "subscribeSkillEvalRuns",
    ]) {
      expect(tags.has(tag as never), tag).toBe(true);
    }
  });

  it("asks for write access only when a save is confirmed", () => {
    expect(
      clientRpcRequiredScopes(WS_METHODS.projectsSkillEvalsSaveCases, { confirm: false }),
    ).toEqual([AuthFilesystemReadScope]);
    expect(
      clientRpcRequiredScopes(WS_METHODS.projectsSkillEvalsSaveCases, { confirm: true }),
    ).toEqual([AuthFilesystemReadScope, AuthFilesystemWriteScope]);
  });

  it("treats drafting and running as operating the model", () => {
    for (const method of [
      WS_METHODS.projectsSkillEvalsDraftCases,
      WS_METHODS.projectsSkillEvalsStart,
    ]) {
      expect(clientRpcRequiredScopes(method, {})).toEqual([
        AuthFilesystemReadScope,
        AuthOrchestrationOperateScope,
      ]);
    }
    expect(clientRpcRequiredScopes(WS_METHODS.projectsSkillEvalsCancel, {})).toEqual([
      AuthOrchestrationOperateScope,
    ]);
  });
});
