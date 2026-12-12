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
  PreviewTabId,
  ProviderInstanceId,
  ThreadId,
} from "@specweave-studio/contracts";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Layer from "effect/Layer";
import * as Path from "effect/Path";

import {
  createPendingAttachmentId,
  parseThreadSegmentFromAttachmentId,
} from "../../../attachmentStore.ts";
import * as ServerConfig from "../../../config.ts";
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
