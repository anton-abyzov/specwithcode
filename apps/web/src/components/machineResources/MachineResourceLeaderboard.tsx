import {
  AuthDiagnosticsReadScope,
  type EnvironmentId,
  type MachineResourceOwner,
  type MachineResourceProcess,
  type MachineResourceSnapshot,
} from "@specweave-studio/contracts";
import { useLocation } from "@tanstack/react-router";
import { Fragment, type ReactNode, useEffect, useMemo, useRef, useState } from "react";

import { useMachineResources } from "../../lib/machineResourcesState";
import { landOnPage, prefersReducedMotion } from "../../lib/scrollWithinPage";
import { useEnvironments, usePrimaryEnvironmentId } from "../../state/environments";
import { useEnvironmentScopeAccess } from "../../state/session";
import {
  formatCoreValue,
  formatGigabyteValue,
  LEADERBOARD_FILTERS,
  type LeaderboardFilter,
  leaderboardFootnote,
  leaderboardNotice,
  leaderboardRows,
  type LeaderboardSort,
  MACHINE_RESOURCES_ANCHOR,
  meterFromTotals,
  ownerActionItems,
  ownerDetail,
  ownerKindBadge,
  ownerLabel,
  ownerSeries,
  processesByOwner,
} from "./machineResources.logic";
import { OwnerActions, useCanActOnMachine } from "./OwnerActions";
import { OwnerProcessTree } from "./OwnerProcessTree";
import { diskState } from "./machineResources.work";
import { DiskMeter, ResourceLegend, ResourceMeter } from "./ResourceMeter";

const EMPTY_PROCESSES: ReadonlyArray<MachineResourceProcess> = [];

export interface LeaderboardMachine {
  readonly environmentId: EnvironmentId;
  readonly label: string;
}

export interface MachineResourceLeaderboardViewProps {
  readonly machines: ReadonlyArray<LeaderboardMachine>;
  readonly selectedId: EnvironmentId | null;
  readonly onSelectMachine: (environmentId: EnvironmentId) => void;
  /** The plain reason there is no table, or null when `snapshot` is shown. */
  readonly notice: string | null;
  readonly snapshot: MachineResourceSnapshot | null;
  readonly canAct: boolean;
  /** The buttons inside an expanded row; the container wires them to the machine. */
  readonly renderActions: (
    owner: MachineResourceOwner,
    processes: ReadonlyArray<MachineResourceProcess>,
  ) => ReactNode;
  readonly initialExpanded?: ReadonlyArray<string>;
}

/**
 * The Overview section that answers "what is using this machine" (1904 AC-10,
 * AC-11): the machine's CPU and memory split by Persi tasks, the Persi app and
 * everything else, then one row per owner with its processes underneath.
 */
