// @effect-diagnostics nodeBuiltinImport:off
import * as NodeFS from "node:fs";
import * as NodeOS from "node:os";
import * as NodePath from "node:path";
import * as NodeServices from "@effect/platform-node/NodeServices";
import * as Etag from "effect/http/Etag";
import * as HttpPlatform from "effect/http/HttpPlatform";
import * as HttpRouter from "effect/http/HttpRouter";
import { EnvironmentAuth } from "../auth/EnvironmentAuth.ts";
import { WorkGrants } from "../fleet/WorkGrants.ts";
import { HandoffReceiver } from "../handoff/HandoffReceiver.ts";
import { FolderWorkReceiver } from "../handoff/HandoffBatch.ts";
import { ExtrasReceiver } from "../handoff/ExtrasReceiver.ts";
import * as HandoffRoute from "../handoff/handoffRoute.ts";
import { HANDOFF_PEER_PREFIX } from "../handoff/handoffWire.ts";
import { PEER_CLOUD_USER_HEADER } from "../handoff/handoffPeers.ts";
import { CoordinatorLeaseReceiver } from "./CoordinatorLeaseRoute.ts";
import { CoordinatorMessageReceiver } from "./CoordinatorMessageReceiver.ts";
import { LinkedMemoryPeerReceiver } from "./LinkedMemoryPeers.ts";
import { LinkedPeerReceiver } from "./LinkedPeerRoute.ts";
import { PersonalShareEngine } from "./PersonalShareEngine.ts";
import { expect, it } from "@effect/vitest";
import {
  AuthSessionId,
  ComposerContextId,
  type PersonalContinuationDraft,
  personalContinuationDraftDigestInput,
  DEFAULT_PROJECT_WORKSPACE_SETTINGS,
  EnvironmentId,
  MessageId,
  NodeId,
  TurnItemId,
  type OrchestrationV2TurnItem,
  type OrchestrationV2ExecutionNode,
  ProjectId,
  ProviderInstanceId,
  RunId,
  ThreadId,
  type ChatImageAttachment,
  type ChatFileAttachment,
  type OrchestrationV2ConversationMessage,
  type OrchestrationV2Run,
} from "@specweave-studio/contracts";
import * as KeyedLock from "@specweave-studio/shared/KeyedLock";
import * as Fiber from "effect/Fiber";
import * as TestClock from "effect/testing/TestClock";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Schema from "effect/Schema";
import { createAttachmentId, resolveAttachmentPath } from "../attachmentStore.ts";
import { unscopedGrant } from "../fleet/workGrantPolicy.ts";
import { HandoffPeerError } from "../handoff/handoffPeers.ts";
import {
  continuationRefusalCode,
  CONTINUATION_CONTROL_BYTES,
  CONTINUATION_DELIVERY_BYTES,
  CONTINUATION_DELIVERY_HEADER,
  PersonalContinuationRequest,
  PersonalContinuationResponse,
} from "../handoff/personalContinuationWire.ts";
import * as Receipts from "../orchestration-v2/CommandReceiptStore.ts";
import * as Sink from "../orchestration-v2/EventSink.ts";
import * as Events from "../orchestration-v2/EventStore.ts";
import * as Projections from "../orchestration-v2/ProjectionStore.ts";
import { makeComposerDrafts } from "../composerDrafts/ComposerDrafts.ts";
import { sha256 } from "../nodeCrypto.ts";
import { savePersonalContinuationDraft } from "./personalContinuationDraft.ts";
import { targetId } from "./personalContinuationCommit.ts";
import { makeContinuation } from "./PersonalContinuation.ts";
import { fixtureProjectDatabase, projectFixture } from "./ProjectWorkspace.testkit.ts";
import { continuationSeat, PersonalContinuation } from "./personalContinuationAccess.ts";
import { readSnapshot, type ConversationRecords } from "./personalContinuationSnapshot.ts";
import { personalLinkIdForAccount } from "./personalLinkId.ts";

