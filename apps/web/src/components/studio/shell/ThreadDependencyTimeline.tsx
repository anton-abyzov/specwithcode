import type { EnvironmentThreadShell } from "@specweave-studio/client-runtime/state/shell";
import {
  buildDependencyTimeline,
  type CanonicalThreadStatus,
  type DependencyTimelineRow,
  type ThreadDependencySummary,
} from "@specweave-studio/client-runtime/state/thread-status-engine";
import type { EnvironmentId, ThreadId } from "@specweave-studio/contracts";
import { LayersIcon, TerminalIcon, WorkflowIcon } from "lucide-react";
import { PullRequestGlyph } from "../../pullRequest/pullRequestIcons";
import { Tip } from "./Tip";
import { useMemo } from "react";

export interface ThreadDependencyTimelineProps {
  readonly threads: readonly EnvironmentThreadShell[];
  readonly statuses: ReadonlyMap<string, CanonicalThreadStatus>;
  readonly dependencies: ReadonlyMap<string, ThreadDependencySummary>;
  readonly nowMs: number;
  readonly onOpen: (id: ThreadId, environmentId?: EnvironmentId) => void;
  readonly say?: (text: string) => string;
}

function rowKindIcon(kind: DependencyTimelineRow["kind"]) {
  switch (kind) {
    case "workflow":
      return <WorkflowIcon aria-hidden className="sws-gantt-kind-icon" />;
    case "pr_watch":
      return <PullRequestGlyph.pullRequest aria-hidden className="sws-gantt-kind-icon" />;
    case "background_task":
      return <TerminalIcon aria-hidden className="sws-gantt-kind-icon" />;
    case "subagent":
    case "thread_wait":
      return <LayersIcon aria-hidden className="sws-gantt-kind-icon" />;
    case "root":
    case "external_wait":
      return null;
  }
}

/**
 * Opt-in Dependency Timeline (Gantt) view for the Threads pane. Shows root
 * threads and their multi-hop dependency chains (peer thread waits, subagents,
 * workflows, background tasks, and watched PRs) aligned on a shared time axis.
 */
