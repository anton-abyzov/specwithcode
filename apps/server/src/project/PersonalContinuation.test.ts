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
  DEFAULT_PROJECT_WORKSPACE_SETTINGS,
  EnvironmentId,
  MessageId,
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
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Schema from "effect/Schema";
import { createAttachmentId, resolveAttachmentPath } from "../attachmentStore.ts";
import { unscopedGrant } from "../fleet/workGrantPolicy.ts";
import { HandoffPeerError } from "../handoff/handoffPeers.ts";
import { PersonalContinuationRequest } from "../handoff/personalContinuationWire.ts";
import * as Receipts from "../orchestration-v2/CommandReceiptStore.ts";
import * as Sink from "../orchestration-v2/EventSink.ts";
import * as Events from "../orchestration-v2/EventStore.ts";
import * as Projections from "../orchestration-v2/ProjectionStore.ts";
import { makeContinuation } from "./PersonalContinuation.ts";
import { fixtureProjectDatabase, projectFixture } from "./ProjectWorkspace.testkit.ts";
import { continuationSeat, PersonalContinuation } from "./personalContinuationAccess.ts";
import { readSnapshot, type ConversationRecords } from "./personalContinuationSnapshot.ts";
import { personalLinkIdForAccount } from "./personalLinkId.ts";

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
const typed: OrchestrationV2ConversationMessage = {
  id: messageId,
  threadId,
  runId,
  nodeId: null,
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
const reply: OrchestrationV2ConversationMessage = {
  id: MessageId.make("reply"),
  threadId,
  runId,
  nodeId: null,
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
  rootNodeId: null,
  activeAttemptId: null,
  status: "completed",
  requestedAt: now,
  startedAt: now,
  completedAt: now,
  checkpointId: null,
  contextHandoffId: null,
};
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
  messages: [
    typed,
    reply,
    automated,
    {
      ...reply,
      id: MessageId.make("automated-response"),
      runId: automated.runId,
      text: "private automatic response",
    },
  ],
};

const layer = Sink.layer.pipe(
  Layer.provideMerge(Layer.mergeAll(Receipts.layer, Projections.layer, Events.layer)),
  Layer.provide(fixtureProjectDatabase([first, second])),
);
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
    const state = {
      source: original,
      online: true,
      grant: true,
      archived: false,
      denyAtCommit: false,
      disabled: false,
      unexpected: false,
    };
    const sent: PersonalContinuationRequest[] = [];
    const services = new Map<EnvironmentId, PersonalContinuation["Service"]>();
    const make = (self: EnvironmentId) =>
      makeContinuation({
        admission,
        seat: (peer) =>
          continuationSeat({
            self,
            peer,
            account: "owner",
            enabled: !state.disabled,
            allowed: state.grant,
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
            : projections.getThreadRecords(id, ["runs", "messages"]).pipe(Effect.orDie),
        sequence: () => Effect.succeed(1),
        peer: (destination, request) =>
          Effect.gen(function* () {
            const input = yield* decode(JSON.stringify(request)).pipe(Effect.orDie);
            sent.push(input);
            if (!state.online)
              return yield* new HandoffPeerError({
                code: "unreachable",
                message: "offline",
                uncertain: false,
              });
            if (state.unexpected) return {};
            return yield* services
              .get(destination)!
              .receive(
                {
                  sourceEnvironmentId: self,
                  grant: { ...unscopedGrant(self), kind: "own" },
                  cloudUserId: "owner",
                },
                input,
              )
              .pipe(
                Effect.mapError(
                  (error) =>
                    new HandoffPeerError({
                      code: error.code === "not_found" ? "not_found" : "invalid",
                      message: error.message,
                      uncertain: false,
                    }),
                ),
              );
          }),
        store: {
          attachmentsDir: folder(self),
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
                return sink.commitCommand(command);
              }),
          },
        },
      });
    const source = make(a);
    const target = make(b);
    services.set(a, source);
    services.set(b, target);
    const prepare = Effect.gen(function* () {
      const preview = yield* source.preview({ threadId, targetEnvironmentId: b }, Effect.void);
      const input = { plan: preview.plan, requestId };
      return { ...input, ...(yield* target.prepare(input, Effect.void)) };
    });
    return { source, target, state, sent, prepare, path, folder, projections };
  });
}

