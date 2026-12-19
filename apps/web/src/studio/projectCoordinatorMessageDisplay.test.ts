import { describe, expect, it } from "vite-plus/test";
import { ThreadId } from "@specweave-studio/contracts";
import {
  projectCoordinatorMessageDisplay,
  isWorkerCompletionWake,
  routineCoordinatorMessage,
  projectReportMessageIds,
  returnedFollowUpIds,
  relayedReplyNotes,
  routedRepliesForThread,
  routedReplyNotes,
} from "./projectCoordinatorMessageDisplay";
import { routedMessageText } from "@specweave-studio/shared/routedMessage";

const project = { id: "project", environmentId: "host" };
const worker = {
  id: ThreadId.make("worker"),
  title: "Calendar work",
  projectId: "project",
  environmentId: "host",
  deletedAt: null,
};
const prefix =
  "User follow-up from selected worker worker. Review that thread and decide whether to reuse it or route elsewhere.\n\n";
const original = "  Keep **all** formatting.\n\n";
const message = {
  id: "coordinator-send:project:command",
  role: "user",
  createdBy: "user",
  senderThreadId: "worker",
  text: prefix + original,
};

describe("coordinator follow-up presentation", () => {
  it("removes one verified server prefix without mutating the stored message", () => {
    const stored = Object.freeze({ ...message, text: prefix + prefix + original });
    expect(projectCoordinatorMessageDisplay(stored, project, [worker])).toEqual({
      text: prefix + original,
      sourceThread: worker,
      routedFrom: null,
    });
    expect(stored.text).toBe(prefix + prefix + original);
  });
  it("removes the prefix that names the message for forwarding", () => {
    const named = `User follow-up from selected worker worker, message ${message.id}. Review that thread and decide whether to reuse it or route elsewhere.\n\n`;
    expect(
      projectCoordinatorMessageDisplay({ ...message, text: named + original }, project, [worker]),
    ).toEqual({ text: original, sourceThread: worker, routedFrom: null });
    // Another message's ID is not this message's wrapper.
    expect(
      projectCoordinatorMessageDisplay(
        {
          ...message,
          text: named.replace(message.id, "coordinator-send:project:other") + original,
        },
        project,
        [worker],
      ).sourceThread,
    ).toBeNull();
  });
  it("accepts attachment-bound receipt IDs and preserves whitespace", () => {
    expect(
      projectCoordinatorMessageDisplay({ ...message, id: message.id + ":fingerprint" }, project, [
        worker,
      ]),
    ).toEqual({ text: original, sourceThread: worker, routedFrom: null });
  });
  it.each([
    ["ordinary typed text", { id: "ordinary-message" }],
    ["another project's receipt", { id: "coordinator-send:project-other:command" }],
    ["missing command identity", { id: "coordinator-send:project:" }],
    ["blank command identity", { id: "coordinator-send:project:  " }],
    ["agent origin", { createdBy: "agent" }],
    ["assistant role", { role: "assistant" }],
    ["missing sender", { senderThreadId: undefined }],
    ["unknown sender", { senderThreadId: "unknown" }],
    [
      "mismatched prefix sender",
      { text: prefix.replace("worker worker.", "worker another.") + original },
    ],
    ["edited server preamble", { text: prefix.replace("Review", "Please review") + original }],
    ["prefix inside user prose", { text: "Quote:\n" + prefix + original }],
    ["ordinary follow-up", { text: original }],
  ])("keeps %s verbatim", (_name, overrides) => {
    const input = { ...message, ...overrides };
    expect(projectCoordinatorMessageDisplay(input, project, [worker])).toEqual({
      text: input.text,
      sourceThread: null,
      routedFrom: null,
    });
  });
  it.each([
    ["foreign project", { projectId: "other" }],
    ["foreign host", { environmentId: "other" }],
    ["deleted worker", { deletedAt: "2026-10-09T00:00:00Z" }],
  ])("does not trust a %s with the same ID", (_name, overrides) => {
    expect(
      projectCoordinatorMessageDisplay(message, project, [{ ...worker, ...overrides }]),
    ).toEqual({ text: message.text, sourceThread: null, routedFrom: null });
  });
});

