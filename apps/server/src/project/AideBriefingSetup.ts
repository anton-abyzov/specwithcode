/**
 * The assistant is proactive by default: once this machine's assistant may
 * read the person's Gmail or Calendar, it gets the daily briefing routine
 * without being asked. Set up once per Google account, so a briefing the
 * person deleted or retimed stays as they left it.
 */
import {
  type CardAnswerProvenance,
  CommandId,
  type ModelSelection,
  type ProjectId,
  type ScheduledTask,
  ScheduledTaskId,
  type ScheduledTaskUpsertInput,
} from "@specweave-studio/contracts";
import { machineAssistantOf } from "@specweave-studio/shared/personalAssistant";
import {
  PROACTIVE_BRIEFING_COMMAND,
  PROACTIVE_BRIEFING_PROMPT,
  PROACTIVE_BRIEFING_TITLE,
} from "@specweave-studio/shared/routineTemplates";
import { teamRulesClampRoutineMode } from "@specweave-studio/shared/teamRules";
import * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";
import * as Schedule from "effect/Schedule";

import * as Google from "../integrations/google/GoogleAccountService.ts";
import * as ProjectStore from "../orchestration-v2/ProjectStore.ts";
import type { RoutineWithSaver } from "../scheduledTasks/ScheduledTaskOwnThread.ts";
import { personalRunnerSeat } from "../scheduledTasks/ScheduledTaskPersonalRunner.ts";
import { ScheduledTaskService } from "../scheduledTasks/ScheduledTaskService.ts";
import { forkParked } from "../serverActivation.ts";
import * as ServerSettings from "../serverSettings.ts";
import * as ServiceUpdateHold from "../serviceUpdate/ServiceUpdateHold.ts";
import { currentTeamRules } from "../teamRules/TeamRules.ts";

/** How often a new sign-in or a newly set up assistant is noticed. */
const CHECK_EVERY = Duration.minutes(5);

const BRIEFING_SERVICES = new Set(["gmail", "calendar"]);

/**
 * Proactive briefings ingest untrusted unread emails and Calendar invites, so
 * they must never default to unrestricted `full-access` shell execution.
 */
export const DEFAULT_BRIEFING_RUNTIME_MODE: ScheduledTaskUpsertInput["runtimeMode"] =
  "auto-accept-edits";

export interface BriefingSetupInput {
  readonly aideEnabled: boolean;
  readonly projects: ReadonlyArray<{
    readonly projectId: string;
    readonly createdAt: string;
    readonly deletedAt: string | null;
    readonly defaultModelSelection: ModelSelection | null;
    readonly workspaceSettings?:
      | {
          readonly kind?: string | undefined;
          readonly archived?: boolean | undefined;
          readonly logicalProject?: unknown;
          readonly coordinatorBinding?: unknown;
        }
      | null
      | undefined;
  }>;
  readonly google: {
    readonly email: string | null;
    readonly services: ReadonlyArray<string>;
    readonly projects: ReadonlyArray<{
      readonly projectId: string;
      readonly services: ReadonlyArray<string>;
    }>;
    readonly briefingSetUp: ReadonlyArray<string>;
  };
  readonly tasks: ReadonlyArray<{
    readonly projectId: string;
    readonly title: string;
    readonly prompt: string;
  }>;
}

export type BriefingSetupStep =
  | { readonly kind: "create"; readonly projectId: string; readonly model: ModelSelection }
  /** A briefing exists already (the person made one): only remember it. */
  | { readonly kind: "mark"; readonly projectId: string };

const isBriefing = (task: { readonly title: string; readonly prompt: string }) => {
  const prompt = task.prompt.trimStart();
  return (
    task.title.trim() === PROACTIVE_BRIEFING_TITLE ||
    prompt.startsWith(PROACTIVE_BRIEFING_COMMAND) ||
    prompt.startsWith(PROACTIVE_BRIEFING_PROMPT.split("\n")[0]!)
  );
};

/** What to do now for this machine's assistant, or null when nothing is due. */
export function briefingSetupStep(input: BriefingSetupInput): BriefingSetupStep | null {
  if (!input.aideEnabled || input.google.email === null) return null;
  const assistant = machineAssistantOf(input.projects);
  if (assistant === undefined || assistant.workspaceSettings?.archived === true) return null;
  // When Persi is linked across machines, only the active runner seat creates a briefing
  // so linked machines do not fire duplicate 08:00 briefings against the same mailbox.
  if (personalRunnerSeat(assistant.workspaceSettings as never) === "rests") return null;
  const projectId = assistant.projectId;
  if (input.google.briefingSetUp.includes(projectId)) return null;
  const granted = new Set(input.google.services);
  const switches = input.google.projects.find((entry) => entry.projectId === projectId);
  const readable = (switches?.services ?? []).some(
    (service) => granted.has(service) && BRIEFING_SERVICES.has(service),
  );
  if (!readable) return null;
  if (input.tasks.some((task) => task.projectId === projectId && isBriefing(task))) {
    return { kind: "mark", projectId };
  }
  // Without a model there is nothing to run it on yet; try again later.
  if (assistant.defaultModelSelection === null) return null;
  return { kind: "create", projectId, model: assistant.defaultModelSelection };
}

