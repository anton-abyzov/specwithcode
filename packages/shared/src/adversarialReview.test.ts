import * as DateTime from "effect/DateTime";
import {
  type ModelSelection,
  ProviderDriverKind,
  ProviderInstanceId,
  type ServerProvider,
} from "@specweave-studio/contracts";
import { describe, expect, it } from "vite-plus/test";

import {
  REVIEW_STALE_USAGE_MAX_AGE_MS,
  REVIEW_STALE_USAGE_ROOM_PERCENT,
  defaultReviewerChain,
  describeReviewRule,
  resolveReviewer,
  reviewerChain,
  reviewerOrderGroups,
  staleUsageHadRoom,
  threadReviewState,
} from "./adversarialReview.ts";
import { newestOfFamily, tierModelFor } from "./modelTiers.ts";

const now = Date.parse("2026-11-04T08:00:00.000Z");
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
                resetsAt: "2026-11-06T00:00:00.000Z",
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

const claude = provider("claudeAgent", "claudeAgent", ["claude-opus-5-5", "claude-fable-5-1"], 20);
const codex = provider("codex", "codex", ["gpt-6.1-sol", "gpt-6-astra", "gpt-6-luna"], 30);
const copilot = provider(
  "copilot",
  "acpRegistry",
  ["claude-opus-5.5", "gpt-6.1-sol", "gemini-4-neon", "auto"],
  null,
  { iconUrl: "https://cdn.agentclientprotocol.com/registry/v1/latest/github-copilot-cli.svg" },
);
const muse = provider("muse", "muse", ["muse-wonder-1.0", "muse-wonder-full-1.0"], 10);
const providers = [claude, codex, copilot, muse];
const author = sel("claudeAgent", "claude-opus-5-5");

describe("tierModelFor", () => {
  it("keeps a borrowed tier off a newer release billed per use or unknown", () => {
    const reseller = (billing: "api" | "unknown") => {
      const base = provider("copilot", "acpRegistry", ["claude-fable-5-2", "claude-fable-6"], null);
      return {
        ...base,
        models: base.models.map((model) =>
          model.slug === "claude-fable-6" ? { ...model, billing } : model,
        ),
      };
    };
    expect(tierModelFor(reseller("api"), "frontier")).toBe("claude-fable-5-2");
    expect(tierModelFor(reseller("unknown"), "frontier")).toBe("claude-fable-5-2");
  });

  it("follows a built-in default to the newest listed release of its family", () => {
    const newer = provider(
      "claudeAgent",
      "claudeAgent",
      [
        "claude-opus-5-5",
        "claude-fable-5-1",
        "claude-fable-5-2",
        "claude-fable-6",
        "claude-haiku-4-5-20251001",
      ],
      20,
    );
    expect(tierModelFor(newer, "frontier")).toBe("claude-fable-6");
    expect(tierModelFor(newer, "regular")).toBe("claude-opus-5-5");
    expect(tierModelFor(newer, "frontier", { claudeAgent: { frontier: "claude-fable-5-1" } })).toBe(
      "claude-fable-5-1",
    );
    expect(newestOfFamily(newer, "gpt-6-astra")).toBeUndefined();
    // A provider without its own entry (Copilot) still follows the Fable family.
    const borrowed = provider(
      "copilot",
      "acpRegistry",
      ["claude-opus-5.5", "claude-fable-5.1"],
      null,
    );
    expect(tierModelFor(borrowed, "frontier")).toBe("claude-fable-5.1");
    expect(newestOfFamily(muse, "muse-wonder-1.0")).toBe("muse-wonder-1.0");
  });

  it("prefers the person's choice for the instance, then for the driver", () => {
    expect(tierModelFor(codex, "regular", { codex: { regular: "gpt-6-luna" } })).toBe("gpt-6-luna");
    expect(
      tierModelFor(codex, "regular", {
        codex: { regular: "gpt-6-luna" },
        [codex.instanceId]: { regular: "gpt-6-astra" },
      }),
    ).toBe("gpt-6-astra");
  });

  it("falls back from frontier to regular and never returns an unlisted model", () => {
    const small = provider("codex-2", "codex", ["gpt-6.1-sol"], 0);
    expect(tierModelFor(small, "frontier")).toBe("gpt-6.1-sol");
    expect(tierModelFor(provider("codex-3", "codex", ["gpt-6-luna"], 0), "regular")).toBe(
      undefined,
    );
  });
});

