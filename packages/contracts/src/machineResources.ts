import * as Schema from "effect/Schema";

import {
  NonNegativeInt,
  PositiveInt,
  ProjectId,
  RunId,
  ThreadId,
  TrimmedNonEmptyString,
} from "./baseSchemas.ts";
import { PreviewTabId } from "./preview.ts";
import { ResourceMonitorMemoryMetric } from "./resourceTelemetry.ts";

/**
 * Whole-machine CPU and memory by owner: a Persi thread, the Persi app itself,
 * another app, or "macOS and other users" (`system`). Served by
 * `server.subscribeMachineResources`; everything is in memory on the server.
 */

const NonNegativeNumber = Schema.Number.check(Schema.isGreaterThanOrEqualTo(0));

export const MachineResourceOwnerKind = Schema.Literals(["thread", "persi", "app", "system"]);
export type MachineResourceOwnerKind = typeof MachineResourceOwnerKind.Type;

export const MachineResourceAction = Schema.Literals([
  "open-thread",
  "close-preview",
  "pause-preview",
  "resume-preview",
  "stop-thread",
  "close-terminal",
]);
export type MachineResourceAction = typeof MachineResourceAction.Type;

export const MachineResourceOwnerFlag = Schema.Literals(["hidden-preview", "paused-preview"]);
export type MachineResourceOwnerFlag = typeof MachineResourceOwnerFlag.Type;

export const MachineResourceProcessRole = Schema.Literals([
  "agent",
  "terminal",
  "preview-browser",
  "preview-tab",
  "server",
  "window",
  "helper",
  "monitor",
  "other",
]);
export type MachineResourceProcessRole = typeof MachineResourceProcessRole.Type;

const MachineResourceTerminalId = TrimmedNonEmptyString.check(Schema.isMaxLength(128));

export const MachineResourceOwner = Schema.Struct({
  /** Stable: "thread:<threadId>", "persi", "app:<key>", "system" or "preview-shared:<n>". */
  id: TrimmedNonEmptyString,
  kind: MachineResourceOwnerKind,
  label: Schema.String,
  detail: Schema.optionalKey(Schema.String),
  threadId: Schema.optionalKey(ThreadId),
  projectId: Schema.optionalKey(ProjectId),
  projectTitle: Schema.optionalKey(Schema.String),
  threadWorking: Schema.optionalKey(Schema.Boolean),
  /** Full frames bind confirmations to a specific run, registered roots and preview tabs. */
  activeRunId: Schema.optionalKey(RunId),
  actionRevision: Schema.optionalKey(TrimmedNonEmptyString),
  /** A process several threads use, such as a preview browser with their tabs. */
  shared: Schema.optionalKey(Schema.Boolean),
  sharedThreadIds: Schema.optionalKey(Schema.Array(ThreadId)),
  /** CPU in cores (1 = one core fully busy). */
  cpuCores: NonNegativeNumber,
  memoryBytes: NonNegativeInt,
  processCount: NonNegativeInt,
  flags: Schema.Array(MachineResourceOwnerFlag),
  actions: Schema.Array(MachineResourceAction),
});
export type MachineResourceOwner = typeof MachineResourceOwner.Type;

export const MachineResourceProcess = Schema.Struct({
  pid: PositiveInt,
  startTimeMs: NonNegativeInt,
  ppid: NonNegativeInt,
  ownerId: TrimmedNonEmptyString,
  name: Schema.String,
  detail: Schema.optionalKey(Schema.String),
  role: MachineResourceProcessRole,
  cpuCores: NonNegativeNumber,
  memoryBytes: NonNegativeInt,
  terminalId: Schema.optionalKey(MachineResourceTerminalId),
  previewTabId: Schema.optionalKey(PreviewTabId),
});
export type MachineResourceProcess = typeof MachineResourceProcess.Type;

export const MachineResourceUsage = Schema.Struct({
  cpuCores: NonNegativeNumber,
  memoryBytes: NonNegativeInt,
});
export type MachineResourceUsage = typeof MachineResourceUsage.Type;

