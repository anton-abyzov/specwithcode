import type {
  EnvironmentId,
  MachineResourceOwner,
  MachineResourceSnapshot,
  MachineResourceSummary,
} from "@specweave-studio/contracts";
import { useNavigate } from "@tanstack/react-router";
import { type ReactNode, useCallback, useId, useState } from "react";

import { useOpenChat } from "../../hooks/useOpenChat";
import { useMachineResources } from "../../lib/machineResourcesState";
import { prefersReducedMotion, scrollPageTo } from "../../lib/scrollWithinPage";
import { usePrimaryEnvironmentId } from "../../state/environments";
import { useWindowMachineName } from "../sidebar/SidebarWindowMachine";
import { Popover, PopoverPopup, PopoverTrigger } from "../ui/popover";
import {
  formatCores,
  formatGigabytes,
  MACHINE_RESOURCES_ANCHOR,
  nextPopoverState,
  ownerDetail,
  ownerKindBadge,
  ownerLabel,
  ownerThreadToOpen,
  type PillState,
  pillState,
  POPOVER_CLOSED,
  type PopoverPinState,
  popoverHeader,
  updatesEvery,
} from "./machineResources.logic";
import {
  diskState,
  ownerProcessList,
  persiOverhead,
  type ProcessList,
  projectProcessList,
  POPOVER_PROCESS_LIMIT as POPOVER_ROWS_SHOWN,
  projectRows,
} from "./machineResources.work";
import { DiskMeter, MiniMeter, ResourceLegend, ResourceMeter } from "./ResourceMeter";

/**
 * The top bar's machine pill (1904 AC-09): how busy the window's own machine is,
 * split into Persi tasks, the Persi app and everything else, and who is using
 * it when one owner takes over. Hover opens the details; a click pins them.
 * Nothing at all renders on a server without the stream.
 */
export function MachineResourcePill(props: {
  /** Where it sits: the Overview header pushes it to the right. */
  readonly placement?: "project" | "overview";
}): ReactNode {
  const environmentId = usePrimaryEnvironmentId();
  const { summary } = useMachineResources(environmentId, "summary");
  const machineName = useWindowMachineName();
  const openChat = useOpenChat();
  const navigate = useNavigate();
  const state = pillState(summary);
  const openThread = useCallback(
    (owner: MachineResourceOwner) => {
      const threadId = ownerThreadToOpen(owner);
      if (environmentId === null || threadId === undefined) return;
      void openChat({
        environmentId,
        threadId,
        ...(owner.projectId === undefined ? {} : { projectId: owner.projectId }),
      });
    },
    [environmentId, openChat],
  );
  const openLeaderboard = useCallback(() => {
    // The leaderboard scrolls itself into place; the router's own jump would move the shell too.
    // Already on Overview: the hash may still be there from the last visit, so nothing would
    // react to setting it again. Scroll the section itself.
    const section =
      typeof document === "undefined" ? null : document.getElementById(MACHINE_RESOURCES_ANCHOR);
    if (section !== null) {
      scrollPageTo(section, { smooth: !prefersReducedMotion(), margin: 12 });
      return;
    }
    void navigate({ to: "/", hash: MACHINE_RESOURCES_ANCHOR, hashScrollIntoView: false });
  }, [navigate]);
  const processSource = useCallback<ProcessSource>(
    (active, render) => (
      <LiveProcesses environmentId={environmentId} active={active} render={render} />
    ),
    [environmentId],
  );
  if (summary === null || state === null) return null;
  return (
    <MachineResourcePillView
      placement={props.placement ?? "project"}
      processSource={processSource}
      state={state}
      summary={summary}
      machineName={machineName ?? "This machine"}
      onOpenThread={openThread}
      onOpenLeaderboard={openLeaderboard}
    />
  );
}

/**
 * Where an open row's processes come from. The summary the pill lives on has none, so the
 * full reading is asked for only while a row is open inside an open popover.
 */
export type ProcessSource = (
  /** Whether any row is open. The element it returns keeps one shape either way. */
  active: boolean,
  render: (snapshot: MachineResourceSnapshot | null) => ReactNode,
) => ReactNode;