export function MachineResourceLeaderboardView(props: MachineResourceLeaderboardViewProps) {
  const [sort, setSort] = useState<LeaderboardSort>("cpu");
  const [filter, setFilter] = useState<LeaderboardFilter>("all");
  // Keyed by owner id: rows reorder on every sample.
  const [expanded, setExpanded] = useState<ReadonlySet<string>>(
    () => new Set(props.initialExpanded ?? []),
  );
  const { snapshot } = props;
  const rows = useMemo(
    () => (snapshot === null ? [] : leaderboardRows(snapshot, sort, filter)),
    [snapshot, sort, filter],
  );
  const processes = useMemo(
    () => (snapshot === null ? new Map() : processesByOwner(snapshot.processes, sort)),
    [snapshot, sort],
  );
  const toggle = (ownerId: string) =>
    setExpanded((current) => {
      const next = new Set(current);
      if (!next.delete(ownerId)) next.add(ownerId);
      return next;
    });
  const showTable = props.notice === null && snapshot !== null;
  return (
    <>
      <div className="mr-lb-head">
        <h2 id="mr-lb-title">Machine resources</h2>
        {props.machines.length === 0 ? null : (
          <div className="mr-lb-chips" role="group" aria-label="Machine">
            {props.machines.map((machine) => (
              <button
                key={machine.environmentId}
                type="button"
                className="mr-chip"
                aria-pressed={machine.environmentId === props.selectedId}
                onClick={() => props.onSelectMachine(machine.environmentId)}
              >
                {machine.label}
              </button>
            ))}
          </div>
        )}
        {showTable ? (
          <div className="mr-seg-toggle" role="group" aria-label="Sort by">
            <button type="button" aria-pressed={sort === "cpu"} onClick={() => setSort("cpu")}>
              CPU
            </button>
            <button
              type="button"
              aria-pressed={sort === "memory"}
              onClick={() => setSort("memory")}
            >
              RAM
            </button>
          </div>
        ) : null}
      </div>
      {!showTable ? (
        <p className="mr-lb-notice" role="status">
          {props.notice}
        </p>
      ) : (
        <>
          <div className="mr-lb-meters">
            <ResourceMeter meter={meterFromTotals(snapshot, "cpu")} />
            <ResourceMeter meter={meterFromTotals(snapshot, "memory")} />
            <LeaderboardDisk totals={snapshot.totals} />
          </div>
          <ResourceLegend />
          <MinutePeaks snapshot={snapshot} sort={sort} />
          <div className="mr-lb-chips" role="group" aria-label="Show">
            {LEADERBOARD_FILTERS.map((option) => (
              <button
                key={option.key}
                type="button"
                className="mr-chip"
                aria-pressed={filter === option.key}
                onClick={() => setFilter(option.key)}
              >
                {option.label}
              </button>
            ))}
          </div>
          <table className="mr-lb-table">
            <thead>
              <tr>
                <th scope="col">Owner</th>
                <th scope="col" className="mr-lb-r mr-lb-procs">
                  Processes
                </th>
                <th scope="col" className="mr-lb-r">
                  CPU, cores
                </th>
                <th scope="col" className="mr-lb-r">
                  RAM, GB
                </th>
              </tr>
            </thead>
            <tbody>
              {rows.length === 0 ? (
                <tr>
                  <td colSpan={4} className="mr-muted">
                    Nothing of this kind is running on this machine.
                  </td>
                </tr>
              ) : null}
              {rows.map(({ owner, share, flagged }) => {
                const ownerProcesses = processes.get(owner.id) ?? EMPTY_PROCESSES;
                const hasActions = ownerActionItems(owner, ownerProcesses, props.canAct).length > 0;
                const participants =
                  owner.sharedThreadIds?.flatMap((id) => {
                    const thread = snapshot.owners.find(
                      (candidate) => !candidate.sharedThreadIds && candidate.threadId === id,
                    );
                    if (!thread) return [];
                    // Only preview controls and navigation belong under a shared browser.
                    return [
                      {
                        ...thread,
                        actions: thread.actions.filter(
                          (action) => action !== "stop-thread" && action !== "close-terminal",
                        ),
                      },
                    ];
                  }) ?? [];
                const expandable =
                  ownerProcesses.length > 0 || hasActions || participants.length > 0;
                const open = expandable && expanded.has(owner.id);
                const detail = ownerDetail(owner);
                const badge = ownerKindBadge(owner.kind);
                const name = (
                  <>
                    <span className="mr-badge" data-badge={badge.toLowerCase()}>
                      {badge}
                    </span>
                    <span className="mr-lb-label">{ownerLabel(owner)}</span>
                  </>
                );
                return (
                  <Fragment key={owner.id}>
                    <tr
                      className="mr-lb-owner"
                      data-kind={owner.kind}
                      data-flagged={flagged ? "" : undefined}
                      data-open={open ? "" : undefined}
                    >
                      <td>
                        {expandable ? (
                          <button
                            type="button"
                            className="mr-lb-toggle"
                            aria-expanded={open}
                            onClick={() => toggle(owner.id)}
                          >
                            <span className="mr-lb-twisty" aria-hidden>
                              ▸
                            </span>
                            {name}
                          </button>
                        ) : (
                          <span className="mr-lb-toggle mr-lb-static">
                            <span className="mr-lb-twisty" aria-hidden />
                            {name}
                          </span>
                        )}
                        <span className="mr-lb-sub">
                          {detail.warnings.map((warning) => (
                            <span key={warning} className="mr-warn">
                              {warning}
                            </span>
                          ))}
                          <span>{detail.text}</span>
                        </span>
                        {share >= 0.01 ? (
                          <span
                            className="mr-lb-share mr-seg"
                            data-kind={ownerSeries(owner.kind)}
                            style={{ width: `${(share * 100).toFixed(1)}%` }}
                            aria-hidden
                          />
                        ) : null}
                      </td>
                      <td className="mr-lb-r mr-num mr-lb-procs">{owner.processCount}</td>
                      <td className="mr-lb-r mr-num">{formatCoreValue(owner.cpuCores)}</td>
                      <td className="mr-lb-r mr-num">{formatGigabyteValue(owner.memoryBytes)}</td>
                    </tr>
                    {open ? (
                      <OwnerProcessTree
                        owner={owner}
                        processes={ownerProcesses}
                        actions={
                          participants.length > 0
                            ? participants.map((thread) => (
                                <div key={thread.id} className="mr-shared-thread">
                                  <strong>{ownerLabel(thread)}</strong>
                                  {props.renderActions(thread, EMPTY_PROCESSES)}
                                </div>
                              ))
                            : hasActions
                              ? props.renderActions(owner, ownerProcesses)
                              : null
                        }
                      />
                    ) : null}
                  </Fragment>
                );
              })}
            </tbody>
          </table>
          <p className="mr-lb-foot mr-muted">{leaderboardFootnote(snapshot)}</p>
        </>
      )}
    </>
  );
}