export const MachineResourceTotals = Schema.Struct({
  cpuCount: NonNegativeInt,
  cpuCoresBusy: NonNegativeNumber,
  memoryTotalBytes: NonNegativeInt,
  memoryUsedBytes: NonNegativeInt,
  byKind: Schema.Struct({
    thread: MachineResourceUsage,
    persi: MachineResourceUsage,
    app: MachineResourceUsage,
    system: MachineResourceUsage,
  }),
});
export type MachineResourceTotals = typeof MachineResourceTotals.Type;

export const MachineResourceStatus = Schema.Literals(["ok", "unavailable"]);
export type MachineResourceStatus = typeof MachineResourceStatus.Type;

export const MACHINE_RESOURCE_TOP_OWNER_LIMIT = 5;
export const MACHINE_RESOURCE_PROCESS_LIMIT = 200;

export const MachineResourceSummary = Schema.Struct({
  readAt: Schema.DateTimeUtc,
  intervalMs: NonNegativeInt,
  memoryMetric: ResourceMonitorMemoryMetric,
  status: MachineResourceStatus,
  /** Plain reason when `status` is "unavailable". */
  reason: Schema.optionalKey(Schema.String),
  totals: MachineResourceTotals,
  /** At most 5 owners, by `cpuCores`. */
  topOwners: Schema.Array(MachineResourceOwner),
  /** Set while one owner stays above the hot threshold. */
  hotOwnerId: Schema.optionalKey(TrimmedNonEmptyString),
});
export type MachineResourceSummary = typeof MachineResourceSummary.Type;

export const MachineResourceSnapshot = Schema.Struct({
  ...MachineResourceSummary.fields,
  /** One peak sample per observed minute, independently for CPU and memory. */
  history: Schema.optionalKey(
    Schema.Array(
      Schema.Struct({
        minute: NonNegativeInt,
        cpu: Schema.Tuple([NonNegativeNumber, NonNegativeNumber, NonNegativeNumber]),
        memory: Schema.Tuple([NonNegativeNumber, NonNegativeNumber, NonNegativeNumber]),
      }),
    ),
  ),
  owners: Schema.Array(MachineResourceOwner),
  /** At most 200 processes; the rest are counted in their owner only. */
  processes: Schema.Array(MachineResourceProcess),
});
export type MachineResourceSnapshot = typeof MachineResourceSnapshot.Type;

export const MachineResourcesDetail = Schema.Literals(["summary", "full"]);
export type MachineResourcesDetail = typeof MachineResourcesDetail.Type;

export const MachineResourcesSubscribeInput = Schema.Struct({
  detail: MachineResourcesDetail,
});
export type MachineResourcesSubscribeInput = typeof MachineResourcesSubscribeInput.Type;

export const MachineResourcesSummaryFrame = Schema.Struct({
  summary: MachineResourceSummary,
});
export type MachineResourcesSummaryFrame = typeof MachineResourcesSummaryFrame.Type;

export const MachineResourcesSnapshotFrame = Schema.Struct({
  snapshot: MachineResourceSnapshot,
});
export type MachineResourcesSnapshotFrame = typeof MachineResourcesSnapshotFrame.Type;

/** `{summary}` for detail "summary", `{snapshot}` for detail "full". */
export const MachineResourcesFrame = Schema.Union([
  MachineResourcesSummaryFrame,
  MachineResourcesSnapshotFrame,
]);
export type MachineResourcesFrame = typeof MachineResourcesFrame.Type;

export const MachineResourceActionInput = Schema.Struct({
  ownerId: TrimmedNonEmptyString,
  action: MachineResourceAction,
  actionRevision: Schema.optionalKey(TrimmedNonEmptyString),
  terminalId: Schema.optionalKey(MachineResourceTerminalId),
  previewTabId: Schema.optionalKey(PreviewTabId),
});
export type MachineResourceActionInput = typeof MachineResourceActionInput.Type;

export const MachineResourceActionResult = Schema.Struct({
  ok: Schema.Boolean,
  message: Schema.optionalKey(Schema.String),
});
export type MachineResourceActionResult = typeof MachineResourceActionResult.Type;
