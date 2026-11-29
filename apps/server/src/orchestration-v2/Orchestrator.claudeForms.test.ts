import { fixtureProjectDatabase } from "../project/ProjectWorkspace.testkit.ts";
import { assert, it } from "@effect/vitest";
import {
  CommandId,
  EventId,
  MCP_ELICITATION_URL_DONE_ANSWER,
  NodeId,
  ProjectId,
  ProviderDriverKind,
  ProviderInstanceId,
  ProviderSessionId,
  RuntimeRequestId,
  ThreadId,
  TurnItemId,
  type CardAnswerProvenance,
  type OrchestrationV2Command,
  type OrchestrationV2McpElicitation,
} from "@specweave-studio/contracts";
import * as Cause from "effect/Cause";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as Exit from "effect/Exit";
import * as Layer from "effect/Layer";
import * as SqlClient from "effect/sql/SqlClient";
import { CodexProviderCapabilitiesV2 } from "./Adapters/CodexAdapterV2.ts";
import {
  beginClosingClaudeForm,
  claudeFormCommitOutcome,
  FORM_AGENT_REFUSAL,
  FORM_ALREADY_ANSWERED,
  FORM_CLOSED,
  FORM_NEEDS_CARD,
  FORM_OPENING,
  forgetUncommittedFormAnswer,
  handOffClaudeFormAnswers,
  isClaudeFormAnswered,
  LINK_AGENT_REFUSAL,
  LINK_ALREADY_ANSWERED,
  LINK_CLOSED,
  LINK_NEEDS_CARD,
  settleFormAnswerDispatch,
  REDACTED_FORM_ANSWER,
  takeClaudeFormAnswers,
} from "./ClaudeFormResponses.ts";
import { cardAnswerRefusal, mcpCallerProvenance } from "./CardAnswerGate.ts";
import * as Orchestrator from "./Orchestrator.ts";
import * as ProjectionStore from "./ProjectionStore.ts";
import type { ProviderAdapterV2Shape } from "./ProviderAdapter.ts";
import * as ProviderAdapterRegistry from "./ProviderAdapterRegistry.ts";
import * as ProviderReplayHarness from "./testkit/ProviderReplayHarness.ts";

// The rules for answering an MCP server's form in a Claude thread (1481), at
// the one place every answer passes: runtime-request.respond. Who may accept
// comes from the answer's derived provenance (1550), never `answeredByThreadId`.
const person: CardAnswerProvenance = { presence: "person", route: "own-app" };
const system: CardAnswerProvenance = { presence: "system", route: "server" };
const agent = mcpCallerProvenance("thread:some-agent");
const fleetWindow: CardAnswerProvenance = {
  presence: "code",
  route: "fleet-window",
  machineId: "environment:a",
};
// No ServerEnvironment in this layer, so the refusal names "this machine".
const PERSON_ONLY = cardAnswerRefusal();
const instanceId = ProviderInstanceId.make("codex");
const projectId = ProjectId.make("project:claude-forms");
const adapter = {
  instanceId,
  driver: ProviderDriverKind.make("codex"),
  getCapabilities: () => Effect.succeed(CodexProviderCapabilitiesV2),
  planSelectionTransition: () => Effect.succeed({ type: "apply_on_next_turn" as const }),
  openSession: () => Effect.die("No provider process needed for form answers"),
} as ProviderAdapterV2Shape;
const layerDatabase = fixtureProjectDatabase([projectId]);
const layerTest = Layer.mergeAll(
  layerDatabase,
  ProjectionStore.layer.pipe(Layer.provide(layerDatabase)),
  ProviderReplayHarness.layerWithRegistry(
    { name: "claude-forms" },
    ProviderAdapterRegistry.layerFromAdapters([adapter]),
    { databaseLayer: layerDatabase, runEffectWorker: false },
  ),
);

