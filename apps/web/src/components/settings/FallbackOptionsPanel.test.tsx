import {
  ProviderDriverKind,
  ProviderInstanceId,
  type ServerProvider,
} from "@specweave-studio/contracts";
import { describeFallbackOptions } from "@specweave-studio/shared/fallbackOptions";
import { act } from "react";
import { create } from "react-test-renderer";
import { describe, expect, it, vi } from "vite-plus/test";

import {
  FallbackOptionsPanel,
  fallbackOptionAccessLabel,
  fallbackOptionStatusLabel,
} from "./FallbackOptionsPanel";
import { layoutFallbackFamily } from "./fallbackOptionsLayout";

const now = Date.parse("2026-10-24T12:00:00.000Z");

function provider(
  id: string,
  driver: string,
  name: string,
  used: number | null,
  models: ReadonlyArray<readonly [string, string]>,
): ServerProvider {
  return {
    instanceId: ProviderInstanceId.make(id),
    driver: ProviderDriverKind.make(driver),
    displayName: name,
    enabled: true,
    installed: true,
    status: "ready",
    auth: { status: "authenticated" },
    checkedAt: new Date(now).toISOString(),
    version: null,
    models: models.map(([slug, label]) => ({
      slug,
      name: label,
      isCustom: false,
      capabilities: null,
    })),
    slashCommands: [],
    skills: [],
    ...(used === null
      ? {}
      : {
          usageLimits: {
            checkedAt: new Date(now).toISOString(),
            windows: [
              {
                id: "five_hour",
                kind: "session" as const,
                label: "Session",
                usedPercent: used,
                resetsAt: "2026-10-24T15:00:00.000Z",
              },
            ],
          },
        }),
  };
}

const groups = describeFallbackOptions({
  providers: [
    provider("codex", "codex", "Codex", 40, [["gpt-6.1-sol", "GPT-6.1 Sol"]]),
    provider("grok", "grok", "Grok", 5, [["grok-4.7", "Grok 4.7"]]),
  ],
  rule: {
    providerLimitFallbackModelSelection: null,
    providerLimitExcludedModels: [{ model: "grok-4.7" }],
  },
  nowMs: now,
  belowPercent: 95,
});

const familyTriggers = (renderer: ReturnType<typeof create>) =>
  renderer.root.findAll(
    (node) => node.type === "button" && typeof node.props["aria-expanded"] === "boolean",
  );

function openFamilies(renderer: ReturnType<typeof create>) {
  for (const trigger of familyTriggers(renderer))
    if (!trigger.props["aria-expanded"])
      act(() => trigger.props.onClick?.({ preventDefault() {} }));
}

// The Claude subscription as a real machine lists it: current lines first, then older versions.
const claudeModels: ReadonlyArray<readonly [string, string]> = [
  ["claude-opus-5-5", "Claude Opus 5.5"],
  ["claude-fable-5-1", "Claude Fable 5.1"],
  ["claude-sonnet-5-5", "Claude Sonnet 5.5"],
  ["claude-haiku-5-5", "Claude Haiku 5.5"],
  ["claude-fable-5", "Claude Fable 5"],
  ["claude-opus-5", "Claude Opus 5"],
  ["claude-opus-4-8", "Claude Opus 4.8"],
  ["claude-opus-4-7", "Claude Opus 4.7"],
  ["claude-opus-4-6", "Claude Opus 4.6"],
  ["claude-opus-4-5", "Claude Opus 4.5"],
  ["claude-sonnet-5", "Claude Sonnet 5"],
  ["claude-haiku-4-5", "Claude Haiku 4.5"],
];

function claudeFamily(rule: Partial<Parameters<typeof describeFallbackOptions>[0]["rule"]> = {}) {
  const copilot = provider("copilot", "acpRegistry", "GitHub Copilot", null, [
    ["claude-opus-5.5", "Claude Opus 5.5"],
  ]);
  return describeFallbackOptions({
    providers: [
      provider("claudeAgent", "claudeAgent", "Claude", 49, claudeModels),
      { ...copilot, models: copilot.models.map((model) => ({ ...model, isCustom: true })) },
    ],
    rule: { providerLimitFallbackModelSelection: null, ...rule },
    nowMs: now,
    belowPercent: 95,
  }).find((group) => group.family === "claude")!;
}

const names = (options: ReadonlyArray<{ readonly modelName: string }>) =>
  options.map((option) => option.modelName);

