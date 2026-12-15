// @effect-diagnostics-next-line nodeBuiltinImport:off -- a real fleet key file for the link.
import * as NodeFS from "node:fs";
import * as NodeOS from "node:os";

import { describe, expect, it } from "@effect/vitest";
import { EnvironmentId, ProjectId, ThreadId } from "@specweave-studio/contracts";
import { verifyDpopProof } from "@specweave-studio/shared/dpop";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Result from "effect/Result";
import * as TestClock from "effect/testing/TestClock";

import { CONNECT_ORIGIN, ORIGIN, studioToken, target } from "../fleet/fleetMachine.testkit.ts";
import { loadOrCreateFleetProofKey } from "../fleet/fleetProofKey.ts";
import * as FleetTargets from "../fleet/FleetTargets.ts";
import { makeFleetLink } from "../fleet/fleetTransport.ts";
import * as FleetWorkerGrants from "../fleet/FleetWorkerGrants.ts";
import { nodePath as NodePath } from "../nodePath.ts";
import * as PreviousRelease from "./handoffReviewLock.previousRelease.test.fixture.ts";
import { HANDOFF_PEER_PREFIX, type ReplicateMeta } from "./handoffWire.ts";
import { HandoffPeers, HandoffPeerError, layer as handoffPeersLayer } from "./handoffPeers.ts";
import { checkAnswer, planThread } from "./handoffPlan.ts";
import { PREVIOUS_RELEASE, PREVIOUS_UNKNOWN_PATH } from "./previousRelease383.test.fixture.ts";

const machine = { ...target, connectUrl: CONNECT_ORIGIN };
const heartbeat = {
  sourceEnvironmentId: EnvironmentId.make("env-m4"),
  sourceLabel: "M4",
  leases: [],
};

interface Sent {
  readonly url: string;
  readonly authorization: string | null;
  readonly dpop: string | null;
}

/** The worker on both addresses, the tailnet one down; peer calls need a valid proof. */
function worker(
  grant: string,
  options: {
    readonly offline: Set<string>;
    readonly refuse?: boolean | undefined;
    /** What the machine answers its identity check with; a bare older one by default. */
    readonly descriptor?: unknown;
    /** Whether the machine runs the previous release right now, read at each call. */
    readonly previousRelease?: (() => boolean) | undefined;
  },
) {
  const sent: Sent[] = [];
  const fetcher = (async (input: Parameters<typeof fetch>[0], init?: RequestInit) => {
    const url = new URL(String(input));
    const headers = new Headers(init?.headers);
    sent.push({
      url: url.toString(),
      authorization: headers.get("authorization"),
      dpop: headers.get("dpop"),
    });
    if (options.offline.has(url.origin)) throw new TypeError("fetch failed");
    if (url.pathname === "/.well-known/studio/environment")
      return Response.json(
        (typeof options.descriptor === "function"
          ? (options.descriptor as () => unknown)()
          : options.descriptor) ?? {
          environmentId: "env-m1",
          label: "M1",
          platform: { os: "darwin", arch: "arm64" },
          serverVersion: "0.2.11",
          capabilities: { repositoryIdentity: true },
        },
      );
    const proven =
      options.refuse !== true &&
      headers.get("authorization") === `DPoP ${grant}` &&
      verifyDpopProof({
        proof: headers.get("dpop"),
        method: init?.method ?? "GET",
        url: url.toString(),
        // @effect-diagnostics-next-line globalDate:off -- DPoP proofs carry wall-clock seconds.
        nowEpochSeconds: Math.floor(Date.now() / 1000),
        expectedAccessToken: grant,
      }).ok;
    if (!proven) return Response.json({ error: "unauthorized" }, { status: 401 });
    // This worker is from before Sync extras: it has no such path.
    if (url.pathname.includes("/extras-"))
      return Response.json({ error: "not_found", code: "not_found" }, { status: 404 });
    // It is from before coordinator messages for reads; it keeps receipts but not this message.
    if (url.pathname.endsWith("/coordinator-message-read"))
      return Response.json(PREVIOUS_UNKNOWN_PATH.body, { status: PREVIOUS_UNKNOWN_PATH.status });
    if (url.pathname.endsWith("/coordinator-message-receipt"))
      return Response.json(
        { error: "That coordinator message is not kept here.", code: "not_found" },
        { status: 404 },
      );
    // It is the latest release, from before transfer records: it answers those paths as that release does.
    if (url.pathname.includes("/transfer-"))
      return Response.json(PREVIOUS_UNKNOWN_PATH.body, { status: PREVIOUS_UNKNOWN_PATH.status });
    // It is from before hand off plans too: it has no check path.
    if (url.pathname.endsWith("/check"))
      return Response.json(PREVIOUS_UNKNOWN_PATH.body, { status: PREVIOUS_UNKNOWN_PATH.status });
    // It accepted a takeover at epoch 93 and could not start it; epoch 92 is stale.
    if (url.pathname.endsWith("/takeover")) {
      const sent = new TextDecoder().decode(init?.body as Uint8Array);
      if (sent.includes('"epoch":93'))
        return Response.json(
          { error: "M1 could not start it.", code: "failed", uncertain: true },
          { status: 503 },
        );
      if (sent.includes('"epoch":92'))
        return Response.json({ error: "M1 saw a newer epoch.", code: "fenced" }, { status: 409 });
    }
    // The previous release answers only the paths it had.
    if (
      options.previousRelease?.() === true &&
      !PreviousRelease.PEER_PATHS.has(url.pathname.slice(HANDOFF_PEER_PREFIX.length + 1))
    )
      return Response.json(PreviousRelease.unknownPath.body, {
        status: PreviousRelease.unknownPath.status,
      });
    if (url.pathname.endsWith("replicate")) return Response.json({ sequence: 1 });
    return Response.json({ machineLabel: "M1", continued: [] });
  }) as typeof fetch;
  return { fetcher, sent };
}

