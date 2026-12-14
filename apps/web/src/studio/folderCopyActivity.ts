import { useSyncExternalStore } from "react";
import type { FolderCopySourceStatus, FolderCopyStatus } from "@specweave-studio/contracts";
import { copiedProjectFolder, copyDestinationKey } from "./folderCopy";
import {
  addRateSample,
  COPY_PHASES,
  formatRate,
  rateOf,
  sourceProgressView,
  statusProgressView,
  type CopyProgressView,
  type RateSample,
} from "./copyProgress";

/**
 * Folder copies running in the background, app wide: what each one is doing, for the
 * sidebar row and the project's banner, and which ones are watched while their dialog
 * is closed. A copy keeps running on the machines whatever this app shows; this only
 * lets the person see it from any project and keep working elsewhere.
 */

export interface CopyActivity {
  /** The machine the folder is copied to. */
  readonly machine: string;
  /** "Copying files", "Measuring the folder", …: what is happening now. */
  readonly label: string;
  /** 0 to 1 when the step can say how far it is, otherwise null. */
  readonly fraction: number | null;
  /** True while nothing runs and the copy waits for the person (a preview to review). */
  readonly waiting: boolean;
  /** "Move and continue there": the project itself is moving, not only its files. */
  readonly move?: boolean;
  /** Where a move lands, once known: that project is the same one, mid-move. */
  readonly destination?: MoveDestination;
  /** The phase, counts and step, for the banner's track, speed and time left. */
  readonly progress?: CopyProgressView;
  /** The machine the folder is copied from, for the phase names. */
  readonly source?: string;
  /** The project's name, so a waiting copy says what it copies. */
  readonly project?: string;
  /**
   * Bytes per second over the step, measured once here for the sidebar and the toast;
   * null before a pace is known or while nothing moves.
   */
  readonly rate?: number | null;
}

/**
 * How far the whole copy is, 0 to 1, for the sidebar's one thin line: each of the three
 * phases is a third. Null while a phase cannot say how far it is.
 */
export function overallFraction(activity: CopyActivity): number | null {
  const progress = activity.progress;
  if (!progress) return activity.fraction;
  if (progress.outcome === "finished") return 1;
  // A later phase that cannot say how far it is keeps the phases already done: the line
  // never runs back to a sweep at Comparing or Apply.
  const index = COPY_PHASES.indexOf(progress.phase);
  if (progress.fraction === null) {
    // Checking files after Send knows no fraction, but every byte it checks has arrived.
    const total = progress.bytes?.total ?? 0;
    const reached =
      progress.phase === "send" && total > 0 ? Math.min(1, (progress.bytes?.done ?? 0) / total) : 0;
    return index > 0 || reached > 0 ? (index + reached) / COPY_PHASES.length : null;
  }
  return (index + progress.fraction) / COPY_PHASES.length;
}

/** The project a move registers on the destination, by id once known and by folder. */
export interface MoveDestination {
  readonly environmentId: string;
  readonly projectId: string | null;
  readonly folder: string;
  /** The folder held a project before the move: it stays listed, with its own threads. */
  readonly existing?: boolean;
}

/** Where a copy-and-move lands on `environmentId`; null for a copy of files only. */
export function moveDestination(
  status: Pick<
    FolderCopyStatus,
    "mode" | "projectId" | "projectFolder" | "targetFolder" | "projectRelativePath"
  >,
  environmentId: string,
  existing = false,
): MoveDestination | null {
  if (status.mode !== "copy-and-move") return null;
  return {
    environmentId,
    projectId: status.projectId ?? null,
    folder:
      status.projectFolder ?? copiedProjectFolder(status.targetFolder, status.projectRelativePath),
    ...(existing ? { existing: true } : {}),
  };
}

/**
 * True when `project` is where a running move lands. The sidebar leaves it out, so the
 * project shows once, on its source row with the move's progress, until the move finishes.
 * A move waiting for review hides nothing, and neither does one into a folder that already
 * held a project before the move: that project and its threads stay listed.
 */
export function isMovingDestination(
  project: {
    readonly environmentId: string;
    readonly id: string;
    readonly workspaceRoot: string | null;
  },
  activities: ReadonlyMap<string, CopyActivity>,
): boolean {
  for (const [source, activity] of activities) {
    const destination = activity.destination;
    if (
      !activity.move ||
      activity.waiting ||
      !destination ||
      destination.existing ||
      destination.environmentId !== project.environmentId
    )
      continue;
    if (source === copyActivityKey(project.environmentId, project.id)) continue;
    if (destination.projectId !== null && destination.projectId === project.id) return true;
    if (
      project.workspaceRoot !== null &&
      copyDestinationKey(project.environmentId, project.workspaceRoot) ===
        copyDestinationKey(destination.environmentId, destination.folder)
    )
      return true;
  }
  return false;
}

