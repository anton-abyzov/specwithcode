import { describe, expect, it } from "vite-plus/test";
import {
  ProviderInstanceId,
  ProviderDriverKind,
  type ProviderOptionDescriptor,
} from "@specweave-studio/contracts";
import { supportsCodexUltrafast } from "@specweave-studio/shared/codexSpeed";
import { getComposerProviderState } from "./composerProviderState";
import { COORDINATOR_RECOMMENDED_TRAITS } from "../../studio/shellModel";
import {
  buildTraitsTriggerDisplay,
  buildTraitsTriggerParts,
  traitsTriggerDescription,
  buildUnavailableModelOptionDescriptors,
  traitOptionBadges,
} from "./TraitsPicker";

function selectDescriptor(
  id: string,
  options: ReadonlyArray<{ id: string; label: string; isDefault?: boolean }>,
  currentValue: string,
): Extract<ProviderOptionDescriptor, { type: "select" }> {
  return { id, label: id, type: "select", options: [...options], currentValue };
}

function fastModeDescriptor(
  currentValue: boolean,
): Extract<ProviderOptionDescriptor, { type: "boolean" }> {
  return { id: "fastMode", label: "Fast Mode", type: "boolean", currentValue };
}

function serviceTierDescriptor(
  currentValue: "default" | "priority" | "ultrafast" | "flex",
): Extract<ProviderOptionDescriptor, { type: "select" }> {
  return {
    id: "serviceTier",
    label: "Service Tier",
    type: "select",
    options: [
      { id: "default", label: "Standard", isDefault: true },
      { id: "priority", label: "Fast" },
      { id: "ultrafast", label: "Ultrafast" },
      { id: "flex", label: "Flex" },
    ],
    currentValue,
  };
}

const EFFORT = selectDescriptor(
  "reasoningEffort",
  [
    { id: "high", label: "High" },
    { id: "max", label: "Max" },
  ],
  "high",
);
const CONTEXT_WINDOW = selectDescriptor(
  "contextWindow",
  [
    { id: "200k", label: "200k" },
    { id: "1m", label: "1M" },
  ],
  "1m",
);

const CODEX = ProviderDriverKind.make("codex");

function display(descriptors: ReadonlyArray<ProviderOptionDescriptor>) {
  return buildTraitsTriggerDisplay({
    provider: CODEX,
    descriptors,
    primarySelectDescriptorId: "reasoningEffort",
    ultrathinkPromptControlled: false,
  });
}

