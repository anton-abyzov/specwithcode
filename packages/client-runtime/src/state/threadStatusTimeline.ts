import type { EnvironmentId, ThreadId } from "@specweave-studio/contracts";

import type { EnvironmentThreadShell } from "./models.ts";
import {
  classifyCanonicalThreadStatus,
  EMPTY_DEPENDENCY_SUMMARY,
  type CanonicalThreadGroup,
  type CanonicalThreadStatus,
  type DependencyEdgeKind,
  type DependencyNodeStatus,
  type ThreadDependencyNode,
  type ThreadDependencySummary,
} from "./threadStatusEngine.ts";

function shellKey(environmentId: string, threadId: string): string {
  return `${environmentId}:${threadId}`;
}

function isDependencyStatusActive(status: DependencyNodeStatus): boolean {
  return status === "working" || status === "waiting" || status === "needs_you";
}

// ── Optional Dependency Timeline (Gantt) Data Model ──────────────────────────

export interface DependencyTimelineRow {
  readonly id: string;
  readonly kind: "root" | DependencyEdgeKind;
  readonly title: string;
  readonly group: CanonicalThreadGroup;
  readonly statusLabel: string;
  readonly tone: "waiting" | "working" | "background" | "failed" | "resolved" | "idle" | "unknown";
  readonly depth: number;
  readonly parentRowId: string | null;
  readonly environmentId: EnvironmentId | null;
  readonly threadId: ThreadId | null;
  readonly startMs: number;
  readonly endMs: number;
  readonly isActive: boolean;
}

export interface DependencyTimelineEdge {
  readonly fromRowId: string;
  readonly toRowId: string;
  readonly kind: DependencyEdgeKind;
}

export interface DependencyTimelineTick {
  readonly ms: number;
  readonly percent: number;
  readonly label: string;
}

export interface DependencyTimelineModel {
  readonly minMs: number;
  readonly maxMs: number;
  readonly totalRoots: number;
  readonly hiddenRoots: number;
  readonly rows: readonly DependencyTimelineRow[];
  readonly edges: readonly DependencyTimelineEdge[];
  readonly ticks: readonly DependencyTimelineTick[];
}

function parseMs(iso: string | null | undefined, fallback: number): number {
  if (!iso) return fallback;
  const parsed = Date.parse(iso);
  return Number.isFinite(parsed) ? parsed : fallback;
}

function nodeTone(status: DependencyNodeStatus): DependencyTimelineRow["tone"] {
  switch (status) {
    case "working":
      return "working";
    case "waiting":
      return "background";
    case "needs_you":
      return "waiting";
    case "failed":
    case "stalled":
      return "failed";
    case "completed":
      return "resolved";
    case "unknown":
      return "unknown";
    case "stopped":
    case "paused":
    case "planned":
      return "idle";
  }
}

function nodeStatusLabel(node: ThreadDependencyNode): string {
  switch (node.status) {
    case "working":
      return node.kind === "workflow" ? "Workflow running" : "Working";
    case "waiting":
      return node.detail ?? "Waiting";
    case "needs_you":
      return "Needs you";
    case "failed":
      return "Failed";
    case "stalled":
      return "Stalled";
    case "stopped":
      return "Stopped";
    case "paused":
      return "Paused";
    case "planned":
      return "Planned";
    case "completed":
      return "Done";
    case "unknown":
      return "Offline";
  }
}

function groupTone(status: CanonicalThreadStatus): DependencyTimelineRow["tone"] {
  switch (status.group) {
    case "Needs you":
      return "waiting";
    case "Working":
      return "working";
    case "Waiting":
      return "background";
    case "Failed":
      return "failed";
    case "Unknown":
      return "unknown";
    case "Resolved":
      return "resolved";
    case "Stopped":
    case "Planned":
    case "Finished":
      return "idle";
  }
}

function formatTickOffset(ms: number, nowMs: number): string {
  const diffSec = Math.max(0, Math.round((nowMs - ms) / 1000));
  if (diffSec < 45) return "Now";
  const mins = Math.round(diffSec / 60);
  if (mins < 60) return `-${mins}m`;
  const hours = Math.round(mins / 60);
  if (hours < 24) return `-${hours}h`;
  return `-${Math.round(hours / 24)}d`;
}

/**
 * Builds a compact Gantt / dependency timeline model for the opt-in Timeline
 * view in ThreadsPane. Orders active, waiting, and needs-you chains first,
 * keeps nested dependencies attached under their root, and normalizes all bar
 * coordinates into `[minMs, maxMs]`.
 */
