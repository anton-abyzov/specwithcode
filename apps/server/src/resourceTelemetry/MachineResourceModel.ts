/**
 * The pure half of the machine resource leaderboard (increment 1904): from one whole-machine
 * sample and the previous one, CPU in cores and memory per process and per owner, the
 * `system` residual, the hot owner, and the summary and snapshot frames.
 *
 * `MachineResources` runs it on every sample; tests and the live check call it directly.
 * Nothing here reads a clock, a file or a service.
 */
import {
  MACHINE_RESOURCE_PROCESS_LIMIT,
  MACHINE_RESOURCE_TOP_OWNER_LIMIT,
  MACHINE_RESOURCE_TOP_PROJECT_LIMIT,
  MachineResourcesSummaryFrame,
  type MachineProcessRow,
  type MachineResourceAction,
  type MachineResourceDisk,
  type MachineResourceOwner,
  type MachineResourceOwnerFlag,
  type MachineResourceOwnerKind,
  type MachineResourceProcess,
  type MachineResourceProcessRole,
  type MachineResourceProject,
  type MachineResourceSummary,
  type MachineResourceTotals,
  type MachineResourcesFrame,
  type MachineResourcesDetail,
  type ProjectId,
  type RunId,
  type ResourceMonitorMachineSnapshotEvent,
  type ResourceMonitorMemoryMetric,
  type ThreadId,
} from "@specweave-studio/contracts";
import * as DateTime from "effect/DateTime";
import * as Schema from "effect/Schema";

import type { PreviewRoot } from "../preview/PreviewProcessOwners.ts";
import { processDetailLabel } from "./ProcessLabels.ts";
import {
  attributeProcesses,
  type AttributionContext,
  type ProcessOwnerAssignment,
  threadOwnerId,
} from "./ProcessOwners.ts";

/** An owner is hot above this share of the machine's cores... */
const MACHINE_RESOURCES_HOT_SHARE = 0.25;
/** ...in every sample for at least this long (D-05). */
export const MACHINE_RESOURCES_HOT_HOLD_MS = 15_000;
/** The summary frame's size bound as JSON (AC-13). */
export const MACHINE_RESOURCES_SUMMARY_MAX_BYTES = 4_096;
/** Labels longer than this are cut. */
const MACHINE_RESOURCES_LABEL_MAX = 80;
/** Unreadable processes named by `ps` that are listed under the system owner. */
const MACHINE_RESOURCES_NAMED_SYSTEM_LIMIT = 10;

const DETAIL_MAX = 160;
const PREVIEW_ROLES = new Set<MachineResourceProcessRole>(["preview-browser", "preview-tab"]);
/** A preview owner with no viewer above this many cores while its thread is idle is flagged. */
const HIDDEN_PREVIEW_MIN_CORES = 1;
/** Below this, finished children are noise: the owner row does not mention them. */
const FINISHED_CPU_MIN_CORES = 0.01;

const SYSTEM_OWNER_ID = "system";

function systemOwnerLabel(platform: NodeJS.Platform): string {
  if (platform === "darwin") return "macOS and other users";
  if (platform === "win32") return "Windows and other users";
  return "System and other users";
}

export function memoryMetricFor(platform: NodeJS.Platform): ResourceMonitorMemoryMetric {
  if (platform === "darwin") return "footprint";
  if (platform === "win32") return "private";
  return "resident";
}

const truncate = (value: string, max: number) =>
  value.length <= max ? value : `${value.slice(0, max - 1)}…`;

/** A thread the index does not know: a short form of its id. */
const shortThreadLabel = (threadId: string) =>
  `Thread ${threadId.length <= 12 ? threadId : `…${threadId.slice(-8)}`}`;

// ---------------------------------------------------------------------------
// State carried from one sample to the next

interface TrackedProcess {
  readonly pid: number;
  readonly startTimeMs: number;
  /** Parent in this same sampled table. Walk the old table when a subtree exits. */
  readonly parentPid: number | undefined;
  readonly ownMs: number;
  readonly cpuTimeMs: number;
  readonly childCpuTimeMs: number;
  /**
   * CPU this process's subtree has had counted so far: its own deltas, the child time
   * credited for it, and the previously counted part of reaped children (AC-05).
   */
  readonly countedMs: number;
  /** Unmatched exited CPU from this tick only, in case the reap arrives one sample late. */
  readonly pendingChildMs: number;
}

export interface MachineResourcesState {
  readonly sampledAtMs: number | undefined;
  readonly processes: ReadonlyMap<number, TrackedProcess>;
  /** When each owner went above the hot threshold and stayed there. */
  readonly hotSinceMs: ReadonlyMap<string, number>;
}

