/**
 * Skill eval RPC handlers (`WsSkillEvalsRpcGroup`, increment 1928):
 * `projects.skillEvalsRead`, `projects.skillEvalsSaveCases`,
 * `projects.skillEvalsDraftCases`, `projects.skillEvalsStart`,
 * `projects.skillEvalsCancel` and the `subscribeSkillEvalRuns` stream.
 * Registered apart from ws.ts, like `AssistantReachRpc`, and built once per
 * server so every connection sees the same runs.
 *
 * @module skillEvals/SkillEvalsRpc
 */
import {
  type ProjectSkillsReadError,
  type ServerProvider,
  type SkillEvalCase,
  type SkillEvalCell,
  type SkillEvalRun,
  type SkillEvalSkillRef,
  SkillEvalsError,
  type SkillEvalsCancelInput,
  type SkillEvalsDraftCasesInput,
  type SkillEvalsReadInput,
  type SkillEvalsSaveCasesInput,
  type SkillEvalsStartInput,
  type SkillEvalsSubscribeInput,
  WS_METHODS,
  WsSkillEvalsRpcGroup,
} from "@specweave-studio/contracts";
import { isOpenModelRoute } from "@specweave-studio/shared/openModelPresets";
import { isPaidModelOn } from "@specweave-studio/shared/providerFallback";
import * as Crypto from "effect/Crypto";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Layer from "effect/Layer";
import * as Path from "effect/Path";
import * as Stream from "effect/Stream";
import { ChildProcessSpawner } from "effect/process";

import { RpcInstrumentation } from "../observability/RpcInstrumentation.ts";
import { expandHomePath } from "../pathExpansion.ts";
import * as ProjectSkillsService from "../project/ProjectSkillsService.ts";
import type { ProviderInstance } from "../provider/ProviderDriver.ts";
import * as ProviderInstanceRegistry from "../provider/ProviderInstanceRegistry.ts";
import * as StudioCapacity from "../studio/Capacity.ts";
import * as TextGeneration from "../textGeneration/TextGeneration.ts";
import { runSkillEvalArm } from "./SkillEvalArmRunner.ts";
import { draftEvalCases, MAX_DRAFT_COUNT } from "./SkillEvalCaseDrafts.ts";
import {
  makeSkillEvalRunTracker,
  type SkillEvalProvider,
  SkillEvalRunTracker,
} from "./SkillEvalRunTracker.ts";
import * as SkillEvalStore from "./SkillEvalStore.ts";
import {
  isBareSaturated,
  SKILL_EVAL_DEV_RUN_REASON,
  SKILL_EVAL_NOT_FINISHED_PREFIX,
} from "./skillEvalStats.ts";

const fromReadError = (error: ProjectSkillsReadError) =>
  new SkillEvalsError({ reason: error.reason, cause: error });

/** Shown verbatim when a model billed per token is picked for drafting. */
export const DRAFT_PER_TOKEN_DETAIL =
  "This provider bills per token. Drafting cases runs on a subscription only.";

/**
 * Why `model` on `instance` may not draft cases, or null. Any provider is
 * fine when it is enabled, offers the model and is not billed per token. The
 * billing rule is the one routines use (`isPaidModelOn`): an API key, Bedrock,
 * a Gemini or Vertex project, or a model served through a paid router.
 */
export function draftProviderRefusal(input: {
  readonly instance: ProviderInstance | undefined;
  readonly snapshot: ServerProvider | null;
  readonly model: string;
}): string | null {
  const { instance, snapshot } = input;
  if (!instance || !instance.enabled) return "Pick an enabled provider to draft cases.";
  if (!snapshot || !snapshot.models.some((model) => model.slug === input.model)) {
    return "Pick a model this provider offers.";
  }
  if (isPaidModelOn(snapshot, input.model)) return DRAFT_PER_TOKEN_DETAIL;
  return null;
}

