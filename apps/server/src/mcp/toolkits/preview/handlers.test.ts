import { McpInvocationContext } from "../../McpInvocationContext.ts";
import {
  PreviewAutomationBroker,
  type PreviewAutomationInvokeInput,
} from "../../PreviewAutomationBroker.ts";
import { liveThreadsLayer } from "../../McpToolAccess.testkit.ts";
import { describe, expect, it } from "@effect/vitest";
import * as NodeServices from "@effect/platform-node/NodeServices";
import {
  EnvironmentId,
  type OrchestrationV2InternalCommand,
  type OrchestrationV2RuntimeRequest,
  PAYMENT_DECLINE,
  type PreviewAutomationError,
  PreviewAutomationNoAvailableHostError,
  PreviewAutomationTimeoutError,
  PreviewTabId,
  ProviderInstanceId,
  ThreadId,
} from "@specweave-studio/contracts";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Layer from "effect/Layer";
import * as Path from "effect/Path";

import {
  createPendingAttachmentId,
  parseThreadSegmentFromAttachmentId,
} from "../../../attachmentStore.ts";
import * as ServerConfig from "../../../config.ts";
import { ThreadManagementService } from "../../../orchestration-v2/ThreadManagementService.ts";
import { userInputRuntimeRequest } from "../../../orchestration-v2/userInputRuntimeRequest.ts";
import { PAYMENT_ALLOW, PAYMENT_PROBE } from "../paymentApproval.ts";
import {
  invokePreview,
  claimPreviewRecording,
  normalizePreviewOpenInput,
  previewLinkCheck,
} from "./handlers.ts";

describe("previewLinkCheck", () => {
  it("checks the destination preview resolves for open and both navigate forms", () => {
    expect(previewLinkCheck("open", { url: "bücher.de" })).toMatchObject({
      linkCheck: expect.stringContaining("Punycode"),
    });
    expect(previewLinkCheck("navigate", { url: "localhost:5173" })).toMatchObject({
      linkCheck: expect.stringContaining("HTTPS"),
    });
    expect(
      previewLinkCheck("navigate", { target: { kind: "url", url: "user:pass@аpple.example" } }),
    ).toMatchObject({ linkCheck: expect.stringMatching(/sign-in.*mixes scripts/) });
    expect(
      previewLinkCheck("navigate", { target: { kind: "environment-port", port: 5173 } }),
    ).toEqual({});
    expect(previewLinkCheck("open", {})).toEqual({});
  });
});

describe("normalizePreviewOpenInput", () => {
  it("leaves an unstated visibility for the client preference to decide", () => {
    // Filling `open` in here would outrank `browserAutoShowFloatingPreview`,
    // which is desktop-local and cannot be read from the server.
    expect(normalizePreviewOpenInput({})).toEqual({ reuseExistingTab: true });
  });

  it("supports show as a legacy alias while preferring open", () => {
    expect(normalizePreviewOpenInput({ show: false })).toEqual({
      open: false,
      reuseExistingTab: true,
      show: false,
    });
    expect(normalizePreviewOpenInput({ open: true, show: false })).toEqual({
      open: true,
      reuseExistingTab: true,
      show: true,
    });
  });
});

