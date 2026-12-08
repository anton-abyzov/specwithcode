import type { ProviderInstanceId } from "@specweave-studio/contracts";
import * as Crypto from "effect/Crypto";
import * as Effect from "effect/Effect";
import * as Hex from "effect/encoding/Hex";
import * as FileSystem from "effect/FileSystem";
import * as Path from "effect/Path";
import * as Schema from "effect/Schema";

import { writeFileStringAtomically } from "../../atomicWrite.ts";

/**
 * Sign out in the app is the app's own decision. Shared credentials (Google's
 * application-default credentials, a CLI's machine-wide login) can keep
 * working after it, so the instance is recorded as signed out here, and every
 * session start refuses it until a sign-in in the app succeeds. The record is
 * keyed by instance only: the sign-out also changes the instance's settings,
 * and a restart must not forget it.
 */
const encodeRecord = Schema.encodeEffect(
  Schema.fromJsonString(Schema.Struct({ signedOut: Schema.Boolean, at: Schema.String })),
);

const recordPath = Effect.fn("AcpSignedOutRecord.path")(function* (
  cacheDir: string,
  instanceId: ProviderInstanceId,
) {
  const crypto = yield* Crypto.Crypto;
  const path = yield* Path.Path;
  const digest = yield* crypto
    .digest("SHA-256", new TextEncoder().encode(`signed-out:${instanceId}`))
    .pipe(Effect.orDie);
  return path.join(cacheDir, `acp-signed-out-${Hex.encode(digest)}.json`);
});

export const markSignedOut = Effect.fn("AcpSignedOutRecord.markSignedOut")(function* (input: {
  readonly cacheDir: string;
  readonly instanceId: ProviderInstanceId;
  readonly at: string;
}) {
  const fs = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;
  yield* fs.makeDirectory(input.cacheDir, { recursive: true }).pipe(Effect.ignore);
  yield* writeFileStringAtomically({
    filePath: yield* recordPath(input.cacheDir, input.instanceId),
    contents: yield* encodeRecord({ signedOut: true, at: input.at }).pipe(Effect.orDie),
  }).pipe(Effect.provideService(FileSystem.FileSystem, fs), Effect.provideService(Path.Path, path));
});

export const clearSignedOut = Effect.fn("AcpSignedOutRecord.clearSignedOut")(function* (input: {
  readonly cacheDir: string;
  readonly instanceId: ProviderInstanceId;
}) {
  const fs = yield* FileSystem.FileSystem;
  yield* fs.remove(yield* recordPath(input.cacheDir, input.instanceId)).pipe(Effect.ignore);
});

/** True only while a sign-out from the app stands; an unreadable folder counts as signed in. */
export const isSignedOut = Effect.fn("AcpSignedOutRecord.isSignedOut")(function* (input: {
  readonly cacheDir: string;
  readonly instanceId: ProviderInstanceId;
}) {
  const fs = yield* FileSystem.FileSystem;
  return yield* fs
    .exists(yield* recordPath(input.cacheDir, input.instanceId))
    .pipe(Effect.orElseSucceed(() => false));
});

export const signedOutMessage = (machine: string) =>
  `Signed out on ${machine}. Sign in to this provider in Settings > Providers to use it.`;
