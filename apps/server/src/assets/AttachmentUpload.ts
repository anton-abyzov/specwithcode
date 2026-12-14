import {
  ATTACHMENT_UPLOAD_URL_TTL_MS,
  type AttachmentCreateUploadUrlInput,
  AttachmentUploadSigningKeyError,
} from "@specweave-studio/contracts";
import { HostProcessPlatform } from "@specweave-studio/shared/hostProcess";
import * as Clock from "effect/Clock";
import * as Crypto from "effect/Crypto";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Option from "effect/Option";
import * as Path from "effect/Path";
import * as Schema from "effect/Schema";
import * as Stream from "effect/Stream";
import type * as HttpServerRequest from "effect/http/HttpServerRequest";

import {
  attachmentFileExtension,
  createPendingAttachmentId,
  parseThreadSegmentFromAttachmentId,
  PENDING_ATTACHMENT_THREAD_SEGMENT,
  resolveAttachmentPathById,
  sweepStalePendingAttachments,
} from "../attachmentStore.ts";
import { resolveAttachmentRelativePath } from "../attachmentPaths.ts";
import {
  base64UrlDecodeUtf8,
  base64UrlEncode,
  signPayload,
  timingSafeEqualBase64Url,
} from "../auth/utils.ts";
import * as ServerSecretStore from "../auth/ServerSecretStore.ts";
import * as ConnectDeviceTrust from "../fleet/ConnectDeviceTrust.ts";
import { bindingRefused, requestDeviceClaim } from "../fleet/deviceBoundTransfers.ts";
import * as ServerConfig from "../config.ts";
import { CodexInstallation } from "../provider/CodexInstallation.ts";
import { ServerSettingsService } from "../serverSettings.ts";
import { analyzeMemo } from "./recordedMemo.ts";
import { inferImageExtension } from "../imageMime.ts";

export const ATTACHMENT_UPLOAD_ROUTE_PREFIX = "/api/attachments/upload";

// Asset download tokens share this key, but their signed claim kind is different.
const SIGNING_SECRET_NAME = "asset-access-signing-key";
const PENDING_ATTACHMENT_SWEEP_INTERVAL_MS = 15 * 60_000;
const lastPendingSweepByDirectory = new Map<string, number>();

// One use per signed recording, forgotten on restart. Bound both unused
// tickets and simultaneous app-server processes, independent of file size.
const memoTickets = new Map<string, number>();
let activeMemos = 0;

const AttachmentUploadClaims = Schema.Struct({
  version: Schema.Literal(1),
  kind: Schema.Literal("attachment-upload"),
  type: Schema.Literals(["image", "file", "audio", "video"]).pipe(
    Schema.withDecodingDefault(Effect.succeed("image" as const)),
  ),
  consent: Schema.optionalKey(Schema.Literal(true)),
  attachmentId: Schema.String,
  name: Schema.String,
  mimeType: Schema.String,
  sizeBytes: Schema.Number,
  expiresAt: Schema.Number,
  /** The approved device the URL was signed for (1327); dead once its approval ends. */
  approvedDevice: Schema.optionalKey(
    Schema.Struct({ key: Schema.String, approval: Schema.String }),
  ),
});
export type AttachmentUploadClaims = typeof AttachmentUploadClaims.Type;

const attachmentUploadClaimsJson = Schema.fromJsonString(AttachmentUploadClaims);
const decodeAttachmentUploadClaims = Schema.decodeUnknownOption(attachmentUploadClaimsJson);
const encodeAttachmentUploadClaims = Schema.encodeSync(attachmentUploadClaimsJson);

function decodeClaims(encodedPayload: string): AttachmentUploadClaims | null {
  try {
    return Option.getOrNull(decodeAttachmentUploadClaims(base64UrlDecodeUtf8(encodedPayload)));
  } catch {
    return null;
  }
}

const loadSigningSecret = Effect.gen(function* () {
  const secretStore = yield* ServerSecretStore.ServerSecretStore;
  return yield* secretStore.getOrCreateRandom(SIGNING_SECRET_NAME, 32);
});

