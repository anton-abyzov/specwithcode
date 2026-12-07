import * as NodeServices from "@effect/platform-node/NodeServices";
import { describe, expect, it } from "@effect/vitest";
import {
  EnvironmentId,
  NodeId,
  ProviderInstanceId,
  RunId,
  RuntimeRequestId,
  ThreadId,
} from "@specweave-studio/contracts";
import * as DateTime from "effect/DateTime";
import * as Deferred from "effect/Deferred";
import * as Effect from "effect/Effect";
import * as Fiber from "effect/Fiber";
import * as FileSystem from "effect/FileSystem";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Path from "effect/Path";
import * as Queue from "effect/Queue";
import * as Stream from "effect/Stream";
import * as Google from "../../../integrations/google/GoogleAccountService.ts";
import * as EventSink from "../../../orchestration-v2/EventSink.ts";
import * as ProjectionStore from "../../../orchestration-v2/ProjectionStore.ts";
import * as Threads from "../../../orchestration-v2/ThreadManagementService.ts";
import * as ServiceUpdateClosedQuestions from "../../../serviceUpdate/ServiceUpdateClosedQuestions.ts";
import * as Context from "../../McpInvocationContext.ts";
import * as Access from "../../McpToolAccess.ts";
import { liveThreadShell } from "../../McpToolAccess.testkit.ts";
import * as Handlers from "./handlers.ts";
import {
  draftQuestionId,
  sendQuestions,
  sendRefusal,
  sendRequestId,
  startSendApprovalCleanup,
  unapprovedSnapshotsOnClosedCards,
} from "./sendApproval.ts";
import { GoogleToolkit } from "./tools.ts";

const EPOCH = DateTime.makeUnsafe("2026-11-03T08:00:00.000Z");
const caller = liveThreadShell(ThreadId.make("briefing-thread"));
const snapshot = (id: string) => (id === "d1" ? "a" : "b").repeat(64);
const card = sendRequestId(caller.id, [snapshot("d1"), snapshot("d2")]);

const request = (
  id: string,
  status: "pending" | "resolved" | "cancelled",
  answers?: Record<string, unknown>,
) => ({
  id: RuntimeRequestId.make(id),
  kind: "user_input" as const,
  status,
  ...(answers === undefined ? {} : { answers }),
});