const confirmForm: OrchestrationV2McpElicitation = {
  serverName: "github",
  mode: "form",
  message: "Delete octo/repo? This cannot be undone.",
  requestedSchema: {
    type: "object",
    properties: { confirm: { type: "string", title: "Type octo/repo to confirm" } },
    required: ["confirm"],
  },
};

/** A pending mcp-elicitation card on a live session, with or without a Claude form. */
const card = (
  name: string,
  elicitation: OrchestrationV2McpElicitation | undefined,
  options: {
    readonly withItem?: boolean;
    /** The adapter that raised it: Claude by default, or a Codex card or yes/no (1520). */
    readonly raisedBy?: "claude" | "codex-card" | "codex-yes-no";
  } = {},
) =>
  Effect.gen(function* () {
    const orchestrator = yield* Orchestrator.OrchestratorV2;
    const projections = yield* ProjectionStore.ProjectionStoreV2;
    const threadId = ThreadId.make(`thread:${name}`);
    const requestId = RuntimeRequestId.make(`request:${name}`);
    const nodeId = NodeId.make(`node:${name}`);
    const sessionId = ProviderSessionId.make(`session:${name}`);
    const now = yield* DateTime.now;
    yield* orchestrator.dispatch({
      type: "thread.create",
      commandId: CommandId.make(`create:${name}`),
      threadId,
      projectId,
      title: name,
      modelSelection: { instanceId, model: "gpt-5.1-codex" },
      runtimeMode: "full-access",
      interactionMode: "default",
      branch: null,
      worktreePath: null,
      createdBy: "user",
      creationSource: "web",
    });
    yield* projections.apply({
      id: EventId.make(`attach:${name}`),
      type: "provider-session.attached",
      threadId,
      occurredAt: now,
      payload: {
        id: sessionId,
        driver: adapter.driver,
        providerInstanceId: instanceId,
        status: "ready",
        cwd: "/repo",
        model: "gpt-5.1-codex",
        capabilities: CodexProviderCapabilitiesV2,
        createdAt: now,
        updatedAt: now,
        lastError: null,
      },
    });
    yield* projections.apply({
      id: EventId.make(`request:${name}`),
      type: "runtime-request.updated",
      threadId,
      occurredAt: now,
      payload: {
        id: requestId,
        nodeId,
        providerTurnId: null,
        // The ref each adapter gives its request.
        nativeRequestRef:
          options.raisedBy === "codex-card"
            ? {
                driver: ProviderDriverKind.make("codex"),
                nativeId: `mcp-elicitation-card:github:${name}`,
                strength: "strong",
              }
            : options.raisedBy === "codex-yes-no"
              ? {
                  driver: ProviderDriverKind.make("codex"),
                  nativeId: "mcp-elicitation:github",
                  strength: "strong",
                }
              : elicitation === undefined
                ? null
                : {
                    driver: ProviderDriverKind.make("claudeAgent"),
                    nativeId: `mcp-elicitation:github:${name}`,
                    strength: "strong",
                  },
        kind: "mcp-elicitation",
        status: "pending",
        responseCapability: { type: "live", providerSessionId: sessionId },
        createdAt: now,
        resolvedAt: null,
      },
    });
    yield* projections.apply({
      id: EventId.make(`node:${name}`),
      type: "node.updated",
      threadId,
      occurredAt: now,
      payload: {
        id: nodeId,
        threadId,
        runId: null,
        parentNodeId: null,
        rootNodeId: nodeId,
        kind: "approval_request",
        status: "waiting",
        countsForRun: false,
        providerThreadId: null,
        providerTurnId: null,
        nativeItemRef: null,
        runtimeRequestId: requestId,
        checkpointScopeId: null,
        startedAt: now,
        completedAt: null,
      },
    });
    if (options.withItem !== false)
      yield* projections.apply({
        id: EventId.make(`item:${name}`),
        type: "turn-item.updated",
        threadId,
        occurredAt: now,
        payload: {
          id: TurnItemId.make(`item:${name}`),
          threadId,
          runId: null,
          nodeId,
          providerThreadId: null,
          providerTurnId: null,
          nativeItemRef: null,
          parentItemId: null,
          ordinal: 1,
          status: "waiting",
          title: null,
          startedAt: now,
          completedAt: null,
          updatedAt: now,
          type: "approval_request",
          requestId,
          requestKind: "mcp-elicitation",
          appName: "github",
          options: [
            { decision: "decline", label: "Decline" },
            { decision: "cancel", label: "Cancel" },
            ...(elicitation === undefined
              ? [{ decision: "accept" as const, label: "Approve" }]
              : []),
          ],
          ...(elicitation === undefined ? {} : { elicitation }),
        },
      });
    /** An answer; the person in this machine's own app unless `answeredBy` says otherwise. */
    const respond = (
      tag: string,
      fields: Omit<
        Extract<OrchestrationV2Command, { type: "runtime-request.respond" }>,
        "type" | "commandId" | "threadId" | "requestId"
      > & { readonly answeredBy?: CardAnswerProvenance },
    ) =>
      orchestrator.dispatch({
        type: "runtime-request.respond",
        commandId: CommandId.make(`respond:${name}:${tag}`),
        threadId,
        requestId,
        answeredBy: person,
        ...fields,
      });
    const status = projections.getRuntimeRequest(threadId, requestId);
    const turnItem = projections
      .getRuntimeResponseContext(threadId, requestId)
      .pipe(Effect.map((context) => context.item));
    return { respond, status, requestId, turnItem };
  });

