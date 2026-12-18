import type {
  MachineResourceOwner,
  MachineResourceProcess,
  MachineResourceSnapshot,
  MachineResourceSummary,
  PreviewTabId,
  ProjectId,
  ThreadId,
} from "@specweave-studio/contracts";
import * as DateTime from "effect/DateTime";

/**
 * Fake summaries for tests and the visual fixture, from the numbers in the
 * increment's mockup: an 18-core, 128 GB machine on December 17, 2026.
 */

const GB = 1024 ** 3;
const gb = (value: number) => Math.round(value * GB);

function owner(
  fields: Partial<MachineResourceOwner> & Pick<MachineResourceOwner, "id" | "kind" | "label">,
): MachineResourceOwner {
  return { cpuCores: 0, memoryBytes: 0, processCount: 1, flags: [], actions: [], ...fields };
}

export const previewThreadOwner = owner({
  id: "thread:thread-light",
  kind: "thread",
  label: "Character demo with WebGL",
  threadId: "thread-light" as ThreadId,
  projectId: "project-light" as ProjectId,
  projectTitle: "Lighthouse Run",
  threadWorking: false,
  cpuCores: 12.42,
  memoryBytes: gb(2.17),
  processCount: 11,
  flags: ["hidden-preview"],
  actions: ["open-thread", "close-preview"],
});

const buildThreadOwner = owner({
  id: "thread:thread-build",
  kind: "thread",
  label: "Build and test the desktop app",
  threadId: "thread-build" as ThreadId,
  projectId: "project-app" as ProjectId,
  projectTitle: "my-app",
  threadWorking: true,
  cpuCores: 3.46,
  finishedCpuCores: 0.72,
  memoryBytes: gb(2.43),
  processCount: 14,
  actions: ["open-thread"],
});

const persiOwner = owner({
  id: "persi",
  kind: "persi",
  label: "Persi",
  detail: "window, server, helpers",
  cpuCores: 0.2,
  memoryBytes: gb(3.97),
  processCount: 9,
});

export const chromeOwner = owner({
  id: "app:Google Chrome",
  kind: "app",
  label: "Google Chrome",
  cpuCores: 6,
  memoryBytes: gb(27.4),
  processCount: 116,
});

const windowServerOwner = owner({
  id: "app:WindowServer",
  kind: "app",
  label: "WindowServer",
  cpuCores: 0.17,
  memoryBytes: gb(0.26),
});

function summary(
  fields: Pick<MachineResourceSummary, "totals" | "topOwners" | "topProjects"> &
    Partial<Pick<MachineResourceSummary, "hotOwnerId" | "status">>,
): MachineResourceSummary {
  return {
    readAt: DateTime.makeUnsafe("2026-12-17T13:47:00.000Z"),
    intervalMs: 5000,
    memoryMetric: "footprint",
    status: "ok",
    ...fields,
  };
}

const usage = (cpuCores: number, memory: number) => ({ cpuCores, memoryBytes: gb(memory) });

/** 8:47 AM: one hidden preview tab draws on 12.4 of 18 cores. */
export const hotThreadSummary = summary({
  totals: {
    cpuCount: 18,
    cpuCoresBusy: 16.48,
    memoryTotalBytes: gb(128),
    memoryUsedBytes: gb(29.83),
    disk: { totalBytes: gb(1858), availableBytes: gb(372.6) },
    byKind: {
      thread: usage(15.97, 7.68),
      persi: usage(0.2, 3.97),
      app: usage(0.28, 11.53),
      system: usage(0.03, 6.65),
    },
  },
  topOwners: [previewThreadOwner, buildThreadOwner, persiOwner, windowServerOwner],
  topProjects: [
    {
      projectId: "project-light" as ProjectId,
      title: "Lighthouse Run",
      threadCount: 1,
      workingCount: 0,
      cpuCores: 12.42,
      memoryBytes: gb(2.17),
      processCount: 11,
    },
    {
      projectId: "project-app" as ProjectId,
      title: "my-app",
      threadCount: 3,
      workingCount: 2,
      cpuCores: 3.55,
      memoryBytes: gb(5.51),
      processCount: 31,
    },
  ],
  hotOwnerId: previewThreadOwner.id,
});