describe("sendRefusal", () => {
  const base = {
    threadId: caller.id,
    approvalRequestId: card,
    draftId: "d1",
    snapshotId: snapshot("d1"),
  };

  it("allows a draft answered Send on this thread's card", () => {
    expect(
      sendRefusal({
        ...base,
        requests: [request(card, "resolved", { [draftQuestionId("d1", snapshot("d1"))]: "Send" })],
      }),
    ).toBeNull();
    // A card an update reopened carries a prefixed id; the reopened answer counts.
    expect(
      sendRefusal({
        ...base,
        requests: [
          request(card, "cancelled"),
          request(`update-reopen:${card}`, "resolved", {
            [draftQuestionId("d1", snapshot("d1"))]: ["Send"],
          }),
        ],
      }),
    ).toBeNull();
  });

  it.each([
    ["an unanswered card", [request(card, "pending")], /not answered/u],
    [
      "Don't send",
      [request(card, "resolved", { [draftQuestionId("d1", snapshot("d1"))]: "Don't send" })],
      /did not choose Send/u,
    ],
    [
      "a typed answer",
      [
        request(card, "resolved", {
          [draftQuestionId("d1", snapshot("d1"))]: "Send it but say Friday",
        }),
      ],
      /did not choose Send/u,
    ],
    [
      "Send for a different draft",
      [request(card, "resolved", { [draftQuestionId("d2", snapshot("d2"))]: "Send" })],
      /no answer for that draft/u,
    ],
    ["no card at all", [], /not found/u],
  ])("refuses %s", (_name, requests, message) => {
    expect(sendRefusal({ ...base, requests })).toMatch(message);
  });

  it("refuses a card from another thread or an ordinary question", () => {
    const other = sendRequestId(ThreadId.make("someone-else"), ["d1"]);
    expect(
      sendRefusal({
        ...base,
        approvalRequestId: other,
        requests: [request(other, "resolved", { [draftQuestionId("d1", snapshot("d1"))]: "Send" })],
      }),
    ).toMatch(/not a reply card from this thread/u);
    expect(
      sendRefusal({
        ...base,
        approvalRequestId: "ask-user:briefing-thread:x",
        requests: [
          request("ask-user:briefing-thread:x", "resolved", {
            [draftQuestionId("d1", snapshot("d1"))]: "Send",
          }),
        ],
      }),
    ).toMatch(/not a reply card/u);
  });

  it("asks one Send or Don't send question per draft with the reply as Gmail holds it", () => {
    const [question] = sendQuestions([
      {
        draftId: "d1",
        snapshotId: snapshot("d1"),
        headers: "to: Dana <dana@example.com>",
        to: "Dana <dana@example.com>",
        subject: "Re: Lunch",
        body: "Friday works.",
      },
    ]);
    expect(question).toMatchObject({
      id: draftQuestionId("d1", snapshot("d1")),
      header: "Reply to Dana <dana@example.com>",
      question: expect.stringContaining("Friday works."),
      allowCustomAnswer: true,
    });
    expect(question?.options.map((option) => option.label)).toEqual(["Send", "Don't send"]);
  });

  it("names the mailbox a reply is sent from", () => {
    const [question] = sendQuestions([
      {
        draftId: "0123456789ab:d1",
        snapshotId: snapshot("d1"),
        headers: "to: dana@example.com",
        from: "work@example.com",
        to: "Dana <dana@example.com>",
        subject: "Re: Lunch",
        body: "Friday works.",
      },
    ]);
    expect(question?.header).toBe("Reply to Dana <dana@example.com> from work@example.com");
    expect(question?.options[0]?.description).toBe(
      "Send this exact copy from work@example.com; keep the original draft.",
    );
  });

  it("says a message drafted in SpecWithCode has no Gmail draft", () => {
    const [question] = sendQuestions([
      {
        draftId: "0123456789ab:swc-00112233445566778899aabb",
        snapshotId: snapshot("d1"),
        headers: "to: dana@example.com",
        from: "me@example.com",
        to: "dana@example.com",
        subject: "Lunch",
        body: "Friday works.",
      },
    ]);
    expect(question?.header).toBe("Email to dana@example.com from me@example.com");
    expect(question?.question).toContain("kept in SpecWithCode, not in your Gmail drafts");
    expect(question?.options.map((option) => option.description)).toEqual([
      "Send this exact message from me@example.com.",
      "Do not send it. To change it, reply in chat instead.",
    ]);
  });

  it("collects unapproved snapshots on closed cards while keeping string and array Send approvals", () => {
    const s1 = "1".repeat(64);
    const s2 = "2".repeat(64);
    const s3 = "3".repeat(64);
    const s4 = "4".repeat(64);
    const s5 = "5".repeat(64);
    const c1 = sendRequestId(base.threadId, [s1, s2, s3]);
    const c2 = sendRequestId(base.threadId, [s4]);
    const c3 = sendRequestId(base.threadId, [s5]);
    const unapproved = unapprovedSnapshotsOnClosedCards(
      [
        {
          id: c1,
          kind: "user_input",
          status: "resolved",
          answers: {
            [draftQuestionId("d1", s1)]: "Send",
            [draftQuestionId("d2", s2)]: ["Send"],
            [draftQuestionId("d3", s3)]: "Don't send",
          },
        },
        {
          id: c2,
          kind: "user_input",
          status: "cancelled",
          answers: undefined,
        },
        {
          id: c3,
          kind: "user_input",
          status: "pending",
          answers: undefined,
        },
      ],
      [
        {
          type: "user_input_request",
          requestId: c1,
          questions: [
            { id: draftQuestionId("d1", s1) },
            { id: draftQuestionId("d2", s2) },
            { id: draftQuestionId("d3", s3) },
          ],
        },
        {
          type: "user_input_request",
          requestId: c2,
          questions: [{ id: draftQuestionId("d4", s4) }],
        },
        {
          type: "user_input_request",
          requestId: c3,
          questions: [{ id: draftQuestionId("d5", s5) }],
        },
      ],
    );
    expect(unapproved).toEqual([s3, s4]);
  });
});

const scope: Context.McpInvocationScope = {
  environmentId: EnvironmentId.make("fixture"),
  requestNamespace: "fixture",
  thread: {
    threadId: caller.id,
    providerSessionId: "fixture",
    providerInstanceId: ProviderInstanceId.make("codex"),
  },
  client: undefined,
  issuedAt: 0,
  capabilities: new Set(["orchestration"]),
};

const fixture = (requests: ReadonlyArray<ReturnType<typeof request>>) => {
  const sent: string[] = [];
  const dispatched: unknown[] = [];
  const deps = Layer.mergeAll(
    Layer.mock(Google.GoogleAccountService)({
      gmailPrepareSend: (_projectId, _chatId, draftId) =>
        Effect.succeed({
          draftId,
          snapshotId: snapshot(draftId),
          headers: "to: dana@example.com",
          messageId: `m-${draftId}`,
          threadId: "t1",
          to: "dana@example.com",
          subject: "Re: Lunch",
          body: `Reply ${draftId}`,
          from: "me@example.com",
        }),
      gmailSendDraft: (_projectId, draftId) =>
        Effect.sync(() => {
          sent.push(draftId);
          return {
            sent: true as const,
            sourceDraftRetained: true as const,
            from: "me@example.com",
            messageId: "sent-1",
            threadId: "t1",
          };
        }),
    }),
    Layer.mock(Threads.ThreadManagementService)({
      getThreadShell: () => Effect.succeed(caller),
      getThreadRecords: () =>
        Effect.succeed({
          thread: caller,
          runs: [
            {
              id: RunId.make("run:mcp-test"),
              ordinal: 1,
              status: "running",
              rootNodeId: NodeId.make("node:root"),
              providerInstanceId: ProviderInstanceId.make("codex"),
              activeAttemptId: null,
              createdAt: EPOCH,
            },
          ],
          runtimeRequests: requests,
        } as never),
      dispatch: (command) =>
        Effect.sync(() => {
          dispatched.push(command);
          return { sequence: 1 } as never;
        }),
    }),
    Layer.succeed(Context.McpInvocationContext, scope),
  );
  return {
    sent,
    dispatched,
    layer: Access.HandlersLayer.layer(Handlers.layer).pipe(Layer.provideMerge(deps)),
  };
};

