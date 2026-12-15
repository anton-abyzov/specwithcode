import {
  projectCoordinatorIsFenced,
  type EnvironmentId,
  type PersonalContinuationPlan,
  type PersonalContinuationSendInput,
  type PersonalLinkError,
  type ProjectId,
  type ThreadId,
} from "@specweave-studio/contracts";
import type { KeyedLock } from "@specweave-studio/shared/KeyedLock";
import {
  coordinatorSelectionProblem,
  resolveCoordinatorModelSelection,
} from "@specweave-studio/shared/coordinatorDefault";
import { machineAssistantOf } from "@specweave-studio/shared/personalAssistant";
import { resolveProjectSettings } from "@specweave-studio/shared/projectSettings";
import * as Clock from "effect/Clock";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import { EnvironmentAuth } from "../auth/EnvironmentAuth.ts";
import { cloudUserIdOf, connectAccountReaderStored } from "../cloud/connectAccount.ts";
import { ServerConfig } from "../config.ts";
import { ServerEnvironment } from "../environment/ServerEnvironment.ts";
import { WorkGrants } from "../fleet/WorkGrants.ts";
import { personalSyncAccess } from "../fleet/personalSyncPolicy.ts";
import { HandoffPeers, HandoffPeerError } from "../handoff/handoffPeers.ts";
import type { PersonalContinuationResponse } from "../handoff/personalContinuationWire.ts";
import { CommandReceiptStoreV2 } from "../orchestration-v2/CommandReceiptStore.ts";
import { EventSinkV2 } from "../orchestration-v2/EventSink.ts";
import { EventStoreV2 } from "../orchestration-v2/EventStore.ts";
import { ProjectionStoreV2 } from "../orchestration-v2/ProjectionStore.ts";
import { ProviderRegistry } from "../provider/ProviderRegistry.ts";
import { ServerSettingsService } from "../serverSettings.ts";
import {
  continuationOwnership,
  continuationWorker,
  type PairedAuth,
} from "./personalContinuationPeer.ts";
import { ProjectAdmission } from "./ProjectAdmission.ts";
import { projectCompatibleProviders } from "./ProjectProviderCompatibility.ts";
import { ProjectService } from "./ProjectService.ts";
import {
  continuationSeat,
  GRANT_REQUIRED,
  makeContinuationPermits,
  matchesSeat,
  PersonalContinuation,
  refused,
  remainingApproval,
  type ContinuationSeat,
} from "./personalContinuationAccess.ts";
import {
  checkCopyDraft,
  controlOf,
  makeSourceChecks,
  proofDeadline,
  proofWindowMs,
  incompatiblePeer,
} from "./personalContinuationReceipt.ts";
import {
  savePersonalContinuationDraft,
  validatePersonalContinuationDraft,
} from "./personalContinuationDraft.ts";
import { commitCopy, targetId, type CopyStore } from "./personalContinuationCommit.ts";
import { changed, readSnapshot, type ConversationRecords } from "./personalContinuationSnapshot.ts";

interface Dependencies {
  auth: PairedAuth;
  seat: (peer: EnvironmentId) => Effect.Effect<ContinuationSeat, PersonalLinkError>;
  admission: KeyedLock<ProjectId>;
  peer: HandoffPeers["Service"]["personalContinuation"];
  store: CopyStore;
  records: (threadId: ThreadId) => Effect.Effect<ConversationRecords, PersonalLinkError>;
  sequence: (threadId: ThreadId) => Effect.Effect<number, PersonalLinkError>;
}

function peerError(error: HandoffPeerError) {
  if (error.needsUpdate)
    return refused("Update Persi on both machines, then try again.", "version_skew");
  if (error.code === "needs_grant") return refused(GRANT_REQUIRED, "approval_required");
  if (error.uncertain || error.code === "unreachable")
    return refused(
      "Could not confirm the copy. Wake both machines, check their connection and retry this copy.",
      "not_connected",
    );
  if (error.code === "not_found" && !error.local) return refused(error.message, "not_found");
  return refused(error.message);
}