const NO_PROCESSES: ProcessSource = (_active, render) => render(null);

function LiveProcesses(props: {
  readonly environmentId: EnvironmentId | null;
  readonly active: boolean;
  readonly render: (snapshot: MachineResourceSnapshot | null) => ReactNode;
}): ReactNode {
  // Always mounted, so opening the first row or closing the last never rebuilds the popover
  // (that would drop keyboard focus and the scroll position). Only the stream comes and goes.
  const { snapshot } = useMachineResources(props.environmentId, "full", props.active);
  return props.render(props.active ? snapshot : null);
}

/** Which rows are open and which show every process. Kept while the pill is on screen. */
interface OpenRows {
  readonly open: ReadonlySet<string>;
  readonly all: ReadonlySet<string>;
}

const toggled = (set: ReadonlySet<string>, key: string): ReadonlySet<string> => {
  const next = new Set(set);
  if (!next.delete(key)) next.add(key);
  return next;
};

export function MachineResourcePillView(props: {
  readonly state: PillState;
  readonly summary: MachineResourceSummary;
  readonly machineName: string;
  readonly onOpenThread: (owner: MachineResourceOwner) => void;
  readonly onOpenLeaderboard: () => void;
  readonly placement?: "project" | "overview";
  readonly processSource?: ProcessSource;
  /** Row keys open at first: an owner id, or `project:<id>`. */
  readonly initialOpen?: ReadonlyArray<string>;
}): ReactNode {
  const { state } = props;
  const [popover, setPopover] = useState<PopoverPinState>(POPOVER_CLOSED);
  // Here, not in the popover body: the rows stay open across readings and across closing it.
  const [rows, setRows] = useState<OpenRows>(() => ({
    open: new Set(props.initialOpen ?? []),
    all: new Set(),
  }));
  const close = () => setPopover(POPOVER_CLOSED);
  return (
    <Popover
      open={popover.open}
      onOpenChange={(open, details) =>
        setPopover((current) => nextPopoverState(current, { open, reason: details.reason }))
      }
    >
      <PopoverTrigger
        openOnHover
        delay={150}
        closeDelay={200}
        render={
          <button
            type="button"
            className="mr-pill"
            data-placement={props.placement ?? "project"}
            data-tone={state.tone}
            data-pinned={popover.pinned ? "" : undefined}
            aria-label={state.ariaLabel}
          >
            {state.tone === "quiet" ? null : <span className="mr-dot" aria-hidden />}
            <MiniMeter meter={state.cpu} />
            <span className="mr-pill-label mr-num" aria-hidden>
              {state.text}
            </span>
          </button>
        }
      />
      <PopoverPopup aria-label="Machine resources" width="lg" padding="compact" align="end">
        <MachineResourcePopoverBody
          state={state}
          summary={props.summary}
          machineName={props.machineName}
          rows={rows}
          onToggleRow={(key) =>
            setRows((current) => ({ ...current, open: toggled(current.open, key) }))
          }
          onShowAll={(key) =>
            setRows((current) => ({ ...current, all: toggled(current.all, key) }))
          }
          processSource={props.processSource ?? NO_PROCESSES}
          onOpenThread={(owner) => {
            close();
            props.onOpenThread(owner);
          }}
          onOpenLeaderboard={() => {
            close();
            props.onOpenLeaderboard();
          }}
        />
      </PopoverPopup>
    </Popover>
  );
}

