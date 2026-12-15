import { expect, it } from "@effect/vitest";
import {
  AuthAccessWriteScope,
  AuthOrchestrationOperateScope,
  AuthSessionId,
  EnvironmentId,
  ProjectId,
  ThreadId,
} from "@specweave-studio/contracts";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as TestClock from "effect/testing/TestClock";
import { DESKTOP_OWNER_SUBJECT } from "../auth/deviceApprover.ts";
import type { AuthenticatedSession } from "../auth/EnvironmentAuth.ts";
import * as Sessions from "../persistence/AuthSessions.ts";
import { layerMemory } from "../persistence/Sqlite.ts";
import { makeContinuationPermits } from "./personalContinuationAccess.ts";
import { bindContinuationSession } from "./personalContinuationSession.ts";

const request = {
  requestId: "b28771a3-e77b-43f5-8202-091077b93798",
  plan: {
    sourceEnvironmentId: EnvironmentId.make("source"),
    sourceProjectId: ProjectId.make("source-project"),
    targetEnvironmentId: EnvironmentId.make("target"),
    targetProjectId: ProjectId.make("target-project"),
    threadId: ThreadId.make("conversation"),
    linkId: "link",
    digest: "a".repeat(64),
  },
};
function prepare(desktop = false) {
  return Effect.gen(function* () {
    const issuedAt = yield* DateTime.now;
    const expiresAt = DateTime.add(issuedAt, { minutes: 1 });
    const session: AuthenticatedSession = {
      sessionId: AuthSessionId.make("copy-owner"),
      subject: desktop ? DESKTOP_OWNER_SUBJECT : "cloud-connect",
      method: desktop ? "browser-session-cookie" : "dpop-access-token",
      scopes: [AuthOrchestrationOperateScope, AuthAccessWriteScope],
      expiresAt,
      ...(desktop ? {} : { proofKeyThumbprint: "owner", deviceKey: "jkt:owner" }),
    };
    const sessions = yield* Sessions.make;
    yield* sessions.create({
      sessionId: session.sessionId,
      subject: session.subject,
      method: session.method,
      scopes: session.scopes,
      issuedAt,
      expiresAt,
      proofKeyThumbprint: session.proofKeyThumbprint ?? null,
      client: {
        deviceType: "desktop",
        ipAddress: null,
        label: null,
        userAgent: null,
        browser: null,
        os: null,
      },
    });
    const state = { approval: "original" };
    const { check } = yield* bindContinuationSession(
      session,
      desktop,
      sessions,
      {
        bindingFor: (key) => Effect.sync(() => ({ key, approval: state.approval })),
        checkBinding: (binding) =>
          Effect.sync(() =>
            binding.approval === state.approval
              ? { _tag: "allowed" as const, deviceKey: binding.key }
              : { _tag: "refused" as const, message: "Approval changed" },
          ),
      },
      () => Effect.succeed("Same named device"),
    );
    const permits = makeContinuationPermits();
    const ownership = { stamp: "manager", expires: Number.MAX_SAFE_INTEGER };
    const worker = { stamp: "worker", expires: Number.MAX_SAFE_INTEGER };
    const { permit } = yield* permits.issue(request, check, ownership);
    const verify = permits.verify({ ...request, permit }, ownership, worker);
    expect(yield* check).toBe(expiresAt.epochMilliseconds);
    expect(yield* verify).toBe(expiresAt.epochMilliseconds);
    return {
      check,
      verify,
      state,
      revoke: sessions.revoke({ sessionId: session.sessionId, revokedAt: issuedAt }),
    };
  });
}

it.effect.each([false, true])(
  "revoking a still-approved owner's session invalidates its permit (desktop=%s)",
  (desktop) =>
    Effect.gen(function* () {
      const { verify, check, revoke } = yield* prepare(desktop);
      yield* revoke;
      expect((yield* check.pipe(Effect.flip)).code).toBe("approval_required");
      expect((yield* verify.pipe(Effect.flip)).code).toBe("approval_required");
    }).pipe(Effect.provide(layerMemory)),
);
it.effect("a new approval under the same device key cannot revive a permit", () =>
  Effect.gen(function* () {
    const { state, verify } = yield* prepare();
    state.approval = "reapproved";
    expect((yield* verify.pipe(Effect.flip)).code).toBe("approval_required");
  }).pipe(Effect.provide(layerMemory)),
);
it.effect("a shorter session expiry wins over the permit deadline", () =>
  Effect.gen(function* () {
    const { verify } = yield* prepare();
    yield* TestClock.adjust("61 seconds");
    expect((yield* verify.pipe(Effect.flip)).code).toBe("approval_required");
  }).pipe(Effect.provide(layerMemory)),
);
