import * as DateTime from "effect/DateTime";
import {
  type ModelSelection,
  ProviderDriverKind,
  ProviderInstanceId,
  type ServerProvider,
} from "@specweave-studio/contracts";
import { describe, expect, it } from "vite-plus/test";

import {
  reviewDelegationBrief,
  reviewDelegationOrder,
  reviewDelegationTarget,
} from "./reviewDelegation.ts";
import { fallbackSelectionKey } from "@specweave-studio/shared/providerFallback";
import { staleReviewerInstances } from "./reviewerUsageRefresh.ts";

const now = Date.parse("2026-11-13T21:00:00.000Z");
const fresh = DateTime.formatIso(DateTime.makeUnsafe(now));

function provider(
  id: string,
  driver: string,
  slugs: ReadonlyArray<string>,
  used: number | null,
  over: Partial<ServerProvider> = {},
): ServerProvider {
  return {
    instanceId: ProviderInstanceId.make(id),
    driver: ProviderDriverKind.make(driver),
    enabled: true,
    installed: true,
    status: "ready",
    auth: { status: "authenticated" },
    checkedAt: fresh,
    version: null,
    models: slugs.map((slug) => ({ slug, name: slug, isCustom: false, capabilities: null })),
    slashCommands: [],
    skills: [],
    ...(used === null
      ? {}
      : {
          usageLimits: {
            checkedAt: fresh,
            windows: [
              {
                id: "seven_day",
                kind: "weekly",
                label: "Weekly",
                usedPercent: used,
                resetsAt: "2026-12-05T01:55:06.000Z",
              },
            ],
          },
        }),
    ...over,
  };
}

const sel = (instanceId: string, model: string): ModelSelection => ({
  instanceId: ProviderInstanceId.make(instanceId),
  model,
});

const claude = provider("claudeAgent", "claudeAgent", ["claude-opus-5-5", "claude-sonnet-5-5"], 67);
const codexFull = provider("codex", "codex", ["gpt-6.1-sol", "gpt-6-luna"], 100);
const codexRoom = provider("codex", "codex", ["gpt-6.1-sol", "gpt-6-luna"], 3);
const grok = provider("grok", "grok", ["grok-4.7"], 10);
const author = sel("claudeAgent", "claude-opus-5-5");
const base = {
  author,
  named: null,
  tier: "regular" as const,
  nowMs: now,
};