/**
 * Whether an instance can run the arms: Claude only in v1, enabled, signed in
 * to a Claude subscription and offering the model. Per-token billing uses the
 * same rule as routines (`isPaidModelOn`: API key, Bedrock, Console billing,
 * a paid model); an open-model route is refused too, since it is not Claude.
 * The arm runner checks `apiKeySource` again on every call (AC-03).
 */
export function claudeArmProvider(input: {
  readonly instance: ProviderInstance | undefined;
  readonly snapshot: ServerProvider | null;
  readonly model: string;
}): SkillEvalProvider {
  const unavailable = (detail: string): SkillEvalProvider => ({
    ok: false,
    refusal: { reason: "provider_unavailable", detail },
  });
  const { instance, snapshot } = input;
  if (!instance || !instance.enabled) return unavailable("Pick an enabled Claude instance.");
  if (instance.driverKind !== "claudeAgent")
    return unavailable("Evals run on Claude only for now.");
  if (!instance.skillsControl) return unavailable("This Claude instance cannot run evals.");
  if (!snapshot || snapshot.auth.status !== "authenticated") {
    return unavailable("Sign this Claude instance in first.");
  }
  if (isPaidModelOn(snapshot, input.model) || snapshot.auth.vertexTarget !== undefined) {
    return {
      ok: false,
      refusal: {
        reason: "per_token_source",
        detail: "This instance bills per token. Evals run on a Claude subscription only.",
      },
    };
  }
  if (isOpenModelRoute(snapshot)) {
    return unavailable(
      "This instance sends Claude Code to another model. Evals run on a Claude subscription only.",
    );
  }
  if (!snapshot.models.some((model) => model.slug === input.model)) {
    return unavailable("Pick a model this instance offers.");
  }
  return {
    ok: true,
    instanceId: instance.instanceId,
    binaryPath: instance.skillsControl.binaryPath,
    environment: instance.skillsControl.environment,
  };
}

const ARM_RANK: Record<SkillEvalCell["arm"], number> = { with: 0, without: 1, control: 2 };
const OUTCOME_RANK: Record<SkillEvalCell["outcome"], number> = {
  running: 0,
  pending: 1,
  pass: 2,
  fail: 3,
  timeout: 4,
  truncated: 5,
  refusal: 6,
  excluded: 7,
  "not-run": 8,
};
const rankOf = (table: Record<string, number>, key: string) => table[key] ?? 99;
const isLive = (cell: SkillEvalCell) => cell.outcome === "pending" || cell.outcome === "running";

/** True for a run that completed with every planned cell run. */
export function ranToTheEnd(run: SkillEvalRun): boolean {
  return (
    run.status === "completed" &&
    !run.cells.some((cell) => isLive(cell) || cell.outcome === "not-run")
  );
}

/**
 * Cells that cannot be tied to a case: no case id, repeat, tokens, time,
 * engagement or detail, sorted by arm and outcome, then numbered by position.
 * Two runs with the same totals give the same cells whichever case failed.
 */
function anonymousCells(cells: ReadonlyArray<SkillEvalCell>): ReadonlyArray<SkillEvalCell> {
  return cells
    .map((cell) => ({ arm: cell.arm, outcome: cell.outcome }))
    .sort(
      (a, b) =>
        rankOf(ARM_RANK, a.arm) - rankOf(ARM_RANK, b.arm) ||
        rankOf(OUTCOME_RANK, a.outcome) - rankOf(OUTCOME_RANK, b.outcome),
    )
    .map((cell, index) => ({
      caseId: `holdout-${index + 1}`,
      arm: cell.arm,
      repeat: 0,
      outcome: cell.outcome,
      outputTokens: 0,
      durationMs: 0,
      skillInvoked: false,
    }));
}

