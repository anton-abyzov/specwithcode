import type { MachineResourceOwner, MachineResourceSummary } from "@specweave-studio/contracts";
import { useNavigate } from "@tanstack/react-router";
import { type ReactNode, useCallback, useState } from "react";

import { useOpenChat } from "../../hooks/useOpenChat";
import { useMachineResources } from "../../lib/machineResourcesState";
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
import { diskState, persiOverhead, projectRows } from "./machineResources.work";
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
    void navigate({ to: "/", hash: MACHINE_RESOURCES_ANCHOR });
  }, [navigate]);
  if (summary === null || state === null) return null;
  return (
    <MachineResourcePillView
      placement={props.placement ?? "project"}
      state={state}
      summary={summary}
      machineName={machineName ?? "This machine"}
      onOpenThread={openThread}
      onOpenLeaderboard={openLeaderboard}
    />
  );
}

export function MachineResourcePillView(props: {
  readonly state: PillState;
  readonly summary: MachineResourceSummary;
  readonly machineName: string;
  readonly onOpenThread: (owner: MachineResourceOwner) => void;
  readonly onOpenLeaderboard: () => void;
  readonly placement?: "project" | "overview";
}): ReactNode {
  const { state } = props;
  const [popover, setPopover] = useState<PopoverPinState>(POPOVER_CLOSED);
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
}): ReactNode {
  const { state, summary } = props;
  const disk = diskState(summary.totals);
  const projects = projectRows(summary);
  // With the project rollup above, three owners keep the popover on a small screen; the hot
  // owner always stays.
  const limit = projects.length > 0 ? 3 : 5;
  const owners = summary.topOwners.filter(
    (owner, index) => index < limit || owner.id === summary.hotOwnerId,
  );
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
        <section aria-labelledby="mr-popover-projects">
          <h3 id="mr-popover-projects" className="mr-section-title">
            By project
          </h3>
          <ul className="mr-owners" aria-label="Busiest projects on this machine">
            {projects.map((project) => (
              <li key={project.key} className="mr-owner" data-kind="project">
                <span className="mr-owner-name">
                  <span
                    className="mr-status"
                    data-working={project.working ? "" : undefined}
                    aria-hidden
                  />
                  <span className="mr-owner-label">{project.label}</span>
                </span>
                <span className="mr-num">{project.cpu}</span>
                <span className="mr-num">{project.memory}</span>
                <span className="mr-owner-sub">
                  <span>{project.detail}</span>
                </span>
              </li>
            ))}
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

function OwnerRow(props: {
  readonly owner: MachineResourceOwner;
  readonly hot: boolean;
  readonly onOpenThread: (owner: MachineResourceOwner) => void;
}): ReactNode {
  const { owner } = props;
  const detail = ownerDetail(owner);
  const badge = ownerKindBadge(owner.kind);
  const canOpen = ownerThreadToOpen(owner) !== undefined;
  return (
    <li className="mr-owner" data-kind={owner.kind} data-hot={props.hot ? "" : undefined}>
      <span className="mr-owner-name">
        <span className="mr-badge" data-badge={badge.toLowerCase()}>
          {badge}
        </span>
        <span className="mr-owner-label">{ownerLabel(owner)}</span>
      </span>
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
    </li>
  );
}