export function MachineResourcePopoverBody(props: {
  readonly state: PillState;
  readonly summary: MachineResourceSummary;
  readonly machineName: string;
  readonly onOpenThread: (owner: MachineResourceOwner) => void;
  readonly onOpenLeaderboard: () => void;
  readonly rows: OpenRows;
  readonly onToggleRow: (key: string) => void;
  readonly onShowAll: (key: string) => void;
  readonly processSource: ProcessSource;
}): ReactNode {
  const { state, summary, rows } = props;
  const disk = diskState(summary.totals);
  const projects = projectRows(summary);
  // With the project rollup above, three owners keep the popover on a small screen; the hot
  // owner always stays.
  const limit = projects.length > 0 ? 3 : 5;
  const owners = summary.topOwners.filter(
    (owner, index) => index < limit || owner.id === summary.hotOwnerId,
  );
  const projectsTitleId = useId();
  const anyOpen =
    owners.some((owner) => rows.open.has(owner.id)) ||
    projects.some((project) => rows.open.has(`project:${project.key}`));
  // One subscription for every open row, and none while all are closed.
  return props.processSource(anyOpen, body);

  function body(snapshot: MachineResourceSnapshot | null): ReactNode {
    return (
      <div className="mr-popover">
        <header className="mr-popover-head">
          <strong>{popoverHeader(props.machineName, summary.totals)}</strong>
        </header>
        <ResourceMeter meter={state.cpu} />
        <ResourceMeter meter={state.memory} />
        {disk === null ? null : <DiskMeter disk={disk} />}
        <ResourceLegend />
        <p className="mr-muted mr-overhead">{persiOverhead(summary.totals)}</p>
        {projects.length === 0 ? null : (
          <section aria-labelledby={projectsTitleId}>
            <h3 id={projectsTitleId} className="mr-section-title">
              By project
            </h3>
            <ul className="mr-owners" aria-label="Busiest projects on this machine">
              {projects.map((project) => {
                const key = `project:${project.key}`;
                const open = rows.open.has(key);
                return (
                  <li key={project.key} className="mr-owner" data-kind="project">
                    <RowToggle
                      open={open}
                      label={project.label}
                      onToggle={() => props.onToggleRow(key)}
                      lead={
                        <span
                          className="mr-status"
                          data-working={project.working ? "" : undefined}
                          aria-hidden
                        />
                      }
                      list={
                        open
                          ? projectProcessList(project.project, snapshot, rows.all.has(key))
                          : null
                      }
                      onShowAll={() => props.onShowAll(key)}
                      onOpenLeaderboard={props.onOpenLeaderboard}
                    >
                      <span className="mr-num">{project.cpu}</span>
                      <span className="mr-num">{project.memory}</span>
                      <span className="mr-owner-sub">
                        <span>{project.detail}</span>
                      </span>
                    </RowToggle>
                  </li>
                );
              })}
            </ul>
          </section>
        )}
        {projects.length === 0 || owners.length === 0 ? null : (
          <h3 className="mr-section-title">Top users</h3>
        )}
        {owners.length === 0 ? (
          <p className="mr-muted mr-empty">Nothing stands out on this machine.</p>
        ) : (
          <ul className="mr-owners" aria-label="Top users of this machine">
            {owners.map((owner) => (
              <OwnerRow
                key={owner.id}
                owner={owner}
                hot={owner.id === summary.hotOwnerId}
                onOpenThread={props.onOpenThread}
                open={rows.open.has(owner.id)}
                list={
                  rows.open.has(owner.id)
                    ? ownerProcessList(owner, snapshot, rows.all.has(owner.id))
                    : null
                }
                onToggle={() => props.onToggleRow(owner.id)}
                onShowAll={() => props.onShowAll(owner.id)}
                onOpenLeaderboard={props.onOpenLeaderboard}
              />
            ))}
          </ul>
        )}
        <footer className="mr-popover-foot">
          <span className="mr-muted">{updatesEvery(summary.intervalMs)}</span>
          <button type="button" className="mr-link" onClick={props.onOpenLeaderboard}>
            Open leaderboard
          </button>
        </footer>
      </div>
    );
  }
}

/**
 * A row's first line as one button with a chevron: it opens the row's processes right under
 * it. "Open thread" stays a separate link in the line below, outside the button.
 */