export const emptyMachineResourcesState: MachineResourcesState = {
  sampledAtMs: undefined,
  processes: new Map(),
  hotSinceMs: new Map(),
};

const processKey = (row: Pick<MachineProcessRow, "pid" | "startTimeMs">) =>
  `${row.pid}:${row.startTimeMs}`;

// ---------------------------------------------------------------------------
// Inputs and the computed model

/** One line of `ps -axo pid=,pcpu=,rss=,comm=`. */
export interface NamedSystemProcess {
  readonly pid: number;
  /** ps %CPU: 100 is one core. */
  readonly cpuPercent: number;
  readonly residentBytes: number;
  readonly command: string;
}

export interface MachineResourcesContext extends AttributionContext {
  readonly previewRoots: ReadonlyArray<PreviewRoot>;
  readonly platform: NodeJS.Platform;
  readonly intervalMs: number;
  /** The last `ps` reading, by pid; only unreadable processes are taken from it. */
  readonly namedSystem?: ReadonlyMap<number, NamedSystemProcess>;
  /** The last capacity reading of the disk that holds Persi's data. */
  readonly disk?: MachineResourceDisk;
}

export interface PreviewTabInfo {
  readonly threadId: string;
  readonly tabId: string;
  readonly paused: boolean;
  readonly hasViewer: boolean;
}

export interface MachineResourcesModel {
  readonly readAtMs: number;
  readonly intervalMs: number;
  readonly memoryMetric: ResourceMonitorMemoryMetric;
  /** False on a lease's first sample: CPU covers no interval yet and reads 0. */
  readonly hasInterval: boolean;
  readonly totals: MachineResourceTotals;
  /** Every owner, most CPU first; the system owner is always present. */
  readonly owners: ReadonlyArray<MachineResourceOwner>;
  /** Every listed process, most CPU first, then most memory. */
  readonly processes: ReadonlyArray<MachineResourceProcess>;
  readonly hotOwnerId: string | undefined;
  /** Preview tabs behind each owner's preview actions. */
  readonly ownerTabs: ReadonlyMap<string, ReadonlyArray<PreviewTabInfo>>;
  /** Terminal ids behind each owner's "close-terminal". */
  readonly ownerTerminals: ReadonlyMap<string, ReadonlyArray<string>>;
}

interface OwnerAccumulator {
  readonly assignment: ProcessOwnerAssignment;
  cpuMs: number;
  /** The part of `cpuMs` credited from children that were reaped. */
  finishedMs: number;
  previewCpuMs: number;
  memoryBytes: number;
  processCount: number;
  terminalIds?: Set<string>;
}

const safeTerminalId = (assignment: ProcessOwnerAssignment) =>
  assignment.terminalId !== undefined && assignment.terminalId.length <= 128
    ? assignment.terminalId
    : undefined;

const byCpuThenMemory = (
  left: { readonly cpuCores: number; readonly memoryBytes: number },
  right: { readonly cpuCores: number; readonly memoryBytes: number },
) => right.cpuCores - left.cpuCores || right.memoryBytes - left.memoryBytes;

/**
 * Tabs per thread across every preview browser, exclusive or shared; the tabs of each shared
 * browser owner; and the threads with a tab in a shared browser.
 */
function previewTabsByOwner(roots: ReadonlyArray<PreviewRoot>) {
  const byThread = new Map<string, Array<PreviewTabInfo>>();
  const byShared = new Map<string, ReadonlyArray<PreviewTabInfo>>();
  const inSharedBrowser = new Set<string>();
  for (const root of roots) {
    const tabs = root.tabs.map((tab) => ({
      threadId: tab.threadId,
      tabId: tab.tabId,
      paused: tab.paused,
      hasViewer: tab.hasViewer,
    }));
    for (const tab of tabs) {
      const list = byThread.get(tab.threadId) ?? [];
      list.push(tab);
      byThread.set(tab.threadId, list);
    }
    if (root.owner._tag === "shared") {
      for (const threadId of root.threadIds) inSharedBrowser.add(threadId);
      if (root.rootPid !== undefined) byShared.set(sharedPreviewOwnerId(root.rootPid), tabs);
    }
  }
  return { byThread, byShared, inSharedBrowser };
}

/** Stable across samples, so an action's re-check finds the same owner. */
export const sharedPreviewOwnerId = (rootPid: number) => `preview-shared:${rootPid}`;

