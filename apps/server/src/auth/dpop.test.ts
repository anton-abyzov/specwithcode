// @effect-diagnostics nodeBuiltinImport:off -- end-to-end upgrade test writes a legacy dpop-proof-<digest>.bin marker to a temp secretsDir.
import * as NodeCrypto from "node:crypto";
import * as NodeFS from "node:fs";
import * as NodeOS from "node:os";
import * as NodePath from "node:path";

import { assert, expect, it as effectIt } from "@effect/vitest";
import * as NodePlatformCrypto from "@effect/platform-node/NodeCrypto";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as Exit from "effect/Exit";
import * as Layer from "effect/Layer";
import * as HttpServerRequest from "effect/http/HttpServerRequest";
import * as TestClock from "effect/testing/TestClock";
import { describe, it } from "vite-plus/test";

import * as DpopReplayStore from "./DpopReplayStore.ts";
import { DpopReplayAlreadyExistsError, DpopReplayStoreError } from "./DpopReplayStore.ts";
import {
  DPOP_REPLAY_MARKER_PREFIX,
  checkRequestDpopProof,
  mapDpopFailureReason,
  mapDpopReplayStoreError,
  verifyRequestDpopProof,
} from "./dpop.ts";
import { makeTestDpopKey } from "./dpopProof.testkit.ts";

describe("mapDpopReplayStoreError", () => {
  it("reports replay conflicts as invalid credentials", () => {
    const cause = new DpopReplayAlreadyExistsError({ replayKey: "thumbprint-jti-hash" });
    const error = mapDpopReplayStoreError(cause);

    expect(error._tag).toBe("ServerAuthInvalidCredentialError");
    if (error._tag === "ServerAuthInvalidCredentialError") {
      expect(error.cause).toBe(cause);
      expect(error.dpopFailureReason).toBe("replay");
    }
  });

  it("reports replay-store availability failures as internal errors", () => {
    const error = mapDpopReplayStoreError(
      new DpopReplayStoreError({
        operation: "record",
        cause: new Error("SQLITE_READONLY"),
      }),
    );

    expect(error._tag).toBe("ServerAuthDpopReplayStateRecordError");
    if (error._tag === "ServerAuthDpopReplayStateRecordError") {
      expect(error.message).toBe("Failed to record DPoP proof replay state.");
    }
  });
});

describe("mapDpopFailureReason", () => {
  it("maps verifier failures to safe client-facing categories", () => {
    const mappings = [
      ["time_window", "time_window"],
      ["key_mismatch", "key_mismatch"],
      ["method_mismatch", "request_mismatch"],
      ["url_mismatch", "request_mismatch"],
      ["access_token_hash_mismatch", "token_mismatch"],
      ["missing_proof", "invalid_proof"],
      ["malformed_proof", "invalid_proof"],
      ["invalid_signature", "invalid_proof"],
      ["invalid_proof", "invalid_proof"],
    ] as const;

    for (const [code, expected] of mappings) {
      expect(mapDpopFailureReason(code)).toBe(expected);
    }
  });
});

describe("dpop upgrade compatibility", () => {
  effectIt.effect(
    "rejects a proof whose pre-upgrade dpop-proof-<digest>.bin marker exists in secretsDir",
    () =>
      Effect.gen(function* () {
        const dir = yield* Effect.acquireRelease(
          Effect.sync(() => NodeFS.mkdtempSync(NodePath.join(NodeOS.tmpdir(), "studio-dpop-upg-"))),
          (tmpDir) =>
            Effect.sync(() => {
              NodeFS.rmSync(tmpDir, { recursive: true, force: true });
            }),
        );
        const start = DateTime.toEpochMillis(DateTime.makeUnsafe("2026-06-01T12:00:00Z"));
        yield* TestClock.setTime(start);

        const key = makeTestDpopKey();
        const url = "http://127.0.0.1:8319/api/auth/session";
        const jti = "legacy-consumed-jti";
        const proof = key.proof({
          method: "POST",
          url,
          jti,
          iat: Math.floor(start / 1_000),
        });
        const legacyDigest = NodeCrypto.createHash("sha256")
          .update(`${key.thumbprint}:${jti}`)
          .digest("base64url");
        NodeFS.writeFileSync(
          NodePath.join(dir, `${DPOP_REPLAY_MARKER_PREFIX}${legacyDigest}.bin`),
          Uint8Array.from([1]),
        );

        const store = yield* DpopReplayStore.makeAtPath(
          NodePath.join(dir, DpopReplayStore.DPOP_REPLAY_DB_FILENAME),
        );
        const env = Layer.mergeAll(
          Layer.succeed(DpopReplayStore.DpopReplayStore, store),
          NodePlatformCrypto.layer,
        );
        const request = HttpServerRequest.fromWeb(
          new Request(url, {
            method: "POST",
            headers: {
              host: "127.0.0.1:8319",
              dpop: proof,
            },
          }),
        );

        const checked = yield* checkRequestDpopProof({
          request,
          expectedThumbprint: key.thumbprint,
        }).pipe(Effect.provide(env), Effect.exit);
        assert.isTrue(Exit.isFailure(checked));
        if (Exit.isFailure(checked)) {
          const reason = checked.cause.reasons[0];
          expect(reason?._tag).toBe("Fail");
          if (reason?._tag === "Fail") {
            expect(reason.error._tag).toBe("ServerAuthInvalidCredentialError");
            if (reason.error._tag === "ServerAuthInvalidCredentialError") {
              expect(reason.error.dpopFailureReason).toBe("replay");
            }
          }
        }

        const verified = yield* verifyRequestDpopProof({
          request,
          expectedThumbprint: key.thumbprint,
        }).pipe(Effect.provide(env), Effect.exit);
        assert.isTrue(Exit.isFailure(verified));
        if (Exit.isFailure(verified)) {
          const reason = verified.cause.reasons[0];
          expect(reason?._tag).toBe("Fail");
          if (reason?._tag === "Fail") {
            expect(reason.error._tag).toBe("ServerAuthInvalidCredentialError");
            if (reason.error._tag === "ServerAuthInvalidCredentialError") {
              expect(reason.error.dpopFailureReason).toBe("replay");
            }
          }
        }
      }).pipe(Effect.scoped),
  );
});