const owner = Effect.succeed(Number.MAX_SAFE_INTEGER);
const a = EnvironmentId.make("first");
const b = EnvironmentId.make("second");
const first = ProjectId.make("first-project");
const second = ProjectId.make("second-project");
const threadId = ThreadId.make("project-coordinator:first-project");
const requestId = "8f004d37-868a-4c5b-80af-3a0233cc3481";
const model = { instanceId: ProviderInstanceId.make("codex"), model: "destination-model" };
const now = DateTime.makeUnsafe("2026-12-11T12:00:00.000Z");
const runId = RunId.make("personal-run");
const messageId = MessageId.make("owner-message");
const image = Buffer.from(
  "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAOmb9ZkAAAAASUVORK5CYII=",
  "base64",
);
const photo: ChatImageAttachment = {
  id: createAttachmentId(threadId)!,
  name: "plan.png",
  mimeType: "image/png",
  type: "image",
  sizeBytes: image.length,
  source: {
    kind: "snap-shot",
    capturedAt: DateTime.formatIso(now),
    appName: "Calendar",
    windowTitle: "Private window title",
    accessibleText: "Screen reader contents",
  },
};
const rootNodeId = NodeId.make("root-node");
const typed: OrchestrationV2ConversationMessage = {
  id: messageId,
  threadId,
  runId,
  nodeId: rootNodeId,
  createdBy: "user",
  creationSource: "web",
  role: "user",
  text: "Our ![private label](studio-context://v1/image/image-ref)",
  streaming: false,
  createdAt: now,
  updatedAt: now,
  attachments: [photo],
  context: {
    version: 1,
    records: [
      {
        version: 1,
        kind: "image",
        contextId: ComposerContextId.make("image-ref"),
        label: "not copied",
        name: photo.name,
        attachmentId: photo.id,
        mimeType: photo.mimeType,
        sizeBytes: photo.sizeBytes,
      },
    ],
  },
};
const automated: OrchestrationV2ConversationMessage = {
  ...typed,
  id: MessageId.make("automatic"),
  runId: RunId.make("automatic-run"),
  senderThreadId: ThreadId.make("worker"),
  text: "private automatic input",
  attachments: [],
};
const rootNode: OrchestrationV2ExecutionNode = {
  id: rootNodeId,
  threadId,
  runId,
  parentNodeId: null,
  rootNodeId,
  kind: "root_turn",
  status: "completed",
  countsForRun: true,
  providerThreadId: null,
  providerTurnId: null,
  nativeItemRef: null,
  runtimeRequestId: null,
  checkpointScopeId: null,
  startedAt: now,
  completedAt: now,
};
const replyNode: OrchestrationV2ExecutionNode = {
  ...rootNode,
  id: NodeId.make("assistant-reply"),
  kind: "assistant_message",
  parentNodeId: rootNode.id,
  countsForRun: false,
};
const reply: OrchestrationV2ConversationMessage = {
  id: MessageId.make("reply"),
  threadId,
  runId,
  nodeId: replyNode.id,
  createdBy: "agent",
  creationSource: "provider",
  role: "assistant",
  text: "Saturday",
  streaming: false,
  createdAt: DateTime.add(now, { seconds: 1 }),
  updatedAt: now,
  attachments: [],
};
const run: OrchestrationV2Run = {
  id: runId,
  threadId,
  ordinal: 1,
  modelSelection: model,
  providerInstanceId: model.instanceId,
  providerThreadId: null,
  userMessageId: messageId,
  rootNodeId,
  activeAttemptId: null,
  status: "completed",
  requestedAt: now,
  startedAt: now,
  completedAt: now,
  checkpointId: null,
  contextHandoffId: null,
};
function conversation(messages: ReadonlyArray<OrchestrationV2ConversationMessage>) {
  const turnItems = messages.map((m, index): OrchestrationV2TurnItem => {
    const item = {
      id: TurnItemId.make("item-" + m.id),
      threadId,
      runId: m.runId,
      nodeId: m.nodeId,
      providerThreadId: null,
      providerTurnId: null,
      nativeItemRef: null,
      parentItemId: null,
      ordinal: index + 1,
      status: "completed" as const,
      title: null,
      startedAt: m.createdAt,
      completedAt: m.updatedAt,
      updatedAt: m.updatedAt,
      messageId: m.id,
      attachments: m.attachments,
      text: m.text,
    };
    return m.role === "user"
      ? {
          ...item,
          type: "user_message",
          createdBy: m.createdBy,
          creationSource: m.creationSource,
          context: m.context,
          inputIntent: "turn_start",
        }
      : { ...item, type: "assistant_message", streaming: m.streaming };
  });
  return { messages, turnItems };
}
const original: ConversationRecords = {
  thread: {
    id: threadId,
    createdBy: "user",
    creationSource: "web",
    projectId: first,
    title: "Plans",
    providerInstanceId: model.instanceId,
    modelSelection: model,
    runtimeMode: "full-access",
    interactionMode: "default",
    branch: null,
    worktreePath: null,
    activeProviderThreadId: null,
    lineage: { rootThreadId: threadId, parentThreadId: null, relationshipToParent: null },
    forkedFrom: null,
    createdAt: now,
    updatedAt: now,
    archivedAt: null,
    settledOverride: null,
    settledAt: null,
    snoozedUntil: null,
    snoozedAt: null,
    lastVisitedAt: null,
    deletedAt: null,
  },
  runs: [run, { ...run, id: automated.runId!, userMessageId: automated.id, ordinal: 2 }],
  attempts: [],
  nodes: [rootNode, replyNode],
  ...conversation([
    typed,
    reply,
    automated,
    {
      ...reply,
      id: MessageId.make("automated-response"),
      runId: automated.runId,
      text: "private automatic response",
    },
  ]),
};

const layer = Sink.layer.pipe(
  Layer.provideMerge(Layer.mergeAll(Receipts.layer, Projections.layer, Events.layer)),
  Layer.provide(fixtureProjectDatabase([first, second])),
);
const decodeResponse = Schema.decodeUnknownEffect(PersonalContinuationResponse);
const decode = Schema.decodeUnknownEffect(Schema.fromJsonString(PersonalContinuationRequest));