function previewActions(tabs: ReadonlyArray<PreviewTabInfo>): ReadonlyArray<MachineResourceAction> {
  if (tabs.length === 0) return [];
  return [
    "close-preview",
    ...(tabs.some((tab) => !tab.paused) ? (["pause-preview"] as const) : []),
    ...(tabs.some((tab) => tab.paused) ? (["resume-preview"] as const) : []),
  ];
}

function previewFlags(
  tabs: ReadonlyArray<PreviewTabInfo>,
  previewCores: number,
  working: boolean,
): ReadonlyArray<MachineResourceOwnerFlag> {
  const flags: Array<MachineResourceOwnerFlag> = [];
  if (tabs.some((tab) => tab.paused)) flags.push("paused-preview");
  if (tabs.some((tab) => !tab.hasViewer) && previewCores > HIDDEN_PREVIEW_MIN_CORES && !working) {
    flags.push("hidden-preview");
  }
  return flags;
}

/**
 * A shared browser's flag: drawing above one core with no tab in view. Every process under a
 * shared root is the browser's, so all its CPU counts. Paused tabs flag their thread's owner.
 */
function sharedPreviewFlags(
  tabs: ReadonlyArray<PreviewTabInfo>,
  cpuCores: number,
): ReadonlyArray<MachineResourceOwnerFlag> {
  return tabs.length > 0 &&
    tabs.every((tab) => !tab.hasViewer) &&
    cpuCores > HIDDEN_PREVIEW_MIN_CORES
    ? ["hidden-preview"]
    : [];
}

// ---------------------------------------------------------------------------
// One sample

/**
 * Folds one sample into the state and returns the owners. `sample.processes` must carry their
 * merged meta. CPU per process is the rise of its CPU time since the last sample of the same
 * pid and start time (first sight counts 0). AC-05: the rise of a process's reaped-children
 * time, minus what its exited children already had counted, is credited to its owner.
 */