describe("reviewerChain", () => {
  it("tries the preferred Review track before other model families", () => {
    expect(defaultReviewerChain({ providers, tier: "regular" })).toEqual([
      sel("copilot", "gemini-4-neon"),
      sel("codex", "gpt-6.1-sol"),
      sel("copilot", "gpt-6.1-sol"),
      sel("claudeAgent", "claude-opus-5-5"),
      sel("muse", "muse-wonder-1.0"),
    ]);
  });
});

describe("resolveReviewer", () => {
  it("keeps a saved first reviewer whose usage is unread ahead of a later one with room", () => {
    // Muse reports no percent; Sol on Codex has known room. The saved order wins.
    const unread: ServerProvider = {
      ...muse,
      usageLimits: {
        checkedAt: fresh,
        windows: [],
        unavailable: { reason: "probeFailed", message: "Usage could not be read." },
      },
    };
    const result = resolveReviewer({
      providers: [claude, codex, copilot, unread],
      author,
      reviewers: [sel("muse", "muse-wonder-full-1.0"), sel("codex", "gpt-6.1-sol")],
      tier: "regular",
      nowMs: now,
    });
    expect(result.reviewer).toEqual(sel("muse", "muse-wonder-full-1.0"));
    expect(result.skipped).toEqual([]);
  });

  describe("a stale usage reading", () => {
    const minutes = (n: number) => DateTime.formatIso(DateTime.makeUnsafe(now - n * 60_000));
    const reading = (used: number, ageMinutes: number, over: object = {}): ServerProvider => ({
      ...copilot,
      usageLimits: {
        checkedAt: minutes(ageMinutes),
        windows: [
          {
            id: "seven_day",
            kind: "weekly",
            label: "Weekly",
            usedPercent: used,
            resetsAt: "2026-12-01T00:00:00.000Z",
          },
        ],
        ...over,
      },
    });
    const pick = (neon: ServerProvider) =>
      resolveReviewer({
        providers: [claude, codex, neon],
        author,
        reviewers: [sel("copilot", "gemini-4-neon"), sel("codex", "gpt-6.1-sol")],
        tier: "regular",
        nowMs: now,
      });

    it("keeps the first reviewer when the reading showed room", () => {
      // Six minutes old: past the five-minute line, with most of the allowance left.
      const result = pick(reading(42, 6));
      expect(result.reviewer).toEqual(sel("copilot", "gemini-4-neon"));
      expect(result.skipped).toEqual([]);
      expect(staleUsageHadRoom(reading(42, 6), "gemini-4-neon", now)).toBe(true);
    });

    it("keeps it after a failed check that left the last bars", () => {
      const failed = reading(42, 6, { unavailable: { reason: "probeFailed" } });
      expect(pick(failed).reviewer).toEqual(sel("copilot", "gemini-4-neon"));
    });

    it("yields to a later reviewer when the reading was near full, old or overtaken by a refusal", () => {
      for (const neon of [
        reading(REVIEW_STALE_USAGE_ROOM_PERCENT, 6),
        reading(10, REVIEW_STALE_USAGE_MAX_AGE_MS / 60_000 + 1),
        reading(10, 6, { nativeDenialObservedAt: minutes(2) }),
      ]) {
        const result = pick(neon);
        expect(result.reviewer).toEqual(sel("codex", "gpt-6.1-sol"));
        expect(result.skipped).toEqual([
          { selection: sel("copilot", "gemini-4-neon"), reason: "unverified" },
        ]);
        expect(staleUsageHadRoom(neon, "gemini-4-neon", now)).toBe(false);
      }
    });

    it("does not take a spent window whose reset passed unread for room", () => {
      // The session bar hit 100% and its reset passed with no reading since;
      // the weekly bar alone would look like room.
      const spent: ServerProvider = {
        ...reading(30, 6),
        usageLimits: {
          checkedAt: minutes(6),
          windows: [
            {
              id: "five_hour",
              kind: "session",
              label: "Session",
              usedPercent: 100,
              resetsAt: minutes(1),
            },
            {
              id: "seven_day",
              kind: "weekly",
              label: "Weekly",
              usedPercent: 30,
              resetsAt: "2026-11-06T00:00:00.000Z",
            },
          ],
        },
      };
      expect(staleUsageHadRoom(spent, "gemini-4-neon", now)).toBe(false);
      expect(pick(spent).reviewer).toEqual(sel("codex", "gpt-6.1-sol"));
    });

    it("says nothing about a fresh reading or one with no bars", () => {
      expect(staleUsageHadRoom(reading(10, 1), "gemini-4-neon", now)).toBe(false);
      expect(staleUsageHadRoom(copilot, "gemini-4-neon", now)).toBe(false);
      expect(staleUsageHadRoom(undefined, "gemini-4-neon", now)).toBe(false);
    });
  });

  it("gives a reviewer's alternate on the same driver the entry's effort", () => {
    const second = provider("codex2", "codex", ["gpt-6.1-sol"], 5);
    const effortful = {
      ...sel("codex", "gpt-6.1-sol"),
      options: [{ id: "reasoningEffort", value: "xhigh" }],
    };
    expect(
      reviewerChain({
        providers: [codex, second, copilot],
        reviewers: [effortful],
        tier: "regular",
      }),
    ).toEqual([
      effortful,
      { ...sel("codex2", "gpt-6.1-sol"), options: effortful.options },
      sel("copilot", "gpt-6.1-sol"),
    ]);
  });

  it("keeps a reviewer's Ultracode and speed only where the model that runs offers them", () => {
    const listing = (
      id: string,
      driver: string,
      slug: string,
      optionDescriptors: ReadonlyArray<object>,
    ) =>
      provider(id, driver, [slug], 5, {
        models: [{ slug, name: slug, isCustom: false, capabilities: { optionDescriptors } }],
      } as Partial<ServerProvider>);
    const effort = { id: "effort", label: "Effort", type: "select", options: [{ id: "high" }] };
    const ultracode = { id: "ultracode", label: "Ultracode", type: "boolean" };
    const speed = (ids: ReadonlyArray<string>) => ({
      id: "serviceTier",
      label: "Speed",
      type: "select",
      options: ids.map((id) => ({ id, label: id })),
    });
    // One Claude account lists Opus with Ultracode, the other without it.
    const claude = listing("claudeAgent", "claudeAgent", "claude-opus-5-5", [effort, ultracode]);
    const claude2 = listing("claudeAgent_2", "claudeAgent", "claude-opus-5-5", [effort]);
    // One Codex account lists Ultrafast for Sol, the other only Standard.
    const fast = listing("codex", "codex", "gpt-6.1-sol", [speed(["default", "ultrafast"])]);
    const plain = listing("codex2", "codex", "gpt-6.1-sol", [speed(["default"])]);
    const high = { id: "effort", value: "high" };
    const opus = {
      ...sel("claudeAgent", "claude-opus-5-5"),
      options: [high, { id: "ultracode", value: true }],
    };
    const sol = {
      ...sel("codex", "gpt-6.1-sol"),
      options: [{ id: "serviceTier", value: "ultrafast" }],
    };
    const chain = reviewerChain({
      providers: [claude, claude2, fast, plain],
      reviewers: [opus, sol],
      tier: "regular",
    });
    expect(chain).toContainEqual(opus);
    expect(chain).toContainEqual({ ...sel("claudeAgent_2", "claude-opus-5-5"), options: [high] });
    expect(chain).toContainEqual(sol);
    const solOnPlain = chain.find((entry) => entry.instanceId === "codex2");
    expect(solOnPlain?.options?.some((option) => option.id === "serviceTier") ?? false).toBe(false);
    // A saved entry whose own account no longer offers Ultracode launches without it.
    expect(
      reviewerChain({
        providers: [claude2],
        reviewers: [{ ...opus, instanceId: claude2.instanceId }],
        tier: "regular",
      })[0]?.options,
    ).toEqual([high]);
  });

  it("falls through to Sol on Copilot when Codex is limited", () => {
    const result = resolveReviewer({
      providers,
      author,
      reviewers: [sel("codex", "gpt-6.1-sol"), sel("muse", "muse-wonder-1.0")],
      tier: "regular",
      nowMs: now,
      limitedInstanceIds: new Set(["codex"]),
    });
    // Copilot reports no usage, so a Muse with verified room is not preferred over it:
    // the order is the person's, and Copilot is ready.
    expect(result.reviewer).toEqual(sel("copilot", "gpt-6.1-sol"));
    expect(result.skipped).toEqual([{ selection: sel("codex", "gpt-6.1-sol"), reason: "limited" }]);
  });

  it("never reviews Claude work with Claude through Copilot", () => {
    const result = resolveReviewer({
      providers: [claude, copilot],
      author,
      reviewers: [sel("copilot", "claude-opus-5.5")],
      tier: "regular",
      nowMs: now,
    });
    expect(result.reviewer).toBe(null);
    expect(result.skipped).toEqual([
      { selection: sel("copilot", "claude-opus-5.5"), reason: "same-family" },
      { selection: sel("claudeAgent", "claude-opus-5-5"), reason: "same-family" },
    ]);
  });

  it("uses frontier models when asked and skips signed-out and excluded entries", () => {
    const result = resolveReviewer({
      providers: [claude, { ...codex, auth: { status: "unauthenticated" } }, muse],
      author,
      reviewers: [],
      tier: "frontier",
      excludedModels: [{ model: "muse-wonder-full-1.0" }],
      nowMs: now,
    });
    expect(result.reviewer).toBe(null);
    expect(result.skipped.map((skip) => skip.reason)).toEqual(
      expect.arrayContaining(["signed-out", "excluded", "same-family"]),
    );
  });

  it("passes over an agent of unknown billing unless the person listed it", () => {
    const unknown = {
      ...codex,
      models: codex.models.map((model) => ({ ...model, billing: "unknown" as const })),
    };
    const listed = sel("codex", "gpt-6.1-sol");
    const byDefault = resolveReviewer({
      providers: [claude, unknown, muse],
      author,
      reviewers: [],
      tier: "regular",
      nowMs: now,
    });
    expect(byDefault.reviewer).toEqual(sel("muse", "muse-wonder-1.0"));
    expect(byDefault.skipped).toContainEqual({
      selection: listed,
      reason: "unknown-billing",
    });
    const named = resolveReviewer({
      providers: [claude, unknown, muse],
      author,
      reviewers: [listed],
      tier: "regular",
      nowMs: now,
    });
    expect(named.reviewer).toEqual(listed);
  });

  it("never lets a model of no known family review itself on another provider", () => {
    const local = provider("local", "opencode", ["qwen3.6-35b"], 5);
    const mirror = provider("mirror", "acpRegistry", ["qwen3.6-35b"], 5);
    const result = resolveReviewer({
      providers: [local, mirror, codex],
      author: sel("local", "qwen3.6-35b"),
      reviewers: [sel("mirror", "qwen3.6-35b"), sel("codex", "gpt-6.1-sol")],
      tier: "regular",
      nowMs: now,
    });
    expect(result.authorFamily).toBe("other");
    expect(result.reviewer).toEqual(sel("codex", "gpt-6.1-sol"));
    // The mirror's entry brings the author's own instance in after it.
    expect(result.skipped).toEqual([
      { selection: sel("mirror", "qwen3.6-35b"), reason: "same-family" },
      { selection: sel("local", "qwen3.6-35b"), reason: "same-family" },
    ]);
  });
});

