import { renderRich } from "../../i18n/rich";
import { useLocale, useTx } from "../../i18n";
import { CommandLineCard } from "./CommandLineCard";
import { ConnectionsSettings } from "./ConnectionsSettings";
import type { FleetMachineCardExtras } from "./StudioFleetConnections";
import { MachineRemoteControl } from "./MachineRemoteControl";
import { MachineScreenReadiness } from "../screenShare/MachineScreenReadiness";
import { ScreenShareSettings } from "../screenShare/ScreenShareSettings";
import { ViewScreenButton } from "../screenShare/ViewScreenButton";
import { AuthAccessWriteScope, type EnvironmentId } from "@specweave-studio/contracts";
import type {
  StudioFleetMachine,
  StudioFleetWorkerAccess,
} from "@specweave-studio/contracts/studioFleet";
import { Link } from "@tanstack/react-router";
import { ChevronDownIcon, EllipsisIcon, RefreshCwIcon } from "lucide-react";
import {
  createContext,
  type ReactNode,
  useContext,
  useEffect,
  useId,
  useMemo,
  useRef,
  useState,
} from "react";

import { isThisMachineTarget } from "../../connection/desktopLocal";
import { isElectron } from "../../env";
import { requestConfirmDialog } from "../../confirmDialog";
import { displayFolder } from "../../lib/displayFolder";
import { machineStatus } from "../../lib/machineStatus";
import { useProjects, useServerConfigs } from "../../state/entities";
import {
  useEnvironments,
  usePrimaryEnvironmentId,
  useRelayEnvironmentDiscovery,
} from "../../state/environments";
import { useEnvironmentScope } from "../../state/session";
import { addVisibleMachineToStudioFleet, useMachineWorkGrants } from "../../studio/fleet";
import { fleetMachineHasTailnetAddress } from "../../studio/fleetAutoConnect";
import { accessLabel } from "../../studio/fleetWorkers";
import {
  useAccountAutoConnectStates,
  requestAccountMachineConnect,
} from "../../studio/grantedAccountMachines";
import {
  machineColorProps,
  useKnownMachineIdentities,
  useMachineIdentities,
  useMachineIdentity,
} from "../../studio/machineIdentity";
import { useMachineNickname, useMachineNicknames } from "../../studio/machineNickname";
import { useHostLimitBlocks } from "../studio/shell/HostLimits";
import { Badge } from "../ui/badge";
import { Menu, MenuItem, MenuPopup, MenuTrigger } from "../ui/menu";
import { Button } from "../ui/button";
import { MiddleTruncate } from "../ui/middle-truncate";
import { Popover, PopoverPopup, PopoverTitle, PopoverTrigger } from "../ui/popover";
import { Tooltip, TooltipPopup, TooltipTrigger } from "../ui/tooltip";
import { ArchivedDisclosure } from "./ArchivedDisclosure";
import { MachineDot } from "../MachineDot";
import { MachineColorButton } from "./MachineColor";
import { RenameMachineDialog } from "./RenameMachineDialog";
import { stackedThreadToast, toastManager } from "../ui/toast";
import {
  buildMachineRows,
  type MachineProject,
  type MachineRowModel,
  type MachineSeen,
  withAccountConnectState,
} from "./machinesSettings.logic";
import { withReadableGrantLabels } from "./machineWorkGrants.logic";
import { AccountJoinCard } from "./AccountJoinCard";
import {
  AddProjectToMachine,
  AddProjectToMachineDialog,
  type AddProjectTarget,
} from "./AddProjectToMachine";
import { RemoteWaitingDevices } from "../devices/ConnectDeviceHosts";
import { ConnectDevicesSection } from "./ConnectDevicesSection";
import {
  MachineHardwareLoadLine,
  MachineSetupState,
  MachineSummary,
  type MachineSetup,
} from "./MachineSummary";
import { MachineWorkGrants } from "./MachineWorkGrants";
import { ConnectBothWays } from "./ConnectBothWays";
import { DetailLine } from "./DetailLine";
import { AccountsLine } from "./MachineAccountsLine";
import {
  DirectionRow,
  IncomingButton,
  OutgoingButton,
  useWorkGrantChanges,
  type WorkGrantChanges,
} from "./MachineCardDirections";
import { incomingLine, outgoingLine } from "./machineDirections.logic";
import { AwayAccessRequestsAll } from "../away/AwayAccessRequests";
import { HandoffModeSettings } from "./HandoffModeSettings";
import { IncomingWorkerAction } from "./IncomingWorkerSetup";
import { useGrantExpiryRefresh } from "./useGrantExpiryRefresh";
import { WaitingJoinCodes } from "./WaitingJoinCodes";
import { isPhoneConnectShown, PhoneConnectSettings } from "./PhoneConnectSettings";
import { SettingHelp } from "./SettingHelp";
import {
  scrollToSettingsTarget,
  SettingsPageContainer,
  SettingsSection,
  TeamRulesLabel,
} from "./settingsLayout";
import { TeamRulesInert } from "./TeamRulesLock";
import { ThisMachineAdvanced } from "./ThisMachineAdvanced";
import { usePrimaryFleet } from "./usePrimaryFleet";
import { useReplacedMachineRecords } from "./useReplacedMachineRecords";
import { RemoveOldRecord } from "./RemoveOldRecord";
import { CloudEnvironmentsSection } from "./CloudEnvironmentsSection";

export type { MachineRowModel } from "./machinesSettings.logic";
export { ConnectBothWaysView, type CreatedLink } from "./ConnectBothWays";

/**
 * Settings > Machines, in one order: this machine and its one next step, your
 * phone, the other machines, who may run work here, then everything most
 * people never change, folded.
 */