/** "succeeded", or the reason the dispatch was refused. */
const refusal = <A, E>(effect: Effect.Effect<A, E>) =>
  Effect.exit(effect).pipe(
    Effect.map((exit) => {
      if (Exit.isSuccess(exit)) return "succeeded";
      const error = Cause.squash(exit.cause) as { readonly cause?: unknown };
      return typeof error?.cause === "string" ? error.cause : String(error);
    }),
  );

it.effect(
  "refuses an accept from anything but the person, and one without the card's answers",
  () =>
    Effect.gen(function* () {
      const { respond, status } = yield* card("refusals", confirmForm);
      for (const [tag, answeredBy] of [
        ["agent", agent],
        ["fleet-window", fleetWindow],
        // Full access and any automatic responder.
        ["system", system],
      ] as const)
        assert.include(
          yield* refusal(
            respond(tag, { decision: "accept", answers: { confirm: "octo/repo" }, answeredBy }),
          ),
          PERSON_ONLY,
        );
      // answeredByThreadId no longer decides: leaving it out does not make code the person.
      assert.include(
        yield* refusal(
          respond("code-unmarked", {
            decision: "accept",
            answers: { confirm: "octo/repo" },
            answeredBy: { presence: "code", route: "local-cli" },
          }),
        ),
        PERSON_ONLY,
      );
      assert.include(yield* refusal(respond("auto", { decision: "accept" })), FORM_NEEDS_CARD);
      assert.equal((yield* status)?.status, "pending");
    }).pipe(Effect.provide(layerTest)),
);

it.effect("lets another machine decline a form, but never an agent (1550 AC-03, 1520)", () =>
  Effect.gen(function* () {
    const declined = yield* card("agent-decline", confirmForm);
    assert.include(
      yield* refusal(declined.respond("agent", { decision: "decline", answeredBy: agent })),
      FORM_AGENT_REFUSAL,
    );
    assert.equal((yield* declined.status)?.status, "pending");
    const cancelled = yield* card("fleet-cancel", confirmForm);
    yield* cancelled.respond("fleet", { decision: "cancel", answeredBy: fleetWindow });
    assert.equal((yield* cancelled.status)?.status, "resolved");
  }).pipe(Effect.provide(layerTest)),
);