/** A copy watched while its dialog is closed: the props its watcher needs. */
export interface CopyWatch {
  readonly environmentId: string;
  readonly projectId: string;
  readonly machineLabel: (environmentId: string) => string;
  readonly sourceLabel: string;
  /** The project's name, for "Open Move {project}" in the toasts. */
  readonly projectName?: string;
  /** Restored after a reload: a copy already finished is not announced again. */
  readonly restored?: boolean;
  /** Closed at its review: shown as waiting, never approved or announced by the watcher. */
  readonly reviewOnly?: boolean;
}

export const copyActivityKey = (environmentId: string, projectId: string) =>
  `${environmentId}:${projectId}`;

type Listener = () => void;
const listeners = new Set<Listener>();
let activities: ReadonlyMap<string, CopyActivity> = new Map();
let watches: ReadonlyMap<string, CopyWatch> = new Map();
/** Dialogs mounted per project, which open on a toast's Open. */
const openers = new Map<string, () => void>();

const emit = () => {
  for (const listener of listeners) listener();
};
const subscribe = (listener: Listener) => {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
};

const sameActivity = (a: CopyActivity | undefined, b: CopyActivity | null) =>
  a === undefined
    ? b === null
    : b !== null &&
      a.machine === b.machine &&
      a.label === b.label &&
      a.fraction === b.fraction &&
      a.waiting === b.waiting &&
      a.move === b.move &&
      a.project === b.project &&
      a.destination?.environmentId === b.destination?.environmentId &&
      a.destination?.projectId === b.destination?.projectId &&
      a.destination?.folder === b.destination?.folder &&
      a.destination?.existing === b.destination?.existing &&
      a.source === b.source &&
      a.rate === b.rate &&
      JSON.stringify(a.progress) === JSON.stringify(b.progress);

/** Speed readings per copy; a new step starts them again. */
const rates = new Map<
  string,
  { readonly rateKey: string; readonly samples: ReadonlyArray<RateSample> }
>();

/** The activity with its speed, from a reading taken now; every reading counts, unchanged ones too. */
function withRate(key: string, activity: CopyActivity | null, now: number): CopyActivity | null {
  const progress = activity?.progress;
  if (
    !activity ||
    !progress?.bytes ||
    progress.rateKey === null ||
    progress.outcome !== "running"
  ) {
    rates.delete(key);
    return activity;
  }
  const previous = rates.get(key);
  const sample = { at: now, bytes: progress.bytes.done - progress.bytesLocal };
  const samples =
    previous?.rateKey === progress.rateKey ? addRateSample(previous.samples, sample) : [sample];
  rates.set(key, { rateKey: progress.rateKey, samples });
  return { ...activity, rate: rateOf(samples) };
}

export function setCopyActivity(
  key: string,
  reported: CopyActivity | null,
  now: number = Date.now(),
): void {
  const activity = withRate(key, reported, now);
  if (sameActivity(activities.get(key), activity)) return;
  const next = new Map(activities);
  if (activity) next.set(key, activity);
  else next.delete(key);
  activities = next;
  emit();
}

export function watchCopy(watch: CopyWatch): void {
  const key = copyActivityKey(watch.environmentId, watch.projectId);
  const next = new Map(watches);
  next.set(key, watch);
  watches = next;
  emit();
}

/** Stops watching in the background: the dialog follows the copy itself. */
export function unwatchCopy(key: string): void {
  if (!watches.has(key)) return;
  const next = new Map(watches);
  next.delete(key);
  watches = next;
  emit();
}

/** The copies watched in the background right now, outside React. */
export function currentCopyWatches(): ReadonlyMap<string, CopyWatch> {
  return watches;
}

export function useCopyWatches(): ReadonlyMap<string, CopyWatch> {
  return useSyncExternalStore(subscribe, () => watches);
}

/** The running copies right now, outside React. */
export function currentCopyActivities(): ReadonlyMap<string, CopyActivity> {
  return activities;
}

export function useCopyActivities(): ReadonlyMap<string, CopyActivity> {
  return useSyncExternalStore(subscribe, () => activities);
}

/** The running copy of any of these projects (a sidebar row groups a project's checkouts). */
export function useCopyActivity(
  projects: ReadonlyArray<{
    readonly environmentId: string;
    readonly id: string;
  }>,
): CopyActivity | null {
  return useKeyedCopyActivity(projects)?.activity ?? null;
}

/** The running copy of any of these projects, with the key its dialog opens by. */
export function useKeyedCopyActivity(
  projects: ReadonlyArray<{
    readonly environmentId: string;
    readonly id: string;
  }>,
): { readonly key: string; readonly activity: CopyActivity } | null {
  const all = useCopyActivities();
  for (const project of projects) {
    const key = copyActivityKey(project.environmentId, project.id);
    const activity = all.get(key);
    if (activity) return { key, activity };
  }
  return null;
}