describe("a reply routed from a worker on another machine", () => {
  const stored =
    "Regarding thread mcp:9b46915b on machine dd2fc230 (Read Ministorm update error (screen)):\n\nTry again";
  const reply = {
    id: "command",
    role: "user",
    createdBy: "user",
    senderThreadId: null,
    text: stored,
  };

  it("shows the title and machine name, and keeps the IDs in the stored text", () => {
    const display = projectCoordinatorMessageDisplay(reply as never, project, [], (id) =>
      id === "dd2fc230" ? "Ministorm" : id,
    );
    expect(display.text).toBe(
      "Regarding Read Ministorm update error (screen) on Ministorm:\n\nTry again",
    );
    expect(reply.text).toContain("mcp:9b46915b");
  });

  it("never shows the ID of a machine this device has no name for", () => {
    const display = projectCoordinatorMessageDisplay(reply as never, project, [], (id) => id);
    expect(display.text).toContain("on another machine:");
    expect(display.text).not.toContain("dd2fc230");
  });

  it("leaves a person's own sentence of the same shape alone", () => {
    const own = {
      ...reply,
      text: "Regarding thread pricing on machine learning (ML):\n\nWhat's the plan?",
    };
    expect(projectCoordinatorMessageDisplay(own as never, project, [], (id) => id).text).toBe(
      own.text,
    );
  });

  it("leaves an agent's message and other text as written", () => {
    const label = () => "Ministorm";
    const fromAgent = { ...reply, createdBy: "agent" };
    expect(projectCoordinatorMessageDisplay(fromAgent as never, project, [], label).text).toBe(
      stored,
    );
    const plain = { ...reply, text: "Regarding thread pricing, one more thing" };
    expect(projectCoordinatorMessageDisplay(plain as never, project, [], label).text).toBe(
      plain.text,
    );
  });
});

describe("coordinator system notices", () => {
  it("hides a worker's completion wake; its thread status and a notification announce it", () => {
    expect(
      isWorkerCompletionWake({
        delegatedCompletion: { taskIds: ["node:delegated-task:command%3Amcp-1"] },
      }),
    ).toBe(true);
    expect(isWorkerCompletionWake({ delegatedCompletion: { taskIds: [] } })).toBe(false);
    expect(isWorkerCompletionWake({})).toBe(false);
    expect(
      isWorkerCompletionWake({
        notification: {
          summary: "[Fix flaky test](studio://thread/env-m1/t1) on Studio B reported back.",
        },
      }),
    ).toBe(true);
    expect(
      isWorkerCompletionWake({
        notification: { summary: "Lost contact with [T](studio://thread/e/t) on B." },
      }),
    ).toBe(false);
  });
});