export function ThreadDependencyTimeline({
  threads,
  statuses,
  dependencies,
  nowMs,
  onOpen,
  say = (text) => text,
}: ThreadDependencyTimelineProps) {
  const timeline = useMemo(
    () => buildDependencyTimeline({ threads, statuses, dependencies, nowMs }),
    [threads, statuses, dependencies, nowMs],
  );

  if (timeline.rows.length === 0) {
    return (
      <div className="sws-gantt-empty" role="status" data-dependency-timeline-empty>
        {say("No threads to show on the dependency timeline.")}
      </div>
    );
  }

  const spanMs = Math.max(1, timeline.maxMs - timeline.minMs);
  const barGeometryByRowId = new Map<
    string,
    { readonly leftPct: number; readonly widthPct: number }
  >();
  for (const row of timeline.rows) {
    const clampedStartMs = Math.max(timeline.minMs, Math.min(timeline.maxMs, row.startMs));
    const clampedEndMs = Math.max(clampedStartMs, Math.min(timeline.maxMs, row.endMs));
    const leftPct = Math.max(0, Math.min(97, ((clampedStartMs - timeline.minMs) / spanMs) * 100));
    const rawWidthPct = ((clampedEndMs - clampedStartMs) / spanMs) * 100;
    const widthPct = Math.max(3, Math.min(100 - leftPct, rawWidthPct));
    barGeometryByRowId.set(row.id, { leftPct, widthPct });
  }
  const edgeByToRowId = new Map(timeline.edges.map((edge) => [edge.toRowId, edge]));
  const shownRoots = timeline.totalRoots - timeline.hiddenRoots;

  return (
    <section className="sws-gantt" aria-label={say("Dependency timeline")} data-dependency-timeline>
      <div className="sws-gantt-legend" aria-hidden="true">
        <span className="sws-gantt-legend-item">
          <span className="sws-dot" data-tone="waiting" />
          Needs you
        </span>
        <span className="sws-gantt-legend-item">
          <span className="sws-dot" data-tone="working" />
          Working
        </span>
        <span className="sws-gantt-legend-item">
          <span className="sws-dot" data-tone="background" />
          Waiting
        </span>
        <span className="sws-gantt-legend-item">
          <span className="sws-dot" data-tone="failed" />
          Failed / stalled
        </span>
        <span className="sws-gantt-legend-item">
          <span className="sws-dot" data-tone="resolved" />
          Done
        </span>
      </div>
      <div className="sws-gantt-header">
        <div className="sws-gantt-label-col">{say("Thread & dependencies")}</div>
        <div className="sws-gantt-axis-col" aria-hidden="true">
          {timeline.ticks.map((tick) => (
            <span
              key={tick.percent}
              className="sws-gantt-tick"
              style={{ left: `${tick.percent}%` }}
            >
              {tick.label}
            </span>
          ))}
        </div>
      </div>
      <div className="sws-gantt-rows" role="list">
        {timeline.rows.map((row) => {
          const geom = barGeometryByRowId.get(row.id) ?? { leftPct: 0, widthPct: 3 };
          const { leftPct, widthPct } = geom;
          const incomingEdge = edgeByToRowId.get(row.id);
          const parentGeom = incomingEdge
            ? barGeometryByRowId.get(incomingEdge.fromRowId)
            : undefined;
          const connectorStartPct = parentGeom ? Math.min(parentGeom.leftPct, leftPct) : null;
          const connectorWidthPct =
            parentGeom && connectorStartPct !== null
              ? Math.max(0, Math.abs(leftPct - parentGeom.leftPct))
              : 0;
          const clickable = row.threadId !== null && row.environmentId !== null;
          const kindIcon = rowKindIcon(row.kind);

          return (
            <div
              key={row.id}
              role="listitem"
              className="sws-gantt-row"
              data-timeline-row={row.id}
              data-depth={row.depth}
              data-kind={row.kind}
              data-tone={row.tone}
            >
              <div
                className="sws-gantt-label-cell"
                style={{ paddingInlineStart: `${8 + row.depth * 14}px` }}
              >
                {row.depth > 0 ? (
                  <span className="sws-gantt-branch" aria-hidden="true">
                    ↳
                  </span>
                ) : null}
                <span className="sws-dot" data-tone={row.tone} aria-hidden="true" />
                {kindIcon}
                {clickable ? (
                  <Tip label={`${row.title} · ${row.statusLabel}`}>
                    <button
                      type="button"
                      className="sws-gantt-link"
                      onClick={() => onOpen(row.threadId!, row.environmentId!)}
                    >
                      {row.title}
                    </button>
                  </Tip>
                ) : (
                  <Tip label={`${row.title} · ${row.statusLabel}`}>
                    <span className="sws-gantt-text">{row.title}</span>
                  </Tip>
                )}
                <span className="sws-gantt-status" data-tone={row.tone}>
                  {row.statusLabel}
                </span>
              </div>
              <div className="sws-gantt-track-cell" aria-hidden="true">
                {timeline.ticks.map((tick) => (
                  <span
                    key={tick.percent}
                    className="sws-gantt-gridline"
                    style={{ left: `${tick.percent}%` }}
                  />
                ))}
                {connectorStartPct !== null && connectorWidthPct > 0.5 ? (
                  <span
                    className="sws-gantt-connector"
                    data-edge-kind={incomingEdge?.kind}
                    style={{ left: `${connectorStartPct}%`, width: `${connectorWidthPct}%` }}
                  />
                ) : null}
                <div
                  className="sws-gantt-bar"
                  data-tone={row.tone}
                  data-active={row.isActive ? "true" : undefined}
                  style={{ left: `${leftPct}%`, width: `${widthPct}%` }}
                />
              </div>
            </div>
          );
        })}
      </div>
      {timeline.hiddenRoots > 0 ? (
        <div className="sws-gantt-overflow" role="status" data-dependency-timeline-overflow>
          {say(
            `Showing ${shownRoots} of ${timeline.totalRoots} threads (active and waiting first).`,
          )}
        </div>
      ) : null}
    </section>
  );
}