it.effect("checks the answers against the form and keeps the card open when they don't fit", () =>
  Effect.gen(function* () {
    const { respond, status } = yield* card("invalid", confirmForm);
    assert.include(
      yield* refusal(respond("empty", { decision: "accept", answers: {} })),
      "Type octo/repo to confirm: Required.",
    );
    assert.equal((yield* status)?.status, "pending");
  }).pipe(Effect.provide(layerTest)),
);

it.effect("records only which fields were answered and hands the answers to the adapter", () =>
  Effect.gen(function* () {
    const { respond, status, requestId, turnItem } = yield* card("accepted", confirmForm);
    yield* respond("person", {
      decision: "accept",
      answers: { confirm: "octo/repo", stray: "dropped" },
    });
    const resolved = yield* status;
    assert.equal(resolved?.status, "resolved");
    assert.deepEqual(resolved?.answers, { confirm: REDACTED_FORM_ANSWER });
    // Who answered is kept on the request and the card, read back from the projection.
    assert.deepEqual(resolved?.answeredBy, person);
    const item = yield* turnItem;
    assert.deepEqual(item?.type === "approval_request" ? item.answeredBy : undefined, person);
    assert.deepEqual(takeClaudeFormAnswers(requestId), { confirm: "octo/repo" });
    // The adapter can tell the answer is recorded, not still committing (1493).
    assert.equal(claudeFormCommitOutcome(requestId), "committed");
  }).pipe(Effect.provide(layerTest)),
);

it.effect("takes one answer when two machines answer the same card at once", () =>
  Effect.gen(function* () {
    const { respond, status } = yield* card("twice", confirmForm);
    const outcomes = yield* Effect.all(
      [
        refusal(respond("machine-a", { decision: "accept", answers: { confirm: "octo/repo" } })),
        refusal(respond("machine-b", { decision: "decline" })),
      ],
      { concurrency: "unbounded" },
    );
    assert.equal(outcomes.filter((outcome) => outcome === "succeeded").length, 1);
    assert.include(
      outcomes.find((outcome) => outcome !== "succeeded"),
      FORM_ALREADY_ANSWERED,
    );
    assert.equal((yield* status)?.status, "resolved");
  }).pipe(Effect.provide(layerTest)),
);

const signInLink: OrchestrationV2McpElicitation = {
  serverName: "github",
  mode: "url",
  message: "Sign in to GitHub to continue.",
  url: "https://github.com/login/device?code=ABCD",
};

it.effect("takes only the person's I'm done on a link card (1498)", () =>
  Effect.gen(function* () {
    const { respond, status } = yield* card("link-refusals", signInLink);
    for (const [tag, answeredBy] of [
      ["agent", agent],
      ["fleet-window", fleetWindow],
      ["system", system],
    ] as const)
      assert.include(
        yield* refusal(
          respond(tag, {
            decision: "accept",
            answers: { ...MCP_ELICITATION_URL_DONE_ANSWER },
            answeredBy,
          }),
        ),
        PERSON_ONLY,
      );
    assert.include(yield* refusal(respond("auto", { decision: "accept" })), LINK_NEEDS_CARD);
    assert.include(
      yield* refusal(
        respond("extra", {
          decision: "accept",
          answers: { ...MCP_ELICITATION_URL_DONE_ANSWER, url: "https://evil.example" },
        }),
      ),
      LINK_NEEDS_CARD,
    );
    assert.include(
      yield* refusal(respond("wrong", { decision: "accept", answers: { linkDone: "yes" } })),
      LINK_NEEDS_CARD,
    );
    // Only a plain accept: "always" means nothing for a link, and no decision
    // would record an answer while the server got a cancel (1498 review).
    for (const [tag, decision] of [
      ["always", "acceptAlways"],
      ["session", "acceptForSession"],
      ["none", undefined],
    ] as const)
      assert.include(
        yield* refusal(
          respond(tag, {
            ...(decision === undefined ? {} : { decision }),
            answers: { ...MCP_ELICITATION_URL_DONE_ANSWER },
          }),
        ),
        LINK_NEEDS_CARD,
      );
    assert.equal((yield* status)?.status, "pending");
  }).pipe(Effect.provide(layerTest)),
);

