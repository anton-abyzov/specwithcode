import type { ServerProvider, SkillEvalCase, SkillEvalRun } from "@specweave-studio/contracts";
import { it as effectIt } from "@effect/vitest";
import * as Effect from "effect/Effect";
import { describe, expect, it } from "vite-plus/test";

import type { ProviderInstance } from "../provider/ProviderDriver.ts";
import {
  claudeArmProvider,
  DRAFT_PER_TOKEN_DETAIL,
  draftBatchLimit,
  draftInBatches,
  draftProviderRefusal,
  mergeRuns,
  redactHoldoutRun,
  scrubHoldoutText,
  withholdDevVerdict,
} from "./SkillEvalsRpc.ts";

const instance = (overrides: Partial<ProviderInstance> = {}) =>
  ({
    instanceId: "claude",
    driverKind: "claudeAgent",
    enabled: true,
    skillsControl: { binaryPath: "claude", environment: { PATH: "/usr/bin" } },
    ...overrides,
  }) as unknown as ProviderInstance;

const snapshot = (
  auth: Partial<ServerProvider["auth"]> = {},
  models = ["claude-haiku-4-5"],
  extra: Partial<ServerProvider> = {},
) =>
  ({
    instanceId: "claude",
    driver: "claudeAgent",
    auth: { status: "authenticated", ...auth },
    models: models.map((slug) => ({ slug })),
    ...extra,
  }) as unknown as ServerProvider;

const check = (i: ProviderInstance | undefined, s: ServerProvider | null) =>
  claudeArmProvider({ instance: i, snapshot: s, model: "claude-haiku-4-5" });

describe("claudeArmProvider", () => {
  it("accepts a signed-in Claude subscription instance that offers the model", () => {
    expect(check(instance(), snapshot())).toMatchObject({
      ok: true,
      instanceId: "claude",
      binaryPath: "claude",
    });
  });

  it("refuses other drivers, disabled or signed-out instances and unknown models", () => {
    const reason = (i: ProviderInstance | undefined, s: ServerProvider | null) => {
      const result = check(i, s);
      return result.ok ? "ok" : result.refusal.reason;
    };
    expect(reason(undefined, null)).toBe("provider_unavailable");
    expect(reason(instance({ driverKind: "codex" as never }), snapshot())).toBe(
      "provider_unavailable",
    );
    expect(reason(instance({ enabled: false }), snapshot())).toBe("provider_unavailable");
    expect(reason(instance(), snapshot({ status: "unauthenticated" }))).toBe(
      "provider_unavailable",
    );
    expect(reason(instance(), snapshot({}, ["claude-opus-4-1"]))).toBe("provider_unavailable");
  });

  it("refuses every per-token source: Console billing, an API key, Bedrock, a paid model", () => {
    const reason = (s: ServerProvider) => {
      const result = check(instance(), s);
      return result.ok ? "ok" : result.refusal.reason;
    };
    expect(reason(snapshot({ apiKeyBilling: true }))).toBe("per_token_source");
    expect(reason(snapshot({ type: "apiKey" }))).toBe("per_token_source");
    expect(reason(snapshot({ type: "bedrock" }))).toBe("per_token_source");
    const paidModel = {
      ...snapshot(),
      models: [{ slug: "claude-haiku-4-5", billing: "api" }],
    } as unknown as ServerProvider;
    expect(reason(paidModel)).toBe("per_token_source");
  });

  it("refuses an open-model route, which is not a Claude subscription", () => {
    const result = check(instance(), snapshot({}, undefined, { openModelPreset: "deepseek" }));
    expect(result).toMatchObject({ ok: false, refusal: { reason: "provider_unavailable" } });
    expect(result.ok ? "" : result.refusal.detail).toContain("Claude subscription only");
  });
});

