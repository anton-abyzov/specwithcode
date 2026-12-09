import { describe, expect, it } from "@effect/vitest";
import { missingCommonOptions } from "@specweave-studio/shared/modelOptionCarry";

import { ACP_SESSION_MODE_OPTION_ID, acpProviderOptionDescriptors } from "./AcpSessionConfig.ts";

describe("acpProviderOptionDescriptors", () => {
  it("maps non-model select options and excludes model and collaboration categories", () => {
    const descriptors = acpProviderOptionDescriptors({
      configOptions: [
        {
          id: "model",
          name: "Model",
          category: "model",
          type: "select",
          currentValue: "gpt-5.6-sol",
          options: [{ value: "gpt-5.6-sol", name: "GPT-5.6-Sol" }],
        },
        {
          id: "collaboration_mode",
          name: "Collaboration mode",
          category: "collaboration_mode",
          type: "select",
          currentValue: "default",
          options: [
            { value: "default", name: "Default" },
            { value: "plan", name: "Plan" },
          ],
        },
        {
          id: "reasoning_effort",
          name: "Reasoning effort",
          category: "thought_level",
          type: "select",
          currentValue: "medium",
          options: [
            { value: "low", name: "Low" },
            { value: "medium", name: "Medium", description: "Balanced" },
          ],
        },
      ],
      modeState: undefined,
    });

    expect(descriptors).toEqual([
      {
        id: "reasoning_effort",
        label: "Reasoning effort",
        type: "select",
        options: [
          { id: "low", label: "Low" },
          { id: "medium", label: "Medium", description: "Balanced" },
        ],
        currentValue: "medium",
      },
    ]);
  });

  it("maps boolean session options", () => {
    const descriptors = acpProviderOptionDescriptors({
      configOptions: [
        {
          id: "fast_mode",
          name: "Fast mode",
          description: "Use lower-latency inference.",
          type: "boolean",
          currentValue: true,
        },
      ],
      modeState: undefined,
    });

    expect(descriptors).toEqual([
      {
        id: "fast_mode",
        label: "Fast mode",
        description: "Use lower-latency inference.",
        type: "boolean",
        currentValue: true,
      },
    ]);
  });

  it("flattens grouped select choices and drops empty or duplicate values", () => {
    const descriptors = acpProviderOptionDescriptors({
      configOptions: [
        {
          id: "sandbox",
          name: "Sandbox",
          type: "select",
          currentValue: "workspace",
          options: [
            {
              groupId: "standard",
              name: "Standard",
              options: [
                { value: "workspace", name: "Workspace" },
                { value: " ", name: "Blank" },
              ],
            },
            {
              groupId: "extra",
              name: "Extra",
              options: [
                { value: "workspace", name: "Duplicate" },
                { value: "full", name: "Full" },
              ],
            },
          ],
        },
      ],
      modeState: undefined,
    });

    expect(descriptors).toEqual([
      {
        id: "sandbox",
        label: "Sandbox",
        type: "select",
        options: [
          { id: "workspace", label: "Workspace" },
          { id: "full", label: "Full" },
        ],
        currentValue: "workspace",
      },
    ]);
  });

  it("synthesizes a mode descriptor for agents without a mode config option", () => {
    const descriptors = acpProviderOptionDescriptors({
      configOptions: [],
      modeState: {
        currentModeId: "safe",
        availableModes: [
          { id: "safe", name: "Safe" },
          { id: "yolo", name: "YOLO", description: "No approvals" },
        ],
      },
    });

    expect(descriptors).toEqual([
      {
        id: ACP_SESSION_MODE_OPTION_ID,
        label: "Mode",
        description: "Session mode advertised by the ACP agent.",
        type: "select",
        options: [
          { id: "safe", label: "Safe" },
          { id: "yolo", label: "YOLO", description: "No approvals" },
        ],
        currentValue: "safe",
      },
    ]);
  });

  it("suppresses the synthetic mode descriptor when modes duplicate a config option", () => {
    const descriptors = acpProviderOptionDescriptors({
      configOptions: [
        {
          id: "thinking",
          name: "Thinking",
          category: "thought_level",
          type: "select",
          currentValue: "medium",
          options: [
            { value: "off", name: "Thinking: off" },
            { value: "medium", name: "Thinking: medium" },
          ],
        },
      ],
      modeState: {
        currentModeId: "medium",
        availableModes: [
          { id: "off", name: "Thinking: off" },
          { id: "medium", name: "Thinking: medium" },
        ],
      },
    });

    expect(descriptors.map((descriptor) => descriptor.id)).toEqual(["thinking"]);
  });

  it("does not let an unrelated select option hide the session modes API", () => {
    const descriptors = acpProviderOptionDescriptors({
      configOptions: [
        {
          id: "unrelated",
          name: "Unrelated",
          type: "select",
          currentValue: "safe",
          options: [
            { value: "safe", name: "Safe" },
            { value: "yolo", name: "YOLO" },
          ],
        },
      ],
      modeState: {
        currentModeId: "safe",
        availableModes: [
          { id: "safe", name: "Safe" },
          { id: "yolo", name: "YOLO" },
        ],
      },
    });

    expect(descriptors.map((descriptor) => descriptor.id)).toEqual([
      "unrelated",
      ACP_SESSION_MODE_OPTION_ID,
    ]);
  });

  it("preserves canonical opaque option values and omits values the wire would mutate", () => {
    const exactValue = "value:with:opaque-markers";
    const descriptors = acpProviderOptionDescriptors({
      configOptions: [
        {
          id: "opaque",
          name: "Opaque",
          type: "select",
          currentValue: exactValue,
          options: [
            { value: exactValue, name: "Exact" },
            { value: " value with spaces ", name: "Would be trimmed" },
            { value: "x".repeat(257), name: "Too long" },
          ],
        },
      ],
      modeState: undefined,
    });

    expect(descriptors[0]).toMatchObject({
      id: "opaque",
      currentValue: exactValue,
      options: [{ id: exactValue, label: "Exact" }],
    });
  });

  it("suppresses the synthetic mode descriptor when a mode-category option exists", () => {
    const descriptors = acpProviderOptionDescriptors({
      configOptions: [
        {
          id: "mode",
          name: "Mode",
          category: "mode",
          type: "select",
          currentValue: "agent",
          options: [
            { value: "read-only", name: "Read-only" },
            { value: "agent", name: "Agent" },
          ],
        },
      ],
      modeState: {
        currentModeId: "agent",
        availableModes: [
          { id: "read-only", name: "Read-only" },
          { id: "agent", name: "Agent" },
          { id: "agent-full-access", name: "Agent (full access)" },
        ],
      },
    });

    expect(descriptors.map((descriptor) => descriptor.id)).toEqual(["mode"]);
  });

  // Pinned from live probes on December 5, 2026 (increment 1666 reports/):
  // GitHub Copilot CLI 1.0.121 and Gemini CLI 0.70.0 advertise no fast, speed
  // or service-tier option. Fast must never be faked with lower effort; when
  // Copilot ships one, this descriptor-driven mapping surfaces it unchanged.
  it("yields no fast descriptor for Copilot 1.0.121, which has none to offer", () => {
    const efforts = (choices: ReadonlyArray<string>) =>
      choices.map((value) => ({ value, name: value }));
    const copilot = (model: string, effortChoices: ReadonlyArray<string>) =>
      acpProviderOptionDescriptors({
        configOptions: [
          {
            id: "mode",
            name: "Mode",
            category: "mode",
            type: "select",
            currentValue: "agent",
            options: [
              { value: "agent", name: "Agent" },
              { value: "plan", name: "Plan" },
              { value: "autopilot", name: "Autopilot" },
            ],
          },
          {
            id: "model",
            name: "Model",
            category: "model",
            type: "select",
            currentValue: model,
            options: [{ value: model, name: model }],
          },
          {
            id: "reasoning_effort",
            name: "Reasoning Effort",
            category: "thought_level",
            type: "select",
            currentValue: "medium",
            options: efforts(effortChoices),
          },
          {
            id: "contextTier",
            name: "Context Size",
            type: "select",
            currentValue: "default",
            options: [
              { value: "default", name: "Default" },
              { value: "long_context", name: "Long context" },
            ],
          },
          {
            id: "allow_all",
            name: "Permissions",
            category: "permissions",
            type: "select",
            currentValue: "off",
            options: [
              { value: "off", name: "Off" },
              { value: "auto", name: "Auto" },
              { value: "on", name: "On" },
            ],
          },
        ],
        modeState: undefined,
      });

    for (const [descriptors, expected] of [
      [
        copilot("claude-opus-5.5", ["low", "medium", "high", "xhigh", "max"]),
        ["low", "medium", "high", "xhigh", "max"],
      ],
      [
        copilot("gemini-4-neon", ["low", "medium", "high", "xhigh"]),
        ["low", "medium", "high", "xhigh"],
      ],
    ] as const) {
      expect(descriptors.map((descriptor) => descriptor.id)).toEqual([
        "mode",
        "reasoning_effort",
        "contextTier",
      ]);
      const effort = descriptors.find((descriptor) => descriptor.id === "reasoning_effort");
      expect(effort?.type === "select" && effort.options.map((option) => option.id)).toEqual(
        expected,
      );
      expect(descriptors.some((descriptor) => descriptor.type === "boolean")).toBe(false);
      expect(missingCommonOptions(descriptors)).toContain("Fast mode");
      expect(missingCommonOptions(descriptors)).not.toContain("Effort");
    }
  });

  it("yields no fast descriptor for Gemini CLI, whose session has no config options", () => {
    const descriptors = acpProviderOptionDescriptors({
      configOptions: null,
      modeState: undefined,
    });
    expect(descriptors).toEqual([]);
    expect(missingCommonOptions(descriptors)).toEqual(["Effort", "Fast mode", "Ultracode"]);
  });
});
