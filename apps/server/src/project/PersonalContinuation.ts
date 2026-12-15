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
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import { cloudUserIdOf, connectAccountReaderStored } from "../cloud/connectAccount.ts";
import { ServerConfig } from "../config.ts";
import { ServerEnvironment } from "../environment/ServerEnvironment.ts";
import { WorkGrants } from "../fleet/WorkGrants.ts";
import { personalSyncAccess } from "../fleet/personalSyncPolicy.ts";
import { HandoffPeers, type HandoffPeerError } from "../handoff/handoffPeers.ts";
import type { PersonalContinuationResponse } from "../handoff/personalContinuationWire.ts";
import { CommandReceiptStoreV2 } from "../orchestration-v2/CommandReceiptStore.ts";
import { EventSinkV2 } from "../orchestration-v2/EventSink.ts";
import { EventStoreV2 } from "../orchestration-v2/EventStore.ts";
import { ProjectionStoreV2 } from "../orchestration-v2/ProjectionStore.ts";
import { ProviderRegistry } from "../provider/ProviderRegistry.ts";
import { ServerSettingsService } from "../serverSettings.ts";
import { personalPeerAllowed } from "./PersonalPeerSync.ts";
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
  type ContinuationSeat,
} from "./personalContinuationAccess.ts";
import { commitCopy, targetId, type CopyStore } from "./personalContinuationCommit.ts";
import { changed, readSnapshot, type ConversationRecords } from "./personalContinuationSnapshot.ts";

interface Dependencies {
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
        yield* seatFor(input.plan, true);
        return yield* permits.issue(input, owner);
      }),
    send: (input, owner) =>
      Effect.gen(function* () {
        const { plan, requestId, permit } = input;
        yield* owner;
        yield* seatFor(plan, false);
        // Never forward unknown client fields or disclose the conversation while
        // checking a permit. A retry may recover a durable result at this point.
        const request = { plan, requestId, permit };
        const check = yield* deps
          .peer(plan.targetEnvironmentId, request)
          .pipe(Effect.mapError(peerError));
        const preflight = yield* verifyResult(input, check);
        if (preflight.reused) {
          yield* owner;
          yield* seatFor(plan, false);
          return preflight;
        }
        const { snapshot, digest, before } = yield* currentSnapshot(
          plan.threadId,
          plan.sourceProjectId,
        ).pipe(Effect.mapError((error) => (error.code === "not_found" ? changed() : error)));
        if (digest !== plan.digest) return yield* changed();
        yield* seatFor(plan, false);
        yield* owner;
        if (before !== (yield* deps.sequence(plan.threadId))) return yield* changed();
        const saved = yield* deps
          .peer(plan.targetEnvironmentId, { ...request, snapshot })
          .pipe(Effect.mapError(peerError));
        return yield* verifyResult(input, saved);
      }),
    receive: (caller, input) => {
      const { plan } = input;
      const authorize = Effect.gen(function* () {
        const expires = yield* permits.verify(input);
        if (caller.sourceEnvironmentId !== plan.sourceEnvironmentId) return yield* changed();
        const seat = yield* seatFor(plan, true);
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
        return { expires, assistant: seat.assistant };
      });
      return deps.admission.withLock(
        plan.targetProjectId,
        commitCopy(deps.store, input, authorize),
      );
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
    const account = yield* connectAccountReaderStored;
    const peers = yield* HandoffPeers;
    const registry = yield* ProviderRegistry;
    const projections = yield* ProjectionStoreV2;
    const events = yield* EventStoreV2;
    const receipts = yield* CommandReceiptStoreV2;
    const sink = yield* EventSinkV2;
    return makeContinuation({
      admission,
      peer: peers.personalContinuation,
      records: (threadId) =>
        projections
          .getThreadRecords(threadId, ["runs", "messages"], { messageRoles: ["user", "assistant"] })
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
            allowed: yield* personalPeerAllowed(grants, peer),
            enabled: current.aideEnabled && current.personalAssistantShared.enabled,
          });
        }),
      store: {
        projections,
        receipts,
        sink,
        attachmentsDir: config.attachmentsDir,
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