export function buildDependencyTimeline(input: {
  readonly threads: readonly EnvironmentThreadShell[];
  readonly statuses: ReadonlyMap<string, CanonicalThreadStatus>;
  readonly dependencies: ReadonlyMap<string, ThreadDependencySummary>;
  readonly nowMs: number;
  readonly maxRoots?: number;
}): DependencyTimelineModel {
  const maxRoots = input.maxRoots ?? 40;
  const groupRank: Record<CanonicalThreadGroup, number> = {
    "Needs you": 0,
    Working: 1,
    Waiting: 2,
    Failed: 3,
    Stopped: 4,
    Unknown: 5,
    Planned: 6,
    Finished: 7,
    Resolved: 8,
  };

  const orderedRoots = [...input.threads]
    .sort((a, b) => {
      const sa = input.statuses.get(shellKey(a.environmentId, a.id));
      const sb = input.statuses.get(shellKey(b.environmentId, b.id));
      const ra = sa ? groupRank[sa.group] : 7;
      const rb = sb ? groupRank[sb.group] : 7;
      if (ra !== rb) return ra - rb;
      const da = input.dependencies.get(shellKey(a.environmentId, a.id))?.activeCount ?? 0;
      const db = input.dependencies.get(shellKey(b.environmentId, b.id))?.activeCount ?? 0;
      if (da !== db) return db - da;
      return parseMs(b.updatedAt, 0) - parseMs(a.updatedAt, 0);
    })
    .slice(0, maxRoots);

  const totalRoots = input.threads.length;
  const hiddenRoots = Math.max(0, totalRoots - orderedRoots.length);
  const rows: DependencyTimelineRow[] = [];
  const edges: DependencyTimelineEdge[] = [];
  const rowIdByNodeKey = new Map<string, string>();
  let liveMinMs = Number.POSITIVE_INFINITY;
  let activeMinMs = Number.POSITIVE_INFINITY;
  let allMinMs = Number.POSITIVE_INFINITY;
  let maxMs = input.nowMs;

  for (const thread of orderedRoots) {
    const key = shellKey(thread.environmentId, thread.id);
    const status =
      input.statuses.get(key) ?? classifyCanonicalThreadStatus({ thread, nowMs: input.nowMs });
    const deps = input.dependencies.get(key) ?? EMPTY_DEPENDENCY_SUMMARY;
    const isActive =
      status.group === "Working" || status.group === "Waiting" || status.group === "Needs you";
    const hasLiveExecution =
      status.group === "Working" ||
      deps.activeNodes.some(
        (node) =>
          node.kind === "subagent" ||
          node.kind === "thread_wait" ||
          node.kind === "workflow" ||
          node.kind === "background_task",
      );
    const startMs = parseMs(
      thread.latestRun?.startedAt ?? thread.latestRun?.requestedAt ?? thread.createdAt,
      input.nowMs - 5 * 60_000,
    );
    const rawEndMs = isActive
      ? input.nowMs
      : parseMs(thread.latestRun?.completedAt ?? thread.updatedAt, startMs + 60_000);
    const endMs = Math.max(startMs + 15_000, Math.min(rawEndMs, input.nowMs));

    if (startMs < allMinMs) allMinMs = startMs;
    if (isActive && startMs < activeMinMs) activeMinMs = startMs;
    if (hasLiveExecution && startMs < liveMinMs) liveMinMs = startMs;
    if (endMs > maxMs) maxMs = endMs;

    const rootRowId = `row:${key}`;
    rowIdByNodeKey.set(key, rootRowId);
    rows.push({
      id: rootRowId,
      kind: "root",
      title: thread.title || "Untitled thread",
      group: status.group,
      statusLabel: status.waitLabel ?? status.idleReason?.label ?? status.group,
      tone: groupTone(status),
      depth: 0,
      parentRowId: null,
      environmentId: thread.environmentId,
      threadId: thread.id,
      startMs,
      endMs,
      isActive,
    });

    for (const node of deps.nodes) {
      const nodeRowId = `row:${key}:${node.key}`;
      const parentRowId = rowIdByNodeKey.get(node.parentKey) ?? rootRowId;
      rowIdByNodeKey.set(node.key, nodeRowId);

      const nodeActive = isDependencyStatusActive(node.status);
      const nodeStartMs = parseMs(node.startedAt, startMs);
      const nodeRawEndMs = nodeActive
        ? input.nowMs
        : parseMs(node.completedAt, Math.max(nodeStartMs + 30_000, endMs));
      const nodeEndMs = Math.max(nodeStartMs + 10_000, Math.min(nodeRawEndMs, input.nowMs));

      if (nodeStartMs < allMinMs) allMinMs = nodeStartMs;
      if (nodeActive && nodeStartMs < activeMinMs) activeMinMs = nodeStartMs;
      if (
        nodeActive &&
        node.kind !== "pr_watch" &&
        node.kind !== "external_wait" &&
        nodeStartMs < liveMinMs
      ) {
        liveMinMs = nodeStartMs;
      }
      if (nodeEndMs > maxMs) maxMs = nodeEndMs;

      rows.push({
        id: nodeRowId,
        kind: node.kind,
        title: node.label,
        group: nodeActive
          ? node.status === "needs_you"
            ? "Needs you"
            : node.status === "working"
              ? "Working"
              : "Waiting"
          : node.status === "completed"
            ? "Resolved"
            : node.status === "failed" || node.status === "stalled"
              ? "Failed"
              : node.status === "stopped"
                ? "Stopped"
                : node.status === "planned" || node.status === "paused"
                  ? "Planned"
                  : node.status === "unknown"
                    ? "Unknown"
                    : "Finished",
        statusLabel: nodeStatusLabel(node),
        tone: nodeTone(node.status),
        depth: node.depth,
        parentRowId,
        environmentId: node.environmentId,
        threadId: node.threadId,
        startMs: nodeStartMs,
        endMs: nodeEndMs,
        isActive: nodeActive,
      });

      edges.push({
        fromRowId: parentRowId,
        toRowId: nodeRowId,
        kind: node.kind,
      });
    }
  }

  let minMs = Number.isFinite(liveMinMs)
    ? liveMinMs
    : Number.isFinite(activeMinMs)
      ? activeMinMs
      : allMinMs;
  if (!Number.isFinite(minMs) || minMs >= maxMs) {
    minMs = input.nowMs - 30 * 60_000;
    maxMs = input.nowMs;
  }

  const span = Math.max(60_000, maxMs - minMs);
  const ticks: DependencyTimelineTick[] = [0, 0.25, 0.5, 0.75, 1].map((fraction) => {
    const ms = Math.round(minMs + span * fraction);
    return {
      ms,
      percent: Math.round(fraction * 100),
      label: formatTickOffset(ms, input.nowMs),
    };
  });

  return { minMs, maxMs, totalRoots, hiddenRoots, rows, edges, ticks };
}