export const makeContinuation = (deps: Dependencies): PersonalContinuation["Service"] => {
  const permits = makeContinuationPermits();
  const inFlight = makeSourceChecks();
  const seatFor = (plan: PersonalContinuationPlan, target: boolean) =>
    Effect.gen(function* () {
      const seat = yield* deps.seat(target ? plan.sourceEnvironmentId : plan.targetEnvironmentId);
      if (!matchesSeat(seat, plan, target)) return yield* changed();
      return seat;
    });
  const currentSnapshot = (threadId: ThreadId, projectId: ProjectId) =>
    Effect.gen(function* () {
      const before = yield* deps.sequence(threadId);
      const snapshot = yield* readSnapshot(
        yield* deps.records(threadId),
        threadId,
        projectId,
        deps.store.attachmentsDir,
      );
      if (before !== (yield* deps.sequence(threadId))) return yield* changed();
      return { ...snapshot, before };
    });

  const verifyResult = (
    input: PersonalContinuationSendInput,
    response: PersonalContinuationResponse,
  ) => {
    const result = response.result;
    if (
      response.checksSource !== true ||
      !result ||
      result.environmentId !== input.plan.targetEnvironmentId ||
      result.threadId !== targetId(input)
    ) {
      return Effect.fail(
        refused(
          "The destination could not confirm this topic. Update Persi on both machines and retry.",
          "version_skew",
        ),
      );
    }
    return Effect.succeed(result);
  };

  return {
    preview: ({ threadId, targetEnvironmentId }, owner) =>
      Effect.gen(function* () {
        yield* owner;
        const seat = yield* deps.seat(targetEnvironmentId);
        const { messageCount, attachmentCount, skippedCount, digest } = yield* currentSnapshot(
          threadId,
          seat.assistant.id,
        );
        const plan = {
          sourceEnvironmentId: seat.self,
          sourceProjectId: seat.assistant.id,
          threadId,
          targetEnvironmentId,
          targetProjectId: seat.other.projectId,
          linkId: seat.linkId,
          digest,
        };
        yield* owner;
        yield* seatFor(plan, false);
        return { plan, messageCount, attachmentCount, skippedCount };
      }),
    prepare: (input, owner) =>
      Effect.gen(function* () {
        yield* owner;
        const seat = yield* seatFor(input.plan, true);
        return yield* permits.issue(input, owner, seat.ownership);
      }),
    send: (input, owner) =>
      Effect.gen(function* () {
        const { plan } = input;
        yield* owner;
        const initial = yield* seatFor(plan, false);
        // Never forward unknown client fields or disclose the conversation while
        // checking a permit. A retry may recover a durable result at this point.
        yield* checkCopyDraft(input, validatePersonalContinuationDraft);
        const request = controlOf(input);
        const before = yield* deps.sequence(plan.threadId);
        const authorized = Effect.gen(function* () {
          const seat = yield* seatFor(plan, false);
          if (seat.ownership.stamp !== initial.ownership.stamp)
            return yield* refused(GRANT_REQUIRED, "approval_required");
          if (before !== (yield* deps.sequence(plan.threadId))) return yield* changed();
          return Math.min(initial.ownership.expires, seat.ownership.expires, yield* owner);
        });
        return yield* Effect.acquireUseRelease(
          inFlight.begin(request, authorized),
          (challenge) =>
            Effect.gen(function* () {
              const started = yield* Clock.currentTimeMillis;
              const check = yield* deps
                .peer(plan.targetEnvironmentId, { ...request, challenge })
                .pipe(
                  Effect.timeout(proofWindowMs),
                  Effect.mapError((error) =>
                    error._tag === "TimeoutError"
                      ? refused(
                          "The destination did not confirm the copy. Wake both machines and retry.",
                          "not_connected",
                        )
                      : peerError(error),
                  ),
                );
              const preflight = yield* verifyResult(input, check);
              const verify = inFlight.checkPreflight(challenge, check, started);
              yield* verify;
              if (preflight.reused) return preflight;
              const current = yield* currentSnapshot(plan.threadId, plan.sourceProjectId).pipe(
                Effect.mapError((error) => (error.code === "not_found" ? changed() : error)),
              );
              if (current.digest !== plan.digest || current.before !== before)
                return yield* changed();
              const beforeDelivery = verify.pipe(
                Effect.asVoid,
                Effect.mapError(
                  (error) =>
                    new HandoffPeerError({
                      code: "invalid",
                      message: error.message,
                      local: true,
                      uncertain: false,
                    }),
                ),
              );
              const saved = yield* deps
                .peer(
                  plan.targetEnvironmentId,
                  {
                    ...request,
                    snapshot: current.snapshot,
                    challenge,
                    ...(input.draft ? { draft: input.draft } : {}),
                  },
                  beforeDelivery,
                )
                .pipe(Effect.mapError(peerError));
              return yield* verifyResult(input, saved);
            }),
          inFlight.finish,
        );
      }),
    receive: (caller, input) => {
      const { plan } = input;
      const peer = (target: boolean) =>
        Effect.gen(function* () {
          const expected = target ? plan.sourceEnvironmentId : plan.targetEnvironmentId;
          if (
            caller.sourceEnvironmentId !== expected ||
            caller.grant?.coordinatorEnvironmentId !== expected
          )
            return yield* changed();
          const seat = yield* seatFor(plan, target);
          const access = personalSyncAccess(
            {
              environmentId: caller.sourceEnvironmentId,
              cloudUserId: caller.cloudUserId,
              grant: caller.grant ?? undefined,
            },
            { environmentId: seat.self, cloudUserId: seat.account },
            seat.assistant,
            plan.linkId,
          );
          if (!access.allowed) return yield* refused(GRANT_REQUIRED, "approval_required");
          const worker = yield* continuationWorker(deps.auth, caller);
          return { assistant: seat.assistant, ownership: seat.ownership, worker };
        });
      if (input.confirmSource)
        return inFlight.confirm(
          caller,
          input,
          peer(false).pipe(
            Effect.map(({ ownership, worker }) => ({
              stamp: JSON.stringify([ownership.stamp, worker.stamp]),
              expires: Math.min(ownership.expires, worker.expires),
            })),
          ),
        );
      const authorize = Effect.gen(function* () {
        const { assistant, ownership, worker } = yield* peer(true);
        const expires = yield* permits.verify(input, ownership, worker);
        return { expires, assistant };
      });
      const confirm = Effect.gen(function* () {
        const challenge = input.challenge;
        if (!challenge) return yield* changed();
        const started = yield* Clock.currentTimeMillis;
        const proof = yield* deps
          .peer(plan.sourceEnvironmentId, {
            ...controlOf(input),
            challenge,
            confirmSource: true,
          })
          .pipe(
            Effect.timeout(proofWindowMs),
            Effect.mapError((error) =>
              error._tag === "TimeoutError"
                ? refused(
                    "The source did not confirm the copy. Wake both machines and retry.",
                    "not_connected",
                  )
                : peerError(error),
            ),
          );
        if (proof.confirmed !== challenge || !proof.reverseProof) return yield* incompatiblePeer();
        const deadline = yield* proofDeadline(started, proof.remainingMs);
        return { deadline, reverseProof: proof.reverseProof };
      });
      return Effect.gen(function* () {
        yield* authorize;
        if (!input.challenge) return yield* incompatiblePeer();
        if (!input.snapshot && input.draft) return yield* changed();
        if (input.snapshot) yield* checkCopyDraft(input, validatePersonalContinuationDraft);
        const result = yield* commitCopy(
          deps.store,
          input,
          deps.admission,
          confirm.pipe(Effect.map(({ deadline }) => deadline)),
          authorize,
        );
        if (input.snapshot) return result;
        // Only a control message may reach this point. No lock from the
        // receipt lookup or model selection is held across the reverse call.
        yield* authorize;
        const { reverseProof, deadline } = yield* confirm;
        const { expires } = yield* authorize;
        const remainingMs = yield* remainingApproval(Math.min(deadline, expires));
        return { ...result, confirmed: input.challenge, reverseProof, remainingMs };
      });
    },
  };
};