const call = (
  name: "studio_google_gmail_propose_send" | "studio_google_gmail_send_draft",
  params: unknown,
) =>
  Effect.gen(function* () {
    const toolkit = yield* GoogleToolkit;
    const result = yield* toolkit
      .handle(name as "studio_google_gmail_send_draft", params as never)
      .pipe(Stream.unwrap, Stream.runCollect);
    return result.at(-1)?.result as Record<string, unknown>;
  });

it.effect("shows one reply card in the calling thread with each draft from Gmail", () => {
  const f = fixture([]);
  return Effect.gen(function* () {
    const result = yield* call("studio_google_gmail_propose_send", { draftIds: ["d1", "d2"] });
    expect(result).toMatchObject({ approvalRequestId: card, status: "asked" });
    expect(f.dispatched).toHaveLength(1);
    expect(f.dispatched[0]).toMatchObject({
      type: "user_input_request.record",
      threadId: caller.id,
      requestId: card,
      questions: [
        {
          id: draftQuestionId("d1", snapshot("d1")),
          question: expect.stringContaining("Reply d1"),
        },
        {
          id: draftQuestionId("d2", snapshot("d2")),
          question: expect.stringContaining("Reply d2"),
        },
      ],
    });
    expect(f.sent).toEqual([]);
  }).pipe(Effect.provide(f.layer));
});

it.effect("sends a draft only after the person chose Send for it", () => {
  const f = fixture([
    request(card, "resolved", {
      [draftQuestionId("d1", snapshot("d1"))]: "Send",
      [draftQuestionId("d2", snapshot("d2"))]: "Don't send",
    }),
  ]);
  return Effect.gen(function* () {
    const sent = yield* call("studio_google_gmail_send_draft", {
      draftId: "d1",
      approvalRequestId: card,
    });
    expect(sent).toMatchObject({ sent: true });
    const refused = yield* call("studio_google_gmail_send_draft", {
      draftId: "d2",
      approvalRequestId: card,
    });
    expect(refused).toMatchObject({ code: "capability_denied" });
    expect(f.sent).toEqual(["d1"]);
  }).pipe(Effect.provide(f.layer));
});

it.effect("sends nothing while the card waits for an answer", () => {
  const f = fixture([request(card, "pending")]);
  return Effect.gen(function* () {
    const refused = yield* call("studio_google_gmail_send_draft", {
      draftId: "d1",
      approvalRequestId: card,
    });
    expect(refused).toMatchObject({ code: "capability_denied" });
    expect(f.sent).toEqual([]);
  }).pipe(Effect.provide(f.layer));
});

it("refuses legacy cards and includes the complete headers/body without markdown escape", () => {
  const legacy = `gmail-send:${caller.id}:legacy`;
  expect(
    sendRefusal({
      threadId: caller.id,
      draftId: "d1",
      snapshotId: snapshot("d1"),
      approvalRequestId: legacy,
      requests: [request(legacy, "resolved", { "draft:d1": "Send" })],
    }),
  ).toMatch(/not a reply card/);
  const body = "x".repeat(1800) + "\n```\nEND OF APPROVED MESSAGE";
  const [question] = sendQuestions([
    {
      draftId: "d1",
      snapshotId: snapshot("d1"),
      from: "me@example.com",
      to: "ann@example.com",
      subject: "Hi",
      headers: "to: ann@example.com\nbcc: visible@example.com",
      body,
    },
  ]);
  expect(question?.question).toContain(body);
  expect(question?.question).toContain("bcc: visible@example.com");
  expect(question?.question).toContain("````text");
  expect(question?.question).toContain("original draft will remain");
});

it("retains a snapshot referenced by any pending or approved card across overlapping card families", () => {
  const card1 = sendRequestId(caller.id, [snapshot("d1")]);
  const card2 = sendRequestId(caller.id, [snapshot("d1"), snapshot("d2")]);

  // Card 1 declined d1, while Card 2 approved d1 and declined d2 -> only d2 may be discarded.
  expect(
    unapprovedSnapshotsOnClosedCards(
      [
        request(card1, "resolved", {
          [draftQuestionId("d1", snapshot("d1"))]: "Don't send",
        }),
        request(card2, "resolved", {
          [draftQuestionId("d1", snapshot("d1"))]: "Send",
          [draftQuestionId("d2", snapshot("d2"))]: "Don't send",
        }),
      ],
      [],
    ),
  ).toEqual([snapshot("d2")]);

  // Card 1 declined d1, while Card 2 is still pending for d1 + d2 -> neither may be discarded.
  expect(
    unapprovedSnapshotsOnClosedCards(
      [
        request(card1, "resolved", {
          [draftQuestionId("d1", snapshot("d1"))]: "Don't send",
        }),
        request(card2, "pending"),
      ],
      [
        {
          type: "user_input_request",
          requestId: card2,
          questions: [
            { id: draftQuestionId("d1", snapshot("d1")) },
            { id: draftQuestionId("d2", snapshot("d2")) },
          ],
        },
      ],
    ),
  ).toEqual([]);
});