describe("draftProviderRefusal", () => {
  const refusal = (s: ServerProvider | null, i: ProviderInstance | undefined = instance()) =>
    draftProviderRefusal({ instance: i, snapshot: s, model: "claude-haiku-4-5" });

  it("lets any enabled subscription provider draft", () => {
    expect(refusal(snapshot())).toBeNull();
    const codex = {
      ...snapshot({ type: "chatgpt" }),
      instanceId: "codex",
      driver: "codex",
    } as unknown as ServerProvider;
    expect(refusal(codex, instance({ driverKind: "codex" as never }))).toBeNull();
  });

  it("refuses a provider billed per token with a message shown as is", () => {
    expect(refusal(snapshot({ apiKeyBilling: true }))).toBe(DRAFT_PER_TOKEN_DETAIL);
    expect(refusal(snapshot({ type: "apiKey" }))).toBe(DRAFT_PER_TOKEN_DETAIL);
    const codexKey = {
      ...snapshot({ type: "apiKey" }),
      instanceId: "codex",
      driver: "codex",
    } as unknown as ServerProvider;
    expect(refusal(codexKey, instance({ driverKind: "codex" as never }))).toBe(
      DRAFT_PER_TOKEN_DETAIL,
    );
    const router = {
      ...snapshot({}, undefined, { openModelPreset: "deepseek" }),
      models: [{ slug: "claude-haiku-4-5", billing: "paid-router" }],
    } as unknown as ServerProvider;
    expect(refusal(router)).toBe(DRAFT_PER_TOKEN_DETAIL);
  });

  it("refuses a disabled instance or a model it does not offer", () => {
    expect(refusal(snapshot(), instance({ enabled: false }))).not.toBeNull();
    expect(
      draftProviderRefusal({ instance: undefined, snapshot: null, model: "claude-haiku-4-5" }),
    ).not.toBeNull();
    expect(refusal(snapshot({}, ["claude-opus-4-1"]))).not.toBeNull();
  });
});

describe("draftBatchLimit", () => {
  it("allows the full batches plus one spare call", () => {
    expect(draftBatchLimit(1)).toBe(2);
    expect(draftBatchLimit(10)).toBe(2);
    expect(draftBatchLimit(50)).toBe(6);
  });

  effectIt.effect("counts the model calls a draft request made", () =>
    Effect.gen(function* () {
      const fake = (perCall: number) => {
        const asked: number[] = [];
        const draftBatch = (count: number, drafted: ReadonlyArray<unknown>) =>
          Effect.sync(() => {
            asked.push(count);
            return Array.from(
              { length: Math.min(count, perCall) },
              (_, i) => ({ id: `gen-${drafted.length + i}` }) as unknown as SkillEvalCase,
            );
          });
        return { asked, draftBatch };
      };
      const full = fake(10);
      const all = yield* draftInBatches({ count: 25, draftBatch: full.draftBatch });
      expect(all.cases).toHaveLength(25);
      expect(all.modelCalls).toBe(3);
      expect(full.asked).toEqual([10, 10, 5]);
      // A model that returns too few stops at the limit: 2 full batches plus one spare.
      const short = fake(3);
      const few = yield* draftInBatches({ count: 20, draftBatch: short.draftBatch });
      expect(few.modelCalls).toBe(draftBatchLimit(20));
      expect(few.cases).toHaveLength(9);
    }),
  );
});

describe("mergeRuns", () => {
  it("prefers the live copy, marks orphaned runs failed and lists newest first", () => {
    const run = (runId: string, startedAt: string, status: SkillEvalRun["status"]) =>
      ({
        runId,
        startedAt,
        status,
        config: { stage: "dev" },
        cells: [],
      }) as unknown as SkillEvalRun;
    const merged = mergeRuns(
      [run("b", "2026-12-17T11:00:00.000Z", "running")],
      [
        run("a", "2026-12-17T10:00:00.000Z", "running"),
        run("b", "2026-12-17T11:00:00.000Z", "completed"),
      ],
    );
    expect(merged.map((r) => [r.runId, r.status])).toEqual([
      ["b", "running"],
      ["a", "failed"],
    ]);
  });

  it("marks the unfinished cells of an orphaned run as not run", () => {
    const cell = (caseId: string, outcome: SkillEvalRun["cells"][number]["outcome"]) => ({
      caseId,
      arm: "with" as const,
      repeat: 0,
      outcome,
      outputTokens: 0,
      durationMs: 0,
      skillInvoked: false,
    });
    const orphan = (stage: "dev" | "holdout") =>
      ({
        runId: stage,
        startedAt: "2026-12-17T10:00:00.000Z",
        status: "running",
        config: { stage },
        budget: { planned: 3, used: 0, cap: 3 },
        refusal: null,
        summary: null,
        cells: [cell("a", "pass"), cell("b", "running"), cell("c", "pending")],
      }) as unknown as SkillEvalRun;
    const [dev, holdout] = mergeRuns([], [orphan("holdout"), orphan("dev")]).toSorted((a, b) =>
      a.runId.localeCompare(b.runId),
    ) as [SkillEvalRun, SkillEvalRun];
    expect(dev.status).toBe("failed");
    expect(dev.cells.map((c) => c.outcome)).toEqual(["pass", "not-run", "not-run"]);
    // The holdout copy keeps only its not-run cells, so the client counts them.
    expect(holdout.cells.map((c) => c.outcome)).toEqual(["not-run", "not-run"]);
  });
});

