import * as NodeServices from "@effect/platform-node/NodeServices";
import { expect, it } from "@effect/vitest";
import { EnvironmentId } from "@specweave-studio/contracts";
import * as Clock from "effect/Clock";
import * as DateTime from "effect/DateTime";
import * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as TestClock from "effect/testing/TestClock";
import * as HttpServerRequest from "effect/http/HttpServerRequest";

import * as EnvironmentAuth from "../auth/EnvironmentAuth.ts";
import * as ServerSecretStore from "../auth/ServerSecretStore.ts";
import * as ServerConfig from "../config.ts";
import * as ServerEnvironment from "../environment/ServerEnvironment.ts";
import { FLEET_INVITE_SCOPES } from "../fleet/fleetRedemption.ts";
import { unscopedGrant } from "../fleet/workGrantPolicy.ts";
import type { WorkGrantPolicyRecord } from "../fleet/WorkGrants.ts";
import * as Sqlite from "../persistence/Sqlite.ts";
import { continuationOwnership, continuationWorker } from "./personalContinuationPeer.ts";

const layer = EnvironmentAuth.layer.pipe(
  Layer.provideMerge(Sqlite.layerMemory),
  Layer.provide(ServerSecretStore.layer),
  Layer.provide(ServerEnvironment.layerIdentity),
  Layer.provide(ServerConfig.layerTest(process.cwd(), { prefix: "persi-continuation-peer-" })),
  Layer.provide(NodeServices.layer),
);
const peer = EnvironmentId.make("source-seat");
const principal = { kind: "coordinator" as const, environmentId: peer };
const grant = { ...unscopedGrant(peer), kind: "own" as const };
const fixture = Effect.gen(function* () {
  const auth = yield* EnvironmentAuth.EnvironmentAuth;
  const issueManagement = auth.issueSession({
    subject: EnvironmentAuth.FLEET_INVITATION_SUBJECT,
    principal,
    scopes: [...FLEET_INVITE_SCOPES],
    label: "paired manager",
    ttl: Duration.minutes(1),
  });
  const issueWorker = auth.issueMcpClientSession({
    principal,
    label: "peer worker",
    access: "approval-required",
    client: { deviceType: "bot" },
    ttl: Duration.minutes(2),
  });
  const manager = yield* issueManagement;
  const worker = yield* issueWorker;
  const authenticate = (token: string) =>
    auth.authenticateMcpClient(
      HttpServerRequest.fromWeb(
        new Request("http://127.0.0.1/api/handoff/v1/personal-continuation", {
          method: "POST",
          headers: { authorization: "Bearer " + token },
        }),
      ),
    );
  const client = yield* authenticate(worker.token);
  const caller = { sourceEnvironmentId: peer, grant, continuationClient: client };
  const policy: WorkGrantPolicyRecord = {
    ...grant,
    legacy: false,
    createdAt: "2026-12-13T00:00:00Z",
    updatedAt: "2026-12-14T00:00:00Z",
    revokedAt: null,
    interruptAt: null,
    interruptedAt: null,
    runtimeCap: null,
  };
  const state: { policy: WorkGrantPolicyRecord | undefined; managers: Set<string> } = {
    policy,
    managers: new Set([peer]),
  };
  const ownership = continuationOwnership(
    {
      enabled: true,
      peekPolicy: () => Effect.sync(() => state.policy),
      managers: Effect.sync(() => state.managers),
    },
    auth,
    peer,
  );
  return {
    auth,
    manager,
    worker,
    client,
    caller,
    issueManagement,
    issueWorker,
    ownership,
    policy,
    state,
    authenticate,
  };
});

it.effect(
  "an authenticated paired worker and manager have independent live credentials and deadlines",
  () =>
    Effect.gen(function* () {
      const { auth, manager, worker, client, caller, issueWorker, ownership, authenticate } =
        yield* fixture;
      expect(client.device).toEqual({});
      const stamps = yield* Effect.forEach(
        [undefined, "", "null", "a|b"],
        (continuationTeamRulesFingerprint) =>
          continuationWorker(auth, { ...caller, continuationTeamRulesFingerprint }).pipe(
            Effect.map((approval) => approval.stamp),
          ),
      );
      expect(new Set(stamps).size).toBe(4);
      const workerCheck = continuationWorker(auth, caller);
      const original = yield* workerCheck;
      const standing = yield* ownership;
      expect(original.expires).toBe(worker.expiresAt.epochMilliseconds);
      expect(standing.expires).toBe(manager.expiresAt.epochMilliseconds);
      yield* auth.revokeSession(worker.sessionId);
      expect((yield* workerCheck.pipe(Effect.flip)).code).toBe("approval_required");
      expect(yield* ownership).toEqual(standing);
      const another = yield* issueWorker;
      const replacement = yield* continuationWorker(auth, {
        ...caller,
        continuationClient: yield* authenticate(another.token),
      });
      expect(replacement.stamp).not.toBe(original.stamp);
      yield* workerCheck.pipe(Effect.flip);
      yield* auth.revokeSession(manager.sessionId);
      yield* ownership.pipe(Effect.flip);
    }).pipe(Effect.provide(layer)),
);

