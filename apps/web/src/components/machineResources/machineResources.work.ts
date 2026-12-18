import type {
  MachineResourceOwner,
  MachineResourceProcess,
  MachineResourceProject,
  MachineResourceSnapshot,
  MachineResourceSummary,
  MachineResourceTotals,
} from "@specweave-studio/contracts";

import { formatCores, formatGigabytes, ownerLabel } from "./machineResources.logic";

/**
 * The work-first picture of a machine (1922): disk space beside CPU and memory, the busiest
 * projects, what Persi itself costs, and the single processes that use the most right now.
 * Pure, so every number on screen has a table test.
 */

const GIB = 1024 ** 3;

// ---------------------------------------------------------------------------
// Disk

export type DiskLevel = "ok" | "low" | "critical";

/** Low under 10% or 25 GB free; critical under 5% or 10 GB. Whichever comes first. */
export const DISK_LOW = { share: 0.1, bytes: 25 * GIB } as const;
export const DISK_CRITICAL = { share: 0.05, bytes: 10 * GIB } as const;

export interface DiskState {
  readonly level: DiskLevel;
  /** "372 GB free of 1.81 TB". */
  readonly caption: string;
  /** Share of the disk in use, 0 to 1, for the bar. */
  readonly usedShare: number;
  readonly percentUsed: number;
  /** Shown as warning text when space is low; null otherwise. */
  readonly warning: string | null;
  /** The whole reading in words, for the bar's accessible name. */
  readonly description: string;
}

/** "372 GB", "1.81 TB", "850 MB": the app's memory convention, 1 GB = 1024³ bytes. */
export function formatDiskBytes(bytes: number): string {
  const safe = Number.isFinite(bytes) && bytes > 0 ? bytes : 0;
  const gigabytes = safe / GIB;
  if (gigabytes >= 1000) return `${(gigabytes / 1024).toFixed(2)} TB`;
  if (gigabytes >= 100) return `${Math.round(gigabytes)} GB`;
  if (gigabytes >= 1) return `${gigabytes.toFixed(1)} GB`;
  return `${Math.round(safe / 1024 ** 2)} MB`;
}

/** Null when the machine sent no disk reading (an older server, or a failed read). */
export function diskState(totals: Pick<MachineResourceTotals, "disk">): DiskState | null {
  const disk = totals.disk;
  if (disk === undefined || !(disk.totalBytes > 0)) return null;
  const available = Math.min(disk.totalBytes, Math.max(0, disk.availableBytes));
  const freeShare = available / disk.totalBytes;
  const level: DiskLevel =
    freeShare < DISK_CRITICAL.share || available < DISK_CRITICAL.bytes
      ? "critical"
      : freeShare < DISK_LOW.share || available < DISK_LOW.bytes
        ? "low"
        : "ok";
  const caption = `${formatDiskBytes(available)} free of ${formatDiskBytes(disk.totalBytes)}`;
  const warning = level === "critical" ? "Almost full" : level === "low" ? "Running low" : null;
  return {
    level,
    caption,
    usedShare: 1 - freeShare,
    percentUsed: Math.round((1 - freeShare) * 100),
    warning,
    description: `Disk space: ${caption}, ${Math.round((1 - freeShare) * 100)}% used${warning === null ? "" : `. ${warning}`}`,
  };
}

// ---------------------------------------------------------------------------
// Projects and Persi's own cost

export interface ProjectRow {
  readonly key: string;
  readonly label: string;
  /** "4 threads · 2 working · 31 processes". */
  readonly detail: string;
  readonly working: boolean;
  readonly cpu: string;
  readonly memory: string;
  /** The figures behind the row, for its process list. */
  readonly project: MachineResourceProject;
}

const plural = (count: number, one: string, many: string) => `${count} ${count === 1 ? one : many}`;

/** The busiest projects for the popover; empty for a server that sends none. */
export function projectRows(
  summary: Pick<MachineResourceSummary, "topProjects">,
  limit = 3,
): ReadonlyArray<ProjectRow> {
  return (summary.topProjects ?? [])
    .filter((project) => project.cpuCores >= 0.005 || project.workingCount > 0)
    .slice(0, limit)
    .map((project: MachineResourceProject) => ({
      key: project.projectId,
      label: project.title.trim() === "" ? "Untitled project" : project.title.trim(),
      detail: [
        plural(project.threadCount, "thread", "threads"),
        project.workingCount > 0 ? `${project.workingCount} working` : "idle",
        plural(project.processCount, "process", "processes"),
      ].join(" · "),
      working: project.workingCount > 0,
      cpu: formatCores(project.cpuCores),
      memory: formatGigabytes(project.memoryBytes),
      project,
    }));
}