it.effect(
  "sends a draft approved on a newer card even when an earlier card declined the same snapshot",
  () => {
    const card1 = sendRequestId(caller.id, [snapshot("d1")]);
    const card2 = sendRequestId(caller.id, [snapshot("d1"), snapshot("d2")]);
    const discarded: Array<string> = [];
    const sent: Array<string> = [];
    const deps = Layer.mergeAll(
      Layer.mock(Google.GoogleAccountService)({
        gmailDiscardSendApproval: (id) =>
          Effect.sync(() => {
            discarded.push(id);
          }),
        gmailSendDraft: (_projectId, draftId, _chatId, snapshotId) =>
          Effect.gen(function* () {
            if (discarded.includes(snapshotId)) {
              return yield* Effect.fail({
                _tag: "GoogleAccountError",
                detail: "snapshot was discarded",
              } as never);
            }
            sent.push(draftId);
            return {
              sent: true as const,
              sourceDraftRetained: true as const,
              from: "me@example.com",
              messageId: "sent-1",
              threadId: "t1",
            };
          }),
      }),
      Layer.mock(Threads.ThreadManagementService)({
        getThreadShell: () => Effect.succeed(caller),
        getThreadRecords: () =>
          Effect.succeed({
            thread: caller,
            runs: [],
            runtimeRequests: [
              request(card1, "resolved", {
                [draftQuestionId("d1", snapshot("d1"))]: "Don't send",
              }),
              request(card2, "resolved", {
                [draftQuestionId("d1", snapshot("d1"))]: "Send",
                [draftQuestionId("d2", snapshot("d2"))]: "Don't send",
              }),
            ],
            turnItems: [],
          } as never),
      }),
      Layer.succeed(Context.McpInvocationContext, scope),
    );
    const layer = Access.HandlersLayer.layer(Handlers.layer).pipe(Layer.provideMerge(deps));
    return Effect.gen(function* () {
      const result = yield* call("studio_google_gmail_send_draft", {
        draftId: "d1",
        approvalRequestId: card2,
      });
      expect(result).toMatchObject({ sent: true });
      expect(discarded).toEqual([snapshot("d2")]);
      expect(sent).toEqual(["d1"]);
    }).pipe(Effect.provide(layer));
  },
);

it.effect(
  "preserves snapshots for update-closed cards recorded for restoration through reopen and Send",
  () =>
    Effect.scoped(
      Effect.gen(function* () {
        const card1 = sendRequestId(caller.id, [snapshot("d1")]);
        const snapshots = new Set<string>([snapshot("d1")]);
        const sent: Array<string> = [];
        let pendingClosed: ReadonlyArray<ServiceUpdateClosedQuestions.ClosedQuestion> = [
          {
            requestId: card1,
            threadId: caller.id,
            threadTitle: null,
            runId: null,
            kind: "user_input",
            text: "Send reply",
            askedAt: null,
            closedAt: "2026-11-03T08:00:00.000Z",
            reopenedAt: null,
          },
        ];
        const runtimeRequests: Array<ReturnType<typeof request>> = [request(card1, "cancelled")];
        const turnItems = [
          {
            type: "user_input_request",
            requestId: card1,
            questions: [{ id: draftQuestionId("d1", snapshot("d1")) }],
          },
        ];
        const events = yield* Queue.unbounded<unknown>();
        const cleanupRead = yield* Deferred.make<void>();
        const deps = Layer.mergeAll(
          Layer.mock(Google.GoogleAccountService)({
            gmailDiscardSendApproval: (id) =>
              Effect.sync(() => {
                snapshots.delete(id);
              }),
            gmailSendDraft: (_projectId, draftId, _chatId, snapshotId) =>
              Effect.gen(function* () {
                if (!snapshots.delete(snapshotId)) {
                  return yield* Effect.fail({
                    _tag: "GoogleAccountError",
                    detail: "The approved copy is unavailable. Show a new reply card.",
                  } as never);
                }
                sent.push(draftId);
                return {
                  sent: true as const,
                  sourceDraftRetained: true as const,
                  from: "me@example.com",
                  messageId: "sent-reopened",
                  threadId: "t1",
                };
              }),
          }),
          Layer.mock(EventSink.EventSinkV2)({
            latestSequence: () => Effect.succeed(0),
            stream: () => Stream.fromQueue(events) as never,
          }),
          Layer.mock(ProjectionStore.ProjectionStoreV2)({
            getThreadRecords: () =>
              Effect.gen(function* () {
                yield* Deferred.succeed(cleanupRead, undefined);
                return { runtimeRequests: [...runtimeRequests], turnItems } as never;
              }),
          }),
          Layer.mock(ServiceUpdateClosedQuestions.ServiceUpdateClosedQuestions)({
            bootId: "test-boot",
            pending: Effect.sync(() => pendingClosed),
          }),
          Layer.mock(Threads.ThreadManagementService)({
            getThreadShell: () => Effect.succeed(caller),
            getThreadRecords: () =>
              Effect.succeed({
                thread: caller,
                runs: [],
                runtimeRequests: [...runtimeRequests],
                turnItems,
              } as never),
          }),
          Layer.succeed(Context.McpInvocationContext, scope),
        );
        const layer = Access.HandlersLayer.layer(Handlers.layer).pipe(Layer.provideMerge(deps));

        yield* Effect.gen(function* () {
          yield* startSendApprovalCleanup;
          yield* Queue.offer(events, {
            sequence: 1,
            event: {
              type: "runtime-request.updated",
              threadId: caller.id,
              payload: request(card1, "cancelled"),
            },
          });
          yield* Deferred.await(cleanupRead);
          yield* Effect.yieldNow;
          // Update preparation recorded the card for restoration, so cleanup keeps the snapshot.
          expect(snapshots.has(snapshot("d1"))).toBe(true);

          // Update finishes: the card reopens, restoration marks it reopened, and the person clicks Send.
          const reopenedId = `update-reopen:${card1}`;
          runtimeRequests.push(
            request(reopenedId, "resolved", {
              [draftQuestionId("d1", snapshot("d1"))]: "Send",
            }),
          );
          pendingClosed = [];

          const result = yield* call("studio_google_gmail_send_draft", {
            draftId: "d1",
            approvalRequestId: reopenedId,
          });
          expect(result).toMatchObject({ sent: true });
          expect(sent).toEqual(["d1"]);
          expect(snapshots.has(snapshot("d1"))).toBe(false);
        }).pipe(Effect.provide(layer));
      }),
    ),
);

