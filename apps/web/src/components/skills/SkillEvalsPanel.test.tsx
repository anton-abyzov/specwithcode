// @vitest-environment jsdom
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vite-plus/test";
import {
  ProviderDriverKind,
  ProviderInstanceId,
  type SkillEvalCase,
  type SkillEvalCaseSet,
  type SkillEvalRun,
  type SkillEvalsReadResult,
} from "@specweave-studio/contracts";
import type { ProviderInstanceEntry } from "../../providerInstances";
vi.mock("../../state/use-atom-command", () => ({ useAtomCommand: () => vi.fn() }));
vi.mock("../../state/session", () => ({ useEnvironmentScope: () => true }));
vi.mock("../../state/query", () => ({ useEnvironmentQuery: () => ({ data: null }) }));
vi.mock("../../studio/projectWorkspace", () => ({ projectWorkspace: {} }));
vi.mock("../studio/shell/ModelBadge", () => ({ useProviderEntries: () => new Map() }));
vi.mock("../settings/ProjectSkillControls", () => ({ useSkillControls: () => null }));
vi.mock("../chat/ProviderModelPicker", () => ({
  ProviderModelPicker: () => <span>Model picker</span>,
}));
import { SkillEvalsView, type SkillEvalsActions } from "./SkillEvalsPanel";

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
  vi.clearAllMocks();
});

const agent = {
  instanceId: ProviderInstanceId.make("claudeAgent"),
  driverKind: ProviderDriverKind.make("claudeAgent"),
  displayName: "Fixture Claude",
  enabled: true,
  installed: true,
  isAvailable: true,
  isDefault: true,
  models: [{ slug: "fixture-model", name: "Fixture model", isCustom: false, capabilities: null }],
  snapshot: { auth: { status: "authenticated" }, models: [] },
} as unknown as ProviderInstanceEntry;

const makeCase = (id: string, patch: Partial<SkillEvalCase> = {}): SkillEvalCase => ({
  id,
  prompt: `Prompt ${id}`,
  expected: "answer",
  grader: "exact",
  checks: [],
  split: null,
  source: "hand-written",
  tags: [],
  verified: true,
  ...patch,
});

const caseSet = (
  cases: ReadonlyArray<SkillEvalCase>,
  patch: Partial<SkillEvalCaseSet> = {},
): SkillEvalCaseSet =>
  ({
    skill: { projectId: "project-a", skill: "fixture-skill" },
    cases,
    digest: "digest-a",
    frozenSplit: false,
    storage: "app-data",
    savable: false,
    targetPath: null,
    ...patch,
  }) as SkillEvalCaseSet;

const actions = (): SkillEvalsActions & {
  [K in keyof SkillEvalsActions]: ReturnType<typeof vi.fn>;
} =>
  ({
    save: vi.fn(async (_cases, confirm: boolean) => ({
      saved: confirm,
      diff: confirm ? null : "--- a\n+++ b\n-old line\n+new line\n",
      targetPath: "/work/project/skills/fixture-skill/evals/evals.json",
      caseSet: caseSet([]),
    })),
    draft: vi.fn(async () => []),
    start: vi.fn(async () => ({ status: "started" as const, runId: "run-new" })),
    cancel: vi.fn(async () => true),
  }) as never;

const render = async (
  data: SkillEvalsReadResult,
  options: { actions?: SkillEvalsActions; live?: ReadonlyMap<string, SkillEvalRun> } = {},
) =>
  act(async () =>
    root.render(
      <SkillEvalsView
        data={data}
        loading={false}
        loadError={null}
        onRetry={() => {}}
        liveRuns={options.live ?? new Map()}
        agents={[agent]}
        canRead
        canWrite
        canOperate
        actions={options.actions ?? actions()}
        onChanged={() => {}}
      />,
    ),
  );

const button = (label: string) =>
  [...host.querySelectorAll("button")].find((b) => b.textContent?.trim() === label) as
    | HTMLButtonElement
    | undefined;

const click = (element: Element | null | undefined) =>
  act(async () => {
    element?.dispatchEvent(new MouseEvent("click", { bubbles: true }));
  });

const tick = () => click(host.querySelector('[aria-label="I read every case"]'));

const blockerText = () => host.querySelector('[data-testid="eval-start-blocker"]')?.textContent;