export function MachinesSettingsPanel() {
  const tx = useTx();
  const fleet = usePrimaryFleet();
  const rawGrants = useMachineWorkGrants(fleet.primaryEnvironmentId);
  const { environments } = useEnvironments();
  const machineName = useMachineNicknames();
  // A coordinator the server cannot name gets a name this app knows, else a short id.
  const labeledSnapshot = useMemo(
    () =>
      withReadableGrantLabels(rawGrants.snapshot, (id) =>
        machineName(id, environments.find((entry) => entry.environmentId === id)?.label),
      ),
    [rawGrants.snapshot, environments, machineName],
  );
  const grants = { ...rawGrants, snapshot: labeledSnapshot };
  useGrantExpiryRefresh(rawGrants.snapshot, rawGrants.refresh);
  const grantChanges = useWorkGrantChanges(fleet.primaryEnvironmentId, grants);
  const hereLabel = fleet.primaryEnvironmentId
    ? machineName(
        fleet.primaryEnvironmentId,
        environments.find((entry) => entry.environmentId === fleet.primaryEnvironmentId)?.label ??
          "this machine",
      )
    : "this machine";
  const projects = useProjects();
  const configs = useServerConfigs();
  // Read once: the page shows sign-ins, not countdowns, so it never ticks.
  const [now] = useState(Date.now);
  const hostBlocks = useHostLimitBlocks(null, now);
  const [pending, setPending] = useState<EnvironmentId | null>(null);
  // The add dialog is the page's, not a card's: a card can leave the list while a clone runs.
  const [addingProject, setAddingProject] = useState<AddProjectTarget | null>(null);
  const [error, setError] = useState<string | null>(null);

  const accountStates = useAccountAutoConnectStates();
  const accountMachines = useRelayEnvironmentDiscovery().environments;
  const replaced = useReplacedMachineRecords(fleet.snapshot, fleet.primaryEnvironmentId);
  const builtRows = useMemo(
    () =>
      buildMachineRows({
        environments: environments.map((environment) => ({
          environmentId: environment.environmentId,
          label: environment.label,
          phase: environment.connection?.phase ?? "disconnected",
          statusText: environment.connection
            ? machineStatus(environment.connection, true, isThisMachineTarget(environment.entry))
                .text
            : "Not connected",
          teamRules: environment.serverConfig?.teamRules,
          configKnown: environment.serverConfig != null,
        })),
        primaryEnvironmentId: fleet.primaryEnvironmentId,
        fleet: fleet.snapshot,
        savedOrigins: fleet.savedOrigins,
        canPair: fleet.canPair,
        projects,
        hostBlocks,
        workGrants: grants.snapshot,
        scratchRootFor: (id) => configs.get(id)?.scratchWorkspaceRoot,
        displayName: machineName,
        replaced,
      }),
    [environments, fleet, hostBlocks, projects, grants.snapshot, configs, machineName, replaced],
  );
  const savedIds = useMemo(
    () => new Set<string>(environments.map((environment) => environment.environmentId)),
    [environments],
  );
  // Connect-only machines that allowed this one are saved over Connect, not paired.
  const rows = useMemo(
    () =>
      builtRows.map((row) =>
        withAccountConnectState(
          row,
          accountStates.get(row.environmentId),
          // Also while the account list is read again and is empty for a moment.
          accountMachines.has(row.environmentId) || accountStates.has(row.environmentId),
          savedIds.has(row.environmentId),
        ),
      ),
    [accountMachines, accountStates, builtRows, savedIds],
  );

  async function connect(machine: StudioFleetMachine) {
    if (pending) return;
    // A Connect-only machine of this account is saved over Connect, not paired.
    if (
      !fleetMachineHasTailnetAddress(machine) &&
      // A saved machine's Connect updates its address through the pairing below.
      !savedIds.has(machine.environmentId) &&
      (accountMachines.has(machine.environmentId) || accountStates.has(machine.environmentId))
    ) {
      setError(null);
      // Signed out of Connect, nothing saves it: the pairing below is tried.
      if (requestAccountMachineConnect([machine.environmentId])) return;
    }
    setPending(machine.environmentId);
    setError(null);
    try {
      await fleet.connect(machine);
    } catch (failure) {
      setError(failure instanceof Error ? failure.message : "Could not connect to this machine.");
    } finally {
      setPending(null);
    }
  }

  const renderRow = (
    row: MachineRowModel,
    details?: ReactNode,
    workersControl?: ReactNode,
    card?: FleetMachineCardExtras,
    bare = false,
  ) => (
    <MachineRow
      key={row.environmentId}
      row={row}
      bare={bare}
      hereLabel={hereLabel}
      primaryEnvironmentId={fleet.primaryEnvironmentId}
      grantChanges={grantChanges}
      durations={grants.snapshot?.durations === true}
      workersControl={workersControl}
      actions={card?.actions}
      gone={card?.gone}
      pending={pending}
      onConnect={(machine) => void connect(machine)}
      remoteControl={
        row.seen.state === "this-machine" ? null : (
          <>
            <MachineRemoteControl
              environmentId={row.environmentId}
              name={machineName(row.environmentId, row.label)}
            />
            <ViewScreenButton
              environmentId={row.environmentId}
              name={machineName(row.environmentId, row.label)}
            />
          </>
        )
      }
      screenReadiness={
        row.seen.state === "this-machine" ? null : (
          <MachineScreenReadiness
            environmentId={row.environmentId}
            name={machineName(row.environmentId, row.label)}
          />
        )
      }
      addForAgents={
        row.canAddForAgents && fleet.primaryEnvironmentId ? (
          <AddForAgents row={row} primaryEnvironmentId={fleet.primaryEnvironmentId} />
        ) : null
      }
      connectBothWays={
        row.connectBothWays && fleet.primaryEnvironmentId ? (
          <ConnectBothWays row={row} primaryEnvironmentId={fleet.primaryEnvironmentId} />
        ) : null
      }
      allowBack={
        row.canAllowBack && fleet.primaryEnvironmentId ? (
          <AllowBack
            row={row}
            primaryEnvironmentId={fleet.primaryEnvironmentId}
            onGranted={grants.refresh}
          />
        ) : null
      }
      addProject={
        row.seen.state === "connected" && row.projects.own.length === 0 ? (
          <AddProjectToMachine
            environmentId={row.environmentId}
            name={machineName(row.environmentId, row.label)}
            onChoose={setAddingProject}
          />
        ) : null
      }
      details={details}
    />
  );
  const workGrants = fleet.primaryEnvironmentId ? (
    <MachineWorkGrants grants={grants} changes={grantChanges} />
  ) : null;
  // One card allows a machine of this Persi Connect account. It reads the grants itself.
  const joinCard = fleet.primaryEnvironmentId ? (
    <AccountJoinCard
      environmentId={fleet.primaryEnvironmentId}
      onShowConnectSwitch={() => scrollToSettingsTarget("connections-environment")}
    />
  ) : null;
  // This machine's own card holds what the summary does not: its projects and accounts.
  const hereRow = rows.find((row) => row.seen.state === "this-machine") ?? null;
  const page = (setup: MachineSetup | null) => (
    <>
      {error ? (
        <p role="alert" className="text-sm text-destructive-foreground">
          {error}
        </p>
      ) : null}
      <WaitingJoinCodes />
      {setup && fleet.primaryEnvironmentId ? (
        <MachineSummary
          environmentId={fleet.primaryEnvironmentId}
          rows={rows}
          setup={setup}
          hardware={fleet.snapshot?.localHardware}
          load={fleet.snapshot?.localLoad}
        />
      ) : null}
      <ConnectionsSettings
        additionalMachines={rows
          .filter(
            (row) =>
              row !== hereRow &&
              !fleet.snapshot?.machines.some(
                (machine) => machine.environmentId === row.environmentId,
              ),
          )
          .map((row) => renderRow(row))}
        renderMachine={(environmentId, controls, workersControl, card) => {
          const row = rows.find((item) => item.environmentId === environmentId);
          // This machine has its own fold above; the list holds the others.
          if (row && row === hereRow) return null;
          return row ? renderRow(row, <ul>{controls}</ul>, workersControl, card) : controls;
        }}
        renderLayout={(parts) => (
          <>
            <MachinesGroupHeading>{tx("This machine")}</MachinesGroupHeading>
            {fleet.primaryEnvironmentId ? (
              <>
                <ConnectDevicesSection environmentId={fleet.primaryEnvironmentId} />
                <ScreenShareSettings
                  // A machine this window knows nothing about yet is not "here".
                  otherMachine={
                    !isThisMachineTarget(
                      environments.find(
                        (environment) => environment.environmentId === fleet.primaryEnvironmentId,
                      )?.entry,
                    )
                  }
                />
              </>
            ) : null}
            {hereRow ? (
              <details
                data-machine-here-details
                className="rounded-xl border border-border/60 text-sm"
              >
                <summary className="cursor-pointer rounded-xl px-4 py-2.5 text-sm text-muted-foreground focus-visible:outline-2 focus-visible:outline-ring">
                  <span className="ml-2">{tx("Projects and accounts on this machine")}</span>
                </summary>
                <ul className="border-t border-border/50">
                  {renderRow(hereRow, undefined, undefined, undefined, true)}
                </ul>
              </details>
            ) : null}
            {isPhoneConnectShown() ? (
              <PhoneConnectSettings setup={setup ?? undefined} pairRow={parts.pairPhone} />
            ) : (
              parts.pairPhone
            )}
            <MachinesGroupHeading>{tx("Across machines")}</MachinesGroupHeading>
            <RemoteWaitingDevices />
            {parts.otherMachines}
            {joinCard}
            <AwayAccessRequestsAll />
            {workGrants}
            {fleet.primaryEnvironmentId ? (
              <HandoffModeSettings environmentId={fleet.primaryEnvironmentId} />
            ) : null}
            {parts.routing}
            <CloudEnvironmentsSection />
            <MachinesGroupHeading>{tx("Advanced")}</MachinesGroupHeading>
            <CommandLineCard />
            <ThisMachineAdvanced>
              {parts.thisMachine}
              {parts.savedConnections}
            </ThisMachineAdvanced>
          </>
        )}
      />
      <AddProjectToMachineDialog target={addingProject} onClose={() => setAddingProject(null)} />
    </>
  );
  // The page container is the scroll area: without it Settings > Machines cannot scroll.
  return (
    <SettingsPageContainer width="wide">
      {fleet.primaryEnvironmentId ? (
        <MachineSetupState environmentId={fleet.primaryEnvironmentId}>{page}</MachineSetupState>
      ) : (
        page(null)
      )}
    </SettingsPageContainer>
  );
}