/** "Persi itself: 0.54 cores · 3.2 GB RAM": the app, its server, windows and monitor. */
export function persiOverhead(totals: Pick<MachineResourceTotals, "byKind">): string {
  const { cpuCores, memoryBytes } = totals.byKind.persi;
  return `Persi itself: ${formatCores(cpuCores)} · ${formatGigabytes(memoryBytes)} RAM`;
}

// ---------------------------------------------------------------------------
// Top consumers

export interface TopConsumer {
  readonly key: string;
  /** "node", or "Short-lived processes" for children that already finished. */
  readonly name: string;
  /** "runs tsc", "Agent session". */
  readonly detail: string | null;
  readonly ownerId: string;
  readonly ownerLabel: string;
  readonly projectTitle: string | null;
  readonly cpuCores: number;
  readonly memoryBytes: number;
  /** True for the finished-children line, which is not one live process. */
  readonly finished: boolean;
}

export const FINISHED_PROCESSES_NAME = "Short-lived processes";
export const FINISHED_PROCESSES_DETAIL = "already finished: compiler, test and shell workers";

/**
 * The single biggest users of CPU right now, across every owner: live processes plus, per
 * owner, the CPU of children that finished inside the sample. Nothing under 0.1 cores.
 */
export function topConsumers(
  snapshot: Pick<MachineResourceSnapshot, "owners" | "processes">,
  limit = 5,
  minCores = 0.1,
): ReadonlyArray<TopConsumer> {
  const owners = new Map(snapshot.owners.map((owner) => [owner.id, owner]));
  const row = (
    owner: MachineResourceOwner | undefined,
    ownerId: string,
    part: Pick<TopConsumer, "key" | "name" | "detail" | "cpuCores" | "memoryBytes" | "finished">,
  ): TopConsumer => ({
    ...part,
    ownerId,
    ownerLabel: owner === undefined ? "Unknown" : ownerLabel(owner),
    projectTitle: owner?.projectTitle?.trim() || null,
  });
  const rows: Array<TopConsumer> = [];
  for (const process of snapshot.processes) {
    if (process.cpuCores < minCores) continue;
    rows.push(
      row(owners.get(process.ownerId), process.ownerId, {
        key: `${process.pid}:${process.startTimeMs}`,
        name: process.name,
        detail: process.detail?.trim() || null,
        cpuCores: process.cpuCores,
        memoryBytes: process.memoryBytes,
        finished: false,
      }),
    );
  }
  for (const owner of snapshot.owners) {
    const finished = owner.finishedCpuCores ?? 0;
    if (finished < minCores) continue;
    rows.push(
      row(owner, owner.id, {
        key: `finished:${owner.id}`,
        name: FINISHED_PROCESSES_NAME,
        detail: FINISHED_PROCESSES_DETAIL,
        cpuCores: finished,
        memoryBytes: 0,
        finished: true,
      }),
    );
  }
  return rows
    .toSorted(
      (left, right) => right.cpuCores - left.cpuCores || right.memoryBytes - left.memoryBytes,
    )
    .slice(0, limit);
}

/** How much of an owner's CPU its listed processes do not show, when the server says. */
export function finishedCores(
  owner: Pick<MachineResourceOwner, "finishedCpuCores">,
  minCores = 0.01,
): number | null {
  const finished = owner.finishedCpuCores ?? 0;
  return finished >= minCores ? finished : null;
}

/** "tsc" for a `node` row that runs it; the plain name otherwise. For compact lists. */
export function processTitle(process: Pick<MachineResourceProcess, "name" | "detail">): string {
  const program = process.detail?.match(/^runs (.+)$/)?.[1];
  return program === undefined ? process.name : `${process.name} · ${program}`;
}

// ---------------------------------------------------------------------------
// Processes under a row of the popover

/** How many processes a row shows before "Show more". */
export const POPOVER_PROCESS_LIMIT = 4;

export interface ProcessLine {
  readonly key: string;
  /** "node · vitest", "Preview tab renderer". */
  readonly title: string;
  /** What it is or whose it is: "agent session", "Graphics", a thread's title. */
  readonly detail: string | null;
  /** "1.5 cores". */
  readonly cpu: string;
  /** "1.5 GB", or null for the short-lived row, which holds no memory any more. */
  readonly memory: string | null;
  readonly finished: boolean;
}

export interface ProcessList {
  /** False until the first full reading arrives. */
  readonly ready: boolean;
  /** Busiest first, cut to the limit unless everything is asked for. */
  readonly lines: ReadonlyArray<ProcessLine>;
  /** Listed processes beyond the limit: "Show 7 more". */
  readonly hidden: number;
  /** Processes the server did not list (it sends the 200 biggest of the machine). */
  readonly unlisted: number;
  /** Said above the list when the work is idle but its processes are not. */
  readonly note: string | null;
}