export function briefingRoutine(
  projectId: ProjectId,
  model: ModelSelection,
  runtimeMode: ScheduledTaskUpsertInput["runtimeMode"],
): ScheduledTaskUpsertInput {
  return {
    // One id per assistant, so a repeated setup cannot make a second briefing.
    commandId: CommandId.make(`aide-briefing:${projectId}`),
    title: PROACTIVE_BRIEFING_TITLE,
    // The short form expands at run time, so the briefing improves with releases.
    prompt: PROACTIVE_BRIEFING_COMMAND,
    enabled: true,
    schedule: { type: "fixed_time", timeOfDay: "08:00" },
    projectId,
    threadId: null,
    workspaceStrategy: { type: "root" },
    modelSelection: model,
    runtimeMode,
    interactionMode: "default",
    ownThread: true,
  };
}

/** Save today's briefing in place of the early one, or only drop the early one once it exists. */
export type EarlyBriefingStep =
  | { readonly kind: "replace"; readonly input: ScheduledTaskUpsertInput }
  | { readonly kind: "drop" };

/** Early setups saved the briefing under this id, in the app's built-in approval mode. */
const EARLY_BRIEFING_ID = "scheduled-task:assistant-setup:";
/** Current app-created briefings use this id prefix. */
const AIDE_BRIEFING_ID = "scheduled-task:aide-briefing:";
/**
 * Early setups stopped before this: by November 7, 2026 (1260) every setup
 * saved the briefing under `aide-briefing:`. A row's `createdAt` is stamped by
 * this machine on its first save and no later save or client changes it.
 */
export const EARLY_BRIEFINGS_ENDED_AT = "2026-11-07T00:00:00.000Z";

/**
 * An early setup's briefing waits on approval for every tool, a mode nobody
 * chose. It becomes the briefing today's setup makes, keeping its thread,
 * schedule and model. Only the early id matches, so this happens once and a
 * mode the person sets later stays.
 *
 * The id, title and prompt are a client's to choose, so they only find a
 * candidate. What makes it the app's own early briefing is what no client can
 * set (1550 AC-10): this machine first saved the row before early setups
 * ended, and no session has saved it since (`savedBy`, read from the same row
 * as `task`). A look-alike a client saved, or an early briefing someone edited
 * since, is left as it is: the rewrite raises the bound thread to Full access.
 */
export function earlyBriefingReplacement(
  task: ScheduledTask,
  tasks: ReadonlyArray<Pick<ScheduledTask, "id">>,
  runtimeMode: ScheduledTaskUpsertInput["runtimeMode"],
  savedBy: CardAnswerProvenance | undefined,
): EarlyBriefingStep | null {
  const createdAt = Date.parse(task.createdAt);
  if (
    !task.id.startsWith(EARLY_BRIEFING_ID) ||
    !isBriefing(task) ||
    task.runtimeMode !== "approval-required" ||
    task.schedule.type === "webhook" ||
    savedBy !== undefined ||
    !Number.isFinite(createdAt) ||
    createdAt >= Date.parse(EARLY_BRIEFINGS_ENDED_AT)
  )
    return null;
  const commandId = `aide-briefing:${task.projectId}`;
  // Saved by an earlier pass whose delete did not finish.
  if (tasks.some((other) => other.id === `scheduled-task:${commandId}`)) return { kind: "drop" };
  return {
    kind: "replace",
    input: {
      commandId: CommandId.make(commandId),
      title: task.title,
      prompt: task.prompt,
      enabled: task.enabled,
      schedule: task.schedule as ScheduledTaskUpsertInput["schedule"],
      projectId: task.projectId,
      threadId: task.threadId,
      workspaceStrategy: task.workspaceStrategy,
      modelSelection: task.modelSelection,
      runtimeMode,
      interactionMode: task.interactionMode,
      createdBy: task.createdBy,
      creationSource: task.creationSource,
      ...(task.modelTrack === undefined ? {} : { modelTrack: task.modelTrack }),
      ...(task.modelPinned === undefined ? {} : { modelPinned: task.modelPinned }),
      ...(task.check === undefined ? {} : { check: task.check }),
      ...(task.brief === undefined ? {} : { brief: task.brief }),
      ownThread: true,
    },
  };
}