describe("a thread's record of what was typed in it", () => {
  const other = { ...worker, id: ThreadId.make("other"), title: "Other work" };
  const fromOther = {
    ...message,
    id: "coordinator-send:project:other",
    senderThreadId: "other",
    text: prefix.replace("worker worker.", "worker other.") + "Elsewhere",
  };
  const answer = {
    id: "a1",
    role: "assistant",
    createdBy: "agent",
    text: "**Sent** to\n[Calendar work](studio://thread/worker), `as asked`.",
  };
  it("lists only this thread's messages, in order, each with the coordinator's next answer", () => {
    const second = { ...message, id: "coordinator-send:project:second", text: prefix + "Again" };
    expect(
      routedRepliesForThread(
        [
          { ...message, createdAt: "2026-10-10T10:00:00.000Z" },
          { id: "s", role: "assistant", createdBy: "agent", text: "typing", streaming: true },
          answer,
          fromOther,
          { id: "a2", role: "assistant", createdBy: "agent", text: "Sent to Other work." },
          second,
        ],
        project,
        worker,
      ),
    ).toEqual([
      {
        id: message.id,
        text: original,
        createdAt: "2026-10-10T10:00:00.000Z",
        answer: "Sent to Calendar work, as asked.",
        answerThreadIds: ["worker"],
      },
      { id: second.id, text: "Again", createdAt: null, answer: null, answerThreadIds: [] },
    ]);
  });
  it("notes only a message that went elsewhere or has not been routed yet", () => {
    const reply = (id: string, answer: string | null, answerThreadIds: string[] = []) => ({
      id,
      text: ` ${id} words `,
      createdAt: null,
      answer,
      answerThreadIds,
    });
    const notes = routedReplyNotes(
      [
        reply("here", "Sent to Calendar work.", ["worker"]),
        reply("delivered", "Done."),
        reply("elsewhere", "Sent to Other work.", [other.id]),
        reply("waiting", null),
        reply("kept", "It is not blocked."),
      ],
      [{ role: "user", senderThreadId: "coord", text: "delivered words" }],
      "worker",
      "coord",
    );
    expect(notes).toEqual([
      // Answered with a link back here: still on its way.
      { id: "here", text: "here words", kind: "pending", targetThreadId: null },
      { id: "elsewhere", text: "elsewhere words", kind: "sent", targetThreadId: "other" },
      { id: "waiting", text: "waiting words", kind: "pending", targetThreadId: null },
      { id: "kept", text: "kept words", kind: "answered", targetThreadId: null },
    ]);
  });
  it("does not borrow an answer given to a later message", () => {
    expect(
      routedRepliesForThread(
        [message, { id: "u", role: "user", createdBy: "user", text: "Unrelated" }, answer],
        project,
        worker,
      )[0]?.answer,
    ).toBeNull();
  });
  it("ignores coordinator messages that were not typed in a thread", () => {
    expect(
      routedRepliesForThread(
        [{ id: "plain", role: "user", createdBy: "user", text: "Start a thread" }, answer],
        project,
        worker,
      ),
    ).toEqual([]);
  });
});

describe("coordinator messages that carry a worker's report", () => {
  const completion = { taskIds: ["node:delegated-task:a"] };
  it("marks a worker's message and the coordinator's relay after a completion", () => {
    const ids = projectReportMessageIds([
      { id: "ask", role: "user", createdBy: "user" },
      { id: "plan", role: "assistant", createdBy: "agent" },
      { id: "wake", role: "user", createdBy: "system", delegatedCompletion: completion },
      { id: "relay", role: "assistant", createdBy: "agent" },
      { id: "relay-more", role: "assistant", createdBy: "agent" },
      { id: "follow-up", role: "user", createdBy: "user" },
      { id: "answer", role: "assistant", createdBy: "agent" },
      { id: "worker", role: "user", createdBy: "agent" },
      { id: "relay-worker", role: "assistant", createdBy: "agent" },
    ]);
    expect([...ids]).toEqual(["relay", "relay-more", "worker", "relay-worker"]);
  });
});

