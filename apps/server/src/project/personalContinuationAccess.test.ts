import { expect, it } from "@effect/vitest";
import {
  AuthVoiceConverseScope,
  DEFAULT_PROJECT_WORKSPACE_SETTINGS,
  EnvironmentId,
  ProjectId,
  ThreadId,
} from "@specweave-studio/contracts";
import * as Effect from "effect/Effect";
import * as TestClock from "effect/testing/TestClock";

import {
  continuationOwner,
  continuationSeat,
  makeContinuationPermits,
  operationDigest,
  matchesSeat,
} from "./personalContinuationAccess.ts";
import { personalLinkIdForAccount } from "./personalLinkId.ts";

const sourceEnvironmentId = EnvironmentId.make("source");
const sourceProjectId = ProjectId.make("source-project");
const targetEnvironmentId = EnvironmentId.make("destination");
const targetProjectId = ProjectId.make("target-project");
const linkId = personalLinkIdForAccount("owner");
const threadId = ThreadId.make("conversation");
const plan = {
  sourceEnvironmentId,
  sourceProjectId,
  targetEnvironmentId,
  targetProjectId,
  threadId,
  linkId,
  digest: "a".repeat(64),
};
const input = { plan, requestId: "b28771a3-e77b-43f5-8202-091077b93798" };
const ownership = { stamp: "management", expires: Number.MAX_SAFE_INTEGER };
const worker = (expires: number = Number.MAX_SAFE_INTEGER) => ({ stamp: "worker", expires });
const ownerSession = {
  subject: "cloud-connect",
  proofKeyThumbprint: "owner",
  deviceKey: "jkt:owner",
  scopes: ["orchestration:operate"],
};

it.effect(
  "an operating scope alone cannot authorize a copy, and revocation invalidates an outstanding permit",
  () =>
    Effect.gen(function* () {
      let approved = true;
      const name = () => Effect.sync(() => (approved ? "My laptop" : null));
      const permitStore = makeContinuationPermits();
      for (const overrides of [
        { subject: "pairing-code" },
        { subject: "reusable-dev-token" },
        { principal: { kind: "coordinator" } },
        { clientDeviceType: "bot" },
        { boundDevice: { key: "jkt:owner", approval: "delegated" } },
        { scopes: [AuthVoiceConverseScope] },
      ]) {
        const owner = continuationOwner({ ...ownerSession, ...overrides }, false, name).pipe(
          Effect.as(Number.MAX_SAFE_INTEGER),
        );
        expect(yield* Effect.flip(permitStore.issue(input, owner, ownership))).toMatchObject({
          code: "approval_required",
        });
      }
      const owner = continuationOwner(ownerSession, false, name).pipe(
        Effect.as(Number.MAX_SAFE_INTEGER),
      );
      const request = { ...input, ...(yield* permitStore.issue(input, owner, ownership)) };
      yield* permitStore.verify(request, ownership, worker());
      approved = false;
      expect(yield* Effect.flip(permitStore.verify(request, ownership, worker()))).toMatchObject({
        code: "approval_required",
      });
    }),
);

it.effect(
  "a confirmation can only authorize the chosen chat, destination, revision and operation until expiry",
  () =>
    Effect.gen(function* () {
      const store = makeContinuationPermits();
      const request = {
        ...input,
        ...(yield* store.issue(input, Effect.succeed(Number.MAX_SAFE_INTEGER), ownership)),
      };
      const withDraft = { ...input, draftDigest: "c".repeat(64) };
      const permission = yield* store.issue(
        withDraft,
        Effect.succeed(Number.MAX_SAFE_INTEGER),
        ownership,
      );
      expect(permission.draftDigest).toBe(withDraft.draftDigest);
      expect(operationDigest(withDraft)).toBe(operationDigest(input));
      yield* store.verify({ ...withDraft, ...permission }, ownership, worker());
      yield* Effect.flip(
        store.verify({ ...input, permit: permission.permit }, ownership, worker()),
      );
      yield* Effect.flip(
        store.verify({ ...request, draftDigest: withDraft.draftDigest }, ownership, worker()),
      );
      for (const mismatch of [
        { plan: { ...plan, targetEnvironmentId: sourceEnvironmentId } },
        { plan: { ...plan, threadId: ThreadId.make("elsewhere") } },
        { plan: { ...plan, digest: "b".repeat(64) } },
        { requestId: "aa090b26-ae45-4c89-82b2-fadc2e581dea" },
      ]) {
        expect(
          yield* Effect.flip(store.verify({ ...request, ...mismatch }, ownership, worker())),
        ).toMatchObject({
          code: "stale_plan",
        });
      }
      yield* TestClock.adjust("4 minutes");
      expect(yield* Effect.flip(store.verify(request, ownership, worker()))).toMatchObject({
        code: "stale_plan",
      });
    }),
);

it.effect(
  "an extended session or renewed peer credential cannot prolong the original permission",
  () =>
    Effect.gen(function* () {
      const store = makeContinuationPermits();
      let sessionEnds = 100;
      const owner = Effect.sync(() => sessionEnds);
      const first = { ...input, ...(yield* store.issue(input, owner, ownership)) };
      sessionEnds = 3_000;
      expect(yield* store.verify(first, ownership, worker(2_000))).toBe(100);
      const second = { ...input, ...(yield* store.issue(input, owner, ownership)) };
      expect(yield* store.verify(second, ownership, worker(50))).toBe(50);
      yield* TestClock.adjust(50);
      expect((yield* store.verify(second, ownership, worker(2_000)).pipe(Effect.flip)).code).toBe(
        "stale_plan",
      );
      yield* TestClock.adjust(50);
      expect((yield* store.verify(first, ownership, worker(2_000)).pipe(Effect.flip)).code).toBe(
        "stale_plan",
      );
      const fresh = { ...input, ...(yield* store.issue(input, owner, ownership)) };
      expect(yield* store.verify(fresh, ownership, worker(2_000))).toBe(2_000);
    }),
);

it.effect(
  "an existing link cannot substitute for a current account, switch, grant or matching member",
  () =>
    Effect.gen(function* () {
      const facts = {
        self: sourceEnvironmentId,
        peer: targetEnvironmentId,
        account: "owner",
        enabled: true,
        ownership,
        assistant: {
          id: sourceProjectId,
          title: "Persi",
          scripts: [],
          createdAt: "",
          updatedAt: "",
          deletedAt: null,
          defaultModelSelection: null,
          workspaceRoot: null,
          workspaceSettings: {
            ...DEFAULT_PROJECT_WORKSPACE_SETTINGS,
            kind: "personal" as const,
            logicalProject: {
              id: linkId,
              title: "Persi",
              coordinatorId: "c",
              members: [
                {
                  environmentId: sourceEnvironmentId,
                  projectId: sourceProjectId,
                  coordinatorThreadId: threadId,
                },
                {
                  environmentId: targetEnvironmentId,
                  projectId: targetProjectId,
                  coordinatorThreadId: threadId,
                },
              ],
            },
          },
        },
      };
      const seat = yield* continuationSeat(facts);
      expect(matchesSeat(seat, plan, false)).toBe(true);
      expect(matchesSeat(seat, { ...plan, targetProjectId: sourceProjectId }, false)).toBe(false);
      for (const change of [
        { enabled: false },
        { ownership: { ...ownership, expires: 0 } },
        { account: "changed" },
        { peer: sourceEnvironmentId },
      ]) {
        yield* Effect.flip(continuationSeat({ ...facts, ...change }));
      }
    }),
);