/** Whether other machines' cards start open; folded by default, open where a test reads them. */
export const MachineCardsStartOpen = createContext(false);

/** A quiet heading over a group of Machines sections: This machine, Across machines, Advanced. */
function MachinesGroupHeading({ children }: { children: ReactNode }) {
  return (
    <h2 className="-mb-1 px-1 pt-2 text-xs font-medium text-muted-foreground uppercase tracking-wide first:pt-0">
      {children}
    </h2>
  );
}

export function MachineListSection({
  rows,
  loading,
  pending,
  error,
  onRefresh,
  onConnect,
  renderAddForAgents,
  renderConnectBothWays,
}: {
  rows: readonly MachineRowModel[];
  loading: boolean;
  pending: EnvironmentId | null;
  error: string | null;
  onRefresh: () => void;
  onConnect: (machine: StudioFleetMachine) => void;
  renderAddForAgents?: (row: MachineRowModel) => ReactNode;
  renderConnectBothWays?: (row: MachineRowModel) => ReactNode;
}) {
  const tx = useTx();
  const name = useMachineNicknames();
  const thisRow = rows.find((row) => row.seen.state === "this-machine");
  const hereLabel = thisRow ? name(thisRow.environmentId, thisRow.label) : "this machine";
  return (
    <SettingsSection
      id="machines"
      title="Machines"
      headerAction={
        <Button size="xs" variant="outline" onClick={onRefresh} disabled={loading}>
          <RefreshCwIcon className="size-3" />
          {loading ? tx("Checking…") : tx("Refresh")}
        </Button>
      }
    >
      {rows.length === 0 ? (
        <p className="px-3 py-2.5 text-sm text-muted-foreground sm:px-4">
          {loading ? tx("Checking your machines…") : tx("No machines yet.")}
        </p>
      ) : (
        <ul className="divide-y divide-border/60">
          {rows.map((row) => (
            <MachineRow
              key={row.environmentId}
              row={row}
              hereLabel={hereLabel}
              pending={pending}
              onConnect={onConnect}
              addForAgents={
                row.canAddForAgents && renderAddForAgents ? renderAddForAgents(row) : null
              }
              connectBothWays={
                row.connectBothWays && renderConnectBothWays ? renderConnectBothWays(row) : null
              }
            />
          ))}
        </ul>
      )}
      <p className="border-t border-border/60 px-3 py-2 text-xs text-muted-foreground sm:px-4">
        {renderRich(
          tx(
            "Add a machine, manage its routes and allow or stop workers in {link}. Machines that may run work here are under Who can run work here. To disconnect one, use its card there: Remove machine stops agents here from using it, and Remove under Saved connections stops this app seeing it.",
          ),
          {
            link: (
              <Link to="/settings/machines" className="underline underline-offset-2">
                {tx("Advanced connection settings")}
              </Link>
            ),
          },
        )}
      </p>
      {error ? (
        <p
          role="alert"
          className="border-t border-border/60 px-3 py-2 text-xs text-destructive-foreground sm:px-4"
        >
          {error}
        </p>
      ) : null}
    </SettingsSection>
  );
}