function fixture() {
  return Effect.gen(function* () {
    const dir = yield* Effect.acquireRelease(
      Effect.sync(() => NodeFS.mkdtempSync(NodePath.join(NodeOS.tmpdir(), "persi-copy-"))),
      (path) => Effect.sync(() => NodeFS.rmSync(path, { recursive: true, force: true })),
    );
    const folder = (self: EnvironmentId) => NodePath.join(dir, self);
    NodeFS.mkdirSync(folder(a));
    const path = resolveAttachmentPath({ attachmentsDir: folder(a), attachment: photo })!;
    NodeFS.writeFileSync(path, image);
    const projections = yield* Projections.ProjectionStoreV2;
    const receipts = yield* Receipts.CommandReceiptStoreV2;
    const sink = yield* Sink.EventSinkV2;
    const admission = yield* KeyedLock.make<ProjectId>();
    const deliveries = new Set<string>();
    const state = {
      source: original,
      reverseCredential: Number.MAX_SAFE_INTEGER,
      forwardCredential: Number.MAX_SAFE_INTEGER,
      unavailable: false,
      forged: false,
      legacy: false,
      droppedReply: false,
      delayAdmission: 0,
      delayCommit: 0,
      delayLease: 0,
      delayDelivery: 0,
      delayTransfer: 0,
      hangReverse: false,
      delayReverse: 0,
      delayPreflight: 0,
      http: undefined as
        | undefined
        | ((input: PersonalContinuationRequest) => Effect.Effect<PersonalContinuationResponse>),
      online: true,
      grant: true,
      archived: false,
      denyAtCommit: false,
      disabled: false,
      unexpected: false,
      revision: 1,
      stopBeforeDelivery: false,
      startAfterStage: false,
      draftFailed: false,
      sourceRevokedBeforeDraft: false,
      sourceOfflineAfterStage: false,
      sourceOfflineBeforeDraft: false,
      sourceGrant: true,
      confirms: 0,
    };
    const sent: PersonalContinuationRequest[] = [];
    const services = new Map<EnvironmentId, PersonalContinuation["Service"]>();
    const make = (self: EnvironmentId) =>
      makeContinuation({
        admission: {
          ...admission,
          withLock: (id, use) =>
            admission.withLock(
              id,
              Effect.suspend(() =>
                state.delayAdmission && state.confirms >= 2
                  ? TestClock.adjust(state.delayAdmission).pipe(Effect.andThen(use))
                  : use,
              ),
            ),
        },
        seat: (peer) =>
          continuationSeat({
            self,
            peer,
            account: "owner",
            enabled: !state.disabled,
            allowed: state.grant && (self !== a || state.sourceGrant),
            assistant: projectFixture(self === a ? first : second, {
              workspaceRoot: null,
              workspaceSettings: {
                ...DEFAULT_PROJECT_WORKSPACE_SETTINGS,
                kind: "personal",
                logicalProject: {
                  id: personalLinkIdForAccount("owner"),
                  title: "Persi",
                  coordinatorId: "c",
                  members: [
                    { environmentId: a, projectId: first, coordinatorThreadId: threadId },
                    {
                      environmentId: b,
                      projectId: second,
                      coordinatorThreadId: ThreadId.make("second-main"),
                    },
                  ],
                },
              },
            }),
          }),
        records: (id) =>
          id === threadId
            ? Effect.succeed(state.source)
            : projections
                .getThreadRecords(id, ["runs", "messages", "nodes", "turnItems", "attempts"])
                .pipe(Effect.orDie),
        sequence: () => Effect.sync(() => state.revision),
        peer: (destination, request, beforeDelivery) =>
          Effect.gen(function* () {
            const input = yield* decode(JSON.stringify(request)).pipe(Effect.orDie);
            if (input.confirmSource) {
              state.confirms++;
              const staged = deliveries.has(input.challenge!);
              if (state.startAfterStage && staged) {
                expect(yield* admission.activeKeys).toEqual([]);
                state.revision++;
              }
              if (state.sourceRevokedBeforeDraft && state.confirms > 2) state.sourceGrant = false;
              if (
                state.unavailable ||
                (state.sourceOfflineAfterStage && staged) ||
                (state.sourceOfflineBeforeDraft && state.confirms > 2)
              ) {
                return yield* new HandoffPeerError({
                  code: "unreachable",
                  message: "Offline",
                  uncertain: true,
                });
              }
            }
            if (beforeDelivery) {
              if (state.delayDelivery) yield* TestClock.adjust(state.delayDelivery);
              deliveries.add(input.challenge!);
              if (state.stopBeforeDelivery) state.disabled = true;
              yield* beforeDelivery;
            }
            sent.push(input);
            if (input.snapshot && state.delayTransfer) yield* TestClock.adjust(state.delayTransfer);
            if (!state.online)
              return yield* new HandoffPeerError({
                code: "unreachable",
                message: "offline",
                uncertain: false,
              });
            if (state.unexpected) return {};
            const preflight = !input.confirmSource && !input.snapshot;
            if (state.http && preflight) return yield* state.http(input);
            if ((state.legacy || state.forged) && preflight)
              return {
                checksSource: true as const,
                result: { threadId: targetId(input), environmentId: destination, reused: false },
                ...(state.forged
                  ? {
                      confirmed: input.challenge!,
                      remainingMs: 10_000,
                      reverseProof: "0".repeat(64),
                    }
                  : {}),
              };
            if (input.confirmSource && state.hangReverse) return yield* Effect.never;
            if (input.confirmSource && state.delayReverse)
              yield* TestClock.adjust(state.delayReverse);
            const result = yield* services
              .get(destination)!
              .receive(
                {
                  sourceEnvironmentId: self,
                  credentialExpiresAt: input.confirmSource
                    ? state.reverseCredential
                    : state.forwardCredential,
                  grant: { ...unscopedGrant(self), kind: "own" },
                  cloudUserId: "owner",
                },
                input,
              )
              .pipe(
                Effect.mapError(
                  (error) =>
                    new HandoffPeerError({
                      code: continuationRefusalCode(error.code),
                      message: error.message,
                      uncertain: false,
                    }),
                ),
              );
            if (preflight && state.delayPreflight) yield* TestClock.adjust(state.delayPreflight);
            if (input.snapshot && state.droppedReply)
              return yield* new HandoffPeerError({
                code: "unreachable",
                message: "Reply lost",
                uncertain: true,
              });
            return result;
          }),
        store: {
          attachmentsDir: folder(self),
          saveDraft: (input) =>
            state.draftFailed
              ? Effect.succeed(false)
              : savePersonalContinuationDraft({
                  ...input,
                  dir: folder(self) + "-drafts",
                  guard: state.delayLease
                    ? TestClock.adjust(state.delayLease).pipe(Effect.andThen(input.guard))
                    : input.guard,
                }),
          receipts,
          projections: {
            getThreadShell: (id) =>
              projections
                .getThreadShell(id)
                .pipe(
                  Effect.map((shell) =>
                    state.archived && shell ? { ...shell, archivedAt: now } : shell,
                  ),
                ),
          },
          model: () => Effect.succeed(model),
          sink: {
            commitCommand: (command) =>
              Effect.suspend(() => {
                if (state.denyAtCommit) state.disabled = true;
                return state.delayCommit
                  ? TestClock.adjust(state.delayCommit).pipe(
                      Effect.andThen(sink.commitCommand(command)),
                    )
                  : sink.commitCommand(command);
              }),
          },
        },
      });
    const source = make(a);
    const target = make(b);
    services.set(a, source);
    services.set(b, target);
    const prepare = Effect.gen(function* () {
      const preview = yield* source.preview({ threadId, targetEnvironmentId: b }, owner);
      const input = { plan: preview.plan, requestId };
      return { ...input, ...(yield* target.prepare(input, owner)) };
    });
    return { source, target, state, sent, prepare, path, folder, projections };
  });
}