/** The same machine with 8 GB left on its disk. */
export const lowDiskSummary: MachineResourceSummary = {
  ...hotThreadSummary,
  totals: { ...hotThreadSummary.totals, disk: { totalBytes: gb(1858), availableBytes: gb(8.2) } },
};

/** December 3: Google Chrome takes 6 cores; Persi is not the cause. */
export const hotAppSummary = summary({
  totals: {
    cpuCount: 18,
    cpuCoresBusy: 15.45,
    memoryTotalBytes: gb(128),
    memoryUsedBytes: gb(54),
    byKind: {
      thread: usage(4.4, 18.2),
      persi: usage(0.85, 7.4),
      app: usage(9.27, 27.4),
      system: usage(0.93, 1),
    },
  },
  topOwners: [
    chromeOwner,
    { ...buildThreadOwner, cpuCores: 4.4, memoryBytes: gb(18.2), processCount: 9 },
    { ...persiOwner, cpuCores: 0.85, memoryBytes: gb(7.4) },
  ],
  hotOwnerId: chromeOwner.id,
});

/** 9:58 AM: a quiet machine. */
export const quietSummary = summary({
  totals: {
    cpuCount: 18,
    cpuCoresBusy: 1.36,
    memoryTotalBytes: gb(128),
    memoryUsedBytes: gb(39.7),
    byKind: {
      thread: usage(0.21, 6.9),
      persi: usage(0.53, 4.1),
      app: usage(0.5, 20.7),
      system: usage(0.12, 8),
    },
  },
  topOwners: [
    { ...persiOwner, cpuCores: 0.53, memoryBytes: gb(4.1) },
    { ...buildThreadOwner, cpuCores: 0.21, memoryBytes: gb(6.9), threadWorking: false },
  ],
});

export const unavailableSummary = summary({
  status: "unavailable",
  totals: {
    cpuCount: 0,
    cpuCoresBusy: 0,
    memoryTotalBytes: 0,
    memoryUsedBytes: 0,
    byKind: {
      thread: usage(0, 0),
      persi: usage(0, 0),
      app: usage(0, 0),
      system: usage(0, 0),
    },
  },
  topOwners: [],
});

// ---------------------------------------------------------------------------
// The full snapshot behind the Overview leaderboard, 8:47 AM.

function proc(
  ownerId: string,
  pid: number,
  name: string,
  role: MachineResourceProcess["role"],
  cpuCores: number,
  memory: number,
  extra: Partial<MachineResourceProcess> = {},
): MachineResourceProcess {
  return {
    pid,
    startTimeMs: 1_797_500_000_000 + pid,
    ppid: 1,
    ownerId,
    name,
    role,
    cpuCores,
    memoryBytes: gb(memory),
    ...extra,
  };
}

const leaderboardPreviewOwner: MachineResourceOwner = {
  ...previewThreadOwner,
  actions: ["open-thread", "close-preview", "pause-preview"],
};

const leaderboardBuildOwner: MachineResourceOwner = {
  ...buildThreadOwner,
  actions: ["open-thread", "stop-thread", "close-terminal"],
};