/** One column per minute. Gaps are periods with no readings. */
function MinutePeaks({
  snapshot,
  sort,
}: {
  snapshot: MachineResourceSnapshot;
  sort: LeaderboardSort;
}) {
  const history = snapshot.history;
  const latest = history?.at(-1);
  if (!history || !latest || history.length < 2) return null;
  const capacity = sort === "cpu" ? snapshot.totals.cpuCount : snapshot.totals.memoryTotalBytes;
  if (!capacity) return null;
  const metric = sort === "cpu" ? "CPU" : "RAM";
  const format = (n: number) =>
    sort === "cpu" ? formatCoreValue(n) + " cores" : formatGigabyteValue(n) + " GB";
  return (
    <details className="mr-history">
      <summary>{metric} peaks · last hour</summary>
      <div className="mr-history-bars">
        {history.map((point) => {
          const parts = point[sort];
          const ago = latest.minute - point.minute;
          const label = [
            ago === 0 ? "Now" : ago + " min ago",
            "Tasks " + format(parts[0]),
            "Persi app " + format(parts[1]),
            "Other " + format(parts[2]),
          ].join(" · ");
          return (
            <div
              key={point.minute}
              role="img"
              aria-label={label}
              title={label}
              style={{ gridColumn: 60 - ago }}
            >
              {(["task", "app", "other"] as const).map((kind, i) => (
                <span
                  key={kind}
                  className="mr-seg"
                  data-kind={kind}
                  style={{ height: (100 * parts[i]!) / capacity + "%" }}
                />
              ))}
            </div>
          );
        })}
      </div>
      <div className="mr-history-axis">
        <span>1 hour ago</span>
        <span>Gaps mean no readings</span>
        <span>Now</span>
      </div>
    </details>
  );
}