it.effect("records a link card's I'm done with no answers and refuses a second press", () =>
  Effect.gen(function* () {
    const { respond, status, requestId } = yield* card("link-done", signInLink);
    yield* respond("person", {
      decision: "accept",
      answers: { ...MCP_ELICITATION_URL_DONE_ANSWER },
    });
    const resolved = yield* status;
    assert.equal(resolved?.status, "resolved");
    assert.equal(resolved?.decision, "accept");
    assert.isUndefined(resolved?.answers);
    // Nothing is handed on: the server gets a bare accept.
    assert.isUndefined(takeClaudeFormAnswers(requestId));
    assert.equal(claudeFormCommitOutcome(requestId), "committed");
    assert.include(
      yield* refusal(respond("again", { decision: "decline" })),
      LINK_ALREADY_ANSWERED,
    );
  }).pipe(Effect.provide(layerTest)),
);

it.effect("lets the person decline or cancel a link card, and refuses one closing", () =>
  Effect.gen(function* () {
    // Decline stays open to every route except an agent: an agent never
    // answers a form or link card, not even with a Decline (1481, 1520).
    const agentDeclined = yield* card("link-agent-decline", signInLink);
    assert.include(
      yield* refusal(
        agentDeclined.respond("agent", {
          decision: "decline",
          answeredByThreadId: ThreadId.make("thread:some-agent"),
          answeredBy: agent,
        }),
      ),
      LINK_AGENT_REFUSAL,
    );
    assert.equal((yield* agentDeclined.status)?.status, "pending");
    const declined = yield* card("link-decline", signInLink);
    yield* declined.respond("person", { decision: "decline" });
    assert.equal((yield* declined.status)?.status, "resolved");
    const cancelled = yield* card("link-cancel", signInLink);
    yield* cancelled.respond("person", { decision: "cancel" });
    assert.equal((yield* cancelled.status)?.status, "resolved");
    // Stop or the SDK's abort is closing the card: a late press is refused.
    const closing = yield* card("link-closing", signInLink);
    assert.isTrue(beginClosingClaudeForm(closing.requestId));
    assert.include(
      yield* refusal(
        closing.respond("late", {
          decision: "accept",
          answers: { ...MCP_ELICITATION_URL_DONE_ANSWER },
        }),
      ),
      LINK_CLOSED,
    );
    assert.equal((yield* closing.status)?.status, "pending");
  }).pipe(Effect.provide(layerTest)),
);

it.effect(
  "lets Full access accept a Codex confirm-only elicitation, and no code (0936 AC-03)",
  () =>
    Effect.gen(function* () {
      const { respond, status, turnItem } = yield* card("codex", undefined);
      for (const [tag, answeredBy] of [
        ["agent", agent],
        ["fleet-window", fleetWindow],
      ] as const)
        assert.include(
          yield* refusal(respond(tag, { decision: "accept", answeredBy })),
          PERSON_ONLY,
        );
      assert.equal((yield* status)?.status, "pending");
      yield* respond("full-access", { decision: "accept", answeredBy: system });
      const resolved = yield* status;
      assert.equal(resolved?.status, "resolved");
      assert.deepEqual(resolved?.answeredBy, system);
      const item = yield* turnItem;
      assert.deepEqual(item?.type === "approval_request" ? item.answeredBy : undefined, system);
    }).pipe(Effect.provide(layerTest)),
);

it.effect("counts an answer without provenance as code, and records none (D-08, AC-09)", () =>
  Effect.gen(function* () {
    const { respond, status, turnItem } = yield* card("codex-unprovenanced", undefined);
    const bare = { answeredBy: undefined } as never;
    assert.include(
      yield* refusal(respond("accept", { decision: "accept", ...(bare as object) })),
      PERSON_ONLY,
    );
    yield* respond("decline", { decision: "decline", ...(bare as object) });
    const closed = yield* status;
    assert.equal(closed?.status, "resolved");
    assert.isUndefined(closed?.answeredBy);
    const item = yield* turnItem;
    assert.isUndefined(item?.type === "approval_request" ? item.answeredBy : "not a card");
  }).pipe(Effect.provide(layerTest)),
);

