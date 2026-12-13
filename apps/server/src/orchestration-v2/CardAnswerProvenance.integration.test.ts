/**
 * The card answer proof matrix (1550 AC-04, AC-07).
 *
 * Every row starts from a real session: minted the way the app mints it,
 * authenticated the way `/ws` authenticates an upgrade, and named by the
 * resolver the WebSocket intake builds (`CardAnswerProvenance.sessions.testkit.ts`).
 * That derived provenance, never a literal, then answers each card through the
 * path `ws.ts` sends it on:
 *
 * - respond: decoded by the public dispatch schema (which drops a forged
 *   `answeredBy`), `refuseReservedCommandId` (the dispatch entry of the
 *   reserved-id middleware `ws.ts` installs), `ThreadMessageIntake.dispatchCommand`
 *   and the real orchestrator with its card gate;
 * - project-action: `ProjectActionRequests.answer` with the derived provenance;
 * - secret and access: `SecretRequests.answer` and `AccessRequests.answer`;
 * - Full access (AC-10): `thread.runtime-mode.set` intake, `ProjectRuntimeAccess`
 *   and `ThreadMoveService` with the session's provenance.
 *
 * Nothing here opens a WebSocket: the `ws.ts` hook lines that join these
 * pieces are covered by reading, not by this file (see the report's limits).
 */
import * as NodeCrypto from "@effect/platform-node/NodeCrypto";
import * as NodeServices from "@effect/platform-node/NodeServices";
import { assert, beforeAll, describe, it } from "@effect/vitest";
import {
  type AccessRequestSubject,
  accessGrantKey,
  type CardAnswerProvenance,
  CommandId,
  EnvironmentId,
  EventId,
  MCP_ELICITATION_URL_DONE_ANSWER,
  NodeId,
  type OrchestrationV2Command,
  type OrchestrationV2McpElicitation,
  OrchestrationV2RpcSchemas,
  type OrchestrationV2ServerCommand,
  type OrchestrationV2TurnItem,
  type Project,
  ProjectId,
  ProviderDriverKind,
  ProviderInstanceId,
  ProviderSessionId,
  RuntimeRequestId,
  ThreadId,
  TurnItemId,
} from "@specweave-studio/contracts";
import * as Cause from "effect/Cause";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as Exit from "effect/Exit";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import * as TestClock from "effect/testing/TestClock";
import { McpSchema, McpServer } from "effect/ai";

import * as AccessRequests from "../access/AccessRequests.ts";
import { systemAnswerProvenance } from "../auth/answerProvenance.ts";
import * as ServerSecretStore from "../auth/ServerSecretStore.ts";
import * as ServerConfig from "../config.ts";
import * as ServerEnvironment from "../environment/ServerEnvironment.ts";
import * as McpHttpServer from "../mcp/McpHttpServer.ts";
import * as McpInvocationContext from "../mcp/McpInvocationContext.ts";
import { liveThreadShell } from "../mcp/McpToolAccess.testkit.ts";
import * as Persistence from "../persistence/Sqlite.ts";
import * as ProjectActionRequests from "../project/ProjectActionRequests.ts";
import * as ManagedProjectFolders from "../project/ManagedProjectFolders.ts";
import * as ProjectRuntimeAccess from "../project/ProjectRuntimeAccess.ts";
import { ProjectFolderService } from "../project/ProjectFolderChange.ts";
import * as ProjectService from "../project/ProjectService.ts";
import { fixtureProjectDatabase, projectFixture } from "../project/ProjectWorkspace.testkit.ts";
import * as ProviderRegistry from "../provider/ProviderRegistry.ts";
import * as ScheduledTaskService from "../scheduledTasks/ScheduledTaskService.ts";
import * as SecretRequests from "../secrets/SecretRequests.ts";
import * as ServerSettings from "../serverSettings.ts";
import { CodexProviderCapabilitiesV2 } from "./Adapters/CodexAdapterV2.ts";
import { cardAnswerRefusal } from "./CardAnswerGate.ts";
import {
  fullAccessPersonOnlyMessage,
  RESERVED_COMMAND_ID_MESSAGE,
  refuseFullAccessFromCode,
  refuseReservedCommandId,
} from "./CardAnswerIntake.ts";
import {
  CODE_SESSIONS,
  type DerivedSessions,
  derivedSessions,
  MACHINE_A,
  MACHINE_A_LABEL,
  MACHINE_B_LABEL,
  PERSON_SESSIONS,
  SESSION_NAMES,
  type SessionName,
} from "./CardAnswerProvenance.sessions.testkit.ts";
import * as FullAccessApprovals from "./FullAccessApprovals.ts";
import * as Orchestrator from "./Orchestrator.ts";
import * as ProjectionStore from "./ProjectionStore.ts";
import * as ProjectStore from "./ProjectStore.ts";
import type { ProviderAdapterV2Shape } from "./ProviderAdapter.ts";
import * as ProviderAdapterRegistry from "./ProviderAdapterRegistry.ts";
import * as ProviderReplayHarness from "./testkit/ProviderReplayHarness.ts";
import * as ThreadLaunchService from "./ThreadLaunchService.ts";
import * as ThreadManagementService from "./ThreadManagementService.ts";
import * as ThreadMessageIntake from "./ThreadMessageIntake.ts";
import * as ThreadMoveService from "./ThreadMoveService.ts";

// Mint the sessions once, before any test, so no single test pays for it.
beforeAll(() => derivedSessions(), 120_000);
const sessions = Effect.promise(derivedSessions);
const answeredByOf = (name: SessionName) =>
  sessions.pipe(Effect.map((derived) => derived.answeredBy[name]));

/** What a client sends to pose as the person; the public schema must drop it. */
const FORGED_PERSON: CardAnswerProvenance = { presence: "person", route: "own-app" };
/** No ServerEnvironment in the orchestrator's test layer, so the refusal names "this machine". */
const PERSON_ONLY = cardAnswerRefusal();

/** "accepted", or why it was refused. */
const outcome = <A, E, R>(effect: Effect.Effect<A, E, R>) =>
  Effect.exit(effect).pipe(
    Effect.map((exit) => {
      if (Exit.isSuccess(exit)) return "accepted";
      const error = Cause.squash(exit.cause) as {
        readonly cause?: unknown;
        readonly message?: unknown;
        readonly reason?: unknown;
        readonly refusal?: unknown;
      };
      if (typeof error?.cause === "string") return error.cause;
      // A person-only refusal travels under a reason 1.0 knows, marked `refusal`.
      const reason = typeof error?.refusal === "string" ? error.refusal : error?.reason;
      if (typeof reason === "string") return `${reason}: ${String(error.message)}`;
      return String(error?.message ?? error);
    }),
  );

// ---------------------------------------------------------------------------
// Sessions to provenance, on the real auth layer (AC-02).

