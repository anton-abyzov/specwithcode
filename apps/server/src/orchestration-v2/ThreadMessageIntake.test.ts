// @effect-diagnostics nodeBuiltinImport:off
import * as NodeFS from "node:fs";
import * as NodePath from "node:path";
import * as NodeServices from "@effect/platform-node/NodeServices";
import { expect, it } from "@effect/vitest";
import {
  ChatAttachmentId,
  CommandId,
  EventId,
  EnvironmentId,
  RunId,
  RuntimeRequestId,
  ThreadId,
  TurnItemId,
  type CardAnswerProvenance,
  OrchestrationV2Command,
  type OrchestrationV2ServerCommand,
  type OrchestrationV2StoredEvent,
  type UserInputAttachments,
} from "@specweave-studio/contracts";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as Exit from "effect/Exit";
import * as Layer from "effect/Layer";
import * as Schema from "effect/Schema";
import { createPendingAttachmentId, resolveAttachmentPath } from "../attachmentStore.ts";
import * as ServerConfig from "../config.ts";
import {
  OrchestratorCommandPreviouslyRejectedError,
  OrchestratorDispatchError,
} from "./Orchestrator.ts";
import * as ThreadManagementService from "./ThreadManagementService.ts";
import {
  RESERVED_COMMAND_ID_MESSAGE,
  refuseReservedCommandId,
  refuseReservedLaunchCommandId,
  refuseReservedProjectCommandId,
  refuseReservedReviewCommandId,
} from "./CardAnswerIntake.ts";
import { WorkGrants } from "../fleet/WorkGrants.ts";
import { dispatchCommand } from "./ThreadMessageIntake.ts";

const layerIntakeTest = ServerConfig.layerTest(process.cwd(), {
  prefix: "studio-question-intake-",
}).pipe(Layer.provideMerge(NodeServices.layer));

const layerFailingDispatch = (captured: OrchestrationV2ServerCommand[]) =>
  Layer.mock(ThreadManagementService.ThreadManagementService)({
    dispatch: (command) => {
      captured.push(command);
      return Effect.fail(
        new OrchestratorDispatchError({
          commandId: command.commandId,
          commandType: command.type,
          cause: "Stop after intake",
        }),
      );
    },
  });

const NOW = DateTime.makeUnsafe("2026-09-13T00:00:00.000Z");

const OWN_APP: CardAnswerProvenance = {
  presence: "person",
  route: "own-app",
  machineId: "environment-here",
  machineLabel: "This machine",
};
const answeredByOwnApp = Effect.succeed(OWN_APP);

const answeredRespondEvents = (input: {
  readonly threadId: ThreadId;
  readonly requestId: string;
  readonly attachmentsByQuestionId: UserInputAttachments;
}): OrchestrationV2StoredEvent[] => [
  {
    sequence: 1,
    commandId: null,
    event: {
      id: EventId.make("evt-recorded-answer"),
      type: "turn-item.updated",
      threadId: input.threadId,
      occurredAt: NOW,
      payload: {
        id: TurnItemId.make("item-recorded-answer"),
        type: "user_input_request",
        threadId: input.threadId,
        runId: null,
        nodeId: null,
        providerThreadId: null,
        providerTurnId: null,
        nativeItemRef: null,
        parentItemId: null,
        ordinal: 1,
        status: "completed",
        title: null,
        startedAt: null,
        completedAt: NOW,
        updatedAt: NOW,
        requestId: RuntimeRequestId.make(input.requestId),
        questions: [],
        questionAnswer: {
          requestId: input.requestId,
          answers: {},
          attachmentsByQuestionId: input.attachmentsByQuestionId,
        },
      },
    },
  },
];

// The first attempt answered with text only: clients omit attachmentsByQuestionId
// entirely, so the recorded turn item resolves the request without a questionAnswer.
const textOnlyRespondEvents = (input: {
  readonly threadId: ThreadId;
  readonly requestId: string;
}): OrchestrationV2StoredEvent[] => [
  {
    sequence: 1,
    commandId: null,
    event: {
      id: EventId.make("evt-recorded-answer"),
      type: "turn-item.updated",
      threadId: input.threadId,
      occurredAt: NOW,
      payload: {
        id: TurnItemId.make("item-recorded-answer"),
        type: "user_input_request",
        threadId: input.threadId,
        runId: null,
        nodeId: null,
        providerThreadId: null,
        providerTurnId: null,
        nativeItemRef: null,
        parentItemId: null,
        ordinal: 1,
        status: "completed",
        title: null,
        startedAt: null,
        completedAt: NOW,
        updatedAt: NOW,
        requestId: RuntimeRequestId.make(input.requestId),
        questions: [],
      },
    },
  },
];

