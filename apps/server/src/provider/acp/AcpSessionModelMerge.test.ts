import { AcpRegistrySettings, ProviderInstanceId } from "@specweave-studio/contracts";
import { describe, expect, it } from "vite-plus/test";
import * as Schema from "effect/Schema";

import {
  applyAcpRegistryLiveConfiguration,
  buildCheckedAcpRegistrySnapshot,
  COPILOT_NO_MODELS_MESSAGE,
} from "../Drivers/AcpRegistryDriver.ts";

const decodeSettings = Schema.decodeSync(AcpRegistrySettings);
const settings = { customModels: [], agentId: "github-copilot-cli" };

function probedCopilot(models: ReadonlyArray<string>) {
  return buildCheckedAcpRegistrySnapshot({
    instanceId: ProviderInstanceId.make("acpRegistry_github_copilot_2"),
    displayName: "GH Enterprise",
    accentColor: undefined,
    continuationKey: "acpRegistry:instance:acpRegistry_github_copilot_2",
    settings: decodeSettings({ agentId: "github-copilot-cli" }),
    checkedAt: "2026-12-04T14:00:00.000Z",
    inspection: {
      status: "ready",
      agentId: "github-copilot-cli",
      version: "1.0.119",
      distribution: "npx",
    },
    probe: {
      probe: {
        instanceId: ProviderInstanceId.make("acpRegistry_github_copilot_2"),
        ready: true,
        icon: null,
        authMethods: [],
        models: models.map((id) => ({ id, name: id, description: null })),
        currentModelId: models[0] ?? null,
        configOptions: [],
        sessionManagement: {
          canList: false,
          canLoad: false,
          canResume: false,
          canLogout: false,
          canDelete: false,
          canConfigureProviders: false,
        },
      },
      slashCommands: [],
      skills: [],
    },
  });
}

const session = (models: ReadonlyArray<string>, currentModelId: string | null = null) => ({
  models: models.map((id) => ({ id, name: id, description: null })),
  currentModelId,
  configOptions: [],
});
const slugs = (provider: { readonly models: ReadonlyArray<{ readonly slug: string }> }) =>
  provider.models.map((model) => model.slug);

describe("an existing thread's session and the provider's live catalog", () => {
  it("shows a model added to the provider's catalog after an old thread's session opened", () => {
    // The old thread opened its session before Gemini 4 Neon existed.
    const oldSession = session(["auto", "claude-opus-5.5"], "claude-opus-5.5");
    const before = applyAcpRegistryLiveConfiguration(
      probedCopilot(["auto", "claude-opus-5.5"]),
      oldSession,
      settings,
    );
    expect(slugs(before)).not.toContain("gemini-4-neon");

    // The next probe lists Neon; the old session's narrower list still applies on top.
    const after = applyAcpRegistryLiveConfiguration(
      probedCopilot(["auto", "claude-opus-5.5", "gemini-4-neon"]),
      oldSession,
      settings,
    );
    expect(slugs(after)).toEqual(["auto", "claude-opus-5.5", "gemini-4-neon"]);
    // One default: the session's current model.
    expect(after.models.filter((model) => model.isDefault).map((model) => model.slug)).toEqual([
      "claude-opus-5.5",
    ]);
  });

  it("keeps the catalog when a session at a usage limit lists no models", () => {
    const limited = applyAcpRegistryLiveConfiguration(
      probedCopilot(["auto", "gemini-4-neon"]),
      session([]),
      settings,
    );
    expect(slugs(limited)).toEqual(["auto", "gemini-4-neon"]);
    expect(limited.noModelsReason).toBeUndefined();
  });

  it("drops a model the provider removed at the next probe, even with an old session open", () => {
    const oldSession = session(["auto", "retired-model"], "retired-model");
    const before = applyAcpRegistryLiveConfiguration(
      probedCopilot(["auto", "retired-model"]),
      oldSession,
      settings,
    );
    expect(slugs(before)).toEqual(["auto", "retired-model"]);
    // The fresh probe no longer lists it; the old session must not bring it back.
    const after = applyAcpRegistryLiveConfiguration(probedCopilot(["auto"]), oldSession, settings);
    expect(slugs(after)).toEqual(["auto"]);
    expect(after.models.filter((model) => model.isDefault).map((model) => model.slug)).toEqual([
      "auto",
    ]);
  });

  it("keeps the catalog's default when the session names no current model", () => {
    const merged = applyAcpRegistryLiveConfiguration(
      probedCopilot(["auto", "gemini-4-neon"]),
      session(["auto", "gemini-4-neon"], null),
      settings,
    );
    expect(merged.models.filter((model) => model.isDefault).map((model) => model.slug)).toEqual([
      "auto",
    ]);
  });

  it("still says why when neither the probe nor the session lists a model", () => {
    const empty = applyAcpRegistryLiveConfiguration(probedCopilot([]), session([]), settings);
    expect(slugs(empty)).toEqual(["default"]);
    expect(empty.noModelsReason).toBe(COPILOT_NO_MODELS_MESSAGE);
  });
});