describe("follow-ups passed back to their own worker", () => {
  const reply = (id: string, text: string) => ({
    id,
    role: "assistant",
    createdBy: "agent",
    text,
  });
  const followUp = (id: string) => ({
    ...message,
    id: `coordinator-send:project:${id}`,
    text: `User follow-up from selected worker worker, message coordinator-send:project:${id}. Review that thread and decide whether to reuse it or route elsewhere.\n\nmarquee promo?`,
  });

  it("leaves out a follow-up the coordinator only sent back to the same worker, with its reply", () => {
    const messages = [
      followUp("a"),
      reply("r1", "I passed your question to [Calendar work](studio://thread/worker)."),
    ];
    expect([...returnedFollowUpIds(messages, project, [worker])]).toEqual([
      "coordinator-send:project:a",
      "r1",
    ]);
  });

  it("keeps a follow-up moved to another worker, answered here, or not answered yet", () => {
    const messages = [
      followUp("moved"),
      reply("r1", "Moved to [Release](studio://thread/other)."),
      followUp("answered"),
      reply("r2", "The tile is 1400 by 560."),
      followUp("waiting"),
    ];
    expect(returnedFollowUpIds(messages, project, [worker]).size).toBe(0);
  });

  // The shape the installed 1.0.76 coordinator produced on October 25: reasoning
  // text with no link, then a sentence linking the same worker, around a forward.
  const sameWorkerTurn = [
    followUp("same"),
    reply("r1", "The question is about the Chrome extension release, so it stays here."),
    reply("r2", "Your question is in [Calendar work](studio://thread/worker)."),
  ];
  const forward = (
    forwardMessageId: string,
    threadId: string,
    extra: { status?: string; output?: unknown; toolName?: string } = {},
  ) => ({
    type: "dynamic_tool",
    status: "completed",
    toolName: "mcp__studio-code__studio_thread_send",
    input: { threadId, forwardMessageId, clientRequestId: `forward-${threadId}` },
    ...extra,
  });

  it("leaves out a follow-up the coordinator forwarded home, whatever it said around the call", () => {
    expect([
      ...returnedFollowUpIds(
        sameWorkerTurn,
        project,
        [worker],
        [
          { type: "dynamic_tool", toolName: "mcp__studio-code__studio_thread_read", input: {} },
          forward("coordinator-send:project:same", "worker"),
        ],
      ),
    ]).toEqual(["coordinator-send:project:same", "r1", "r2"]);
  });

  it("leaves out a commentary-first reply that links only the source worker", () => {
    expect(returnedFollowUpIds(sameWorkerTurn, project, [worker]).size).toBe(3);
  });

  it("keeps a follow-up the coordinator forwarded to another thread", () => {
    const messages = [followUp("moved"), reply("r1", "Moved to the memory thread.")];
    expect(
      returnedFollowUpIds(
        messages,
        project,
        [worker],
        [forward("coordinator-send:project:moved", "memory")],
      ).size,
    ).toBe(0);
  });

  it("keeps a follow-up forwarded home whose reply links another thread", () => {
    const messages = [
      followUp("both"),
      reply("r1", "Sent back, and see [Release](studio://thread/other)."),
    ];
    expect(
      returnedFollowUpIds(
        messages,
        project,
        [worker],
        [forward("coordinator-send:project:both", "worker")],
      ).size,
    ).toBe(0);
  });

  it("keeps a follow-up whose forward failed, is still running, or is held", () => {
    for (const extra of [
      { status: "failed" },
      { status: "inProgress" },
      { output: { isError: true, content: [{ type: "text", text: "not found" }] } },
      { output: { content: [{ type: "text", text: '{"queueHeld":true}' }] } },
    ])
      expect(
        returnedFollowUpIds(
          sameWorkerTurn,
          project,
          [worker],
          [forward("coordinator-send:project:same", "worker", extra)],
        ).size,
      ).toBe(0);
  });

  it("matches a Codex coordinator's spelling of the forward tool", () => {
    const silent = [followUp("same")];
    expect(
      returnedFollowUpIds(
        silent,
        project,
        [worker],
        [
          forward("coordinator-send:project:same", "worker", {
            toolName: "studio-code.studio_thread_send",
          }),
        ],
      ).size,
    ).toBe(1);
  });

  it("hides only the follow-up's own turn when it was steered into a running one", () => {
    const messages = [
      { ...followUp("same"), runId: "run-2" },
      { ...reply("earlier", "Here is the plan you asked for."), runId: "run-1" },
      { ...reply("r2", ""), runId: "run-2" },
    ];
    expect([
      ...returnedFollowUpIds(
        messages,
        project,
        [worker],
        [forward("coordinator-send:project:same", "worker")],
      ),
    ]).toEqual(["coordinator-send:project:same", "r2"]);
  });

  it("decides nothing while a reply is still streaming", () => {
    const messages = [followUp("same"), { ...reply("r1", "Moved to"), streaming: true }];
    expect(
      returnedFollowUpIds(
        messages,
        project,
        [worker],
        [forward("coordinator-send:project:same", "worker")],
      ).size,
    ).toBe(0);
  });

  it("leaves the user's own coordinator messages alone", () => {
    const messages = [
      { ...message, senderThreadId: undefined, text: "Start a worker" },
      reply("r1", "Started [Calendar work](studio://thread/worker)."),
    ];
    expect(returnedFollowUpIds(messages, project, [worker]).size).toBe(0);
  });
});

