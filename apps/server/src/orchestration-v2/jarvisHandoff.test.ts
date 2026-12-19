import { describe, expect, it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import { workerFollowUpPrefix } from "../project/workerFollowUp.ts";
import {
  coordinatorGuideNote,
  guideRequest,
  guideStep,
  prepareGuide,
  reserveGuideStep,
} from "./jarvisHandoff.ts";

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

it.effect(
  "keeps a refused step grounded for Show me but never advances on an unconfirmed display",
  () =>
    Effect.gen(function* () {
      const input = { ...request, threadId: "guide-retry" };
      const first = {
        id: "a",
        threadId: input.threadId,
        ordinal: 2,
        userMessageId: input.id,
        status: "completed",
      };
      const second = { ...first, id: "b", ordinal: 3, userMessageId: "repeat" };
      const read = () => Effect.succeed({ messages: [{ text: setup }] });
      const failure = () => Effect.succeed({ messages: [{ text: "I couldn't verify it." }] });
      expect(
        yield* prepareGuide(
          ...([
            input,
            first,
            [{ id: "setup", status: "completed", ordinal: 1 }],
            read,
          ] as unknown as Parameters<typeof prepareGuide>),
        ),
      ).toBe("first");
      const turn = first as Parameters<typeof reserveGuideStep>[0];
      const wrong = reserveGuideStep(turn, "machine-a", "Wrok");
      expect(wrong).not.toBeNull();
      wrong!("choose_profile");
      expect(reserveGuideStep(turn, "machine-b", "Work")).toBeNull();
      const settle = reserveGuideStep(turn, "machine-a", "Work");
      expect(settle).not.toBeNull();
      settle!("miss");
      expect(
        yield* prepareGuide(
          ...([
            { ...input, id: "repeat", text: "Just show me." },
            second,
            [first],
            failure,
          ] as unknown as Parameters<typeof prepareGuide>),
        ),
      ).toBe("first");
      const repeated = second as Parameters<typeof reserveGuideStep>[0];
      expect(reserveGuideStep(repeated, "machine-b", "Work")).toBeNull();
      const disconnected = reserveGuideStep(repeated, "machine-a", "Work");
      expect(disconnected).not.toBeNull();
      disconnected!("choose_profile");
      expect(reserveGuideStep(repeated, "machine-a", "Personal")).toBeNull();
      expect(reserveGuideStep(repeated, "machine-a", "Work")).not.toBeNull();
      expect(
        yield* prepareGuide(
          ...([
            { ...input, id: "n", text: "Next" },
            { ...second, id: "c", ordinal: 4, userMessageId: "n" },
            [second],
            failure,
          ] as unknown as Parameters<typeof prepareGuide>),
        ),
      ).toBeNull();
    }),
);

describe("handoff to Jarvis Guide", () => {
  it("uses the verified forwarding route even when the coordinator also detects a detailed request", () => {
    expect(coordinatorGuideNote(person("Walk me through it"), "Start a worker")).toContain(
      "forwardMessageId",
    );
    expect(coordinatorGuideNote(person("Explain the migration in detail"), "Start a worker")).toBe(
      "Start a worker",
    );
  });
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

  it("leaves ordinary UI progress, implementation notes and test descriptions outside Guide", () => {
    const intent = guideRequest(person("Just show me."));
    for (const previous of [
      "I added a Save button to the settings form; click it to save the theme.",
      "I checked the Chrome tab. The Open button now works.",
      "Implemented the settings form. The tests click the Submit button.",
      "The new window can open a screenshot.",
    ])
      expect(guideStep(intent, previous, false)).toBeNull();
    expect(guideStep(intent, "In the Chrome tab, select the Site name field.", false)).toBe(
      "first",
    );
    expect(
      guideStep(intent, "For the Chrome setup, reply “Show me” and Jarvis can guide you.", false),
    ).toBe("first");
    expect(
      guideStep(intent, "1. Click Site settings.\n2. Enter your public site name.", false),
    ).toBe("first");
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
        id: "message:mcp:fixture:thread-send:forward%3Amessage-1%3Aworker",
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
            ? {
                runs: [{ id: "origin", userMessageId: source.id, status: "completed" }],
                messages: [source],
              }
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
      delivered!("shown");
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

it.effect(
  "requires the exact worker choice and original message after coordinator clarification",
  () =>
    Effect.gen(function* () {
      const forwarded = {
        ...request,
        id: "message:mcp:fixture:thread-send:forward%3Amessage-1%3Adns",
        threadId: "dns",
        creationSource: "mcp",
        senderThreadId: "coordinator",
        senderRunId: "clarification",
      };
      const turn = { threadId: "dns", id: "guide", userMessageId: forwarded.id, ordinal: 2 };
      const earlier = { id: "setup", ordinal: 1, status: "completed" };
      const answer = { ...person("the DNS worker"), id: "answer" };
      const workers = [{ title: "DNS", childThreadId: "dns", origin: "app_owned" }];
      const shell = {
        id: "dns",
        title: "DNS",
        projectId: "project",
        createdBy: "agent",
        creationSource: "mcp",
        deletedAt: null,
        archivedAt: null,
        lineage: { parentThreadId: null },
      };
      const threads = [{ ...shell, id: "coordinator", title: "Coordinator" }, shell];
      const shells = () => Effect.succeed({ threads });
      const prior = { ...earlier, userMessageId: request.id };
      const read = (thread: string) =>
        Effect.succeed(
          thread === "dns"
            ? { messages: [{ text: setup }] }
            : {
                messages: [request, answer],
                subagents: workers,
                runs: [
                  prior,
                  { id: "clarification", status: "running", ordinal: 2, userMessageId: "answer" },
                ],
              },
        );
      const start = () =>
        prepareGuide(
          ...([forwarded, turn, [earlier], read, shells] as unknown as Parameters<
            typeof prepareGuide
          >),
        );
      expect(yield* start()).toBe("first");
      answer.text = "Don't show me anything";
      expect(yield* start()).toBeNull();
      answer.text = "DNS";
      answer.createdBy = "agent";
      expect(yield* start()).toBeNull();
      answer.createdBy = "user";
      workers.push({ ...workers[0]!, childThreadId: "other" });
      threads.push({ ...shell, id: "other" });
      expect(yield* start()).toBeNull();
      threads.pop();
      workers.pop();
      // A top-level project worker has no coordinator subagent row.
      workers.pop();
      expect(yield* start()).toBe("first");
      threads.push({ ...shell, id: "other" });
      expect(yield* start()).toBeNull();
      threads.pop();
      shell.projectId = "another-project";
      expect(yield* start()).toBeNull();
      shell.projectId = "project";
      prior.ordinal = 0;
      expect(yield* start()).toBeNull();
      prior.ordinal = 1;
      forwarded.id += "forged";
      expect(yield* start()).toBeNull();
    }),
);