it.effect(
  "serializes background cleanup and overlapping proposal publication so reused snapshots are never deleted",
  () =>
    Effect.scoped(
      Effect.gen(function* () {
        const card1 = sendRequestId(caller.id, [snapshot("d1")]);
        const card2 = sendRequestId(caller.id, [snapshot("d1"), snapshot("d2")]);
        const snapshots = new Set<string>([snapshot("d1")]);
        const sent: Array<string> = [];
        const runtimeRequests: Array<ReturnType<typeof request>> = [
          request(card1, "resolved", {
            [draftQuestionId("d1", snapshot("d1"))]: "Don't send",
          }),
        ];
        const turnItems: Array<{
          readonly type: string;
          readonly requestId: string;
          readonly questions: ReadonlyArray<{ readonly id: string }>;
        }> = [
          {
            type: "user_input_request",
            requestId: card1,
            questions: [{ id: draftQuestionId("d1", snapshot("d1")) }],
          },
        ];
        const events = yield* Queue.unbounded<unknown>();
        const cleanupPaused = yield* Deferred.make<void>();
        const resumeCleanup = yield* Deferred.make<void>();

        const deps = Layer.mergeAll(
          Layer.mock(Google.GoogleAccountService)({
            gmailPrepareSend: (_projectId, _chatId, draftId) =>
              Effect.sync(() => {
                const id = snapshot(draftId);
                snapshots.add(id);
                return {
                  draftId,
                  snapshotId: id,
                  headers: "to: dana@example.com",
                  messageId: `m-${draftId}`,
                  threadId: "t1",
                  to: "dana@example.com",
                  subject: "Re: Lunch",
                  body: `Reply ${draftId}`,
                  from: "me@example.com",
                };
              }),
            gmailDiscardSendApproval: (id) =>
              Effect.sync(() => {
                snapshots.delete(id);
              }),
            gmailSendDraft: (_projectId, draftId, _chatId, snapshotId) =>
              Effect.gen(function* () {
                if (!snapshots.delete(snapshotId)) {
                  return yield* Effect.fail({
                    _tag: "GoogleAccountError",
                    detail: "The approved copy is unavailable. Show a new reply card.",
                  } as never);
                }
                sent.push(draftId);
                return {
                  sent: true as const,
                  sourceDraftRetained: true as const,
                  from: "me@example.com",
                  messageId: "sent-reused",
                  threadId: "t1",
                };
              }),
          }),
          Layer.mock(EventSink.EventSinkV2)({
            latestSequence: () => Effect.succeed(0),
            stream: () => Stream.fromQueue(events) as never,
          }),
          Layer.mock(ProjectionStore.ProjectionStoreV2)({
            getThreadRecords: () =>
              Effect.gen(function* () {
                const records = {
                  runtimeRequests: [...runtimeRequests],
                  turnItems: [...turnItems],
                };
                yield* Deferred.succeed(cleanupPaused, undefined);
                yield* Deferred.await(resumeCleanup);
                return records as never;
              }),
          }),
          Layer.mock(ServiceUpdateClosedQuestions.ServiceUpdateClosedQuestions)({
            bootId: "test-boot",
            pending: Effect.succeed([]),
          }),
          Layer.mock(Threads.ThreadManagementService)({
            getThreadShell: () => Effect.succeed(caller),
            getThreadRecords: () =>
              Effect.succeed({
                thread: caller,
                runs: [
                  {
                    id: RunId.make("run:mcp-test"),
                    ordinal: 1,
                    status: "running",
                    rootNodeId: NodeId.make("node:root"),
                    providerInstanceId: ProviderInstanceId.make("codex"),
                    activeAttemptId: null,
                    createdAt: EPOCH,
                  },
                ],
                runtimeRequests: [...runtimeRequests],
                turnItems: [...turnItems],
              } as never),
            dispatch: (command) =>
              Effect.sync(() => {
                if (command.type === "user_input_request.record") {
                  runtimeRequests.push(request(command.requestId, "pending"));
                  turnItems.push({
                    type: "user_input_request",
                    requestId: command.requestId,
                    questions: command.questions.map((q) => ({ id: q.id })),
                  });
                }
                return { sequence: 2 } as never;
              }),
          }),
          Layer.succeed(Context.McpInvocationContext, scope),
        );
        const layer = Access.HandlersLayer.layer(Handlers.layer).pipe(Layer.provideMerge(deps));

        yield* Effect.gen(function* () {
          yield* startSendApprovalCleanup;
          yield* Queue.offer(events, {
            sequence: 1,
            event: {
              type: "runtime-request.updated",
              threadId: caller.id,
              payload: runtimeRequests[0]!,
            },
          });
          // Pause background cleanup right after it reads the projection and before it discards.
          yield* Deferred.await(cleanupPaused);

          // Start an overlapping proposal that reuses d1's snapshot alongside d2.
          const proposeFiber = yield* Effect.forkChild(
            call("studio_google_gmail_propose_send", { draftIds: ["d1", "d2"] }),
          );
          yield* Effect.yieldNow;

          // Release cleanup; per-thread serialization ensures cleanup finishes before proposal writes.
          yield* Deferred.succeed(resumeCleanup, undefined);
          const proposed = yield* Fiber.join(proposeFiber);
          expect(proposed).toMatchObject({ approvalRequestId: card2, status: "asked" });
          expect(snapshots.has(snapshot("d1"))).toBe(true);
          expect(snapshots.has(snapshot("d2"))).toBe(true);

          // Approve the new card and send d1; the reused snapshot must still be consumable.
          runtimeRequests[1] = request(card2, "resolved", {
            [draftQuestionId("d1", snapshot("d1"))]: "Send",
            [draftQuestionId("d2", snapshot("d2"))]: "Don't send",
          });
          const result = yield* call("studio_google_gmail_send_draft", {
            draftId: "d1",
            approvalRequestId: card2,
          });
          expect(result).toMatchObject({ sent: true });
          expect(sent).toEqual(["d1"]);
        }).pipe(Effect.provide(layer));
      }),
    ),
);