describe("reviewerOrderGroups", () => {
  it("keeps a listed model in its own place instead of as an earlier alternate", () => {
    const groups = reviewerOrderGroups({
      providers,
      reviewers: [
        sel("codex", "gpt-6.1-sol"),
        sel("copilot", "gpt-6.1-sol"),
        sel("claudeAgent", "claude-opus-5-5"),
      ],
      tier: "regular",
    });
    expect(
      groups.map((group) => [
        `${group.primary.instanceId}/${group.primary.model}`,
        group.alternates.map((step) => `${step.instanceId}/${step.model}`),
      ]),
    ).toEqual([
      ["codex/gpt-6.1-sol", []],
      ["copilot/gpt-6.1-sol", []],
      ["claudeAgent/claude-opus-5-5", ["copilot/claude-opus-5.5"]],
    ]);
  });
});

describe("the family rule with a saved reviewer order", () => {
  // Claude Opus 5.5 first, then Muse Wonder Full, GPT-6.1 Sol, Muse Wonder.
  const order = [
    sel("claudeAgent", "claude-opus-5-5"),
    sel("muse", "muse-wonder-full-1.0"),
    sel("codex", "gpt-6.1-sol"),
    sel("muse", "muse-wonder-1.0"),
  ];

  it("skips Claude Opus at #1 for work Fable did, on every source that serves it", () => {
    const result = resolveReviewer({
      providers,
      author: sel("claudeAgent", "claude-fable-5-1"),
      reviewers: order,
      tier: "regular",
      nowMs: now,
    });
    expect(result.authorFamily).toBe("claude");
    expect(result.reviewer).toEqual(sel("muse", "muse-wonder-full-1.0"));
    expect(result.skipped).toEqual([
      { selection: sel("claudeAgent", "claude-opus-5-5"), reason: "same-family" },
      { selection: sel("copilot", "claude-opus-5.5"), reason: "same-family" },
    ]);
  });

  it("lets another family on the author's own source review", () => {
    // Opus ran through Copilot; Sol through that same Copilot account still reviews.
    const result = resolveReviewer({
      providers: [claude, copilot],
      author: sel("copilot", "claude-opus-5.5"),
      reviewers: [sel("copilot", "gpt-6.1-sol")],
      tier: "regular",
      nowMs: now,
    });
    expect(result.reviewer).toEqual(sel("copilot", "gpt-6.1-sol"));
  });

  it("says who reviews each family's work", () => {
    const lines = describeReviewRule({
      providers,
      authors: [
        sel("claudeAgent", "claude-opus-5-5"),
        sel("claudeAgent", "claude-fable-5-1"),
        sel("codex", "gpt-6-astra"),
      ],
      reviewers: order,
      tier: "regular",
      nowMs: now,
    });
    expect(lines.map((line) => [line.family, line.authors, line.reviewer])).toEqual([
      ["claude", ["claude-opus-5-5", "claude-fable-5-1"], sel("muse", "muse-wonder-full-1.0")],
      ["openai", ["gpt-6-astra"], sel("claudeAgent", "claude-opus-5-5")],
    ]);
    expect(lines[0]?.sameFamily).toEqual([
      sel("claudeAgent", "claude-opus-5-5"),
      sel("copilot", "claude-opus-5.5"),
    ]);
    expect(lines[1]?.sameFamily).toEqual([]);
  });
});

describe("threadReviewState", () => {
  it("follows the project setting until the thread chooses", () => {
    for (const mode of [null, undefined]) {
      expect(threadReviewState(mode, { autoOnFeatureComplete: false })).toEqual({
        enabled: false,
        source: "settings",
      });
      expect(threadReviewState(mode, { autoOnFeatureComplete: true })).toEqual({
        enabled: true,
        source: "settings",
      });
    }
  });

  it("lets the thread's own choice win either way", () => {
    expect(threadReviewState("on", { autoOnFeatureComplete: false })).toEqual({
      enabled: true,
      source: "thread",
    });
    expect(threadReviewState("off", { autoOnFeatureComplete: true })).toEqual({
      enabled: false,
      source: "thread",
    });
  });
});
