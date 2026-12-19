import {
  DEFAULT_SERVER_SETTINGS,
  type ModelSelection,
  type ProjectId,
  ProviderDriverKind,
  ProviderInstanceId,
  type ServerProvider,
  type ServerSettings,
} from "@specweave-studio/contracts";
import { describe, expect, it } from "vite-plus/test";

import { newerReleaseOffers, planChangesSomething, planModelReplacement } from "./modelReplace.ts";

function provider(
  id: string,
  driver: string,
  models: ReadonlyArray<string | ServerProvider["models"][number]>,
  over: Partial<ServerProvider> = {},
): ServerProvider {
  return {
    instanceId: ProviderInstanceId.make(id),
    driver: ProviderDriverKind.make(driver),
    enabled: true,
    installed: true,
    status: "ready",
    auth: { status: "authenticated" },
    checkedAt: "2026-11-28T10:00:00.000Z",
    version: null,
    models: models.map((model) =>
      typeof model === "string"
        ? { slug: model, name: model, isCustom: false, capabilities: null }
        : model,
    ),
    slashCommands: [],
    skills: [],
    ...over,
  };
}

const sel = (
  instanceId: string,
  model: string,
  options?: ModelSelection["options"],
): ModelSelection => ({
  instanceId: ProviderInstanceId.make(instanceId),
  model,
  ...(options === undefined ? {} : { options }),
});

const effort = (value: string) => [{ id: "reasoningEffort", value }];
const SOL_61 = { slug: "gpt-6.1-sol", name: "GPT-6.1 Sol" };
const SOL_62 = { slug: "gpt-6.2-sol", name: "GPT-6.2 Sol" };

const codex = provider("codex", "codex", [
  { slug: "gpt-6.2-sol", name: "GPT-6.2 Sol", isCustom: false, capabilities: null },
  { slug: "gpt-6.1-sol", name: "GPT-6.1 Sol", isCustom: false, capabilities: null },
  { slug: "gpt-6-luna", name: "GPT-6 Luna", isCustom: false, capabilities: null },
]);
const claude = provider("claudeAgent", "claudeAgent", ["claude-opus-5-5", "claude-sonnet-5-5"]);
const muse = provider("muse", "muse", ["muse-wonder-full-1.0"]);
const providers = [codex, claude, muse];

function settings(over: {
  routine?: ModelSelection[];
  complex?: ModelSelection[];
  reviewers?: ModelSelection[];
  projects?: ServerSettings["projectSettingsOverrides"];
}) {
  return {
    modelLanes: { routine: over.routine ?? [], complex: over.complex ?? [] },
    adversarialReview: {
      ...DEFAULT_SERVER_SETTINGS.adversarialReview,
      reviewers: over.reviewers ?? [],
    },
    projectSettingsOverrides: over.projects ?? {},
  };
}

const opusSel = () => sel("claudeAgent", "claude-opus-5-5");
const project = "aed6d625-728f-47fa-a2be-fca0b276b965" as ProjectId;

