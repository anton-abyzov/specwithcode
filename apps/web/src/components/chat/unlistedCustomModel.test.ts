import { ProviderDriverKind } from "@specweave-studio/contracts";
import { describe, expect, it } from "vite-plus/test";
import { isUnlistedCustomModel, noModelsReason } from "./unlistedCustomModel";

const acp = ProviderDriverKind.make("acpRegistry");
const listed = (slug: string) => ({ slug, isCustom: false });
const custom = (slug: string) => ({ slug, isCustom: true });

describe("isUnlistedCustomModel", () => {
  it("marks a hand-added model on an agent that lists only Auto", () => {
    const models = [listed("auto"), custom("claude-opus-5.5"), listed("default")];
    expect(isUnlistedCustomModel({ driverKind: acp, models }, models[1])).toBe(true);
  });

  it("leaves the agent's own models alone", () => {
    const models = [listed("auto"), listed("claude-opus-5.5"), custom("my-model")];
    expect(isUnlistedCustomModel({ driverKind: acp, models }, models[0])).toBe(false);
    expect(isUnlistedCustomModel({ driverKind: acp, models }, models[1])).toBe(false);
  });

  it("says nothing before the agent has been probed", () => {
    const models = [listed("default"), custom("claude-opus-5.5")];
    expect(isUnlistedCustomModel({ driverKind: acp, models }, models[1])).toBe(false);
  });

  it("covers ACP registry agents only", () => {
    const models = [listed("claude-opus-5-5"), custom("claude-next")];
    const driverKind = ProviderDriverKind.make("claudeAgent");
    expect(isUnlistedCustomModel({ driverKind, models }, models[1])).toBe(false);
  });

  it("is false without a provider or a model", () => {
    expect(isUnlistedCustomModel(undefined, custom("x"))).toBe(false);
    expect(isUnlistedCustomModel({ driverKind: acp, models: [] }, undefined)).toBe(false);
  });
});

describe("noModelsReason", () => {
  const provider = {
    driver: ProviderDriverKind.make("acpRegistry"),
    status: "ready",
    message: "Copilot sent no models.",
    models: [{ slug: "default", isCustom: false }],
  };
  it("gives the reason only while a ready agent offers nothing but Default", () => {
    expect(noModelsReason(provider)).toBe("Copilot sent no models.");
    expect(noModelsReason({ ...provider, message: undefined })).toBeNull();
    expect(noModelsReason({ ...provider, status: "warning" })).toBeNull();
    expect(noModelsReason({ ...provider, models: [{ slug: "auto", isCustom: false }] })).toBeNull();
  });
});