describe("reviewDelegationTarget", () => {
  it("skips only the refused reviewer source despite a healthy account reading", () => {
    const model = "gemini-4-neon";
    const first = sel("copilot_work", model);
    const other = sel("antigravity", model);
    const input = {
      ...base,
      providers: [
        claude,
        provider("copilot_work", "acpRegistry", [model], 3),
        provider("antigravity", "antigravity", [model], 7),
      ],
      reviewers: [first],
      policy: null,
    };
    expect(reviewDelegationTarget(input)).toMatchObject({ selection: first });
    expect(
      reviewDelegationTarget({ ...input, heldSelections: new Set([fallbackSelectionKey(first)]) }),
    ).toMatchObject({ selection: other, skipped: [{ reason: "at its usage limit" }] });
  });

  it("picks another family from the reviewer order, never the author's", () => {
    const decision = reviewDelegationTarget({
      ...base,
      providers: [claude, codexRoom],
      reviewers: [sel("claudeAgent", "claude-opus-5-5"), sel("codex", "gpt-6.1-sol")],
      policy: null,
    });
    expect(decision.kind).toBe("pick");
    if (decision.kind === "none") return;
    expect(decision.selection).toEqual(sel("codex", "gpt-6.1-sol"));
    expect(decision.reviewerFamily).toBe("openai");
    expect(decision.authorFamily).toBe("claude");
    expect(decision.skipped.map((skip) => skip.reason)).toEqual(["same model family as the work"]);
  });

  it("never takes an unknown-billing account nobody named as the same model's alternate", () => {
    // An ACP agent that reports no usage and serves Sol: billing unknown, so only a person may name it.
    const unknownAgent = provider("acpAgent", "acpRegistry", ["gpt-6.1-sol"], null);
    const decision = reviewDelegationTarget({
      ...base,
      providers: [claude, codexFull, unknownAgent],
      reviewers: [sel("codex", "gpt-6.1-sol")],
      policy: null,
    });
    if (decision.kind === "pick") expect(decision.selection.instanceId).not.toBe("acpAgent");
    expect(decision.kind).toBe("none");
  });

  it("a policy-pinned model never consents an unknown-billing account that serves it", () => {
    const unknownAgent = provider("acpAgent", "acpRegistry", ["gpt-6.1-sol"], null);
    const decision = reviewDelegationTarget({
      ...base,
      providers: [claude, unknownAgent, codexRoom],
      reviewers: [],
      policy: { family: "openai", model: "gpt-6.1-sol", depth: "deep", required: true },
    });
    expect(decision.kind).toBe("pick");
    if (decision.kind === "none") return;
    expect(decision.selection).toEqual(sel("codex", "gpt-6.1-sol"));
  });

  it("refuses with reasons instead of falling back to the author's family when OpenAI has no room", () => {
    const decision = reviewDelegationTarget({
      ...base,
      providers: [claude, codexFull],
      reviewers: [sel("codex", "gpt-6.1-sol"), sel("claudeAgent", "claude-sonnet-5-5")],
      policy: { family: "openai", model: "gpt-6.1-sol", depth: "deep", required: true },
    });
    expect(decision.kind).toBe("none");
    if (decision.kind !== "none") return;
    expect(decision.message).toContain("the review needs gpt-6.1-sol (OpenAI)");
    expect(decision.message).toContain("gpt-6.1-sol on codex is usage full");
    expect(decision.message).toContain("Nothing was started");
  });

  it("a cross-family policy moves on to the next other family with room", () => {
    const decision = reviewDelegationTarget({
      ...base,
      providers: [claude, codexFull, grok],
      reviewers: [sel("codex", "gpt-6.1-sol"), sel("grok", "grok-4.7")],
      policy: { family: "cross-family", required: true },
    });
    expect(decision.kind).toBe("pick");
    if (decision.kind === "none") return;
    expect(decision.selection).toEqual(sel("grok", "grok-4.7"));
    expect(decision.skipped).toEqual([
      {
        selection: sel("codex", "gpt-6.1-sol"),
        label: "gpt-6.1-sol on codex",
        reason: "usage full",
      },
    ]);
  });

  it("a policy model is found on whichever provider serves it, even outside the reviewer order", () => {
    const decision = reviewDelegationTarget({
      ...base,
      providers: [claude, codexRoom],
      reviewers: [sel("claudeAgent", "claude-sonnet-5-5")],
      policy: { family: "openai", model: "gpt-6.1-sol" },
    });
    expect(decision.kind === "pick" && decision.selection).toEqual(sel("codex", "gpt-6.1-sol"));
  });

  it("a named same-family model runs as asked, with a warning", () => {
    const decision = reviewDelegationTarget({
      ...base,
      named: sel("claudeAgent", "claude-sonnet-5-5"),
      providers: [claude, codexRoom],
      reviewers: [],
      policy: { family: "openai", required: true },
    });
    expect(decision.kind).toBe("named");
    if (decision.kind === "none") return;
    expect(decision.warning).toContain("same family as the author (Claude)");
    expect(decision.warning).toContain("asks for OpenAI");
  });

  it("the brief names reviewer, author and the record command", () => {
    const decision = reviewDelegationTarget({
      ...base,
      providers: [claude, codexRoom],
      reviewers: [],
      policy: { family: "openai", depth: "deep", required: true },
    });
    if (decision.kind === "none") throw new Error(decision.message);
    const brief = reviewDelegationBrief({
      decision,
      authorLabel: "claude-opus-5-5 on claudeAgent",
      policy: { family: "openai", depth: "deep", required: true },
    });
    expect(brief).toContain("reviewing work written by claude-opus-5-5 on claudeAgent (Claude)");
    expect(brief).toContain("OpenAI, deep depth, required to close");
    expect(brief).toContain(
      `specweave review --record <report.md> --model ${decision.selection.model}`,
    );
  });
});

describe("reviewDelegationOrder", () => {
  it("is the order the pick walks, so a policy's reviewer is read behind a fresh other one", () => {
    const old = DateTime.formatIso(DateTime.makeUnsafe(now - 6 * 60_000));
    const staleCodex = { ...codexRoom, usageLimits: { ...codexRoom.usageLimits!, checkedAt: old } };
    const input = {
      providers: [claude, grok, staleCodex],
      // Grok is first and fresh; the increment's policy asks for OpenAI.
      reviewers: [sel("grok", "grok-4.7"), sel("codex", "gpt-6.1-sol")],
      tier: "regular" as const,
      policy: { family: "openai" as const, required: true },
    };
    const order = reviewDelegationOrder(input);
    expect(order.map((entry) => entry.instanceId)).toEqual(["codex"]);
    expect(
      staleReviewerInstances({ providers: input.providers, candidates: order, author, nowMs: now }),
    ).toEqual(["codex"]);
    const candidates = reviewDelegationOrder({ ...input, policy: null });
    expect(
      staleReviewerInstances({
        providers: input.providers,
        candidates,
        author,
        nowMs: now,
        heldSelections: new Set([fallbackSelectionKey(candidates[0]!)]),
      }),
    ).toEqual(["codex"]);
    // Without a policy the fresh first reviewer ends the pick: nothing is read.
    expect(
      staleReviewerInstances({
        providers: input.providers,
        candidates: reviewDelegationOrder({ ...input, policy: null }),
        author,
        nowMs: now,
      }),
    ).toEqual([]);
  });
});