describe("redactHoldoutRun", () => {
  type Outcome = SkillEvalRun["cells"][number]["outcome"];
  const cell = (caseId: string, arm: "with" | "without", repeat: number, outcome: Outcome) => ({
    caseId,
    arm,
    repeat,
    outcome,
    outputTokens: outcome === "pass" ? 120 : 40,
    durationMs: outcome === "timeout" ? 120_000 : 900,
    skillInvoked: arm === "with" && outcome === "pass",
    ...(outcome === "fail" ? { detail: "The answer does not match the expected text." } : {}),
  });
  const run = (
    stage: "dev" | "holdout",
    cells: ReadonlyArray<ReturnType<typeof cell>>,
    status: SkillEvalRun["status"] = "completed",
    reasons: ReadonlyArray<string> = [],
  ) =>
    ({
      runId: "r1",
      status,
      refusal: null,
      config: { stage },
      budget: { planned: cells.length, used: cells.length, cap: cells.length },
      cells,
      summary: {
        verdict: "cannot-tell",
        reasons,
        cases: cells.map((c) => ({ caseId: c.caseId })),
      },
    }) as unknown as SkillEvalRun;
  // Case order in the case set: alpha-case, then beta-case.
  const order = ["alpha-case", "beta-case"];
  const outcomes = (failing: string): ReadonlyArray<ReturnType<typeof cell>> =>
    order.flatMap((id) => [
      cell(id, "with", 0, id === failing ? "fail" : "pass"),
      cell(id, "without", 0, "pass"),
    ]);

  it("gives the same payload whichever holdout case failed", () => {
    const alphaFails = redactHoldoutRun(run("holdout", outcomes("alpha-case")));
    const betaFails = redactHoldoutRun(run("holdout", outcomes("beta-case")));
    // Nothing tells the two runs apart, so no client can say which case failed.
    expect(JSON.stringify(alphaFails)).toBe(JSON.stringify(betaFails));
    const text = JSON.stringify(alphaFails);
    for (const id of order) expect(text).not.toContain(id);
    expect(alphaFails.summary?.cases).toEqual([]);
    for (const c of alphaFails.cells) {
      expect(c).toMatchObject({ repeat: 0, outputTokens: 0, durationMs: 0, skillInvoked: false });
      expect(c.detail).toBeUndefined();
    }
    // Totals survive: three passes and one fail on the with arm and the without arm together.
    expect(alphaFails.cells.map((c) => [c.arm, c.outcome])).toEqual([
      ["with", "pass"],
      ["with", "fail"],
      ["without", "pass"],
      ["without", "pass"],
    ]);
    // Alpha failed and comes first in case order, yet its fail is not first.
    expect(alphaFails.cells[0]?.outcome).toBe("pass");
  });

  it("sends only unfinished cells while the run is live", () => {
    const cells = [
      cell("alpha-case", "with", 0, "fail"),
      cell("alpha-case", "without", 0, "pass"),
      cell("beta-case", "with", 0, "running"),
      cell("beta-case", "without", 0, "pending"),
    ];
    const live = redactHoldoutRun({ ...run("holdout", cells, "running"), summary: null });
    expect(live.cells.map((c) => c.outcome)).toEqual(["running", "pending"]);
    expect(live.budget.planned).toBe(4);
    expect(JSON.stringify(live)).not.toMatch(/alpha-case|beta-case|"pass"|"fail"/);
  });

  it("drops the summary and the graded cells of a run that stopped early", () => {
    const cells = [
      cell("alpha-case", "with", 0, "fail"),
      cell("alpha-case", "without", 0, "pass"),
      cell("beta-case", "with", 0, "not-run"),
      cell("beta-case", "without", 0, "not-run"),
    ];
    for (const status of ["cancelled", "stopped-usage-limit", "completed"] as const) {
      const stopped = redactHoldoutRun(run("holdout", cells, status));
      expect(stopped.summary).toBeNull();
      expect(stopped.cells.map((c) => c.outcome)).toEqual(["not-run", "not-run"]);
    }
  });

  it("takes holdout case ids out of the verdict reasons and the refusal", () => {
    const reasons = [
      "The difference is +20 points, but the skill fails must-pass cases: alpha-case, beta-case.",
      "Only 10 cases. Below 15 there is no holdout.",
    ];
    const redacted = redactHoldoutRun({
      ...run("holdout", outcomes("alpha-case"), "completed", reasons),
      refusal: { reason: "skill_leaked", detail: "Case beta-case loaded the skill." },
    });
    expect(redacted.summary?.reasons).toEqual([
      "The difference is +20 points, but the skill fails 2 must-pass cases.",
      "Only 10 cases. Below 15 there is no holdout.",
    ]);
    expect(redacted.refusal?.detail).not.toContain("beta-case");
  });

  it("leaves a dev run unchanged", () => {
    const dev = run("dev", outcomes("alpha-case"));
    expect(redactHoldoutRun(dev)).toBe(dev);
  });
});

