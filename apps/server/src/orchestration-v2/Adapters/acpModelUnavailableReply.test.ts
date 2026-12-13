import { describe, expect, it } from "@effect/vitest";

import {
  modelUnavailableReplyModel,
  modelUnavailableTurnFailure,
} from "./acpModelUnavailableReply.ts";

const turn = (assistantText: ReadonlyArray<string>, overrides: Record<string, unknown> = {}) => ({
  messageText: "Run Round 8 review",
  continuation: false,
  didWork: false,
  assistantText,
  ...overrides,
});

describe("modelUnavailableReplyModel", () => {
  it("reads Copilot's reply with and without its prefixes", () => {
    expect(
      modelUnavailableReplyModel(
        'Error: Execution failed: Model "gemini-4-neon" is not available.',
      ),
    ).toBe("gemini-4-neon");
    expect(modelUnavailableReplyModel('Model "claude-fable-5" is not available')).toBe(
      "claude-fable-5",
    );
  });

  it("ignores other text", () => {
    expect(modelUnavailableReplyModel("The model is not available in this region.")).toBeNull();
    expect(
      modelUnavailableReplyModel('I checked: Model "x" is not available. Then I continued.'),
    ).toBeNull();
  });
});

describe("modelUnavailableTurnFailure", () => {
  it("fails a turn whose whole reply is the notice, naming the model and where to look", () => {
    const failure = modelUnavailableTurnFailure(
      turn(['Error: Execution failed: Model "gemini-4-neon" is not available.', ""]),
    );
    expect(failure?.class).toBe("provider_error");
    expect(failure?.code).toBe("model_unavailable");
    expect(failure?.message).toContain("gemini-4-neon is not available to the account");
    expect(failure?.message).toContain("Settings > Providers");
  });

  it("leaves turns that worked, continuations and slash commands alone", () => {
    const reply = ['Model "gemini-4-neon" is not available.'];
    expect(modelUnavailableTurnFailure(turn(reply, { didWork: true }))).toBeNull();
    expect(modelUnavailableTurnFailure(turn(reply, { continuation: true }))).toBeNull();
    expect(modelUnavailableTurnFailure(turn(reply, { messageText: "/model" }))).toBeNull();
  });
});