export const issueAttachmentUploadUrl = Effect.fn("AttachmentUpload.issueUrl")(function* (
  input: AttachmentCreateUploadUrlInput,
) {
  const secret = yield* loadSigningSecret.pipe(
    Effect.mapError((cause) => new AttachmentUploadSigningKeyError({ cause })),
  );
  const config = yield* ServerConfig.ServerConfig;
  const nowMs = yield* Clock.currentTimeMillis;
  const previousSweep = lastPendingSweepByDirectory.get(config.attachmentsDir);
  if (
    previousSweep === undefined ||
    nowMs - previousSweep >= PENDING_ATTACHMENT_SWEEP_INTERVAL_MS
  ) {
    lastPendingSweepByDirectory.set(config.attachmentsDir, nowMs);
    const swept = sweepStalePendingAttachments({
      attachmentsDir: config.attachmentsDir,
      nowMs,
    });
    if (swept.deleted > 0) {
      yield* Effect.logInfo("Removed expired attachment uploads.", { deleted: swept.deleted });
    }
  }

  const attachmentType = input.type ?? "image";
  const attachmentId = createPendingAttachmentId(
    attachmentType === "file" ? attachmentFileExtension(input.name) : undefined,
  );
  const expiresAt = nowMs + ATTACHMENT_UPLOAD_URL_TTL_MS;
  const approvedDevice = yield* requestDeviceClaim(yield* ConnectDeviceTrust.ConnectDeviceTrust);
  if (attachmentType === "audio" || attachmentType === "video") {
    for (const [id, expiry] of memoTickets) if (expiry <= nowMs) memoTickets.delete(id);
    if (memoTickets.size >= 256)
      return yield* Effect.fail(
        new AttachmentUploadSigningKeyError({ cause: "Too many outstanding recordings" }),
      );
    memoTickets.set(attachmentId, expiresAt);
  }
  const encodedPayload = base64UrlEncode(
    encodeAttachmentUploadClaims({
      version: 1,
      kind: "attachment-upload",
      type: attachmentType,
      ...("consent" in input ? { consent: input.consent } : {}),
      attachmentId,
      name: input.name,
      mimeType: input.mimeType,
      sizeBytes: input.sizeBytes,
      expiresAt,
      ...(approvedDevice === undefined ? {} : { approvedDevice }),
    }),
  );

  return {
    attachmentId,
    relativeUrl: `${ATTACHMENT_UPLOAD_ROUTE_PREFIX}/${encodedPayload}.${signPayload(encodedPayload, secret)}`,
    expiresAt,
  };
});

export const validateAttachmentUploadToken = Effect.fn("AttachmentUpload.validateToken")(function* (
  token: string,
) {
  const [encodedPayload, signature, unexpectedSegment] = token.split(".");
  if (!encodedPayload || !signature || unexpectedSegment) {
    return null;
  }

  const secret = yield* loadSigningSecret.pipe(
    Effect.tapError((cause) =>
      Effect.logError("Failed to load the attachment upload signing key.", { cause }),
    ),
    Effect.orElseSucceed(() => null),
  );
  if (!secret || !timingSafeEqualBase64Url(signature, signPayload(encodedPayload, secret))) {
    return null;
  }

  const claims = decodeClaims(encodedPayload);
  if (!claims || claims.expiresAt <= (yield* Clock.currentTimeMillis)) {
    return null;
  }
  // Signed for a device: only while that device's approval stands (1327).
  if (yield* bindingRefused(yield* ConnectDeviceTrust.ConnectDeviceTrust, claims.approvedDevice))
    return null;
  if (
    (claims.type === "audio" || claims.type === "video") &&
    !memoTickets.delete(claims.attachmentId)
  )
    return null;
  return claims;
});

export type StoreAttachmentUploadResult =
  | { readonly ok: true }
  | { readonly ok: false; readonly status: number; readonly detail: string };