const SEEN_DOT: Readonly<Record<MachineRowModel["seen"]["state"], string>> = {
  "this-machine": "bg-success",
  connected: "bg-success",
  elsewhere: "bg-warning",
  reachable: "bg-success/60",
  "not-connected": "bg-muted-foreground/50",
};

const ROLE_BADGE: Readonly<
  Record<NonNullable<MachineProject["role"]>, "info" | "secondary" | "warning" | "outline">
> = {
  coordinator: "info",
  "also-coordinator": "secondary",
  "runs-workers": "secondary",
  "handoff-pending": "warning",
  "only-here": "outline",
};

/** Text that may be cut short, in full on hover: paths run long, Windows paths longest. */
function HoverText({ text, className }: { text: string; className: string }) {
  if (!text) return <span className={className} />;
  return (
    <Tooltip>
      <TooltipTrigger delay={200} render={<span className={className} />}>
        {text}
      </TooltipTrigger>
      <TooltipPopup side="top" className="max-w-96 break-all">
        {text}
      </TooltipPopup>
    </Tooltip>
  );
}

/** Machines named on a row before the rest fold into "+N", so a long list never crowds it. */
const MAX_MACHINE_CHIPS = 2;

/** The machine a card is for, as its project lines name it. */
interface MachineHere {
  readonly environmentId: EnvironmentId;
  readonly name: string;
  readonly seen: MachineSeen;
}

/** The machine a copy is on, as "ministorm (Online)", so its dot is never the only clue. */
function spokenMachine(machine: { name: string; seen: MachineSeen }): string {
  return `${machine.name} (${machine.seen.text})`;
}

/** The folder's own name, so a Windows path keeps it whole too: MiddleTruncate splits on "/" only. */
function folderNameTail(folder: string): { tail?: number } {
  if (folder.includes("/")) return {};
  const name = folder.split("\\").pop() ?? "";
  return name.length > 0 && name.length < folder.length ? { tail: name.length } : {};
}

/** Why a copy's folder is missing: a machine this app sees has simply not sent it yet. */
function missingFolderText(seen: MachineSeen): string {
  return seen.state === "this-machine" || seen.state === "connected"
    ? "Folder not loaded yet"
    : "Connect to see its folder";
}

/** What the "where" button reads aloud: every machine and the folder, though the row shows fewer. */
function projectWhereLabel(project: MachineProject, here: MachineHere): string {
  const elsewhere =
    project.elsewhere.length > 0
      ? `Also on ${project.elsewhere.map(spokenMachine).join("; ")}`
      : `Not shared, only on ${here.name}`;
  const folder = project.folder ? `. Folder on ${here.name}: ${project.folder}` : "";
  return `${project.title}: ${elsewhere}${folder}. Show every copy`;
}

/** A machine's name in its color, as the sidebar and composer chips wear it, with its status dot. */
function MachineChip({
  environmentId,
  name,
  seen,
}: {
  environmentId: EnvironmentId;
  name: string;
  seen: MachineSeen;
}) {
  const identity = useMachineIdentity(environmentId);
  return (
    <span
      {...machineColorProps(identity)}
      data-settings-machine-chip={environmentId}
      className="machine-chip inline-flex min-w-0 max-w-32 items-center gap-1 rounded-full border border-border/70 px-1.5 py-px text-foreground/80"
    >
      <span aria-hidden className={`size-1.5 shrink-0 rounded-full ${SEEN_DOT[seen.state]}`} />
      <span className="truncate">{name}</span>
    </span>
  );
}

/**
 * Where a project lives, at a glance: the other machines as chips with their
 * status dot, the first few by name and the rest as "+N", then this copy's
 * folder with the home folder as "~" and the end kept. Pressing it lists every
 * copy with its machine, status, role and full folder.
 */
function ProjectWhere({ project, here }: { project: MachineProject; here: MachineHere }) {
  const tx = useTx();
  const identities = useMachineIdentities();
  const shown = project.elsewhere.slice(0, MAX_MACHINE_CHIPS);
  const folded = project.elsewhere.length - shown.length;
  const copies = [
    {
      key: "here",
      environmentId: here.environmentId,
      name: here.name,
      seen: here.seen,
      folder: project.folder,
      roleLabel: project.role ? project.roleLabel : null,
      roleValues: project.roleValues,
    },
    ...project.elsewhere.map((copy) => ({ key: copy.environmentId, ...copy })),
  ];
  return (
    <Popover>
      <PopoverTrigger
        openOnHover
        delay={300}
        closeDelay={100}
        render={
          <button
            type="button"
            aria-label={projectWhereLabel(project, here)}
            className="col-span-2 flex min-w-0 cursor-pointer items-center gap-1.5 rounded-sm text-left text-muted-foreground outline-hidden hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring sm:col-span-1"
          />
        }
      >
        {/* This card's own folder first, after its machine's color; the other machines follow. */}
        {project.folder ? (
          <>
            <MachineDot identity={identities(here.environmentId, here.name)} />
            <MiddleTruncate
              value={displayFolder(project.folder)}
              {...folderNameTail(displayFolder(project.folder))}
              showTitle={false}
              className="min-w-0 flex-1"
              data-copy-folder=""
            />
          </>
        ) : (
          <span className="min-w-0 flex-1" />
        )}
        {shown.length > 0 ? <span className="shrink-0">{tx("also on")}</span> : null}
        {shown.map((copy) => (
          <MachineChip
            key={copy.environmentId}
            environmentId={copy.environmentId}
            name={copy.name}
            seen={copy.seen}
          />
        ))}
        {folded > 0 ? (
          <span className="shrink-0 rounded-full border border-border/70 px-1.5 py-px text-foreground/80">
            +{folded}
          </span>
        ) : null}
      </PopoverTrigger>
      <PopoverPopup side="top" align="start" width="md" padding="compact">
        <PopoverTitle className="text-xs font-medium">
          {copies.length === 1
            ? `${project.title} is only on ${here.name}`
            : `${project.title} is on ${copies.length} machines`}
        </PopoverTitle>
        <ul className="mt-2 space-y-2 text-xs">
          {copies.map((copy) => (
            <li key={copy.key} className="min-w-0 space-y-0.5">
              <p className="flex min-w-0 items-center gap-1.5">
                <span
                  aria-hidden
                  className={`size-1.5 shrink-0 rounded-full ${SEEN_DOT[copy.seen.state]}`}
                />
                <MachineDot identity={identities(copy.environmentId, copy.name)} />
                <span className="truncate font-medium text-foreground">{copy.name}</span>
                <span className="shrink-0 text-muted-foreground">
                  {[tx(copy.seen.text), copy.roleLabel ? tx(copy.roleLabel, copy.roleValues) : null]
                    .filter((part): part is string => Boolean(part))
                    .join(" · ")}
                </span>
              </p>
              <p className="select-text break-all pl-3 font-mono text-2xs text-muted-foreground">
                {copy.folder ?? missingFolderText(copy.seen)}
              </p>
            </li>
          ))}
        </ul>
      </PopoverPopup>
    </Popover>
  );
}

