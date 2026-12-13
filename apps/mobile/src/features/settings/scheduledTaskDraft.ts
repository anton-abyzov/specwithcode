import {
  projectPickerMembers,
  type ScratchRootLookup,
} from "@specweave-studio/client-runtime/state/project-picker";
import type { EnvironmentProject } from "@specweave-studio/client-runtime/state/shell";
import type { EnvironmentId } from "@specweave-studio/contracts";
import type {
  ModelSelection,
  ServerConfig,
  ProjectId,
  RuntimeMode,
  ScheduledTask,
  ScheduledTaskUpsertSchedule,
  ScheduledTaskWebhookGithubGuard,
  ScheduledTaskWebhookSignature,
} from "@specweave-studio/contracts";

import { DEFAULT_SERVER_SETTINGS } from "@specweave-studio/contracts";
import { parseMaxDeliveryAge } from "@specweave-studio/client-runtime/scheduled-task-webhook";
import {
  resolveProjectSettings,
  type LegacyProjectSettingsFields,
} from "@specweave-studio/shared/projectSettings";
import {
  buildModelOptions,
  resolveDefaultableModelSelection,
  resolveNewTaskModelSelection,
} from "../../lib/modelOptions";

/** A scoped routine retains that context until a deliberate project replacement. */
export function scheduledTaskProjectForScope(
  projects: readonly EnvironmentProject[],
  environmentId: EnvironmentId,
  scope:
    | {
        readonly members: readonly {
          readonly project: Pick<EnvironmentProject, "environmentId" | "id">;
        }[];
      }
    | null
    | undefined,
  scratchRootFor: ScratchRootLookup,
): EnvironmentProject | null {
  if (scope === undefined) return null;
  const catalog = projects.filter((project) => project.environmentId === environmentId);
  const eligible = projectPickerMembers(catalog, scratchRootFor, "any");
  if (scope === null) return eligible[0] ?? null;
  const inScope = (project: EnvironmentProject) =>
    scope.members.some(
      (member) =>
        member.project.environmentId === environmentId && member.project.id === project.id,
    );
  return eligible.find(inScope) ?? catalog.find(inScope) ?? null;
}

export function scheduledTaskDefaultModel(
  config: ServerConfig | null,
  project: (LegacyProjectSettingsFields & { readonly id: ProjectId }) | null,
): ModelSelection | null {
  const settings = config?.settings ?? DEFAULT_SERVER_SETTINGS;
  const configured = resolveProjectSettings(settings, project?.id ?? null, project).settings
    .defaultModelSelection;
  const projectDefaultSelection =
    resolveDefaultableModelSelection(config, configured) ??
    resolveDefaultableModelSelection(config, settings.defaultModelSelection);
  return resolveNewTaskModelSelection({
    draftSelection: null,
    projectDefaultSelection,
    stickySelection: null,
    modelOptions: buildModelOptions(config, projectDefaultSelection),
  });
}

export type ScheduleDraft = {
  /** "kept": a cadence mobile does not edit (manual, monthly, once), saved back unchanged. */
  readonly mode: "fixed_time" | "interval" | "webhook" | "kept";
  readonly timeOfDay: string;
  readonly weekdays: ReadonlyArray<number>;
  readonly intervalMinutes: string;
  /** A webhook signature check configured elsewhere; mobile keeps it but does not edit it. */
  readonly signature: ScheduledTaskWebhookSignature | null;
  /** Minutes as typed; empty runs every held request regardless of age. */
  readonly maxDeliveryAgeMinutes: string;
  /** A GitHub guard configured elsewhere; mobile keeps it so a save never drops it. */
  readonly github?: ScheduledTaskWebhookGithubGuard | null;
  readonly kept: Extract<
    ScheduledTaskUpsertSchedule,
    { type: "manual" | "monthly" | "once" }
  > | null;
};

export const DEFAULT_SCHEDULE: ScheduleDraft = {
  mode: "fixed_time",
  timeOfDay: "09:00",
  weekdays: [1, 2, 3, 4, 5],
  intervalMinutes: "15",
  signature: null,
  maxDeliveryAgeMinutes: "",
  kept: null,
};

export function scheduleDraftForTask(task: Pick<ScheduledTask, "schedule">): ScheduleDraft {
  switch (task.schedule.type) {
    case "fixed_time":
      return {
        ...DEFAULT_SCHEDULE,
        timeOfDay: task.schedule.timeOfDay,
        weekdays: task.schedule.weekdays?.length
          ? [...new Set(task.schedule.weekdays)].sort((a, b) => a - b)
          : [0, 1, 2, 3, 4, 5, 6],
      };
    case "interval":
      return {
        ...DEFAULT_SCHEDULE,
        mode: "interval",
        intervalMinutes: String(Math.max(1, task.schedule.everyMs / 60_000)),
      };
    case "webhook":
      return {
        ...DEFAULT_SCHEDULE,
        mode: "webhook",
        signature: task.schedule.signature,
        github: task.schedule.github ?? null,
        maxDeliveryAgeMinutes:
          task.schedule.maxDeliveryAgeMinutes == null
            ? ""
            : String(task.schedule.maxDeliveryAgeMinutes),
      };
    case "manual":
    case "monthly":
    case "once":
      return { ...DEFAULT_SCHEDULE, mode: "kept", kept: task.schedule };
  }
}