export function advanceMachineResources(
  state: MachineResourcesState,
  sample: ResourceMonitorMachineSnapshotEvent,
  context: MachineResourcesContext,
  rowsByPid: ReadonlyMap<number, MachineProcessRow> = new Map(
    sample.processes.map((row) => [row.pid, row]),
  ),
): { readonly state: MachineResourcesState; readonly model: MachineResourcesModel } {
  const nowMs = sample.sampledAtUnixMs;
  const elapsedMs = state.sampledAtMs === undefined ? 0 : Math.max(0, nowMs - state.sampledAtMs);
  const hasInterval = elapsedMs > 0;
  const cores = (ms: number) => (hasInterval ? ms / elapsedMs : 0);
  const cpuCount = Math.max(1, sample.host.cpuCount);

  const assignments = attributeProcesses(sample.processes, context, rowsByPid);

  // Compare the start time at every hop. A reused PID is neither a surviving child
  // nor the ancestor that reaped it. Follow links in the old table, never the new tree.
  const exitedPool = new Map<number, number>();
  for (const previous of state.processes.values()) {
    if (
      previous.countedMs <= 0 ||
      rowsByPid.get(previous.pid)?.startTimeMs === previous.startTimeMs
    )
      continue;
    let parentPid = previous.parentPid;
    const seen = new Set<number>([previous.pid]);
    while (parentPid !== undefined && !seen.has(parentPid)) {
      const parent = state.processes.get(parentPid);
      if (parent === undefined) break;
      if (rowsByPid.get(parentPid)?.startTimeMs === parent.startTimeMs) {
        exitedPool.set(parentPid, (exitedPool.get(parentPid) ?? 0) + previous.countedMs);
        break;
      }
      seen.add(parentPid);
      parentPid = parent.parentPid;
    }
  }

  // CPU a process used before the window began is outside every interval: count it as
  // already counted, so it is not credited again when the process exits and is reaped. A process
  // born since the last sample starts at 0, so its CPU before first sight is credited.
  const windowStartMs = state.sampledAtMs;
  const firstSightMs = (row: MachineProcessRow) =>
    windowStartMs === undefined || row.startTimeMs < windowStartMs
      ? row.cpuTimeMs + row.childCpuTimeMs
      : 0;

  const tracked = new Map<number, TrackedProcess>();
  const owners = new Map<string, OwnerAccumulator>();
  let detailRows: ReadonlyArray<MachineResourceProcess> | undefined;
  let readableMemoryBytes = 0;

  const ownerOf = (assignment: ProcessOwnerAssignment) => {
    let owner = owners.get(assignment.ownerId);
    if (owner === undefined) {
      owner = {
        assignment,
        cpuMs: 0,
        finishedMs: 0,
        previewCpuMs: 0,
        memoryBytes: 0,
        processCount: 0,
      };
      owners.set(assignment.ownerId, owner);
    }
    return owner;
  };

  for (const row of sample.processes) {
    if (!row.readable) continue;
    const assignment = assignments.get(row.pid);
    if (assignment === undefined) continue;
    const last = state.processes.get(row.pid);
    const previous = last?.startTimeMs === row.startTimeMs ? last : undefined;
    // A process born since the last sample used all its CPU inside this interval: count it
    // now. Waiting for its exit shows the work late, and never for a child that outlives its
    // parent or keeps running (a dev server's startup, a long build).
    const bornInInterval =
      previous === undefined && windowStartMs !== undefined && row.startTimeMs >= windowStartMs;
    const ownMs = bornInInterval
      ? Math.min(row.cpuTimeMs, elapsedMs * cpuCount)
      : previous === undefined
        ? 0
        : Math.max(0, row.cpuTimeMs - previous.cpuTimeMs);
    // What a newborn already reaped (a shell's finished commands) is this interval's work too.
    const childRiseMs = bornInInterval
      ? Math.min(row.childCpuTimeMs, Math.max(0, elapsedMs * cpuCount - ownMs))
      : previous === undefined
        ? 0
        : Math.max(0, row.childCpuTimeMs - previous.childCpuTimeMs);
    const exitedMs = exitedPool.get(row.pid) ?? 0;
    // Reaping can lag a disappearance by one sample. Consume the older deduction first,
    // then expire it. A grandchild orphaned within a single tick may have been reaped by
    // init instead. Its CPU must not suppress unrelated work or follow this parent upward.
    const remainingRise = Math.max(0, childRiseMs - (previous?.pendingChildMs ?? 0));
    const creditMs = Math.max(0, remainingRise - exitedMs);
    const parent = row.ppid > 1 ? rowsByPid.get(row.ppid) : undefined;
    tracked.set(row.pid, {
      pid: row.pid,
      startTimeMs: row.startTimeMs,
      parentPid:
        parent !== undefined && parent.startTimeMs <= row.startTimeMs ? parent.pid : undefined,
      ownMs,
      cpuTimeMs: row.cpuTimeMs,
      childCpuTimeMs: row.childCpuTimeMs,
      // Only actual rises belong to this process when it, too, is reaped.
      countedMs: (previous?.countedMs ?? firstSightMs(row)) + ownMs + childRiseMs,
      pendingChildMs: Math.max(0, exitedMs - remainingRise),
    });

    const owner = ownerOf(assignment);
    owner.cpuMs += ownMs + creditMs;
    owner.finishedMs += creditMs;
    if (PREVIEW_ROLES.has(assignment.role)) owner.previewCpuMs += ownMs + creditMs;
    owner.memoryBytes += row.memoryBytes;
    owner.processCount += 1;
    readableMemoryBytes += row.memoryBytes;
    const terminalId = safeTerminalId(assignment);
    if (terminalId !== undefined) (owner.terminalIds ??= new Set()).add(terminalId);
  }

  // The system owner: what the host reports beyond every readable row.
  const othersCores = [...owners.values()].reduce((sum, owner) => sum + cores(owner.cpuMs), 0);
  const hostBusyCores =
    hasInterval && sample.host.cpuUtilization !== null
      ? sample.host.cpuUtilization * cpuCount
      : undefined;
  const systemCores = hostBusyCores === undefined ? 0 : Math.max(0, hostBusyCores - othersCores);
  const memoryUsedBytes = Math.max(
    0,
    sample.host.totalMemoryBytes - sample.host.availableMemoryBytes,
  );
  const systemMemoryBytes = Math.max(0, memoryUsedBytes - readableMemoryBytes);

  // Keep the raw reading available for a subscriber that opens Overview between
  // ticks. Summary clients never build or sort process rows. Full clients share one list.
  const processDetails = (): ReadonlyArray<MachineResourceProcess> => {
    const processes: MachineResourceProcess[] = [];
    for (const row of sample.processes) {
      const entry = tracked.get(row.pid);
      if (!entry) continue;
      const assignment = assignments.get(row.pid);
      if (!assignment) continue;
      const terminalId = safeTerminalId(assignment);
      // Raw command arguments can include private prompts, URLs and credentials. Only a role
      // label or the program's file name leaves the collector. The thread marker and cwd stay local.
      const detail = processDetailLabel({
        name: row.name,
        role: assignment.role,
        command: row.meta?.command,
      });
      processes.push({
        pid: row.pid,
        startTimeMs: row.startTimeMs,
        ppid: row.ppid,
        ownerId: assignment.ownerId,
        name: row.name.length > 0 ? row.name : `pid ${row.pid}`,
        ...(detail === undefined ? {} : { detail }),
        role: assignment.role,
        cpuCores: cores(entry.ownMs),
        memoryBytes: row.memoryBytes,
        ...(terminalId === undefined ? {} : { terminalId }),
        ...(assignment.previewTabId === undefined ? {} : { previewTabId: assignment.previewTabId }),
      });
    }

    // Name the largest unreadable processes from the last `ps`; totals stay the residual.
    if (context.namedSystem !== undefined && context.namedSystem.size > 0) {
      const named: Array<MachineResourceProcess> = [];
      for (const row of sample.processes) {
        if (row.readable) continue;
        const reading = context.namedSystem.get(row.pid);
        if (reading === undefined) continue;
        const name = reading.command.split("/").pop() ?? reading.command;
        named.push({
          pid: row.pid,
          startTimeMs: row.startTimeMs,
          ppid: row.ppid,
          ownerId: SYSTEM_OWNER_ID,
          name: name.length > 0 ? truncate(name, DETAIL_MAX) : row.name,
          detail: "System estimate · RSS",
          role: "other",
          cpuCores: Math.max(0, reading.cpuPercent / 100),
          memoryBytes: Math.max(0, Math.round(reading.residentBytes)),
        });
      }
      processes.push(
        ...named.toSorted(byCpuThenMemory).slice(0, MACHINE_RESOURCES_NAMED_SYSTEM_LIMIT),
      );
    }

    return processes.sort(byCpuThenMemory);
  };

  const tabs = previewTabsByOwner(context.previewRoots);
  const ownerTabs = new Map<string, ReadonlyArray<PreviewTabInfo>>();
  const ownerTerminals = new Map<string, ReadonlyArray<string>>();
  const ownerList: Array<MachineResourceOwner> = [];

  // Changing CPU, sort order and worker churn must not invalidate a confirmation.
  // Replacing a registered root (including PID reuse), run or tab must invalidate it.
  const anchors = new Map<string, string[]>();
  const addAnchor = (id: string, pid: number) => {
    const row = rowsByPid.get(pid);
    if (!row?.readable) return;
    const keys = anchors.get(id) ?? [];
    keys.push(processKey(row));
    anchors.set(id, keys);
  };
  for (const root of context.roots) {
    if (root.owner.kind === "thread") addAnchor(root.owner.threadId, root.pid);
  }
  for (const root of context.previewRoots) {
    if (root.rootPid === undefined) continue;
    for (const id of root.threadIds) addAnchor(id, root.rootPid);
  }

  /** A thread's own owner, with Close and Pause for all its preview tabs, in any browser. */
  const threadOwner = (
    base: Pick<
      MachineResourceOwner,
      "id" | "cpuCores" | "finishedCpuCores" | "memoryBytes" | "processCount"
    > & {
      readonly detail?: string;
    },
    threadId: string,
    previewCores: number,
    terminalCount: number,
  ): MachineResourceOwner => {
    const info = context.threads.get(threadId);
    const working = info?.working ?? false;
    const threadTabs = tabs.byThread.get(threadId) ?? [];
    ownerTabs.set(base.id, threadTabs);
    const actions: Array<MachineResourceAction> = [];
    if (info !== undefined) actions.push("open-thread");
    if (working && info?.activeRunId) actions.push("stop-thread");
    actions.push(...previewActions(threadTabs));
    if (terminalCount > 0) actions.push("close-terminal");
    return {
      ...base,
      kind: "thread",
      label: truncate(
        info?.title && info.title.length > 0 ? info.title : shortThreadLabel(threadId),
        MACHINE_RESOURCES_LABEL_MAX,
      ),
      threadId: threadId as ThreadId,
      ...(info === undefined ? {} : { projectId: info.projectId as ProjectId }),
      ...(info?.projectTitle === undefined
        ? {}
        : { projectTitle: truncate(info.projectTitle, MACHINE_RESOURCES_LABEL_MAX) }),
      ...(info === undefined ? {} : { threadWorking: working }),
      ...(info?.activeRunId ? { activeRunId: info.activeRunId as RunId } : {}),
      ...(actions.some((action) => action !== "open-thread")
        ? {
            actionRevision: JSON.stringify([
              info?.activeRunId ?? null,
              anchors.get(threadId)?.toSorted() ?? [],
              threadTabs.map((tab) => tab.tabId).toSorted(),
              ownerTerminals.get(base.id)?.toSorted() ?? [],
            ]),
          }
        : {}),
      flags: previewFlags(threadTabs, previewCores, working),
      actions,
    };
  };

  for (const [ownerId, owner] of owners) {
    const assignment = owner.assignment;
    const cpuCores = cores(owner.cpuMs);
    const finishedCpuCores = Math.min(cpuCores, cores(owner.finishedMs));
    const base = {
      id: ownerId,
      cpuCores,
      ...(finishedCpuCores >= FINISHED_CPU_MIN_CORES ? { finishedCpuCores } : {}),
      memoryBytes: owner.memoryBytes,
      processCount: owner.processCount,
    };
    if (owner.terminalIds !== undefined) ownerTerminals.set(ownerId, [...owner.terminalIds]);
    if (assignment.kind === "thread" && assignment.sharedThreadIds !== undefined) {
      // Close and Pause live on each thread's own owner; the shared browser has none.
      const sharedTabs = tabs.byShared.get(ownerId) ?? [];
      const titles = assignment.sharedThreadIds.map(
        (threadId) => context.threads.get(threadId)?.title || shortThreadLabel(threadId),
      );
      const count = assignment.sharedThreadIds.length;
      ownerList.push({
        ...base,
        kind: "thread",
        label: truncate(assignment.label, MACHINE_RESOURCES_LABEL_MAX),
        detail: truncate(
          `Shared by ${count} ${count === 1 ? "thread" : "threads"}: ${titles.join(", ")}`,
          DETAIL_MAX,
        ),
        shared: true,
        sharedThreadIds: assignment.sharedThreadIds as ReadonlyArray<ThreadId>,
        flags: sharedPreviewFlags(sharedTabs, cpuCores),
        actions: [],
      });
      continue;
    }
    if (assignment.kind === "thread" && assignment.threadId !== undefined) {
      ownerList.push(
        threadOwner(
          base,
          assignment.threadId,
          cores(owner.previewCpuMs),
          owner.terminalIds?.size ?? 0,
        ),
      );
      continue;
    }
    const kind: MachineResourceOwnerKind = assignment.kind;
    if (kind === "system") continue;
    ownerList.push({
      ...base,
      kind,
      label: truncate(assignment.label, MACHINE_RESOURCES_LABEL_MAX),
      flags: [],
      actions: [],
    });
  }

  // A thread with preview tabs but no process of its own (its tabs run in a shared browser)
  // still gets an owner, so its Close and Pause have a home.
  for (const threadId of tabs.byThread.keys()) {
    const ownerId = threadOwnerId(threadId);
    if (owners.has(ownerId)) continue;
    ownerList.push(
      threadOwner(
        {
          id: ownerId,
          cpuCores: 0,
          memoryBytes: 0,
          processCount: 0,
          detail: tabs.inSharedBrowser.has(threadId)
            ? "Preview tab in a shared browser"
            : "Preview tab",
        },
        threadId,
        0,
        0,
      ),
    );
  }

  const systemOwner = owners.get(SYSTEM_OWNER_ID);
  ownerList.push({
    id: SYSTEM_OWNER_ID,
    kind: "system",
    label: systemOwnerLabel(context.platform),
    cpuCores: systemCores + (systemOwner === undefined ? 0 : cores(systemOwner.cpuMs)),
    memoryBytes: systemMemoryBytes + (systemOwner?.memoryBytes ?? 0),
    processCount: sample.unreadableProcessCount + (systemOwner?.processCount ?? 0),
    flags: [],
    actions: [],
  });
  ownerList.sort(byCpuThenMemory);

  const byKind = {
    thread: { cpuCores: 0, memoryBytes: 0 },
    persi: { cpuCores: 0, memoryBytes: 0 },
    app: { cpuCores: 0, memoryBytes: 0 },
    system: { cpuCores: 0, memoryBytes: 0 },
  };
  for (const owner of ownerList) {
    byKind[owner.kind].cpuCores += owner.cpuCores;
    byKind[owner.kind].memoryBytes += owner.memoryBytes;
  }
  const ownedCores = ownerList.reduce((sum, owner) => sum + owner.cpuCores, 0);

  // Hot: above the share in every sample for the hold time.
  const hotSinceMs = new Map<string, number>();
  let hotOwnerId: string | undefined;
  let hotCores = 0;
  if (hasInterval) {
    const threshold = MACHINE_RESOURCES_HOT_SHARE * cpuCount;
    for (const owner of ownerList) {
      if (owner.cpuCores <= threshold) continue;
      const since = state.hotSinceMs.get(owner.id) ?? nowMs;
      hotSinceMs.set(owner.id, since);
      if (nowMs - since >= MACHINE_RESOURCES_HOT_HOLD_MS && owner.cpuCores > hotCores) {
        hotOwnerId = owner.id;
        hotCores = owner.cpuCores;
      }
    }
  }

  return {
    state: { sampledAtMs: nowMs, processes: tracked, hotSinceMs },
    model: {
      readAtMs: nowMs,
      intervalMs: context.intervalMs,
      memoryMetric: sample.memoryMetric,
      hasInterval,
      totals: {
        cpuCount: sample.host.cpuCount,
        cpuCoresBusy: Math.min(cpuCount, Math.max(hostBusyCores ?? 0, ownedCores)),
        memoryTotalBytes: sample.host.totalMemoryBytes,
        memoryUsedBytes,
        ...(context.disk === undefined ? {} : { disk: context.disk }),
        byKind,
      },
      owners: ownerList,
      get processes() {
        return (detailRows ??= processDetails());
      },
      hotOwnerId,
      ownerTabs,
      ownerTerminals,
    },
  };
}