describe("planModelReplacement", () => {
  it("replaces the model in place on every saved track and keeps source and effort (AC-01)", () => {
    const plan = planModelReplacement({
      settings: settings({
        routine: [
          sel("claudeAgent", "claude-opus-5-5"),
          sel("codex", "gpt-6.1-sol", effort("high")),
        ],
        reviewers: [
          sel("muse", "muse-wonder-full-1.0"),
          sel("codex", "gpt-6.1-sol", effort("xhigh")),
        ],
      }),
      providers,
      from: SOL_61,
      to: SOL_62,
    });
    expect(plan.machine.routine).toEqual([
      sel("claudeAgent", "claude-opus-5-5"),
      sel("codex", "gpt-6.2-sol", effort("high")),
    ]);
    expect(plan.machine.reviewers).toEqual([
      sel("muse", "muse-wonder-full-1.0"),
      sel("codex", "gpt-6.2-sol", effort("xhigh")),
    ]);
    expect(plan.machine.complex).toBeUndefined();
    expect(plan.rows.map((row) => [row.track, row.position, row.note])).toEqual([
      ["daily", 2, "newer-release"],
      ["review", 2, "newer-release"],
    ]);
    expect(plan.skipped).toEqual([]);
    expect(planChangesSomething(plan)).toBe(true);
  });

  it("rewrites only the lists a project override stores, and keeps its other keys (AC-01)", () => {
    const plan = planModelReplacement({
      settings: settings({
        projects: {
          [project]: {
            modelLanes: { routine: [sel("codex", "gpt-6.1-sol", effort("medium"))] },
            adversarialReview: { reviewers: [] },
            responseStyle: "concise",
          },
        } as ServerSettings["projectSettingsOverrides"],
      }),
      providers,
      from: SOL_61,
      to: SOL_62,
    });
    expect(plan.machine).toEqual({});
    expect(plan.projects).toEqual([
      {
        projectId: project,
        modelLanes: { routine: [sel("codex", "gpt-6.2-sol", effort("medium"))] },
      },
    ]);
    expect(plan.rows[0]?.owner).toEqual({ kind: "project", projectId: project });
  });

  it("matches the model by identity on any source", () => {
    const copilot = provider(
      "copilot",
      "acpRegistry",
      [
        { slug: "gpt-6.1-sol", name: "GPT-6.1 Sol", isCustom: false, capabilities: null },
        { slug: "gpt-6.2-sol", name: "GPT-6.2 Sol", isCustom: false, capabilities: null },
      ],
      { iconUrl: "https://cdn.agentclientprotocol.com/registry/v1/latest/github-copilot-cli.svg" },
    );
    const plan = planModelReplacement({
      settings: settings({ complex: [sel("copilot", "gpt-6.1-sol")] }),
      providers: [...providers, copilot],
      from: { slug: "gpt-6.1-sol" },
      to: { slug: "gpt-6.2-sol" },
    });
    expect(plan.machine.complex).toEqual([sel("copilot", "gpt-6.2-sol")]);
  });

  it("skips a row whose source here does not list the new model, with the reason (AC-02)", () => {
    const oldCodex = provider("codex", "codex", ["gpt-6.1-sol"]);
    const plan = planModelReplacement({
      settings: settings({ routine: [sel("codex", "gpt-6.1-sol")] }),
      providers: [oldCodex, claude],
      from: SOL_61,
      to: SOL_62,
    });
    expect(plan.machine).toEqual({});
    expect(plan.skipped.map((row) => [row.track, row.position, row.reason])).toEqual([
      ["daily", 1, "not-listed"],
    ]);
    expect(planChangesSomething(plan)).toBe(false);
  });

  it("skips a row whose source is gone or off here", () => {
    const plan = planModelReplacement({
      settings: settings({ routine: [sel("codex", "gpt-6.1-sol")] }),
      providers: [{ ...codex, enabled: false }],
      from: SOL_61,
      to: SOL_62,
    });
    expect(plan.skipped[0]?.reason).toBe("no-source");
  });

  it("never consents to a release billed per token (AC-02)", () => {
    const paid = provider("codex", "codex", [
      { slug: "gpt-6.1-sol", name: "GPT-6.1 Sol", isCustom: false, capabilities: null },
      {
        slug: "gpt-6.2-sol",
        name: "GPT-6.2 Sol",
        isCustom: false,
        capabilities: null,
        billing: "api",
      },
    ]);
    const plan = planModelReplacement({
      settings: settings({ routine: [sel("codex", "gpt-6.1-sol")] }),
      providers: [paid],
      from: SOL_61,
      to: SOL_62,
    });
    expect(plan.skipped[0]?.reason).toBe("per-token");
    expect(plan.machine).toEqual({});
  });

  it("allows a free model on Complex, and refuses it on Review or before a paid one on Daily", () => {
    const plan = planModelReplacement({
      settings: settings({
        routine: [sel("codex", "gpt-6.1-sol"), sel("claudeAgent", "claude-opus-5-5")],
        complex: [sel("codex", "gpt-6.1-sol")],
        reviewers: [sel("codex", "gpt-6.1-sol")],
      }),
      providers,
      from: SOL_61,
      to: { slug: "gpt-6-luna", name: "GPT-6 Luna" },
    });
    expect(plan.skipped.map((row) => [row.track, row.reason])).toEqual([
      ["daily", "free-not-last"],
      ["review", "free-in-hard-track"],
    ]);
    expect(plan.machine).toEqual({ complex: [sel("codex", "gpt-6-luna")] });
  });

  it("holds a model that reports no billing on a source whose models report it", () => {
    // Pi lists plan models with their billing beside custom OpenRouter entries without one.
    const pi = provider("pi", "pi", [
      {
        slug: "gpt-6.1-sol",
        name: "GPT-6.1 Sol",
        isCustom: false,
        capabilities: null,
        billing: "subscription",
      },
      { slug: "openrouter/gpt-6.2-sol", name: "GPT-6.2 Sol", isCustom: true, capabilities: null },
    ]);
    const plan = planModelReplacement({
      settings: settings({ routine: [sel("pi", "gpt-6.1-sol")] }),
      providers: [pi],
      from: SOL_61,
      to: SOL_62,
    });
    expect(plan.skipped[0]?.reason).toBe("unknown-billing");
    expect(plan.machine).toEqual({});
    expect(
      newerReleaseOffers({
        settings: settings({ routine: [sel("pi", "gpt-6.1-sol")] }),
        providers: [pi],
      }),
    ).toEqual([]);
  });

  it("holds a model the person added, even before the source reports any billing", () => {
    const pi = provider("pi", "pi", [
      { slug: "gpt-6.1-sol", name: "GPT-6.1 Sol", isCustom: false, capabilities: null },
      { slug: "openrouter/gpt-6.2-sol", name: "GPT-6.2 Sol", isCustom: true, capabilities: null },
    ]);
    const plan = planModelReplacement({
      settings: settings({ routine: [sel("pi", "gpt-6.1-sol")] }),
      providers: [pi],
      from: SOL_61,
      to: SOL_62,
    });
    expect(plan.skipped[0]?.reason).toBe("unknown-billing");
  });

  it("keeps another source's selector of the same name", () => {
    const cursor = provider("cursor", "cursor", ["auto", "gpt-6.2-sol"]);
    const copilot = provider("copilot", "copilot", ["auto", "gpt-6.2-sol"]);
    const plan = planModelReplacement({
      settings: settings({ routine: [sel("cursor", "auto"), sel("copilot", "gpt-6.2-sol")] }),
      providers: [cursor, copilot],
      from: SOL_62,
      to: { slug: "auto", name: "Auto" },
    });
    expect(plan.machine.routine).toEqual([sel("cursor", "auto"), sel("copilot", "auto")]);
  });

  it("matches a model without a version number by its exact slug", () => {
    const cursor = provider("cursor", "cursor", ["auto", "gpt-6.2-sol"]);
    const plan = planModelReplacement({
      settings: settings({ routine: [sel("cursor", "auto")] }),
      providers: [cursor],
      from: { slug: "auto", name: "Auto" },
      to: SOL_62,
    });
    expect(plan.machine.routine).toEqual([sel("cursor", "gpt-6.2-sol")]);
  });

  it("checks that a free model is last on the Daily list as it ends up", () => {
    const plan = planModelReplacement({
      settings: settings({
        routine: [
          sel("codex", "gpt-6.2-sol"),
          sel("gone", "gpt-6-luna"),
          sel("codex", "gpt-6-luna"),
        ],
      }),
      providers,
      from: { slug: "gpt-6-luna", name: "GPT-6 Luna" },
      to: SOL_62,
    });
    expect(plan.machine.routine).toEqual([sel("codex", "gpt-6.2-sol"), sel("gone", "gpt-6-luna")]);
    expect(plan.skipped.map((row) => row.reason)).toEqual(["no-source"]);
  });

  it("never saves a built-in track and reports it (AC-02)", () => {
    const plan = planModelReplacement({
      settings: settings({ routine: [sel("codex", "gpt-6.1-sol")] }),
      providers,
      from: SOL_61,
      to: SOL_62,
    });
    expect(plan.machine.complex).toBeUndefined();
    expect(plan.machine.reviewers).toBeUndefined();
    // Daily is saved; Review's built-in order runs GPT-6.2 Sol by itself.
    expect(plan.builtIn).toEqual(["review"]);
  });

  it("keeps one copy when the new model is already on the track (AC-03)", () => {
    const later = planModelReplacement({
      settings: settings({
        routine: [
          sel("codex", "gpt-6.1-sol", effort("high")),
          sel("claudeAgent", "claude-opus-5-5"),
          sel("codex", "gpt-6.2-sol", effort("low")),
        ],
      }),
      providers,
      from: SOL_61,
      to: SOL_62,
    });
    expect(later.machine.routine).toEqual([
      sel("codex", "gpt-6.2-sol", effort("high")),
      sel("claudeAgent", "claude-opus-5-5"),
    ]);
    expect(later.rows.map((row) => [row.position, row.note, row.after === null])).toEqual([
      [1, "newer-release", false],
      [3, "duplicate-removed", true],
    ]);

    const earlier = planModelReplacement({
      settings: settings({
        routine: [sel("codex", "gpt-6.2-sol", effort("low")), sel("codex", "gpt-6.1-sol")],
      }),
      providers,
      from: SOL_61,
      to: SOL_62,
    });
    expect(earlier.machine.routine).toEqual([sel("codex", "gpt-6.2-sol", effort("low"))]);
    expect(earlier.rows.map((row) => [row.position, row.note])).toEqual([[2, "merged"]]);
  });

  it("removes only copies of the new model, never other entries", () => {
    const plan = planModelReplacement({
      settings: settings({
        routine: [opusSel(), opusSel(), sel("codex", "gpt-6.1-sol")],
      }),
      providers,
      from: SOL_61,
      to: SOL_62,
    });
    expect(plan.machine.routine).toEqual([opusSel(), opusSel(), sel("codex", "gpt-6.2-sol")]);
  });

  it("drops Ultracode where the new model does not offer it", () => {
    const ultracode = {
      optionDescriptors: [{ id: "ultracode", label: "Ultracode", type: "boolean" as const }],
    };
    const claudes = provider("claudeAgent", "claudeAgent", [
      {
        slug: "claude-opus-5-5",
        name: "Claude Opus 5.5",
        isCustom: false,
        capabilities: ultracode,
      },
      { slug: "claude-sonnet-5-5", name: "Claude Sonnet 5.5", isCustom: false, capabilities: null },
    ]);
    const on = [
      { id: "effort", value: "high" },
      { id: "ultracode", value: true },
    ];
    const plan = planModelReplacement({
      settings: settings({ complex: [sel("claudeAgent", "claude-opus-5-5", on)] }),
      providers: [claudes],
      from: { slug: "claude-opus-5-5" },
      to: { slug: "claude-sonnet-5-5" },
    });
    expect(plan.machine.complex).toEqual([
      sel("claudeAgent", "claude-sonnet-5-5", [{ id: "effort", value: "high" }]),
    ]);
  });

  it("changes nothing when both models are the same", () => {
    const plan = planModelReplacement({
      settings: settings({ routine: [sel("codex", "gpt-6.1-sol")] }),
      providers,
      from: SOL_61,
      to: SOL_61,
    });
    expect(planChangesSomething(plan)).toBe(false);
    expect(plan.rows).toEqual([]);
  });

  it("is idempotent: a second run finds nothing to change", () => {
    const first = planModelReplacement({
      settings: settings({ routine: [sel("codex", "gpt-6.1-sol")] }),
      providers,
      from: SOL_61,
      to: SOL_62,
    });
    const second = planModelReplacement({
      settings: settings({ routine: [...first.machine.routine!] }),
      providers,
      from: SOL_61,
      to: SOL_62,
    });
    expect(planChangesSomething(second)).toBe(false);
  });
});