describe("fallbackOptionsLayout", () => {

  it("folds older versions of a line and keeps every current line in sight", () => {
    const [claude, copilot] = layoutFallbackFamily(claudeFamily());
    expect(names(claude!.shown)).toEqual([
      "Claude Opus 5.5",
      "Claude Fable 5.1",
      "Claude Sonnet 5.5",
      "Claude Haiku 5.5",
    ]);
    expect(names(claude!.older)).toEqual([
      "Claude Fable 5",
      "Claude Opus 5",
      "Claude Opus 4.8",
      "Claude Opus 4.7",
      "Claude Opus 4.6",
      "Claude Opus 4.5",
      "Claude Sonnet 5",
      "Claude Haiku 4.5",
    ]);
    expect(names(copilot!.shown)).toEqual(["Claude Opus 5.5"]);
    expect(copilot!.older).toEqual([]);
  });

  it("never folds an excluded or ordered model away", () => {
    const [claude] = layoutFallbackFamily(
      claudeFamily({
        providerLimitExcludedModels: [{ model: "claude-opus-4-5" }],
        providerLimitFallbackModels: [
          { instanceId: ProviderInstanceId.make("claudeAgent"), model: "claude-opus-4-8" },
        ],
      }),
    );
    expect(names(claude!.shown)).toContain("Claude Opus 4.5");
    expect(names(claude!.shown)).toContain("Claude Opus 4.8");
    expect(names(claude!.older)).not.toContain("Claude Opus 4.5");
  });

});

describe("FallbackOptionsPanel", () => {

  it("calls a reading older than the freshness window the last one, not current room", () => {
    const [stale] = describeFallbackOptions({
      providers: [provider("codex", "codex", "Codex", 22, [["gpt-6.1-sol", "GPT-6.1 Sol"]])],
      rule: { providerLimitFallbackModelSelection: null },
      nowMs: now + 60 * 60_000,
      belowPercent: 95,
    })[0]!.options;
    expect(stale!.status).toBe("unverified");
    expect(`${fallbackOptionStatusLabel(stale!)} · ${fallbackOptionAccessLabel(stale!)}`).toBe(
      "Signed in, no recent usage reading · Last read 22% used",
    );
    const grok = groups.find((group) => group.family === "xai")!.options[0]!;
    expect(fallbackOptionStatusLabel(grok)).toBe("Excluded from automatic fallback");
  });

  it("provides an exclusion control for a listed custom model", () => {
    const custom = provider("copilot", "acpRegistry", "Copilot", null, [
      ["claude-opus-5.5", "Custom Opus 5.5"],
    ]);
    const customGroups = describeFallbackOptions({
      providers: [
        { ...custom, models: custom.models.map((model) => ({ ...model, isCustom: true })) },
      ],
      rule: { providerLimitFallbackModelSelection: null },
      nowMs: now,
    });
    const onToggleExcluded = vi.fn();
    let renderer!: ReturnType<typeof create>;
    act(() => {
      renderer = create(
        <FallbackOptionsPanel groups={customGroups} onToggleExcluded={onToggleExcluded} />,
      );
    });
    const button = renderer.root.find(
      (node) => node.type === "button" && node.props["aria-label"] === "Exclude Custom Opus 5.5",
    );
    act(() => button.props.onClick());
    expect(onToggleExcluded).toHaveBeenCalledWith("claude-opus-5.5");
    act(() => renderer.unmount());
  });

  it("toggles a model's exclusion from its row", () => {
    const onToggleExcluded = vi.fn();
    let renderer!: ReturnType<typeof create>;
    act(() => {
      renderer = create(
        <FallbackOptionsPanel groups={groups} onToggleExcluded={onToggleExcluded} />,
      );
    });
    openFamilies(renderer);
    const buttons = renderer.root.findAll(
      (node) => node.type === "button" && typeof node.props["aria-label"] === "string",
    );
    const labels = buttons.map((button) => button.props["aria-label"]);
    expect(labels).toEqual(["Exclude GPT-6.1 Sol", "Include Grok 4.7"]);
    act(() => buttons[1]!.props.onClick());
    expect(onToggleExcluded).toHaveBeenCalledWith("grok-4.7");
    const text = JSON.stringify(renderer.toJSON());
    expect(text).toContain("GitHub Actions minutes");
  });

});