const LOADING: ProcessList = { ready: false, lines: [], hidden: 0, unlisted: 0, note: null };

const byUse = (
  left: Pick<MachineResourceProcess, "cpuCores" | "memoryBytes" | "pid">,
  right: Pick<MachineResourceProcess, "cpuCores" | "memoryBytes" | "pid">,
) => right.cpuCores - left.cpuCores || right.memoryBytes - left.memoryBytes || left.pid - right.pid;

function processLines(input: {
  readonly processes: ReadonlyArray<MachineResourceProcess>;
  readonly detailOf: (process: MachineResourceProcess) => string | null;
  readonly finished: number | null;
  readonly processCount: number;
  readonly note: string | null;
  readonly all: boolean;
}): ProcessList {
  const lines: Array<ProcessLine & { readonly cores: number }> = input.processes
    .toSorted(byUse)
    .map((process) => ({
      key: `${process.pid}:${process.startTimeMs}`,
      title: processTitle(process),
      detail: input.detailOf(process),
      cpu: formatCores(process.cpuCores),
      memory: formatGigabytes(process.memoryBytes),
      finished: false,
      cores: process.cpuCores,
    }));
  if (input.finished !== null) {
    const at = lines.findIndex((line) => line.cores < input.finished!);
    lines.splice(at < 0 ? lines.length : at, 0, {
      key: "finished",
      title: FINISHED_PROCESSES_NAME,
      detail: FINISHED_PROCESSES_DETAIL,
      cpu: formatCores(input.finished),
      memory: null,
      finished: true,
      cores: input.finished,
    });
  }
  const shown = input.all ? lines : lines.slice(0, POPOVER_PROCESS_LIMIT);
  return {
    ready: true,
    lines: shown.map(({ cores: _cores, ...line }) => line),
    hidden: lines.length - shown.length,
    unlisted: Math.max(0, input.processCount - input.processes.length),
    note: input.note,
  };
}

/** "Window", "agent session": the role words without the program a runtime runs (in the title). */
const roleWords = (process: Pick<MachineResourceProcess, "detail">) => {
  const detail = process.detail?.trim() ?? "";
  return detail === "" || detail.startsWith("runs ") ? null : detail;
};

/** Below this an idle thread's processes are background noise, not worth a sentence. */
const IDLE_BUSY_CORES = 0.1;

/** An owner's processes for the popover, busiest first. */
export function ownerProcessList(
  owner: MachineResourceOwner,
  snapshot: Pick<MachineResourceSnapshot, "processes" | "status"> | null,
  all: boolean,
): ProcessList {
  // A reading that failed lists no processes; counting them as "smaller" would be wrong.
  if (snapshot === null || snapshot.status !== "ok") return LOADING;
  return processLines({
    processes: snapshot.processes.filter((process) => process.ownerId === owner.id),
    detailOf: roleWords,
    finished: finishedCores(owner),
    processCount: owner.processCount,
    note:
      owner.kind === "thread" && owner.threadWorking === false && owner.cpuCores >= IDLE_BUSY_CORES
        ? "The agent is idle. Processes it started are still running."
        : null,
    all,
  });
}

/** A project's processes across its threads, busiest first, each with its thread's title. */
export function projectProcessList(
  project: Pick<MachineResourceProject, "projectId" | "workingCount" | "cpuCores" | "processCount">,
  snapshot: Pick<MachineResourceSnapshot, "owners" | "processes" | "status"> | null,
  all: boolean,
): ProcessList {
  if (snapshot === null || snapshot.status !== "ok") return LOADING;
  const owners = new Map(
    snapshot.owners
      .filter(
        (owner) =>
          owner.kind === "thread" && owner.shared !== true && owner.projectId === project.projectId,
      )
      .map((owner) => [owner.id, owner]),
  );
  const finished = [...owners.values()].reduce(
    (sum, owner) => sum + (finishedCores(owner) ?? 0),
    0,
  );
  return processLines({
    processes: snapshot.processes.filter((process) => owners.has(process.ownerId)),
    detailOf: (process) => {
      const thread = owners.get(process.ownerId)?.label.trim();
      return [roleWords(process), thread === "" ? undefined : thread]
        .filter((part) => part !== null && part !== undefined)
        .join(" · ");
    },
    finished: finished > 0 ? finished : null,
    processCount: project.processCount,
    note:
      project.workingCount === 0 && project.cpuCores >= IDLE_BUSY_CORES
        ? "No thread here is working. Processes they started are still running."
        : null,
    all,
  });
}