describe("requests the personal assistant routed here", () => {
  const routed = (text: string, senderThreadId = "project-coordinator:aide") => ({
    id: "coordinator-send:project:route:abc",
    role: "user",
    createdBy: "user",
    senderThreadId,
    text,
  });
  it("shows the user's words and who routed them, not the header", () => {
    const text = routedMessageText(
      {
        assistantTitle: "Persi",
        threadId: "project-coordinator:aide",
        messageId: "m1",
        note: "Yours: the signup audit.",
      },
      "Audit the **signup** flow.",
    );
    expect(projectCoordinatorMessageDisplay(routed(text), project, [worker])).toEqual({
      text: "Audit the **signup** flow.",
      sourceThread: null,
      routedFrom: { assistantTitle: "Persi", note: "Yours: the signup audit." },
    });
  });
  it("leaves a header whose sender is another thread as written", () => {
    const text = routedMessageText(
      { assistantTitle: "Persi", threadId: "project-coordinator:aide", messageId: "m1" },
      "Words",
    );
    expect(
      projectCoordinatorMessageDisplay(routed(text, "someone-else"), project, [worker]),
    ).toEqual({ text, sourceThread: null, routedFrom: null });
  });
});

describe("relayedReplyNotes", () => {
  const thread = { id: ThreadId.make("shared-id"), environmentId: "ministorm" };
  const typedAt = "2026-11-03T01:00:00.000Z";
  const history = { partial: false, millis: (at: string) => Date.parse(at) };
  const relayed = (id: string, threadId: string, machine: string, words: string) => ({
    id,
    role: "user",
    createdBy: "user",
    createdAt: typedAt,
    text: `Regarding thread ${threadId} on machine ${machine} (m4 lag):\n\n${words}`,
  });
  const mine = relayed("mine", "shared-id", "ministorm", " yes ");
  const note = {
    id: "mine",
    text: "yes",
    kind: "relayed",
    targetThreadId: null,
    createdAt: typedAt,
  };
  const threadMessage = (text: string, createdAt: string) => ({
    role: "user",
    createdBy: "agent",
    text,
    createdAt,
  });

  it("finds only messages typed in this thread on its machine", () => {
    expect(
      relayedReplyNotes(
        [
          mine,
          relayed("other-machine", "shared-id", "m1", "Same id elsewhere"),
          relayed("other-thread", "other-id", "ministorm", "Another thread"),
          relayed("empty", "shared-id", "ministorm", "  "),
          { id: "plain", role: "user", createdBy: "user", text: "Plain coordinator message" },
          { ...relayed("quoted", "shared-id", "ministorm", "Quoted"), createdBy: "agent" },
        ],
        thread,
        [],
        history,
      ),
    ).toEqual([note]);
  });

  it("adds no note for a message that reached the thread after it was typed", () => {
    expect(
      relayedReplyNotes(
        [mine],
        thread,
        [threadMessage("From your coordinator: yes", "2026-11-03T01:00:05.000Z")],
        history,
      ),
    ).toEqual([]);
  });

  it("keeps a relay note when a later direct user message repeats its words", () => {
    const later = {
      ...threadMessage("Do not say yes yet", "2026-11-03T01:00:05.000Z"),
      createdBy: "user",
    };
    expect(relayedReplyNotes([mine], thread, [later], history)).toEqual([note]);
    expect(
      relayedReplyNotes([mine], thread, [{ ...later, senderThreadId: "coordinator" }], history),
    ).toEqual([]);
  });

  it("is not fooled by the same words earlier in the thread", () => {
    expect(
      relayedReplyNotes(
        [mine],
        thread,
        [threadMessage("Answer yes or no when asked", "2026-11-02T23:59:00.000Z")],
        history,
      ),
    ).toEqual([note]);
  });

  it.each([
    ["да", "дальше", false],
    ["да", "Ответ: да.", true],
    ["😀", "x😀y", true],
    ["c++", "use c++ here", true],
    ["long ".repeat(10_000).trim(), `Later: ${"long ".repeat(10_000).trim()}`, true],
  ])("matches relayed words %j whole in any script or length", (words, later, delivered) => {
    expect(
      relayedReplyNotes(
        [relayed("words", "shared-id", "ministorm", words)],
        thread,
        [threadMessage(later, "2026-11-03T01:00:05.000Z")],
        history,
      ),
    ).toHaveLength(delivered ? 0 : 1);
  });

  it("says nothing about a relay older than a partly loaded thread", () => {
    const partial = { ...history, partial: true };
    const later = threadMessage("Later turn", "2026-11-03T02:00:00.000Z");
    expect(relayedReplyNotes([mine], thread, [later], partial)).toEqual([]);
    expect(relayedReplyNotes([mine], thread, [], partial)).toEqual([]);
    expect(
      relayedReplyNotes(
        [mine],
        thread,
        [threadMessage("Earlier turn", "2026-11-02T23:00:00.000Z"), later],
        partial,
      ),
    ).toEqual([note]);
  });
});

