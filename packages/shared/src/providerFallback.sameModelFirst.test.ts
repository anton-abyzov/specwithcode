import * as DateTime from "effect/DateTime";
import {
  ProviderDriverKind,
  ProviderInstanceId,
  type ServerProvider,
} from "@specweave-studio/contracts";
import { describe, expect, it } from "vite-plus/test";

import { fallbackSelectionKey, resolveProviderFallback } from "./providerFallback.ts";

// 1684: Fable 5.2 on Grok Build (a Cursor account) stops on its limit while
// Claude Code, signed in again, runs the same model with room. A fallback list
// of other models is no reason to leave the model: the same model on a source
// whose usage read shows room goes first, unless the list is the whole chain.
const now = Date.parse("2026-12-06T06:36:00.000Z");
const FABLE = "claude-fable-5-2";

function source(
  id: string,
  driver: string,
  used: number | null,
  slug: string,
  name = slug,
): ServerProvider {
  return {
    instanceId: ProviderInstanceId.make(id),
    driver: ProviderDriverKind.make(driver),
    enabled: true,
    installed: true,
    status: "ready",
    auth: { status: "authenticated" },
    checkedAt: DateTime.formatIso(DateTime.makeUnsafe(now)),
    version: null,
    models: [{ slug, name, isCustom: false, isDefault: true, capabilities: null }],
    slashCommands: [],
    skills: [],
    ...(used === null
      ? {}
      : {
          usageLimits: {
            checkedAt: DateTime.formatIso(DateTime.makeUnsafe(now)),
            windows: [
              {
                id: "weekly",
                kind: "weekly" as const,
                label: "Weekly",
                usedPercent: used,
                resetsAt: "2026-12-12T14:00:00.000Z",
              },
            ],
          },
        }),
  };
}

const grok = source("grok", "grok", 100, FABLE, "Claude Fable 5.2");
const claude = (used: number | null) =>
  source("claudeAgent", "claudeAgent", used, FABLE, "Claude Fable 5.2");
const codex = source("codex", "codex", 20, "gpt-6.2-sol");
const sol = { instanceId: codex.instanceId, model: "gpt-6.2-sol" };
const fableOnClaude = { instanceId: ProviderInstanceId.make("claudeAgent"), model: FABLE };
const rule = {
  providerLimitAction: "switch" as const,
  providerLimitSwitchAtPercent: 95,
  providerLimitFallbackModelSelection: null,
  providerLimitFallbackModels: [sol],
  defaultModelSelection: null,
};

const fallback = (
  home: ServerProvider,
  overrides: Partial<Parameters<typeof resolveProviderFallback>[0]> = {},
) =>
  resolveProviderFallback({
    providers: [grok, home, codex],
    currentInstanceId: grok.instanceId,
    currentModel: FABLE,
    rule: rule as never,
    nowMs: now,
    limitedInstanceIds: new Set([grok.instanceId]),
    ...overrides,
  } as Parameters<typeof resolveProviderFallback>[0]);

describe("the same model elsewhere before a written list (1684)", () => {
  it("keeps the model on a source whose usage read shows room", () => {
    expect(fallback(claude(1))).toMatchObject(fableOnClaude);
  });

  it("takes the list when the other source of the model is spent", () => {
    expect(fallback(claude(100))).toMatchObject(sol);
  });

  it("takes the list before a source that reports no usage", () => {
    expect(fallback(claude(null))).toMatchObject(sol);
  });

  it("takes the list while the other source is held or was tried for this stop", () => {
    expect(
      fallback(claude(1), {
        excludedSelections: new Set([fallbackSelectionKey(fableOnClaude)]),
      }),
    ).toMatchObject(sol);
    expect(
      fallback(claude(1), {
        limitedInstanceIds: new Set([grok.instanceId, fableOnClaude.instanceId]),
      }),
    ).toMatchObject(sol);
  });

  it("leaves the list the whole chain under 'Only these models'", () => {
    expect(
      fallback(claude(1), {
        rule: { ...rule, providerLimitFallbackListOnly: true } as never,
      }),
    ).toMatchObject(sol);
  });

  it("still follows the sources the person ranked", () => {
    expect(
      fallback(claude(1), {
        rule: { ...rule, defaultModelProviders: [codex.instanceId] } as never,
      }),
    ).toMatchObject(sol);
  });
});
