import { describe, expect, it } from "@effect/vitest";
import {
  type CardAnswerProvenance,
  EnvironmentId,
  NodeId,
  ProviderInstanceId,
  RunId,
  RuntimeRequestId,
  SlackError,
  ThreadId,
} from "@specweave-studio/contracts";
import { TEAM_RULES_NONE } from "@specweave-studio/shared/teamRules";
import * as DateTime from "effect/DateTime";
import * as Deferred from "effect/Deferred";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Queue from "effect/Queue";
import * as Stream from "effect/Stream";
import * as TestClock from "effect/testing/TestClock";
import * as ServerSecretStore from "../../../auth/ServerSecretStore.ts";
import * as Slack from "../../../integrations/slack/SlackAccountService.ts";
import * as SlackSendApproval from "../../../integrations/slack/SlackSendApproval.ts";
import {
  cardAnswerAllowed,
  mcpCallerProvenance,
} from "../../../orchestration-v2/CardAnswerGate.ts";
import * as EventSink from "../../../orchestration-v2/EventSink.ts";
import * as ProjectionStore from "../../../orchestration-v2/ProjectionStore.ts";
import * as Threads from "../../../orchestration-v2/ThreadManagementService.ts";
import * as ServiceUpdateClosedQuestions from "../../../serviceUpdate/ServiceUpdateClosedQuestions.ts";
import { TeamRules, teamRulesOf } from "../../../teamRules/TeamRules.ts";
import * as Context from "../../McpInvocationContext.ts";
import * as Access from "../../McpToolAccess.ts";
import { liveThreadShell } from "../../McpToolAccess.testkit.ts";
import * as Handlers from "./handlers.ts";
import {
  messageQuestionId,
  SEND_LABEL,
  SKIP_LABEL,
  sendQuestion,
  sendRefusal,
  sendRequestId,
  startSendApprovalCleanup,
  unapprovedSnapshotsOnClosedCards,
} from "./sendApproval.ts";
import { SlackToolkit } from "./tools.ts";

const EPOCH = DateTime.makeUnsafe("2026-12-10T08:00:00.000Z");
const caller = liveThreadShell(ThreadId.make("film-thread"));
const snapshot = (fill: string) => fill.repeat(64);

type Request = {
  readonly id: RuntimeRequestId;
  readonly kind: "user_input";
  readonly status: "pending" | "resolved" | "cancelled";
  readonly answers?: Record<string, unknown>;
};

const request = (
  id: string,
  status: Request["status"],
  answers?: Record<string, unknown>,
): Request => ({
  id: RuntimeRequestId.make(id),
  kind: "user_input",
  status,
  ...(answers === undefined ? {} : { answers }),
});