/** A review asked for before its project's dialog was on screen: opens once it mounts. */
let pendingReview: { readonly key: string; readonly until: number } | null = null;
/** How long a requested review waits for its project's page to open. */
const PENDING_REVIEW_MS = 10_000;

/** Registers the dialog that opens for a project's copy; returns the unregister. */
export function registerCopyOpener(key: string, open: () => void): () => void {
  openers.set(key, open);
  // The banner's Review button shows once the dialog it opens is mounted.
  emit();
  if (pendingReview?.key === key && Date.now() <= pendingReview.until) {
    pendingReview = null;
    // After the mounting render: the dialog's own effects run first.
    queueMicrotask(() => openers.get(key)?.());
  }
  return () => {
    if (openers.get(key) !== open) return;
    openers.delete(key);
    emit();
  };
}

/**
 * Opens the review of a copy that waits for the person. From the sidebar the project
 * opens first, so its dialog may not be mounted yet: then it opens once it registers.
 */
export function requestCopyReview(key: string): void {
  const open = openers.get(key);
  if (open) {
    pendingReview = null;
    open();
    return;
  }
  pendingReview = { key, until: Date.now() + PENDING_REVIEW_MS };
}

/** Opens the project's copy dialog when its project is on screen; null otherwise. */
export function copyOpener(key: string): (() => void) | null {
  const open = openers.get(key);
  return open ? () => openers.get(key)?.() : null;
}

/** Sidebar rows that can open the page a copy's dialog lives on, from any project. */
const navigators = new Map<string, () => void>();

/** Registers how to open the page of a copy's project; returns the unregister. */
export function registerCopyNavigator(key: string, navigate: () => void): () => void {
  navigators.set(key, navigate);
  return () => {
    if (navigators.get(key) === navigate) navigators.delete(key);
  };
}

/**
 * Opens a copy's details from anywhere: its dialog when the project is on screen, else
 * its project's page first, then the dialog once it mounts. Null when neither is known.
 */
export function copyDetailsOpener(key: string): (() => void) | null {
  if (!openers.has(key) && !navigators.has(key)) return null;
  return () => {
    const open = openers.get(key);
    if (open) return open();
    navigators.get(key)?.();
    requestCopyReview(key);
  };
}

/** Opens a waiting copy's review from anywhere: its project's page first when needed. */
export function openCopyReview(key: string): void {
  const open = copyDetailsOpener(key);
  if (open) open();
  else requestCopyReview(key);
}

/** Whether the project's copy dialog is mounted, kept current as it mounts and unmounts. */
export function useCopyOpenerReady(key: string): boolean {
  return useSyncExternalStore(subscribe, () => openers.has(key));
}

/** The copies waiting for the person, newest state first, for Needs you. */
export function waitingCopies(
  all: ReadonlyMap<string, CopyActivity>,
): ReadonlyArray<{ readonly key: string; readonly activity: CopyActivity }> {
  return [...all]
    .filter(([, activity]) => activity.waiting)
    .map(([key, activity]) => ({ key, activity }));
}

const ratio = (done: number, total: number) =>
  total > 0 ? Math.min(1, Math.max(0, done / total)) : null;

/** What a destination's status says about a running copy; null once nothing runs. */
export function copyActivityFromStatus(
  status: FolderCopyStatus,
  machine: string,
  /** The destination's environment: given, a move's activity names where it lands. */
  environmentId?: string,
  /** The move's folder already held a project before it started. */
  existing = false,
  /** The machine the folder is copied from; given, the activity carries the phase view. */
  source?: string,
  /** The source's progress while the destination compares: it reads the chosen files. */
  measuring?: FolderCopySourceStatus["progress"],
): CopyActivity | null {
  const base = statusActivity(status, machine);
  // Comparing waits on the source reading files: its counts say more, as in the dialog.
  const reading =
    (status.state === "planned" || status.state === "scanning") &&
    measuring?.step !== undefined &&
    measuring.step !== "listing";
  const progress =
    base && source
      ? reading
        ? sourceProgressView(measuring, source)
        : statusProgressView(status, source, machine)
      : null;
  const activity = base && progress && source ? { ...base, progress, source } : base;
  const destination = environmentId ? moveDestination(status, environmentId, existing) : null;
  return activity && status.mode === "copy-and-move"
    ? { ...activity, move: true, ...(destination ? { destination } : {}) }
    : activity;
}

