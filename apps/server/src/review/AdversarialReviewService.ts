/**
 * Cross-model adversarial review: starts a thread on a different model family
 * than the one that did a thread's work, on the same checkout, with the
 * reviewer prompt. The reviewer comes from the project's reviewer order,
 * walked by the fallback system (`@specweave-studio/shared/adversarialReview`).
 * Started by hand (RPC) or by AdversarialReviewReactor when a feature completes.
 *
 * @module AdversarialReviewService
 */
import {
  type AdversarialReviewSkip,
  type CommandId,
  DEFAULT_SERVER_SETTINGS,
  type ModelSelection,
  type OrchestrationV2AppThread,
  type ProviderModelTier,
  type ServerProvider,
  type StartAdversarialReviewResult,
  ThreadId,
} from "@specweave-studio/contracts";
import {
  ADVERSARIAL_REVIEW_TITLE_PREFIX,
  isReviewThread,
  resolveReviewer,
  reviewerChain,
  selectionFamily,
} from "@specweave-studio/shared/adversarialReview";
import { resolveProjectSettings } from "@specweave-studio/shared/projectSettings";
import { reviewPolicyAccepts } from "@specweave-studio/shared/reviewPolicy";
import * as Context from "effect/Context";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";

import { simulatedUsageLimitInstances } from "../orchestration-v2/ProviderFailure.ts";
import { ProviderFallbackEnv } from "../orchestration-v2/ProviderFallbackWorker.ts";
import * as ThreadLaunchService from "../orchestration-v2/ThreadLaunchService.ts";
import * as ThreadManagementService from "../orchestration-v2/ThreadManagementService.ts";
import { heldInstances, heldLimitSources } from "../orchestration-v2/UnopenableHolds.ts";
import { projectCompatibleProviders } from "../project/ProjectProviderCompatibility.ts";
import * as ProjectService from "../project/ProjectService.ts";
import * as ThreadIncrementProgressService from "../project/ThreadIncrementProgressService.ts";
import * as ProviderRegistry from "../provider/ProviderRegistry.ts";
import * as ServerSettings from "../serverSettings.ts";
import { adversarialReviewPrompt } from "./adversarialReviewPrompt.ts";
import { readBranchReviewRounds, type ReviewedHead } from "./reviewBranch.ts";
import { refreshReviewerUsage } from "./reviewerUsageRefresh.ts";
import { isReviewDelegation, reviewDeltaLines, hasRunningReview } from "./reviewRounds.ts";

/**
 * Every review thread's title starts with this (shared, so the composer can
 * hide the review row there). The reactor never reviews a review, even when
 * the review's branch or title binds it to an increment.
 */
export { ADVERSARIAL_REVIEW_TITLE_PREFIX };
const MAX_SOURCE_TITLE_CHARS = 80;

/** Whether a thread is a review of other work, by its stored marks (`isReviewThread`). */
export function isAdversarialReviewThread(
  thread: Pick<OrchestrationV2AppThread, "title"> &
    Partial<Pick<OrchestrationV2AppThread, "reviewOf" | "routing" | "lineage">>,
) {
  return isReviewThread(thread);
}

/**
 * Why a finished thread needs no automatic review now: a review it handed out
 * is still running, or the commit under review already has a recorded review
 * by another model family.
 */
export type StandingReview =
  | { readonly kind: "running" }
  | { readonly kind: "recorded"; readonly head: string; readonly reportPath: string };

/**
 * The newest recorded review of the commits under review by another model
 * family than the author, when every repository under review has one. A
 * review by the author's own family recorded later does not hide it, and one
 * repository reviewed does not stand for another.
 */
export function crossFamilyReviewOfHeads(
  headRecords: ReadonlyArray<ReadonlyArray<ReviewedHead>> | null,
  authorFamily: string | null,
): ReviewedHead | null {
  if (headRecords === null || headRecords.length === 0) return null;
  const accepted = headRecords.map((records) =>
    records.find((record) =>
      reviewPolicyAccepts({ family: "cross-family" }, record, record.author ?? authorFamily),
    ),
  );
  return accepted.every((record) => record !== undefined) ? accepted[0]! : null;
}