describe("scrubHoldoutText", () => {
  const ids = new Set(["7", "case.b", "10"]);
  it("counts a must-pass list in the middle of a sentence and keeps plain numbers", () => {
    expect(scrubHoldoutText("x, but the skill fails must-pass cases: 7, case.b; y.", ids)).toBe(
      "x, but the skill fails 2 must-pass cases; y.",
    );
    expect(scrubHoldoutText("Only 10 cases, 7 groups.", ids)).toBe("Only 10 cases, 7 groups.");
    expect(scrubHoldoutText("Case case.b timed out.", ids)).toBe(
      "A reason that names a holdout case is hidden.",
    );
  });
  it("keeps normal sentences when a case id is a common word", () => {
    const words = new Set(["skill", "groups", "holdout"]);
    const reason =
      "The difference is +20 points, but the holdout has 8 groups, fewer than 10; the skill fails 2 must-pass cases.";
    expect(scrubHoldoutText(reason, words)).toBe(reason);
    expect(scrubHoldoutText("The skill was used in 60% of with-arm repeats.", words)).toBe(
      "The skill was used in 60% of with-arm repeats.",
    );
    // A legacy must-pass list still becomes a count, and an id in a case position is hidden.
    expect(scrubHoldoutText("x, but the skill fails must-pass cases: skill, groups.", words)).toBe(
      "x, but the skill fails 2 must-pass cases.",
    );
    expect(scrubHoldoutText("Case skill timed out.", words)).toBe(
      "A reason that names a holdout case is hidden.",
    );
  });
});

describe("withholdDevVerdict", () => {
  const DEV_REASON = "Dev runs guide your edits. Run the holdout for the verdict.";
  const stored = (
    stage: "dev" | "holdout",
    summary: Partial<NonNullable<SkillEvalRun["summary"]>>,
  ) =>
    ({
      runId: "r1",
      status: "completed",
      refusal: null,
      config: { stage },
      cells: [],
      summary: {
        verdict: "saturated",
        delta: 3.3,
        intervalLow: -1.2,
        intervalHigh: 7.8,
        measuredFloor: 4,
        passRate: { with: 1, without: 0.97, control: 0.96 },
        reasons: [
          DEV_REASON,
          "The difference is +3.3 points, but Helps needs a holdout run with at least 10 groups.",
          "The bare model already passes 97% of cases.",
        ],
        cases: [],
        ...summary,
      },
    }) as unknown as SkillEvalRun;

  it("sends no verdict word for a dev run of a split saved before the rule", () => {
    for (const run of [stored("dev", { devOfSplit: true }), stored("dev", {})]) {
      const client = withholdDevVerdict(run);
      expect(client.summary).toMatchObject({
        verdict: null,
        devOfSplit: true,
        bareSaturated: true,
        reasons: [DEV_REASON],
        delta: 3.3,
        intervalLow: -1.2,
        intervalHigh: 7.8,
        measuredFloor: 4,
      });
      expect(JSON.stringify(client.summary)).not.toMatch(/"saturated"|Helps|cannot-tell/i);
    }
  });

  it("keeps the did-not-finish line and passes other runs through", () => {
    const cut = withholdDevVerdict(
      stored("dev", {
        verdict: null,
        devOfSplit: true,
        reasons: [DEV_REASON, "Run did not finish: 3 of 9 calls not made."],
      }),
    );
    expect(cut.summary?.reasons).toEqual([
      DEV_REASON,
      "Run did not finish: 3 of 9 calls not made.",
    ]);
    expect(cut.summary?.bareSaturated).toBe(true);
    // A suite under 15 cases has no split and keeps its directional verdict word.
    const small = stored("dev", { devOfSplit: false, reasons: ["Only 10 cases."] });
    expect(withholdDevVerdict(small)).toBe(small);
    const holdout = stored("holdout", {});
    expect(withholdDevVerdict(holdout)).toBe(holdout);
    const fresh = stored("dev", { verdict: null, devOfSplit: true, bareSaturated: false });
    expect(withholdDevVerdict(fresh)).toBe(fresh);
  });

  it("applies to runs listed by the read RPC", () => {
    const [listed] = mergeRuns([], [{ ...stored("dev", { devOfSplit: true }), startedAt: "x" }]);
    expect(listed?.summary?.verdict).toBeNull();
  });
});
