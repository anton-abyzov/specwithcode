const mocks = vi.hoisted(() => ({ writeMode: "per-key" as "per-key" | "entry" | null }));
vi.mock("../../../hooks/useSettings", () => ({
  useEnvironmentSettings: () => ({ projectSettingsOverrides: {} }),
  useProjectOverrideWriteMode: () => mocks.writeMode,
}));
vi.mock("../../../state/environments", () => ({
  useEnvironments: () => ({ environments: [{ environmentId: "env-1" }] }),
}));
vi.mock("../../../state/use-atom-command", () => ({
  useAtomCommand: () => vi.fn(),
}));
import { ProviderInstanceId, type TaskRoutingDecision } from "@specweave-studio/contracts";
import type { ReactNode } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vite-plus/test";

// The popover renders its content inline here, so the markup holds both faces.
vi.mock("../../ui/popover", () => ({
  Popover: ({ children }: { children: ReactNode }) => <div>{children}</div>,
  PopoverTrigger: ({ children, ...props }: { children: ReactNode }) => (
    <button {...props}>{children}</button>
  ),
  PopoverPopup: ({ children }: { children: ReactNode }) => <div>{children}</div>,
}));

import { feedbackPreference, RoutingDecisionChip } from "./RoutingDecisionChip";

const claude = ProviderInstanceId.make("claudeAgent");
const decision: TaskRoutingDecision = {
  taskClass: "translation",
  confidence: "high",
  moved: true,
  tier: "standard",
  selection: { instanceId: claude, model: "claude-sonnet-5-5" },
  baseline: { instanceId: claude, model: "claude-opus-5-5" },
  escalation: { instanceId: claude, model: "claude-opus-5-5" },
  billing: "subscription",
  reason: "Translation fits Standard: Claude Sonnet 5.5 on Claude Code instead of Claude Opus 5.5.",
  signals: ["translate"],
  decidedAt: "2026-10-20T20:00:00.000Z",
};

describe("RoutingDecisionChip", () => {

  it("keeps project feedback disabled until the machine's settings load", () => {
    const feedbackButtons = (html: string) =>
      [...html.matchAll(/<button[^>]*>(Prefer|Avoid) this model<\/button>/g)].map((match) =>
        /\sdisabled=""/.test(match[0]),
      );
    const render = () =>
      renderToStaticMarkup(
        <RoutingDecisionChip routing={decision} entries={undefined} projectId={"proj-1" as any} />,
      );
    expect(feedbackButtons(render())).toEqual([false, false]);
    mocks.writeMode = null;
    try {
      expect(feedbackButtons(render())).toEqual([true, true]);
    } finally {
      mocks.writeMode = "per-key";
    }
  });

  it("records Prefer this model as the person's own rule", () => {
    const now = new Date("2026-10-25T00:00:00.000Z");
    expect(feedbackPreference(decision, "prefer", now)).toMatchObject({
      action: { kind: "prefer", model: decision.selection },
      recordedBy: "person",
      createdAt: "2026-10-25T00:00:00.000Z",
    });
  });
});