// ---------------------------------------------------------------------------
// Frames

/** What the service last published: a computed sample or a plain reason it has none. */
export type MachineResourcesReading =
  | { readonly status: "ok"; readonly model: MachineResourcesModel }
  | {
      readonly status: "unavailable";
      readonly reason: string;
      readonly readAtMs: number;
      readonly intervalMs: number;
      readonly memoryMetric: ResourceMonitorMemoryMetric;
    };

const emptyTotals: MachineResourceTotals = {
  cpuCount: 0,
  cpuCoresBusy: 0,
  memoryTotalBytes: 0,
  memoryUsedBytes: 0,
  byKind: {
    thread: { cpuCores: 0, memoryBytes: 0 },
    persi: { cpuCores: 0, memoryBytes: 0 },
    app: { cpuCores: 0, memoryBytes: 0 },
    system: { cpuCores: 0, memoryBytes: 0 },
  },
};

const encodeSummaryFrame = Schema.encodeSync(Schema.toCodecJson(MachineResourcesSummaryFrame));
const utf8 = new TextEncoder();

/** Bytes of the frame as the socket sends it. */
export const summaryFrameBytes = (frame: { readonly summary: MachineResourceSummary }) =>
  utf8.encode(JSON.stringify(encodeSummaryFrame(frame))).byteLength;

