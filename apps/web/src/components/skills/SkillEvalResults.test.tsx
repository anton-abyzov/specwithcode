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

  it("shows a dev run of a split suite as a dev result with no verdict word", async () => {
    const devReason = "Dev runs guide your edits. Run the holdout for the verdict.";
    const patch: Partial<SkillEvalRunSummary> = {
      verdict: "cannot-tell",
      directional: true,
      devOfSplit: true,
      delta: 98,
      intervalLow: 94,
      intervalHigh: 100,
      reasons: [devReason],
    };
    await render([run("dev", patch)]);
    const banner = host.querySelector('[data-testid="eval-verdict"]')!;
    expect(banner.querySelector("p")?.textContent).toBe("Dev result");
    expect(banner.textContent).toContain(
      "With the skill: +98 points on dev (95% interval +94 to +100). This is a directional result. Run the holdout for the verdict.",
    );
    expect(banner.textContent).not.toContain("Cannot tell");
    expect(banner.textContent).not.toContain("Directional");
    expect(banner.querySelector('[aria-label="Verdict reasons"]')).toBeNull();
    // A run saved before the field existed is told apart by the dev reason.
    await render([run("dev", { ...patch, devOfSplit: undefined })]);
    expect(host.querySelector('[data-testid="eval-verdict"] p')?.textContent).toBe("Dev result");
  });

  it("keeps verdict words and holdout requests out of the dev reasons, with or without a verdict", async () => {
    const reasons = [
      "Dev runs guide your edits. Run the holdout for the verdict.",
      "The difference is 98.1 points (95% interval 94.2 to 100, 18 groups), but Helps needs a holdout run with at least 10 groups.",
    ];
    for (const verdict of ["cannot-tell", null] as const) {
      await render([
        run("dev", {
          verdict,
          directional: true,
          devOfSplit: true,
          delta: 98.148148,
          intervalLow: 94.240741,
          intervalHigh: 100,
          reasons,
        }),
      ]);
      const banner = host.querySelector('[data-testid="eval-verdict"]')!;
      expect(banner.querySelector("p")?.textContent).toBe("Dev result");
      expect(banner.textContent).not.toMatch(/Helps|Cannot tell|Verdict withheld|holdout run/);
      expect(banner.querySelector('[aria-label="Verdict reasons"]')).toBeNull();
      expect(banner.textContent).toContain("Run the holdout for the verdict.");
    }
  });

  it("keeps the verdict word on holdout and on a suite with no split", async () => {
    await render([run("holdout", { verdict: "cannot-tell", devOfSplit: false, cases: [] })]);
    expect(host.querySelector('[data-testid="eval-verdict"] p')?.textContent).toBe("Cannot tell");
    await render([run("dev", { verdict: "helps", directional: true, devOfSplit: false })]);
    const banner = host.querySelector('[data-testid="eval-verdict"]')!;
    expect(banner.querySelector("p")?.textContent).toBe("Helps");
    expect(banner.textContent).toContain("Directional");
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

  it("draws an interval at the axis edge with visible whiskers and prints its values", async () => {
    await render([
      run("holdout", {
        delta: 100,
        intervalLow: 100,
        intervalHigh: 100,
        measuredFloor: 0,
        cases: [],
      }),
    ]);
    expect(host.querySelector('[data-testid="eval-interval-values"]')?.textContent).toBe(
      "Difference +100 points, 95% interval +100 to +100",
    );
    const lines = [...host.querySelectorAll('[data-testid="eval-interval"] line')];
    expect(lines).toHaveLength(3);
    const [bar] = lines;
    const width = Number(bar!.getAttribute("x2")) - Number(bar!.getAttribute("x1"));
    expect(width).toBeGreaterThanOrEqual(8);
    // Each whisker stands taller than the dot.
    const whisker = lines[1]!;
    const tall = Number(whisker.getAttribute("y2")) - Number(whisker.getAttribute("y1"));
    expect(tall).toBeGreaterThan(2 * Number(host.querySelector("circle")!.getAttribute("r")));
  });

  it("shows k of R per case and arm with separate fail columns on dev", async () => {
    await render([run("dev")]);
    const table = host.querySelector('table[aria-label="Per-case results"]')!;
    expect(table.textContent).toContain("case-a");
    expect(table.textContent).toContain("3 of 3");
    expect(table.textContent).toContain("1 of 3");
    expect(table.textContent).toContain("Timeout");
    expect(table.textContent).toContain("Excluded");
    // Case ids and differences never wrap; a narrow sheet scrolls the table instead.
    const caseCell = [...table.querySelectorAll("td")].find((td) => td.textContent === "case-a")!;
    expect(caseCell.className).toContain("whitespace-nowrap");
    const diffCell = [...table.querySelectorAll("td")].find(
      (td) => td.textContent === "+66.7 points",
    )!;
    expect(diffCell.className).toContain("whitespace-nowrap");
    expect(table.parentElement?.className).toContain("overflow-x-auto");
  });

  it("labels trade-offs per call and signs their differences", async () => {
    await render([run("dev")]);
    const tokens = host.querySelector('[data-testid="eval-tradeoff-tokens"]')!.textContent;
    expect(tokens).toContain("Output tokens per call");
    expect(tokens).toContain("+100");
    expect(host.querySelector('[data-testid="eval-tradeoff-seconds"]')!.textContent).toContain(
      "Seconds per call",
    );
    expect(host.querySelector('table[aria-label="Trade-offs"]')!.textContent).not.toContain(
      "per case",
    );
  });

  it("shows holdout looks on earlier versions of the cases next to the verdict", async () => {
    await render([run("holdout", { cases: [], holdoutLooks: 1, earlierHoldoutLooks: 4 })]);
    const banner = host.querySelector('[data-testid="eval-verdict"]')!;
    expect(banner.textContent).toContain("Holdout looked at 1 time");
    expect(banner.textContent).toContain("Earlier versions of these cases: 4 times");
    await render([run("holdout", { cases: [] })]);
    expect(host.textContent).not.toContain("Earlier versions");
  });

  it("shows aggregates only on holdout", async () => {
    await render([run("holdout", { cases: [] })]);
    expect(host.querySelector('table[aria-label="Per-case results"]')).toBeNull();
    expect(host.querySelector('[data-testid="eval-holdout-aggregate"]')).not.toBeNull();
    expect(host.textContent).not.toContain("case-a");
    expect(host.textContent).not.toContain("case-hidden");
  });

  it.each<[SkillEvalRun["status"], SkillEvalCell["outcome"][], string]>([
    ["cancelled", ["pass", "not-run", "not-run"], "Cancelled"],
    ["stopped-usage-limit", ["pass", "fail", "not-run"], "Stopped: usage limit reached"],
    ["completed", ["pass", "fail", "not-run"], "Stopped: call budget used up"],
    ["stopped-budget", ["pass", "fail", "not-run"], "Stopped: call budget used up"],
  ])("shows a %s run that did not finish with no verdict", async (status, outcomes, label) => {
    const stopped = {
      ...run("dev", { verdict: "helps" }),
      status,
      budget: { planned: 3, used: 3, cap: 3 },
      cells: outcomes.map((outcome) => cell("case-a", outcome)),
    } as SkillEvalRun;
    await render([stopped]);
    expect(host.querySelector('[data-testid="eval-verdict"]')).toBeNull();
    expect(host.textContent).not.toContain("Helps");
    const notice = host.querySelector('[data-testid="eval-run-incomplete"]')!;
    expect(notice.textContent).toContain(label);
    const notRun = outcomes.filter((outcome) => outcome === "not-run").length;
    expect(notice.textContent).toContain(`${notRun} of 3 calls did not run.`);
    expect(notice.textContent).toContain("No verdict: the run did not finish.");
  });

  it("shows a stopped holdout run, which the server sends without a summary", async () => {
    const stopped = {
      ...run("holdout"),
      status: "cancelled",
      budget: { planned: 4, used: 2, cap: 4 },
      cells: [cell("holdout-1", "not-run"), cell("holdout-2", "not-run")],
      summary: null,
    } as SkillEvalRun;
    await render([stopped]);
    const notice = host.querySelector('[data-testid="eval-run-incomplete"]')!;
    expect(notice.textContent).toContain("Cancelled");
    expect(notice.textContent).toContain("2 of 4 calls did not run.");
    expect(notice.textContent).toContain("No verdict: the run did not finish.");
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