it.effect("lets the person accept a Codex confirm-only elicitation", () =>
  Effect.gen(function* () {
    const { respond, status } = yield* card("codex-person", undefined);
    yield* respond("person", { decision: "accept" });
    assert.deepEqual((yield* status)?.answeredBy, person);
  }).pipe(Effect.provide(layerTest)),
);

it.effect("leaves a Codex yes/no approval to Full access (1520, 0936 AC-03)", () =>
  Effect.gen(function* () {
    const { respond, status } = yield* card("codex-yes-no", undefined, {
      raisedBy: "codex-yes-no",
    });
    yield* respond("full-access", { decision: "accept" });
    assert.equal((yield* status)?.status, "resolved");
  }).pipe(Effect.provide(layerTest)),
);

it.effect("holds a Codex form card to the person's own checked answers (1520)", () =>
  Effect.gen(function* () {
    const { respond, status, requestId } = yield* card("codex-form", confirmForm, {
      raisedBy: "codex-card",
    });
    assert.include(
      yield* refusal(
        respond("agent", {
          decision: "accept",
          answers: { confirm: "octo/repo" },
          answeredByThreadId: ThreadId.make("thread:some-agent"),
        }),
      ),
      FORM_AGENT_REFUSAL,
    );
    // What Full access and any automatic responder send.
    assert.include(yield* refusal(respond("auto", { decision: "accept" })), FORM_NEEDS_CARD);
    assert.include(
      yield* refusal(respond("bad", { decision: "accept", answers: { confirm: 7 } })),
      "Type octo/repo to confirm",
    );
    assert.equal((yield* status)?.status, "pending");
    yield* respond("person", { decision: "accept", answers: { confirm: "octo/repo" } });
    const resolved = yield* status;
    assert.equal(resolved?.status, "resolved");
    assert.deepEqual(resolved?.answers, { confirm: REDACTED_FORM_ANSWER });
    // The raw answer goes to the Codex adapter in process, once.
    assert.deepEqual(takeClaudeFormAnswers(requestId), { confirm: "octo/repo" });
    assert.isUndefined(takeClaudeFormAnswers(requestId));
  }).pipe(Effect.provide(layerTest)),
);

it.effect("takes only the person's I'm done on a Codex link card (1520)", () =>
  Effect.gen(function* () {
    const link: OrchestrationV2McpElicitation = {
      serverName: "github",
      mode: "url",
      message: "Sign in to GitHub",
      url: "https://github.com/login/oauth/authorize?client_id=abc",
    };
    const { respond, status } = yield* card("codex-link", link, { raisedBy: "codex-card" });
    assert.include(
      yield* refusal(
        respond("agent", {
          decision: "accept",
          answers: { ...MCP_ELICITATION_URL_DONE_ANSWER },
          answeredByThreadId: ThreadId.make("thread:some-agent"),
        }),
      ),
      LINK_AGENT_REFUSAL,
    );
    assert.include(yield* refusal(respond("auto", { decision: "accept" })), LINK_NEEDS_CARD);
    assert.include(
      yield* refusal(
        respond("always", {
          decision: "acceptAlways",
          answers: { ...MCP_ELICITATION_URL_DONE_ANSWER },
        }),
      ),
      LINK_NEEDS_CARD,
    );
    assert.equal((yield* status)?.status, "pending");
    yield* respond("done", { decision: "accept", answers: { ...MCP_ELICITATION_URL_DONE_ANSWER } });
    assert.equal((yield* status)?.status, "resolved");
    assert.include(
      yield* refusal(
        respond("again", { decision: "accept", answers: { ...MCP_ELICITATION_URL_DONE_ANSWER } }),
      ),
      LINK_ALREADY_ANSWERED,
    );
  }).pipe(Effect.provide(layerTest)),
);

