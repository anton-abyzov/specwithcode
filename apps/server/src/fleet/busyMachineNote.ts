import type {
  OrchestratorMcpMachineLoad,
  ProjectWorkspaceSettings,
} from "@specweave-studio/contracts";
import { isPersonalAssistantProject } from "@specweave-studio/shared/personalAssistant";
import * as Effect from "effect/Effect";

import { projectKeepsConversationsNarrow } from "../project/assistantNarrowMode.ts";


/** Grant states in which this machine may start a worker on the other one. */
const ALLOWS_WORKERS = new Set(["ready", "grant_expiring"]);
/** At most this many free machines are named, so the note stays one line. */
const MAX_NAMED = 4;

export interface BusyMachineNoteInput {
  readonly label: string;
  readonly busyReasons: ReadonlyArray<string>;
  /** Machines that allow workers from here and whose recent load reading is free. */
  readonly free: ReadonlyArray<string>;
}

/** The sentence an agent reads when work just started on a busy machine. */
export const formatBusyMachineNote = (input: BusyMachineNoteInput): string => {
  const free = input.free.slice(0, MAX_NAMED);
  const where =
    free.length > 0
      ? `Free now, with this project and allowing workers from here: ${free.join(", ")}.`
      : "studio_machine_list shows which machines allow workers, have this project and are free.";
  return `${input.label} is busy (${input.busyReasons.join(", ")}). ${where} Start further work that needs only what is pushed on a free machine with studio_thread_launch {machine}; work that needs this checkout's unpushed or uncommitted changes stays here.`;
};

/** The machines that hold a copy of this project, or none known. */
export const projectHolders = (
  settings: Pick<ProjectWorkspaceSettings, "logicalProject"> | null | undefined,
): ReadonlySet<string> =>
  new Set((settings?.logicalProject?.members ?? []).map((member) => member.environmentId));

/**
 * Whether a project's threads may be told to start work on another machine:
 * not a personal assistant's project, whose work stays on its machine, and not
 * one that keeps its conversations narrow, whose workers start no threads.
 */
export const projectMayMoveWork = (
  project: Parameters<typeof projectKeepsConversationsNarrow>[0] &
    Parameters<typeof isPersonalAssistantProject>[0],
): boolean =>
  project != null &&
  !isPersonalAssistantProject(project) &&
  !projectKeepsConversationsNarrow(project);

/**
 * What the note reads from the fleet service. Stated here, not imported: this
 * module stays a leaf, so the tools that use it gain no path into the fleet's
 * service graph.
 */
export interface BusyNoteSource {
  readonly localMachineFacts?:
    | Effect.Effect<{ readonly load?: OrchestratorMcpMachineLoad | undefined }>
    | undefined;
  readonly cachedMachineFacts?:
    | Effect.Effect<
        ReadonlyMap<string, { readonly load?: OrchestratorMcpMachineLoad | undefined }>
      >
    | undefined;
  readonly listMachines: (input: {
    readonly projectId: undefined;
    readonly probe: boolean;
  }) => Effect.Effect<
    {
      readonly local: { readonly label: string };
      readonly machines: ReadonlyArray<{
        readonly label: string;
        readonly status: string;
        readonly environmentId: string;
      }>;
    },
    unknown
  >;
}

/**
 * Says that this machine is busy and names the free machines, for the result
 * of a launch that ran here. Reads this machine's own load sample and only
 * what earlier probes left in memory: it never asks another machine, so it
 * costs a launch nothing. Absent while this machine is not busy. Only a
 * machine in `holders` (it has this project) is named, because a launch to a
 * named machine is refused there, never moved, when the project is missing.
 */
export const busyMachineNote = (
  remote: BusyNoteSource,
  holders: ReadonlySet<string>,
  /** Labels of machines this launch just tried and could not use. */
  unusable: ReadonlyArray<string> = [],
): Effect.Effect<string | undefined> =>
  Effect.gen(function* () {
    if (remote.localMachineFacts === undefined) return undefined;
    const load = (yield* remote.localMachineFacts).load;
    if (load?.busy !== true || load.busyReasons.length === 0) return undefined;
    const listed = yield* remote.listMachines({ projectId: undefined, probe: false });
    // A machine with no other machine to move work to has nothing to act on.
    if (listed.machines.length === 0) return undefined;
    const cached =
      remote.cachedMachineFacts === undefined
        ? new Map<string, { readonly load?: OrchestratorMcpMachineLoad | undefined }>()
        : yield* remote.cachedMachineFacts;
    const free = listed.machines
      .filter(
        (machine) =>
          ALLOWS_WORKERS.has(machine.status) &&
          holders.has(machine.environmentId) &&
          !unusable.includes(machine.label) &&
          cached.get(machine.environmentId)?.load?.busy === false,
      )
      .map((machine) => machine.label);
    return formatBusyMachineNote({
      label: listed.local.label,
      busyReasons: load.busyReasons,
      free,
    });
  }).pipe(Effect.catchCause(() => Effect.succeed(undefined)));