describe("buildTraitsTriggerDisplay", () => {
  it("omits fast mode from the label entirely when it is off", () => {
    expect(display([EFFORT, fastModeDescriptor(false), CONTEXT_WINDOW])).toEqual({
      label: "High · 1M",
    });
  });

  it("pairs fast mode with reasoning before the context window", () => {
    expect(display([EFFORT, fastModeDescriptor(true), CONTEXT_WINDOW])).toEqual({
      label: "High Fast · 1M",
    });
    expect(display([EFFORT, CONTEXT_WINDOW, fastModeDescriptor(true)])).toEqual({
      label: "High Fast · 1M",
    });
  });

  it.each(["reasoningEffort", "reasoning", "effort", "variant", "thinking"])(
    "pairs Fast with %s even when context is the primary select",
    (id) => {
      for (const speed of [fastModeDescriptor(true), serviceTierDescriptor("priority")]) {
        expect(
          buildTraitsTriggerDisplay({
            provider: CODEX,
            descriptors: [
              selectDescriptor("profile", [{ id: "balanced", label: "Balanced" }], "balanced"),
              CONTEXT_WINDOW,
              { ...EFFORT, id },
              speed,
            ],
            primarySelectDescriptorId: "profile",
            ultrathinkPromptControlled: false,
          }),
        ).toEqual({ label: "Balanced · 1M · High Fast" });
      }
      expect(
        buildTraitsTriggerDisplay({
          provider: CODEX,
          descriptors: [CONTEXT_WINDOW, { ...EFFORT, id }, serviceTierDescriptor("ultrafast")],
          primarySelectDescriptorId: CONTEXT_WINDOW.id,
          ultrathinkPromptControlled: false,
        }),
      ).toEqual({ label: "1M · High Ultrafast" });
    },
  );

  it("pairs Cursor Fast with reasoning rather than the thinking toggle", () => {
    expect(
      buildTraitsTriggerDisplay({
        provider: ProviderDriverKind.make("cursor"),
        descriptors: [
          { ...EFFORT, id: "reasoning" },
          fastModeDescriptor(true),
          { id: "thinking", label: "Thinking", type: "boolean", currentValue: true },
        ],
        primarySelectDescriptorId: "reasoning",
        ultrathinkPromptControlled: false,
      }),
    ).toEqual({ label: "High Fast · Thinking On" });
  });

  it.each([true, false])("keeps boolean thinking %s independent of Fast", (currentValue) => {
    const thinking = {
      id: "thinking",
      label: "Thinking",
      type: "boolean" as const,
      currentValue,
    };
    const label = `Thinking ${currentValue ? "On" : "Off"}`;
    expect(display([thinking, fastModeDescriptor(true)])).toEqual({ label: `${label} · Fast` });
    expect(display([thinking, { ...EFFORT, id: "reasoning" }, fastModeDescriptor(true)])).toEqual({
      label: `${label} · High Fast`,
    });
    expect(display([thinking, fastModeDescriptor(false)])).toEqual({ label });
  });

  it("keeps speed separate when there is no reasoning descriptor", () => {
    expect(display([CONTEXT_WINDOW, fastModeDescriptor(true)])).toEqual({ label: "1M · Fast" });
  });

  it.each(["Low", "Medium", "High", "Extra High", "Max", "Ultra"])(
    "preserves %s reasoning with Fast across harnesses",
    (label) => {
      for (const provider of ["codex", "claudeAgent", "cursor"]) {
        expect(
          buildTraitsTriggerDisplay({
            provider: ProviderDriverKind.make(provider),
            descriptors: [
              { ...EFFORT, options: [{ id: "effort", label }], currentValue: "effort" },
              fastModeDescriptor(true),
            ],
            primarySelectDescriptorId: EFFORT.id,
            ultrathinkPromptControlled: false,
          }),
        ).toEqual({ label: `${label} Fast` });
      }
    },
  );

  it("treats Codex standard and fast service tiers as fast mode states", () => {
    expect(display([EFFORT, serviceTierDescriptor("default")])).toEqual({ label: "High" });
    expect(display([EFFORT, serviceTierDescriptor("priority")])).toEqual({ label: "High Fast" });
  });

  it("does not send a stale Ultrafast selection for Astra or a managed sign-in", () => {
    const sol = serviceTierDescriptor("default");
    const astra = { ...sol, options: sol.options.filter(({ id }) => id !== "ultrafast") };
    expect(supportsCodexUltrafast([sol])).toBe(true);
    expect(supportsCodexUltrafast([astra])).toBe(false);
    expect(supportsCodexUltrafast([EFFORT])).toBe(false);
    const send = (model: string, descriptors: ReadonlyArray<ProviderOptionDescriptor>) =>
      getComposerProviderState({
        provider: CODEX,
        model,
        models: [
          {
            slug: model,
            name: model,
            isCustom: false,
            capabilities: { optionDescriptors: descriptors },
          },
        ],
        modelOptions: [{ id: "serviceTier", value: "ultrafast" }],
        planModeEnabled: true,
      }).modelOptionsForDispatch;
    expect(send("gpt-6.2-sol", [EFFORT, sol])).toEqual([{ id: "serviceTier", value: "ultrafast" }]);
    expect(send("gpt-6.2-astra", [EFFORT, astra])).toEqual([
      { id: "serviceTier", value: "default" },
    ]);
    expect(send("gpt-6.2-sol", [EFFORT])).toBeUndefined();
  });

  it("never dispatches a speed a managed sign-in lists only as unavailable", () => {
    const dispatch = getComposerProviderState({
      provider: CODEX,
      model: "gpt-6.2-sol",
      models: [
        {
          slug: "gpt-6.2-sol",
          name: "GPT-6.2-Sol",
          isCustom: false,
          capabilities: {
            optionDescriptors: [EFFORT],
            unavailableSpeed: {
              options: serviceTierDescriptor("default").options,
              reason: "Standard only on this sign-in.",
              fix: "Use the Codex CLI sign-in.",
            },
          },
        },
      ],
      modelOptions: [{ id: "serviceTier", value: "ultrafast" }],
      planModeEnabled: true,
    }).modelOptionsForDispatch;
    expect(dispatch?.some(({ id }) => id === "serviceTier") ?? false).toBe(false);
  });

  it("keeps Codex Ultrafast distinct from Fast", () => {
    expect(display([EFFORT, serviceTierDescriptor("ultrafast")])).toEqual({
      label: "High Ultrafast",
    });
  });

  it("uses Ultrafast without requiring a Fast tier", () => {
    const descriptor = serviceTierDescriptor("ultrafast");
    expect(
      display([
        EFFORT,
        { ...descriptor, options: descriptor.options.filter(({ id }) => id !== "priority") },
      ]),
    ).toEqual({ label: "High Ultrafast" });
  });

  it("keeps other Codex service tiers in the label", () => {
    expect(display([EFFORT, serviceTierDescriptor("flex")])).toEqual({ label: "High · Flex" });
  });

  it("keeps Standard as text for models without speed tiers", () => {
    const descriptor = serviceTierDescriptor("default");
    const nonSpeedDescriptor = {
      ...descriptor,
      options: descriptor.options.filter(({ id }) => id === "default" || id === "flex"),
    };
    expect(display([EFFORT, nonSpeedDescriptor])).toEqual({ label: "High · Standard" });
    expect(display([nonSpeedDescriptor])).toEqual({ label: "Standard" });
  });

  it("keeps the Codex service tier readable when it is the only trait", () => {
    expect(display([serviceTierDescriptor("default")])).toEqual({ label: "Standard" });
    expect(display([serviceTierDescriptor("priority")])).toEqual({ label: "Fast" });
  });

  it("keeps Ultrafast readable when it is the only trait", () => {
    expect(display([serviceTierDescriptor("ultrafast")])).toEqual({ label: "Ultrafast" });
  });

  it("keeps non-fastMode booleans as text labels", () => {
    const thinking: Extract<ProviderOptionDescriptor, { type: "boolean" }> = {
      id: "thinking",
      label: "Thinking",
      type: "boolean",
      currentValue: true,
    };
    expect(display([EFFORT, thinking])).toEqual({ label: "High · Thinking On" });
  });

  it("falls back to a text label when fast mode is the only trait", () => {
    expect(display([fastModeDescriptor(true)])).toEqual({ label: "Fast" });
    expect(display([fastModeDescriptor(false)])).toEqual({ label: "Normal" });
  });

  it("does not add Fast to a model without a speed option", () => {
    expect(display([EFFORT, CONTEXT_WINDOW])).toEqual({ label: "High · 1M" });
  });

  it("stays blank when descriptors resolve to no label and there is no fast mode", () => {
    // A select with neither a currentValue nor an isDefault option yields no
    // label. Without a fastMode descriptor present that must stay blank rather
    // than falling through to a bogus "Normal".
    const unresolved: Extract<ProviderOptionDescriptor, { type: "select" }> = {
      id: "effort",
      label: "effort",
      type: "select",
      options: [
        { id: "low", label: "Low" },
        { id: "high", label: "High" },
      ],
    };
    expect(display([unresolved])).toEqual({ label: "" });
  });

  it("still renders prompt-controlled ultrathink with Fast", () => {
    expect(
      buildTraitsTriggerDisplay({
        provider: CODEX,
        descriptors: [EFFORT, fastModeDescriptor(true)],
        primarySelectDescriptorId: "reasoningEffort",
        ultrathinkPromptControlled: true,
      }),
    ).toEqual({ label: "Ultrathink Fast" });
  });
});