describe("sessions on machine B, through the real auth layer", () => {
  const here = (derived: DerivedSessions) => ({
    machineId: derived.machineB,
    machineLabel: MACHINE_B_LABEL,
  });
  const machineA = { machineId: MACHINE_A, machineLabel: MACHINE_A_LABEL };
  const expected = (derived: DerivedSessions): Record<SessionName, CardAnswerProvenance> => ({
    "management-key": { presence: "code", route: "management-key", ...machineA },
    "fleet-window": { presence: "code", route: "fleet-window", ...machineA },
    "cli-desktop-bootstrap": { presence: "code", route: "local-cli", ...here(derived) },
    "local-cli-credential": { presence: "code", route: "local-cli", ...here(derived) },
    "startup-link": { presence: "code", route: "local-cli", ...here(derived) },
    "own-app": { presence: "person", route: "own-app", ...here(derived) },
    "paired-window": { presence: "person", route: "paired-window", ...here(derived) },
    "device-sign-in": { presence: "person", route: "paired-window", ...here(derived) },
    "connect-device": {
      presence: "person",
      route: "connect-device",
      deviceLabel: "Work laptop",
      deviceShortId: derived.answeredBy["connect-device"].deviceShortId!,
    },
    phone: {
      presence: "person",
      route: "phone",
      deviceLabel: "iPhone",
      deviceShortId: derived.answeredBy.phone.deviceShortId!,
    },
  });

  it.effect.each(SESSION_NAMES)("%s is classified by its own session row", (name) =>
    Effect.gen(function* () {
      const derived = yield* sessions;
      assert.deepEqual(derived.answeredBy[name], expected(derived)[name]);
    }),
  );

  // The window's before-press note reads this (AC-06): the same class as an answer.
  it.effect.each(SESSION_NAMES)("%s reads its own class on /api/auth/session", (name) =>
    Effect.gen(function* () {
      const derived = yield* sessions;
      assert.equal(derived.sessionState[name], derived.answeredBy[name].presence);
    }),
  );

  it.effect("the rows are what the app mints, not test stand-ins", () =>
    Effect.gen(function* () {
      const { facts } = yield* sessions;
      assert.deepInclude(facts["own-app"], {
        subject: "desktop-bootstrap",
        clientDeviceType: "desktop",
        arrivedFromThisMachine: true,
      });
      // `auth session issue` borrows the subject but records a bot.
      assert.deepInclude(facts["cli-desktop-bootstrap"], {
        subject: "desktop-bootstrap",
        clientDeviceType: "bot",
        arrivedFromThisMachine: true,
      });
      assert.deepInclude(facts["fleet-window"], {
        subject: "one-time-token",
        clientDeviceType: "desktop",
        principalKind: "coordinator",
      });
      assert.deepInclude(facts["management-key"], {
        subject: "fleet-invitation",
        principalKind: "coordinator",
      });
      assert.deepInclude(facts["local-cli-credential"], { subject: "local-cli-credential" });
      assert.deepInclude(facts["startup-link"], {
        subject: "administrative-bootstrap",
        arrivedFromThisMachine: true,
      });
      // The person rows are not bots, so the Connect and phone rows are real.
      for (const name of PERSON_SESSIONS) assert.notEqual(facts[name].clientDeviceType, "bot");
      assert.equal(facts["connect-device"].subject, "cloud-connect");
      assert.deepInclude(facts["device-sign-in"], { subject: "device-approval" });
      assert.notEqual(facts["device-sign-in"].principalKind, "coordinator");
      assert.match(facts.phone.subject, /^phone-link:/);
    }),
  );

  it.effect("B's own app over a forwarded request is code, not the person", () =>
    Effect.gen(function* () {
      const derived = yield* sessions;
      assert.deepEqual(derived.ownAppForwarded, {
        presence: "code",
        route: "local-cli",
        ...here(derived),
      });
    }),
  );

  it.effect("a worker grant cannot open /ws, and its session is code from machine A", () =>
    Effect.gen(function* () {
      const { workerGrant } = yield* sessions;
      assert.equal(
        workerGrant.wsRefusal,
        "MCP client sessions are only accepted by the MCP endpoint.",
      );
      assert.deepEqual(workerGrant.answeredBy, {
        presence: "code",
        route: "worker-grant",
        ...machineA,
      });
    }),
  );
});

// ---------------------------------------------------------------------------
// Cards on the real orchestrator (AC-03).