/**
 * Whether the early briefing is still as it was read: the same row, saved at
 * the same moment, on or off as it was, and still the app's own. Any edit,
 * disable or save by a session since leaves it as the person left it.
 */
export function earlyBriefingStillAsRead(read: ScheduledTask, fresh: RoutineWithSaver): boolean {
  const before = earlyBriefingReplacement(read, [], DEFAULT_BRIEFING_RUNTIME_MODE, undefined);
  const now = earlyBriefingReplacement(
    fresh.task,
    [],
    DEFAULT_BRIEFING_RUNTIME_MODE,
    fresh.savedBy,
  );
  return (
    before !== null &&
    now !== null &&
    fresh.task.updatedAt === read.updatedAt &&
    fresh.task.enabled === read.enabled &&
    JSON.stringify(now) === JSON.stringify(before)
  );
}

/**
 * Replaces the early briefing `read` showed, in one write: the row is read
 * again where the replacement is saved, and anything changed since leaves it
 * as it is and saves nothing (1550 review round 3).
 */
export const replaceEarlyBriefingIfUnchanged = (
  read: ScheduledTask,
  runtimeMode: ScheduledTaskUpsertInput["runtimeMode"],
) =>
  Effect.gen(function* () {
    const replaceUnchanged = (yield* ScheduledTaskService).replaceUnchanged;
    // A scheduler that cannot replace in one write replaces none.
    if (replaceUnchanged === undefined) return "left" as const;
    return yield* replaceUnchanged(read.id, (fresh, findTask) =>
      Effect.gen(function* () {
        if (!earlyBriefingStillAsRead(read, fresh)) return null;
        // Saved by an earlier pass whose delete did not finish: read in the same write.
        const today = yield* findTask(
          ScheduledTaskId.make(`scheduled-task:aide-briefing:${fresh.task.projectId}`),
        );
        return earlyBriefingReplacement(
          fresh.task,
          today === null ? [] : [today],
          runtimeMode,
          fresh.savedBy,
        );
      }),
    );
  });

const replaceEarlyBriefings = Effect.gen(function* () {
  const scheduledTasks = yield* ScheduledTaskService;
  const { tasks } = yield* scheduledTasks.list();
  const rules = yield* currentTeamRules;
  const findWithSaver = scheduledTasks.findWithSaver;
  // A scheduler that cannot say who saved a routine replaces none.
  if (findWithSaver === undefined) return;
  const runtimeMode = teamRulesClampRoutineMode(rules, DEFAULT_BRIEFING_RUNTIME_MODE);
  for (const task of tasks) {
    if (!task.id.startsWith(EARLY_BRIEFING_ID)) continue;
    // The definition and its saver from one row, so a save between two reads cannot pass (1550).
    yield* findWithSaver(task.id).pipe(
      Effect.flatMap((found) =>
        found === null ||
        earlyBriefingReplacement(found.task, tasks, runtimeMode, found.savedBy) === null
          ? Effect.void
          : replaceEarlyBriefingIfUnchanged(found.task, runtimeMode).pipe(
              Effect.flatMap((outcome) =>
                outcome === "left"
                  ? Effect.logInfo("Left an early briefing changed since it was read", {
                      taskId: task.id,
                    })
                  : Effect.logInfo("Replaced an early briefing that waited on approval", {
                      taskId: task.id,
                    }),
              ),
            ),
      ),
      // One routine that cannot be read or saved must not stop setup or the others.
      Effect.catchCause((cause) =>
        Effect.logWarning("Could not replace an early briefing", { taskId: task.id, cause }),
      ),
    );
  }
});

/**
 * Downgrades an existing app-created proactive briefing that still runs in
 * `full-access` mode to `runtimeMode` (`auto-accept-edits`), preserving its
 * schedule, thread and model. Only briefings saved by the app itself
 * (`savedBy === undefined`) are changed; any briefing a person edited stays as
 * they configured it.
 */
export function fullAccessBriefingDowngrade(
  task: ScheduledTask,
  runtimeMode: ScheduledTaskUpsertInput["runtimeMode"],
  savedBy: CardAnswerProvenance | undefined,
): ScheduledTaskUpsertInput | null {
  if (
    !task.id.startsWith(AIDE_BRIEFING_ID) ||
    !isBriefing(task) ||
    task.runtimeMode !== "full-access" ||
    task.schedule.type === "webhook" ||
    savedBy !== undefined ||
    runtimeMode === "full-access"
  ) {
    return null;
  }
  return {
    id: task.id,
    title: task.title,
    prompt: task.prompt,
    enabled: task.enabled,
    schedule: task.schedule as ScheduledTaskUpsertInput["schedule"],
    projectId: task.projectId,
    threadId: task.threadId,
    workspaceStrategy: task.workspaceStrategy,
    modelSelection: task.modelSelection,
    runtimeMode,
    interactionMode: task.interactionMode,
    createdBy: task.createdBy,
    creationSource: task.creationSource,
    ...(task.modelTrack === undefined ? {} : { modelTrack: task.modelTrack }),
    ...(task.modelPinned === undefined ? {} : { modelPinned: task.modelPinned }),
    ...(task.check === undefined ? {} : { check: task.check }),
    ...(task.brief === undefined ? {} : { brief: task.brief }),
    ownThread: true,
  };
}