describe("buildUnavailableModelOptionDescriptors", () => {
  it("shows only saved values without inventing alternatives", () => {
    expect(
      buildUnavailableModelOptionDescriptors([
        { id: "variant", value: "max" },
        { id: "agent", value: "build" },
        { id: "fastMode", value: true },
      ]),
    ).toEqual([
      {
        id: "variant",
        label: "Reasoning",
        type: "select",
        options: [{ id: "max", label: "max" }],
        currentValue: "max",
      },
      {
        id: "agent",
        label: "Agent",
        type: "select",
        options: [{ id: "build", label: "build" }],
        currentValue: "build",
      },
      {
        id: "fastMode",
        label: "Fast Mode",
        type: "boolean",
        currentValue: true,
      },
    ]);
  });
});

it("shows Unknown until a matching provider report provides Default", () => {
  const selection = {
    instanceId: ProviderInstanceId.make("opencode"),
    model: "ling",
    options: [],
  };
  const input = {
    provider: ProviderDriverKind.make("opencode"),
    descriptors: [
      selectDescriptor(
        "variant",
        [
          { id: "none", label: "None" },
          { id: "thinking", label: "Thinking" },
        ],
        "",
      ),
    ],
    primarySelectDescriptorId: "variant",
    ultrathinkPromptControlled: false,
    modelSelection: selection,
  };
  expect(buildTraitsTriggerDisplay(input).label).toBe("Unknown");
  expect(
    buildTraitsTriggerDisplay({
      ...input,
      reportedModelSelection: { ...selection, options: [{ id: "variant", value: "default" }] },
    }).label,
  ).toBe("Default");
});