const withPeers = <A, E>(
  input: {
    readonly grant: (thumbprint: string) => string;
    readonly offline: Set<string>;
    readonly refuse?: boolean;
    readonly descriptor?: unknown;
    readonly previousRelease?: () => boolean;
  },
  body: (
    peers: HandoffPeers["Service"],
    context: { readonly sent: ReadonlyArray<Sent>; readonly rejected: ReadonlyArray<string> },
  ) => Effect.Effect<A, E>,
) =>
  Effect.gen(function* () {
    const baseDir = NodeFS.mkdtempSync(NodePath.join(NodeOS.tmpdir(), "studio-peers-connect-"));
    const key = yield* Effect.promise(() => loadOrCreateFleetProofKey(baseDir));
    const grant = input.grant(key.thumbprint);
    const remote = worker(grant, {
      offline: input.offline,
      refuse: input.refuse,
      descriptor: input.descriptor,
      previousRelease: input.previousRelease,
    });
    const rejected: string[] = [];
    const layer = handoffPeersLayer.pipe(
      Layer.provide(
        Layer.mock(FleetWorkerGrants.FleetWorkerGrants)({
          credential: () =>
            Effect.succeed({
              target: machine,
              accessToken: grant,
              access: "auto" as const,
              expiresAt: "2070-01-01T00:00:00.000Z",
            }),
          reportRejected: (_machineId, accessToken) =>
            Effect.sync(() => {
              rejected.push(accessToken);
            }),
        }),
      ),
      Layer.provide(
        Layer.succeed(FleetTargets.FleetTargets, {
          load: Effect.succeed({ version: 1 as const, machines: [machine] }),
          fetch: remote.fetcher,
          link: makeFleetLink({ fetch: remote.fetcher, baseDir }),
        }),
      ),
    );
    return yield* Effect.gen(function* () {
      return yield* body(yield* HandoffPeers, { sent: remote.sent, rejected });
    }).pipe(
      Effect.provide(layer),
      Effect.ensuring(Effect.sync(() => NodeFS.rmSync(baseDir, { recursive: true, force: true }))),
    );
  });