/** The summary keeps what the pill needs: no detail, at most five shared thread ids. */
const compactOwner = (owner: MachineResourceOwner): MachineResourceOwner => {
  const {
    detail: _detail,
    sharedThreadIds,
    actionRevision: _revision,
    activeRunId: _run,
    ...rest
  } = owner;
  return sharedThreadIds === undefined
    ? rest
    : { ...rest, sharedThreadIds: sharedThreadIds.slice(0, 5) };
};

/**
 * Each project's threads added up, busiest first. A browser several threads share stays out:
 * it belongs to no single project.
 */
export function topProjects(
  owners: ReadonlyArray<MachineResourceOwner>,
): ReadonlyArray<MachineResourceProject> {
  const projects = new Map<string, Mutable<MachineResourceProject>>();
  for (const owner of owners) {
    if (owner.kind !== "thread" || owner.projectId === undefined || owner.shared === true) continue;
    let project = projects.get(owner.projectId);
    if (project === undefined) {
      project = {
        projectId: owner.projectId,
        title: owner.projectTitle ?? "",
        threadCount: 0,
        workingCount: 0,
        cpuCores: 0,
        memoryBytes: 0,
        processCount: 0,
      };
      projects.set(owner.projectId, project);
    }
    project.threadCount += 1;
    if (owner.threadWorking === true) project.workingCount += 1;
    project.cpuCores += owner.cpuCores;
    project.memoryBytes += owner.memoryBytes;
    project.processCount += owner.processCount;
  }
  return [...projects.values()]
    .toSorted(byCpuThenMemory)
    .slice(0, MACHINE_RESOURCE_TOP_PROJECT_LIMIT);
}