export function adversarialReviewTitle(sourceTitle: string): string {
  const title = sourceTitle.trim();
  const short =
    title.length <= MAX_SOURCE_TITLE_CHARS
      ? title
      : `${title.slice(0, MAX_SOURCE_TITLE_CHARS - 1).trimEnd()}…`;
  return `${ADVERSARIAL_REVIEW_TITLE_PREFIX} ${short}`;
}

/** The model that did the work, as a person reads it: "Claude · Opus 5.5". */
export function authorLabel(
  providers: ReadonlyArray<ServerProvider>,
  selection: Pick<ModelSelection, "instanceId" | "model">,
): string {
  const provider = providers.find((entry) => entry.instanceId === selection.instanceId);
  const model = provider?.models.find((entry) => entry.slug === selection.model);
  return `${provider?.displayName ?? selection.instanceId} · ${model?.name ?? selection.model}`;
}

export class AdversarialReviewStartError extends Schema.TaggedError<AdversarialReviewStartError>()(
  "AdversarialReviewStartError",
  {
    operation: Schema.Literals(["read-thread", "read-project", "launch"]),
    threadId: ThreadId,
    cause: Schema.optional(Schema.Defect()),
  },
) {
  override get message(): string {
    switch (this.operation) {
      case "read-thread":
        return "Could not read the thread to review.";
      case "read-project":
        return "Could not read the project of the thread to review.";
      case "launch":
        return "Could not start the review thread.";
    }
  }
}

export interface AdversarialReviewStartInput {
  readonly threadId: ThreadId;
  /** A reviewer a person picked; refused when it is the author's model family. */
  readonly reviewer?: ModelSelection | undefined;
  /** Overrides the project's review depth. */
  readonly tier?: ProviderModelTier | undefined;
  /** The launch's idempotency key: the same id starts at most one review thread. */
  readonly commandId: CommandId;
  readonly trigger: "manual" | "feature-complete";
}

export class AdversarialReviewService extends Context.Service<
  AdversarialReviewService,
  {
    readonly start: (
      input: AdversarialReviewStartInput,
    ) => Effect.Effect<StartAdversarialReviewResult, AdversarialReviewStartError>;
    /**
     * What already covers the thread's finished work, read before an
     * automatic review starts: null when nothing does. A failed read answers
     * null, so a review is never lost to it.
     */
    readonly standing: (threadId: ThreadId) => Effect.Effect<StandingReview | null>;
  }
>()("specweave-studio/review/AdversarialReviewService") {}

