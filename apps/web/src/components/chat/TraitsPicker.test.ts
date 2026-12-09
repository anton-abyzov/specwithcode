import { describe, expect, it } from "vite-plus/test";
import {
  ProviderInstanceId,
  ProviderDriverKind,
  type ProviderOptionDescriptor,
} from "@specweave-studio/contracts";
import { supportsCodexUltrafast } from "@specweave-studio/shared/codexSpeed";
import { getComposerProviderState } from "./composerProviderState";
import {
  buildTraitsTriggerDisplay,
  buildTraitsTriggerParts,
  traitsTriggerDescription,
  buildUnavailableModelOptionDescriptors,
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

  it("keeps speed separate when there is no reasoning descriptor", () => {
    expect(display([CONTEXT_WINDOW, fastModeDescriptor(true)])).toEqual({ label: "1M · Fast" });
  });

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
});