describe("traitOptionBadges", () => {
  it("marks Medium as recommended for a coordinator beside the provider default", () => {
    expect(
      traitOptionBadges(
        "effort",
        { id: "medium", isDefault: true },
        COORDINATOR_RECOMMENDED_TRAITS,
      ),
    ).toEqual(["Default", "Recommended"]);
    expect(
      traitOptionBadges("reasoningEffort", { id: "medium" }, COORDINATOR_RECOMMENDED_TRAITS),
    ).toEqual(["Recommended"]);
    expect(
      traitOptionBadges("effort", { id: "high", isDefault: true }, COORDINATOR_RECOMMENDED_TRAITS),
    ).toEqual(["Default"]);
  });

  it("recommends nothing for a worker picker", () => {
    expect(traitOptionBadges("effort", { id: "medium", isDefault: true }, undefined)).toEqual([
      "Default",
    ]);
    expect(traitOptionBadges("effort", { id: "medium" }, undefined)).toEqual([]);
  });
});

describe("buildTraitsTriggerParts", () => {
  const CLAUDE = ProviderDriverKind.make("claudeAgent");
  const CLAUDE_EFFORT = selectDescriptor(
    "effort",
    [
      { id: "low", label: "Low" },
      { id: "medium", label: "Medium", isDefault: true },
      { id: "high", label: "High" },
      { id: "xhigh", label: "Extra High" },
      { id: "max", label: "Max" },
      { id: "ultracode", label: "Ultracode" },
      { id: "ultrathink", label: "Ultrathink" },
    ],
    "high",
  );
  const thinking = (currentValue: boolean): ProviderOptionDescriptor => ({
    id: "thinking",
    label: "Thinking",
    type: "boolean",
    currentValue,
  });
  const parts = (
    descriptors: ReadonlyArray<ProviderOptionDescriptor>,
    ultrathinkPromptControlled = false,
  ) =>
    buildTraitsTriggerParts({
      provider: CLAUDE,
      descriptors,
      primarySelectDescriptorId: "contextWindow",
      ultrathinkPromptControlled,
    });

  it("labels the effort and summarizes context, thinking and speed", () => {
    expect(
      parts([CONTEXT_WINDOW, CLAUDE_EFFORT, thinking(true), fastModeDescriptor(true)]),
    ).toMatchObject({
      effort: { value: "high", label: "High" },
      details: "1M · Thinking",
      speed: { icon: "fast", label: "Fast mode" },
    });
    expect(
      parts([CONTEXT_WINDOW, CLAUDE_EFFORT, thinking(false), fastModeDescriptor(false)]),
    ).toMatchObject({ details: "1M · No thinking", speed: null });
  });

  it("capitalizes a level whose provider label is its raw id", () => {
    const copilotEffort = selectDescriptor(
      "reasoning_effort",
      [
        { id: "low", label: "low" },
        { id: "medium", label: "medium" },
      ],
      "medium",
    );
    expect(parts([copilotEffort]).effort).toEqual({ value: "medium", label: "Medium" });
  });

  it("names the Ultracode toggle beside the effort, not as one", () => {
    const toggle = (currentValue?: boolean): ProviderOptionDescriptor => ({
      id: "ultracode",
      label: "Ultracode",
      type: "boolean",
      ...(currentValue === undefined ? {} : { currentValue }),
    });
    const medium = { ...CLAUDE_EFFORT, currentValue: "medium" };
    const on = parts([medium, CONTEXT_WINDOW, toggle(true)]);
    expect(on).toMatchObject({
      effort: { value: "medium", label: "Medium" },
      details: "1M",
      ultracode: true,
    });
    expect(on.label).toBe("Medium · 1M · Ultracode");
    expect(traitsTriggerDescription(on)).toBe("Medium effort · Ultracode · 1M");
    for (const off of [toggle(false), toggle()]) {
      const result = parts([medium, CONTEXT_WINDOW, off]);
      expect(result).toMatchObject({ details: "1M", ultracode: false });
      expect(result.label).toBe("Medium · 1M");
    }
  });

  it("names Ultracode as the effort", () => {
    expect(parts([{ ...CLAUDE_EFFORT, currentValue: "ultracode" }, CONTEXT_WINDOW]).effort).toEqual(
      { value: "ultracode", label: "Ultracode" },
    );
  });

  it("shows Ultrathink while the prompt asks for it", () => {
    const result = buildTraitsTriggerParts({
      provider: CLAUDE,
      descriptors: [CLAUDE_EFFORT, CONTEXT_WINDOW],
      primarySelectDescriptorId: "effort",
      ultrathinkPromptControlled: true,
    });
    expect(result.effort).toEqual({ value: "ultrathink", label: "Ultrathink" });
    expect(result.details).toBe("1M");
  });

  it("drops the standard Codex tier and keeps a faster one", () => {
    const codex = (tier: "default" | "priority") =>
      buildTraitsTriggerParts({
        provider: CODEX,
        descriptors: [EFFORT, serviceTierDescriptor(tier)],
        primarySelectDescriptorId: "reasoningEffort",
        ultrathinkPromptControlled: false,
      });
    expect(codex("default")).toMatchObject({
      effort: { label: "High" },
      details: "",
      speed: null,
    });
    expect(codex("priority")).toMatchObject({
      effort: { label: "High" },
      details: "",
      speed: { icon: "fast", label: "Fast service tier" },
    });
    expect(traitsTriggerDescription(codex("priority"))).toBe("High effort · Fast service tier");
    expect(traitsTriggerDescription(codex("default"))).toBe("High effort");
  });

  it("draws Ultrafast with its own bolt and names it", () => {
    const parts = buildTraitsTriggerParts({
      provider: CODEX,
      descriptors: [EFFORT, serviceTierDescriptor("ultrafast")],
      primarySelectDescriptorId: "reasoningEffort",
      ultrathinkPromptControlled: false,
    });
    expect(parts.speed).toEqual({ icon: "ultrafast", label: "Ultrafast service tier" });
    expect(traitsTriggerDescription(parts)).toBe("High effort · Ultrafast service tier");
  });

  it("falls back to the plain label without an effort setting", () => {
    expect(parts([CONTEXT_WINDOW, fastModeDescriptor(true)])).toEqual({
      label: "1M · Fast",
      effort: null,
      details: "",
      speed: { icon: "fast", label: "Fast mode" },
      ultracode: false,
    });
  });
});