type Mutable<T> = { -readonly [K in keyof T]: T[K] };

function summaryOf(reading: MachineResourcesReading): MachineResourceSummary {
  if (reading.status === "unavailable") {
    return {
      readAt: DateTime.makeUnsafe(reading.readAtMs),
      intervalMs: reading.intervalMs,
      memoryMetric: reading.memoryMetric,
      status: "unavailable",
      reason: reading.reason,
      totals: emptyTotals,
      topOwners: [],
    };
  }
  const { model } = reading;
  const top = model.owners.slice(0, MACHINE_RESOURCE_TOP_OWNER_LIMIT);
  const hot =
    model.hotOwnerId === undefined
      ? undefined
      : model.owners.find((owner) => owner.id === model.hotOwnerId);
  if (hot !== undefined && !top.includes(hot)) top.push(hot);
  return {
    readAt: DateTime.makeUnsafe(model.readAtMs),
    intervalMs: model.intervalMs,
    memoryMetric: model.memoryMetric,
    status: "ok",
    totals: model.totals,
    topOwners: top.map(compactOwner),
    topProjects: topProjects(model.owners),
    ...(model.hotOwnerId === undefined ? {} : { hotOwnerId: model.hotOwnerId }),
  };
}

/**
 * Totals, the top five owners and the hot one, under 4 KB as JSON: owners past the hot one
 * are dropped from the end until it fits.
 */