it.effect(
  "copies only conversation messages to a new idle topic, recovers a lost reply, and can continue back offline from the original bytes",
  () =>
    Effect.gen(function* () {
      const { source, target, state, sent, prepare, path, folder, projections } = yield* fixture();
      const preview = yield* source.preview({ threadId, targetEnvironmentId: b }, owner);
      expect(preview).toMatchObject({ messageCount: 2, skippedCount: 2, attachmentCount: 1 });
      expect(JSON.stringify(preview)).not.toContain("Saturday");
      const request = yield* prepare;
      const results = yield* Effect.all(
        [source.send(request, owner), source.send(request, owner)],
        { concurrency: 2 },
      );
      expect(results.map((row) => row.reused).sort()).toEqual([false, true]);
      const copy = results[0].threadId;
      expect(results[1].threadId).toBe(copy);
      expect(sent[0]?.snapshot).toBeUndefined();
      expect(JSON.stringify(sent)).not.toMatch(
        /private|automatic|Screen reader|studio-context|Calendar/i,
      );
      expect(NodeFS.readdirSync(folder(b))).toHaveLength(1);
      const imported = yield* projections.getThreadRecords(copy, [
        "runs",
        "messages",
        "providerThreads",
        "runtimeRequests",
      ]);
      expect(imported.thread).toMatchObject({
        continuationOrigin: "personal_continuation",
        projectId: second,
        modelSelection: model,
        runtimeMode: "approval-required",
        activeProviderThreadId: null,
      });
      expect(imported.runs).toEqual([]);
      expect(imported.providerThreads).toEqual([]);
      expect(imported.runtimeRequests).toEqual([]);
      expect(imported.messages.map((m) => m.text)).toEqual(["Our plan.png", "Saturday"]);
      const copiedPhoto = imported.messages[0]!.attachments[0]!;
      expect(copiedPhoto.id).not.toBe(photo.id);
      expect(
        NodeFS.readFileSync(
          resolveAttachmentPath({ attachmentsDir: folder(b), attachment: copiedPhoto })!,
        ),
      ).toEqual(image);
      NodeFS.unlinkSync(path);
      const back = yield* target.preview({ threadId: copy, targetEnvironmentId: a }, owner);
      expect(back).toMatchObject({ messageCount: 2, attachmentCount: 1, skippedCount: 0 });
      const reverse = { plan: back.plan, requestId };
      const receipt = yield* target.send(
        { ...reverse, ...(yield* source.prepare(reverse, owner)) },
        owner,
      );
      const roundTrip = yield* projections.getThreadRecords(receipt.threadId, ["messages"]);
      expect(roundTrip.messages.map((m) => m.text)).toEqual(["Our plan.png", "Saturday"]);
      const returnedPhoto = roundTrip.messages[0]!.attachments[0]!;
      expect(
        NodeFS.readFileSync(
          resolveAttachmentPath({ attachmentsDir: folder(a), attachment: returnedPhoto })!,
        ),
      ).toEqual(image);
      expect(yield* source.send(request, owner)).toMatchObject({
        threadId: copy,
        reused: true,
      });
      state.archived = true;
      expect((yield* source.send(request, owner).pipe(Effect.flip)).code).toBe("not_found");
      expect((yield* source.send(request, owner).pipe(Effect.flip)).message).toContain("archived");
    }).pipe(Effect.provide(layer)),
);