/** One grid, so names, labels and folders line up however long a name or path is. */
function ProjectList({
  projects,
  here,
}: {
  projects: readonly MachineProject[];
  here: MachineHere;
}) {
  const tx = useTx();
  return (
    <ul className="grid grid-cols-[minmax(0,1fr)_auto] items-center gap-x-3 gap-y-1 text-xs sm:grid-cols-[minmax(0,14rem)_auto_minmax(0,1fr)]">
      {projects.map((project) => (
        <li key={project.key} className="contents">
          <HoverText text={project.title} className="truncate text-foreground" />
          {project.roleLabel ? (
            <Tooltip>
              <TooltipTrigger
                delay={200}
                render={<span className="inline-flex justify-self-start" />}
              >
                <Badge size="sm" variant={project.role ? ROLE_BADGE[project.role] : "secondary"}>
                  {tx(project.roleLabel, project.roleValues)}
                </Badge>
              </TooltipTrigger>
              <TooltipPopup side="top" className="max-w-72">
                {tx(project.roleHelp, project.roleValues)}
              </TooltipPopup>
            </Tooltip>
          ) : (
            // A machine with nothing to say about the coordinator has no badge.
            <span />
          )}
          <ProjectWhere project={project} here={here} />
        </li>
      ))}
    </ul>
  );
}

/** A card lists this many projects, then "Show N more". */
const MAX_PROJECTS_SHOWN = 5;

