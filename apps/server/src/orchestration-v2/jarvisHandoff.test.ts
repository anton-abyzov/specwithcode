import { describe, expect, it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import { workerFollowUpPrefix } from "../project/workerFollowUp.ts";
import { guideRequest, guideStep, prepareGuide, reserveGuideStep } from "./jarvisHandoff.ts";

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

it.effect(
  "accepts only the original selected worker's verbatim follow-up and advances on verified delivery",
  () =>
    Effect.gen(function* () {
      const source = {
        ...request,
        senderThreadId: "worker",
        text: workerFollowUpPrefix("worker", request.id) + request.text,
      };
      const routed = {
        ...person(request.text),
        threadId: "worker",
        senderThreadId: "coordinator",
        senderRunId: "origin",
        creationSource: "mcp",
      };
      const turn = { threadId: "worker", id: "second", userMessageId: routed.id, ordinal: 2 };
      const earlier = { id: "first", ordinal: 1, status: "completed" };
      const read = (thread: string) =>
        Effect.succeed(
          thread === "coordinator"
            ? { runs: [{ id: "origin", userMessageId: source.id }], messages: [source] }
            : { messages: [{ text: setup }] },
        );
      const start = (input: typeof routed) =>
        prepareGuide(
          ...([input, turn, [earlier], read] as unknown as Parameters<typeof prepareGuide>),
        );
      expect(yield* start({ ...routed, text: "Show me where to click" })).toBeNull();
      expect(yield* start({ ...routed, threadId: "unrelated" })).toBeNull();
      expect(yield* start(routed)).toBe("first");
      const delivered = reserveGuideStep(
        turn as Parameters<typeof reserveGuideStep>[0],
        "machine-a",
      );
      expect(delivered).not.toBeNull();
      delivered!();
      const next = yield* prepareGuide(
        ...([
          { ...person("Next"), id: "next" },
          { ...turn, id: "third", userMessageId: "next", ordinal: 3 },
          [{ ...turn, status: "completed" }],
          read,
        ] as unknown as Parameters<typeof prepareGuide>),
      );
      expect(next).toBe("next");
      const current = { ...turn, id: "third", userMessageId: "next", ordinal: 3 } as Parameters<
        typeof reserveGuideStep
      >[0];
      expect(reserveGuideStep(current, "machine-b")).toBeNull();
      expect(reserveGuideStep(current, "machine-a")).not.toBeNull();
    }),
);
