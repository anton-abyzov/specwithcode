// @vitest-environment jsdom
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it } from "vite-plus/test";
import type {
  SkillEvalCell,
  SkillEvalRun,
  SkillEvalRunSummary,
  SkillEvalVerdict,
} from "@specweave-studio/contracts";
import { SkillEvalResults } from "./SkillEvalResults";

let host: HTMLDivElement;
let root: Root;
beforeEach(() => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  host = document.createElement("div");
  document.body.append(host);
  root = createRoot(host);
});
afterEach(async () => {
  await act(async () => root.unmount());
  host.remove();
});

const summary = (patch: Partial<SkillEvalRunSummary> = {}): SkillEvalRunSummary => ({
  passRate: { with: 0.8, without: 0.6, control: 0.6 },
  delta: 20,
  intervalLow: 5,
  intervalHigh: 35,
  groups: 12,
  measuredFloor: 6,
  controlDelta: 2,
  verdict: "helps",
  directional: false,
  syntheticOnly: false,
  reasons: ["The lower bound is above 0."],
  engagedRate: 0.9,
  excludedRate: 0,
  holdoutLooks: 1,
  tradeOffs: {
    with: { outputTokensPerCase: 300, secondsPerCase: 12 },
    without: { outputTokensPerCase: 200, secondsPerCase: 8 },
    outputTokensRatio: 1.5,
    secondsRatio: 1.5,
  },
  cases: [
    {
      caseId: "case-a",
      group: "g1",
      with: { passes: 3, counted: 3 },
      without: { passes: 1, counted: 3 },
      control: { passes: 1, counted: 3 },
      difference: 66.7,
    },
  ],
  ...patch,
});

const cell = (caseId: string, outcome: SkillEvalCell["outcome"]): SkillEvalCell => ({
  caseId,
  arm: "with",
  repeat: 0,
  outcome,
  outputTokens: 10,
  durationMs: 1000,
  skillInvoked: true,
});

const run = (
  stage: "dev" | "holdout",
  summaryPatch: Partial<SkillEvalRunSummary> = {},
): SkillEvalRun =>
  ({
    runId: `run-${stage}`,
    skill: { projectId: "project-a", skill: "fixture-skill" },
    config: {
      repeats: 3,
      minGainPoints: 10,
      modelSelection: { instanceId: "claudeAgent", model: "fixture-model" },
      stage,
      acknowledgedCases: true,
    },
    caseSetDigest: "digest-a",
    status: "completed",
    refusal: null,
    budget: { planned: 9, used: 9, cap: 9 },
    cells: [cell("case-a", "pass"), cell("case-a", "timeout"), cell("case-hidden", "refusal")],
    summary: summary(summaryPatch),
    startedAt: "2026-12-18T10:00:00.000Z",
    finishedAt: "2026-12-18T10:10:00.000Z",
  }) as unknown as SkillEvalRun;

const render = (runs: ReadonlyArray<SkillEvalRun>) =>
  act(async () =>
    root.render(<SkillEvalResults runs={runs} selectedRunId={null} onSelectRun={() => {}} />),
  );

describe("skill eval results", () => {
  it("shows an empty state before any run", async () => {
    await render([]);
    expect(host.textContent).toContain("No runs yet.");
  });

  it.each<[SkillEvalVerdict | null, string]>([
    ["helps", "Helps"],
    ["hurts", "Hurts"],
    ["saturated", "Saturated"],
    ["cannot-tell", "Cannot tell"],
    [null, "Verdict withheld"],
  ])("labels the %s verdict", async (verdict, label) => {
    await render([run("dev", { verdict })]);
    const banner = host.querySelector('[data-testid="eval-verdict"]');
    expect(banner?.querySelector("p")?.textContent).toBe(label);
  });

  it("tags a directional verdict and lists its reasons", async () => {
    await render([run("dev", { directional: true, reasons: ["Below 15 cases."] })]);
    const banner = host.querySelector('[data-testid="eval-verdict"]')!;
    expect(banner.textContent).toContain("Directional");
    expect(banner.textContent).toContain("Below 15 cases.");
  });

  it("shows the numbers line with the interval, groups and floor", async () => {
    await render([run("dev")]);
    const numbers = host.querySelector('[data-testid="eval-numbers"]')!.textContent;
    expect(numbers).toContain("With 80%");
    expect(numbers).toContain("Without 60%");
    expect(numbers).toContain("Difference +20 points");
    expect(numbers).toContain("95% interval +5 to +35");
    expect(numbers).toContain("12 groups");
    expect(numbers).toContain("Measured noise floor 6 points");
    expect(host.querySelector('[data-testid="eval-zero-line"]')).not.toBeNull();
    expect(host.querySelector('[data-testid="eval-floor-band"]')).not.toBeNull();
  });

  it("shows k of R per case and arm with separate fail columns on dev", async () => {
    await render([run("dev")]);
    const table = host.querySelector('table[aria-label="Per-case results"]')!;
    expect(table.textContent).toContain("case-a");
    expect(table.textContent).toContain("3 of 3");
    expect(table.textContent).toContain("1 of 3");
    expect(table.textContent).toContain("Timeout");
    expect(table.textContent).toContain("Excluded");
  });

  it("shows aggregates only on holdout", async () => {
    await render([run("holdout", { cases: [] })]);
    expect(host.querySelector('table[aria-label="Per-case results"]')).toBeNull();
    expect(host.querySelector('[data-testid="eval-holdout-aggregate"]')).not.toBeNull();
    expect(host.textContent).not.toContain("case-a");
    expect(host.textContent).not.toContain("case-hidden");
  });

  it("greys a pass-rate difference inside the noise floor", async () => {
    await render([
      run("dev", { delta: 4, intervalLow: -2, intervalHigh: 10, verdict: "cannot-tell" }),
    ]);
    const row = host.querySelector('[data-testid="eval-tradeoff-pass"]')!;
    expect(row.getAttribute("data-inside-noise")).toBe("true");
    expect(row.textContent).toContain("inside noise");
    expect(
      host.querySelector('[data-testid="eval-tradeoff-tokens"]')!.getAttribute("data-inside-noise"),
    ).toBeNull();
  });

  it("does not grey a difference outside the floor", async () => {
    await render([run("dev")]);
    const row = host.querySelector('[data-testid="eval-tradeoff-pass"]')!;
    expect(row.getAttribute("data-inside-noise")).toBeNull();
    expect(host.querySelector('[data-testid="eval-tradeoff-tokens"]')!.textContent).toContain(
      "1.50x",
    );
  });
});
