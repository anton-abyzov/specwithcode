import { beforeEach, describe, expect, it } from "vite-plus/test";

import {
  clearNarrowTurns,
  isProviderContinuationMessage,
  noteTurnPolicy,
  turnStartedNarrow,
} from "./narrowTurns.ts";

describe("narrowTurns (1687 AC-06)", () => {
  beforeEach(() => clearNarrowTurns());

  it("trusts only a run recorded as started without a shell", () => {
    expect(turnStartedNarrow("thread-a", "run-1")).toBe(false);
    noteTurnPolicy("thread-a", "run-1", true);
    expect(turnStartedNarrow("thread-a", "run-1")).toBe(true);
    expect(turnStartedNarrow("thread-a", "run-2")).toBe(false);
    expect(turnStartedNarrow("thread-b", "run-1")).toBe(false);
    expect(turnStartedNarrow("thread-a", null)).toBe(false);
  });

  it("is not narrow between resolving the policy and the provider accepting the turn", () => {
    // Resolution notes false; only a successful start notes the real policy.
    noteTurnPolicy("thread-a", "run-1", false);
    expect(turnStartedNarrow("thread-a", "run-1")).toBe(false);
    noteTurnPolicy("thread-a", "run-1", true);
    expect(turnStartedNarrow("thread-a", "run-1")).toBe(true);
  });

  it("treats a provider wake as a continuation and a person's message as a new turn", () => {
    expect(isProviderContinuationMessage({ createdBy: "agent", creationSource: "provider" })).toBe(
      true,
    );
    expect(isProviderContinuationMessage({ createdBy: "user", creationSource: "web" })).toBe(false);
    expect(isProviderContinuationMessage({ createdBy: "agent", creationSource: "mcp" })).toBe(
      false,
    );
  });
});