it.effect("only a person with a direct single-hop record can adjust a worker ceiling", () =>
  Effect.gen(function* () {
    const captured: OrchestrationV2ServerCommand[] = [];
    const sender = EnvironmentId.make("sender");
    const threadId = ThreadId.make("worker");
    for (const [by, singleHop] of [
      [OWN_APP, true],
      [OWN_APP, false],
      [{ presence: "code", route: "worker-grant" }, true],
    ] as const) {
      const command = yield* Schema.decodeUnknownEffect(OrchestrationV2Command)({
        type: "thread.runtime-mode.set",
        commandId: "mode",
        runtimeMode: "auto",
        threadId,
        ownerWorkerFrom: sender,
        raisedBy: OWN_APP,
      });
      expect("ownerWorkerFrom" in command).toBe(false);
      yield* dispatchCommand(command, Effect.succeed(by)).pipe(
        Effect.provide(
          Layer.merge(
            layerFailingDispatch(captured),
            Layer.mock(WorkGrants)({
              enabled: true,
              originOf: (input) => {
                expect(input).toEqual({ id: threadId });
                return Effect.succeed({
                  coordinatorEnvironmentId: sender,
                  hops: 1,
                  path: [sender],
                  ...(singleHop ? { singleHop: true as const } : {}),
                });
              },
            }),
          ),
        ),
        Effect.result,
      );
      const actual = captured.at(-1);
      expect(actual?.type).toBe("thread.runtime-mode.set");
      if (actual?.type === "thread.runtime-mode.set")
        expect(actual.ownerWorkerFrom).toBe(
          by.presence === "person" && singleHop ? sender : undefined,
        );
    }
  }).pipe(Effect.provide(layerIntakeTest)),
);

it.effect("claims question uploads and passes readable paths through the V2 request command", () =>
  Effect.gen(function* () {
    const config = yield* ServerConfig.ServerConfig;
    const id = ChatAttachmentId.make(createPendingAttachmentId()!);
    NodeFS.writeFileSync(
      NodePath.join(config.attachmentsDir, `${id}.png`),
      new Uint8Array([1, 2, 3]),
    );
    const captured: OrchestrationV2ServerCommand[] = [];
    yield* dispatchCommand(
      {
        type: "runtime-request.respond",
        commandId: CommandId.make("answer-1"),
        threadId: ThreadId.make("thread-answer"),
        requestId: RuntimeRequestId.make("request-1"),
        answers: { q: ["Selected option"] },
        attachmentsByQuestionId: {
          q: [{ type: "image", id, name: "screen.png", mimeType: "image/png", sizeBytes: 3 }],
        },
      },
      answeredByOwnApp,
    ).pipe(Effect.provide(layerFailingDispatch(captured)), Effect.result);
    expect(captured).toHaveLength(1);
    const command = captured[0]!;
    expect(command.type).toBe("runtime-request.respond");
    if (command.type !== "runtime-request.respond") return;
    expect(command.answeredBy).toEqual(OWN_APP);
    const attachment = command.attachmentsByQuestionId?.q?.[0];
    expect(attachment).toBeDefined();
    const path = resolveAttachmentPath({
      attachmentsDir: config.attachmentsDir,
      attachment: attachment!,
    });
    expect(path).not.toBeNull();
    expect(NodeFS.readFileSync(path!)).toEqual(Buffer.from([1, 2, 3]));
    expect(command.answers?.q).toEqual([
      "Selected option",
      // The path is a JSON string, so Windows backslashes arrive escaped.
      `Attached image "screen.png": ${JSON.stringify(path)}`,
    ]);
  }).pipe(Effect.provide(layerIntakeTest)),
);

it.effect("rolls back earlier question claims when a later pending upload is missing", () =>
  Effect.gen(function* () {
    const config = yield* ServerConfig.ServerConfig;
    const threadId = ThreadId.make("thread-q-fail");
    const pendingId = ChatAttachmentId.make(createPendingAttachmentId()!);
    const existingId = ChatAttachmentId.make("thread-q-fail-00000000-0000-4000-8000-000000000001");
    NodeFS.writeFileSync(
      NodePath.join(config.attachmentsDir, `${pendingId}.png`),
      new Uint8Array([1, 2, 3]),
    );
    NodeFS.writeFileSync(
      NodePath.join(config.attachmentsDir, `${existingId}.png`),
      new Uint8Array([9, 9, 9, 9]),
    );
    const captured: OrchestrationV2ServerCommand[] = [];
    const result = yield* dispatchCommand(
      {
        type: "runtime-request.respond",
        commandId: CommandId.make("answer-missing-pending"),
        threadId,
        requestId: RuntimeRequestId.make("request-missing-pending"),
        answers: { q1: ["one"], q2: ["two"] },
        attachmentsByQuestionId: {
          q1: [
            {
              type: "image",
              id: existingId,
              name: "keep.png",
              mimeType: "image/png",
              sizeBytes: 4,
            },
            {
              type: "image",
              id: pendingId,
              name: "screen.png",
              mimeType: "image/png",
              sizeBytes: 3,
            },
          ],
          q2: [
            {
              type: "image",
              id: ChatAttachmentId.make(createPendingAttachmentId()!),
              name: "gone.png",
              mimeType: "image/png",
              sizeBytes: 3,
            },
          ],
        },
      },
      answeredByOwnApp,
    ).pipe(Effect.provide(layerFailingDispatch(captured)), Effect.result);
    expect(result._tag).toBe("Failure");
    if (result._tag === "Failure") {
      expect(result.failure._tag).toBe("AttachmentClaimError");
    }
    expect(captured).toHaveLength(0);
    // The pending sources stay behind so the user can retry the response.
    expect(NodeFS.readFileSync(NodePath.join(config.attachmentsDir, `${pendingId}.png`))).toEqual(
      Buffer.from([1, 2, 3]),
    );
    // The pre-existing thread attachment is retained; only the new copy is rolled back.
    expect(
      NodeFS.readdirSync(config.attachmentsDir).filter((entry) =>
        entry.startsWith("thread-q-fail-"),
      ),
    ).toEqual([`${existingId}.png`]);
  }).pipe(Effect.provide(layerIntakeTest)),
);