const instanceId = ProviderInstanceId.make("codex");
const projectId = ProjectId.make("project:card-provenance");
const adapter = {
  instanceId,
  driver: ProviderDriverKind.make("codex"),
  getCapabilities: () => Effect.succeed(CodexProviderCapabilitiesV2),
  planSelectionTransition: () => Effect.succeed({ type: "apply_on_next_turn" as const }),
  openSession: () => Effect.die("No provider process needed for card answers"),
} as ProviderAdapterV2Shape;
/** A project whose default is Full access (AC-10). */
const fullAccessProjectId = ProjectId.make("project:card-provenance-full");
const layerDatabase = fixtureProjectDatabase([projectId, fullAccessProjectId]);
const layerOrchestrator = Layer.mergeAll(
  layerDatabase,
  ProjectionStore.layer.pipe(Layer.provide(layerDatabase)),
  ProviderReplayHarness.layerWithRegistry(
    { name: "card-provenance" },
    ProviderAdapterRegistry.layerFromAdapters([adapter]),
    { databaseLayer: layerDatabase, runEffectWorker: false },
  ),
  ServerConfig.layerTest(process.cwd(), { prefix: "studio-card-provenance-intake-" }).pipe(
    Layer.provideMerge(NodeServices.layer),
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
const signInLink: OrchestrationV2McpElicitation = {
  serverName: "github",
  mode: "url",
  message: "Sign in to GitHub to continue.",
  url: "https://github.com/login/device?code=ABCD",
};
const GMAIL_QUESTION = "draft:r-1:snapshot:s-1";

type AnswerFields = Pick<
  Extract<OrchestrationV2Command, { type: "runtime-request.respond" }>,
  "decision" | "answers"
>;

interface CardSpec {
  readonly kind: "mcp-elicitation" | "command" | "user_input";
  readonly requestId: (name: string) => string;
  /** The Claude adapter's form ref; null for Codex cards and questions. */
  readonly claude?: boolean;
  readonly elicitation?: OrchestrationV2McpElicitation;
  readonly question?: { readonly id: string; readonly labels: ReadonlyArray<string> };
  readonly accept: AnswerFields;
  readonly decline: AnswerFields;
}

/** The person-only cards the AC-07 matrix names, answered through runtime-request.respond. */
const PERSON_ONLY_CARDS = {
  "Claude form": {
    kind: "mcp-elicitation",
    requestId: (name) => `request:${name}`,
    claude: true,
    elicitation: confirmForm,
    accept: { decision: "accept", answers: { confirm: "octo/repo" } },
    decline: { decision: "decline" },
  },
  "MCP link card": {
    kind: "mcp-elicitation",
    requestId: (name) => `request:${name}`,
    claude: true,
    elicitation: signInLink,
    accept: { decision: "accept", answers: { ...MCP_ELICITATION_URL_DONE_ANSWER } },
    decline: { decision: "decline" },
  },
  "tool approval": {
    kind: "command",
    requestId: (name) => `request:${name}`,
    accept: { decision: "accept" },
    decline: { decision: "decline" },
  },
  // A Codex confirm-only elicitation (Approve, no form) on a Supervised thread: outside Full access.
  "Codex yes/no form, Supervised": {
    kind: "mcp-elicitation",
    requestId: (name) => `request:${name}`,
    accept: { decision: "accept" },
    decline: { decision: "decline" },
  },
  "Gmail Send": {
    kind: "user_input",
    requestId: (name) => `gmail-send:v2:${name}:0123abcd`,
    question: { id: GMAIL_QUESTION, labels: ["Send", "Don't send"] },
    accept: { answers: { [GMAIL_QUESTION]: "Send" } },
    decline: { answers: { [GMAIL_QUESTION]: "Don't send" } },
  },
  "project-action via respond": {
    kind: "user_input",
    requestId: (name) => `project-action:${name}`,
    question: { id: "approval", labels: ["Approve", "Decline"] },
    accept: { answers: { approval: "Approve" } },
    decline: { answers: { approval: "Decline" } },
  },
  "route confirm": {
    kind: "user_input",
    requestId: (name) => `project-route:v1:${name}:0123abcd`,
    question: { id: "send", labels: ["Send", "Don't send"] },
    accept: { answers: { send: "Send" } },
    decline: { answers: { send: "Don't send" } },
  },
} satisfies Record<string, CardSpec>;
type PersonOnlyCard = keyof typeof PERSON_ONLY_CARDS;
const CARD_NAMES = Object.keys(PERSON_ONLY_CARDS) as ReadonlyArray<PersonOnlyCard>;

const QUESTION: CardSpec = {
  kind: "user_input",
  requestId: (name) => `ask-user:${name}`,
  question: { id: "q1", labels: ["Compact", "Tall"] },
  accept: { answers: { q1: "Compact" } },
  decline: { decision: "cancel" },
};

let cardCount = 0;

/** A pending card on a live session, as the provider adapters project one. */
const openCard = (
  spec: CardSpec,
  runtimeMode: "approval-required" | "full-access" = "approval-required",
) =>
  Effect.gen(function* () {
    const orchestrator = yield* Orchestrator.OrchestratorV2;
    const projections = yield* ProjectionStore.ProjectionStoreV2;
    const name = `card-${(cardCount += 1)}`;
    const threadId = ThreadId.make(`thread:${name}`);
    const requestId = RuntimeRequestId.make(spec.requestId(name));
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
      runtimeMode,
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
    const question = spec.kind === "user_input";
    yield* projections.apply({
      id: EventId.make(`request:${name}`),
      type: "runtime-request.updated",
      threadId,
      occurredAt: now,
      payload: {
        id: requestId,
        nodeId,
        providerTurnId: null,
        nativeRequestRef:
          spec.claude === true
            ? {
                driver: ProviderDriverKind.make("claudeAgent"),
                nativeId: `mcp-elicitation:github:${name}`,
                strength: "strong",
              }
            : null,
        kind: spec.kind,
        status: "pending",
        responseCapability: question
          ? { type: "message" }
          : { type: "live", providerSessionId: sessionId },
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
        kind: question ? "user_input_request" : "approval_request",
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
    const base = {
      id: TurnItemId.make(`item:${name}`),
      threadId,
      runId: null,
      nodeId,
      providerThreadId: null,
      providerTurnId: null,
      nativeItemRef: null,
      parentItemId: null,
      ordinal: 1,
      status: "waiting" as const,
      title: null,
      startedAt: now,
      completedAt: null,
      updatedAt: now,
      requestId,
    };
    yield* projections.apply({
      id: EventId.make(`item:${name}`),
      type: "turn-item.updated",
      threadId,
      occurredAt: now,
      payload: question
        ? {
            ...base,
            type: "user_input_request",
            responseMode: "message",
            questions: [
              {
                id: spec.question!.id,
                header: "Card",
                question: "Go ahead?",
                options: spec.question!.labels.map((label) => ({ label, description: label })),
                allowCustomAnswer: false,
              },
            ],
          }
        : {
            ...base,
            type: "approval_request",
            requestKind: spec.kind as "mcp-elicitation" | "command",
            ...(spec.kind === "mcp-elicitation" ? { appName: "github" } : {}),
            options: [
              { decision: "decline", label: "Decline" },
              ...(spec.elicitation === undefined
                ? [{ decision: "accept" as const, label: "Approve" }]
                : []),
            ],
            ...(spec.elicitation === undefined ? {} : { elicitation: spec.elicitation }),
          },
    });

    /** An answer as a WebSocket client sends it, through the intake `ws.ts` runs. */
    const respondAsClient = (
      tag: string,
      fields: AnswerFields,
      answeredBy: CardAnswerProvenance,
      commandId = `respond:${name}:${tag}`,
    ) =>
      Effect.gen(function* () {
        const command = yield* Schema.decodeUnknownEffect(
          OrchestrationV2RpcSchemas.dispatchCommand.input,
        )({
          type: "runtime-request.respond",
          commandId,
          threadId,
          requestId,
          ...fields,
          answeredBy: FORGED_PERSON,
        });
        yield* refuseReservedCommandId(command);
        return yield* ThreadMessageIntake.dispatchCommand(command, Effect.succeed(answeredBy)).pipe(
          Effect.provide(
            Layer.mock(ThreadManagementService.ThreadManagementService)({
              dispatch: orchestrator.dispatch,
            }),
          ),
        );
      });
    const request = projections.getRuntimeRequest(threadId, requestId);
    const item = projections
      .getRuntimeResponseContext(threadId, requestId)
      .pipe(Effect.map((context) => context.item));
    return { name, threadId, requestId, respondAsClient, request, item, orchestrator };
  });

/** The `answeredBy` the card itself kept: on the approval item, or on the question's answer. */
const recordedOnItem = (item: OrchestrationV2TurnItem | undefined) =>
  item?.type === "approval_request"
    ? item.answeredBy
    : item?.type === "user_input_request"
      ? item.questionAnswer?.answeredBy
      : undefined;

describe("person-only cards, answered over runtime-request.respond", () => {
  const rows = CARD_NAMES.flatMap((card) => [
    ...CODE_SESSIONS.map((session) => ({ card, session, expected: "refused" as const })),
    ...PERSON_SESSIONS.map((session) => ({ card, session, expected: "accepted" as const })),
  ]);

  it.effect.each(rows)("$card: accept from $session is $expected", ({ card, session, expected }) =>
    Effect.gen(function* () {
      const spec = PERSON_ONLY_CARDS[card];
      const answeredBy = yield* answeredByOf(session);
      const opened = yield* openCard(spec);
      const result = yield* outcome(opened.respondAsClient("accept", spec.accept, answeredBy));
      if (expected === "refused") {
        assert.equal(result, PERSON_ONLY);
        // The card stays open, and the person can still answer it.
        assert.equal((yield* opened.request)?.status, "pending");
        const person = yield* answeredByOf("own-app");
        assert.equal(
          yield* outcome(opened.respondAsClient("person", spec.accept, person)),
          "accepted",
        );
        return;
      }
      assert.equal(result, "accepted");
      const resolved = yield* opened.request;
      assert.equal(resolved?.status, "resolved");
      // The derived provenance, not the forged one the client sent.
      assert.deepEqual(resolved?.answeredBy, answeredBy);
      assert.deepEqual(recordedOnItem(yield* opened.item), answeredBy);
    }).pipe(Effect.provide(layerOrchestrator)),
  );

  const declines = CARD_NAMES.flatMap((card) =>
    SESSION_NAMES.map((session) => ({ card, session })),
  );
  it.effect.each(declines)("$card: decline from $session passes", ({ card, session }) =>
    Effect.gen(function* () {
      const spec = PERSON_ONLY_CARDS[card];
      const answeredBy = yield* answeredByOf(session);
      const opened = yield* openCard(spec);
      assert.equal(
        yield* outcome(opened.respondAsClient("decline", spec.decline, answeredBy)),
        "accepted",
      );
      const resolved = yield* opened.request;
      assert.equal(resolved?.status, "resolved");
      assert.deepEqual(resolved?.answeredBy, answeredBy);
    }).pipe(Effect.provide(layerOrchestrator)),
  );
});

describe("intake", () => {
  it.effect("a client command id starting with server: is refused before anything runs", () =>
    Effect.gen(function* () {
      const opened = yield* openCard(PERSON_ONLY_CARDS["tool approval"]);
      const person = yield* answeredByOf("own-app");
      assert.equal(
        yield* outcome(
          opened.respondAsClient(
            "reserved",
            { decision: "accept" },
            person,
            `server:full-access-accept:${opened.requestId}:forged`,
          ),
        ),
        RESERVED_COMMAND_ID_MESSAGE,
      );
      assert.equal((yield* opened.request)?.status, "pending");
    }).pipe(Effect.provide(layerOrchestrator)),
  );

  it.effect("the public dispatch schema drops a client's answeredBy", () =>
    Effect.gen(function* () {
      const decoded = yield* Schema.decodeUnknownEffect(
        OrchestrationV2RpcSchemas.dispatchCommand.input,
      )({
        type: "runtime-request.respond",
        commandId: "respond:forged",
        threadId: "thread:forged",
        requestId: "request:forged",
        decision: "accept",
        answeredBy: FORGED_PERSON,
      });
      assert.isFalse("answeredBy" in decoded);
    }),
  );
});

// Turning Full access on accepts every waiting tool approval as the app itself,
// so a session refused an accept must not reach the same result in two steps.
describe("raising a thread to Full access over the socket", () => {
  /** A `thread.runtime-mode.set` as a WebSocket client sends it, through the intake `ws.ts` runs. */
  const setModeAsClient = (runtimeMode: string, answeredBy: CardAnswerProvenance) =>
    Effect.gen(function* () {
      const command = yield* Schema.decodeUnknownEffect(
        OrchestrationV2RpcSchemas.dispatchCommand.input,
      )({
        type: "thread.runtime-mode.set",
        commandId: `mode:${runtimeMode}`,
        threadId: "thread:full-access",
        runtimeMode,
      });
      yield* refuseReservedCommandId(command);
      yield* refuseFullAccessFromCode(command, Effect.succeed(answeredBy));
    });

  it.effect.each(CODE_SESSIONS)("%s is refused, so a waiting approval stays waiting", (session) =>
    Effect.gen(function* () {
      const opened = yield* openCard(PERSON_ONLY_CARDS["tool approval"]);
      const answeredBy = yield* answeredByOf(session);
      // Step one, a raw accept, is refused; step two, Full access, is refused too.
      assert.equal(
        yield* outcome(opened.respondAsClient("accept", { decision: "accept" }, answeredBy)),
        PERSON_ONLY,
      );
      const refused = yield* outcome(setModeAsClient("full-access", answeredBy));
      assert.match(refused, /^Only you can turn on Full access here, from /);
      assert.notInclude(refused, MACHINE_A_LABEL);
      assert.equal((yield* opened.request)?.status, "pending");
      // Lowering the mode stays open to every session.
      assert.equal(yield* outcome(setModeAsClient("approval-required", answeredBy)), "accepted");
    }).pipe(Effect.provide(layerOrchestrator)),
  );

  it.effect.each(PERSON_SESSIONS)("%s may turn Full access on", (session) =>
    Effect.gen(function* () {
      assert.equal(
        yield* outcome(setModeAsClient("full-access", yield* answeredByOf(session))),
        "accepted",
      );
    }),
  );

  it("names this machine, never the calling one", () => {
    assert.equal(
      fullAccessPersonOnlyMessage(" Build box "),
      "Only you can turn on Full access here, from Build box's own app or a device you approved there.",
    );
    assert.include(fullAccessPersonOnlyMessage(undefined), "from this machine's own app");
  });
});

// The other two ways to raise a thread (AC-10): a project's default saved as Full
// access, and a move into a project whose default is Full access. Both run the
// real services on the real orchestrator, with a tool approval waiting.
describe("raising Full access by a settings save or a move", () => {
  const layerRaise = Layer.mergeAll(
    ProjectRuntimeAccess.layer,
    ThreadMoveService.layer.pipe(
      Layer.provide(
        Layer.mergeAll(
          ThreadManagementService.layer,
          // The card's project has no folder of its own, so the chat moves as it is.
          Layer.mock(ManagedProjectFolders.ManagedProjectFolders)({
            namedProjectsRoot: "/projects",
            isScratch: (id) => Effect.succeed(id === projectId),
          }),
          Layer.mock(ThreadLaunchService.ThreadLaunchService)({
            launch: () => Effect.die("an adopted chat launches nothing"),
          }),
          Layer.mock(ProjectService.ProjectService)({
            getById: (id) =>
              Effect.succeed(
                Option.some(projectFixture(id, { title: "Full", workspaceRoot: "/p/full" })),
              ),
          }),
        ),
      ),
    ),
  ).pipe(
    Layer.provide(
      Layer.mergeAll(
        ServerSettings.layerTest({
          projectSettingsOverrides: {
            [fullAccessProjectId]: { defaultRuntimeMode: "full-access" },
          },
        }),
        ProjectStore.layer.pipe(Layer.provide(layerDatabase)),
      ),
    ),
    Layer.provideMerge(layerOrchestrator),
  );
  const projectMode = (runtimeMode: "full-access" | "approval-required") => ({
    projectSettingsOverrideChanges: { [projectId]: { set: { defaultRuntimeMode: runtimeMode } } },
  });
  /** Each route, as `ws.ts` calls it with the session's provenance. */
  const raise = (
    route: "settings" | "move",
    opened: { readonly threadId: ThreadId },
    answeredBy: CardAnswerProvenance,
  ) =>
    Effect.gen(function* () {
      if (route === "settings") {
        const access = yield* ProjectRuntimeAccess.ProjectRuntimeAccess;
        return yield* access.updateSettings(projectMode("full-access"), Effect.succeed(answeredBy));
      }
      const moves = yield* ThreadMoveService.ThreadMoveService;
      return yield* moves.move(
        {
          type: "thread.move-to-project",
          commandId: CommandId.make(`move:${opened.threadId}`),
          threadId: opened.threadId,
          targetProjectId: fullAccessProjectId,
          targetThreadId: ThreadId.make(`${opened.threadId}:moved`),
          createdBy: "user",
          creationSource: "web",
        },
        Effect.succeed(answeredBy),
      );
    });
  const modeOf = (opened: {
    readonly threadId: ThreadId;
    readonly orchestrator: Orchestrator.OrchestratorV2["Service"];
  }) =>
    opened.orchestrator
      .getThreadShell(opened.threadId)
      .pipe(Effect.map((shell) => shell?.runtimeMode));

  for (const route of ["settings", "move"] as const) {
    it.effect.each(CODE_SESSIONS)(
      `%s is refused by the ${route} route, the approval still waiting`,
      (session) =>
        Effect.gen(function* () {
          const opened = yield* openCard(PERSON_ONLY_CARDS["tool approval"]);
          const answeredBy = yield* answeredByOf(session);
          const refused = yield* outcome(raise(route, opened, answeredBy));
          assert.match(refused, /^Only you can turn on Full access here, from /);
          assert.notInclude(refused, MACHINE_A_LABEL);
          assert.equal(yield* modeOf(opened), "approval-required");
          assert.equal((yield* opened.request)?.status, "pending");
          if (route === "settings") {
            // Lowering stays open to every session.
            const access = yield* ProjectRuntimeAccess.ProjectRuntimeAccess;
            assert.equal(
              yield* outcome(
                access.updateSettings(projectMode("approval-required"), Effect.succeed(answeredBy)),
              ),
              "accepted",
            );
          }
        }).pipe(Effect.provide(layerRaise)),
    );

    it.effect.each(PERSON_SESSIONS)(`%s raises the thread by the ${route} route`, (session) =>
      Effect.gen(function* () {
        const opened = yield* openCard(PERSON_ONLY_CARDS["tool approval"]);
        assert.equal(
          yield* outcome(raise(route, opened, yield* answeredByOf(session))),
          "accepted",
        );
        assert.equal(yield* modeOf(opened), "full-access");
        // The raise names the person, so Full access may accept what was waiting.
        const records = yield* opened.orchestrator.getThreadRecords(opened.threadId, []);
        assert.equal(records.thread.fullAccessRaise?.by?.presence, "person");
      }).pipe(Effect.provide(layerRaise)),
    );
  }
});

// The structural rule (AC-10): whatever route raised the thread, Full access
// accepts a card that waited from before only when a person made the raise.
describe("Full access judges a waiting card by who raised the thread", () => {
  const layerReactor = FullAccessApprovals.layer.pipe(
    Layer.provideMerge(ThreadManagementService.layer),
    Layer.provide(ProjectStore.layer.pipe(Layer.provide(layerDatabase))),
    Layer.provide(ServerSettings.layerTest()),
    Layer.provideMerge(layerOrchestrator),
  );
  const raise = (opened: { readonly threadId: ThreadId }, by: CardAnswerProvenance) =>
    // As a person's composer sends it, through the intake ws.ts runs.
    ThreadMessageIntake.dispatchCommand(
      {
        type: "thread.runtime-mode.set",
        commandId: CommandId.make(`raise:${opened.threadId}:${by.presence}`),
        threadId: opened.threadId,
        runtimeMode: "full-access",
      },
      Effect.succeed(by),
    );

  it.effect("a code raise leaves it waiting; a person's raise lets Full access accept it", () =>
    Effect.gen(function* () {
      const opened = yield* openCard(PERSON_ONLY_CARDS["tool approval"]);
      yield* TestClock.adjust(1000);
      // An in-process raise for code, as a routine or handoff would make one.
      yield* opened.orchestrator.dispatch({
        type: "thread.runtime-mode.set",
        commandId: CommandId.make(`code-raise:${opened.threadId}`),
        threadId: opened.threadId,
        runtimeMode: "full-access",
        raisedBy: { presence: "code", route: "fleet-window" },
      });
      const threads = yield* ThreadManagementService.ThreadManagementService;
      const raiseOf = threads
        .getThreadRecords(opened.threadId, [])
        .pipe(Effect.map((records) => records.thread.fullAccessRaise));
      assert.equal((yield* raiseOf)?.by?.presence, "code");
      const reactor = yield* FullAccessApprovals.FullAccessApprovals;
      yield* reactor.sweep();
      assert.equal((yield* opened.request)?.status, "pending");

      yield* raise(opened, { presence: "person", route: "own-app" });
      assert.equal((yield* raiseOf)?.by?.presence, "person");
      yield* reactor.sweep();
      const resolved = yield* opened.request;
      assert.equal(resolved?.status, "resolved");
      assert.deepEqual(resolved?.answeredBy, { presence: "system", route: "server" });
    }).pipe(Effect.provide(layerReactor)),
  );
});

// ---------------------------------------------------------------------------
// The app's own responders (AC-04).

describe("the app's own responders", () => {
  /** The command FullAccessApprovals dispatches, in process (FullAccessApprovals.ts). */
  const fullAccessAccept = (opened: { threadId: ThreadId; requestId: RuntimeRequestId }) =>
    ({
      type: "runtime-request.respond",
      commandId: CommandId.make(`server:full-access-accept:${opened.requestId}:1`),
      threadId: opened.threadId,
      requestId: opened.requestId,
      decision: "accept",
      answeredBy: systemAnswerProvenance(),
    }) satisfies OrchestrationV2ServerCommand;

  it.effect.each([
    { card: "tool approval" as const, label: "tool approval" },
    { card: "Codex yes/no form, Supervised" as const, label: "Codex yes/no form" },
  ])("Full access still auto-accepts a $label on a Full access thread", ({ card }) =>
    Effect.gen(function* () {
      const opened = yield* openCard(PERSON_ONLY_CARDS[card], "full-access");
      yield* opened.orchestrator.dispatch(fullAccessAccept(opened));
      const resolved = yield* opened.request;
      assert.equal(resolved?.status, "resolved");
      assert.equal(resolved?.decision, "accept");
      assert.deepEqual(resolved?.answeredBy, { presence: "system", route: "server" });
    }).pipe(Effect.provide(layerOrchestrator)),
  );

  it.effect("Full access never accepts a Claude form", () =>
    Effect.gen(function* () {
      const opened = yield* openCard(PERSON_ONLY_CARDS["Claude form"], "full-access");
      assert.equal(
        yield* outcome(
          opened.orchestrator.dispatch({
            ...fullAccessAccept(opened),
            answers: { confirm: "octo/repo" },
          }),
        ),
        PERSON_ONLY,
      );
      assert.equal((yield* opened.request)?.status, "pending");
    }).pipe(Effect.provide(layerOrchestrator)),
  );

  it.effect("settling a thread closes its open question as the app itself", () =>
    Effect.gen(function* () {
      const opened = yield* openCard(QUESTION);
      const command = yield* Schema.decodeUnknownEffect(
        OrchestrationV2RpcSchemas.dispatchCommand.input,
      )({ type: "thread.settle", commandId: `settle:${opened.name}`, threadId: opened.threadId });
      yield* ThreadMessageIntake.dispatchCommand(command, answeredByOf("fleet-window")).pipe(
        Effect.provide(
          Layer.mock(ThreadManagementService.ThreadManagementService)({
            dispatch: opened.orchestrator.dispatch,
          }),
        ),
      );
      const closed = yield* opened.request;
      assert.notEqual(closed?.status, "pending");
      assert.equal(closed?.decision, "cancel");
      assert.deepEqual(closed?.answeredBy, { presence: "system", route: "server" });
    }).pipe(Effect.provide(layerOrchestrator)),
  );
});

// ---------------------------------------------------------------------------
// An agent through studio_pending_request_respond (AC-07).

const workerThread = ThreadId.make("thread:worker-agent");
/** An agent thread running on B itself, calling with its own thread credential. */
const agentThreadOnB: McpInvocationContext.McpInvocationScope = {
  environmentId: EnvironmentId.make("environment:card-provenance"),
  requestNamespace: "thread:worker-agent",
  thread: {
    threadId: workerThread,
    providerSessionId: "provider-session:worker",
    providerInstanceId: instanceId,
  },
  client: undefined,
  issuedAt: 0,
  capabilities: new Set(["orchestration"]),
};
/**
 * Machine A's worker grant on B: an `mcp-client` session with A's coordinator
 * principal, as `McpOAuth.ts` builds its scope (no thread on B).
 */
const workerGrantFromA: McpInvocationContext.McpInvocationScope = {
  environmentId: EnvironmentId.make("environment:card-provenance"),
  requestNamespace: "client:grant-session",
  thread: undefined,
  client: {
    sessionId: "grant-session",
    principal: { kind: "coordinator", environmentId: EnvironmentId.make(MACHINE_A) },
    label: "Machine A worker",
    access: "full-access",
  },
  issuedAt: 0,
  capabilities: new Set(["orchestration"]),
};
const toolkitClient = McpSchema.McpServerClient.of({
  clientId: 1,
  protocolVersion: "2025-06-18",
  clientCapabilities: {},
  clientInfo: { name: "card-provenance", version: "1" },
  initializePayload: {
    protocolVersion: "2025-06-18",
    capabilities: {},
    clientInfo: { name: "card-provenance", version: "1" },
  },
  getClient: Effect.die("unused"),
});

/** The thread toolkit over one thread holding one pending question; captures what it dispatches. */
const callPendingRespond = (
  target: { threadId: ThreadId; requestId: RuntimeRequestId },
  scope: McpInvocationContext.McpInvocationScope,
) =>
  Effect.gen(function* () {
    const dispatched: Array<OrchestrationV2ServerCommand> = [];
    const thread = {
      id: target.threadId,
      projectId,
      runtimeMode: "full-access",
      interactionMode: "default",
      deletedAt: null,
    };
    const result = yield* Effect.gen(function* () {
      const server = yield* McpServer.McpServer;
      return yield* server
        .callTool({
          name: "studio_pending_request_respond",
          arguments: {
            threadId: target.threadId,
            requestId: target.requestId,
            answers: { q1: "Compact" },
          },
        })
        .pipe(
          Effect.provideService(McpInvocationContext.McpInvocationContext, scope),
          Effect.provideService(McpSchema.McpServerClient, toolkitClient),
        );
    }).pipe(
      Effect.provide(
        McpHttpServer.layerThreadToolkit.pipe(
          Layer.provideMerge(McpServer.McpServer.layer),
          Layer.provide(NodeCrypto.layer),
          Layer.provide(
            Layer.mock(ThreadManagementService.ThreadManagementService)({
              // Both threads in the middle of a turn, the agent's on the codex instance.
              getThreadShell: (id) => Effect.succeed({ ...liveThreadShell(id), projectId }),
              getProjectThreadRecords: () =>
                Effect.succeed({
                  thread,
                  runs: [],
                  runtimeRequests: [
                    { id: target.requestId, kind: "user_input", status: "pending" },
                  ],
                  turnItems: [
                    {
                      type: "user_input_request",
                      requestId: target.requestId,
                      questions: [{ id: "q1" }],
                    },
                  ],
                } as never),
              dispatch: (command) =>
                Effect.sync(() => {
                  dispatched.push(command);
                  return { sequence: 1, storedEvents: [] } as never;
                }),
            }),
          ),
          Layer.provide(Layer.mock(ProviderRegistry.ProviderRegistry)({})),
          Layer.provide(Layer.mock(ProviderAdapterRegistry.ProviderAdapterRegistryV2)({})),
          Layer.provide(Layer.mock(ScheduledTaskService.ScheduledTaskService)({})),
          // A remote coordinator's read checks the target project is not the personal assistant.
          Layer.provide(
            Layer.mock(ProjectService.ProjectService)({
              getById: (id) =>
                Effect.succeed(Option.some(projectFixture(id, { title: "Card proof" }))),
            }),
          ),
          Layer.provide(Layer.mock(SecretRequests.SecretRequests)({})),
        ),
      ),
    );
    return { result, dispatched };
  });

describe("an agent's answer through studio_pending_request_respond", () => {
  const callers = [
    {
      caller: "an agent thread on B",
      scope: agentThreadOnB,
      expected: { presence: "code", route: "worker-grant", threadId: workerThread },
    },
    {
      caller: "machine A's worker grant",
      scope: workerGrantFromA,
      // B knows A's machine, not A's thread: the grant names no thread on B.
      expected: { presence: "code", route: "worker-grant", machineId: MACHINE_A },
    },
  ] satisfies ReadonlyArray<{
    caller: string;
    scope: McpInvocationContext.McpInvocationScope;
    expected: CardAnswerProvenance;
  }>;

  it.effect.each(callers)("$caller answers a question, recorded as code", ({ scope, expected }) =>
    Effect.gen(function* () {
      const opened = yield* openCard(QUESTION);
      const { result, dispatched } = yield* callPendingRespond(opened, scope);
      assert.notEqual(result.isError, true, JSON.stringify(result.content));
      const command = dispatched.find((entry) => entry.type === "runtime-request.respond");
      assert.ok(command?.type === "runtime-request.respond");
      assert.deepEqual(command.answeredBy, expected);
      // The same command on the real orchestrator: accepted, and the card keeps who answered.
      yield* opened.orchestrator.dispatch(command);
      assert.equal((yield* opened.request)?.status, "resolved");
      assert.deepEqual(recordedOnItem(yield* opened.item), expected);
    }).pipe(Effect.provide(layerOrchestrator)),
  );

  it.effect.each(CARD_NAMES)("cannot accept a %s with that provenance", (card) =>
    Effect.gen(function* () {
      const spec = PERSON_ONLY_CARDS[card];
      const opened = yield* openCard(spec);
      assert.equal(
        yield* outcome(
          opened.orchestrator.dispatch({
            type: "runtime-request.respond",
            commandId: CommandId.make(`agent:${opened.name}`),
            threadId: opened.threadId,
            requestId: opened.requestId,
            ...spec.accept,
            answeredBy: { presence: "code", route: "worker-grant", threadId: workerThread },
          }),
        ),
        PERSON_ONLY,
      );
      assert.equal((yield* opened.request)?.status, "pending");
    }).pipe(Effect.provide(layerOrchestrator)),
  );
});

// ---------------------------------------------------------------------------
// The project-action service: the gate runs before anything is applied (AC-03).

const coordinatorThread = ThreadId.make("coordinator");
const archivedProjectId = ProjectId.make("old-site");

interface ProjectWorld {
  readonly projects: Map<ProjectId, Project>;
  readonly updates: Array<ProjectService.ProjectUpdateInput>;
  readonly dispatched: Array<OrchestrationV2ServerCommand>;
}

const layerProjectActions = (world: ProjectWorld) =>
  ProjectActionRequests.layer.pipe(
    Layer.provideMerge(
      Layer.mergeAll(
        Persistence.layerMemory,
        ServerSettings.layerTest({}),
        Layer.mock(ProjectService.ProjectService)({
          getById: (id) => Effect.succeed(Option.fromNullishOr(world.projects.get(id))),
          update: (input) => {
            world.updates.push(input);
            const project = world.projects.get(input.projectId)!;
            return Effect.succeed(project);
          },
        }),
        Layer.mock(ProjectFolderService)({}),
        Layer.mock(ThreadManagementService.ThreadManagementService)({
          getShellSnapshot: () =>
            Effect.succeed({
              threads: [{ id: coordinatorThread, projectId, deletedAt: null }],
              archivedThreads: [],
            } as never),
          getThreadRecords: () =>
            Effect.succeed({
              runs: [{ id: "run-1", ordinal: 1, status: "running", rootNodeId: "node-1" }],
            } as never),
          getThreadShell: () => Effect.succeed({ id: coordinatorThread, projectId } as never),
          dispatch: (command) =>
            Effect.sync(() => {
              world.dispatched.push(command as OrchestrationV2ServerCommand);
              return { sequence: world.dispatched.length, storedEvents: [] } as never;
            }),
        }),
      ),
    ),
    Layer.provide(NodeServices.layer),
  );

const newProjectWorld = (): ProjectWorld => ({
  projects: new Map([
    [projectId, projectFixture(projectId, { title: "Card proof", workspaceRoot: "/p/stub" })],
    [
      archivedProjectId,
      projectFixture(archivedProjectId, { title: "Old site", workspaceRoot: "/p/old" }),
    ],
  ]),
  updates: [],
  dispatched: [],
});

/** As `ws.ts` sends it: the client's respond, decoded, with the derived provenance. */
const answerProjectAction = (
  requestId: RuntimeRequestId,
  choice: string,
  answeredBy: CardAnswerProvenance,
) =>
  Effect.gen(function* () {
    const requests = yield* ProjectActionRequests.ProjectActionRequests;
    const command = yield* Schema.decodeUnknownEffect(
      OrchestrationV2RpcSchemas.dispatchCommand.input,
    )({
      type: "runtime-request.respond",
      commandId: `answer:${requestId}:${choice}`,
      threadId: coordinatorThread,
      requestId,
      answers: { approval: choice },
      answeredBy: FORGED_PERSON,
    });
    yield* refuseReservedCommandId(command);
    if (command.type !== "runtime-request.respond") return yield* Effect.die("not a respond");
    return yield* requests.answer({ ...command, answeredBy });
  });

describe("project-action APPROVE through ProjectActionRequests", () => {
  const rows = [
    ...CODE_SESSIONS.map((session) => ({ session, expected: "refused" as const })),
    ...PERSON_SESSIONS.map((session) => ({ session, expected: "accepted" as const })),
  ];
  it.effect.each(rows)("APPROVE from $session is $expected", ({ session, expected }) => {
    const world = newProjectWorld();
    return Effect.gen(function* () {
      const answeredBy = yield* answeredByOf(session);
      const requests = yield* ProjectActionRequests.ProjectActionRequests;
      const { requestId } = yield* requests.request({
        threadId: coordinatorThread,
        projectId: archivedProjectId,
        action: "archive",
        reason: "Finished.",
      });
      const before = world.dispatched.length;
      const result = yield* outcome(answerProjectAction(requestId, "Approve", answeredBy));
      if (expected === "refused") {
        assert.equal(result, PERSON_ONLY);
        // Nothing applied, and nothing recorded or forwarded.
        assert.deepEqual(world.updates, []);
        assert.equal(world.dispatched.length, before);
        return;
      }
      assert.equal(result, "accepted");
      assert.equal(world.updates.length, 1);
      const resolved = world.dispatched.findLast(
        (command) => command.type === "runtime-request.respond",
      );
      assert.deepEqual(
        resolved?.type === "runtime-request.respond" ? resolved.answeredBy : undefined,
        answeredBy,
      );
    }).pipe(Effect.provide(layerProjectActions(world)));
  });

  it.effect.each(SESSION_NAMES)("Decline from %s passes and changes nothing", (session) => {
    const world = newProjectWorld();
    return Effect.gen(function* () {
      const answeredBy = yield* answeredByOf(session);
      const requests = yield* ProjectActionRequests.ProjectActionRequests;
      const { requestId } = yield* requests.request({
        threadId: coordinatorThread,
        projectId: archivedProjectId,
        action: "archive",
        reason: "Finished.",
      });
      assert.equal(
        yield* outcome(answerProjectAction(requestId, "Decline", answeredBy)),
        "accepted",
      );
      assert.deepEqual(world.updates, []);
    }).pipe(Effect.provide(layerProjectActions(world)));
  });
});

// ---------------------------------------------------------------------------
// Secret Save and access Allow (AC-03).

const secretItem = TurnItemId.make("turn-item:secret-request:1");
const accessItem = TurnItemId.make("turn-item:access-request:1");
const cardThread = ThreadId.make("thread:cards");
const notes: AccessRequestSubject = {
  kind: "app",
  key: accessGrantKey("app", "Notes"),
  label: "Notes",
  detail: "See and control its windows",
};

/** This machine, named as its descriptor names it, so the refusal says which machine. */
const layerMachineB = Layer.succeed(
  ServerEnvironment.ServerEnvironment,
  ServerEnvironment.ServerEnvironment.of({
    getEnvironmentId: Effect.succeed(EnvironmentId.make("environment:b")),
    getDescriptor: Effect.succeed({
      environmentId: EnvironmentId.make("environment:b"),
      label: MACHINE_B_LABEL,
    } as never),
  }),
);
const MACHINE_B_REFUSAL = cardAnswerRefusal(MACHINE_B_LABEL);

/** A thread holding one pending secret and one pending access card, answered like the orchestrator. */
const layerCardThread = (dispatched: Array<OrchestrationV2ServerCommand>) => {
  let secretStatus = "pending";
  let accessStatus = "pending";
  return Layer.mock(ThreadManagementService.ThreadManagementService)({
    getThreadRecords: () =>
      Effect.sync(
        () =>
          ({
            thread: { projectId },
            runs: [{ id: "run-1", status: "running" }],
            turnItems: [
              {
                id: secretItem,
                threadId: cardThread,
                runId: "run-1",
                nodeId: "node-root",
                type: "secret_request",
                label: "GitHub token",
                reason: "Used as GH_TOKEN.",
                secretStatus,
              },
              {
                id: accessItem,
                threadId: cardThread,
                runId: "run-1",
                nodeId: "node-root",
                type: "access_request",
                accessTitle: "Use Notes",
                reason: "To read the shopping list.",
                subjects: [notes],
                accessStatus,
              },
            ],
          }) as never,
      ),
    dispatch: (command) =>
      Effect.sync(() => {
        dispatched.push(command);
        if (command.type === "secret_request.record" && secretStatus === "pending")
          secretStatus = command.secretStatus;
        if (command.type === "access_request.record" && accessStatus === "pending")
          accessStatus = command.accessStatus;
        return {} as never;
      }),
  });
};

const withCardServices = <A, E>(
  body: (input: {
    readonly secrets: SecretRequests.SecretRequests["Service"];
    readonly access: AccessRequests.AccessRequests["Service"];
    readonly stored: Map<string, Uint8Array>;
    readonly dispatched: Array<OrchestrationV2ServerCommand>;
  }) => Effect.Effect<A, E>,
) =>
  Effect.gen(function* () {
    const stored = new Map<string, Uint8Array>();
    const dispatched: Array<OrchestrationV2ServerCommand> = [];
    const layerStore = Layer.succeed(
      ServerSecretStore.ServerSecretStore,
      ServerSecretStore.ServerSecretStore.of({
        get: (name) => Effect.succeed(Option.fromNullishOr(stored.get(name))),
        set: (name, value) => Effect.sync(() => void stored.set(name, value)),
        create: (name, value) => Effect.sync(() => void stored.set(name, value)),
        getOrCreateRandom: (name, bytes) =>
          Effect.sync(() => {
            const value = stored.get(name) ?? new Uint8Array(bytes).fill(7);
            stored.set(name, value);
            return value;
          }),
        remove: (name) => Effect.sync(() => void stored.delete(name)),
      }),
    );
    const layerThread = layerCardThread(dispatched);
    return yield* Effect.gen(function* () {
      return yield* body({
        secrets: yield* SecretRequests.SecretRequests,
        access: yield* AccessRequests.AccessRequests,
        stored,
        dispatched,
      });
    }).pipe(
      Effect.provide(
        Layer.mergeAll(
          SecretRequests.layer.pipe(
            Layer.provide(Layer.mergeAll(layerStore, layerThread, NodeCrypto.layer)),
          ),
          AccessRequests.layer.pipe(Layer.provide(layerThread)),
        ).pipe(
          // The refusal names this machine as the answer runs, so the body keeps it too.
          Layer.provideMerge(layerMachineB),
          Layer.provide(
            ServerConfig.layerTest(process.cwd(), { prefix: "studio-card-provenance-cards-" }).pipe(
              Layer.provideMerge(NodeServices.layer),
            ),
          ),
        ),
      ),
    );
  });

/** The stored secret values, leaving out the server's own salt. */
const storedValues = (stored: Map<string, Uint8Array>) =>
  [...stored.entries()]
    .filter(([name]) => name !== "secret-request-salt")
    .map(([, bytes]) => new TextDecoder().decode(bytes));

describe("secret Save and access Allow", () => {
  const rows = [
    ...CODE_SESSIONS.map((session) => ({ session, expected: "refused" as const })),
    ...PERSON_SESSIONS.map((session) => ({ session, expected: "accepted" as const })),
  ];

  it.effect.each(rows)("secret Save from $session is $expected", ({ session, expected }) =>
    withCardServices(({ secrets, stored, dispatched }) =>
      Effect.gen(function* () {
        const answeredBy = yield* answeredByOf(session);
        const result = yield* outcome(
          secrets.answer(
            {
              threadId: cardThread,
              turnItemId: secretItem,
              answer: { type: "save", secret: "ghp_secret" },
            },
            answeredBy,
          ),
        );
        const records = dispatched.filter((command) => command.type === "secret_request.record");
        if (expected === "refused") {
          assert.equal(result, `person_only: ${MACHINE_B_REFUSAL}`);
          assert.deepEqual(storedValues(stored), []);
          assert.deepEqual(records, []);
          return;
        }
        assert.equal(result, "accepted");
        assert.include(records[0] as object, { secretStatus: "saved" });
        assert.deepEqual((records[0] as { answeredBy?: unknown }).answeredBy, answeredBy);
      }),
    ),
  );

  it.effect.each(rows)("access Allow from $session is $expected", ({ session, expected }) =>
    withCardServices(({ access, dispatched }) =>
      Effect.gen(function* () {
        const answeredBy = yield* answeredByOf(session);
        const result = yield* outcome(
          access.answer(
            {
              threadId: cardThread,
              turnItemId: accessItem,
              answer: { type: "allow", scope: "thread" },
            },
            answeredBy,
          ),
        );
        const records = dispatched.filter((command) => command.type === "access_request.record");
        if (expected === "refused") {
          assert.equal(result, `person_only: ${MACHINE_B_REFUSAL}`);
          assert.deepEqual(records, []);
          return;
        }
        assert.equal(result, "accepted");
        assert.include(records[0] as object, { accessStatus: "allowed" });
        assert.deepEqual((records[0] as { answeredBy?: unknown }).answeredBy, answeredBy);
      }),
    ),
  );

  it.effect.each(SESSION_NAMES)("secret Decline and access Deny from %s pass", (session) =>
    withCardServices(({ secrets, access, dispatched }) =>
      Effect.gen(function* () {
        const answeredBy = yield* answeredByOf(session);
        assert.equal(
          yield* outcome(
            secrets.answer(
              { threadId: cardThread, turnItemId: secretItem, answer: { type: "decline" } },
              answeredBy,
            ),
          ),
          "accepted",
        );
        assert.equal(
          yield* outcome(
            access.answer(
              { threadId: cardThread, turnItemId: accessItem, answer: { type: "deny" } },
              answeredBy,
            ),
          ),
          "accepted",
        );
        assert.deepEqual(
          dispatched.map((command) => (command as { answeredBy?: unknown }).answeredBy),
          [answeredBy, answeredBy],
        );
      }),
    ),
  );
});