/** Whether `element` is on screen; always true where there is no observer. */
function useOnScreen(element: HTMLElement | null): boolean {
  const [onScreen, setOnScreen] = useState(() => typeof IntersectionObserver === "undefined");
  useEffect(() => {
    if (element === null || typeof IntersectionObserver === "undefined") return;
    const observer = new IntersectionObserver((entries) => {
      const entry = entries[entries.length - 1];
      if (entry !== undefined) setOnScreen(entry.isIntersecting);
    });
    observer.observe(element);
    return () => observer.disconnect();
  }, [element]);
  return onScreen;
}

/**
 * The live section on Overview. The full stream of the chosen machine is held
 * only while the section is on screen and the window is visible; another
 * machine is read over that machine's own connection.
 */
export function MachineResourceLeaderboard(): ReactNode {
  const primaryId = usePrimaryEnvironmentId();
  const { environments } = useEnvironments();
  const [chosenId, setChosenId] = useState<EnvironmentId | null>(null);
  const selectedId = chosenId ?? primaryId;
  const selected = environments.find((entry) => entry.environmentId === selectedId) ?? null;
  const machines = useMemo(
    () =>
      environments
        .filter(
          (entry) =>
            entry.connection.phase === "connected" ||
            entry.environmentId === selectedId ||
            entry.environmentId === primaryId,
        )
        .map((entry) => ({ environmentId: entry.environmentId, label: entry.label })),
    [environments, selectedId, primaryId],
  );
  const [section, setSection] = useState<HTMLElement | null>(null);
  const onScreen = useOnScreen(section);
  const connection = selected?.connection ?? null;
  const access = useEnvironmentScopeAccess(selectedId, AuthDiagnosticsReadScope, connection);
  const view = useMachineResources(selectedId, "full", onScreen);
  const canAct = useCanActOnMachine(selectedId);
  const capability =
    selected?.serverConfig == null
      ? null
      : selected.serverConfig.environment.capabilities.machineResources === true;
  const notice = leaderboardNotice({
    machineName: selected?.label ?? "This machine",
    connected: connection?.phase === "connected",
    capability,
    diagnosticsAccess: access,
    error: view.error,
    summary: view.snapshot,
  });

  // The pill's "Open leaderboard" link lands here with the hash.
  const hash = useLocation({ select: (location) => location.hash });
  const scrolledFor = useRef<string | null>(null);
  const endLanding = useRef<() => void>(() => {});
  useEffect(() => {
    if (section === null || hash !== MACHINE_RESOURCES_ANCHOR) {
      if (hash !== MACHINE_RESOURCES_ANCHOR) {
        scrolledFor.current = null;
        endLanding.current();
      }
      return;
    }
    if (scrolledFor.current === hash) return;
    scrolledFor.current = hash;
    // Not scrollIntoView: it also scrolls the clipped shell around the page (see the helper).
    // The rows may still be loading: the landing waits for them (see the helper).
    endLanding.current();
    endLanding.current = landOnPage(section, { smooth: !prefersReducedMotion(), margin: 12 });
  }, [hash, section]);
  // Leaving the page ends a landing still waiting for rows. Forgetting the hash lets a
  // remount (React runs effects twice in development) land again.
  useEffect(
    () => () => {
      endLanding.current();
      scrolledFor.current = null;
    },
    [],
  );

  return (
    <section
      ref={setSection}
      id={MACHINE_RESOURCES_ANCHOR}
      className="mr-lb"
      aria-labelledby="mr-lb-title"
    >
      <MachineResourceLeaderboardView
        machines={machines}
        selectedId={selectedId}
        onSelectMachine={setChosenId}
        notice={notice}
        snapshot={view.snapshot}
        canAct={canAct}
        renderActions={(owner, processes) =>
          selectedId === null ? null : (
            <OwnerActions environmentId={selectedId} owner={owner} processes={processes} />
          )
        }
      />
    </section>
  );
}

function LeaderboardDisk(props: { readonly totals: MachineResourceSnapshot["totals"] }): ReactNode {
  const disk = diskState(props.totals);
  return disk === null ? null : <DiskMeter disk={disk} />;
}