it.effect(
  "copies only conversation messages to a new idle topic, recovers a lost reply, and can continue back offline from the original bytes",
  () =>
    Effect.gen(function* () {
      const { source, target, state, sent, prepare, path, folder, projections } = yield* fixture();
      const preview = yield* source.preview({ threadId, targetEnvironmentId: b }, Effect.void);
      expect(preview).toMatchObject({ messageCount: 2, skippedCount: 2, attachmentCount: 1 });
      expect(JSON.stringify(preview)).not.toContain("Saturday");
      const request = yield* prepare;
      const results = yield* Effect.all(
        [source.send(request, Effect.void), source.send(request, Effect.void)],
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
      const back = yield* target.preview({ threadId: copy, targetEnvironmentId: a }, Effect.void);
      expect(back).toMatchObject({ messageCount: 2, attachmentCount: 1, skippedCount: 0 });
      const reverse = { plan: back.plan, requestId };
      const receipt = yield* target.send(
        { ...reverse, ...(yield* source.prepare(reverse, Effect.void)) },
        Effect.void,
      );
      const roundTrip = yield* projections.getThreadRecords(receipt.threadId, ["messages"]);
      expect(roundTrip.messages.map((m) => m.text)).toEqual(["Our plan.png", "Saturday"]);
      const returnedPhoto = roundTrip.messages[0]!.attachments[0]!;
      expect(
        NodeFS.readFileSync(
          resolveAttachmentPath({ attachmentsDir: folder(a), attachment: returnedPhoto })!,
        ),
      ).toEqual(image);
      expect(yield* source.send(request, Effect.void)).toMatchObject({
        threadId: copy,
        reused: true,
      });
      state.archived = true;
      expect((yield* source.send(request, Effect.void).pipe(Effect.flip)).code).toBe("not_found");
      expect((yield* source.send(request, Effect.void).pipe(Effect.flip)).message).toContain(
        "archived",
      );
    }).pipe(Effect.provide(layer)),
);

it.effect(
  "never exports bytes on offline, stale, expired, unauthorized or malformed preflight",
  () =>
    Effect.gen(function* () {
      const { source, target, state, sent, prepare } = yield* fixture();
      const request = yield* prepare;
      state.online = false;
      expect((yield* source.send(request, Effect.void).pipe(Effect.flip)).code).toBe(
        "not_connected",
      );
      state.online = true;
      state.unexpected = true;
      expect((yield* source.send(request, Effect.void).pipe(Effect.flip)).code).toBe(
        "version_skew",
      );
      state.unexpected = false;
      yield* source.send({ ...request, permit: "0".repeat(64) }, Effect.void).pipe(Effect.flip);
      const caller = {
        sourceEnvironmentId: a,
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
      state.source = { ...original, messages: [typed, { ...reply, text: "Changed" }] };
      expect((yield* source.send(request, Effect.void).pipe(Effect.flip)).code).toBe("stale_plan");
      state.grant = false;
      expect((yield* source.send(request, Effect.void).pipe(Effect.flip)).code).toBe(
        "approval_required",
      );
      expect(sent.every((item) => !item.snapshot)).toBe(true);
    }).pipe(Effect.provide(layer)),
);

it.effect("rolls back history and removes staged files when access changes at commit", () =>
  Effect.gen(function* () {
    const { source, state, folder, prepare } = yield* fixture();
    const request = yield* prepare;
    state.denyAtCommit = true;
    yield* source.send(request, Effect.void).pipe(Effect.flip);
    expect(NodeFS.readdirSync(folder(b))).toEqual([]);
    state.disabled = false;
    state.denyAtCommit = false;
    expect((yield* source.send(request, Effect.void)).reused).toBe(false);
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
          { ...original, messages: [{ ...typed, context: undefined, ...changes }] },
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
        messages: [{ ...typed, context: undefined, attachments: [note], text }, reply],
      };
      const request = yield* prepare;
      const { snapshot } = yield* readSnapshot(state.source, threadId, first, folder(a));
      const caller = {
        sourceEnvironmentId: a,
        cloudUserId: "owner",
        grant: { ...unscopedGrant(a), kind: "own" as const },
      };
      const invalid = { ...request, snapshot: { ...snapshot, title: "Unexpected" } };
      expect((yield* target.receive(caller, invalid).pipe(Effect.flip)).code).toBe("stale_plan");
      expect(NodeFS.existsSync(folder(b))).toBe(false);
      const result = yield* source.send(request, Effect.void);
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

it.live("checks the prepared permit through the actual HTTP route and reads only kept grants", () =>
  Effect.scoped(
    Effect.gen(function* () {
      const { target, prepare } = yield* fixture();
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
      const post = (request: unknown, account: string) =>
        Effect.promise(() =>
          handler(
            new Request("http://target.local" + HANDOFF_PEER_PREFIX + "/personal-continuation", {
              method: "POST",
              headers: { "content-type": "application/json", [PEER_CLOUD_USER_HEADER]: account },
              body: JSON.stringify(request),
            }),
          ),
        );
      expect((yield* post({}, "owner")).status).toBe(400);
      expect((yield* post(input, "other-user")).status).toBe(409);
      expect((yield* post(input, "owner")).status).toBe(200);
      kept = false;
      expect((yield* post(input, "owner")).status).toBe(403);
    }).pipe(Effect.provide(layer)),
  ),
);