const readFailed = () =>
  refused(
    "Could not read this conversation. Reopen it on the original machine and try again.",
    "snapshot_failed",
  );
const settingsFailed = () =>
  refused(
    "Could not check this machine’s Persi settings. Check Settings > Persi and retry.",
    "storage_failed",
  );

export const layer = Layer.effect(
  PersonalContinuation,
  Effect.gen(function* () {
    const projects = yield* ProjectService;
    const config = yield* ServerConfig;
    const admission = yield* ProjectAdmission;
    const settings = yield* ServerSettingsService;
    const self = yield* (yield* ServerEnvironment).getEnvironmentId;
    const grants = yield* WorkGrants;
    const auth = yield* EnvironmentAuth;
    const account = yield* connectAccountReaderStored;
    const peers = yield* HandoffPeers;
    const registry = yield* ProviderRegistry;
    const projections = yield* ProjectionStoreV2;
    const events = yield* EventStoreV2;
    const receipts = yield* CommandReceiptStoreV2;
    const sink = yield* EventSinkV2;
    return makeContinuation({
      auth,
      admission,
      peer: peers.personalContinuation,
      records: (threadId) =>
        projections
          .getThreadRecords(threadId, ["runs", "messages", "nodes", "turnItems", "attempts"], {
            messageRoles: ["user", "assistant"],
            turnItemTypes: ["user_message", "assistant_message"],
          })
          .pipe(Effect.mapError(readFailed)),
      sequence: (threadId) => events.latestSequence({ threadId }).pipe(Effect.mapError(readFailed)),
      seat: (peer) =>
        Effect.gen(function* () {
          const current = yield* settings.getSettings.pipe(Effect.mapError(settingsFailed));
          const snapshot = yield* projects.snapshot.pipe(Effect.mapError(settingsFailed));
          const assistant = machineAssistantOf(snapshot.projects);
          if (
            assistant &&
            (assistant.workspaceSettings?.paused ||
              assistant.workspaceSettings?.archived ||
              projectCoordinatorIsFenced(assistant.workspaceSettings))
          )
            return yield* refused("Resume Persi on this machine before continuing.", "paused");
          return yield* continuationSeat({
            self,
            peer,
            assistant,
            account: cloudUserIdOf(yield* account),
            ownership: yield* continuationOwnership(grants, auth, peer),
            enabled: current.aideEnabled && current.personalAssistantShared.enabled,
          });
        }),
      store: {
        projections,
        receipts,
        sink,
        attachmentsDir: config.attachmentsDir,
        saveDraft: (input) =>
          savePersonalContinuationDraft({ ...input, dir: config.composerDraftsDir }),
        model: (project) =>
          Effect.gen(function* () {
            const current = yield* settings.getSettings.pipe(Effect.mapError(settingsFailed));
            const providers = projectCompatibleProviders({
              project,
              providers: yield* registry.getProviders,
              cwd: project.workspaceRoot,
              runtimePolicy: { runtimeMode: "approval-required", interactionMode: "default" },
            }).filter(
              (provider) =>
                !provider.supportedRuntimeModes?.length ||
                provider.supportedRuntimeModes.includes("approval-required"),
            );
            const modelSelection = resolveCoordinatorModelSelection({
              saved: project.workspaceSettings?.coordinatorModelSelection ?? null,
              projectDefault: project.defaultModelSelection,
              scopedDefault: resolveProjectSettings(current, project.id, project).settings
                .defaultModelSelection,
              providers,
            });
            if (!modelSelection || coordinatorSelectionProblem(modelSelection, providers)) {
              return yield* refused(
                "Choose an available Persi model that supports approvals on the destination and retry.",
              );
            }
            return modelSelection;
          }),
      },
    });
  }),
);