function RowToggle(props: {
  readonly open: boolean;
  readonly label: string;
  readonly lead: ReactNode;
  readonly onToggle: () => void;
  /** Null while the row is closed. */
  readonly list: ProcessList | null;
  readonly onShowAll: () => void;
  readonly onOpenLeaderboard: () => void;
  /** The figures and the line under the name. */
  readonly children: ReactNode;
}): ReactNode {
  const listId = useId();
  const { list } = props;
  return (
    <>
      <button
        type="button"
        className="mr-owner-name mr-owner-toggle"
        aria-expanded={props.open}
        aria-controls={props.open ? listId : undefined}
        aria-label={`${props.label}: ${props.open ? "hide" : "show"} processes`}
        onClick={props.onToggle}
      >
        <span className="mr-chevron" data-open={props.open ? "" : undefined} aria-hidden />
        {props.lead}
        <span className="mr-owner-label">{props.label}</span>
      </button>
      {props.children}
      {list === null ? null : (
        <div className="mr-procs" id={listId}>
          {list.note === null ? null : <p className="mr-procs-note">{list.note}</p>}
          {!list.ready ? (
            <p className="mr-muted" role="status">
              Reading processes…
            </p>
          ) : (
            <>
              {list.lines.length === 0 && list.unlisted === 0 ? (
                <p className="mr-muted">No processes of its own right now.</p>
              ) : null}
              {list.lines.length === 0 ? null : (
                <ul
                  className="mr-proc-list"
                  aria-label={`Processes of ${props.label}, busiest first`}
                >
                  {list.lines.map((line) => (
                    <li key={line.key} data-finished={line.finished ? "" : undefined}>
                      <span className="mr-proc-name">{line.title}</span>
                      <span className="mr-num">{line.cpu}</span>
                      <span className="mr-num">{line.memory ?? "–"}</span>
                      {line.detail === null || line.detail === "" ? null : (
                        <span className="mr-proc-detail">{line.detail}</span>
                      )}
                    </li>
                  ))}
                </ul>
              )}
              <p className="mr-procs-more">
                {list.hidden > 0 ? (
                  <button type="button" className="mr-link" onClick={props.onShowAll}>
                    Show {list.hidden} more
                  </button>
                ) : list.lines.length > POPOVER_ROWS_SHOWN ? (
                  <button type="button" className="mr-link" onClick={props.onShowAll}>
                    Show fewer
                  </button>
                ) : null}
                {list.unlisted > 0 ? (
                  <span className="mr-muted">
                    {list.lines.length === 0
                      ? `${list.unlisted} small ${list.unlisted === 1 ? "process" : "processes"}, counted in the total`
                      : `and ${list.unlisted} smaller, counted in the total`}
                  </span>
                ) : null}
                {list.unlisted > 0 ? (
                  <button type="button" className="mr-link" onClick={props.onOpenLeaderboard}>
                    See all
                  </button>
                ) : null}
              </p>
            </>
          )}
        </div>
      )}
    </>
  );
}

function OwnerRow(props: {
  readonly owner: MachineResourceOwner;
  readonly hot: boolean;
  readonly onOpenThread: (owner: MachineResourceOwner) => void;
  readonly open: boolean;
  readonly list: ProcessList | null;
  readonly onToggle: () => void;
  readonly onShowAll: () => void;
  readonly onOpenLeaderboard: () => void;
}): ReactNode {
  const { owner } = props;
  const detail = ownerDetail(owner);
  const badge = ownerKindBadge(owner.kind);
  const canOpen = ownerThreadToOpen(owner) !== undefined;
  return (
    <li className="mr-owner" data-kind={owner.kind} data-hot={props.hot ? "" : undefined}>
      <RowToggle
        open={props.open}
        label={ownerLabel(owner)}
        onToggle={props.onToggle}
        lead={
          <span className="mr-badge" data-badge={badge.toLowerCase()}>
            {badge}
          </span>
        }
        list={props.list}
        onShowAll={props.onShowAll}
        onOpenLeaderboard={props.onOpenLeaderboard}
      >
        <span className="mr-num">{formatCores(owner.cpuCores)}</span>
        <span className="mr-num">{formatGigabytes(owner.memoryBytes)}</span>
        <span className="mr-owner-sub">
          {detail.warnings.map((warning) => (
            <span key={warning} className="mr-warn">
              {warning}
            </span>
          ))}
          <span>{detail.text}</span>
          {canOpen ? (
            <button type="button" className="mr-link" onClick={() => props.onOpenThread(owner)}>
              Open thread
            </button>
          ) : null}
        </span>
      </RowToggle>
    </li>
  );
}