describe("claimPreviewRecording", () => {
  it.effect("overlapping and repeated claims return the same retained recording", () =>
    Effect.gen(function* () {
      const config = yield* ServerConfig.ServerConfig;
      const fileSystem = yield* FileSystem.FileSystem;
      const path = yield* Path.Path;
      const uploadedAttachmentId = createPendingAttachmentId(".webm");
      const pendingPath = path.join(config.attachmentsDir, `${uploadedAttachmentId}.webm`);
      yield* fileSystem.makeDirectory(config.attachmentsDir, { recursive: true });
      yield* fileSystem.writeFileString(pendingPath, "video!");
      const response = {
        id: "desktop-recording",
        tabId: "tab-1",
        path: "/desktop/recording.webm",
        mimeType: "video/webm",
        sizeBytes: 6,
        createdAt: "2026-09-07T00:00:00.000Z",
        uploadedAttachmentId,
      };
      const claim = claimPreviewRecording(ThreadId.make("thread-1"), response);
      const [first, second] = yield* Effect.all([claim, claim], { concurrency: "unbounded" });
      expect(first).toEqual(second);
      expect(yield* claim).toEqual(first);
      expect(yield* fileSystem.readFileString(first.path)).toBe("video!");
      expect(yield* fileSystem.exists(pendingPath)).toBe(false);
      const wrongThread = yield* claimPreviewRecording(ThreadId.make("thread-2"), response).pipe(
        Effect.result,
      );
      expect(wrongThread._tag).toBe("Failure");
      const wrongPath = yield* claimPreviewRecording(ThreadId.make("thread-1"), {
        ...response,
        uploadedAttachmentId: `../${uploadedAttachmentId}`,
      }).pipe(Effect.result);
      expect(wrongPath._tag).toBe("Failure");
    }).pipe(
      Effect.provide(
        ServerConfig.layerTest(process.cwd(), { prefix: "studio-preview-recording-" }).pipe(
          Layer.provideMerge(NodeServices.layer),
        ),
      ),
    ),
  );

  it.effect.each([6, 5])(
    "claims only a complete uploaded recording (reported bytes: %s)",
    (sizeBytes) =>
      Effect.gen(function* () {
        const config = yield* ServerConfig.ServerConfig;
        const fileSystem = yield* FileSystem.FileSystem;
        const path = yield* Path.Path;
        const uploadedAttachmentId = createPendingAttachmentId(".webm");
        const pendingPath = path.join(config.attachmentsDir, `${uploadedAttachmentId}.webm`);
        yield* fileSystem.makeDirectory(config.attachmentsDir, { recursive: true });
        yield* fileSystem.writeFileString(pendingPath, "video!");
        const response = {
          id: "desktop-recording",
          tabId: "tab-1",
          path: "/desktop/recording.webm",
          mimeType: "video/webm",
          sizeBytes,
          createdAt: "2026-09-07T00:00:00.000Z",
          uploadedAttachmentId,
        };
        const result = yield* claimPreviewRecording(ThreadId.make("thread-1"), response).pipe(
          Effect.result,
        );
        if (sizeBytes === 6) {
          expect(result._tag).toBe("Success");
          if (result._tag !== "Success") return;
          expect(result.success.path).not.toBe(response.path);
          expect(parseThreadSegmentFromAttachmentId(result.success.id)).toBe("thread-1");
          expect(yield* fileSystem.readFileString(result.success.path)).toBe("video!");
          expect(yield* fileSystem.exists(pendingPath)).toBe(false);
        } else {
          expect(result._tag).toBe("Failure");
          if (result._tag !== "Failure") return;
          expect(result.failure._tag).toBe("PreviewAutomationRecordingTransferError");
          expect(yield* fileSystem.exists(pendingPath)).toBe(true);
        }
      }).pipe(
        Effect.provide(
          ServerConfig.layerTest(process.cwd(), { prefix: "studio-preview-recording-" }).pipe(
            Layer.provideMerge(NodeServices.layer),
          ),
        ),
      ),
  );

  it.effect("reports an older desktop without returning its inaccessible path", () =>
    Effect.gen(function* () {
      const result = yield* claimPreviewRecording(ThreadId.make("thread-1"), {
        id: "desktop-recording",
        tabId: "tab-1",
        path: "/desktop/recording.webm",
        mimeType: "video/webm",
        sizeBytes: 6,
        createdAt: "2026-09-07T00:00:00.000Z",
      }).pipe(Effect.result);
      expect(result._tag).toBe("Failure");
      if (result._tag !== "Failure") return;
      expect(result.failure._tag).toBe("PreviewAutomationRecordingDesktopUpdateRequiredError");
      expect(result.failure.message).toContain("Update the desktop app");
    }).pipe(
      Effect.provide(
        ServerConfig.layerTest(process.cwd(), { prefix: "studio-preview-recording-" }).pipe(
          Layer.provideMerge(NodeServices.layer),
        ),
      ),
    ),
  );
});