it.effect("treats a Codex card's request as a form before its card lands (1520)", () =>
  Effect.gen(function* () {
    const { respond, status } = yield* card("codex-before-item", confirmForm, {
      withItem: false,
      raisedBy: "codex-card",
    });
    assert.include(yield* refusal(respond("early-accept", { decision: "accept" })), FORM_OPENING);
    assert.include(
      yield* refusal(
        respond("early-agent-cancel", {
          decision: "cancel",
          answeredByThreadId: ThreadId.make("thread:some-agent"),
        }),
      ),
      FORM_AGENT_REFUSAL,
    );
    assert.equal((yield* status)?.status, "pending");
    yield* respond("early-cancel", { decision: "cancel" });
    assert.equal((yield* status)?.status, "resolved");
  }).pipe(Effect.provide(layerTest)),
);

it.effect("treats a Claude form's request as a form before its card lands", () =>
  Effect.gen(function* () {
    const { respond, status } = yield* card("before-item", confirmForm, { withItem: false });
    // The adapter records the request a moment before the card's item.
    assert.include(
      yield* refusal(
        respond("early-accept", { decision: "accept", answers: { confirm: "octo/repo" } }),
      ),
      FORM_OPENING,
    );
    assert.include(
      yield* refusal(
        respond("early-agent", {
          decision: "accept",
          answers: { confirm: "octo/repo" },
          answeredByThreadId: ThreadId.make("thread:some-agent"),
          answeredBy: agent,
        }),
      ),
      FORM_AGENT_REFUSAL,
    );
    // Not even an agent's Decline (1520 review).
    assert.include(
      yield* refusal(
        respond("early-agent-decline", {
          decision: "decline",
          answeredByThreadId: ThreadId.make("thread:some-agent"),
        }),
      ),
      FORM_AGENT_REFUSAL,
    );
    assert.equal((yield* status)?.status, "pending");
    // Decline still closes it, and nothing the person typed is kept.
    yield* respond("early-decline", { decision: "decline", answers: { confirm: "secret" } });
    const closed = yield* status;
    assert.equal(closed?.status, "resolved");
    assert.isUndefined(closed?.answers);
  }).pipe(Effect.provide(layerTest)),
);

it.effect("queues the answer's delivery with only the redacted summary (1493)", () =>
  Effect.gen(function* () {
    const { respond } = yield* card("effect-redacted", confirmForm);
    yield* respond("person", { decision: "accept", answers: { confirm: "octo/repo" } });
    const sql = yield* SqlClient.SqlClient;
    const rows = yield* sql<{ readonly payload_json: string }>`
      SELECT payload_json FROM orchestration_v2_effect_outbox
      WHERE command_id = 'respond:effect-redacted:person'`;
    assert.equal(rows.length, 1);
    const payload = JSON.parse(rows[0]!.payload_json) as {
      readonly answers?: unknown;
      readonly request?: { readonly answers?: unknown };
    };
    assert.deepEqual(payload.request?.answers ?? payload.answers, {
      confirm: REDACTED_FORM_ANSWER,
    });
    assert.notInclude(rows[0]!.payload_json, "octo/repo");
  }).pipe(Effect.provide(layerTest)),
);

it.effect("refuses an answer once the adapter began closing the card (1493)", () =>
  Effect.gen(function* () {
    const { respond, status, requestId } = yield* card("closing", confirmForm);
    // Stop or the timer fired; the cancelled card has not landed yet.
    assert.isTrue(beginClosingClaudeForm(requestId));
    assert.include(
      yield* refusal(respond("late", { decision: "accept", answers: { confirm: "octo/repo" } })),
      FORM_CLOSED,
    );
    assert.equal((yield* status)?.status, "pending");
    assert.isFalse(isClaudeFormAnswered(requestId));
    assert.isUndefined(takeClaudeFormAnswers(requestId));
  }).pipe(Effect.provide(layerTest)),
);