it.effect(
  "never exports bytes on offline, stale, expired, unauthorized or malformed preflight",
  () =>
    Effect.gen(function* () {
      const { source, target, state, sent, prepare } = yield* fixture();
      const request = yield* prepare;
      state.online = false;
      expect((yield* source.send(request, owner).pipe(Effect.flip)).code).toBe("not_connected");
      state.online = true;
      state.unexpected = true;
      expect((yield* source.send(request, owner).pipe(Effect.flip)).code).toBe("version_skew");
      state.unexpected = false;
      yield* source.send({ ...request, permit: "0".repeat(64) }, owner).pipe(Effect.flip);
      const caller = {
        sourceEnvironmentId: a,
        credentialExpiresAt: Number.MAX_SAFE_INTEGER,
        grant: { ...unscopedGrant(a), kind: "own" as const },
        cloudUserId: "owner",
      };
      for (const invalid of [
        { ...caller, cloudUserId: "someone-else" },
        { ...caller, grant: { ...caller.grant, kind: "team" as const } },
        { ...caller, grant: { ...caller.grant, legacy: true } },
        { ...caller, grant: { ...caller.grant, revoked: true } },
        { ...caller, sourceEnvironmentId: b },
      ])
        yield* target.receive(invalid, request).pipe(Effect.flip);
      state.source = { ...original, ...conversation([typed, { ...reply, text: "Changed" }]) };
      expect((yield* source.send(request, owner).pipe(Effect.flip)).code).toBe("stale_plan");
      state.grant = false;
      expect((yield* source.send(request, owner).pipe(Effect.flip)).code).toBe("approval_required");
      expect(sent.every((item) => !item.snapshot)).toBe(true);
    }).pipe(Effect.provide(layer)),
);

it.effect.each([
  "expired",
  "offline",
  "timeout",
  "legacy",
  "forged",
  "preflight delay",
  "discovery delay",
] as const)("no history or draft leaves the source without live reciprocal proof (%s)", (failure) =>
  Effect.gen(function* () {
    const { source, target, state, sent, prepare, folder } = yield* fixture();
    const { plan } = yield* prepare;
    const draft = { prompt: "My unsent question", attachments: [] };
    const input = {
      plan,
      requestId,
      draftDigest: sha256([personalContinuationDraftDigestInput(draft)], "hex"),
    };
    const permission = yield* target.prepare(
      input,
      Effect.succeed(failure === "timeout" ? 30_000 : 100),
    );
    const request = { ...input, ...permission, draft };
    state.unavailable = failure === "offline";
    state.hangReverse = failure === "timeout";
    state.legacy = failure === "legacy";
    state.forged = failure === "forged";
    if (failure === "expired") {
      state.reverseCredential = 1;
      state.delayReverse = 2;
    }
    if (failure === "preflight delay") state.delayPreflight = 101;
    if (failure === "discovery delay") state.delayDelivery = 101;
    const attempt = source.send(request, owner).pipe(Effect.flip);
    if (failure === "timeout") {
      const running = yield* Effect.forkChild(attempt);
      yield* TestClock.adjust("11 seconds");
      expect((yield* Fiber.join(running)).code).toBe("not_connected");
    } else {
      const error = yield* attempt;
      if (state.legacy || state.forged) expect(error.code).toBe("version_skew");
    }
    expect(sent.every((item) => !item.draft && !item.snapshot)).toBe(true);
    expect(NodeFS.existsSync(folder(b))).toBe(false);
  }).pipe(Effect.provide(layer)),
);

