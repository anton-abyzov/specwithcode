import { describe, expect, it } from "vite-plus/test";

import { providerReadinessSteps } from "./ProviderReadinessSteps.logic";

const states = (provider: Parameters<typeof providerReadinessSteps>[0]) =>
  providerReadinessSteps(provider).map((step) => `${step.label}:${step.state}:${step.detail}`);

describe("provider readiness steps", () => {
  it("shows Gemini CLI on m1: installed, sign-in needed, models waiting", () => {
    expect(
      states({
        installed: true,
        version: "0.72.0",
        status: "warning",
        auth: { status: "unauthenticated" },
        models: [{ slug: "default", name: "Default", isCustom: false }] as never,
      }),
    ).toEqual([
      "Installed:done:v0.72.0",
      "Sign in:action:Action needed",
      "Models ready:waiting:After sign-in",
    ]);
  });

  it("is all done once models are listed", () => {
    expect(
      states({
        installed: true,
        version: "0.72.0",
        status: "ready",
        auth: { status: "unknown" },
        models: [{ slug: "gemini-4-neon", name: "Gemini 4 Neon", isCustom: false }] as never,
      }),
    ).toEqual(["Installed:done:v0.72.0", "Sign in:done:Done", "Models ready:done:1 model"]);
  });

  it("asks to install first", () => {
    expect(states(undefined)[0]).toBe("Installed:action:Action needed");
  });
});
