import { describe, expect, it } from "vite-plus/test";
import type { EnvironmentThreadShell } from "@specweave-studio/client-runtime/state/shell";

import {
  pickCoordinatorFallbackShell,
  sameCoordinatorFallbackShell,
} from "./coordinatorFallbackShell";

const coordinator = {
  id: "coordinator",
  providerInstanceId: "codex",
  modelSelection: { instanceId: "codex", model: "gpt-5", options: { effort: "high" } },
  runtime: { status: "running", lastErrorClass: null },
  title: "Coordinator",
} as unknown as EnvironmentThreadShell;

describe("coordinator fallback shell", () => {
  it("keeps the value across a streamed update and follows a fallback-relevant change", () => {
    const before = pickCoordinatorFallbackShell(coordinator);
    const streamed = {
      ...coordinator,
      title: "Coordinator streaming",
      modelSelection: { ...coordinator.modelSelection },
    } as EnvironmentThreadShell;
    expect(sameCoordinatorFallbackShell(before, pickCoordinatorFallbackShell(streamed))).toBe(true);

    const limited = {
      ...coordinator,
      runtime: { status: "failed", lastErrorClass: "usage_limit" },
    } as unknown as EnvironmentThreadShell;
    expect(sameCoordinatorFallbackShell(before, pickCoordinatorFallbackShell(limited))).toBe(false);
    const moved = {
      ...coordinator,
      modelSelection: { ...coordinator.modelSelection, model: "gpt-5-mini" },
    } as EnvironmentThreadShell;
    expect(sameCoordinatorFallbackShell(before, pickCoordinatorFallbackShell(moved))).toBe(false);
  });
});
