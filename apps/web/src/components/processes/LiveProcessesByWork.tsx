import {
  AuthDiagnosticsReadScope,
  type EnvironmentId,
  type MachineResourceOwner,
  type MachineResourceProcess,
  type MachineResourceSnapshot,
} from "@specweave-studio/contracts";
import { Fragment, type ReactNode, useCallback, useMemo, useState } from "react";

import { useMachineResources } from "../../lib/machineResourcesState";
import { useServerConfigs } from "../../state/entities";
import { useEnvironment } from "../../state/environments";
import { useEnvironmentScopeAccess } from "../../state/session";
import { standaloneChatKeys } from "../../studio/standaloneChats";
import {
  formatCoreValue,
  formatGigabyteValue,
  leaderboardFootnote,
  leaderboardNotice,
  meterFromTotals,
  ownerActionItems,
  ownerDetail,
  ownerKindBadge,
  ownerLabel,
  processesByOwner,
  type ThreadPlace,
  type WorkGroup,
  type WorkGroupKind,
  workGroups,
} from "../machineResources/machineResources.logic";
import { diskState, persiOverhead, topConsumers } from "../machineResources/machineResources.work";
import { OwnerActions, useCanActOnMachine } from "../machineResources/OwnerActions";
import { OwnerProcessTree } from "../machineResources/OwnerProcessTree";
import { DiskMeter, ResourceLegend, ResourceMeter } from "../machineResources/ResourceMeter";
import { useSettingsProjectGroups } from "../settings/useSettingsProjectGroups";

const EMPTY_PROCESSES: ReadonlyArray<MachineResourceProcess> = [];
/** Work groups open by default; Persi itself, other apps and the system start closed. */
const OPEN_BY_DEFAULT: ReadonlySet<WorkGroupKind> = new Set([
  "project",
  "chats",
  "assistant",
  "other-threads",
  "shared",
]);

/** Where each project on `environmentId` sits in the sidebar: a project, chats or the assistant. */
function useThreadPlaces(environmentId: EnvironmentId | null) {
  const groups = useSettingsProjectGroups();
  const serverConfigs = useServerConfigs();
  return useMemo(() => {
    const scratchRootFor = (id: EnvironmentId) =>
      serverConfigs.get(id)?.scratchWorkspaceRoot ?? null;
    const members = groups.flatMap((group) => group.memberProjects);
    const chats = standaloneChatKeys(members, scratchRootFor);
    const places = new Map<string, ThreadPlace>();
    for (const group of groups) {
      const personal = group.memberProjects.some(
        (member) => member.workspaceSettings?.kind === "personal",
      );
      for (const member of group.memberProjects) {
        if (member.environmentId !== environmentId) continue;
        const key = `${member.environmentId}:${member.id}`;
        places.set(
          member.id,
          personal
            ? { kind: "assistant" }
            : chats.has(key)
              ? { kind: "chats" }
              : { kind: "project", key: group.projectKey, label: group.displayName },
        );
      }
    }
    return (projectId: string) => places.get(projectId);
  }, [environmentId, groups, serverConfigs]);
}

export interface LiveProcessesByWorkViewProps {
  readonly snapshot: MachineResourceSnapshot | null;
  readonly notice: string | null;
  readonly placeOf: (projectId: string) => ThreadPlace | undefined;
  readonly canAct: boolean;
  readonly renderActions: (
    owner: MachineResourceOwner,
    processes: ReadonlyArray<MachineResourceProcess>,
  ) => ReactNode;
}

/**
 * The whole machine by the work it runs (1920): projects with their threads, chats, the
 * personal assistant, the Persi app, other apps and the system. Each row's CPU and memory
 * is the sum of the owners under it, each counted once by the server. A thread opens to
 * its processes, collapsed by default.
 */
