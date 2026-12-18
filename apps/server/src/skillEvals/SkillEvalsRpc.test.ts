import type { ServerProvider, SkillEvalRun } from "@specweave-studio/contracts";
import { describe, expect, it } from "vite-plus/test";

import type { ProviderInstance } from "../provider/ProviderDriver.ts";
import { claudeArmProvider, mergeRuns, redactHoldoutRun } from "./SkillEvalsRpc.ts";

const instance = (overrides: Partial<ProviderInstance> = {}) =>
  ({
    instanceId: "claude",
    driverKind: "claudeAgent",
    enabled: true,
    skillsControl: { binaryPath: "claude", environment: { PATH: "/usr/bin" } },
    ...overrides,
  }) as unknown as ProviderInstance;

const snapshot = (auth: Partial<ServerProvider["auth"]> = {}, models = ["claude-haiku-4-5"]) =>
  ({
    auth: { status: "authenticated", ...auth },
    models: models.map((slug) => ({ slug })),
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

  it("refuses a per-token source", () => {
    const result = check(instance(), snapshot({ apiKeyBilling: true }));
    expect(result).toMatchObject({ ok: false, refusal: { reason: "per_token_source" } });
  });
});

describe("mergeRuns", () => {
  it("prefers the live copy, marks orphaned runs failed and lists newest first", () => {
    const run = (runId: string, startedAt: string, status: SkillEvalRun["status"]) =>
      ({ runId, startedAt, status, config: { stage: "dev" } }) as SkillEvalRun;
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
});

describe("redactHoldoutRun", () => {
  const cell = (caseId: string, arm: "with" | "without", outcome: "pass" | "fail") => ({
    caseId,
    arm,
    repeat: 0,
    outcome,
    outputTokens: 10,
    durationMs: 5,
    skillInvoked: arm === "with",
    detail: "The answer does not match the expected text.",
  });
  const run = (stage: "dev" | "holdout") =>
    ({
      runId: "r1",
      config: { stage },
      cells: [
        cell("secret-case-a", "with", "pass"),
        cell("secret-case-a", "without", "fail"),
        cell("secret-case-b", "with", "fail"),
      ],
      summary: { cases: [{ caseId: "secret-case-a" }] },
    }) as unknown as SkillEvalRun;

  it("hides which holdout case passed and keeps the totals", () => {
    const redacted = redactHoldoutRun(run("holdout"));
    expect(JSON.stringify(redacted)).not.toContain("secret-case");
    expect(redacted.cells.map((c) => [c.caseId, c.arm, c.outcome])).toEqual([
      ["holdout-1", "with", "pass"],
      ["holdout-1", "without", "fail"],
      ["holdout-2", "with", "fail"],
    ]);
    expect(redacted.cells.every((c) => c.detail === undefined)).toBe(true);
    expect(redacted.summary?.cases).toEqual([]);
  });

  it("leaves a dev run unchanged", () => {
    const dev = run("dev");
    expect(redactHoldoutRun(dev)).toBe(dev);
  });
});