export function scheduleFromDraft(draft: ScheduleDraft): ScheduledTaskUpsertSchedule | null {
  if (draft.mode === "kept") return draft.kept;
  if (draft.mode === "webhook") {
    const maxDeliveryAgeMinutes = parseMaxDeliveryAge(draft.maxDeliveryAgeMinutes);
    if (maxDeliveryAgeMinutes === undefined) return null;
    // No secret is sent, so the server keeps the stored one.
    return {
      type: "webhook",
      signature:
        draft.signature === null
          ? null
          : {
              header: draft.signature.header,
              encoding: draft.signature.encoding,
              prefix: draft.signature.prefix,
            },
      maxDeliveryAgeMinutes,
      ...(draft.github == null ? {} : { github: draft.github }),
    };
  }
  if (draft.mode === "interval") {
    const minutes = Number(draft.intervalMinutes);
    // Undo floating-point noise from displaying existing millisecond intervals as minutes.
    const everyMs = Math.round(minutes * 60_000);
    return minutes >= 1 && Number.isSafeInteger(everyMs) ? { type: "interval", everyMs } : null;
  }
  const weekdays = [...new Set(draft.weekdays)].sort((a, b) => a - b);
  if (
    !/^([01]?\d|2[0-3]):[0-5]\d$/.test(draft.timeOfDay) ||
    weekdays.length === 0 ||
    weekdays.some((day) => !Number.isInteger(day) || day < 0 || day > 6)
  ) {
    return null;
  }
  return {
    type: "fixed_time",
    timeOfDay: draft.timeOfDay,
    ...(weekdays.length === 7 ? {} : { weekdays }),
  };
}

type Workspace = "worktree" | "root" | "existing_worktree";
/**
 * What a change to a routine says it was made on: the revision and the
 * definition its row showed. A routine another machine runs is changed there,
 * and only on the definition named. Read from the row acted on, or from the
 * task a form kept when it opened, never from a later list.
 */
export function routineSeen(task: Pick<ScheduledTask, "revision" | "definitionHash"> | null): {
  readonly expectedRevision?: number;
  readonly expectedDefinition?: string;
} {
  // Only a routine another machine runs shows a definition; one this machine
  // runs is changed as before, whatever the list said of it since.
  if (task === null || task.definitionHash === undefined) return {};
  return {
    ...(task.revision === undefined ? {} : { expectedRevision: task.revision }),
    expectedDefinition: task.definitionHash,
  };
}

/** What the row's switch sends: the routine turned the other way, on what the row showed. */
export function routineToggleInput(
  task: Pick<ScheduledTask, "id" | "enabled" | "revision" | "definitionHash">,
) {
  return { id: task.id, enabled: !task.enabled, ...routineSeen(task) };
}

/** What the row's delete sends: the routine, as the row showed it. */
export function routineDeleteInput(
  task: Pick<ScheduledTask, "id" | "revision" | "definitionHash">,
) {
  return { id: task.id, ...routineSeen(task) };
}

export type ScheduledTaskDraft = {
  readonly task: ScheduledTask | null;
  readonly title: string;
  readonly prompt: string;
  readonly projectId: ProjectId | null;
  readonly modelSelection: ModelSelection | null;
  readonly modelSelectionIsExplicit: boolean;
  readonly schedule: ScheduleDraft;
  readonly workspace: Workspace;
  readonly baseRef: string;
  readonly checkoutPath: string;
  readonly enabled: boolean;
  readonly startFromOrigin: boolean;
  readonly runtimeMode: RuntimeMode;
};

function draftSignature(draft: ScheduledTaskDraft): string {
  return JSON.stringify([
    draft.title,
    draft.prompt,
    draft.projectId,
    draft.modelSelection?.instanceId,
    draft.modelSelection?.model,
    [...(draft.modelSelection?.options ?? [])]
      .sort((a, b) => a.id.localeCompare(b.id))
      .map((option) => [option.id, option.value]),
    draft.schedule.mode,
    draft.schedule.timeOfDay,
    [...draft.schedule.weekdays].sort((a, b) => a - b),
    draft.schedule.intervalMinutes,
    draft.schedule.maxDeliveryAgeMinutes,
    draft.workspace,
    draft.baseRef,
    draft.checkoutPath,
    draft.enabled,
    draft.startFromOrigin,
    draft.runtimeMode,
  ]);
}

export function hasScheduledTaskDraftChanges(
  initial: ScheduledTaskDraft,
  current: ScheduledTaskDraft,
): boolean {
  return draftSignature(initial) !== draftSignature(current);
}

export function createDraft(
  projectId: ProjectId | null,
  modelSelection: ModelSelection | null,
): ScheduledTaskDraft {
  return {
    task: null,
    title: "",
    prompt: "",
    projectId,
    modelSelection,
    modelSelectionIsExplicit: false,
    schedule: DEFAULT_SCHEDULE,
    // The project folder, as a new thread starts; worktree stays a choice.
    workspace: "root",
    baseRef: "main",
    checkoutPath: "",
    enabled: true,
    startFromOrigin: true,
    runtimeMode: "full-access",
  };
}

export function editDraft(task: ScheduledTask): ScheduledTaskDraft {
  return {
    task,
    title: task.title,
    prompt: task.prompt,
    projectId: task.projectId,
    modelSelection: task.modelSelection,
    modelSelectionIsExplicit: true,
    schedule: scheduleDraftForTask(task),
    workspace: task.workspaceStrategy.type,
    baseRef: task.workspaceStrategy.type === "worktree" ? task.workspaceStrategy.baseRef : "main",
    checkoutPath:
      task.workspaceStrategy.type === "existing_worktree"
        ? task.workspaceStrategy.worktreePath
        : "",
    enabled: task.enabled,
    startFromOrigin:
      task.workspaceStrategy.type === "worktree"
        ? (task.workspaceStrategy.startFromOrigin ?? false)
        : true,
    runtimeMode: task.runtimeMode,
  };
}