it.effect(
  "preserves a snapshot when reopen publishes the replacement card and marks the entry reopened mid-cleanup",
  () =>
    Effect.scoped(
      Effect.gen(function* () {
        const card1 = sendRequestId(caller.id, [snapshot("d1")]);
        const reopenedId = `update-reopen:${card1}`;
        const snapshots = new Set<string>([snapshot("d1")]);
        const sent: Array<string> = [];
        const runtimeRequests: Array<ReturnType<typeof request>> = [request(card1, "cancelled")];
        const turnItems: Array<{
          readonly type: string;
          readonly requestId: string;
          readonly questions: ReadonlyArray<{ readonly id: string }>;
        }> = [
          {
            type: "user_input_request",
            requestId: card1,
            questions: [{ id: draftQuestionId("d1", snapshot("d1")) }],
          },
        ];
        let pendingClosed: ReadonlyArray<ServiceUpdateClosedQuestions.ClosedQuestion> = [
          {
            requestId: card1,
            threadId: caller.id,
            threadTitle: "Test",
            runId: "run:mcp-test",
            kind: "user_input",
            text: "Send reply?",
            askedAt: "2026-01-01T00:00:00.000Z",
            closedAt: "2026-01-01T00:00:00.000Z",
            reopenedAt: null,
          },
        ];
        const events = yield* Queue.unbounded<unknown>();
        const afterProjectionRead = yield* Deferred.make<void>();
        const resumeCleanup = yield* Deferred.make<void>();

        const deps = Layer.mergeAll(
          Layer.mock(Google.GoogleAccountService)({
            gmailDiscardSendApproval: (id) =>
              Effect.sync(() => {
                snapshots.delete(id);
              }),
            gmailSendDraft: (_projectId, draftId, _chatId, snapshotId) =>
              Effect.gen(function* () {
                if (!snapshots.delete(snapshotId)) {
                  return yield* Effect.fail({
                    _tag: "GoogleAccountError",
                    detail: "The approved copy is unavailable. Show a new reply card.",
                  } as never);
                }
                sent.push(draftId);
                return {
                  sent: true as const,
                  sourceDraftRetained: true as const,
                  from: "me@example.com",
                  messageId: "sent-reopened-race",
                  threadId: "t1",
                };
              }),
          }),
          Layer.mock(EventSink.EventSinkV2)({
            latestSequence: () => Effect.succeed(0),
            stream: () => Stream.fromQueue(events) as never,
          }),
          Layer.mock(ProjectionStore.ProjectionStoreV2)({
            getThreadRecords: () =>
              Effect.gen(function* () {
                const records = {
                  runtimeRequests: [...runtimeRequests],
                  turnItems: [...turnItems],
                };
                yield* Deferred.succeed(afterProjectionRead, undefined);
                yield* Deferred.await(resumeCleanup);
                return records as never;
              }),
          }),
          Layer.mock(ServiceUpdateClosedQuestions.ServiceUpdateClosedQuestions)({
            bootId: "test-boot",
            pending: Effect.sync(() => pendingClosed),
            pendingIfReadable: Effect.sync(() => Option.some(pendingClosed)),
          }),
          Layer.mock(Threads.ThreadManagementService)({
            getThreadShell: () => Effect.succeed(caller),
            getThreadRecords: () =>
              Effect.succeed({
                thread: caller,
                runs: [],
                runtimeRequests: [...runtimeRequests],
                turnItems: [...turnItems],
              } as never),
          }),
          Layer.succeed(Context.McpInvocationContext, scope),
        );
        const layer = Access.HandlersLayer.layer(Handlers.layer).pipe(Layer.provideMerge(deps));

        yield* Effect.gen(function* () {
          yield* startSendApprovalCleanup;
          yield* Queue.offer(events, {
            sequence: 1,
            event: {
              type: "runtime-request.updated",
              threadId: caller.id,
              payload: request(card1, "cancelled"),
            },
          });
          // Pause cleanup right after it read the old closed projection.
          yield* Deferred.await(afterProjectionRead);

          // Reopen publishes the replacement card and marks the restoration entry reopened before cleanup finishes.
          runtimeRequests.push(request(reopenedId, "pending"));
          turnItems.push({
            type: "user_input_request",
            requestId: reopenedId,
            questions: [{ id: draftQuestionId("d1", snapshot("d1")) }],
          });
          pendingClosed = [];

          // Release cleanup; it must still preserve the snapshot.
          yield* Deferred.succeed(resumeCleanup, undefined);
          yield* Effect.yieldNow;
          expect(snapshots.has(snapshot("d1"))).toBe(true);

          // The person approves the reopened card and Send succeeds.
          runtimeRequests[1] = request(reopenedId, "resolved", {
            [draftQuestionId("d1", snapshot("d1"))]: "Send",
          });
          const result = yield* call("studio_google_gmail_send_draft", {
            draftId: "d1",
            approvalRequestId: reopenedId,
          });
          expect(result).toMatchObject({ sent: true });
          expect(sent).toEqual(["d1"]);
        }).pipe(Effect.provide(layer));
      }),
    ),
);