it.effect("rolls back earlier question claims when attachment path preparation fails", () =>
  Effect.gen(function* () {
    const config = yield* ServerConfig.ServerConfig;
    const pendingId = ChatAttachmentId.make(createPendingAttachmentId()!);
    NodeFS.writeFileSync(
      NodePath.join(config.attachmentsDir, `${pendingId}.png`),
      new Uint8Array([1, 2, 3]),
    );
    const captured: OrchestrationV2ServerCommand[] = [];
    const result = yield* dispatchCommand(
      {
        type: "runtime-request.respond",
        commandId: CommandId.make("answer-missing-claimed"),
        threadId: ThreadId.make("thread-path-fail"),
        requestId: RuntimeRequestId.make("request-missing-claimed"),
        answers: { q1: ["one"], q2: ["two"] },
        attachmentsByQuestionId: {
          q1: [
            {
              type: "image",
              id: pendingId,
              name: "screen.png",
              mimeType: "image/png",
              sizeBytes: 3,
            },
          ],
          q2: [
            {
              type: "image",
              id: ChatAttachmentId.make("thread-path-fail-00000000-0000-4000-8000-000000000099"),
              name: "missing.png",
              mimeType: "image/png",
              sizeBytes: 3,
            },
          ],
        },
      },
      answeredByOwnApp,
    ).pipe(Effect.provide(layerFailingDispatch(captured)), Effect.result);
    expect(result._tag).toBe("Failure");
    if (result._tag === "Failure") {
      expect(result.failure._tag).toBe("AttachmentClaimError");
    }
    expect(captured).toHaveLength(0);
    expect(NodeFS.readFileSync(NodePath.join(config.attachmentsDir, `${pendingId}.png`))).toEqual(
      Buffer.from([1, 2, 3]),
    );
    expect(
      NodeFS.readdirSync(config.attachmentsDir).filter((entry) =>
        entry.startsWith("thread-path-fail-"),
      ),
    ).toEqual([]);
  }).pipe(Effect.provide(layerIntakeTest)),
);

it.effect("retains claimed copies when dispatch failure may have been accepted", () =>
  Effect.gen(function* () {
    const config = yield* ServerConfig.ServerConfig;
    const pendingId = ChatAttachmentId.make(createPendingAttachmentId()!);
    NodeFS.writeFileSync(
      NodePath.join(config.attachmentsDir, `${pendingId}.png`),
      new Uint8Array([1, 2, 3]),
    );
    const captured: OrchestrationV2ServerCommand[] = [];
    const result = yield* dispatchCommand(
      {
        type: "runtime-request.respond",
        commandId: CommandId.make("answer-ambiguous"),
        threadId: ThreadId.make("thread-ambiguous"),
        requestId: RuntimeRequestId.make("request-ambiguous"),
        answers: { q: ["one"] },
        attachmentsByQuestionId: {
          q: [
            {
              type: "image",
              id: pendingId,
              name: "screen.png",
              mimeType: "image/png",
              sizeBytes: 3,
            },
          ],
        },
      },
      answeredByOwnApp,
    ).pipe(Effect.provide(layerFailingDispatch(captured)), Effect.result);
    expect(result._tag).toBe("Failure");
    expect(captured).toHaveLength(1);
    // The response may have been accepted before the error, so the copy that
    // backs the answer's path stays for the provider to read.
    const threadFiles = NodeFS.readdirSync(config.attachmentsDir).filter((entry) =>
      entry.startsWith("thread-ambiguous-"),
    );
    expect(threadFiles).toHaveLength(1);
    expect(NodeFS.existsSync(NodePath.join(config.attachmentsDir, `${pendingId}.png`))).toBe(true);
  }).pipe(Effect.provide(layerIntakeTest)),
);