const leaderboardOwners: ReadonlyArray<MachineResourceOwner> = [
  leaderboardPreviewOwner,
  leaderboardBuildOwner,
  owner({
    id: "thread:thread-review",
    kind: "thread",
    label: "Review the release notes",
    threadId: "thread-review" as ThreadId,
    projectId: "project-app" as ProjectId,
    projectTitle: "my-app",
    threadWorking: true,
    cpuCores: 0.09,
    memoryBytes: gb(0.26),
    processCount: 3,
    actions: ["open-thread", "stop-thread"],
  }),
  owner({
    id: "thread:thread-idle",
    kind: "thread",
    label: "Plan the onboarding tour",
    threadId: "thread-idle" as ThreadId,
    projectId: "project-docs" as ProjectId,
    projectTitle: "docs-site",
    threadWorking: false,
    cpuCores: 0,
    memoryBytes: gb(2.82),
    processCount: 10,
    actions: ["open-thread"],
  }),
  persiOwner,
  windowServerOwner,
  owner({
    id: "app:Telegram",
    kind: "app",
    label: "Telegram",
    cpuCores: 0.05,
    memoryBytes: gb(0.77),
    processCount: 2,
  }),
  owner({
    id: "app:coreaudiod",
    kind: "app",
    label: "coreaudiod",
    cpuCores: 0.04,
    memoryBytes: gb(0.13),
  }),
  owner({
    id: "app:Wispr Flow",
    kind: "app",
    label: "Wispr Flow",
    cpuCores: 0.02,
    memoryBytes: gb(1.41),
    processCount: 13,
  }),
  owner({
    id: "app:Google Chrome",
    kind: "app",
    label: "Google Chrome",
    cpuCores: 0,
    memoryBytes: gb(7.68),
    processCount: 39,
  }),
  owner({
    id: "app:Spotify",
    kind: "app",
    label: "Spotify",
    cpuCores: 0,
    memoryBytes: gb(1.28),
    processCount: 7,
  }),
  owner({
    id: "system",
    kind: "system",
    label: "System and other users",
    cpuCores: 0.03,
    memoryBytes: gb(6.65),
    processCount: 702,
  }),
];

const P = leaderboardPreviewOwner.id;
const B = leaderboardBuildOwner.id;
const leaderboardProcesses: ReadonlyArray<MachineResourceProcess> = [
  proc(P, 15934, "Preview tab: Lighthouse Run • Cast studio", "preview-tab", 12.41, 0.51, {
    detail: "GPU process, software WebGL",
    previewTabId: "tab-cast" as PreviewTabId,
  }),
  proc(P, 15936, "Preview tab renderer", "preview-tab", 0.01, 0.51, {
    detail: "chrome-headless-shell",
  }),
  proc(P, 15933, "Preview browser", "preview-browser", 0, 0.13, {
    detail: "chrome-headless-shell",
  }),
  proc(P, 15419, "node server.mjs", "other", 0, 0.13, { detail: "dev server on port 4798" }),
  proc(P, 14938, "codex app-server", "agent", 0, 0.89, { detail: "agent session" }),
  proc(B, 22605, "node", "other", 1.54, 1.54, { detail: "runs vp" }),
  proc(B, 23171, "swift-frontend", "other", 1, 0.26, { detail: "native/live-control" }),
  proc(B, 23174, "swift-frontend", "other", 0.92, 0.26, { detail: "native/live-control" }),
  proc(B, 21002, "zsh", "terminal", 0, 0.01, { detail: "terminal", terminalId: "term-1" }),
  proc(B, 17490, "claude", "agent", 0, 0.37, { detail: "agent session" }),
  proc("persi", 7509, "Persi", "server", 0.08, 1.54, { detail: "Persi server" }),
  proc("persi", 8449, "Persi Helper (Renderer)", "helper", 0.04, 1.79, { detail: "Window" }),
  proc("persi", 7476, "Persi Helper (GPU)", "helper", 0.07, 0.13, { detail: "Graphics" }),
];

/** 8:47 AM on an 18-core, 128 GB machine, as the leaderboard receives it. */
export const leaderboardSnapshot: MachineResourceSnapshot = {
  ...hotThreadSummary,
  intervalMs: 2000,
  topOwners: leaderboardOwners.slice(0, 5),
  owners: leaderboardOwners,
  processes: leaderboardProcesses,
};