export function LiveProcessesByWorkView(props: LiveProcessesByWorkViewProps): ReactNode {
  const { snapshot } = props;
  const [toggled, setToggled] = useState<ReadonlySet<string>>(() => new Set());
  const toggle = useCallback((key: string) => {
    setToggled((current) => {
      const next = new Set(current);
      if (next.has(key)) next.delete(key);
      else next.add(key);
      return next;
    });
  }, []);
  const groups = useMemo(
    () => (snapshot === null ? [] : workGroups(snapshot.owners, props.placeOf)),
    [props.placeOf, snapshot],
  );
  const processes = useMemo(
    () => (snapshot === null ? null : processesByOwner(snapshot.processes, "cpu")),
    [snapshot],
  );
  const consumers = useMemo(() => (snapshot === null ? [] : topConsumers(snapshot)), [snapshot]);
  const disk = snapshot === null ? null : diskState(snapshot.totals);
  const groupOpen = (group: WorkGroup) =>
    OPEN_BY_DEFAULT.has(group.kind) !== toggled.has(`group:${group.key}`);

  return (
    <section className="mr-lb" aria-labelledby="lp-by-work-title">
      <div className="mr-lb-head">
        <h2 id="lp-by-work-title">By work</h2>
      </div>
      {snapshot === null || processes === null || props.notice !== null ? (
        <p className="mr-lb-notice" role="status">
          {props.notice}
        </p>
      ) : (
        <>
          <div className="mr-lb-meters">
            <ResourceMeter meter={meterFromTotals(snapshot, "cpu")} />
            <ResourceMeter meter={meterFromTotals(snapshot, "memory")} />
            {disk === null ? null : <DiskMeter disk={disk} />}
          </div>
          <ResourceLegend />
          <p className="mr-muted mr-overhead">{persiOverhead(snapshot.totals)}</p>
          {consumers.length === 0 ? null : (
            <section className="mr-top" aria-labelledby="lp-top-title">
              <h3 id="lp-top-title" className="mr-section-title">
                Using the most CPU right now
              </h3>
              <ol className="mr-top-list">
                {consumers.map((consumer) => (
                  <li key={consumer.key} data-finished={consumer.finished ? "" : undefined}>
                    <span className="mr-top-name">
                      <strong>{consumer.name}</strong>
                      {consumer.detail === null ? null : (
                        <span className="mr-muted"> · {consumer.detail}</span>
                      )}
                    </span>
                    <span className="mr-top-owner mr-muted">
                      {consumer.projectTitle === null ? "" : `${consumer.projectTitle} › `}
                      {consumer.ownerLabel}
                    </span>
                    <span className="mr-num">{formatCoreValue(consumer.cpuCores)} cores</span>
                    <span className="mr-num mr-muted">
                      {consumer.finished ? "" : `${formatGigabyteValue(consumer.memoryBytes)} GB`}
                    </span>
                  </li>
                ))}
              </ol>
            </section>
          )}
          <table className="mr-lb-table">
            <thead>
              <tr>
                <th scope="col">Work</th>
                <th scope="col" className="mr-lb-r mr-lb-procs">
                  Processes
                </th>
                <th scope="col" className="mr-lb-r">
                  CPU, cores
                </th>
                <th scope="col" className="mr-lb-r">
                  Memory, GB
                </th>
              </tr>
            </thead>
            <tbody>
              {groups.map((group) => {
                const open = groupOpen(group);
                return (
                  <Fragment key={group.key}>
                    <tr className="mr-lb-owner" data-work-group={group.kind}>
                      <td>
                        <button
                          type="button"
                          className="mr-lb-toggle"
                          aria-expanded={open}
                          onClick={() => toggle(`group:${group.key}`)}
                        >
                          <span className="mr-lb-twisty" aria-hidden>
                            ▸
                          </span>
                          <span className="mr-lb-label">{group.label}</span>
                        </button>
                        <span className="mr-lb-sub">
                          <span>
                            {group.owners.length}{" "}
                            {group.kind === "project" ||
                            group.kind === "chats" ||
                            group.kind === "assistant" ||
                            group.kind === "other-threads"
                              ? group.owners.length === 1
                                ? "thread"
                                : "threads"
                              : group.kind === "apps"
                                ? group.owners.length === 1
                                  ? "app"
                                  : "apps"
                                : group.owners.length === 1
                                  ? "owner"
                                  : "owners"}
                            {group.workingCount > 0 ? ` · ${group.workingCount} working` : ""}
                          </span>
                        </span>
                      </td>
                      <td className="mr-lb-r mr-num mr-lb-procs">{group.processCount}</td>
                      <td className="mr-lb-r mr-num">{formatCoreValue(group.cpuCores)}</td>
                      <td className="mr-lb-r mr-num">{formatGigabyteValue(group.memoryBytes)}</td>
                    </tr>
                    {open
                      ? group.owners.map((owner) => (
                          <OwnerRow
                            key={owner.id}
                            owner={owner}
                            processes={processes.get(owner.id) ?? EMPTY_PROCESSES}
                            participants={sharedParticipants(owner, snapshot.owners)}
                            flagged={
                              owner.id === snapshot.hotOwnerId ||
                              owner.flags.includes("hidden-preview")
                            }
                            open={toggled.has(`owner:${owner.id}`)}
                            onToggle={() => toggle(`owner:${owner.id}`)}
                            canAct={props.canAct}
                            renderActions={props.renderActions}
                          />
                        ))
                      : null}
                  </Fragment>
                );
              })}
            </tbody>
          </table>
          <p className="mr-lb-foot mr-muted">
            {leaderboardFootnote(snapshot)} Each process is counted once, under the work that
            started it.
          </p>
        </>
      )}
    </section>
  );
}