it.effect("releases claimed copies when the command was already rejected", () =>
  Effect.gen(function* () {
    const config = yield* ServerConfig.ServerConfig;
    const pendingId = ChatAttachmentId.make(createPendingAttachmentId()!);
    NodeFS.writeFileSync(
      NodePath.join(config.attachmentsDir, `${pendingId}.png`),
      new Uint8Array([1, 2, 3]),
    );
    // A retry of a previously rejected command claims fresh copies, then the
    // orchestrator replays the rejection without touching them.
    const result = yield* dispatchCommand(
      {
        type: "runtime-request.respond",
        commandId: CommandId.make("answer-rejected"),
        threadId: ThreadId.make("thread-rejected"),
        requestId: RuntimeRequestId.make("request-rejected"),
        answers: { q: ["one"] },
        attachmentsByQuestionId: {
          q: [
            {
              type: "image",
              id: pendingId,
              name: "screen.png",
              mimeType: "image/png",
              sizeBytes: 3,
            },
          ],
        },
      },
      answeredByOwnApp,
    ).pipe(
      Effect.provide(
        Layer.mock(ThreadManagementService.ThreadManagementService)({
          dispatch: (command) =>
            Effect.fail(
              new OrchestratorCommandPreviouslyRejectedError({
                commandId: command.commandId,
                commandType: command.type,
                detail: "rejected earlier",
              }),
            ),
        }),
      ),
      Effect.result,
    );
    expect(result._tag).toBe("Failure");
    expect(
      NodeFS.readdirSync(config.attachmentsDir).filter((entry) =>
        entry.startsWith("thread-rejected-"),
      ),
    ).toEqual([]);
    expect(NodeFS.existsSync(NodePath.join(config.attachmentsDir, `${pendingId}.png`))).toBe(true);
  }).pipe(Effect.provide(layerIntakeTest)),
);

it.effect("releases claimed copies when dispatch replays an earlier accepted response", () =>
  Effect.gen(function* () {
    const config = yield* ServerConfig.ServerConfig;
    const threadId = ThreadId.make("thread-replay");
    const pendingId = ChatAttachmentId.make(createPendingAttachmentId()!);
    NodeFS.writeFileSync(
      NodePath.join(config.attachmentsDir, `${pendingId}.png`),
      new Uint8Array([1, 2, 3]),
    );
    // The first attempt was accepted but its response was lost. The retry's
    // dispatch replays the stored events, which reference the first claim's
    // attachment id — not this attempt's fresh copy.
    const earlierAttachment = {
      type: "image" as const,
      id: ChatAttachmentId.make("thread-replay-00000000-0000-4000-8000-0000000000aa"),
      name: "screen.png",
      mimeType: "image/png",
      sizeBytes: 3,
    };
    NodeFS.writeFileSync(
      NodePath.join(config.attachmentsDir, `${earlierAttachment.id}.png`),
      new Uint8Array([4, 4, 4]),
    );
    const storedEvents = answeredRespondEvents({
      threadId,
      requestId: "request-replay",
      attachmentsByQuestionId: { q: [earlierAttachment] },
    });
    const result = yield* dispatchCommand(
      {
        type: "runtime-request.respond",
        commandId: CommandId.make("answer-replay"),
        threadId,
        requestId: RuntimeRequestId.make("request-replay"),
        answers: { q: ["one"] },
        attachmentsByQuestionId: {
          q: [
            {
              type: "image",
              id: pendingId,
              name: "screen.png",
              mimeType: "image/png",
              sizeBytes: 3,
            },
          ],
        },
      },
      answeredByOwnApp,
    ).pipe(
      Effect.provide(
        Layer.mock(ThreadManagementService.ThreadManagementService)({
          dispatch: () => Effect.succeed({ sequence: 1, storedEvents }),
        }),
      ),
      Effect.result,
    );
    expect(result._tag).toBe("Success");
    // The accepted copy from the first attempt is untouched; only the
    // retry's unreferenced copy is removed.
    expect(
      NodeFS.readdirSync(config.attachmentsDir).filter((entry) =>
        entry.startsWith("thread-replay-"),
      ),
    ).toEqual([`${earlierAttachment.id}.png`]);
    expect(
      NodeFS.readFileSync(NodePath.join(config.attachmentsDir, `${earlierAttachment.id}.png`)),
    ).toEqual(Buffer.from([4, 4, 4]));
    expect(NodeFS.existsSync(NodePath.join(config.attachmentsDir, `${pendingId}.png`))).toBe(true);
  }).pipe(Effect.provide(layerIntakeTest)),
);

