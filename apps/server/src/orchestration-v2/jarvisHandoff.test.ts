import { describe, expect, it } from "vite-plus/test";
import { guideRequest, guideStep } from "./jarvisHandoff.ts";

const person = (text: string) => ({
  id: "message-1",
  role: "user",
  createdBy: "user",
  creationSource: "web",
  text,
});
const request = person("Where exactly, and what to enter? Just show me.");
const setup =
  "On Work Mac, in Chrome:\n1. In Site settings, enter the Site name.\n2. On the Integrations tab select Calendar.";

describe("handoff to Jarvis Guide", () => {
  it("resolves a short follow-up only against a recent manual handoff", () => {
    const intent = guideRequest(request);
    expect(guideStep(intent, setup, false)).toBe("first");
    expect(guideStep(intent, "Here is the code diff.", false)).toBeNull();
    expect(guideStep(guideRequest(person("Show me where to click in Chrome")), "", false)).toBe(
      "first",
    );
    expect(guideStep(guideRequest(person("Next")), setup, false)).toBeNull();
    expect(guideStep(guideRequest(person("Next")), "", true)).toBe("next");
  });

  it("does not turn quotes, tool output or an unrelated request into permission to take focus", () => {
    for (const message of [
      { ...request, creationSource: "mcp" },
      { ...request, createdBy: "agent" },
      { ...request, scheduledTaskId: "scheduled" },
      { ...request, notification: {} },
      { ...request, senderThreadId: "worker" },
      ...[
        "Don't show me",
        "Show me the diff",
        "Show me your settings",
        "Show me where to enter the password",
        "Show me where to click and submit it",
        '"Just show me."',
        "Explain this:\nJust show me.",
      ].map(person),
    ])
      expect(guideRequest(message), message.text).toBeNull();
  });
});