export function MachineRow({
  remoteControl,
  screenReadiness,
  workersControl,
  actions,
  gone,
  details,
  row,
  hereLabel,
  pending,
  onConnect,
  addForAgents,
  connectBothWays,
  allowBack,
  addProject,
  primaryEnvironmentId,
  grantChanges = null,
  durations = false,
  devices,
  bare = false,
}: {
  /** Without the name line and Rename: this machine's card under the page's own summary. */
  bare?: boolean;
  /** Stop and Allow… on the incoming row; null where the card only shows the grant. */
  grantChanges?: WorkGrantChanges | null;
  /** This machine takes a time limit on Allow. */
  durations?: boolean;
  /**
   * Slot for "Devices that can use this machine" (increment 1327): the people plane,
   * above the two agent direction rows. Nothing shows until that list exists.
   */
  devices?: ReactNode;
  remoteControl?: ReactNode;
  /** What this machine still needs before it can be viewed and controlled (1519). */
  screenReadiness?: ReactNode;
  /** The Allow workers control for agents here; it sits on the first access line. */
  workersControl?: ReactNode;
  /** Stop workers and Remove machine, shown in the header so they need no disclosure. */
  actions?: ReactNode;
  /** Shown under the header when the machine no longer answers: says so and offers Remove. */
  gone?: ReactNode;
  details?: ReactNode;
  row: MachineRowModel;
  /** This machine's name, so each grant line names its direction. */
  hereLabel: string;
  pending: EnvironmentId | null;
  onConnect: (machine: StudioFleetMachine) => void;
  addForAgents?: ReactNode;
  connectBothWays?: ReactNode;
  /** Shown where the grant would be until that machine may run work here. */
  allowBack?: ReactNode;
  /** The next step for a connected machine with no project of its own: add one. */
  addProject?: ReactNode;
  /** This machine's id, for whether this app can add the card's machine from here. */
  primaryEnvironmentId?: EnvironmentId | null;
}) {
  const tx = useTx();
  const seen = row.seen.state === "this-machine" || row.seen.state === "connected";
  // Add for agents needs full access to both machines in the desktop app; without it,
  // only that machine can allow this one, and the line says so instead of a button.
  const addHere =
    useAddForAgentsAllowed(row.environmentId, primaryEnvironmentId) && Boolean(addForAgents);
  const [renaming, setRenaming] = useState(false);
  const nickname = useMachineNickname(row.environmentId, row.label);
  const hostNames = [row.label === nickname ? null : row.label, row.machineName]
    .filter((name): name is string => name !== null)
    .join(" · ");
  const identity = useMachineIdentity(row.environmentId, row.label);
  const here = { environmentId: row.environmentId, name: nickname, seen: row.seen };
  const [detailsOpen, setDetailsOpen] = useState(false);
  const [allProjects, setAllProjects] = useState(false);
  const panelIds = useId();
  const detailsPanel = { id: `${panelIds}-details`, open: detailsOpen };
  const panelRef = useRef<HTMLDivElement>(null);
  // A row's Set up…, Change… or first-time Allow…: which step in the panel to bring into view.
  // `run` also presses the step's own action, so the row's Allow… asks at once (1606).
  const [goTo, setGoTo] = useState<{
    slot: "incoming" | "outgoing";
    press: number;
    run: boolean;
  } | null>(null);
  const openAt = (slot: "incoming" | "outgoing", run = false) => {
    setOpen(true);
    setDetailsOpen(true);
    setGoTo((last) => ({ slot, press: (last?.press ?? 0) + 1, run }));
  };
  useEffect(() => {
    if (!goTo || !detailsOpen) return;
    const panel = panelRef.current;
    if (!panel) return;
    // Only the step that was asked for is searched. With that step gone the panel itself
    // takes the focus, so another step's action there (Add, for the other direction) is
    // neither pressed nor left under the next key press.
    const step = panel.querySelector<HTMLElement>(`[data-setup-step="${goTo.slot}"]`);
    // The step's own action when it can be used, else its first control other than a help
    // icon; otherwise the step itself, which says why not.
    const action = step?.querySelector<HTMLElement>("[data-setup-action]:not([disabled])") ?? null;
    const target =
      action ??
      step?.querySelector<HTMLElement>(
        'select:not([disabled]), button:not([disabled]):not([aria-label^="About "])',
      ) ??
      step ??
      panel;
    target.scrollIntoView?.({ block: "nearest" });
    target.focus({ preventScroll: true });
    // A step that cannot run keeps the focus and says why; nothing is pressed for it.
    if (goTo.run && action) action.click();
    // Handled: reopening the panel later from the ⋯ menu must not jump here again.
    setGoTo(null);
  }, [goTo, detailsOpen]);
  const projectsId = `${panelIds}-projects`;
  const thisMachine = row.seen.state === "this-machine";
  const incoming = incomingLine(
    {
      there: nickname,
      here: hereLabel,
      workHere: row.workHere,
      durations,
      canSetUp: Boolean(allowBack),
    },
    tx,
  );
  const outgoing = outgoingLine(
    {
      there: nickname,
      here: hereLabel,
      workers: row.workers,
      canSetUp: addHere || Boolean(row.workers && workersControl),
    },
    tx,
  );
  const message =
    grantChanges && grantChanges.about === row.environmentId
      ? grantChanges.error
        ? { text: grantChanges.error, alert: true }
        : // A stopped or ended row already says what happened in its note.
          grantChanges.notice && incoming.note === null
          ? { text: grantChanges.notice, alert: false }
          : null
      : null;
  const shownProjects = allProjects
    ? row.projects.own
    : row.projects.own.slice(0, MAX_PROJECTS_SHOWN);
  // Another machine's card folds to its header and one summary line (owner, December 8, 2026):
  // a list of machines, each with every project, made the page far too long. It opens itself
  // for Connection details, a setup step or an error about it.
  const foldable = !bare && !thisMachine;
  const [open, setOpen] = useState(useContext(MachineCardsStartOpen));
  // An error about this machine keeps the card open, with no fold button to press in vain.
  const forcedOpen = Boolean(message?.alert);
  const expanded = !foldable || open || detailsOpen || forcedOpen;
  const bodyId = `${panelIds}-body`;
  // Allowed directions, or what stopped one; with neither, the first "can't" line, so a
  // machine still to set up says so while folded. A machine that no longer answers says
  // that in its own line instead.
  const directions = gone
    ? []
    : [incoming, outgoing].flatMap((line) =>
        line.allowed ? [line.sentence] : line.note ? [line.note] : [],
      );
  const summary = foldable
    ? [
        row.projects.own.length > 0
          ? tx("{count} projects", { count: String(row.projects.own.length) })
          : null,
        ...(directions.length > 0 || gone ? directions : [incoming.sentence]),
      ].filter((part): part is string => part !== null)
    : [];
  return (
    <li
      {...(bare ? {} : machineColorProps(identity))}
      className="machine-card flex min-w-0 flex-col gap-2 px-3 py-2.5 sm:px-4"
      aria-label={nickname}
    >
      <div className={bare ? "hidden" : "flex min-w-0 flex-wrap items-center gap-3"}>
        {/* Pulled in by a step each side, so the name still starts where the lines below do. */}
        <MachineColorButton
          environmentId={row.environmentId}
          fallbackLabel={row.label}
          className="-mx-1"
        />
        <div className="min-w-0 flex-1">
          <h3 className="text-sm break-words sm:truncate">
            {nickname}
            {hostNames ? <span className="text-muted-foreground"> · {hostNames}</span> : null}
            {row.replacedBy ? (
              <Badge variant="outline" size="sm" className="ml-2 align-middle">
                {tx("Old record")}
              </Badge>
            ) : null}
          </h3>
          <p className="flex min-w-0 items-center gap-1.5 text-xs text-muted-foreground">
            <span
              aria-hidden
              className={`size-1.5 shrink-0 rounded-full ${SEEN_DOT[row.seen.state]}`}
            />
            <span className="break-words text-foreground/80 sm:truncate">
              {tx(row.seen.text)}
              {row.seen.detail ? ` (${row.seen.detail})` : null}
            </span>
          </p>
          <MachineHardwareLoadLine
            hardware={row.fleetMachine?.hardware}
            load={row.fleetMachine?.load}
          />
          {!expanded && summary.length > 0 ? (
            <p
              className="break-words text-xs text-muted-foreground sm:truncate"
              data-machine-summary=""
            >
              {summary.join(" · ")}
            </p>
          ) : null}
        </div>
        <RenameMachineDialog
          environmentId={row.environmentId}
          hostLabel={row.label}
          open={renaming}
          onOpenChange={setRenaming}
        />
        {remoteControl || row.connect ? (
          <div className="flex w-full flex-wrap items-center gap-2 pl-7 sm:w-auto sm:pl-0">
            {remoteControl}
            {row.connect && row.fleetMachine ? (
              <>
                {row.connectLock ? <TeamRulesLabel>{row.connectLock.setBy}</TeamRulesLabel> : null}
                <TeamRulesInert lock={row.connectLock}>
                  <Button
                    className="shrink-0"
                    size="xs"
                    variant="outline"
                    disabled={pending !== null || !row.connect.enabled}
                    onClick={() => row.fleetMachine && onConnect(row.fleetMachine)}
                  >
                    {pending === row.environmentId ? tx("Connecting…") : tx(row.connect.label)}
                  </Button>
                </TeamRulesInert>
              </>
            ) : null}
          </div>
        ) : null}
        <Menu>
          <MenuTrigger
            render={
              <Button
                className="shrink-0"
                size="icon-xs"
                variant="ghost-muted"
                aria-label={tx("More for {machine}", { machine: nickname })}
                data-machine-more=""
              />
            }
          >
            <EllipsisIcon className="size-3.5" />
          </MenuTrigger>
          <MenuPopup align="end">
            <MenuItem onClick={() => setRenaming(true)}>{tx("Rename…")}</MenuItem>
            <MenuItem
              data-connection-details=""
              aria-expanded={detailsOpen}
              aria-controls={detailsPanel.id}
              onClick={() => {
                // Connection details opens its card, and closing it leaves the card open.
                setOpen(true);
                setDetailsOpen((open) => !open);
              }}
            >
              {detailsOpen ? tx("Hide connection details") : tx("Connection details")}
            </MenuItem>
          </MenuPopup>
        </Menu>
        {foldable && !forcedOpen ? (
          <Button
            className="shrink-0"
            size="icon-xs"
            variant="ghost-muted"
            aria-expanded={expanded}
            aria-controls={expanded ? bodyId : undefined}
            aria-label={
              expanded
                ? tx("Hide details for {machine}", { machine: nickname })
                : tx("Show details for {machine}", { machine: nickname })
            }
            data-machine-fold=""
            onClick={() => {
              if (expanded) {
                setOpen(false);
                setDetailsOpen(false);
              } else setOpen(true);
            }}
          >
            <ChevronDownIcon
              className={`size-3.5 transition-transform ${expanded ? "rotate-180" : ""}`}
            />
          </Button>
        ) : null}
        {row.replacedBy ? (
          <RemoveOldRecord
            environmentId={row.environmentId}
            name={nickname}
            hostLabel={row.label}
          />
        ) : null}
      </div>

      {gone ? <div className="pl-7">{gone}</div> : null}
      {expanded ? (
        <div id={bodyId} className="contents">
          {screenReadiness ? <div className="pl-7">{screenReadiness}</div> : null}
          {row.connect && row.connectLock ? (
            <div className="pl-7">
              <p className="text-xs text-muted-foreground">{row.connectLock.message}</p>
            </div>
          ) : null}

          {devices ? (
            <div className="pl-7" data-slot="machine-devices">
              {devices}
            </div>
          ) : null}

          {thisMachine ? null : (
            <div className="flex min-w-0 flex-col gap-1.5 pl-7" data-slot="machine-directions">
              <DirectionRow
                direction="incoming"
                line={incoming}
                message={message}
                button={
                  <IncomingButton
                    line={incoming}
                    there={nickname}
                    coordinatorEnvironmentId={row.environmentId}
                    durations={durations}
                    changes={grantChanges}
                    onSetUp={() => openAt("incoming", true)}
                    details={detailsPanel}
                  />
                }
              />
              <DirectionRow
                direction="outgoing"
                line={outgoing}
                button={
                  <OutgoingButton
                    line={outgoing}
                    here={hereLabel}
                    there={nickname}
                    details={detailsPanel}
                    onOpen={() => openAt("outgoing")}
                  />
                }
              />
            </div>
          )}

          {detailsOpen ? (
            <div
              id={detailsPanel.id}
              ref={panelRef}
              tabIndex={-1}
              className="ml-7 flex min-w-0 flex-col gap-3 rounded-lg border border-border/60 px-3 py-2.5 text-xs outline-none [&>.pl-7]:pl-0"
              data-slot="connection-details"
            >
              <p className="flex items-center gap-1 font-medium text-foreground/80">
                {tx("Connection details")}
                <SettingHelp label={tx("Connection details")}>
                  {tx(
                    "{there} can start work on {here}: agents on {there} may start threads in {here}'s projects. Stop refuses new work at once; threads it already runs stop 2 minutes later. {here} can start work on {there}: agents on {here} may start threads there, up to the access {there} allows.",
                    { there: nickname, here: hereLabel },
                  )}
                </SettingHelp>
              </p>
              {row.workers ? (
                workersControl ? (
                  <div
                    className="min-w-0 space-y-1 outline-none"
                    data-setup-step="outgoing"
                    tabIndex={-1}
                  >
                    <p className="text-foreground/80">
                      {tx("Most access for agents from {hereLabel}", { hereLabel })}
                    </p>
                    {workersControl}
                  </div>
                ) : null
              ) : addForAgents ? (
                // Also without a way to add it from here: it says on which machine to allow it.
                <div
                  className="min-w-0 outline-none [&>.pl-7]:pl-0"
                  data-setup-step="outgoing"
                  tabIndex={-1}
                >
                  {addForAgents}
                </div>
              ) : null}
              {!allowBack ? null : (
                <div className="min-w-0 outline-none" data-setup-step="incoming" tabIndex={-1}>
                  {allowBack}
                </div>
              )}
              {connectBothWays}
              {details}
              {actions ? <div className="flex flex-wrap items-center gap-1">{actions}</div> : null}
              <AccountsLine accounts={row.accounts} />
            </div>
          ) : null}

          {row.teamRules ? (
            <DetailLine label={tx("Team rules")}>
              <p className="flex min-w-0 flex-wrap items-center gap-1.5 text-xs text-muted-foreground">
                <Badge size="sm" variant={row.teamRules.tone}>
                  {row.teamRules.label}
                </Badge>
                {row.teamRules.fingerprint ? (
                  <span className="font-mono">
                    {renderRich(tx("rules {fingerprint}"), {
                      fingerprint: row.teamRules.fingerprint,
                    })}
                  </span>
                ) : null}
                {row.teamRules.detail ? <span>{row.teamRules.detail}</span> : null}
              </p>
            </DetailLine>
          ) : null}

          <DetailLine
            label={tx("Projects")}
            help="This machine's projects. For a machine this app cannot see, only those it shares with one it can. Automated ones were made by checks or agents; archived ones are kept but out of your lists. Both stay collapsed, as in the sidebar."
          >
            {row.projects.own.length > 0 ? (
              <>
                <div id={projectsId}>
                  <ProjectList projects={shownProjects} here={here} />
                </div>
                {row.projects.own.length > MAX_PROJECTS_SHOWN ? (
                  <Button
                    size="xs"
                    variant="outline"
                    aria-expanded={allProjects}
                    aria-controls={projectsId}
                    data-projects-more=""
                    onClick={() => setAllProjects((all) => !all)}
                  >
                    {allProjects
                      ? tx("Show fewer")
                      : tx("Show {count} more", {
                          count: String(row.projects.own.length - MAX_PROJECTS_SHOWN),
                        })}
                  </Button>
                ) : null}
              </>
            ) : (
              <p className="text-xs text-muted-foreground">
                {seen ? tx("No projects of your own here.") : tx("Connect to see its projects.")}
              </p>
            )}
            {addProject}
            <ArchivedDisclosure
              count={row.projects.automated.length}
              label={tx("automated")}
              className="-ml-3 sm:-ml-4"
            >
              <div className="pl-3 sm:pl-4">
                <ProjectList projects={row.projects.automated} here={here} />
              </div>
            </ArchivedDisclosure>
            <ArchivedDisclosure count={row.projects.archived.length} className="-ml-3 sm:-ml-4">
              <div className="pl-3 sm:pl-4">
                <ProjectList projects={row.projects.archived} here={here} />
              </div>
            </ArchivedDisclosure>
          </DetailLine>

          {thisMachine ? <AccountsLine accounts={row.accounts} /> : null}
        </div>
      ) : null}
    </li>
  );
}