describe("Results only coordinator messages", () => {
  const system = { id: "system", role: "system", createdBy: "system" };
  it("uses the report outcome before words in task labels", () => {
    for (const summary of [
      'Subagent "Fix login error?" finished',
      'Command "lint" (exit 0) and command "test" (exit 0) finished',
      'Subagent "Review", command "check" (exit 0) and monitor "CI" finished',
    ]) {
      for (const outcome of ["completed", "failed"]) {
        const notification = { outcome, summary };
        expect(routineCoordinatorMessage({ ...system, text: "internal", notification })).toBe(
          outcome === "completed",
        );
      }
      expect(routineCoordinatorMessage({ ...message, text: summary })).toBe(false);
    }
  });

  it("keeps human messages even if they match a receipt exactly", () => {
    for (const text of [
      "The request was cancelled by the client.",
      "Background activity updated",
      "From M4's coordinator: Starting a deployment",
      "CI queue: pending",
      "Release queue: running",
      "3 tool calls · 2 retries",
      "Advisor finished",
      "Review queued",
      "#1884: checks passed",
      "#1884: merged, finish increment closure",
      "2 of 3 delegated tasks finished: Check layout, Inspect thread",
      "The advisor you consulted earlier (task a) responded.",
      "Remote worker Foo finished: completed. Read it with studio_thread_read internal",
    ]) {
      expect(routineCoordinatorMessage({ ...system, text }), text).toBe(true);
      expect(routineCoordinatorMessage({ ...message, text }), text).toBe(false);
    }
  });

  it("preserves requests, actionable failures and useful output", () => {
    for (const text of [
      "Lost contact with a worker on M4.",
      "CI queue: blocked, waiting",
      "Release failed",
      "From M4's coordinator: Approve access?",
      "The request was cancelled by the client. Please reconnect to your phone.",
      "New release is available.",
    ]) {
      expect(routineCoordinatorMessage({ ...system, text }), text).toBe(false);
    }
    expect(
      routineCoordinatorMessage({
        ...system,
        text: "internal",
        notification: { outcome: "failed", summary: "Command finished" },
      }),
    ).toBe(false);
  });
});
