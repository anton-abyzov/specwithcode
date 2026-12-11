import type { ProjectId } from "@specweave-studio/contracts";
import * as Effect from "effect/Effect";

import * as RemoteWorkers from "./RemoteWorkers.ts";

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
      ? `Free now and allowing workers from here: ${free.join(", ")}.`
      : "studio_machine_list shows which machines allow workers and are free.";
  return `${input.label} is busy (${input.busyReasons.join(", ")}). ${where} Start further work that needs only what is pushed on a free machine with studio_thread_launch {machine}; work that needs this checkout's unpushed or uncommitted changes stays here.`;
};

/**
 * Says that this machine is busy and names the free machines, for the result
 * of a launch that ran here. Reads this machine's own load sample and only
 * what earlier probes left in memory: it never asks another machine, so it
 * costs a launch nothing. Absent while this machine is not busy.
 */
export const busyMachineNote = Effect.fn("fleet.busyMachineNote")(function* (
  projectId: ProjectId | undefined,
) {
  const remote = yield* RemoteWorkers.RemoteWorkers;
  if (remote.localMachineFacts === undefined) return undefined;
  const load = (yield* remote.localMachineFacts).load;
  if (load?.busy !== true || load.busyReasons.length === 0) return undefined;
  const listed = yield* remote.listMachines({ projectId, probe: false }).pipe(Effect.option);
  if (listed._tag === "None") return undefined;
  const cached =
    remote.cachedMachineFacts === undefined
      ? new Map<string, RemoteWorkers.CachedMachineFacts>()
      : yield* remote.cachedMachineFacts;
  const free = listed.value.machines
    .filter(
      (machine) =>
        ALLOWS_WORKERS.has(machine.status) &&
        cached.get(machine.environmentId)?.load?.busy === false,
    )
    .map((machine) => machine.label);
  // A machine with no other machine to move work to has nothing to act on.
  if (listed.value.machines.length === 0) return undefined;
  return formatBusyMachineNote({
    label: listed.value.local.label,
    busyReasons: load.busyReasons,
    free,
  });
});