it.effect("requires a tab before any multi-tab payment probe and pins unambiguous actions", () =>
  Effect.gen(function* () {
    const first = PreviewTabId.make("first");
    const last = PreviewTabId.make("last");
    const calls: PreviewAutomationInvokeInput[] = [];
    let tabs = [{ tabId: first }, { tabId: last }];
    const services = Layer.mergeAll(
      liveThreadsLayer,
      Layer.succeed(McpInvocationContext, {
        environmentId: EnvironmentId.make("test"),
        capabilities: new Set(["preview"] as const),
        issuedAt: 1,
        requestNamespace: "test",
        client: undefined,
        thread: {
          threadId: ThreadId.make("thread"),
          providerInstanceId: ProviderInstanceId.make("codex"),
          providerSessionId: "session",
        },
      }),
      Layer.mock(PreviewAutomationBroker)({
        invoke: (request) =>
          Effect.sync(() => {
            calls.push(request);
            return (
              request.operation === "status"
                ? { tabs, tabId: last }
                : { origin: "https://example.test", payment: false, documentId: 1 }
            ) as never;
          }),
      }),
    );
    for (const op of ["click", "press", "type", "evaluate"] as const) {
      const error = yield* invokePreview(op, {}).pipe(Effect.provide(services), Effect.flip);
      expect(error.message).toContain("Pass a tabId");
      expect(calls.splice(0).map((r) => r.operation)).toEqual(["status"]);
    }
    yield* invokePreview("click", {}, undefined, first).pipe(Effect.provide(services));
    expect(calls.splice(0, 2).map((r) => [r.operation, r.tabId])).toEqual([
      ["evaluate", first],
      ["click", first],
    ]);
    calls.length = 0;
    tabs = [{ tabId: last }];
    yield* invokePreview("press", {}).pipe(Effect.provide(services));
    expect(calls.slice(1, 3).map((r) => [r.operation, r.tabId])).toEqual([
      ["evaluate", last],
      ["press", last],
    ]);
  }),
);