describe("the Slack send card", () => {
  const card = sendRequestId(caller.id, snapshot("a"));
  const question = messageQuestionId(snapshot("a"));

  it("holds the workspace, channel, thread and exact text, with Send and Don't send", () => {
    const text = "Ship it.\n```\nnot the end of the message";
    const shown = sendQuestion({
      snapshotId: snapshot("a"),
      workspace: "Acme",
      channelId: "C1",
      channelName: "launch",
      threadTs: "1712345678.000100",
      text,
    });
    expect(card).toMatch(/^slack-send:v1:film-thread:[a-f0-9]{16}$/u);
    expect(shown).toMatchObject({
      id: question,
      header: "Thread reply in #launch in Acme",
      allowCustomAnswer: true,
    });
    expect(shown.question).toContain("#launch (Acme)");
    expect(shown.question).toContain("1712345678.000100");
    expect(shown.question).toContain(text);
    // The fence is longer than any backtick run in the text, so the text cannot close it.
    expect(shown.question).toContain("````text\n");
    expect(shown.options.map((option) => option.label)).toEqual(["Send", "Don't send"]);
  });

  it("is answered by the person only; anyone may decline it", () => {
    const answered = { request: { id: card, kind: "user_input" as const } };
    const person: CardAnswerProvenance = { presence: "person", route: "own-app" };
    const system: CardAnswerProvenance = { presence: "system", route: "server" };
    const send = { answers: { [question]: SEND_LABEL } };
    expect(cardAnswerAllowed(answered, send, person)).toBe(true);
    for (const by of [system, mcpCallerProvenance("thread:agent"), undefined]) {
      expect(cardAnswerAllowed(answered, send, by)).toBe(false);
      expect(cardAnswerAllowed(answered, { answers: { [question]: "send it" } }, by)).toBe(false);
      expect(cardAnswerAllowed(answered, { answers: { [question]: SKIP_LABEL } }, by)).toBe(true);
    }
  });

  it("allows a send only for Send on this thread's card, also as an update reopened it", () => {
    const base = { threadId: caller.id, approvalRequestId: card, snapshotId: snapshot("a") };
    expect(
      sendRefusal({ ...base, requests: [request(card, "resolved", { [question]: "Send" })] }),
    ).toBeNull();
    expect(
      sendRefusal({
        ...base,
        approvalRequestId: `update-reopen:${card}`,
        requests: [
          request(card, "cancelled"),
          request(`update-reopen:${card}`, "resolved", { [question]: ["Send"] }),
        ],
      }),
    ).toBeNull();
    for (const [requests, message] of [
      [[request(card, "pending")], /not answered/u],
      [[request(card, "resolved", { [question]: "Don't send" })], /did not choose Send/u],
      [[request(card, "resolved", { [question]: "Send, but say Friday" })], /did not choose Send/u],
      [[request(card, "cancelled")], /no answer/u],
      [[], /not found/u],
    ] as const) {
      expect(sendRefusal({ ...base, requests })).toMatch(message);
    }
    const other = sendRequestId(ThreadId.make("another-thread"), snapshot("a"));
    expect(
      sendRefusal({
        ...base,
        approvalRequestId: other,
        requests: [request(other, "resolved", { [question]: "Send" })],
      }),
    ).toMatch(/not a Slack send card from this thread/u);
  });

  it("drops copies only on closed cards nobody approved", () => {
    const [a, b, c] = [snapshot("1"), snapshot("2"), snapshot("3")];
    const [cardA, cardB, cardC] = [a, b, c].map((id) => sendRequestId(caller.id, id));
    expect(
      unapprovedSnapshotsOnClosedCards(
        [
          request(cardA!, "resolved", { [messageQuestionId(a)]: "Send" }),
          request(cardB!, "resolved", { [messageQuestionId(b)]: "Don't send" }),
          request(cardC!, "pending"),
        ],
        [
          {
            type: "user_input_request",
            requestId: cardC!,
            questions: [{ id: messageQuestionId(c) }],
          },
        ],
      ),
    ).toEqual([b]);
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

const memorySecrets = () => {
  const values = new Map<string, Uint8Array>();
  return {
    values,
    layer: Layer.succeed(ServerSecretStore.ServerSecretStore, {
      get: (name: string) => Effect.sync(() => Option.fromNullishOr(values.get(name))),
      set: (name: string, value: Uint8Array) => Effect.sync(() => void values.set(name, value)),
      create: (name: string, value: Uint8Array) =>
        Effect.suspend(() => {
          if (values.has(name))
            return Effect.fail(
              new ServerSecretStore.SecretStorePersistError({ resource: name, cause: "EEXIST" }),
            );
          values.set(name, value);
          return Effect.void;
        }),
      remove: (name: string) => Effect.sync(() => void values.delete(name)),
      getOrCreateRandom: () => Effect.die("unused"),
    }),
  };
};

/**
 * A thread with a live turn, a fake Slack account and the real copy store.
 * A recorded card lands in the thread as pending; `answer` resolves it.
 */
const fixture = () => {
  const posted: Array<{
    channel: string;
    text: string;
    teamId: string;
    threadTs?: string | undefined;
  }> = [];
  const dispatched: Array<{ requestId: string; questions: ReadonlyArray<{ id: string }> }> = [];
  const runtimeRequests: Array<Request> = [];
  const turnItems: Array<{
    type: string;
    requestId: string;
    questions: ReadonlyArray<{ id: string }>;
  }> = [];
  /** `switchAfterResolve`: the workspace another sign-in puts in place once a channel is found. */
  const workspace: {
    teamId: string;
    connected: boolean;
    channelId: string;
    switchAfterResolve?: string;
    /** The workspace changes after the status read, before the channel lookup. */
    switchBeforeResolve?: string;
  } = { teamId: "T1", connected: true, channelId: "C1" };
  /** Whether the thread has a live turn, and whether recording a card works. */
  const turn = { live: true, dispatchFails: false };
  const secrets = memorySecrets();
  const deps = Layer.mergeAll(
    Layer.mock(Slack.SlackAccountService)({
      status: Effect.sync(
        () =>
          ({
            connectionState: workspace.connected ? "connected" : "needs-sign-in",
            workspace: { teamId: workspace.teamId, name: "Acme", url: null },
          }) as never,
      ),
      resolveChannel: (_projectId, channel) =>
        workspace.connected
          ? Effect.sync(() => {
              if (workspace.switchBeforeResolve !== undefined) {
                workspace.teamId = workspace.switchBeforeResolve;
              }
              const found = {
                workspace: "Acme",
                teamId: workspace.teamId,
                channel: {
                  id: channel.startsWith("#") ? workspace.channelId : channel,
                  name: "launch",
                },
              };
              if (workspace.switchAfterResolve !== undefined) {
                workspace.teamId = workspace.switchAfterResolve;
              }
              return found;
            })
          : Effect.fail(new SlackError({ detail: "Slack ended Persi's access. Sign in again." })),
      postMessage: (_projectId, input) =>
        Effect.sync(() => {
          posted.push(input);
          return {
            workspace: "Acme",
            channel: { id: input.channel, name: "launch" },
            ts: "1712345678.000200",
            permalink: null,
          };
        }),
    }),
    SlackSendApproval.layer.pipe(Layer.provide(secrets.layer)),
    Layer.mock(Threads.ThreadManagementService)({
      getThreadShell: () => Effect.succeed(caller),
      getThreadRecords: () =>
        Effect.succeed({
          thread: caller,
          runs: turn.live
            ? [
                {
                  id: RunId.make("run:mcp-test"),
                  ordinal: 1,
                  status: "running",
                  rootNodeId: NodeId.make("node:root"),
                  providerInstanceId: ProviderInstanceId.make("codex"),
                  activeAttemptId: null,
                  createdAt: EPOCH,
                },
              ]
            : [],
          runtimeRequests: [...runtimeRequests],
          turnItems: [...turnItems],
        } as never),
      dispatch: (command) =>
        Effect.suspend(() => {
          if (turn.dispatchFails) return Effect.fail(new Error("dispatch failed") as never);
          const recorded = command as unknown as {
            requestId: string;
            questions: ReadonlyArray<{ id: string }>;
          };
          dispatched.push(recorded);
          runtimeRequests.push(request(recorded.requestId, "pending"));
          turnItems.push({
            type: "user_input_request",
            requestId: recorded.requestId,
            questions: recorded.questions,
          });
          return Effect.succeed({ sequence: 1 } as never);
        }),
    }),
    Layer.succeed(Context.McpInvocationContext, scope),
  );
  const answer = (requestId: string, value: unknown) => {
    const index = runtimeRequests.findIndex((entry) => entry.id === requestId);
    const questions = turnItems.find((item) => item.requestId === requestId)?.questions ?? [];
    runtimeRequests[index] = request(
      requestId,
      "resolved",
      Object.fromEntries(questions.map((entry) => [entry.id, value])),
    );
  };
  return {
    posted,
    dispatched,
    runtimeRequests,
    turnItems,
    workspace,
    turn,
    secrets,
    answer,
    layer: Access.HandlersLayer.layer(Handlers.layer).pipe(Layer.provideMerge(deps)),
  };
};

const call = (name: "studio_slack_propose_send" | "studio_slack_send_message", params: unknown) =>
  Effect.gen(function* () {
    const toolkit = yield* SlackToolkit;
    const result = yield* toolkit
      .handle(name as "studio_slack_send_message", params as never)
      .pipe(
        Stream.unwrap,
        Stream.runCollect,
        Effect.provideService(TeamRules, teamRulesOf(TEAM_RULES_NONE)),
      );
    return result.at(-1)?.result as Record<string, unknown>;
  });

it.effect("shows one card with the exact text and posts it once after the person's Send", () => {
  const f = fixture();
  return Effect.gen(function* () {
    const proposed = yield* call("studio_slack_propose_send", {
      channel: "#launch",
      text: "The film is ready for review.",
    });
    expect(proposed).toMatchObject({ status: "asked", workspace: "Acme" });
    const approvalRequestId = proposed.approvalRequestId as string;
    expect(f.dispatched).toHaveLength(1);
    expect(f.dispatched[0]).toMatchObject({
      requestId: approvalRequestId,
      questions: [{ question: expect.stringContaining("The film is ready for review.") }],
    });
    // Asking again finds the same card.
    expect(
      yield* call("studio_slack_propose_send", {
        channel: "#launch",
        text: "The film is ready for review.",
      }),
    ).toMatchObject({ approvalRequestId, status: "asked" });
    expect(f.dispatched).toHaveLength(1);

    const early = yield* call("studio_slack_send_message", { approvalRequestId });
    expect(early).toMatchObject({ code: "capability_denied" });
    expect(String(early.message)).toMatch(/not answered/u);

    f.answer(approvalRequestId, "Send");
    const sent = yield* call("studio_slack_send_message", { approvalRequestId });
    expect(sent).toMatchObject({ sent: true, ts: "1712345678.000200" });
    expect(f.posted).toEqual([
      { channel: "C1", text: "The film is ready for review.", teamId: "T1" },
    ]);

    const again = yield* call("studio_slack_send_message", { approvalRequestId });
    expect(again).toMatchObject({ code: "invalid_request" });
    expect(f.posted).toHaveLength(1);
  }).pipe(Effect.provide(f.layer));
});

it.effect("shows no card when the workspace changed after the channel was found", () => {
  const f = fixture();
  f.workspace.switchAfterResolve = "T2";
  return Effect.gen(function* () {
    const proposed = yield* call("studio_slack_propose_send", {
      channel: "#launch",
      text: "Ready.",
    });
    expect(proposed).toMatchObject({ code: "invalid_request" });
    expect(String(proposed.message)).toMatch(/workspace on this machine changed/u);
    expect(f.dispatched).toEqual([]);
  }).pipe(Effect.provide(f.layer));
});

it.effect("posts nothing for Don't send, a typed answer or another thread's card", () => {
  const f = fixture();
  return Effect.gen(function* () {
    const first = yield* call("studio_slack_propose_send", { channel: "#launch", text: "One" });
    const second = yield* call("studio_slack_propose_send", { channel: "#launch", text: "Two" });
    f.answer(first.approvalRequestId as string, "Don't send");
    f.answer(second.approvalRequestId as string, "Send, but say Friday");
    for (const approvalRequestId of [
      first.approvalRequestId,
      second.approvalRequestId,
      sendRequestId(ThreadId.make("another-thread"), snapshot("a")),
      "ask-user:film-thread:1",
    ]) {
      const refused = yield* call("studio_slack_send_message", { approvalRequestId });
      expect(refused).toMatchObject({ code: "capability_denied" });
    }
    expect(f.posted).toEqual([]);
  }).pipe(Effect.provide(f.layer));
});

it.effect("needs a new card for changed text; the old Send posts only the old text", () => {
  const f = fixture();
  return Effect.gen(function* () {
    const old = yield* call("studio_slack_propose_send", { channel: "#launch", text: "Monday" });
    f.answer(old.approvalRequestId as string, "Send");
    const changed = yield* call("studio_slack_propose_send", {
      channel: "#launch",
      text: "Tuesday",
    });
    expect(changed).toMatchObject({ status: "asked" });
    expect(changed.approvalRequestId).not.toBe(old.approvalRequestId);
    expect(
      yield* call("studio_slack_send_message", { approvalRequestId: changed.approvalRequestId }),
    ).toMatchObject({ code: "capability_denied" });
    yield* call("studio_slack_send_message", { approvalRequestId: old.approvalRequestId });
    expect(f.posted.map((entry) => entry.text)).toEqual(["Monday"]);
  }).pipe(Effect.provide(f.layer));
});

it.effect(
  "refuses a send after the workspace changed, and keeps the copy for when it is back",
  () => {
    const f = fixture();
    return Effect.gen(function* () {
      const card = yield* call("studio_slack_propose_send", {
        channel: "#launch",
        text: "Ready.",
        threadTs: "1712345678.000100",
      });
      f.answer(card.approvalRequestId as string, "Send");
      f.workspace.teamId = "T2";
      const switched = yield* call("studio_slack_send_message", {
        approvalRequestId: card.approvalRequestId,
      });
      expect(String(switched.message)).toMatch(/workspace on this machine changed/u);
      f.workspace.teamId = "T1";
      f.workspace.connected = false;
      const signedOut = yield* call("studio_slack_send_message", {
        approvalRequestId: card.approvalRequestId,
      });
      expect(signedOut).toMatchObject({ code: "invalid_request" });
      expect(f.posted).toEqual([]);
      f.workspace.connected = true;
      yield* call("studio_slack_send_message", { approvalRequestId: card.approvalRequestId });
      expect(f.posted).toEqual([
        { channel: "C1", text: "Ready.", teamId: "T1", threadTs: "1712345678.000100" },
      ]);
    }).pipe(Effect.provide(f.layer));
  },
);

it.effect(
  "refuses a send when the workspace changes between the status read and the channel lookup",
  () => {
    const f = fixture();
    return Effect.gen(function* () {
      const card = yield* call("studio_slack_propose_send", { channel: "#launch", text: "Ready." });
      f.answer(card.approvalRequestId as string, "Send");
      f.workspace.switchBeforeResolve = "T2";
      const switched = yield* call("studio_slack_send_message", {
        approvalRequestId: card.approvalRequestId,
      });
      expect(String(switched.message)).toMatch(/workspace on this machine changed/u);
      expect(f.posted).toEqual([]);
      // The refusal ran before the single-use marker, so the copy still works once it is back.
      delete f.workspace.switchBeforeResolve;
      f.workspace.teamId = "T1";
      yield* call("studio_slack_send_message", { approvalRequestId: card.approvalRequestId });
      expect(f.posted).toEqual([{ channel: "C1", text: "Ready.", teamId: "T1" }]);
    }).pipe(Effect.provide(f.layer));
  },
);

it.effect("refuses an approved copy after it expired", () => {
  const f = fixture();
  return Effect.gen(function* () {
    const card = yield* call("studio_slack_propose_send", { channel: "#launch", text: "Late." });
    f.answer(card.approvalRequestId as string, "Send");
    yield* TestClock.adjust("3 days");
    const refused = yield* call("studio_slack_send_message", {
      approvalRequestId: card.approvalRequestId,
    });
    expect(refused).toMatchObject({ code: "invalid_request" });
    expect(f.posted).toEqual([]);
  }).pipe(Effect.provide(f.layer));
});

it.effect("refuses empty or hidden-character text before any card", () => {
  const f = fixture();
  return Effect.gen(function* () {
    for (const text of ["   ", `pay${String.fromCharCode(0x202e)}me`, "one\r\ntwo"]) {
      const refused = yield* call("studio_slack_propose_send", { channel: "#launch", text });
      expect(refused).toMatchObject({ code: "invalid_request" });
    }
    expect(f.dispatched).toEqual([]);
  }).pipe(Effect.provide(f.layer));
});

it.effect("drops the copy when its card closes without Send", () =>
  Effect.scoped(
    Effect.gen(function* () {
      const f = fixture();
      const events = yield* Queue.unbounded<unknown>();
      const cleanupRead = yield* Deferred.make<void>();
      const layer = Layer.mergeAll(
        f.layer,
        Layer.mock(EventSink.EventSinkV2)({
          latestSequence: () => Effect.succeed(0),
          stream: () => Stream.fromQueue(events) as never,
        }),
        Layer.mock(ProjectionStore.ProjectionStoreV2)({
          getThreadRecords: () =>
            Effect.gen(function* () {
              const records = {
                runtimeRequests: [...f.runtimeRequests],
                turnItems: [...f.turnItems],
              };
              yield* Deferred.succeed(cleanupRead, undefined);
              return records as never;
            }),
        }),
        Layer.mock(ServiceUpdateClosedQuestions.ServiceUpdateClosedQuestions)({
          bootId: "test-boot",
          pending: Effect.succeed([]),
        }),
      );
      yield* Effect.gen(function* () {
        const card = yield* call("studio_slack_propose_send", { channel: "#launch", text: "Hi" });
        const copies = () =>
          [...f.secrets.values.keys()].filter((name) => name.startsWith("slack-approval-v1-"));
        expect(copies()).toHaveLength(1);
        yield* startSendApprovalCleanup;
        f.answer(card.approvalRequestId as string, "Don't send");
        yield* Queue.offer(events, {
          sequence: 1,
          event: {
            type: "runtime-request.updated",
            threadId: caller.id,
            payload: f.runtimeRequests[0],
          },
        });
        yield* Deferred.await(cleanupRead);
        // The discard runs under the thread's lock right after the read.
        for (let turn = 0; turn < 20 && copies().length > 0; turn += 1) yield* Effect.yieldNow;
        expect(copies()).toEqual([]);
        const refused = yield* call("studio_slack_send_message", {
          approvalRequestId: card.approvalRequestId,
        });
        expect(refused).toMatchObject({ code: "capability_denied" });
        expect(f.posted).toEqual([]);
      }).pipe(Effect.provide(layer));
    }),
  ),
);

const copiesIn = (f: ReturnType<typeof fixture>) =>
  [...f.secrets.values.keys()].filter((name) => name.startsWith("slack-approval-v1-"));

it.effect("leaves no copy behind when a proposal shows no new card", () => {
  const f = fixture();
  return Effect.gen(function* () {
    const declined = yield* call("studio_slack_propose_send", { channel: "#launch", text: "No" });
    f.answer(declined.approvalRequestId as string, "Don't send");
    // Proposing the declined words again finds the closed card and shows none.
    const again = yield* call("studio_slack_propose_send", { channel: "#launch", text: "No" });
    expect(again).toMatchObject({ approvalRequestId: declined.approvalRequestId });
    expect(f.dispatched).toHaveLength(1);
    expect(copiesIn(f)).toEqual([]);

    f.turn.live = false;
    const noTurn = yield* call("studio_slack_propose_send", { channel: "#launch", text: "Late" });
    expect(String(noTurn.message)).toMatch(/needs a live turn/u);
    expect(copiesIn(f)).toEqual([]);

    f.turn.live = true;
    f.turn.dispatchFails = true;
    const lost = yield* call("studio_slack_propose_send", { channel: "#launch", text: "Lost" });
    expect(String(lost.message)).toMatch(/Could not show/u);
    expect(copiesIn(f)).toEqual([]);
  }).pipe(Effect.provide(f.layer));
});

it.effect("keeps the copy an answered Send still needs when the same words come again", () => {
  const f = fixture();
  return Effect.gen(function* () {
    const card = yield* call("studio_slack_propose_send", { channel: "#launch", text: "Yes" });
    f.answer(card.approvalRequestId as string, "Send");
    const again = yield* call("studio_slack_propose_send", { channel: "#launch", text: "Yes" });
    expect(again).toMatchObject({ status: "answered" });
    yield* call("studio_slack_send_message", { approvalRequestId: card.approvalRequestId });
    expect(f.posted.map((entry) => entry.text)).toEqual(["Yes"]);
  }).pipe(Effect.provide(f.layer));
});