export const storeAttachmentUpload = Effect.fn("AttachmentUpload.store")(function* (
  claims: AttachmentUploadClaims,
  body: Uint8Array | HttpServerRequest.HttpServerRequest["stream"],
) {
  if (body instanceof Uint8Array && body.byteLength !== claims.sizeBytes) {
    return {
      ok: false,
      status: 400,
      detail: `Body was ${body.byteLength} bytes, expected ${claims.sizeBytes}.`,
    } satisfies StoreAttachmentUploadResult;
  }

  if (claims.type === "audio" || claims.type === "video") {
    const kind = claims.type;
    if (!claims.consent || (kind === "video" && (yield* HostProcessPlatform) !== "darwin")) {
      return { ok: false, status: 403, detail: "Recorded input unavailable." } as const;
    }
    return yield* Effect.scoped(
      Effect.gen(function* () {
        const admitted = yield* Effect.acquireRelease(
          Effect.sync(() => {
            if (activeMemos >= 2) return false;
            activeMemos++;
            return true;
          }),
          (held) =>
            Effect.sync(() => {
              if (held) activeMemos--;
            }),
        );
        if (!admitted) return yield* Effect.fail("Busy");
        const settings = yield* Effect.serviceOption(ServerSettingsService);
        const codex = Option.isSome(settings)
          ? (yield* settings.value.getSettings).providers.codex
          : undefined;
        if (codex && !codex.enabled) return yield* Effect.fail("Disabled");
        const fs = yield* FileSystem.FileSystem;
        const path = yield* Path.Path;
        const installation = yield* Effect.serviceOption(CodexInstallation);
        if (Option.isNone(installation)) return yield* Effect.fail("No subscription client");
        const binary = yield* installation.value.acquire();
        const directory = yield* fs.makeTempDirectoryScoped({ prefix: "persi-memo-" });
        const file = path.join(directory, claims.name);
        let received = 0;
        const source = body instanceof Uint8Array ? Stream.make(body) : body;
        yield* Stream.run(
          source.pipe(Stream.takeWhile((chunk) => (received += chunk.length) <= claims.sizeBytes)),
          fs.sink(file),
        );
        if (received !== claims.sizeBytes)
          return { ok: false, status: 400, detail: "Incorrect recording length." } as const;
        const answer = yield* Effect.tryPromise((signal) =>
          analyzeMemo(binary.executablePath, directory, file, kind, signal, codex?.homePath),
        );
        return { ok: true, answer } as const;
      }),
    ).pipe(
      Effect.orElseSucceed(
        () => ({ ok: false, status: 503, detail: "Try on-device transcription." }) as const,
      ),
    );
  }
  const config = yield* ServerConfig.ServerConfig;
  const extension =
    claims.type === "file"
      ? attachmentFileExtension(claims.name)
      : inferImageExtension({ mimeType: claims.mimeType, fileName: claims.name });
  const relativePath = `${claims.attachmentId}${extension}`;
  const finalPath = resolveAttachmentRelativePath({
    attachmentsDir: config.attachmentsDir,
    relativePath,
  });
  const crypto = yield* Crypto.Crypto;
  const partId = yield* crypto.randomUUIDv4.pipe(Effect.orDie);
  const partPath = resolveAttachmentRelativePath({
    attachmentsDir: config.attachmentsDir,
    relativePath: `${relativePath}.${partId}.part`,
  });
  if (!finalPath || !partPath) {
    return { ok: false, status: 500, detail: "Failed to resolve attachment path." };
  }

  const fileSystem = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;
  let receivedBytes = 0;
  const bodyStream = body instanceof Uint8Array ? Stream.make(body) : body;
  return yield* Effect.gen(function* () {
    yield* fileSystem.makeDirectory(path.dirname(finalPath), { recursive: true });
    yield* Stream.run(
      bodyStream.pipe(
        Stream.takeWhile((chunk) => {
          receivedBytes += chunk.byteLength;
          return receivedBytes <= claims.sizeBytes;
        }),
      ),
      fileSystem.sink(partPath),
    );
    if (receivedBytes !== claims.sizeBytes) {
      return {
        ok: false,
        status: 400,
        detail: `Body was ${receivedBytes} bytes, expected ${claims.sizeBytes}.`,
      } satisfies StoreAttachmentUploadResult;
    }
    yield* fileSystem.rename(partPath, finalPath);
    return { ok: true } satisfies StoreAttachmentUploadResult;
  }).pipe(
    Effect.catch((cause) =>
      Effect.logError("Failed to persist attachment upload.", {
        attachmentId: claims.attachmentId,
        cause,
      }).pipe(
        Effect.as({
          ok: false,
          status: 500,
          detail: "Failed to persist upload.",
        } satisfies StoreAttachmentUploadResult),
      ),
    ),
    Effect.ensuring(
      fileSystem.remove(partPath, { force: true }).pipe(Effect.orElseSucceed(() => undefined)),
    ),
  );
});

export const deletePendingAttachment = Effect.fn("AttachmentUpload.deletePending")(function* (
  attachmentId: string,
) {
  if (parseThreadSegmentFromAttachmentId(attachmentId) !== PENDING_ATTACHMENT_THREAD_SEGMENT) {
    return;
  }

  const config = yield* ServerConfig.ServerConfig;
  const attachmentPath = resolveAttachmentPathById({
    attachmentsDir: config.attachmentsDir,
    attachmentId,
  });
  if (!attachmentPath) {
    return;
  }

  const fileSystem = yield* FileSystem.FileSystem;
  yield* fileSystem.remove(attachmentPath, { force: true }).pipe(Effect.orElseSucceed(() => {}));
});