it.effect.each([
  "source",
  "destination",
  "forward",
  "reverse",
  "upper bound",
  "challenge",
  "transaction",
  "round trip",
] as const)(
  "history cannot commit after the shortest confirmation deadline during admission (%s)",
  (limit) =>
    Effect.gen(function* () {
      const { source, target, state, sent, prepare, folder } = yield* fixture();
      const { plan } = yield* prepare;
      const input = { plan, requestId };
      const request = {
        ...input,
        ...(yield* target.prepare(input, limit === "destination" ? Effect.succeed(100) : owner)),
      };
      if (limit === "forward") state.forwardCredential = 100;
      if (limit === "reverse") state.reverseCredential = 100;
      if (limit === "challenge") state.delayTransfer = 119_999;
      const shortSource = ["source", "transaction", "round trip"].includes(limit);
      // Spend 20 ms on each reverse hop. The commit cannot reclaim time
      // used by the return trip, even if the machines' wall clocks differ.
      if (limit === "round trip") state.delayReverse = 20;
      if (limit === "transaction") state.delayCommit = 101;
      else
        state.delayAdmission = limit === "upper bound" ? 10_001 : limit === "round trip" ? 50 : 101;
      yield* source.send(request, shortSource ? Effect.succeed(100) : owner).pipe(Effect.flip);
      expect(sent.filter((item) => item.snapshot)).toHaveLength(1);
      expect(state.confirms).toBe(2);
      expect(NodeFS.readdirSync(folder(b))).toEqual([]);
      state.delayAdmission = state.delayCommit = state.delayReverse = state.delayTransfer = 0;
      state.forwardCredential = state.reverseCredential = Number.MAX_SAFE_INTEGER;
      // A new owner confirmation can reuse the operation ID, without a duplicate.
      expect(
        (yield* source.send({ ...input, ...(yield* target.prepare(input, owner)) }, owner)).reused,
      ).toBe(false);
    }).pipe(Effect.provide(layer)),
);

it.effect("recovers a lost delivery response using only a newly authenticated preflight", () =>
  Effect.gen(function* () {
    const { source, state, sent, prepare, path } = yield* fixture();
    const request = yield* prepare;
    state.droppedReply = true;
    expect((yield* source.send(request, owner).pipe(Effect.flip)).code).toBe("not_connected");
    NodeFS.unlinkSync(path);
    state.droppedReply = false;
    state.unavailable = true;
    yield* source.send(request, owner).pipe(Effect.flip);
    state.unavailable = false;
    const result = yield* source.send(request, owner);
    expect(result).toMatchObject({ reused: true, threadId: targetId(request) });
    expect(sent.filter((item) => item.snapshot)).toHaveLength(1);
  }).pipe(Effect.provide(layer)),
);

it.effect("rolls back history and removes staged files when access changes at commit", () =>
  Effect.gen(function* () {
    const { source, state, folder, prepare } = yield* fixture();
    const request = yield* prepare;
    state.denyAtCommit = true;
    yield* source.send(request, owner).pipe(Effect.flip);
    expect(NodeFS.readdirSync(folder(b))).toEqual([]);
    state.disabled = false;
    state.denyAtCommit = false;
    expect((yield* source.send(request, owner)).reused).toBe(false);
    expect(NodeFS.readdirSync(folder(b))).toHaveLength(1);
  }).pipe(Effect.provide(layer)),
);

it.effect(
  "refuses active turns, secret-like content, invalid context, oversized or missing bytes and foreign or linked attachments",
  () =>
    Effect.gen(function* () {
      const { folder, path } = yield* fixture();
      const check = (changes: Partial<OrchestrationV2ConversationMessage>) =>
        readSnapshot(
          { ...original, ...conversation([{ ...typed, context: undefined, ...changes }]) },
          threadId,
          first,
          folder(a),
        ).pipe(Effect.flip);
      expect(
        (yield* readSnapshot(
          { ...original, runs: [{ ...run, status: "queued" }] },
          threadId,
          first,
          folder(a),
        ).pipe(Effect.flip)).message,
      ).toContain("queued");
      expect((yield* check({ text: "Bearer " + "Z".repeat(36) })).message).toContain("secret");
      expect((yield* check({ text: typed.text })).message).toContain("local context");
      expect(
        (yield* check({
          text: "missing",
          attachments: [{ ...photo, id: createAttachmentId("foreign")! }],
        })).message,
      ).toContain("unsafe");
      expect(
        (yield* check({ text: "big", attachments: [{ ...photo, sizeBytes: 26_000_000 }] })).message,
      ).toContain("limit");
      NodeFS.writeFileSync(path, Buffer.alloc(photo.sizeBytes, 65));
      expect((yield* check({ text: "not an image" })).message).toContain("unsafe");
      NodeFS.renameSync(path, path + ".original");
      expect((yield* check({ text: "gone" })).message).toContain("missing");
      NodeFS.symlinkSync(path + ".original", path);
      expect((yield* check({ text: "link" })).message).toContain("missing");
    }).pipe(Effect.provide(layer)),
);