it.effect("a grant, a manager and a signed worker each cap the approval independently", () =>
  Effect.gen(function* () {
    const { auth, client, caller, ownership, manager, policy, state } = yield* fixture;
    const now = yield* Clock.currentTimeMillis;
    state.policy = { ...policy, endsAt: DateTime.formatIso(DateTime.makeUnsafe(now + 5_100)) };
    expect((yield* ownership).expires).toBe(now + 5_100);
    const early = continuationWorker(auth, {
      ...caller,
      continuationClient: { ...client, credentialExpiresAt: now + 4_000 },
    });
    expect((yield* early).expires).toBe(now + 4_000);
    yield* TestClock.adjust(4_000);
    yield* early.pipe(Effect.flip);
    yield* TestClock.adjust(1_100);
    yield* ownership.pipe(Effect.flip);
    state.policy = policy;
    expect((yield* ownership).expires).toBe(manager.expiresAt.epochMilliseconds);
    yield* TestClock.adjust(54_900);
    yield* ownership.pipe(Effect.flip);
    yield* continuationWorker(auth, caller);
    yield* TestClock.adjust(60_000);
    yield* continuationWorker(auth, caller).pipe(Effect.flip);
  }).pipe(Effect.provide(layer)),
);

it.effect("renewing the management pairing or replacing a grant changes its identity", () =>
  Effect.gen(function* () {
    const { auth, manager, issueManagement, ownership, policy, state } = yield* fixture;
    const initial = yield* ownership;
    yield* auth.revokeSession(manager.sessionId);
    yield* ownership.pipe(Effect.flip);
    yield* issueManagement;
    const replaced = yield* ownership;
    expect(replaced.stamp).not.toBe(initial.stamp);
    state.policy = { ...policy, updatedAt: "2026-12-14T01:00:00Z" };
    expect((yield* ownership).stamp).not.toBe(replaced.stamp);
    for (const value of [
      undefined,
      { ...policy, endsAt: "bad" },
      { ...policy, revokedAt: policy.updatedAt },
      { ...policy, owner: "other" as const },
      { ...policy, legacy: true },
      { ...policy, coordinatorEnvironmentId: "other-seat" },
      { ...policy, principalPending: true },
    ]) {
      state.policy = value;
      yield* ownership.pipe(Effect.flip);
    }
    state.policy = policy;
    state.managers.clear();
    yield* ownership.pipe(Effect.flip);
  }).pipe(Effect.provide(layer)),
);

it.effect(
  "a missing worker identity, non-operating session or unreadable device list fails closed",
  () =>
    Effect.gen(function* () {
      const { auth, client, caller } = yield* fixture;
      yield* continuationWorker(auth, { sourceEnvironmentId: peer, grant }).pipe(Effect.flip);
      const { device: _device, ...missingDevice } = client;
      const { credentialExpiresAt: _expiry, ...unsigned } = client;
      for (const candidate of [
        missingDevice,
        unsigned,
        { ...client, access: "read-only" as const },
        { ...client, principal: { ...principal, environmentId: EnvironmentId.make("unrelated") } },
      ]) {
        yield* continuationWorker(auth, { ...caller, continuationClient: candidate }).pipe(
          Effect.flip,
        );
      }
      const proof = {
        ...caller,
        continuationClient: { ...client, device: { proofKeyThumbprint: "key" } },
      };
      yield* continuationWorker(auth, proof).pipe(Effect.flip);
      const rows = yield* auth.listSessions();
      const proofSessions = rows.map((row) => ({ ...row, method: "dpop-access-token" as const }));
      const checkProof = (readable: boolean) =>
        continuationWorker(
          {
            listSessions: () => Effect.succeed(proofSessions),
            mcpClientDeviceStands: () => Effect.succeed(true),
            mcpClientDeviceListReadable: () => Effect.succeed(readable),
          },
          proof,
        );
      yield* checkProof(true);
      yield* checkProof(false).pipe(Effect.flip);
      yield* continuationWorker({ listSessions: auth.listSessions }, caller).pipe(Effect.flip);
      const checkWith = (sessions: typeof rows) =>
        continuationWorker(
          {
            listSessions: () => Effect.succeed(sessions),
            mcpClientDeviceStands: () => Effect.succeed(true),
          },
          caller,
        ).pipe(Effect.flip);
      yield* checkWith(rows.map((row) => ({ ...row, scopes: ["orchestration:read"] })));
      yield* checkWith(rows.map((row) => ({ ...row, subject: "other" })));
      yield* checkWith(
        rows.map((row) => ({
          ...row,
          principal: { ...principal, environmentId: EnvironmentId.make("another") },
        })),
      );
      yield* checkWith(
        rows.map((row) => ({ ...row, connected: true, expiresAt: DateTime.makeUnsafe(0) })),
      );
    }).pipe(Effect.provide(layer)),
);