/**
 * The threads sharing a browser, with only their preview controls and navigation, as on
 * the Overview leaderboard: stopping a thread or closing its terminal does not belong here.
 */
function sharedParticipants(
  owner: MachineResourceOwner,
  owners: ReadonlyArray<MachineResourceOwner>,
): ReadonlyArray<MachineResourceOwner> {
  return (
    owner.sharedThreadIds?.flatMap((id) => {
      const thread = owners.find(
        (candidate) => !candidate.sharedThreadIds && candidate.threadId === id,
      );
      if (!thread) return [];
      return [
        {
          ...thread,
          actions: thread.actions.filter(
            (action) => action !== "stop-thread" && action !== "close-terminal",
          ),
        },
      ];
    }) ?? []
  );
}

function OwnerRow(props: {
  readonly owner: MachineResourceOwner;
  readonly processes: ReadonlyArray<MachineResourceProcess>;
  readonly participants: ReadonlyArray<MachineResourceOwner>;
  readonly flagged: boolean;
  readonly open: boolean;
  readonly onToggle: () => void;
  readonly canAct: boolean;
  readonly renderActions: LiveProcessesByWorkViewProps["renderActions"];
}): ReactNode {
  const { owner, processes, participants } = props;
  const hasActions = ownerActionItems(owner, processes, props.canAct).length > 0;
  const expandable = owner.processCount > 0 || hasActions || participants.length > 0;
  const open = expandable && props.open;
  const detail = ownerDetail(owner);
  const name = (
    <>
      {owner.threadWorking === undefined ? null : (
        <span
          className="mr-status"
          data-working={owner.threadWorking ? "" : undefined}
          aria-hidden
        />
      )}
      <span className="mr-badge" data-badge={ownerKindBadge(owner.kind).toLowerCase()}>
        {ownerKindBadge(owner.kind)}
      </span>
      <span className="mr-lb-label">{ownerLabel(owner)}</span>
    </>
  );
  return (
    <>
      <tr
        className="mr-lb-owner"
        data-kind={owner.kind}
        data-flagged={props.flagged ? "" : undefined}
        data-open={open ? "" : undefined}
      >
        <td>
          <div style={{ paddingInlineStart: 18 }}>
            {expandable ? (
              <button
                type="button"
                className="mr-lb-toggle"
                aria-expanded={open}
                onClick={props.onToggle}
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
          </div>
        </td>
        <td className="mr-lb-r mr-num mr-lb-procs">{owner.processCount}</td>
        <td className="mr-lb-r mr-num">{formatCoreValue(owner.cpuCores)}</td>
        <td className="mr-lb-r mr-num">{formatGigabyteValue(owner.memoryBytes)}</td>
      </tr>
      {open ? (
        <OwnerProcessTree
          owner={owner}
          processes={processes}
          actions={
            participants.length > 0
              ? participants.map((thread) => (
                  <div key={thread.id} className="mr-shared-thread">
                    <strong>{ownerLabel(thread)}</strong>
                    {props.renderActions(thread, EMPTY_PROCESSES)}
                  </div>
                ))
              : hasActions
                ? props.renderActions(owner, processes)
                : null
          }
        />
      ) : null}
    </>
  );
}

/** "By work" for one machine, over the same stream as the Overview leaderboard. */
export function LiveProcessesByWork(props: {
  readonly environmentId: EnvironmentId | null;
}): ReactNode {
  const { environmentId } = props;
  const environment = useEnvironment(environmentId);
  const connection = environment?.connection ?? null;
  const access = useEnvironmentScopeAccess(environmentId, AuthDiagnosticsReadScope, connection);
  const view = useMachineResources(environmentId, "full");
  const canAct = useCanActOnMachine(environmentId);
  const placeOf = useThreadPlaces(environmentId);
  const capability =
    environment?.serverConfig == null
      ? null
      : environment.serverConfig.environment.capabilities.machineResources === true;
  const notice = leaderboardNotice({
    machineName: environment?.label ?? "This machine",
    connected: connection?.phase === "connected",
    capability,
    diagnosticsAccess: access,
    error: view.error,
    summary: view.snapshot,
  });
  return (
    <LiveProcessesByWorkView
      snapshot={view.snapshot}
      notice={notice}
      placeOf={placeOf}
      canAct={canAct}
      renderActions={(owner, processes) =>
        environmentId === null ? null : (
          <OwnerActions environmentId={environmentId} owner={owner} processes={processes} />
        )
      }
    />
  );
}