const make = Effect.gen(function* () {
  const threads = yield* ThreadManagementService.ThreadManagementService;
  const launches = yield* ThreadLaunchService.ThreadLaunchService;
  const increments = yield* ThreadIncrementProgressService.ThreadIncrementProgressService;
  const projects = yield* ProjectService.ProjectService;
  const providerRegistry = yield* ProviderRegistry.ProviderRegistry;
  const serverSettings = yield* ServerSettings.ServerSettingsService;

  /** Instances that should not take new work now, read the way WorkerLaunchRoom reads them. */
  const limitedInstances = Effect.fn("AdversarialReviewService.limitedInstances")(function* (
    nowMs: number,
  ) {
    const limited = new Set<string>(simulatedUsageLimitInstances(yield* ProviderFallbackEnv));
    for (const instanceId of yield* heldInstances(nowMs)) limited.add(instanceId);
    return limited;
  });

  /** The source thread's increment, best effort: a review runs without one. */
  const sourceIncrement = (thread: OrchestrationV2AppThread) =>
    increments.read({ projectId: thread.projectId, threadIds: [thread.id] }).pipe(
      Effect.map(
        (snapshot) => snapshot.threads.find((entry) => entry.threadId === thread.id) ?? null,
      ),
      Effect.orElseSucceed(() => null),
    );

  const standing = Effect.fn("AdversarialReviewService.standing")(function* (threadId: ThreadId) {
    const records = yield* threads.getThreadRecords(threadId, ["subagents"]);
    const source = records.thread;
    if (records.subagents.some((task) => task.status === "running" && isReviewDelegation(task)))
      return { kind: "running" } satisfies StandingReview;
    const increment = yield* sourceIncrement(source);
    if (
      increment &&
      hasRunningReview(
        yield* threads.listProjectThreads({ projectId: source.projectId, includeSubagents: true }),
        increment.incrementId,
      )
    )
      return { kind: "running" } satisfies StandingReview;
    const project = Option.getOrUndefined(yield* projects.getById(source.projectId));
    const root = source.worktreePath ?? project?.workspaceRoot ?? null;
    if (increment?.specPath == null || root === null) return null;
    const rounds = yield* Effect.promise(() =>
      readBranchReviewRounds({
        specPath: increment.specPath!,
        root,
        projectRoot: project?.workspaceRoot,
        branch: source.branch,
      }),
    );
    const authorFamily = selectionFamily(
      yield* providerRegistry.getProviders,
      source.modelSelection,
    );
    const reviewed = crossFamilyReviewOfHeads(
      rounds.headRecords,
      authorFamily === "other" ? null : authorFamily,
    );
    return reviewed === null
      ? null
      : ({
          kind: "recorded",
          head: reviewed.head,
          reportPath: reviewed.reportPath,
        } satisfies StandingReview);
  });

  const start = Effect.fn("AdversarialReviewService.start")(function* (
    input: AdversarialReviewStartInput,
  ) {
    yield* Effect.annotateCurrentSpan({ "adversarial_review.thread_id": input.threadId });
    const fail = (operation: AdversarialReviewStartError["operation"]) => (cause?: unknown) =>
      new AdversarialReviewStartError({
        operation,
        threadId: input.threadId,
        ...(cause === undefined ? {} : { cause }),
      });
    const source = (yield* threads
      .getThreadRecords(input.threadId, [])
      .pipe(Effect.mapError(fail("read-thread")))).thread;
    const project = yield* projects.getById(source.projectId).pipe(
      Effect.mapError(fail("read-project")),
      Effect.flatMap(
        Option.match({
          onNone: () => Effect.fail(fail("read-project")()),
          onSome: Effect.succeed,
        }),
      ),
    );
    const preferences = yield* serverSettings.getSettings.pipe(
      Effect.orElseSucceed(() => DEFAULT_SERVER_SETTINGS),
    );
    const settings = resolveProjectSettings(preferences, project.id, project).settings;
    const reviewers =
      input.reviewer === undefined ? settings.adversarialReview.reviewers : [input.reviewer];
    const tier = input.tier ?? settings.adversarialReview.tier;
    const author = source.modelSelection;
    const cachedProviders = yield* providerRegistry.getProviders;
    // A reviewer whose usage nobody read lately is read again first, within a
    // bound, so the order's first entry is not passed over as "usage unknown".
    const runs = {
      project,
      cwd: source.worktreePath ?? project.workspaceRoot,
      runtimePolicy: { runtimeMode: source.runtimeMode, interactionMode: source.interactionMode },
    };
    // Only accounts this project can run on are candidates, as in the pick below.
    // A reviewer is a delegate worker: the narrow mode does not thin its chain.
    const usable = new Set<string>(
      projectCompatibleProviders({ ...runs, worker: true, providers: cachedProviders }).map(
        (provider) => provider.instanceId,
      ),
    );
    const allProviders = yield* refreshReviewerUsage({
      registry: providerRegistry,
      providers: cachedProviders,
      candidates: reviewerChain({
        providers: cachedProviders,
        reviewers,
        tier,
        tiers: settings.modelTiers,
        sourceOrder: settings.defaultModelProviders,
      }).filter((entry) => usable.has(entry.instanceId)),
      author,
      nowMs: DateTime.toEpochMillis(yield* DateTime.now),
    });
    // Read after the refresh: a reading newer than the clock counts as unknown.
    const nowMs = DateTime.toEpochMillis(yield* DateTime.now);
    const providers = projectCompatibleProviders({
      ...runs,
      worker: true,
      providers: allProviders,
    });
    const authorFamily = selectionFamily(allProviders, author);
    // A picked reviewer of the author's family is refused outright, so the
    // chain never quietly moves the review to some other model.
    if (
      input.reviewer !== undefined &&
      authorFamily !== "other" &&
      selectionFamily(allProviders, input.reviewer) === authorFamily
    ) {
      const skipped: ReadonlyArray<AdversarialReviewSkip> = [
        { selection: input.reviewer, reason: "same-family" },
      ];
      return { status: "no-reviewer", skipped } satisfies StartAdversarialReviewResult;
    }
    const resolution = resolveReviewer({
      providers,
      author,
      reviewers,
      tier,
      tiers: settings.modelTiers,
      excludedModels: settings.providerLimitExcludedModels,
      sourceOrder: settings.defaultModelProviders,
      nowMs,
      limitedInstanceIds: yield* limitedInstances(nowMs),
      heldSelections: yield* heldLimitSources(nowMs),
    });
    const skipped: ReadonlyArray<AdversarialReviewSkip> = resolution.skipped;
    if (resolution.reviewer === null) {
      yield* Effect.logInfo("review.adversarial.no-reviewer", {
        threadId: source.id,
        trigger: input.trigger,
        skipped: skipped.length,
      });
      return { status: "no-reviewer", skipped } satisfies StartAdversarialReviewResult;
    }
    const reviewer = resolution.reviewer;
    const increment = yield* sourceIncrement(source);
    // A project with no folder and a source with no worktree have nowhere to read rounds from.
    const roundsRoot = source.worktreePath ?? project.workspaceRoot;
    const recordedRounds =
      increment?.specPath == null || roundsRoot === null
        ? null
        : yield* Effect.promise(() =>
            // The rounds of this branch only: a sibling pull request's are its own.
            readBranchReviewRounds({
              specPath: increment.specPath!,
              root: roundsRoot,
              projectRoot: project?.workspaceRoot,
              branch: source.branch,
            }),
          );
    const earlierRounds =
      recordedRounds === null ? [] : reviewDeltaLines(recordedRounds, recordedRounds.tier);
    const pullRequestUrl = source.linkedPullRequest?.url ?? source.branchPullRequest?.url ?? null;
    const launched = yield* launches
      .launch({
        commandId: input.commandId,
        projectId: source.projectId,
        title: adversarialReviewTitle(source.title),
        modelSelection: reviewer,
        launchFallbackFrom: null,
        // Marks the thread as review work: a limit stop may continue it on the Review track.
        routing: {
          taskClass: "review",
          confidence: "high",
          moved: false,
          tier: null,
          selection: reviewer,
          baseline: author,
          ...(authorFamily === "other" ? {} : { reviewAuthorFamily: authorFamily }),
          escalation: null,
          billing: "unknown",
          reason: "Adversarial review of finished work.",
          signals: [],
          decidedAt: DateTime.formatIso(yield* DateTime.now),
        },
        runtimeMode: source.runtimeMode,
        interactionMode: "default",
        // The same checkout as the work; the prompt keeps the reviewer read-only.
        // A project root is never switched to the work's branch (other threads
        // may share it): the prompt names the branch and diffs it from there.
        workspaceStrategy:
          source.worktreePath === null
            ? { type: "root" }
            : {
                type: "existing_worktree",
                worktreePath: source.worktreePath,
                ...(source.branch === null ? {} : { branch: source.branch }),
              },
        initialMessage: {
          text: adversarialReviewPrompt({
            sourceTitle: source.title,
            authorLabel: authorLabel(allProviders, author),
            authorFamily: resolution.authorFamily,
            branch: source.branch,
            incrementId: increment?.incrementId ?? null,
            specPath: increment?.specPath ?? null,
            pullRequestUrl,
            trigger: input.trigger,
            earlierRounds,
            lastReviewedCommit: recordedRounds?.latest?.head ?? null,
          }),
          attachments: [],
        },
        // What tells a review thread apart, whatever it is renamed to.
        reviewOf: { threadId: source.id, incrementId: increment?.incrementId ?? null },
        // No increment link: a review thread must never count as the feature's work.
        createdBy: input.trigger === "manual" ? "user" : "system",
        creationSource: input.trigger === "manual" ? "web" : "server",
      })
      .pipe(Effect.mapError(fail("launch")));
    yield* Effect.logInfo("review.adversarial.started", {
      threadId: source.id,
      reviewThreadId: launched.threadId,
      trigger: input.trigger,
      reviewer: reviewer.instanceId,
      model: reviewer.model,
    });
    return {
      status: "started",
      threadId: launched.threadId,
      reviewer,
      skipped,
    } satisfies StartAdversarialReviewResult;
  });

  return AdversarialReviewService.of({
    start,
    standing: (threadId) =>
      standing(threadId).pipe(
        Effect.catchCause((cause) =>
          Effect.logDebug("Could not read the standing review", { threadId, cause }).pipe(
            Effect.as(null),
          ),
        ),
      ),
  });
});

export const layer = Layer.effect(AdversarialReviewService, make);