export function summaryFrame(reading: MachineResourcesReading): {
  readonly summary: MachineResourceSummary;
} {
  let summary = summaryOf(reading);
  while (summaryFrameBytes({ summary }) > MACHINE_RESOURCES_SUMMARY_MAX_BYTES) {
    if (summary.topProjects !== undefined && summary.topProjects.length > 0) {
      // Project rollups go first: the pill needs the hot owner more.
      summary = { ...summary, topProjects: summary.topProjects.slice(0, -1) };
      continue;
    }
    const dropIndex = summary.topOwners.findLastIndex((owner) => owner.id !== summary.hotOwnerId);
    if (dropIndex >= 0) {
      summary = { ...summary, topOwners: summary.topOwners.toSpliced(dropIndex, 1) };
      continue;
    }
    // Only the hot owner is left and it is still too large: keep the totals and its id.
    const { hotOwnerId: _hot, ...rest } = summary;
    summary = { ...rest, topOwners: [] };
    break;
  }
  return { summary };
}

/**
 * Up to 200 processes for the frame: first every process an owner action names (a terminal's
 * shell, a preview tab), then the busiest of the rest. An idle terminal's shell uses no CPU, so
 * a cut by CPU alone drops it on a busy machine and the web loses that terminal's Close button.
 */
export function frameProcesses(
  processes: ReadonlyArray<MachineResourceProcess>,
): ReadonlyArray<MachineResourceProcess> {
  if (processes.length <= MACHINE_RESOURCE_PROCESS_LIMIT) return processes;
  const pinned = (process: MachineResourceProcess) =>
    process.terminalId !== undefined || process.previewTabId !== undefined;
  const keep = new Set<MachineResourceProcess>();
  for (const process of processes) {
    if (keep.size >= MACHINE_RESOURCE_PROCESS_LIMIT) break;
    if (pinned(process)) keep.add(process);
  }
  for (const process of processes) {
    if (keep.size >= MACHINE_RESOURCE_PROCESS_LIMIT) break;
    keep.add(process);
  }
  // In the model's order, which is by CPU.
  return processes.filter((process) => keep.has(process));
}

/** Every owner and up to 200 processes; the rest stay counted in their owner. */
function snapshotFrame(reading: MachineResourcesReading): MachineResourcesFrame {
  const summary = summaryOf(reading);
  return {
    snapshot: {
      ...summary,
      topOwners: summary.topOwners,
      owners: reading.status === "ok" ? reading.model.owners : [],
      processes: reading.status === "ok" ? frameProcesses(reading.model.processes) : [],
    },
  };
}

export const frameFor = (
  detail: MachineResourcesDetail,
  reading: MachineResourcesReading,
): MachineResourcesFrame => (detail === "full" ? snapshotFrame(reading) : summaryFrame(reading));

/** Parses `ps -axo pid=,pcpu=,rss=,comm=` (rss in KiB). */
export function parsePsOutput(stdout: string): ReadonlyMap<number, NamedSystemProcess> {
  const result = new Map<number, NamedSystemProcess>();
  for (const line of stdout.split("\n")) {
    const match = /^\s*(\d+)\s+([\d.]+)\s+(\d+)\s+(.*?)\s*$/.exec(line);
    if (match === null) continue;
    const pid = Number(match[1]);
    const cpuPercent = Number(match[2]);
    const residentKiB = Number(match[3]);
    if (!Number.isSafeInteger(pid) || pid <= 0 || !Number.isFinite(cpuPercent)) continue;
    result.set(pid, {
      pid,
      cpuPercent,
      residentBytes: Number.isFinite(residentKiB) ? residentKiB * 1024 : 0,
      command: match[4] ?? "",
    });
  }
  return result;
}