it("lets exactly one of the hand-off and the close win (1493)", () => {
  const first = RuntimeRequestId.make("request:race-answer-first");
  assert.isTrue(handOffClaudeFormAnswers(first, { handOff: { confirm: "x" } }));
  assert.isFalse(beginClosingClaudeForm(first));
  const second = RuntimeRequestId.make("request:race-close-first");
  assert.isTrue(beginClosingClaudeForm(second));
  assert.isFalse(handOffClaudeFormAnswers(second, { handOff: { confirm: "x" } }));
  assert.isFalse(isClaudeFormAnswered(second));
  assert.isUndefined(takeClaudeFormAnswers(second));
});

it.effect("settles a hand-off however its dispatch ends (1493)", () =>
  Effect.gen(function* () {
    const respond = (requestId: RuntimeRequestId, commandId: string) => ({
      type: "runtime-request.respond",
      commandId,
      requestId,
    });
    const failed = RuntimeRequestId.make("request:dispatch-failed");
    handOffClaudeFormAnswers(failed, { handOff: { confirm: "x" } }, "command:a");
    assert.equal(claudeFormCommitOutcome(failed), "pending");
    // Another dispatch's exit never touches this hand-off.
    yield* settleFormAnswerDispatch(respond(failed, "command:other"), false);
    assert.equal(claudeFormCommitOutcome(failed), "pending");
    // Its own unsuccessful exit does, planning and interruption included.
    yield* settleFormAnswerDispatch(respond(failed, "command:a"), false);
    assert.equal(claudeFormCommitOutcome(failed), "failed");
    assert.isUndefined(takeClaudeFormAnswers(failed));
    const succeeded = RuntimeRequestId.make("request:dispatch-succeeded");
    handOffClaudeFormAnswers(succeeded, { handOff: { confirm: "x" } }, "command:b");
    yield* settleFormAnswerDispatch(respond(succeeded, "command:b"), true);
    assert.equal(claudeFormCommitOutcome(succeeded), "committed");
  }),
);

it.effect("keeps the first answer's hand-off when a later answer is refused (1493)", () =>
  Effect.gen(function* () {
    const { respond, status, requestId } = yield* card("second-refused", confirmForm);
    // The effect worker is off, so the first answer is still on its way.
    yield* respond("person", { decision: "accept", answers: { confirm: "octo/repo" } });
    assert.include(
      yield* refusal(respond("again", { decision: "accept", answers: { confirm: "other" } })),
      FORM_ALREADY_ANSWERED,
    );
    assert.include(
      yield* refusal(respond("decline", { decision: "decline" })),
      FORM_ALREADY_ANSWERED,
    );
    assert.equal((yield* status)?.status, "resolved");
    assert.equal(claudeFormCommitOutcome(requestId), "committed");
    assert.isFalse(beginClosingClaudeForm(requestId));
    assert.deepEqual(takeClaudeFormAnswers(requestId), { confirm: "octo/repo" });
  }).pipe(Effect.provide(layerTest)),
);

it("forgets an answer whose commit failed, so the card can close (1493)", () => {
  const requestId = RuntimeRequestId.make("request:commit-failed");
  handOffClaudeFormAnswers(requestId, { handOff: { confirm: "x" } });
  // Only a respond command's own request is touched.
  forgetUncommittedFormAnswer({ type: "thread.stop" });
  assert.isTrue(isClaudeFormAnswered(requestId));
  forgetUncommittedFormAnswer({ type: "runtime-request.respond", requestId });
  assert.isFalse(isClaudeFormAnswered(requestId));
  assert.isUndefined(takeClaudeFormAnswers(requestId));
  assert.isTrue(beginClosingClaudeForm(requestId));
});