/**
 * The other direction of a pair: that machine is connected but may not run
 * work here. When this machine lists it, this machine's server asks it to add
 * and allow this one; otherwise the existing incoming setup does both there,
 * after the same confirmation. Once the grants refresh, the card shows the
 * grant instead.
 */
export function AllowBack({
  row,
  primaryEnvironmentId,
  onGranted,
}: {
  row: MachineRowModel;
  primaryEnvironmentId: EnvironmentId;
  onGranted: () => void;
}) {
  const tx = useTx();
  const name = useMachineNicknames();
  const { environments } = useEnvironments();
  const hereLabel = name(
    primaryEnvironmentId,
    environments.find((environment) => environment.environmentId === primaryEnvironmentId)?.label ??
      "this machine",
  );
  const coordinatorLabel = name(row.environmentId, row.label);
  const locale = useLocale();
  // The step's own text sits inside Connection details; the toast answers the press wherever it was made.
  const granted = (grant: {
    access: StudioFleetWorkerAccess;
    expiresAt: string | null;
    renewable: boolean;
  }) => {
    const lasts = grant.renewable
      ? tx("renews by itself")
      : grant.expiresAt
        ? tx("until {date}", {
            date: new Date(grant.expiresAt).toLocaleDateString(locale, {
              month: "long",
              day: "numeric",
              year: "numeric",
            }),
          })
        : null;
    const access = tx(accessLabel(grant.access));
    toastManager.add({
      type: "success",
      title: tx("{from} can now start work on {to}", { from: coordinatorLabel, to: hereLabel }),
      description: lasts ? `${access} · ${lasts}` : access,
    });
    onGranted();
  };
  const failed = (message: string) =>
    toastManager.add({
      type: "error",
      title: tx("Could not allow {machine}", { machine: coordinatorLabel }),
      description: message,
    });
  // The card's row already says this direction is not set up; this is its setup.
  return (
    <div className="min-w-0 space-y-1" data-slot="allow-back">
      <p className="text-foreground/80">
        {tx("Let {thereLabel} start work here", { thereLabel: coordinatorLabel })}
      </p>
      <IncomingWorkerAction
        here={primaryEnvironmentId}
        coordinator={row.environmentId}
        hereLabel={hereLabel}
        coordinatorLabel={coordinatorLabel}
        connected={row.seen.state === "connected"}
        coordinatorFleetId={row.fleetMachine?.id}
        accountJoin={
          environments.find((environment) => environment.environmentId === row.environmentId)
            ?.serverConfig?.environment.capabilities.fleetAccountJoinWorkers === true
        }
        actionLabel={tx("Allow {coordinatorLabel}", { coordinatorLabel })}
        onGranted={granted}
        onFailed={failed}
      />
    </div>
  );
}