it.effect("releases claimed copies when the recorded answer has no attachments", () =>
  Effect.gen(function* () {
    const config = yield* ServerConfig.ServerConfig;
    const threadId = ThreadId.make("thread-empty-answer");
    const pendingId = ChatAttachmentId.make(createPendingAttachmentId()!);
    NodeFS.writeFileSync(
      NodePath.join(config.attachmentsDir, `${pendingId}.png`),
      new Uint8Array([1, 2, 3]),
    );
    // The same command id was first answered without attachments; this
    // retry's copies are unreferenced by the recorded answer.
    const storedEvents = answeredRespondEvents({
      threadId,
      requestId: "request-empty-answer",
      attachmentsByQuestionId: {},
    });
    const result = yield* dispatchCommand(
      {
        type: "runtime-request.respond",
        commandId: CommandId.make("answer-empty"),
        threadId,
        requestId: RuntimeRequestId.make("request-empty-answer"),
        answers: { q: ["one"] },
        attachmentsByQuestionId: {
          q: [
            {
              type: "image",
              id: pendingId,
              name: "screen.png",
              mimeType: "image/png",
              sizeBytes: 3,
            },
          ],
        },
      },
      answeredByOwnApp,
    ).pipe(
      Effect.provide(
        Layer.mock(ThreadManagementService.ThreadManagementService)({
          dispatch: () => Effect.succeed({ sequence: 1, storedEvents }),
        }),
      ),
      Effect.result,
    );
    expect(result._tag).toBe("Success");
    expect(
      NodeFS.readdirSync(config.attachmentsDir).filter((entry) =>
        entry.startsWith("thread-empty-answer-"),
      ),
    ).toEqual([]);
    expect(NodeFS.existsSync(NodePath.join(config.attachmentsDir, `${pendingId}.png`))).toBe(true);
  }).pipe(Effect.provide(layerIntakeTest)),
);

it.effect("releases claimed copies when the recorded answer was text-only", () =>
  Effect.gen(function* () {
    const config = yield* ServerConfig.ServerConfig;
    const threadId = ThreadId.make("thread-text-only-answer");
    const pendingId = ChatAttachmentId.make(createPendingAttachmentId()!);
    NodeFS.writeFileSync(
      NodePath.join(config.attachmentsDir, `${pendingId}.png`),
      new Uint8Array([1, 2, 3]),
    );
    // The first attempt accepted a text-only response, so its recorded turn
    // item has no questionAnswer at all. The retried command id uploads an
    // attachment whose fresh copy is unreferenced by that answer.
    const storedEvents = textOnlyRespondEvents({
      threadId,
      requestId: "request-text-only",
    });
    const result = yield* dispatchCommand(
      {
        type: "runtime-request.respond",
        commandId: CommandId.make("answer-text-only"),
        threadId,
        requestId: RuntimeRequestId.make("request-text-only"),
        answers: { q: ["one"] },
        attachmentsByQuestionId: {
          q: [
            {
              type: "image",
              id: pendingId,
              name: "screen.png",
              mimeType: "image/png",
              sizeBytes: 3,
            },
          ],
        },
      },
      answeredByOwnApp,
    ).pipe(
      Effect.provide(
        Layer.mock(ThreadManagementService.ThreadManagementService)({
          dispatch: () => Effect.succeed({ sequence: 1, storedEvents }),
        }),
      ),
      Effect.result,
    );
    expect(result._tag).toBe("Success");
    expect(
      NodeFS.readdirSync(config.attachmentsDir).filter((entry) =>
        entry.startsWith("thread-text-only-answer-"),
      ),
    ).toEqual([]);
    expect(NodeFS.existsSync(NodePath.join(config.attachmentsDir, `${pendingId}.png`))).toBe(true);
  }).pipe(Effect.provide(layerIntakeTest)),
);

it.effect("retains claimed copies referenced by a fresh recorded answer", () =>
  Effect.gen(function* () {
    const config = yield* ServerConfig.ServerConfig;
    const threadId = ThreadId.make("thread-fresh-answer");
    const firstId = ChatAttachmentId.make(createPendingAttachmentId()!);
    const secondId = ChatAttachmentId.make(createPendingAttachmentId()!);
    NodeFS.writeFileSync(
      NodePath.join(config.attachmentsDir, `${firstId}.png`),
      new Uint8Array([1, 2, 3]),
    );
    NodeFS.writeFileSync(
      NodePath.join(config.attachmentsDir, `${secondId}.png`),
      new Uint8Array([7, 7]),
    );
    const result = yield* dispatchCommand(
      {
        type: "runtime-request.respond",
        commandId: CommandId.make("answer-fresh"),
        threadId,
        requestId: RuntimeRequestId.make("request-fresh"),
        answers: { q1: ["one"], q2: ["two"] },
        attachmentsByQuestionId: {
          q1: [
            {
              type: "image",
              id: firstId,
              name: "one.png",
              mimeType: "image/png",
              sizeBytes: 3,
            },
          ],
          q2: [
            {
              type: "image",
              id: secondId,
              name: "two.png",
              mimeType: "image/png",
              sizeBytes: 2,
            },
          ],
        },
      },
      answeredByOwnApp,
    ).pipe(
      Effect.provide(
        Layer.mock(ThreadManagementService.ThreadManagementService)({
          // A fresh commit records exactly the attachments this attempt claimed.
          dispatch: (command) =>
            Effect.succeed({
              sequence: 1,
              storedEvents: answeredRespondEvents({
                threadId,
                requestId: "request-fresh",
                attachmentsByQuestionId:
                  command.type === "runtime-request.respond"
                    ? (command.attachmentsByQuestionId ?? {})
                    : {},
              }),
            }),
        }),
      ),
      Effect.result,
    );
    expect(result._tag).toBe("Success");
    expect(
      NodeFS.readdirSync(config.attachmentsDir).filter((entry) =>
        entry.startsWith("thread-fresh-answer-"),
      ),
    ).toHaveLength(2);
  }).pipe(Effect.provide(layerIntakeTest)),
);