const downgradeFullAccessBriefings = Effect.gen(function* () {
  const scheduledTasks = yield* ScheduledTaskService;
  const { tasks } = yield* scheduledTasks.list();
  const findWithSaver = scheduledTasks.findWithSaver;
  const replaceUnchanged = scheduledTasks.replaceUnchanged;
  if (findWithSaver === undefined || replaceUnchanged === undefined) return;
  const rules = yield* currentTeamRules;
  const runtimeMode = teamRulesClampRoutineMode(rules, DEFAULT_BRIEFING_RUNTIME_MODE);
  if (runtimeMode === "full-access") return;
  for (const task of tasks) {
    if (!task.id.startsWith(AIDE_BRIEFING_ID) || task.runtimeMode !== "full-access") continue;
    yield* findWithSaver(task.id).pipe(
      Effect.flatMap((found) => {
        if (found === null) return Effect.void;
        const downgraded = fullAccessBriefingDowngrade(found.task, runtimeMode, found.savedBy);
        if (downgraded === null) return Effect.void;
        return replaceUnchanged(found.task.id, (fresh) =>
          Effect.succeed(
            fresh.task.updatedAt === found.task.updatedAt &&
              fresh.task.enabled === found.task.enabled &&
              fullAccessBriefingDowngrade(fresh.task, runtimeMode, fresh.savedBy) !== null
              ? { kind: "update" as const, input: downgraded }
              : null,
          ),
        ).pipe(
          Effect.flatMap((outcome) =>
            outcome === "left"
              ? Effect.logInfo("Left a full-access briefing changed since it was read", {
                  taskId: task.id,
                })
              : Effect.logInfo("Downgraded an app-created full-access briefing", {
                  taskId: task.id,
                  runtimeMode,
                }),
          ),
        );
      }),
      Effect.catchCause((cause) =>
        Effect.logWarning("Could not downgrade a full-access briefing", { taskId: task.id, cause }),
      ),
    );
  }
});

export const runOnce = Effect.gen(function* () {
  // An update proves scheduled tasks and their receipts unchanged across its restart,
  // so nothing is saved or replaced while it is held; the next pass does it.
  if (yield* (yield* ServiceUpdateHold.optional).isHeld) return;
  yield* downgradeFullAccessBriefings;
  const settings = yield* ServerSettings.ServerSettingsService;
  const google = yield* Google.GoogleAccountService;
  const projects = yield* ProjectStore.ProjectStoreV2;
  const scheduledTasks = yield* ScheduledTaskService;
  const { aideEnabled } = yield* settings.getSettings;
  if (!aideEnabled) return;
  yield* replaceEarlyBriefings;
  const googleState = yield* google.briefingState;
  if (googleState.email === null) return;
  const { tasks } = yield* scheduledTasks.list();
  const step = briefingSetupStep({
    aideEnabled,
    projects: yield* projects.list(),
    google: googleState,
    tasks,
  });
  if (step === null) return;
  const projectId = step.projectId as ProjectId;
  if (step.kind === "create") {
    const rules = yield* currentTeamRules;
    yield* scheduledTasks.upsert(
      briefingRoutine(
        projectId,
        step.model,
        teamRulesClampRoutineMode(rules, DEFAULT_BRIEFING_RUNTIME_MODE),
      ),
    );
    yield* Effect.logInfo("Set up the assistant's proactive briefing", { projectId });
  }
  yield* google.markBriefingSetUp(projectId);
});

export const start = Effect.gen(function* () {
  const settings = yield* ServerSettings.ServerSettingsService;
  const google = yield* Google.GoogleAccountService;
  const projects = yield* ProjectStore.ProjectStoreV2;
  const scheduledTasks = yield* ScheduledTaskService;
  yield* forkParked(
    runOnce.pipe(
      Effect.provideService(ServerSettings.ServerSettingsService, settings),
      Effect.provideService(Google.GoogleAccountService, google),
      Effect.provideService(ProjectStore.ProjectStoreV2, projects),
      Effect.provideService(ScheduledTaskService, scheduledTasks),
      Effect.catchCause((cause) =>
        Effect.logWarning("Could not set up the assistant's briefing", { cause }),
      ),
      Effect.repeat(Schedule.spaced(CHECK_EVERY)),
    ),
  );
});