describe("handoff peers over Persi Connect", () => {
  it.effect("posts to the Connect address with a fresh proof when the tailnet is down", () =>
    withPeers(
      {
        grant: (jkt) => studioToken({ sid: "grant", jkt }),
        offline: new Set([ORIGIN]),
      },
      (peers, { sent }) =>
        Effect.gen(function* () {
          expect(yield* peers.heartbeat(machine.environmentId, heartbeat)).toEqual({
            machineLabel: "M1",
            continued: [],
          });
          yield* peers.heartbeat(machine.environmentId, heartbeat);
          const posts = sent.filter((call) => call.url.includes(HANDOFF_PEER_PREFIX));
          expect(posts.map((call) => call.url)).toEqual([
            `${CONNECT_ORIGIN}${HANDOFF_PEER_PREFIX}/heartbeat`,
            `${CONNECT_ORIGIN}${HANDOFF_PEER_PREFIX}/heartbeat`,
          ]);
          expect(posts[0]!.dpop).not.toBe(posts[1]!.dpop);
          expect(sent.some((call) => call.authorization?.startsWith("Bearer ") === true)).toBe(
            false,
          );
          // Identity was checked once per address within the cache window.
          expect(
            sent.filter((call) => call.url === `${CONNECT_ORIGIN}/.well-known/studio/environment`),
          ).toHaveLength(1);
        }),
    ),
  );

  it.effect("reads a machine without the Sync extras paths as needing an update", () =>
    withPeers(
      { grant: (jkt) => studioToken({ sid: "grant", jkt }), offline: new Set([ORIGIN]) },
      (peers, { sent }) =>
        Effect.gen(function* () {
          const request = {
            sourceEnvironmentId: EnvironmentId.make("env-m4"),
            sourceProjectId: ProjectId.make("project-m4"),
            repositoryPath: "",
          };
          const negotiated = yield* Effect.result(
            peers.extrasNegotiate(machine.environmentId, { ...request, candidates: [] }),
          );
          const replicated = yield* Effect.result(
            peers.extrasReplicate(
              machine.environmentId,
              {
                ...request,
                sourceLabel: "M4",
                operationId: "0a1b2c3d-1111-4222-8333-444455556666",
                leaf: "main",
                commit: "a".repeat(40),
              },
              new Uint8Array([1, 2, 3]),
            ),
          );
          const failures = [
            Result.isFailure(negotiated) ? negotiated.failure : null,
            Result.isFailure(replicated) ? replicated.failure : null,
          ];
          for (const failure of failures) {
            expect(failure).toMatchObject({ needsUpdate: true, uncertain: false });
            expect(failure?.message).toContain("Update Persi");
          }
          expect(
            sent.filter((call) => call.url.includes("/extras-")).map((call) => call.url),
          ).toEqual([
            `${CONNECT_ORIGIN}${HANDOFF_PEER_PREFIX}/extras-negotiate`,
            `${CONNECT_ORIGIN}${HANDOFF_PEER_PREFIX}/extras-replicate`,
          ]);
        }),
    ),
  );

  it.effect("reads only a bare unknown path as needing an update, never a receiver's own 404", () =>
    withPeers(
      { grant: (jkt) => studioToken({ sid: "grant", jkt }), offline: new Set([ORIGIN]) },
      (peers) =>
        Effect.gen(function* () {
          const request = {
            capabilities: ["coordinator-message.v1"],
            logicalProjectId: "logical",
            projectId: ProjectId.make("project-m1"),
            messageId: "cm-0123456789",
          };
          const read = yield* Effect.flip(
            peers.coordinatorMessageRead(machine.environmentId, {
              ...request,
              path: ".specweave/increments/1427-test/reports/m5.md",
              offset: 0,
            }),
          );
          const receipt = yield* Effect.flip(
            peers.coordinatorMessageReceipt(machine.environmentId, request),
          );
          expect(read).toMatchObject({ needsUpdate: true, uncertain: false });
          expect(receipt.needsUpdate).not.toBe(true);
          expect(receipt.message).toContain("not kept here");
        }),
    ),
  );

  it.effect("checks the source after discovery, before sending any personal history", () =>
    withPeers(
      {
        grant: (jkt) => studioToken({ sid: "grant", jkt }),
        offline: new Set([ORIGIN]),
        previousRelease: () => true,
      },
      (peers, { sent }) =>
        Effect.gen(function* () {
          const control = {
            plan: {
              sourceEnvironmentId: heartbeat.sourceEnvironmentId,
              targetEnvironmentId: machine.environmentId,
              sourceProjectId: ProjectId.make("local"),
              targetProjectId: ProjectId.make("remote"),
              threadId: ThreadId.make("thread"),
              linkId: "link",
              digest: "a".repeat(64),
            },
            requestId: "cfa50eaf-4593-4820-8130-e046b61cfd99",
            permit: "b".repeat(64),
          };
          const delivery = {
            ...control,
            challenge: "c".repeat(64),
            snapshot: {
              title: "Conversation",
              revision: "d".repeat(64),
              messages: [
                {
                  role: "user" as const,
                  text: "Hi",
                  createdAt: "2026-12-12T00:00:00.000Z",
                  attachments: [],
                },
              ],
            },
          };
          const beforeDelivery = Effect.suspend(() => {
            expect(sent.length).toBeGreaterThan(0);
            return Effect.fail(
              new HandoffPeerError({
                code: "invalid",
                message: "access changed",
                local: true,
                uncertain: false,
              }),
            );
          });
          const failed = yield* peers
            .personalContinuation(machine.environmentId, delivery, beforeDelivery)
            .pipe(Effect.flip);
          expect(failed.message).toBe("access changed");
          yield* peers.personalContinuation(machine.environmentId, delivery).pipe(Effect.flip);
          const oversized = yield* peers
            .personalContinuation(machine.environmentId, {
              ...control,
              plan: { ...control.plan, linkId: "x".repeat(5000) },
            })
            .pipe(Effect.flip);
          expect(oversized.code).toBe("too_large");
          expect(sent.some((call) => call.url.endsWith("/personal-continuation"))).toBe(false);
          const unsupported = yield* peers
            .personalContinuation(machine.environmentId, control)
            .pipe(Effect.flip);
          expect(unsupported.needsUpdate).toBe(true);
          const before = sent.filter((call) => call.url.endsWith("/personal-continuation")).length;
          const expired = yield* peers
            .personalContinuation(
              machine.environmentId,
              delivery,
              TestClock.setTime(Date.parse("2070-01-01T00:00:00.000Z")),
            )
            .pipe(Effect.flip);
          expect(expired.code).toBe("needs_grant");
          expect(sent.filter((call) => call.url.endsWith("/personal-continuation"))).toHaveLength(
            before,
          );
        }),
    ),
  );

  it.effect("reads a machine without the personal-share path as needing an update (1448)", () =>
    withPeers(
      {
        grant: (jkt) => studioToken({ sid: "grant", jkt }),
        offline: new Set([ORIGIN]),
        previousRelease: () => true,
      },
      (peers, { sent }) =>
        Effect.gen(function* () {
          const refused = yield* Effect.flip(
            peers.personalShare(machine.environmentId, {
              protocolVersion: 2,
              phase: 1,
              linkId: null,
              state: {
                accepted: false,
                protocolVersion: 2,
                environmentId: "env-m4",
                reason: "switch_off",
              },
            }),
          );
          expect(refused).toMatchObject({
            code: "invalid",
            check: "version",
            needsUpdate: true,
            uncertain: false,
          });
          expect(refused.message).toContain("Needs update");
          expect(
            sent.filter((call) => call.url.endsWith(`${HANDOFF_PEER_PREFIX}/personal-share`)),
          ).toHaveLength(1);
        }),
    ),
  );

  it.effect(
    `reads ${PREVIOUS_RELEASE}'s answer to the transfer record paths as "Needs update", never as silence`,
    () =>
      withPeers(
        { grant: (jkt) => studioToken({ sid: "grant", jkt }), offline: new Set([ORIGIN]) },
        (peers) =>
          Effect.gen(function* () {
            const source = EnvironmentId.make("env-m4");
            const status = yield* Effect.result(
              peers.transferStatus(machine.environmentId, {
                sourceEnvironmentId: source,
                sourceThreadId: ThreadId.make("thread:fix-build"),
                epoch: 2,
                operationId: "0a1b2c3d-1111-4222-8333-444455556666",
              }),
            );
            const pull = yield* Effect.result(
              peers.transferPull(machine.environmentId, {
                sourceEnvironmentId: source,
                threadId: ThreadId.make("thread:fix-build"),
                modelSelection: null,
              }),
            );
            const failures = [
              Result.isFailure(status) ? status.failure : null,
              Result.isFailure(pull) ? pull.failure : null,
            ];
            for (const failure of failures) {
              // A definite answer that changed nothing there: not "may have acted".
              expect(failure).toMatchObject({
                needsUpdate: true,
                uncertain: false,
                check: "version",
                code: "invalid",
              });
              expect(failure?.message.startsWith("Needs update: ")).toBe(true);
            }
          }),
      ),
  );

  it.effect(
    `reads ${PREVIOUS_RELEASE}'s answer to the check path as "Needs update", and its row stays`,
    () =>
      withPeers(
        { grant: (jkt) => studioToken({ sid: "grant", jkt }), offline: new Set([ORIGIN]) },
        (peers) =>
          Effect.gen(function* () {
            const threadId = ThreadId.make("thread:fix-build");
            const projectId = ProjectId.make("project-1");
            const selection = { instanceId: "claudeAgent", model: "claude-opus-5-5" } as never;
            const asked = yield* Effect.result(
              peers.check(machine.environmentId, {
                sourceEnvironmentId: EnvironmentId.make("env-m4"),
                sourceLabel: "M4",
                protocolVersion: 2,
                appVersion: "1.0.390",
                capabilities: ["handoff.v2", "handoff.plan"],
                start: "manual",
                thresholdPercent: 99,
                threads: [
                  {
                    sourceThreadId: threadId,
                    sourceProjectId: projectId,
                    modelSelection: selection,
                    track: null,
                    driverKind: "claudeAgent",
                    accountFingerprints: [],
                  },
                ],
              }),
            );
            expect(Result.isFailure(asked)).toBe(true);
            if (!Result.isFailure(asked)) return;
            expect(asked.failure).toMatchObject({
              needsUpdate: true,
              uncertain: false,
              check: "version",
              code: "invalid",
            });
            // What the peer client returned is what the plan reads: the row stays.
            const check = checkAnswer({
              peerLabel: machine.label,
              threadId,
              answer: { kind: "failed", error: asked.failure },
            });
            expect(check.kind).toBe("needs-update");
            const row = planThread(
              {
                start: "manual",
                self: { environmentId: EnvironmentId.make("env-m4"), label: "M4" },
                target: { environmentId: machine.environmentId, label: machine.label },
                rule: null,
                threads: [],
                folderWork: [],
                nowMs: 0,
              },
              {
                id: threadId,
                title: "Fix the build",
                projectId,
                personal: false,
                activity: "running",
                unsaved: false,
                pending: null,
                runEnding: "active",
                lastTurnEndedAt: null,
                reviewStay: null,
                worktreeSet: false,
                brokenFolder: null,
                trackAmbiguous: false,
                check,
                measure: { bytes: 1, files: 1, over: null },
                usage: null,
              },
            );
            expect(row).toMatchObject({
              disposition: "stays",
              stay: "needs-update",
              ticked: false,
            });
            expect(row?.reason?.startsWith("Needs update: ")).toBe(true);
          }),
      ),
  );

  it.effect("reads the in-doubt mark of a refused takeover, and its absence as a definite no", () =>
    withPeers(
      { grant: (jkt) => studioToken({ sid: "grant", jkt }), offline: new Set([ORIGIN]) },
      (peers) =>
        Effect.gen(function* () {
          const takeover = (epoch: number) =>
            peers
              .takeover(machine.environmentId, {
                sourceEnvironmentId: EnvironmentId.make("env-m4"),
                sourceThreadId: ThreadId.make("thread:fix-build"),
                epoch,
                sequence: 1,
                reason: "handoff",
                modelSelection: null,
                operationId: "0a1b2c3d-1111-4222-8333-444455556666",
              })
              .pipe(Effect.flip);
          expect(yield* takeover(93)).toMatchObject({ code: "failed", uncertain: true });
          expect(yield* takeover(92)).toMatchObject({ code: "fenced", uncertain: false });
        }),
    ),
  );

  it.effect("keeps a bearer grant off the Connect address", () =>
    withPeers(
      { grant: () => studioToken({ sid: "bearer" }), offline: new Set([ORIGIN]) },
      (peers, { sent }) =>
        Effect.gen(function* () {
          const result = yield* Effect.result(peers.heartbeat(machine.environmentId, heartbeat));
          expect(Result.isFailure(result) && result.failure.code).toBe("needs_grant");
          // Connect is only asked who it is, with no credential.
          expect(
            sent
              .filter((call) => call.url.startsWith(CONNECT_ORIGIN))
              .map((call) => [call.url, call.authorization ?? null]),
          ).toEqual([[`${CONNECT_ORIGIN}/.well-known/studio/environment`, null]]);
        }),
    ),
  );

  it.effect("reads no answer from any address as unreachable, not as a local failure", () =>
    withPeers(
      {
        grant: (jkt) => studioToken({ sid: "grant", jkt }),
        offline: new Set([ORIGIN, CONNECT_ORIGIN]),
      },
      (peers) =>
        Effect.gen(function* () {
          const result = yield* Effect.result(peers.heartbeat(machine.environmentId, heartbeat));
          expect(Result.isFailure(result) && result.failure.code).toBe("unreachable");
          // Continue here reads a local failure as "could not ask", never as silence.
          expect(Result.isFailure(result) && result.failure.local).toBeUndefined();
        }),
    ),
  );

  it.effect("still reports a refused grant over Connect", () =>
    withPeers(
      {
        grant: (jkt) => studioToken({ sid: "revoked", jkt }),
        offline: new Set([ORIGIN]),
        refuse: true,
      },
      (peers, { rejected }) =>
        Effect.gen(function* () {
          const result = yield* Effect.result(peers.heartbeat(machine.environmentId, heartbeat));
          expect(Result.isFailure(result) && result.failure.code).toBe("needs_grant");
          expect(rejected).toHaveLength(1);
        }),
    ),
  );
});