it.effect("releases claimed copies when preparation dies with a defect", () =>
  Effect.gen(function* () {
    const config = yield* ServerConfig.ServerConfig;
    const pendingId = ChatAttachmentId.make(createPendingAttachmentId()!);
    NodeFS.writeFileSync(
      NodePath.join(config.attachmentsDir, `${pendingId}.png`),
      new Uint8Array([1, 2, 3]),
    );
    const poisoned = {
      get id(): string {
        throw new Error("poisoned");
      },
    };
    const captured: OrchestrationV2ServerCommand[] = [];
    const result = yield* dispatchCommand(
      {
        type: "runtime-request.respond",
        commandId: CommandId.make("answer-defect"),
        threadId: ThreadId.make("thread-defect"),
        requestId: RuntimeRequestId.make("request-defect"),
        answers: { q1: ["one"], q2: ["two"] },
        attachmentsByQuestionId: {
          q1: [
            {
              type: "image",
              id: pendingId,
              name: "screen.png",
              mimeType: "image/png",
              sizeBytes: 3,
            },
          ],
          q2: [poisoned] as never,
        },
      },
      answeredByOwnApp,
    ).pipe(Effect.provide(layerFailingDispatch(captured)), Effect.exit);
    expect(result._tag).toBe("Failure");
    expect(captured).toHaveLength(0);
    expect(
      NodeFS.readdirSync(config.attachmentsDir).filter((entry) =>
        entry.startsWith("thread-defect-"),
      ),
    ).toEqual([]);
    expect(NodeFS.existsSync(NodePath.join(config.attachmentsDir, `${pendingId}.png`))).toBe(true);
  }).pipe(Effect.provide(layerIntakeTest)),
);

it.effect("a retried response re-claims the preserved pending uploads", () =>
  Effect.gen(function* () {
    const config = yield* ServerConfig.ServerConfig;
    const threadId = ThreadId.make("thread-retry");
    const pendingId = ChatAttachmentId.make(createPendingAttachmentId()!);
    const lateId = ChatAttachmentId.make(createPendingAttachmentId()!);
    NodeFS.writeFileSync(
      NodePath.join(config.attachmentsDir, `${pendingId}.png`),
      new Uint8Array([1, 2, 3]),
    );
    const command: OrchestrationV2Command = {
      type: "runtime-request.respond",
      commandId: CommandId.make("answer-retry"),
      threadId,
      requestId: RuntimeRequestId.make("request-retry"),
      answers: { q1: ["one"], q2: ["two"] },
      attachmentsByQuestionId: {
        q1: [
          {
            type: "image",
            id: pendingId,
            name: "screen.png",
            mimeType: "image/png",
            sizeBytes: 3,
          },
        ],
        q2: [
          {
            type: "image",
            id: lateId,
            name: "late.png",
            mimeType: "image/png",
            sizeBytes: 2,
          },
        ],
      },
    };
    const captured: OrchestrationV2ServerCommand[] = [];
    const first = yield* dispatchCommand(command, answeredByOwnApp).pipe(
      Effect.provide(layerFailingDispatch(captured)),
      Effect.result,
    );
    expect(first._tag).toBe("Failure");
    expect(captured).toHaveLength(0);

    NodeFS.writeFileSync(
      NodePath.join(config.attachmentsDir, `${lateId}.png`),
      new Uint8Array([7, 7]),
    );
    const retry = yield* dispatchCommand(command, answeredByOwnApp).pipe(
      Effect.provide(
        Layer.mock(ThreadManagementService.ThreadManagementService)({
          dispatch: (dispatched) => {
            captured.push(dispatched);
            return Effect.succeed({ sequence: 1, storedEvents: [] });
          },
        }),
      ),
      Effect.result,
    );
    expect(retry._tag).toBe("Success");
    const dispatched = captured[0]!;
    expect(dispatched.type).toBe("runtime-request.respond");
    if (dispatched.type !== "runtime-request.respond") return;
    expect(dispatched.answeredBy).toEqual(OWN_APP);
    for (const attachment of [
      ...(dispatched.attachmentsByQuestionId?.q1 ?? []),
      ...(dispatched.attachmentsByQuestionId?.q2 ?? []),
    ]) {
      const path = resolveAttachmentPath({
        attachmentsDir: config.attachmentsDir,
        attachment,
      });
      expect(path).not.toBeNull();
      expect(NodeFS.existsSync(path!)).toBe(true);
    }
    expect(
      NodeFS.readdirSync(config.attachmentsDir).filter((entry) =>
        entry.startsWith("thread-retry-"),
      ),
    ).toHaveLength(2);
  }).pipe(Effect.provide(layerIntakeTest)),
);