describe("skill evals view", () => {
  it("shows an empty case state", async () => {
    await render({ caseSet: caseSet([]), runs: [] });
    expect(host.textContent).toContain("No cases yet.");
    expect(button("Start")?.disabled).toBe(true);
    expect(blockerText()).toBe("Add at least one case.");
  });

  it("blocks the run until the box is ticked", async () => {
    await render({ caseSet: caseSet([makeCase("a")]), runs: [] });
    expect(button("Start")?.disabled).toBe(true);
    expect(blockerText()).toMatch(/read every case/);
    await tick();
    expect(button("Start")?.disabled).toBe(false);
  });

  it("blocks the run while a case is unverified and asks to save after approval", async () => {
    await render({
      caseSet: caseSet([
        makeCase("a", { verified: false, source: "generated", draftedBy: "model-x" }),
      ]),
      runs: [],
    });
    await tick();
    expect(button("Start")?.disabled).toBe(true);
    expect(blockerText()).toMatch(/unverified/);
    expect(host.textContent).toContain("Drafted by model-x");
    expect(host.textContent).toContain("Synthetic only");
    // No one-click approval from a row that hides the expected answer.
    expect(host.querySelector('[aria-label="Approve a"]')).toBeNull();
    expect(button("Approve")).toBeUndefined();
    await click(host.querySelector('[aria-label="Review a"]'));
    const form = host.querySelector('form[aria-label="Edit case a"]')!;
    expect(form.textContent).toContain("Review a");
    expect(form.querySelector<HTMLTextAreaElement>('[aria-label="Expected answer"]')?.value).toBe(
      "answer",
    );
    await click(button("Approve"));
    expect(host.querySelector('form[aria-label="Edit case a"]')).toBeNull();
    expect(host.querySelector('[aria-label="Review a"]')).toBeNull();
    expect(blockerText()).toMatch(/Save the cases first/);
  });

  it("shows the call budget before the run", async () => {
    await render({
      caseSet: caseSet(Array.from({ length: 5 }, (_, i) => makeCase(`c${i}`))),
      runs: [],
    });
    expect(host.querySelector('[data-testid="eval-budget-line"]')?.textContent).toBe(
      "45 calls: 5 cases x 3 repeats x 3 arms, on your Claude subscription",
    );
    await click(host.querySelector('[aria-label="Repeats"] button:last-child'));
    expect(host.querySelector('[data-testid="eval-budget-line"]')?.textContent).toBe(
      "75 calls: 5 cases x 5 repeats x 3 arms, on your Claude subscription",
    );
  });

  it("asks a second time above 100 calls", async () => {
    const fake = actions();
    await render(
      { caseSet: caseSet(Array.from({ length: 12 }, (_, i) => makeCase(`c${i}`))), runs: [] },
      { actions: fake },
    );
    await tick();
    await click(button("Start"));
    expect(fake.start).not.toHaveBeenCalled();
    expect(host.textContent).toContain("This run makes 108 calls");
    await click(button("Start 108 calls"));
    expect(fake.start).toHaveBeenCalledTimes(1);
    expect(fake.start.mock.calls[0]?.[0]).toMatchObject({
      repeats: 3,
      minGainPoints: 10,
      stage: "dev",
      acknowledgedCases: true,
    });
  });

  it("shows a refusal reason verbatim", async () => {
    const fake = actions();
    fake.start.mockResolvedValueOnce({
      status: "refused",
      refusal: { reason: "per_token_source", detail: "This instance bills per token." },
    });
    await render({ caseSet: caseSet([makeCase("a")]), runs: [] }, { actions: fake });
    await tick();
    await click(button("Start"));
    expect(host.querySelector('[data-testid="eval-refusal-detail"]')?.textContent).toBe(
      "This instance bills per token.",
    );
  });

  it("disables save to skill for a skill outside the project", async () => {
    await render({ caseSet: caseSet([makeCase("a")]), runs: [] });
    expect(button("Save cases to skill")?.disabled).toBe(true);
    expect(host.textContent).toContain("Cases for this skill stay in app data on this machine.");
  });

  it("previews the diff and target path before saving to the skill", async () => {
    const fake = actions();
    await render(
      {
        caseSet: caseSet([makeCase("a")], {
          savable: true,
          targetPath: "/work/project/skills/fixture-skill/evals/evals.json",
        }),
        runs: [],
      },
      { actions: fake },
    );
    await click(button("Save cases to skill"));
    expect(fake.save).toHaveBeenCalledWith(expect.anything(), false);
    expect(host.querySelector('[data-testid="eval-save-target"]')?.textContent).toBe(
      "/work/project/skills/fixture-skill/evals/evals.json",
    );
    expect(host.textContent).toContain("+new line");
    await click(button("Confirm and save"));
    expect(fake.save).toHaveBeenLastCalledWith(expect.anything(), true, "digest-a");
  });

  it("disables holdout until a dev run exists and shows holdout progress as totals only", async () => {
    const cases = Array.from({ length: 15 }, (_, i) =>
      makeCase(`c${i}`, { split: i < 9 ? "dev" : "holdout" }),
    );
    await render({ caseSet: caseSet(cases, { frozenSplit: true }), runs: [] });
    const holdoutButton = button("Holdout");
    expect(holdoutButton?.disabled).toBe(true);
    expect(host.textContent).toContain("Finish a dev run on these cases first.");
    expect(host.textContent).toContain("Holdout looked at 0 times");

    const running = {
      runId: "run-h",
      skill: { projectId: "project-a", skill: "fixture-skill" },
      config: {
        repeats: 3,
        minGainPoints: 10,
        modelSelection: { instanceId: "claudeAgent", model: "fixture-model" },
        stage: "holdout",
        acknowledgedCases: true,
      },
      caseSetDigest: "digest-a",
      status: "running",
      refusal: null,
      budget: { planned: 36, used: 3, cap: 36 },
      // As the server sends a live holdout run: only unfinished cells, no case ids.
      cells: [
        {
          caseId: "holdout-1",
          arm: "with",
          repeat: 0,
          outcome: "running",
          outputTokens: 0,
          durationMs: 0,
          skillInvoked: false,
        },
        {
          caseId: "holdout-2",
          arm: "without",
          repeat: 0,
          outcome: "pending",
          outputTokens: 0,
          durationMs: 0,
          skillInvoked: false,
        },
      ],
      summary: null,
      startedAt: "2026-12-18T10:00:00.000Z",
      finishedAt: null,
    } as unknown as SkillEvalRun;
    await render(
      { caseSet: caseSet(cases, { frozenSplit: true }), runs: [] },
      { live: new Map([[running.runId, running]]) },
    );
    expect(host.querySelector('[data-testid="eval-progress-grid"]')).toBeNull();
    expect(host.querySelector('[data-testid="eval-holdout-progress"]')).not.toBeNull();
    expect(host.textContent).toContain("34 of 36 calls finished · 1 running");
    expect(host.textContent).toContain("Outcomes appear when the run ends.");
    const progress = host.querySelector('[aria-label="Run progress"]')!.textContent;
    expect(progress).not.toContain("c10");
    expect(progress).not.toContain("c11");
    expect(button("Cancel")?.disabled).toBe(false);
  });

  it("shows live dev progress per case, arm and repeat", async () => {
    const devRun = {
      runId: "run-d",
      skill: { projectId: "project-a", skill: "fixture-skill" },
      config: {
        repeats: 3,
        minGainPoints: 10,
        modelSelection: { instanceId: "claudeAgent", model: "fixture-model" },
        stage: "dev",
        acknowledgedCases: true,
      },
      caseSetDigest: "digest-a",
      status: "running",
      refusal: null,
      budget: { planned: 3, used: 1, cap: 3 },
      cells: [
        {
          caseId: "a",
          arm: "with",
          repeat: 0,
          outcome: "pass",
          outputTokens: 1,
          durationMs: 1,
          skillInvoked: true,
        },
        {
          caseId: "a",
          arm: "without",
          repeat: 0,
          outcome: "running",
          outputTokens: 0,
          durationMs: 0,
          skillInvoked: false,
        },
        {
          caseId: "a",
          arm: "control",
          repeat: 0,
          outcome: "pending",
          outputTokens: 0,
          durationMs: 0,
          skillInvoked: false,
        },
      ],
      summary: null,
      startedAt: "2026-12-18T10:00:00.000Z",
      finishedAt: null,
    } as unknown as SkillEvalRun;
    await render({ caseSet: caseSet([makeCase("a")]), runs: [devRun] });
    const grid = host.querySelector('[data-testid="eval-progress-grid"]')!;
    expect(grid.querySelector('[aria-label="With skill repeat 1: Pass"]')).not.toBeNull();
    expect(grid.querySelector('[aria-label="Without skill repeat 1: Running"]')).not.toBeNull();
    expect(grid.querySelector('[aria-label="Control repeat 1: Waiting"]')).not.toBeNull();
    expect(blockerText()).toBe("A run of this skill is in progress.");
  });
});