const MUST_PASS_LIST = "must-pass cases: ";
const tokensOf = (text: string) =>
  text
    .split(/[\s,;:()"'`]+/)
    .map((token) => token.replace(/\.+$/, ""))
    .filter((token) => token.length > 0);

/** An id that cannot be read as a plain word or a plain number, such as "case.b" or "c7". */
const looksLikeId = (id: string) => /[^A-Za-z]/.test(id) && /[^0-9]/.test(id);
const escapeRegExp = (text: string) => text.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

/**
 * A verdict reason without holdout case ids. The server no longer writes a
 * holdout case id into a reason (the must-pass blocker is a count); this is
 * the safety net for runs recorded before that. A must-pass list becomes a
 * count. Any other sentence that names a holdout case is replaced, where
 * "names" means a whole token equal to an id right after "case" or "cases",
 * or anywhere for an id that is not a plain word or number. A case called
 * "skill" or "10" is not taken for the word "skill" or "10 groups".
 */
export function scrubHoldoutText(text: string, caseIds: ReadonlySet<string>): string {
  let scrubbed = text;
  const at = scrubbed.indexOf(MUST_PASS_LIST);
  if (at >= 0) {
    const rest = scrubbed.slice(at + MUST_PASS_LIST.length);
    const end = rest.indexOf("; ");
    let list = end < 0 ? rest : rest.slice(0, end);
    let tail = end < 0 ? "" : rest.slice(end);
    if (end < 0 && list.endsWith(".")) {
      list = list.slice(0, -1);
      tail = ".";
    }
    const count = list.split(", ").filter((id) => id.length > 0).length;
    scrubbed = `${scrubbed.slice(0, at)}${count} must-pass ${count === 1 ? "case" : "cases"}${tail}`;
  }
  const namesCase =
    tokensOf(scrubbed).some((token) => looksLikeId(token) && caseIds.has(token)) ||
    [...caseIds].some(
      (id) =>
        !looksLikeId(id) &&
        new RegExp(`\\bcases?:?\\s+${escapeRegExp(id)}(?=$|[\\s,;:.()"'\`])`, "i").test(scrubbed),
    );
  return namesCase ? "A reason that names a holdout case is hidden." : scrubbed;
}

/**
 * A holdout run as the client sees it: aggregates only (AC-07). No cell keeps
 * its case id, repeat, tokens, time or engagement, and the cells are sorted so
 * their order says nothing about the case order. While the run is live only
 * the unfinished cells are sent, so the stream never shows which call just
 * passed or failed; progress is `budget.planned` minus those. A run that ended
 * early keeps only its not-run cells and no summary, because a partial run
 * covers the first cases in order and its totals would point at them. A run
 * that ran to the end keeps every cell's outcome, sorted, and its summary with
 * no per-case rows and no case id in the reasons. Dev runs pass through.
 */
export function redactHoldoutRun(run: SkillEvalRun): SkillEvalRun {
  if (run.config.stage !== "holdout") return run;
  const caseIds = new Set(run.cells.map((cell) => cell.caseId));
  const complete = ranToTheEnd(run);
  const visible =
    run.status === "running"
      ? run.cells.filter(isLive)
      : complete
        ? run.cells
        : run.cells.filter((cell) => cell.outcome === "not-run");
  const refusal =
    run.refusal === null
      ? null
      : {
          reason: run.refusal.reason,
          ...(run.refusal.detail === undefined
            ? {}
            : { detail: scrubHoldoutText(run.refusal.detail, caseIds) }),
        };
  return {
    ...run,
    refusal,
    cells: anonymousCells(visible),
    summary:
      run.summary === null || !complete
        ? null
        : {
            ...run.summary,
            cases: [],
            reasons: run.summary.reasons.map((reason) => scrubHoldoutText(reason, caseIds)),
          },
  };
}

/**
 * A dev run of a suite with a split as the client sees it: no verdict and no
 * verdict word. Runs recorded before the server stopped writing one keep
 * their numbers; the verdict becomes null, the reasons become the dev reason
 * and any "did not finish" line, and `bareSaturated` is filled from the
 * without-skill pass rate. Other runs pass through.
 */
export function withholdDevVerdict(run: SkillEvalRun): SkillEvalRun {
  const summary = run.summary;
  if (run.config.stage !== "dev" || !summary) return run;
  const devOfSplit = summary.devOfSplit ?? summary.reasons.includes(SKILL_EVAL_DEV_RUN_REASON);
  if (!devOfSplit) return run;
  // Records written since the server withholds the dev verdict need nothing.
  if (summary.verdict === null && summary.bareSaturated !== undefined) return run;
  return {
    ...run,
    summary: {
      ...summary,
      verdict: null,
      devOfSplit: true,
      bareSaturated: summary.bareSaturated ?? isBareSaturated(summary.passRate.without),
      reasons: [
        SKILL_EVAL_DEV_RUN_REASON,
        ...summary.reasons.filter((reason) => reason.startsWith(SKILL_EVAL_NOT_FINISHED_PREFIX)),
      ],
    },
  };
}

/** A run as the client sees it, from the read RPC or the stream. */
export const clientRun = (run: SkillEvalRun): SkillEvalRun =>
  redactHoldoutRun(withholdDevVerdict(run));

/** Model calls one draft request may make: enough full batches, plus one spare. */
export function draftBatchLimit(count: number): number {
  return Math.ceil(count / MAX_DRAFT_COUNT) + 1;
}

/**
 * Drafts `count` cases in batches of at most `MAX_DRAFT_COUNT`, one model call
 * per batch. A model may return fewer cases than asked, so the loop stops at
 * `draftBatchLimit` calls. Returns the cases and the calls made.
 */
export const draftInBatches = <E, R>(input: {
  readonly count: number;
  readonly draftBatch: (
    count: number,
    drafted: ReadonlyArray<SkillEvalCase>,
  ) => Effect.Effect<ReadonlyArray<SkillEvalCase>, E, R>;
}) =>
  Effect.gen(function* () {
    const drafted: SkillEvalCase[] = [];
    const maxBatches = draftBatchLimit(input.count);
    let modelCalls = 0;
    while (drafted.length < input.count && modelCalls < maxBatches) {
      modelCalls += 1;
      const batch = yield* input.draftBatch(
        Math.min(MAX_DRAFT_COUNT, input.count - drafted.length),
        drafted,
      );
      drafted.push(...batch);
    }
    return { cases: drafted, modelCalls };
  });

const ORPHANED_DETAIL = "The server stopped before this call ran.";

/** Runs from memory (fresher) over runs from disk, newest first. */
export function mergeRuns(
  live: ReadonlyArray<SkillEvalRun>,
  stored: ReadonlyArray<SkillEvalRun>,
  limit = SkillEvalStore.SKILL_EVAL_RUNS_LISTED,
): ReadonlyArray<SkillEvalRun> {
  const byId = new Map<string, SkillEvalRun>();
  // A run on disk that says running but is not live here stopped with the
  // server: its unfinished cells did not run.
  for (const run of stored)
    byId.set(
      run.runId,
      run.status === "running"
        ? {
            ...run,
            status: "failed",
            cells: run.cells.map((cell) =>
              isLive(cell) ? { ...cell, outcome: "not-run", detail: ORPHANED_DETAIL } : cell,
            ),
          }
        : run,
    );
  for (const run of live) byId.set(run.runId, run);
  return [...byId.values()]
    .sort((a, b) => (a.startedAt < b.startedAt ? 1 : a.startedAt > b.startedAt ? -1 : 0))
    .slice(0, limit)
    .map(clientRun);
}

/** The run tracker with the real arm runner, capacity check and run ids. */
export const layerTracker = Layer.effect(
  SkillEvalRunTracker,
  Effect.gen(function* () {
    const store = yield* SkillEvalStore.SkillEvalStore;
    const capacity = yield* StudioCapacity.Capacity;
    const fs = yield* FileSystem.FileSystem;
    const path = yield* Path.Path;
    const spawner = yield* ChildProcessSpawner.ChildProcessSpawner;
    const crypto = yield* Crypto.Crypto;
    return yield* makeSkillEvalRunTracker({
      store,
      runArm: (request) =>
        runSkillEvalArm(request).pipe(
          Effect.provideService(FileSystem.FileSystem, fs),
          Effect.provideService(Path.Path, path),
          Effect.provideService(ChildProcessSpawner.ChildProcessSpawner, spawner),
        ),
      // The same admission check a text-generation call makes (TextGeneration.ts).
      admit: ({ instanceId, cwd, model }) =>
        capacity
          .assertNativeStart(
            instanceId as Parameters<typeof capacity.assertNativeStart>[0],
            cwd,
            undefined,
            model,
          )
          .pipe(
            Effect.as(null as string | null),
            Effect.catch((error) =>
              Effect.succeed(error.detail || "The provider refused the call."),
            ),
          ),
      makeRunId: crypto.randomUUIDv4.pipe(
        Effect.map((uuid) => `run-${uuid.replaceAll("-", "").slice(0, 20)}`),
        Effect.orDie,
      ),
    });
  }),
);

const matchesFilter = (run: SkillEvalRun, filter: SkillEvalsSubscribeInput) =>
  (filter.runId === undefined || run.runId === filter.runId) &&
  (filter.projectId === undefined || run.skill.projectId === filter.projectId);

const refOf = (input: SkillEvalSkillRef): SkillEvalSkillRef => ({
  projectId: input.projectId,
  ...(input.cwd === undefined ? {} : { cwd: input.cwd }),
  ...(input.threadId === undefined ? {} : { threadId: input.threadId }),
  ...(input.userLevel === undefined ? {} : { userLevel: input.userLevel }),
  skill: input.skill,
});

const layerHandlers = WsSkillEvalsRpcGroup.middleware(RpcInstrumentation).toLayer(
  Effect.gen(function* () {
    const skills = yield* ProjectSkillsService.ProjectSkillsService;
    const store = yield* SkillEvalStore.SkillEvalStore;
    const tracker = yield* SkillEvalRunTracker;
    const instances = yield* ProviderInstanceRegistry.ProviderInstanceRegistry;
    const generation = yield* TextGeneration.TextGeneration;
    const fs = yield* FileSystem.FileSystem;
    const path = yield* Path.Path;
    const crypto = yield* Crypto.Crypto;
    const home = expandHomePath("~");

    const locate = (input: SkillEvalSkillRef) =>
      Effect.gen(function* () {
        const ref = refOf(input);
        const cwd = yield* skills.resolveCwd(ref);
        const snapshot = yield* skills.read({
          projectId: ref.projectId,
          cwd,
          ...(ref.threadId ? { threadId: ref.threadId } : {}),
          ...(ref.userLevel === true ? { userLevel: true } : {}),
        });
        const row =
          snapshot.rows.find((candidate) => candidate.name === ref.skill) ??
          snapshot.rows.find((candidate) => candidate.aliases?.includes(ref.skill));
        if (row === undefined || row.path === null) {
          return yield* new SkillEvalsError({ reason: "skill_not_found" });
        }
        const location = yield* SkillEvalStore.locateSkill({
          ref,
          skillMdPath: row.path,
          cwd,
          home,
        }).pipe(
          Effect.provideService(FileSystem.FileSystem, fs),
          Effect.provideService(Path.Path, path),
          Effect.provideService(SkillEvalStore.SkillEvalStore, store),
        );
        return { location, skillMdPath: row.path };
      }).pipe(
        Effect.catchTags({
          ProjectSkillsReadError: (error) => Effect.fail(fromReadError(error)),
        }),
      );

    const read = (input: SkillEvalsReadInput) =>
      Effect.gen(function* () {
        const { location } = yield* locate(input);
        const loaded = yield* store.loadCases(location);
        const stored = yield* store.listRuns(location.ref);
        const live = yield* tracker.list(location.ref);
        return { caseSet: loaded.caseSet, runs: mergeRuns(live, stored) };
      });

    const saveCases = (input: SkillEvalsSaveCasesInput) =>
      Effect.gen(function* () {
        const { location } = yield* locate(input);
        return yield* store.saveCases(location, input.cases, {
          confirm: input.confirm,
          expectedDigest: input.expectedDigest,
        });
      });

    const draftCases = (input: SkillEvalsDraftCasesInput) =>
      Effect.gen(function* () {
        const instance = yield* instances.getInstance(input.modelSelection.instanceId);
        const refusal = draftProviderRefusal({
          instance,
          snapshot: instance ? yield* instance.snapshot.getSnapshot : null,
          model: input.modelSelection.model,
        });
        if (refusal !== null) {
          return yield* new SkillEvalsError({ reason: "unavailable", detail: refusal });
        }
        const { location, skillMdPath } = yield* locate(input);
        const loaded = yield* store.loadCases(location);
        const skillMarkdown = yield* fs
          .readFileString(skillMdPath)
          .pipe(Effect.mapError((cause) => new SkillEvalsError({ reason: "read_failed", cause })));
        // The drafter sees only the brief; a neutral empty folder keeps the project out of reach.
        const cwd = yield* fs
          .makeTempDirectoryScoped({ prefix: "persi-skill-eval-draft-" })
          .pipe(Effect.mapError((cause) => new SkillEvalsError({ reason: "unavailable", cause })));
        return yield* draftInBatches({
          count: input.count,
          draftBatch: (count, drafted) =>
            draftEvalCases({
              cwd,
              skillName: location.skillName,
              skillMarkdown,
              existingCases: [...loaded.caseSet.cases, ...drafted],
              count,
              modelSelection: input.modelSelection,
            }),
        });
      }).pipe(
        Effect.scoped,
        Effect.provideService(TextGeneration.TextGeneration, generation),
        Effect.provideService(Crypto.Crypto, crypto),
      );

    const start = (input: SkillEvalsStartInput) =>
      Effect.gen(function* () {
        const { location } = yield* locate(input);
        const instance = yield* instances.getInstance(input.config.modelSelection.instanceId);
        const snapshot = instance ? yield* instance.snapshot.getSnapshot : null;
        return yield* tracker.start({
          location,
          config: input.config,
          caseSetDigest: input.caseSetDigest,
          provider: claudeArmProvider({
            instance,
            snapshot,
            model: input.config.modelSelection.model,
          }),
        });
      });

    const cancel = (input: SkillEvalsCancelInput) =>
      tracker.cancel(input.runId).pipe(Effect.map((cancelled) => ({ cancelled })));

    const subscribe = (input: SkillEvalsSubscribeInput) =>
      tracker.stream.pipe(
        Stream.filter((event) => matchesFilter(event.run, input)),
        Stream.map((event) => ({ ...event, run: clientRun(event.run) })),
      );

    return {
      [WS_METHODS.projectsSkillEvalsRead]: read,
      [WS_METHODS.projectsSkillEvalsSaveCases]: saveCases,
      [WS_METHODS.projectsSkillEvalsDraftCases]: draftCases,
      [WS_METHODS.projectsSkillEvalsStart]: start,
      [WS_METHODS.projectsSkillEvalsCancel]: cancel,
      [WS_METHODS.subscribeSkillEvalRuns]: subscribe,
    };
  }),
);

/** The handlers with the store and tracker they share; built once per server. */
export const layerRpcHandlers = layerHandlers.pipe(
  Layer.provide(layerTracker.pipe(Layer.provideMerge(SkillEvalStore.layer))),
);