it.effect(
  "keeps a long personal topic intact, binds a text attachment, and rejects tampered snapshots",
  () =>
    Effect.gen(function* () {
      const { source, target, state, prepare, folder, projections } = yield* fixture();
      const note: ChatFileAttachment = {
        id: createAttachmentId(threadId, "txt")!,
        name: "notes.txt",
        mimeType: "text/plain",
        sizeBytes: 6,
        type: "file",
      };
      const path = resolveAttachmentPath({ attachmentsDir: folder(a), attachment: note })!;
      NodeFS.writeFileSync(path, "notes!");
      const text = "a thought ".repeat(80_000);
      state.source = {
        ...original,
        ...conversation([{ ...typed, context: undefined, attachments: [note], text }, reply]),
      };
      const request = yield* prepare;
      const { snapshot } = yield* readSnapshot(state.source, threadId, first, folder(a));
      const caller = {
        sourceEnvironmentId: a,
        credentialExpiresAt: Number.MAX_SAFE_INTEGER,
        cloudUserId: "owner",
        grant: { ...unscopedGrant(a), kind: "own" as const },
      };
      const invalid = {
        ...request,
        challenge: "b".repeat(64),
        snapshot: { ...snapshot, title: "Unexpected" },
      };
      expect((yield* target.receive(caller, invalid).pipe(Effect.flip)).code).toBe("stale_plan");
      expect(NodeFS.existsSync(folder(b))).toBe(false);
      const result = yield* source.send(request, owner);
      const imported = yield* projections.getThreadRecords(result.threadId, ["messages"]);
      expect(imported.messages[0]?.text).toBe(text);
      expect(
        NodeFS.readFileSync(
          resolveAttachmentPath({
            attachmentsDir: folder(b),
            attachment: imported.messages[0]!.attachments[0]!,
          })!,
          "utf8",
        ),
      ).toBe("notes!");
    }).pipe(Effect.provide(layer)),
);

it.effect(
  "rechecks the visible revision after staging without holding a lock, and never sends after a switch changes",
  () =>
    Effect.gen(function* () {
      const { source, prepare, state, sent, folder } = yield* fixture();
      const request = yield* prepare;
      state.stopBeforeDelivery = true;
      yield* source.send(request, owner).pipe(Effect.flip);
      expect(sent.some((r) => r.snapshot)).toBe(false);
      state.stopBeforeDelivery = false;
      state.disabled = false;
      state.startAfterStage = true;
      yield* source.send(request, owner).pipe(Effect.flip);
      expect(state.confirms).toBe(3);
      expect(NodeFS.readdirSync(folder(b))).toEqual([]);
      const confirmation = sent.find((r) => r.confirmSource)!;
      expect(confirmation.snapshot).toBeUndefined();
      const late = yield* source
        .receive(
          {
            sourceEnvironmentId: b,
            grant: { ...unscopedGrant(b), kind: "own" },
            cloudUserId: "owner",
          },
          confirmation,
        )
        .pipe(Effect.flip);
      expect(late.code).toBe("stale_plan");
      state.startAfterStage = false;
      state.sourceOfflineAfterStage = true;
      yield* source.send(request, owner).pipe(Effect.flip);
      expect(NodeFS.readdirSync(folder(b))).toEqual([]);
      state.sourceOfflineAfterStage = false;
      expect((yield* source.send(request, owner)).reused).toBe(false);
    }).pipe(Effect.provide(layer)),
);

it.effect.each(["saved", "changed", "offline", "storage", "lease", "reverse expiry"] as const)(
  "an authorized draft copy is separate from idle history and never overwrites it (%s)",
  (outcome) =>
    Effect.gen(function* () {
      const { source, target, state, folder, sent, projections } = yield* fixture();
      const preview = yield* source.preview({ threadId, targetEnvironmentId: b }, owner);
      const draft: PersonalContinuationDraft = {
        prompt: "What about Sunday?",
        attachments: [
          {
            type: "image",
            id: "292c730c-aa2c-45f6-9213-593d479c8897",
            name: photo.name,
            mimeType: photo.mimeType,
            sizeBytes: image.length,
            dataBase64: image.toString("base64"),
          },
        ],
      };
      const draftDigest = sha256([personalContinuationDraftDigestInput(draft)], "hex");
      const input = { plan: preview.plan, requestId, draftDigest };
      const permission = yield* target.prepare(input, owner);
      expect(permission.draftDigest).toBe(draftDigest);
      const request = { ...input, ...permission, draft };
      yield* source
        .send({ ...request, draft: { ...draft, prompt: "Changed outside confirmation" } }, owner)
        .pipe(Effect.flip);
      expect(sent).toHaveLength(0);
      state.sourceRevokedBeforeDraft = outcome === "changed";
      state.sourceOfflineBeforeDraft = outcome === "offline";
      state.draftFailed = outcome === "storage";
      if (outcome === "lease" || outcome === "reverse expiry") state.delayLease = 101;
      if (outcome === "reverse expiry") state.reverseCredential = 100;
      const copy = yield* source.send(request, outcome === "lease" ? Effect.succeed(100) : owner);
      expect(copy.draftCopied).toBe(outcome === "saved");
      expect(sent.filter((r) => r.draft)).toHaveLength(1);
      expect(sent.filter((r) => r.confirmSource).every((r) => !r.draft && !r.snapshot)).toBe(true);
      const topic = yield* projections.getThreadRecords(copy.threadId, ["messages", "runs"]);
      expect(topic.messages.map((m) => m.text)).toEqual(["Our plan.png", "Saturday"]);
      expect(topic.runs).toHaveLength(0);
      const saved = yield* makeComposerDrafts(folder(b) + "-drafts").get({
        key: "thread:" + copy.threadId,
      });
      if (outcome !== "storage") expect(state.confirms).toBe(3);
      if (outcome === "saved") {
        expect(saved.draft?.prompt).toBe(draft.prompt);
        expect(saved.draft?.attachments[0]?.dataBase64).toBe(image.toString("base64"));
      } else expect(saved.draft).toBeNull();
      state.grant = true;
      state.sourceGrant = true;
      state.sourceRevokedBeforeDraft = false;
      state.sourceOfflineBeforeDraft = false;
      state.draftFailed = false;
      state.reverseCredential = Number.MAX_SAFE_INTEGER;
      expect(yield* source.send(request, owner)).toMatchObject({
        threadId: copy.threadId,
        reused: true,
        draftCopied: false,
      });
      expect(sent.filter((r) => r.draft)).toHaveLength(1);
    }).pipe(Effect.provide(layer)),
);