describe("newerReleaseOffers", () => {
  it("offers the newer same-billing release once per old model, counting rows (AC-06)", () => {
    const offers = newerReleaseOffers({
      settings: settings({
        routine: [sel("codex", "gpt-6.1-sol")],
        reviewers: [sel("codex", "gpt-6.1-sol"), sel("codex", "gpt-6.2-sol")],
        projects: {
          [project]: { modelLanes: { complex: [sel("codex", "gpt-6.1-sol")] } },
        } as ServerSettings["projectSettingsOverrides"],
      }),
      providers,
    });
    expect(offers).toEqual([{ from: SOL_61, to: SOL_62, rows: 3 }]);
  });

  it("offers nothing when Replace could change no row, as on a disabled source (AC-06)", () => {
    const off = provider("codex", "codex", ["gpt-6.2-sol", "gpt-6.1-sol"], { enabled: false });
    expect(
      newerReleaseOffers({
        settings: settings({ routine: [sel("codex", "gpt-6.1-sol")] }),
        providers: [off],
      }),
    ).toEqual([]);
  });

  it("never offers a release that costs money (AC-06)", () => {
    const paid = provider("codex", "codex", [
      { slug: "gpt-6.1-sol", name: "GPT-6.1 Sol", isCustom: false, capabilities: null },
      {
        slug: "gpt-6.2-sol",
        name: "GPT-6.2 Sol",
        isCustom: false,
        capabilities: null,
        billing: "api",
      },
    ]);
    expect(
      newerReleaseOffers({
        settings: settings({ routine: [sel("codex", "gpt-6.1-sol")] }),
        providers: [paid],
      }),
    ).toEqual([]);
  });
});

describe("an emptied Complex track (1934)", () => {
  it("is not a built-in track, and nothing is written to it", () => {
    const emptied = settings({});
    const plan = planModelReplacement({
      settings: { ...emptied, modelLanes: { ...emptied.modelLanes, complexEmpty: true } },
      providers,
      from: { slug: "claude-fable-5-2" },
      to: { slug: "claude-fable-5-3" },
    });
    expect(plan.builtIn).not.toContain("complex");
    expect(plan.machine.complex).toBeUndefined();
    // Left built-in, Complex runs Fable: the plan names it.
    expect(
      planModelReplacement({
        settings: emptied,
        providers,
        from: { slug: "claude-fable-5-2" },
        to: { slug: "claude-fable-5-3" },
      }).builtIn,
    ).toContain("complex");
  });
});