it.effect("preserves snapshots when the restoration record file is unreadable", () =>
  Effect.scoped(
    Effect.gen(function* () {
      const card1 = sendRequestId(caller.id, [snapshot("d1")]);
      const snapshots = new Set<string>([snapshot("d1")]);
      const events = yield* Queue.unbounded<unknown>();
      const readAttempted = yield* Deferred.make<void>();

      const deps = Layer.mergeAll(
        Layer.mock(Google.GoogleAccountService)({
          gmailDiscardSendApproval: (id) =>
            Effect.sync(() => {
              snapshots.delete(id);
            }),
        }),
        Layer.mock(EventSink.EventSinkV2)({
          latestSequence: () => Effect.succeed(0),
          stream: () => Stream.fromQueue(events) as never,
        }),
        Layer.mock(ProjectionStore.ProjectionStoreV2)({
          getThreadRecords: () =>
            Effect.succeed({
              runtimeRequests: [request(card1, "cancelled")],
              turnItems: [
                {
                  type: "user_input_request",
                  requestId: card1,
                  questions: [{ id: draftQuestionId("d1", snapshot("d1")) }],
                },
              ],
            } as never),
        }),
        Layer.mock(ServiceUpdateClosedQuestions.ServiceUpdateClosedQuestions)({
          bootId: "test-boot",
          pending: Effect.succeed([]),
          pendingIfReadable: Effect.gen(function* () {
            yield* Deferred.succeed(readAttempted, undefined);
            return Option.none();
          }),
        }),
      );

      yield* Effect.gen(function* () {
        yield* startSendApprovalCleanup;
        yield* Queue.offer(events, {
          sequence: 1,
          event: {
            type: "runtime-request.updated",
            threadId: caller.id,
            payload: request(card1, "cancelled"),
          },
        });
        yield* Deferred.await(readAttempted);
        yield* Effect.yieldNow;
        expect(snapshots.has(snapshot("d1"))).toBe(true);
      }).pipe(Effect.provide(deps));
    }),
  ),
);