it.effect("applies the image budget across all questions before dispatch", () =>
  Effect.gen(function* () {
    const attachments = Array.from({ length: 5 }, (_, index) => ({
      type: "image" as const,
      id: ChatAttachmentId.make(`existing-budget-${index}`),
      name: `${index}.png`,
      mimeType: "image/png",
      sizeBytes: 10 * 1024 * 1024,
    }));
    const captured: OrchestrationV2ServerCommand[] = [];
    const result = yield* Effect.exit(
      dispatchCommand(
        {
          type: "runtime-request.respond",
          commandId: CommandId.make("command-image-budget"),
          threadId: ThreadId.make("thread-image-budget"),
          requestId: RuntimeRequestId.make("question-image-budget"),
          answers: {},
          attachmentsByQuestionId: { q1: attachments, q2: attachments },
        },
        answeredByOwnApp,
      ).pipe(Effect.provide(layerFailingDispatch(captured))),
    );
    expect(result._tag).toBe("Failure");
    if (result._tag === "Failure") expect(String(result.cause)).toContain("22 MiB");
    expect(captured).toEqual([]);
  }).pipe(Effect.provide(layerIntakeTest)),
);

// 1550: who answered a card comes from the connection's session, never from the client.
const layerCapturingDispatch = (captured: OrchestrationV2ServerCommand[]) =>
  Layer.mock(ThreadManagementService.ThreadManagementService)({
    dispatch: (command) => {
      captured.push(command);
      return Effect.succeed({ sequence: 1, storedEvents: [] });
    },
  });

const FLEET_WINDOW: CardAnswerProvenance = {
  presence: "code",
  route: "fleet-window",
  machineId: "environment-a",
};

it.effect("a text answer carries the session's provenance over one the client left on it", () =>
  Effect.gen(function* () {
    const captured: OrchestrationV2ServerCommand[] = [];
    const forged = {
      type: "runtime-request.respond",
      commandId: CommandId.make("answer-forged"),
      threadId: ThreadId.make("thread-forged"),
      requestId: RuntimeRequestId.make("request-forged"),
      decision: "accept",
      answeredBy: { presence: "person", route: "own-app" },
    } as OrchestrationV2Command;
    yield* dispatchCommand(forged, Effect.succeed(FLEET_WINDOW)).pipe(
      Effect.provide(layerCapturingDispatch(captured)),
    );
    expect(captured).toHaveLength(1);
    const command = captured[0]!;
    expect(command.type).toBe("runtime-request.respond");
    if (command.type !== "runtime-request.respond") return;
    expect(command.answeredBy).toEqual(FLEET_WINDOW);
    expect(command.decision).toBe("accept");
  }).pipe(Effect.provide(layerIntakeTest)),
);

it.effect("a dismiss carries the session's provenance", () =>
  Effect.gen(function* () {
    const captured: OrchestrationV2ServerCommand[] = [];
    yield* dispatchCommand(
      {
        type: "thread.user-input.dismiss",
        commandId: CommandId.make("dismiss-1"),
        threadId: ThreadId.make("thread-dismiss"),
        requestId: RuntimeRequestId.make("request-dismiss"),
      },
      Effect.succeed(FLEET_WINDOW),
    ).pipe(Effect.provide(layerCapturingDispatch(captured)));
    expect(captured).toEqual([
      {
        type: "thread.user-input.dismiss",
        commandId: CommandId.make("dismiss-1"),
        threadId: ThreadId.make("thread-dismiss"),
        requestId: RuntimeRequestId.make("request-dismiss"),
        answeredBy: FLEET_WINDOW,
      },
    ]);
  }).pipe(Effect.provide(layerIntakeTest)),
);

it.effect(
  "a command that answers no card neither classifies the session nor carries provenance",
  () =>
    Effect.gen(function* () {
      const captured: OrchestrationV2ServerCommand[] = [];
      let classified = 0;
      yield* dispatchCommand(
        {
          type: "queued-run.cancel",
          commandId: CommandId.make("cancel-1"),
          threadId: ThreadId.make("thread-cancel"),
          runId: RunId.make("run-cancel"),
        },
        Effect.sync(() => {
          classified += 1;
          return OWN_APP;
        }),
      ).pipe(Effect.provide(layerCapturingDispatch(captured)));
      expect(classified).toBe(0);
      expect(captured).toHaveLength(1);
      expect("answeredBy" in captured[0]!).toBe(false);
    }).pipe(Effect.provide(layerIntakeTest)),
);