it.live("checks the prepared permit through the actual HTTP route and reads only kept grants", () =>
  Effect.scoped(
    Effect.gen(function* () {
      const { target, source, state, prepare } = yield* fixture();
      const input = yield* prepare;
      let kept = true;
      const route = HandoffRoute.layer.pipe(
        Layer.provideMerge(
          Layer.mergeAll(
            Layer.succeed(PersonalContinuation, target),
            Layer.mock(EnvironmentAuth)({
              authenticateMcpClient: () =>
                Effect.succeed({
                  sessionId: AuthSessionId.make("paired-session"),
                  credentialExpiresAt: Number.MAX_SAFE_INTEGER,
                  label: "machine",
                  access: "auto" as const,
                  principal: { kind: "coordinator" as const, environmentId: a },
                }),
            }),
            Layer.succeed(WorkGrants, {
              ...WorkGrants.defaultValue(),
              enabled: true,
              forClient: () => Effect.die("must not mint a grant"),
            }),
            Layer.mock(CoordinatorMessageReceiver)({
              grantFor: () =>
                Effect.sync(() =>
                  kept ? { ...unscopedGrant(a), kind: "own" as const } : undefined,
                ),
            }),
            Layer.mock(HandoffReceiver)({}),
            Layer.mock(ExtrasReceiver)({}),
            Layer.mock(FolderWorkReceiver)({}),
            Layer.mock(CoordinatorLeaseReceiver)({}),
            Layer.mock(LinkedMemoryPeerReceiver)({}),
            Layer.mock(LinkedPeerReceiver)({}),
            Layer.mock(PersonalShareEngine)({}),
          ),
        ),
        Layer.provideMerge(
          HttpPlatform.layer.pipe(
            Layer.provideMerge(NodeServices.layer),
            Layer.provideMerge(Etag.layerWeak),
          ),
        ),
        Layer.provide(NodeServices.layer),
      );
      const { handler, dispose } = HttpRouter.toWebHandler(route, { disableLogger: true });
      yield* Effect.addFinalizer(() => Effect.promise(dispose));
      const post = (request: unknown, account: string, delivery = false, length?: number) =>
        Effect.promise(() =>
          handler(
            new Request("http://target.local" + HANDOFF_PEER_PREFIX + "/personal-continuation", {
              method: "POST",
              headers: {
                "content-type": "application/json",
                [PEER_CLOUD_USER_HEADER]: account,
                ...(delivery ? { [CONTINUATION_DELIVERY_HEADER]: "1" } : {}),
                ...(length === undefined ? {} : { "content-length": String(length) }),
              },
              body: JSON.stringify(request),
            }),
          ),
        );
      expect((yield* post({}, "owner")).status).toBe(400);
      expect((yield* post(input, "owner", false, CONTINUATION_CONTROL_BYTES + 1)).status).toBe(413);
      expect((yield* post(input, "owner", true, CONTINUATION_DELIVERY_BYTES + 1)).status).toBe(413);
      expect((yield* post(input, "owner", true)).status).toBe(400);
      expect(
        (yield* post({ ...input, draft: { prompt: "not in preflight", attachments: [] } }, "owner"))
          .status,
      ).toBe(400);
      expect((yield* post(input, "other-user")).status).toBe(409);
      expect((yield* post(input, "owner")).status).toBe(409);
      state.http = (control) =>
        Effect.gen(function* () {
          const response = yield* post(control, "owner");
          expect(response.status).toBe(200);
          return yield* decodeResponse(yield* Effect.promise(() => response.json())).pipe(
            Effect.orDie,
          );
        });
      expect((yield* source.send(input, owner)).reused).toBe(false);
      kept = false;
      expect((yield* post(input, "owner")).status).toBe(403);
    }).pipe(Effect.provide(layer)),
  ),
);