it.effect(
  "re-reads the projection when another card completes record, close, and reopen mid-cleanup",
  () =>
    Effect.scoped(
      Effect.gen(function* () {
        const fs = yield* FileSystem.FileSystem;
        const path = yield* Path.Path;
        const folder = yield* fs.makeTempDirectoryScoped({ prefix: "send-approval-reopen-cycle-" });
        const store = yield* ServiceUpdateClosedQuestions.makeWithPath(
          path.join(folder, "closed-questions.json"),
        );

        const triggerCard = sendRequestId(caller.id, [snapshot("d2")]);
        const cardB = sendRequestId(caller.id, [snapshot("d1")]);
        const reopenedCardB = `update-reopen:${cardB}`;
        const snapshots = new Set<string>([snapshot("d1"), snapshot("d2")]);
        const sent: Array<string> = [];
        const events = yield* Queue.unbounded<unknown>();
        const projectionEntered = yield* Deferred.make<void>();
        const allowProjection = yield* Deferred.make<void>();
        const capturedProjection = yield* Deferred.make<void>();
        const allowReturn = yield* Deferred.make<void>();
        const triggerDiscarded = yield* Deferred.make<void>();

        const runtimeRequests: Array<ReturnType<typeof request>> = [
          request(triggerCard, "cancelled"),
          request(cardB, "pending"),
        ];
        const turnItems: Array<{
          readonly type: "user_input_request";
          readonly requestId: string;
          readonly questions: ReadonlyArray<{ readonly id: string }>;
        }> = [
          {
            type: "user_input_request",
            requestId: triggerCard,
            questions: [{ id: draftQuestionId("d2", snapshot("d2")) }],
          },
          {
            type: "user_input_request",
            requestId: cardB,
            questions: [{ id: draftQuestionId("d1", snapshot("d1")) }],
          },
        ];
        let reads = 0;

        const deps = Layer.mergeAll(
          Layer.succeed(ServiceUpdateClosedQuestions.ServiceUpdateClosedQuestions, store),
          Layer.mock(Google.GoogleAccountService)({
            gmailDiscardSendApproval: (id) =>
              Effect.gen(function* () {
                snapshots.delete(id);
                if (id === snapshot("d2")) {
                  yield* Deferred.succeed(triggerDiscarded, undefined);
                }
              }),
            gmailSendDraft: (_projectId, draftId, _chatId, snapshotId) =>
              Effect.gen(function* () {
                if (!snapshots.delete(snapshotId)) {
                  return yield* Effect.fail({
                    _tag: "GoogleAccountError",
                    detail: "The approved copy is unavailable. Show a new reply card.",
                  } as never);
                }
                sent.push(draftId);
                return {
                  sent: true as const,
                  sourceDraftRetained: true as const,
                  from: "me@example.com",
                  messageId: "msg-reopened-b",
                  threadId: "t1",
                };
              }),
          }),
          Layer.mock(EventSink.EventSinkV2)({
            latestSequence: () => Effect.succeed(0),
            stream: () => Stream.fromQueue(events) as never,
          }),
          Layer.mock(ProjectionStore.ProjectionStoreV2)({
            getThreadRecords: () =>
              Effect.gen(function* () {
                reads += 1;
                if (reads === 1) {
                  yield* Deferred.succeed(projectionEntered, undefined);
                  yield* Deferred.await(allowProjection);
                  const stale = {
                    runtimeRequests: [...runtimeRequests],
                    turnItems: [...turnItems],
                  };
                  yield* Deferred.succeed(capturedProjection, undefined);
                  yield* Deferred.await(allowReturn);
                  return stale as never;
                }
                return {
                  runtimeRequests: [...runtimeRequests],
                  turnItems: [...turnItems],
                } as never;
              }),
          }),
          Layer.mock(Threads.ThreadManagementService)({
            getThreadShell: () => Effect.succeed(caller),
            getThreadRecords: () =>
              Effect.succeed({
                thread: caller,
                runs: [],
                runtimeRequests: [...runtimeRequests],
                turnItems: [...turnItems],
              } as never),
          }),
          Layer.succeed(Context.McpInvocationContext, scope),
        );
        const layer = Access.HandlersLayer.layer(Handlers.layer).pipe(Layer.provideMerge(deps));

        yield* Effect.gen(function* () {
          yield* startSendApprovalCleanup;
          yield* Queue.offer(events, {
            sequence: 1,
            event: {
              type: "runtime-request.updated",
              threadId: caller.id,
              payload: runtimeRequests[0],
            },
          });
          // Cleanup has read `before` (empty pending) and entered its first projection read.
          yield* Deferred.await(projectionEntered);
          expect(yield* store.pending).toEqual([]);

          // Update preparation records card B and closes it before projection read #1 captures.
          const now = DateTime.formatIso(yield* DateTime.now);
          expect(
            yield* store.record([
              {
                requestId: cardB,
                threadId: caller.id,
                threadTitle: null,
                runId: null,
                kind: "user_input",
                text: "Send reply?",
                askedAt: now,
                closedAt: now,
                reopenedAt: null,
              },
            ]),
          ).toBe(true);
          runtimeRequests[1] = request(cardB, "cancelled");
          yield* Deferred.succeed(allowProjection, undefined);
          yield* Deferred.await(capturedProjection);

          // Restoration publishes card B's replacement and marks it reopened before read #1 returns.
          runtimeRequests.push(request(reopenedCardB, "pending"));
          turnItems.push({
            type: "user_input_request",
            requestId: reopenedCardB,
            questions: [{ id: draftQuestionId("d1", snapshot("d1")) }],
          });
          expect(yield* store.markReopened([{ requestId: cardB, by: "card" }])).toBe(true);
          expect(yield* store.pending).toEqual([]);

          // Release read #1: cleanup must see the changed fingerprint, re-read the projection,
          // discard triggerCard's unapproved snapshot, and preserve card B's snapshot.
          yield* Deferred.succeed(allowReturn, undefined);
          yield* Deferred.await(triggerDiscarded);
          expect(reads).toBeGreaterThanOrEqual(2);
          expect(snapshots.has(snapshot("d2"))).toBe(false);
          expect(snapshots.has(snapshot("d1"))).toBe(true);

          // The user approves card B's replacement and Send succeeds.
          runtimeRequests[2] = request(reopenedCardB, "resolved", {
            [draftQuestionId("d1", snapshot("d1"))]: "Send",
          });
          const result = yield* call("studio_google_gmail_send_draft", {
            draftId: "d1",
            approvalRequestId: reopenedCardB,
          });
          expect(result).toMatchObject({ sent: true });
          expect(sent).toEqual(["d1"]);
        }).pipe(Effect.provide(layer));
      }).pipe(Effect.provide(NodeServices.layer)),
    ),
);
