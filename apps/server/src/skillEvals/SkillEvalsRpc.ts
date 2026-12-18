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

const fromReadError = (error: ProjectSkillsReadError) =>
  new SkillEvalsError({ reason: error.reason, cause: error });

/**
 * Whether an instance can run the arms: Claude only in v1, enabled, signed in
 * to a subscription (no API key, no cloud provider) and offering the model.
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
  if (snapshot.auth.apiKeyBilling === true || snapshot.auth.vertexTarget !== undefined) {
    return {
      ok: false,
      refusal: {
        reason: "per_token_source",
        detail: "This instance bills per token. Evals run on a Claude subscription only.",
      },
    };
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

/**
 * A holdout run as the client sees it: totals only (AC-07). Each cell keeps
 * its arm, repeat and outcome so progress can stream, but its case id is
 * replaced by an opaque `holdout-N`, so no client can tell which holdout case
 * passed or failed. Dev runs pass through unchanged.
 */
export function redactHoldoutRun(run: SkillEvalRun): SkillEvalRun {
  if (run.config.stage !== "holdout") return run;
  const opaque = new Map<string, string>();
  const cells = run.cells.map((cell) => {
    let caseId = opaque.get(cell.caseId);
    if (caseId === undefined) {
      caseId = `holdout-${opaque.size + 1}`;
      opaque.set(cell.caseId, caseId);
    }
    const { detail: _detail, ...rest } = cell;
    return { ...rest, caseId };
  });
  return {
    ...run,
    cells,
    summary: run.summary === null ? null : { ...run.summary, cases: [] },
  };
}

/** Runs from memory (fresher) over runs from disk, newest first. */
export function mergeRuns(
  live: ReadonlyArray<SkillEvalRun>,
  stored: ReadonlyArray<SkillEvalRun>,
  limit = SkillEvalStore.SKILL_EVAL_RUNS_LISTED,
): ReadonlyArray<SkillEvalRun> {
  const byId = new Map<string, SkillEvalRun>();
  // A run on disk that says running but is not live here stopped with the server.
  for (const run of stored)
    byId.set(run.runId, run.status === "running" ? { ...run, status: "failed" } : run);
  for (const run of live) byId.set(run.runId, run);
  return [...byId.values()]
    .sort((a, b) => (a.startedAt < b.startedAt ? 1 : a.startedAt > b.startedAt ? -1 : 0))
    .slice(0, limit)
    .map(redactHoldoutRun);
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
        const { location, skillMdPath } = yield* locate(input);
        const loaded = yield* store.loadCases(location);
        const skillMarkdown = yield* fs
          .readFileString(skillMdPath)
          .pipe(Effect.mapError((cause) => new SkillEvalsError({ reason: "read_failed", cause })));
        // The drafter sees only the brief; a neutral empty folder keeps the project out of reach.
        const cwd = yield* fs
          .makeTempDirectoryScoped({ prefix: "persi-skill-eval-draft-" })
          .pipe(Effect.mapError((cause) => new SkillEvalsError({ reason: "unavailable", cause })));
        const drafted: SkillEvalCase[] = [];
        while (drafted.length < input.count) {
          const batch = yield* draftEvalCases({
            cwd,
            skillName: location.skillName,
            skillMarkdown,
            existingCases: [...loaded.caseSet.cases, ...drafted],
            count: Math.min(MAX_DRAFT_COUNT, input.count - drafted.length),
            modelSelection: input.modelSelection,
          });
          drafted.push(...batch);
          if (batch.length === 0) break;
        }
        return { cases: drafted };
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
        Stream.map((event) => ({ ...event, run: redactHoldoutRun(event.run) })),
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