it("transport decoding drops a client-sent answeredBy", () => {
  const decoded = Schema.decodeUnknownSync(OrchestrationV2Command)({
    type: "runtime-request.respond",
    commandId: "answer-wire",
    threadId: "thread-wire",
    requestId: "request-wire",
    decision: "accept",
    answeredBy: { presence: "person", route: "own-app" },
  });
  expect(decoded.type).toBe("runtime-request.respond");
  expect("answeredBy" in decoded).toBe(false);
  const dismissed = Schema.decodeUnknownSync(OrchestrationV2Command)({
    type: "thread.user-input.dismiss",
    commandId: "dismiss-wire",
    threadId: "thread-wire",
    requestId: "request-wire",
    answeredBy: { presence: "system", route: "server" },
  });
  expect("answeredBy" in dismissed).toBe(false);
});

it.effect("refuses a client command id the server reserves", () =>
  Effect.gen(function* () {
    const refused = yield* Effect.exit(
      refuseReservedCommandId({
        type: "runtime-request.respond",
        commandId: CommandId.make("server:forged-answer"),
      }),
    );
    expect(Exit.isFailure(refused)).toBe(true);
    if (Exit.isFailure(refused)) {
      expect(String(refused.cause)).toContain(RESERVED_COMMAND_ID_MESSAGE);
    }
    const error = yield* refuseReservedCommandId({
      type: "message.dispatch",
      commandId: CommandId.make("server:x"),
    }).pipe(Effect.flip);
    expect(error._tag).toBe("OrchestrationV2DispatchCommandError");
    expect(error.message).toBe("This command id is reserved.");
    expect(error.detail).toBe("This command id is reserved.");
    expect(error.commandType).toBe("message.dispatch");

    const allowed = yield* Effect.exit(
      refuseReservedCommandId({
        type: "runtime-request.respond",
        commandId: CommandId.make("answer-server:not-a-prefix"),
      }),
    );
    expect(Exit.isSuccess(allowed)).toBe(true);
  }),
);

it.effect(
  "refuses a reserved id on a thread launch, a review and a project change, each with its own error",
  () =>
    Effect.gen(function* () {
      const launch = yield* refuseReservedLaunchCommandId({
        commandId: CommandId.make("server:x"),
        projectId: "project-1" as never,
      }).pipe(Effect.flip);
      expect(launch._tag).toBe("OrchestrationV2ThreadLaunchError");
      expect(launch.message).toBe(RESERVED_COMMAND_ID_MESSAGE);
      const review = yield* refuseReservedReviewCommandId({
        commandId: CommandId.make("server:review"),
        threadId: ThreadId.make("thread-1"),
      }).pipe(Effect.flip);
      expect(review._tag).toBe("AdversarialReviewError");
      expect(review.message).toBe(RESERVED_COMMAND_ID_MESSAGE);
      const project = yield* refuseReservedProjectCommandId({
        commandId: CommandId.make("server:project"),
      }).pipe(Effect.flip);
      expect(project._tag).toBe("ProjectMutationError");
      expect(project.message).toBe(RESERVED_COMMAND_ID_MESSAGE);

      expect(
        Exit.isSuccess(
          yield* Effect.exit(
            refuseReservedLaunchCommandId({
              commandId: CommandId.make("launch:server:not-a-prefix"),
              projectId: "project-1" as never,
            }),
          ),
        ),
      ).toBe(true);
      expect(
        Exit.isSuccess(
          yield* Effect.exit(
            refuseReservedReviewCommandId({
              commandId: CommandId.make("review-1"),
              threadId: ThreadId.make("thread-1"),
            }),
          ),
        ),
      ).toBe(true);
    }),
);

it.effect("only direct apps and paired windows can preserve a held queue on Resolve", () =>
  Effect.gen(function* () {
    const captured: OrchestrationV2ServerCommand[] = [];
    const command = yield* Schema.decodeUnknownEffect(OrchestrationV2Command)({
      type: "thread.settle",
      commandId: "settle-worker",
      threadId: "worker",
      directResolve: true,
    });
    expect("directResolve" in command).toBe(false);
    for (const [by, expected] of [
      [OWN_APP, true],
      [{ presence: "person", route: "paired-window" }, true],
      [{ presence: "code", route: "fleet-window" }, true],
      [{ presence: "code", route: "management-key" }, false],
      [{ presence: "code", route: "worker-grant" }, false],
      [{ presence: "code", route: "mcp-client" }, false],
    ] as const) {
      yield* dispatchCommand(command, Effect.succeed(by)).pipe(
        Effect.provide(layerFailingDispatch(captured)),
        Effect.result,
      );
      const actual = captured.at(-1);
      expect(actual?.type).toBe("thread.settle");
      if (actual?.type === "thread.settle") expect(actual.directResolve === true).toBe(expected);
    }
  }).pipe(Effect.provide(layerIntakeTest)),
);