/** A checkpoint message for one thread, with or without a reviewer lock. */
const checkpointMessage = (reviewLock: ReplicateMeta["reviewLock"]): ReplicateMeta =>
  ({
    sourceEnvironmentId: EnvironmentId.make("env-m4"),
    sourceLabel: "M4",
    sourceProjectId: ProjectId.make("project-m4"),
    sourceThreadId: "thread-1",
    repositoryPath: "",
    title: "Review the fix",
    modelSelection: { instanceId: "codex", model: "gpt-5.5" },
    runtimeMode: "full-access",
    interactionMode: "default",
    checkpoint: {
      sequence: 1,
      commit: "a".repeat(40),
      baseCommit: "b".repeat(40),
      branch: "feat/x",
      ref: "refs/specwithcode/handoff/thread-1",
      createdAt: "2026-10-20T14:00:00.000Z",
      reason: "turn-end",
      skipped: [],
      excludedSecretCount: 0,
      transcriptMessageCount: 0,
      note: null,
      pushedToOrigin: false,
      epoch: 1,
      latestRunId: null,
      turnKey: "thread-1/run-1",
      runEnding: "usage-limit",
      sideEffects: [],
      sourceRoot: {
        environmentId: EnvironmentId.make("env-m4"),
        projectId: ProjectId.make("project-m4"),
        threadId: "thread-1",
        workspaceRoot: "/repo",
        branch: "feat/x",
      },
    },
    lease: null,
    transcript: [],
    execution: null,
    reviewLock,
  }) as unknown as ReplicateMeta;