describe("preview evaluation while another turn is queued", () => {
  const tabId = PreviewTabId.make("canvas");
  const thread = {
    threadId: ThreadId.make("recording"),
    providerInstanceId: ProviderInstanceId.make("codex"),
    providerSessionId: "session",
  };
  const context = {
    environmentId: EnvironmentId.make("test"),
    ...thread,
    operation: "evaluate" as const,
    tabId,
    clientId: "browser",
    connectionId: "connection",
    requestId: "probe",
    timeoutMs: 15_000,
    remoteTag: "fixture",
    remoteMessageLength: 0,
    cause: new Error("private diagnostic"),
  };
  const checkout = {
    origin: "https://shop.test",
    documentId: 1,
    payment: true,
    payee: "North Shop",
    amount: "$12.30",
  };
  type Card = Extract<OrchestrationV2InternalCommand, { type: "user_input_request.record" }>;

  function fixture(probe: Effect.Effect<unknown, PreviewAutomationError>) {
    const cards: Card[] = [];
    const runtimeRequests: OrchestrationV2RuntimeRequest[] = [];
    const calls: unknown[] = [];
    const services = Layer.mergeAll(
      Layer.succeed(McpInvocationContext, {
        environmentId: context.environmentId,
        capabilities: new Set(["preview"] as const),
        issuedAt: 1,
        requestNamespace: "test",
        client: undefined,
        thread,
      }),
      Layer.mock(ThreadManagementService)({
        getThreadRecords: () =>
          Effect.succeed({
            runs: [
              {
                id: "current",
                ordinal: 1,
                status: "running",
                rootNodeId: "root",
                providerInstanceId: thread.providerInstanceId,
              },
              {
                id: "later",
                ordinal: 2,
                status: "queued",
                rootNodeId: null,
                providerInstanceId: thread.providerInstanceId,
              },
            ],
            runtimeRequests,
          } as never),
        dispatch: (command) =>
          Effect.sync(() => {
            if (command.type !== "user_input_request.record") throw new Error(command.type);
            cards.push(command);
            runtimeRequests.push(userInputRuntimeRequest(command, null, DateTime.makeUnsafe(0)));
            return { sequence: cards.length, storedEvents: [] };
          }),
      }),
      Layer.mock(PreviewAutomationBroker)({
        invoke: <A>(request: PreviewAutomationInvokeInput) => {
          if (request.operation === "status") return Effect.succeed({ tabId } as A);
          expect(request.tabId).toBe(tabId);
          expect(request.operation).toBe("evaluate");
          calls.push(request.input);
          return request.updateCurrentTab === false
            ? probe.pipe(Effect.map((value) => value as A))
            : Effect.succeed(440 as A);
        },
      }),
    );
    const evaluate = invokePreview(
      "evaluate",
      { expression: "private expression" },
      undefined,
      tabId,
    ).pipe(Effect.provide(services));
    return { evaluate, cards, calls, runtimeRequests };
  }

  it.effect("executes a read once after a clear non-commerce probe", () =>
    Effect.gen(function* () {
      const { evaluate, cards, calls } = fixture(
        Effect.succeed({
          origin: "http://localhost:3000",
          documentId: 1,
          payment: false,
        }),
      );
      expect((yield* evaluate).result).toBe(440);
      expect(calls).toEqual([{ expression: PAYMENT_PROBE }, { expression: "private expression" }]);
      expect(cards).toHaveLength(0);
    }),
  );

  for (const [reason, probe] of [
    ["loading document", Effect.succeed(null)],
    ["opaque origin", Effect.succeed({ origin: "null", documentId: 1, payment: false })],
    ["timeout", Effect.fail(new PreviewAutomationTimeoutError(context))],
    ["checkout", Effect.succeed({ ...checkout, value: "private value" })],
  ] as const) {
    it.effect("holds evaluation on the active turn: " + reason, () =>
      Effect.gen(function* () {
        const { evaluate, cards, calls, runtimeRequests } = fixture(probe);
        // A repeat while the question is open must not stack another card.
        for (let i = 0; i < 2; i++) {
          const held = yield* Effect.flip(evaluate);
          expect(held._tag).toBe("OrchestratorMcpFailure");
          if (reason !== "checkout")
            expect(held.message).not.toMatch(/payment|card details|allow once/i);
        }
        expect(cards).toHaveLength(1);
        const card = cards[0]!;
        expect(card).toMatchObject({ runId: "current", nodeId: "root" });
        expect(card.requestId).toMatch(/^payment:/);
        const question = card.questions[0]!;
        expect(question.allowCustomAnswer).toBe(false);
        expect(question.options.map((o) => o.value ?? o.label)).toEqual([
          PAYMENT_DECLINE,
          "I'll take over",
        ]);
        expect(question.question).toContain("preview_evaluate");
        expect(JSON.stringify(card)).not.toMatch(/private|Allow once/);
        if (reason === "checkout") {
          for (const field of [checkout.origin, checkout.amount, checkout.payee]) {
            expect(question.question).toContain(field);
          }
        } else {
          expect(question.header).toBe("Page unavailable");
          expect(question.question).not.toMatch(/payment|card details|unknown|purchase/i);
          expect(question.options[0]?.label).not.toContain("payment");
        }
        // Even a stale record containing a positive answer cannot release evaluate.
        runtimeRequests[0] = {
          ...runtimeRequests[0]!,
          status: "resolved",
          resolvedAt: DateTime.makeUnsafe(0),
          answers: { allow: PAYMENT_ALLOW },
        };
        const refused = yield* Effect.flip(evaluate);
        expect(refused._tag).toBe("OrchestratorMcpFailure");
        if (reason !== "checkout") expect(refused.message).not.toMatch(/payment|card details/i);
        expect(cards).toHaveLength(1);
        expect(calls).toEqual(Array(3).fill({ expression: PAYMENT_PROBE }));
      }),
    );
  }

  it.effect(
    "propagates an unavailable host without recording a question or running the action",
    () =>
      Effect.gen(function* () {
        const { evaluate, cards, calls } = fixture(
          Effect.fail(new PreviewAutomationNoAvailableHostError(context)),
        );
        expect((yield* Effect.flip(evaluate))._tag).toBe("PreviewAutomationNoAvailableHostError");
        expect(calls).toEqual([{ expression: PAYMENT_PROBE }]);
        expect(cards).toHaveLength(0);
      }),
  );
});