/**
 * This app already reaches both machines, so it carries the invitation line
 * between them: no ID to copy and nothing to paste. The line stays inside
 * the call. Allowing workers is still the person's separate choice.
 */
function AddForAgents({
  row,
  primaryEnvironmentId,
}: {
  row: MachineRowModel;
  primaryEnvironmentId: EnvironmentId;
}) {
  const allowed = useAddForAgentsAllowed(row.environmentId, primaryEnvironmentId);
  const nickname = useMachineNickname(row.environmentId, row.label);
  const { environments } = useEnvironments();
  const hereLabel = useMachineNickname(
    primaryEnvironmentId,
    environments.find((entry) => entry.environmentId === primaryEnvironmentId)?.label ??
      "this machine",
  );
  const [adding, setAdding] = useState(false);
  const [added, setAdded] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function add() {
    if (adding || added) return;
    // Fail closed: no mounted confirm host means no grant.
    const confirmed = await requestConfirmDialog(
      `Let this machine manage ${nickname}?\nThis machine's server gets a key to ${nickname} for a year, which can manage its access, updates and skills. Agents still cannot start work there until you allow workers.`,
    );
    if (confirmed !== true) return;
    setAdding(true);
    setError(null);
    try {
      await addVisibleMachineToStudioFleet(primaryEnvironmentId, row.environmentId, row.label);
      setAdded(true);
    } catch (failure) {
      setError(failure instanceof Error ? failure.message : "Could not add this machine.");
    } finally {
      setAdding(false);
    }
  }

  return (
    <AddForAgentsView
      machineLabel={nickname}
      hereLabel={hereLabel}
      allowed={allowed}
      adding={adding}
      added={added}
      error={error}
      onAdd={() => void add()}
    />
  );
}

/**
 * Whether this app can add `machine` to this machine's server from here: the desktop app,
 * with full access to both. The card's Set up… and Add for agents read the same answer.
 */
export function useAddForAgentsAllowed(
  machine: EnvironmentId,
  primary?: EnvironmentId | null,
): boolean {
  const fallback = usePrimaryEnvironmentId();
  const here = primary === undefined ? fallback : primary;
  const manageThere = useEnvironmentScope(machine, AuthAccessWriteScope);
  const manageHere = useEnvironmentScope(here, AuthAccessWriteScope);
  return isElectron && here !== null && manageThere && manageHere;
}

export function AddForAgentsView({
  machineLabel,
  hereLabel = "this machine",
  allowed,
  adding,
  added = false,
  error,
  onAdd,
}: {
  machineLabel: string;
  /** This machine's name, so the line names its direction. */
  hereLabel?: string;
  /** The desktop app holding full access to both machines; a browser tab is refused. */
  allowed: boolean;
  adding: boolean;
  added?: boolean;
  error: string | null;
  onAdd: () => void;
}) {
  const tx = useTx();
  return (
    <DetailLine
      label={tx("Agents on {hereLabel} can start work on {thereLabel}", {
        hereLabel,
        thereLabel: machineLabel,
      })}
      help="Seeing a machine in this app does not tell this machine's server about it. Adding it gives the server its own key to that machine for a year, which can manage its access, updates and skills, with this window closed. Agents still cannot start work until you allow workers."
    >
      <div className="flex min-w-0 flex-col gap-2 sm:flex-row sm:items-center sm:justify-between">
        <p className="text-xs text-muted-foreground">
          {added ? (
            <>
              {tx("Added {machineLabel}. Choose Allow on this line after Refresh.", {
                machineLabel,
              })}
            </>
          ) : allowed ? (
            tx(
              "Not set up yet. Step 1: add {machineLabel} so {hereLabel}'s server can reach it. Step 2: Allow.",
              { machineLabel, hereLabel },
            )
          ) : (
            tx(
              "Only {machineLabel} can allow this. On {machineLabel}, open Settings > Machines and find {hereLabel}'s card: if it offers Connect, connect first, then choose Allow… there.",
              { machineLabel, hereLabel },
            )
          )}
        </p>
        {allowed && !added ? (
          <Button
            className="shrink-0 self-start sm:self-auto"
            size="xs"
            variant="outline"
            disabled={adding}
            data-setup-action=""
            onClick={onAdd}
          >
            {adding ? tx("Adding…") : tx("Add {machineLabel}", { machineLabel })}
          </Button>
        ) : null}
      </div>
      {error ? (
        <p role="alert" className="text-xs text-destructive-foreground">
          {error}
        </p>
      ) : null}
    </DetailLine>
  );
}