function statusActivity(status: FolderCopyStatus, machine: string): CopyActivity | null {
  const progress = status.progress;
  const bytes = progress ? ratio(progress.bytesDone, progress.bytesTotal) : null;
  const files = progress ? ratio(progress.filesDone, progress.filesTotal) : null;
  switch (status.state) {
    case "planned":
    case "scanning":
      return {
        machine,
        label: "Comparing folders",
        fraction: null,
        waiting: false,
      };
    case "previewed":
      return {
        machine,
        label: "Ready to review",
        fraction: null,
        waiting: true,
      };
    case "approved":
    case "transferring":
      return {
        machine,
        label: "Copying files",
        fraction: bytes ?? files,
        waiting: false,
      };
    case "verifying":
      return {
        machine,
        label: "Checking files",
        fraction: files ?? bytes,
        waiting: false,
      };
    case "applying":
      return {
        machine,
        label: "Applying files",
        fraction: files,
        waiting: false,
      };
    case "applied":
      // Applied but not yet committed or registered: still finishing.
      return status.committed && status.projectId !== null
        ? null
        : { machine, label: "Finishing", fraction: 1, waiting: false };
    default:
      return null;
  }
}

/** What the source's status says while it measures or builds the copy. */
export function copyActivityFromSource(
  status: FolderCopySourceStatus,
  machine: string,
  /** The machine measuring; given, the activity carries the phase view. */
  source?: string,
): CopyActivity | null {
  const activity = sourceActivity(status, machine);
  return activity && !activity.waiting && source
    ? { ...activity, progress: sourceProgressView(status.progress, source), source }
    : activity;
}

function sourceActivity(status: FolderCopySourceStatus, machine: string): CopyActivity | null {
  const progress = status.progress ?? null;
  if (status.state === "scanning")
    return {
      machine,
      label: "Measuring the folder",
      fraction: null,
      waiting: false,
    };
  if (status.state === "building")
    return {
      machine,
      label: "Preparing files",
      fraction:
        progress && progress.totalBytes !== undefined
          ? ratio(progress.bytes, progress.totalBytes)
          : null,
      waiting: false,
    };
  if (status.state === "scanned")
    return { machine, label: "Folder measured", fraction: null, waiting: true };
  return null;
}

/**
 * "Copy to M1: copying files, 42%", or "Hand off to M1: …" for a move. A copy that
 * waits for the person says so, since nothing moves until they act.
 */
export function copyActivityText(activity: CopyActivity): string {
  if (activity.waiting) {
    // "Copy specweave from m4 to m5": what travels, from where, to where.
    const what = activity.project ? ` ${activity.project}` : "";
    const from = activity.source ? ` from ${activity.source}` : "";
    return `${activity.move ? "Hand off" : "Copy"}${what}${from} to ${activity.machine} is waiting for your review`;
  }
  const fraction = activity.progress ? activity.progress.fraction : activity.fraction;
  const percent = fraction === null ? "" : `, ${Math.floor(fraction * 100)}%`;
  const speed = activity.rate ? `, ${formatRate(activity.rate)}` : "";
  const step = activity.progress?.step ?? activity.label;
  const label = step.charAt(0).toLowerCase() + step.slice(1);
  return `${activity.move ? "Hand off" : "Copy"} to ${activity.machine}: ${label}${percent}${speed}`;
}

/** Test helper: forgets every activity, watch and opener. */
export function resetCopyActivityForTests(): void {
  navigators.clear();
  rates.clear();
  activities = new Map();
  pendingReview = null;
  watches = new Map();
  openers.clear();
  emit();
}

interface ArrangedGroups<G> {
  readonly pinned: G[];
  readonly unpinned: G[];
}

/**
 * The sidebar's groups without the ones that only hold where a running move lands, and the
 * listed keys to match: during a move the project shows once, on its source row.
 */
export function withoutMovingDestinations<
  G extends {
    readonly projectKey: string;
    readonly memberProjects: ReadonlyArray<{
      readonly environmentId: string;
      readonly id: string;
      readonly workspaceRoot: string | null;
    }>;
  },
>(
  visible: ArrangedGroups<G>,
  listedKeys: ArrangedGroups<string>,
  activities: ReadonlyMap<string, CopyActivity>,
): {
  readonly visible: ArrangedGroups<G>;
  readonly listedKeys: ArrangedGroups<string>;
} {
  if (activities.size === 0) return { visible, listedKeys };
  const hidden = new Set(
    [...visible.pinned, ...visible.unpinned]
      .filter(
        (group) =>
          group.memberProjects.length > 0 &&
          group.memberProjects.every((member) => isMovingDestination(member, activities)),
      )
      .map((group) => group.projectKey),
  );
  if (hidden.size === 0) return { visible, listedKeys };
  const keep = (key: string) => !hidden.has(key);
  return {
    visible: {
      pinned: visible.pinned.filter((group) => keep(group.projectKey)),
      unpinned: visible.unpinned.filter((group) => keep(group.projectKey)),
    },
    listedKeys: {
      pinned: listedKeys.pinned.filter(keep),
      unpinned: listedKeys.unpinned.filter(keep),
    },
  };
}