const openaiLock = {
  marker: "routing" as const,
  families: ["openai" as const],
  policy: {},
};

describe("a reviewer lock and the machine it is sent to (1390 AC-40)", () => {
  const replicatePosts = (sent: ReadonlyArray<Sent>) =>
    sent.filter((call) => call.url.endsWith(`${HANDOFF_PEER_PREFIX}/replicate`));

  it.effect(
    `a machine on the previous release (${PreviousRelease.PREVIOUS_RELEASE}) is never sent a review: nothing is posted`,
    () =>
      withPeers(
        {
          grant: (jkt) => studioToken({ sid: "grant", jkt }),
          offline: new Set([ORIGIN]),
          descriptor: PreviousRelease.descriptor("env-m1", "M1"),
        },
        (peers, { sent }) =>
          Effect.gen(function* () {
            const refused = yield* Effect.flip(
              peers.replicate(machine.environmentId, checkpointMessage(openaiLock), null),
            );
            expect(refused).toMatchObject({ code: "invalid", uncertain: false, local: true });
            expect(refused.message).toBe("Review stays here: update Persi on M1.");
            expect(replicatePosts(sent)).toHaveLength(0);
            // A thread that is no review still goes to that machine.
            yield* peers.replicate(machine.environmentId, checkpointMessage(null), null);
            expect(replicatePosts(sent)).toHaveLength(1);
          }),
      ),
  );

  it.effect("a machine that says it keeps the lock is sent the review", () =>
    withPeers(
      {
        grant: (jkt) => studioToken({ sid: "grant", jkt }),
        offline: new Set([ORIGIN]),
        descriptor: {
          ...PreviousRelease.descriptor("env-m1", "M1"),
          capabilities: { ...PreviousRelease.descriptorCapabilities, handoffReviewLock: true },
        },
      },
      (peers, { sent }) =>
        Effect.gen(function* () {
          yield* peers.replicate(machine.environmentId, checkpointMessage(openaiLock), null);
          // On the path only a machine that keeps the lock answers, never the ordinary one.
          expect(
            sent.filter((call) => call.url.endsWith(`${HANDOFF_PEER_PREFIX}/review-replicate`)),
          ).toHaveLength(1);
          expect(replicatePosts(sent)).toHaveLength(0);
        }),
    ),
  );

  it.effect(
    "T24R1-04: a machine downgraded after it said it keeps the lock is sent no review",
    () => {
      // One machine at one address; the sender's cached answer about it is never aged.
      const peer = { downgraded: false };
      const keeps = {
        ...PreviousRelease.descriptor("env-m1", "M1"),
        capabilities: { ...PreviousRelease.descriptorCapabilities, handoffReviewLock: true },
      };
      const ordinary = (sent: ReadonlyArray<Sent>, path: string) =>
        sent.filter((call) => call.url.endsWith(`${HANDOFF_PEER_PREFIX}/${path}`));
      return withPeers(
        {
          grant: (jkt) => studioToken({ sid: "grant", jkt }),
          offline: new Set([ORIGIN]),
          descriptor: () => (peer.downgraded ? PreviousRelease.descriptor("env-m1", "M1") : keeps),
          previousRelease: () => peer.downgraded,
        },
        (peers, { sent }) =>
          Effect.gen(function* () {
            yield* peers.replicate(machine.environmentId, checkpointMessage(openaiLock), null);
            const before = sent.length;
            peer.downgraded = true;
            const replicated = yield* Effect.result(
              peers.replicate(machine.environmentId, checkpointMessage(openaiLock), null),
            );
            expect(ordinary(sent.slice(before), "replicate")).toHaveLength(0);
            expect(replicated._tag).toBe("Failure");
            if (replicated._tag === "Failure") {
              expect(replicated.failure.message).toBe("Review stays here: update Persi on M1.");
              // The machine answered, so the source takes the thread back.
              expect(replicated.failure.uncertain).toBe(false);
            }
            const taken = yield* Effect.result(
              peers.takeover(machine.environmentId, {
                sourceEnvironmentId: EnvironmentId.make("env-m4"),
                sourceThreadId: "thread-1",
                epoch: 2,
                sequence: 1,
                reason: "handoff",
                modelSelection: null,
                review: true,
              } as never),
            );
            expect(ordinary(sent.slice(before), "takeover")).toHaveLength(0);
            expect(taken._tag).toBe("Failure");
            if (taken._tag === "Failure") {
              expect(taken.failure.message).toBe("Review stays here: update Persi on M1.");
              expect(taken.failure).toMatchObject({ uncertain: false });
              expect(taken.failure.local).not.toBe(true);
            }
            // A thread that is no review still goes to that machine.
            yield* peers.replicate(machine.environmentId, checkpointMessage(null), null);
            expect(ordinary(sent.slice(before), "replicate")).toHaveLength(1);
          }),
      );
    },
  );
});
