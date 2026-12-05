import {
  logicalProjectTitle,
  repositoryGroupingKeyOf,
  repositoryRelativePathOf,
  type EnvironmentId,
  type LogicalProject,
  type ProjectCoordinatorBinding,
  type RepositoryIdentity,
  type TeamRulesPeerRules,
  type TeamRulesSummary,
} from "@specweave-studio/contracts";
import { isScratchProject } from "@specweave-studio/client-runtime/state/projects";
import { isAutomatedProject } from "@specweave-studio/shared/projectOrigin";
import type {
  OrchestratorMcpMachineHardware,
  OrchestratorMcpMachineLoad,
  StudioFleetMachine,
  StudioFleetSnapshot,
  StudioFleetWorkers,
  StudioWorkGrant,
  StudioWorkGrantsSnapshot,
} from "@specweave-studio/contracts/studioFleet";

import { fleetMachineHasTailnetAddress, fleetMachineSaved } from "../../studio/fleetAutoConnect";
import {
  type AccountAutoConnectState,
  accountConnectCanRetry,
  fleetMachineGranted,
} from "../../studio/grantedAccountMachines";
import { CONNECTING_REASON } from "../../studio/handoffAccountMachines";
import { fleetWorkersView } from "../../studio/fleetWorkers";
import type { HostLimitBlock } from "../../studio/hostLimitsModel";
import { workGrantNeedsRejoin } from "./machineWorkGrants.logic";
import {
  teamRulesMachineLinkLock,
  teamRulesMachineLock,
  teamRulesOwnMachineView,
  teamRulesPeerFromSummary,
  teamRulesPeerMachineView,
  type TeamRulesLock,
  type TeamRulesMachineView,
} from "../../teamRules/teamRulesView";
import { copyRoles, type CopyRole } from "../../studio/projectDomain";
import { workGrantProjectsSummary, workGrantStatus } from "./machineWorkGrants.logic";
import { isShareablePairingUrl } from "./pairingUrls";

/**
 * Settings > Machines: one row per machine this app knows of, from its own
 * app connections and the primary server's private machines. Each row keeps
 * apart the three switches people mix up: whether this app can see the
 * machine, whether this server may run workers there, and which shared
 * projects have a copy on it.
 */

/** An environment this app has an app connection to, as the page reads it. */
export interface MachineEnvironmentInput {
  readonly environmentId: EnvironmentId;
  readonly label: string;
  readonly phase: string;
  /** The connection line the rest of the app shows, such as "Connecting…". */
  readonly statusText: string;
  /** That machine's rules, once its config has arrived. */
  readonly teamRules?: TeamRulesSummary | undefined;
  readonly configKnown?: boolean | undefined;
}

/** The project fields the page reads, so tests need not build a full shell. */
export interface MachineProjectInput {
  readonly environmentId: EnvironmentId;
  readonly id: string;
  readonly title: string;
  readonly workspaceRoot: string | null;
  readonly repositoryIdentity?: RepositoryIdentity | null | undefined;
  readonly workspaceSettings?:
    | {
        readonly kind?: string | undefined;
        readonly archived?: boolean | undefined;
        readonly origin?: string | undefined;
        readonly temporarySessionId?: string | undefined;
        readonly logicalProject?: LogicalProject | undefined;
        readonly coordinatorBinding?: ProjectCoordinatorBinding | undefined;
      }
    | null
    | undefined;
}

export type MachineSeenState =
  | "this-machine"
  | "connected"
  | "elsewhere"
  /** This server reaches it, but this window has not opened it. */
  | "reachable"
  | "not-connected";

/**
 * A shared copy's part in its project, from `copyRoles`. "coordinator": the coordinator.
 * "also-coordinator": runs a coordinator of its own too (each machine may), but the
 * coordinator is on another machine. "runs-workers": the coordinator is on another machine.
 */
export type SharedProjectRole =
  | "coordinator"
  | "also-coordinator"
  | "runs-workers"
  | "handoff-pending";

export interface MachineProject {
  readonly key: string;
  readonly title: string;
  /** Null when this app cannot see that copy, so its role is unknown here. */
  readonly role: SharedProjectRole | "only-here" | null;
  /** An English phrase ("Separate project · also on {machine}"), translated with
   * `roleValues`; empty for a shared copy, which has no role word. */
  readonly roleLabel: string;
  /** The role in a sentence, for the label's tooltip; translated with `roleValues`. */
  readonly roleHelp: string;
  readonly roleValues?: { readonly machine: string };
  /** The other machines that hold a copy. */
  readonly alsoOn: readonly string[];
  /** Those copies in full: each machine, how this app sees it, its folder and role. */
  readonly elsewhere: readonly MachineProjectCopy[];
  readonly folder: string | null;
}

/** A copy of a project on another machine. */
export interface MachineProjectCopy {
  readonly environmentId: EnvironmentId;
  readonly name: string;
  readonly seen: MachineSeen;
  /** Null when this app cannot see that copy, so its folder is unknown here. */
  readonly folder: string | null;
  /** Null when this app cannot see that copy. */
  readonly roleLabel: string | null;
  readonly roleValues?: { readonly machine: string };
}

export interface MachineSeen {
  readonly state: MachineSeenState;
  /** An English phrase, translated where shown. */
  readonly text: string;
  /** The relay's own words for a failure, shown untranslated after the text. */
  readonly detail?: string;
}

/** A machine's projects, split as the sidebar splits them. */
export interface MachineProjects {
  readonly own: readonly MachineProject[];
  readonly automated: readonly MachineProject[];
  readonly archived: readonly MachineProject[];
}

export interface MachineAccount {
  readonly key: string;
  readonly provider: string;
  readonly identity: string;
  /** Other machines signed in to the same account, sharing its limits. */
  readonly alsoOn: readonly string[];
}

export interface MachineWorkerGrant {
  readonly status: "allowed" | "expiring" | "not-allowed";
  readonly label: string;
  readonly detail: string;
  /** The grant itself, so the summary line can say it in the screen's language. */
  readonly workers: StudioFleetWorkers;
}

/** What a machine may run on this one, from this machine's own grant to it. */
export interface MachineWorkHere {
  readonly status: StudioWorkGrant["status"];
  readonly label: string;
  readonly detail: string;
  readonly grant: StudioWorkGrant;
  /** This machine's projects as the grant list reads them. */
  readonly projects: StudioWorkGrantsSnapshot["projects"];
  readonly projectsUnreadable: boolean;
}

export interface MachineConnectAction {
  readonly enabled: boolean;
  readonly label: string;
}

export interface MachineRowModel {
  readonly environmentId: EnvironmentId;
  readonly label: string;
  /** The machine's own name when it differs from the label. */
  readonly machineName: string | null;
  readonly seen: MachineSeen;
  readonly fleetMachine: StudioFleetMachine | null;
  /** Connect, for a private machine this app cannot see yet. */
  readonly connect: MachineConnectAction | null;
  /** Workers this server may start there; null when it is not one of its private machines. */
  readonly workers: MachineWorkerGrant | null;
  /** Work that machine may start here; null when it holds no grant from this machine. */
  readonly workHere: MachineWorkHere | null;
  readonly projects: MachineProjects;
  /** Null when this app cannot see the machine, so its sign-ins are unknown. */
  readonly accounts: readonly MachineAccount[] | null;
  /** A private machine this app sees, whose own app may not see this one yet. */
  readonly connectBothWays: boolean;
  /** Rule fingerprint and drift; null when no machine here has rules, so the row stays as it was. */
  readonly teamRules: TeamRulesMachineView | null;
  /** Set when this machine's rules refuse connecting to that one. */
  readonly connectLock: TeamRulesLock | null;
  /** This app sees the machine, but this server does not list it, so agents here cannot use it. */
  readonly canAddForAgents: boolean;
  /** A connected machine this one has never let run work here; one click sets that direction up. */
  readonly canAllowBack: boolean;
  /**
   * Set on an old record of a machine that joined again under a new id: the id it
   * lives on now. Its card says so and offers Remove; nothing is reached through it.
   */
  readonly replacedBy?: EnvironmentId | null;
}

/** Shown when a machine reports no account; translated where it is displayed. */
export const ACCOUNT_NOT_REPORTED = "Account not reported";

/** A copy coordinates unless it handed the coordinator on or is handing it on now. */
export function sharedProjectRole(
  binding: Pick<ProjectCoordinatorBinding, "state"> | null | undefined,
): SharedProjectRole {
  if (binding?.state === "transferred") return "runs-workers";
  if (binding?.state === "transferring") return "handoff-pending";
  return "coordinator";
}

const SHARED_ROLE: Readonly<Record<CopyRole, SharedProjectRole>> = {
  main: "coordinator",
  "also-main": "also-coordinator",
  copy: "runs-workers",
  moving: "handoff-pending",
};

/**
 * A shared copy's role among the copies this app sees, from `copyRoles`, the one
 * derivation the project menu uses too, so the two never disagree.
 */
function roleIn(
  copy: MachineProjectInput,
  projects: readonly MachineProjectInput[],
  /** Old records of machines that joined again (`replacedMachineRecords`). */
  retired?: ReadonlyMap<string, unknown>,
): { readonly role: CopyRole; readonly mainEnvironmentId: string | null } {
  const logical = copy.workspaceSettings?.logicalProject?.id;
  const of = copyRoles(
    projects.filter((candidate) => candidate.workspaceSettings?.logicalProject?.id === logical),
    retired,
  ).get(`${copy.environmentId}:${copy.id}`);
  return of ?? { role: "main", mainEnvironmentId: null };
}

/** A shared copy's role among the copies this app sees: one main per project. */
export function copyRole(
  copy: MachineProjectInput,
  projects: readonly MachineProjectInput[],
  retired?: ReadonlyMap<string, unknown>,
): SharedProjectRole {
  return SHARED_ROLE[roleIn(copy, projects, retired).role];
}

/** A shared copy's role for sorting; it has no badge and no tooltip. */
function roleWords(
  copy: MachineProjectInput,
  projects: readonly MachineProjectInput[],
  retired?: ReadonlyMap<string, unknown>,
): {
  readonly role: SharedProjectRole;
  readonly roleLabel: string;
  readonly roleHelp: string;
  readonly roleValues?: { readonly machine: string };
} {
  // Every machine runs its own coordinator, so a shared copy carries no role word.
  return { role: SHARED_ROLE[roleIn(copy, projects, retired).role], roleLabel: "", roleHelp: "" };
}

/** One identity with copies on more than one machine. */
export function isSharedProject(project: MachineProjectInput): boolean {
  return (project.workspaceSettings?.logicalProject?.members.length ?? 0) > 1;
}

function repositoryKeyOf(project: MachineProjectInput): string | null {
  if (!project.repositoryIdentity || project.workspaceRoot === null) return null;
  const inside = repositoryRelativePathOf(
    project.workspaceRoot,
    project.repositoryIdentity.rootPath,
  );
  if (inside === null) return null;
  return `${repositoryGroupingKeyOf(project.repositoryIdentity)}\u0000${inside}`;
}

/** Unlinked copies of the same repository and place, on other machines. */
export function unlinkedElsewhereCopies(
  project: MachineProjectInput,
  projects: readonly MachineProjectInput[],
): MachineProjectInput[] {
  const key = repositoryKeyOf(project);
  if (key === null || isSharedProject(project)) return [];
  const seenMachines = new Set<string>();
  return projects.filter((candidate) => {
    if (candidate.environmentId === project.environmentId) return false;
    if (seenMachines.has(candidate.environmentId)) return false;
    if (
      candidate.workspaceSettings?.logicalProject?.id !== undefined &&
      candidate.workspaceSettings.logicalProject.id ===
        project.workspaceSettings?.logicalProject?.id
    )
      return false;
    if (repositoryKeyOf(candidate) !== key) return false;
    seenMachines.add(candidate.environmentId);
    return true;
  });
}

function workerGrant(machine: StudioFleetMachine): MachineWorkerGrant | null {
  const workers = machine.workers;
  if (!workers) return null;
  const detail = fleetWorkersView(workers).summary;
  if (workers.status === "allowed") return { status: "allowed", label: "Allowed", detail, workers };
  if (workers.status === "expiring")
    return { status: "expiring", label: "Expiring", detail, workers };
  return { status: "not-allowed", label: "Not allowed", detail, workers };
}

const WORK_HERE_LABELS: Readonly<Record<StudioWorkGrant["status"], string>> = {
  active: "Allowed",
  revoked: "Revoked",
  expired: "Expired",
};

function workHereFor(
  environmentId: EnvironmentId,
  grants: StudioWorkGrantsSnapshot | null | undefined,
): MachineWorkHere | null {
  const grant = grants?.grants.find(
    (candidate) => candidate.coordinatorEnvironmentId === environmentId,
  );
  if (!grant || !grants) return null;
  return {
    status: grant.status,
    label: WORK_HERE_LABELS[grant.status],
    detail: `${workGrantProjectsSummary(grant, grants.projects, grants.projectsUnreadable === true)} · ${workGrantStatus(grant)}`,
    grant,
    projects: grants.projects,
    projectsUnreadable: grants.projectsUnreadable === true,
  };
}

/**
 * How a private machine this window has not opened reads: the server's own
 * check, in the words Settings > Machines uses, then that this window is
 * not connected to it. "This app cannot see it" read as if the machine were
 * down while Connections listed it as reachable.
 */
export function unopenedFleetMachineSeen(
  machine: Pick<StudioFleetMachine, "status" | "transport">,
): MachineRowModel["seen"] {
  if (machine.status === "identity-mismatch")
    return { state: "not-connected", text: "Address needs attention" };
  if (machine.status !== "reachable") return { state: "not-connected", text: "Unreachable" };
  const via =
    machine.transport === "connect"
      ? " via SpecWithCode Connect"
      : machine.transport === "tailnet"
        ? " via Tailscale"
        : "";
  return { state: "reachable", text: `Reachable${via} · not open in this window` };
}

/**
 * A row for a Connect-only machine of this account that allowed this one:
 * it is saved over SpecWithCode Connect on its own, so the row says how that
 * stands instead of asking for a Tailscale pairing. Other rows are unchanged.
 */
export function withAccountConnectState(
  row: MachineRowModel,
  state: AccountAutoConnectState | undefined,
  onAccount: boolean,
  /** Saved here already: its Connect is about its address, not this. */
  saved: boolean,
): MachineRowModel {
  if (
    saved ||
    row.connect === null ||
    row.fleetMachine === null ||
    row.fleetMachine.status === "identity-mismatch" ||
    fleetMachineHasTailnetAddress(row.fleetMachine) ||
    !onAccount ||
    // Without a grant in force it is not saved for this; its row stays as built.
    (state === undefined && !fleetMachineGranted(row.fleetMachine))
  )
    return row;
  if (state?.phase === "connecting")
    return {
      ...row,
      seen: { state: "reachable", text: CONNECTING_REASON },
      connect: { enabled: false, label: "Connecting…" },
    };
  return {
    ...row,
    seen: state
      ? {
          state: row.seen.state,
          text: state.reason,
          ...(state.phase === "failed" && state.detail !== undefined
            ? { detail: state.detail }
            : {}),
        }
      : row.seen,
    // Pressing it does nothing while Connect itself cannot be reached.
    connect: { enabled: accountConnectCanRetry(state), label: "Connect" },
  };
}

/** Connect for a private machine, or why it cannot be pressed yet. */
export function fleetConnectAction(
  machine: Pick<StudioFleetMachine, "status" | "pairingConfigured">,
  canPair: boolean,
): MachineConnectAction {
  if (machine.status !== "reachable") return { enabled: false, label: "Unreachable" };
  if (!machine.pairingConfigured) return { enabled: false, label: "Pairing needs setup" };
  if (!canPair) return { enabled: false, label: "Pairing permission required" };
  return { enabled: true, label: "Connect" };
}

function otherCopies(
  environmentId: EnvironmentId,
  project: MachineProjectInput,
  projects: readonly MachineProjectInput[],
  machineOf: (environmentId: EnvironmentId) => { name: string; seen: MachineSeen },
  retired?: ReadonlyMap<string, unknown>,
): MachineProjectCopy[] {
  const members = project.workspaceSettings?.logicalProject?.members ?? [];
  const seen = new Set<string>([environmentId]);
  const copies: MachineProjectCopy[] = [];
  for (const member of members) {
    if (seen.has(member.environmentId)) continue;
    seen.add(member.environmentId);
    const copy = projects.find(
      (candidate) =>
        candidate.environmentId === member.environmentId && candidate.id === member.projectId,
    );
    const words = copy ? roleWords(copy, projects, retired) : null;
    copies.push({
      environmentId: member.environmentId,
      ...machineOf(member.environmentId),
      folder: copy?.workspaceRoot ?? null,
      roleLabel: words?.roleLabel ?? null,
      ...(words?.roleValues ? { roleValues: words.roleValues } : {}),
    });
  }
  return copies;
}

/** Shared copies first, then by name, so the same project sits in the same place on each machine. */
function byListOrder(left: MachineProject, right: MachineProject): number {
  return (
    Number(right.role !== "only-here") - Number(left.role !== "only-here") ||
    left.title.localeCompare(right.title)
  );
}

/** Which list a copy belongs in, by the same rules as the sidebar. */
function projectListOf(project: MachineProjectInput): keyof MachineProjects {
  if (project.workspaceSettings?.archived) return "archived";
  return isAutomatedProject(project) ? "automated" : "own";
}

function projectsOn(
  environmentId: EnvironmentId,
  seen: boolean,
  projects: readonly MachineProjectInput[],
  machineOf: (environmentId: EnvironmentId) => { name: string; seen: MachineSeen },
  scratchRootFor: (environmentId: EnvironmentId) => string | null | undefined,
  retired?: ReadonlyMap<string, unknown>,
): MachineProjects {
  const lists: Record<keyof MachineProjects, MachineProject[]> = {
    own: [],
    automated: [],
    archived: [],
  };
  if (seen) {
    for (const project of projects) {
      if (
        project.environmentId !== environmentId ||
        isScratchProject(project, scratchRootFor(environmentId))
      )
        continue;
      const shared = isSharedProject(project);
      const unlinked = shared ? [] : unlinkedElsewhereCopies(project, projects);
      const unlinkedNames = [
        ...new Set(unlinked.map((copy) => machineOf(copy.environmentId).name)),
      ];
      const words = shared
        ? roleWords(project, projects, retired)
        : unlinked.length > 0
          ? {
              role: "only-here" as const,
              roleLabel: "Separate project · also on {machine}",
              roleHelp:
                "{machine} has this repository as a separate project. Link them from the project menu to share one coordinator, plan and memory.",
              roleValues: { machine: unlinkedNames.join(", ") },
            }
          : {
              role: "only-here" as const,
              roleLabel: "Only on {machine}",
              roleHelp: "No other machine has this project.",
              roleValues: { machine: machineOf(environmentId).name },
            };
      const elsewhere = shared
        ? otherCopies(environmentId, project, projects, machineOf, retired)
        : unlinked.map((copy) => ({
            environmentId: copy.environmentId,
            ...machineOf(copy.environmentId),
            folder: copy.workspaceRoot,
            roleLabel: null,
          }));
      lists[projectListOf(project)].push({
        key: project.workspaceSettings?.logicalProject?.id ?? project.id,
        title: logicalProjectTitle(project),
        ...words,
        alsoOn: elsewhere.map((copy) => copy.name),
        elsewhere,
        folder: project.workspaceRoot,
      });
    }
  } else {
    // A machine this app cannot see still shows up in the member lists of the
    // copies it can see; name those projects without guessing role or folder.
    const seenIdentities = new Set<string>();
    for (const project of projects) {
      const logical = project.workspaceSettings?.logicalProject;
      if (!logical || !isSharedProject(project) || seenIdentities.has(logical.id)) continue;
      if (!logical.members.some((member) => member.environmentId === environmentId)) continue;
      seenIdentities.add(logical.id);
      const elsewhere = otherCopies(environmentId, project, projects, machineOf, retired);
      // That machine's own copy is out of sight, so the copies in sight decide together.
      const copies = projects.filter(
        (copy) => copy.workspaceSettings?.logicalProject?.id === logical.id,
      );
      const list = copies.every((copy) => projectListOf(copy) === "archived")
        ? "archived"
        : copies.every((copy) => projectListOf(copy) !== "own")
          ? "automated"
          : "own";
      lists[list].push({
        key: logical.id,
        title: logicalProjectTitle(project),
        role: null,
        roleLabel: "Connect to see its state",
        roleHelp:
          "This app cannot see this machine, so it cannot tell what it does for this project.",
        alsoOn: elsewhere.map((copy) => copy.name),
        elsewhere,
        folder: null,
      });
    }
  }
  return {
    own: lists.own.toSorted(byListOrder),
    automated: lists.automated.toSorted(byListOrder),
    archived: lists.archived.toSorted(byListOrder),
  };
}

function accountsOn(
  environmentId: EnvironmentId,
  blocks: readonly Pick<HostLimitBlock, "environmentId" | "providers">[],
): MachineAccount[] {
  const block = blocks.find((candidate) => candidate.environmentId === environmentId);
  return (block?.providers ?? []).map((row) => ({
    key: row.key,
    provider: row.label,
    identity: row.identity ?? ACCOUNT_NOT_REPORTED,
    alsoOn: row.sharedWith,
  }));
}

/** A connected machine answers for itself; otherwise the primary server's last read of it. */
function peerRulesOf(
  environment: MachineEnvironmentInput | undefined,
  machine: StudioFleetMachine | null | undefined,
): { readonly peer: TeamRulesPeerRules | undefined; readonly known: boolean } {
  if (environment?.phase === "connected" && environment.configKnown === true) {
    return { peer: teamRulesPeerFromSummary(environment.teamRules), known: true };
  }
  return { peer: machine?.teamRules, known: machine?.status === "reachable" };
}

/**
 * The rows, this machine first, then the machines this app connects to in
 * catalog order, then private machines it cannot see yet in the server's order.
 */
export function buildMachineRows(input: {
  readonly environments: readonly MachineEnvironmentInput[];
  readonly primaryEnvironmentId: EnvironmentId | null;
  readonly fleet: StudioFleetSnapshot | null;
  /** Saved route origins by environment id; a machine saved only at an old address reads as not saved. */
  readonly savedOrigins?: ReadonlyMap<string, ReadonlySet<string>>;
  readonly canPair: boolean;
  readonly projects: readonly MachineProjectInput[];
  readonly hostBlocks: readonly Pick<HostLimitBlock, "environmentId" | "providers">[];
  /** This machine's grants to coordinator machines, when its server lists them. */
  readonly workGrants?: StudioWorkGrantsSnapshot | null;
  /** Each machine's scratch folder, whose project ("No project") is never listed. */
  readonly scratchRootFor?: (environmentId: EnvironmentId) => string | null | undefined;
  /** The name the person gave a machine; the rows' own label otherwise. */
  readonly displayName?: (environmentId: EnvironmentId, label: string) => string;
  /** Old records of machines that joined again, by id (`replacedMachineRecords`). */
  readonly replaced?: ReadonlyMap<string, string>;
}): MachineRowModel[] {
  const fleetMachines = input.fleet?.machines ?? [];
  const fleetByEnvironment = new Map(
    fleetMachines.map((machine) => [machine.environmentId, machine] as const),
  );
  const saved = new Set<string>(input.environments.map((environment) => environment.environmentId));
  const ownRules = input.environments.find(
    (environment) => environment.environmentId === input.primaryEnvironmentId,
  )?.teamRules;
  const anyRules =
    ownRules !== undefined ||
    input.environments.some((environment) => environment.teamRules !== undefined) ||
    fleetMachines.some((machine) => machine.teamRules !== undefined);
  const peerRulesFields = (
    label: string,
    environment: MachineEnvironmentInput | undefined,
    machine: StudioFleetMachine | null | undefined,
  ) => {
    const { peer, known } = peerRulesOf(environment, machine);
    return {
      teamRules: anyRules ? teamRulesPeerMachineView(ownRules, peer, known) : null,
      // A machine that has not answered is not known to differ, so only a whole-fleet rule names it.
      connectLock: known
        ? teamRulesMachineLock(ownRules, { label, fingerprint: peer?.fingerprint })
        : teamRulesMachineLinkLock(ownRules),
    };
  };
  const labels = new Map<string, string>([
    ...fleetMachines.map((machine) => [machine.environmentId, machine.label] as const),
    ...input.environments.map(
      (environment) => [environment.environmentId, environment.label] as const,
    ),
  ]);
  const nameOf = (environmentId: EnvironmentId) => {
    const label = labels.get(environmentId) ?? "another machine";
    return input.displayName?.(environmentId, label) ?? label;
  };
  const environmentsById = new Map(
    input.environments.map((environment) => [environment.environmentId, environment] as const),
  );
  const seenOf = (environmentId: EnvironmentId): MachineSeen => {
    if (environmentId === input.primaryEnvironmentId)
      return { state: "this-machine", text: "This machine" };
    const environment = environmentsById.get(environmentId);
    if (!environment) return { state: "not-connected", text: "Not connected" };
    return environment.phase === "connected"
      ? { state: "connected", text: "Online" }
      : { state: "elsewhere", text: environment.statusText };
  };
  const machineOf = (environmentId: EnvironmentId) => ({
    name: nameOf(environmentId),
    seen: seenOf(environmentId),
  });
  const scratchRootFor = input.scratchRootFor ?? (() => null);
  const ordered = input.environments.toSorted(
    (left, right) =>
      Number(right.environmentId === input.primaryEnvironmentId) -
      Number(left.environmentId === input.primaryEnvironmentId),
  );

  const rows: MachineRowModel[] = ordered.map((environment) => {
    const isThisMachine = environment.environmentId === input.primaryEnvironmentId;
    const fleetMachine = isThisMachine
      ? null
      : (fleetByEnvironment.get(environment.environmentId) ?? null);
    const connected = environment.phase === "connected";
    const replacedBy = isThisMachine
      ? undefined
      : (input.replaced?.get(environment.environmentId) as EnvironmentId | undefined);
    const seen: MachineSeen = replacedBy
      ? { state: "not-connected", text: "Old record: this machine joined again as a new one" }
      : seenOf(environment.environmentId);
    return {
      replacedBy: replacedBy ?? null,
      environmentId: environment.environmentId,
      label: environment.label,
      machineName:
        fleetMachine?.machineName && fleetMachine.machineName !== environment.label
          ? fleetMachine.machineName
          : null,
      seen,
      fleetMachine,
      // Saved only at an address it has left: Connect adds its new one.
      connect:
        fleetMachine && !fleetMachineSaved(fleetMachine, saved, input.savedOrigins)
          ? fleetConnectAction(fleetMachine, input.canPair)
          : null,
      workers: fleetMachine ? workerGrant(fleetMachine) : null,
      workHere: isThisMachine ? null : workHereFor(environment.environmentId, input.workGrants),
      projects: projectsOn(
        environment.environmentId,
        true,
        input.projects,
        machineOf,
        scratchRootFor,
        input.replaced,
      ),
      accounts: accountsOn(environment.environmentId, input.hostBlocks),
      connectBothWays: fleetMachine !== null && connected,
      canAllowBack: canAllowBack({
        environmentId: environment.environmentId,
        primaryEnvironmentId: input.primaryEnvironmentId,
        connected,
        workGrants: input.workGrants,
      }),
      ...(isThisMachine
        ? { teamRules: anyRules ? teamRulesOwnMachineView(ownRules) : null, connectLock: null }
        : peerRulesFields(
            environment.label,
            environment,
            fleetByEnvironment.get(environment.environmentId),
          )),
      // Without a fleet answer yet, "not listed" means nothing.
      canAddForAgents:
        !isThisMachine &&
        connected &&
        fleetMachine === null &&
        input.fleet !== null &&
        input.primaryEnvironmentId !== null,
    };
  });

  for (const machine of fleetMachines) {
    if (machine.environmentId === input.primaryEnvironmentId || saved.has(machine.environmentId))
      continue;
    rows.push({
      environmentId: machine.environmentId,
      label: machine.label,
      machineName:
        machine.machineName && machine.machineName !== machine.label ? machine.machineName : null,
      seen: unopenedFleetMachineSeen(machine),
      fleetMachine: machine,
      connect: fleetConnectAction(machine, input.canPair),
      workers: workerGrant(machine),
      workHere: workHereFor(machine.environmentId, input.workGrants),
      projects: projectsOn(
        machine.environmentId,
        false,
        input.projects,
        machineOf,
        scratchRootFor,
        input.replaced,
      ),
      accounts: null,
      connectBothWays: false,
      ...peerRulesFields(machine.label, undefined, machine),
      canAddForAgents: false,
      canAllowBack: false,
    });
  }
  return rows;
}

/**
 * Whether to offer letting another machine run work on this one. A stopped or
 * ended grant whose management key is gone can only come back through a fresh
 * invitation, so it is offered again; without a grants answer yet "none" means
 * nothing, as for Add for agents.
 */
export function canAllowBack(input: {
  readonly environmentId: EnvironmentId;
  readonly primaryEnvironmentId: EnvironmentId | null;
  readonly connected: boolean;
  readonly workGrants: StudioWorkGrantsSnapshot | null | undefined;
}): boolean {
  if (input.primaryEnvironmentId === null || input.environmentId === input.primaryEnvironmentId)
    return false;
  if (!input.connected || !input.workGrants) return false;
  const existing = input.workGrants.grants.find(
    (grant) => grant.coordinatorEnvironmentId === input.environmentId,
  );
  return !existing || workGrantNeedsRejoin(existing);
}

/**
 * Private machines this app cannot see: not this machine and not connected
 * here at the address the server lists. Their projects, an assistant among
 * them, stay invisible until connected.
 */
export function unseenFleetMachines(input: {
  readonly fleet: StudioFleetSnapshot | null;
  readonly primaryEnvironmentId: EnvironmentId | null;
  readonly savedEnvironmentIds: ReadonlySet<string>;
  readonly savedOrigins?: ReadonlyMap<string, ReadonlySet<string>>;
}): StudioFleetMachine[] {
  return (input.fleet?.machines ?? []).filter(
    (machine) =>
      machine.environmentId !== input.primaryEnvironmentId &&
      !fleetMachineSaved(machine, input.savedEnvironmentIds, input.savedOrigins),
  );
}

/**
 * The address the other machine should pair with: the one its own server
 * already reaches this machine at, then this page's address, then this
 * server's direct routes and what the desktop app advertises. Loopback and
 * the desktop app's own origin only reach this machine, so they never qualify.
 */
export function pairingLinkBaseUrl(input: {
  readonly addressSeenThere: string | null;
  readonly pageUrl: string | null;
  readonly directEndpoints: ReadonlyArray<{ readonly httpBaseUrl: string }>;
  readonly advertisedEndpoints: ReadonlyArray<{ readonly httpBaseUrl: string }>;
}): string | null {
  const candidates = [
    input.addressSeenThere,
    input.pageUrl,
    ...input.directEndpoints.map((endpoint) => endpoint.httpBaseUrl),
    ...input.advertisedEndpoints.map((endpoint) => endpoint.httpBaseUrl),
  ];
  for (const candidate of candidates) {
    if (!candidate || !isShareablePairingUrl(candidate)) continue;
    return new URL(candidate).origin;
  }
  return null;
}

/** What the other machine's own fleet list says about this one. */
export type SeesThisMachine = "yes" | "no" | "unknown";

/**
 * Whether the other machine's app lists this one and can open it, read from
 * that machine's own fleet snapshot. No snapshot means this window could not
 * ask it. An entry that is unreachable, unpaired or answered as a different
 * machine does not count: its Connect there is disabled, so the one-time
 * link stays the recovery path.
 */
export function seesThisMachineFrom(
  snapshot: {
    readonly machines: ReadonlyArray<{
      readonly environmentId: string;
      readonly status: StudioFleetMachine["status"];
      readonly pairingConfigured: boolean;
    }>;
  } | null,
  primaryEnvironmentId: string | null,
): SeesThisMachine {
  if (snapshot === null || primaryEnvironmentId === null) return "unknown";
  const machine = snapshot.machines.find((m) => m.environmentId === primaryEnvironmentId);
  return machine !== undefined && machine.status === "reachable" && machine.pairingConfigured
    ? "yes"
    : "no";
}

/** Where to paste the link on the other machine. */
export function connectBothWaysInstruction(machineLabel: string): string {
  return `On ${machineLabel}, open Settings > Machines > Advanced > Saved connections > Add connection > Remote link and paste this link.`;
}

/** A saved machine record, as `replacedMachineRecords` reads it. */
export interface SavedMachineRecord {
  readonly environmentId: string;
  /** The computer name the record was saved under, not a nickname. */
  readonly label: string;
  readonly connected: boolean;
}

/** A machine on this account's Connect list: the computer name it linked with. */
export interface ConnectListedMachine {
  readonly label: string;
  readonly online: boolean;
}

const computerNameKey = (name: string) => name.trim().replace(/\s+/g, " ").toLowerCase();

/**
 * Saved records of a machine that joined again under a new id (a reinstall, a
 * reset or a new data folder mints a new environment id), each mapped to the id
 * it lives on now. Every lookup stays by id: this only says which dead record a
 * card or banner should call an old record and offer to remove, never which
 * machine to reach.
 *
 * It answers only from complete lists: with no fleet answer, or a Connect list
 * that is loading, failed, offline or empty (signed out), it marks nothing. A
 * record counts as replaced only when it is not this machine, this app cannot
 * connect to it, and neither list holds it; and exactly one machine anywhere
 * goes by its computer name, that machine is alive (reachable from this
 * machine, online on Connect or connected here), and its name is the computer's
 * own name: the name the machine reported, or the one it linked to Connect with,
 * never a fleet entry's label or a nickname.
 */
export function replacedMachineRecords(input: {
  readonly saved: ReadonlyArray<SavedMachineRecord>;
  /** This machine's list; null before it answers. */
  readonly fleet: ReadonlyArray<
    Pick<StudioFleetMachine, "environmentId" | "machineName" | "status">
  > | null;
  /** This account's Connect list, by environment id; null while it is not complete. */
  readonly connect: ReadonlyMap<string, ConnectListedMachine> | null;
  readonly primaryEnvironmentId: string | null;
}): ReadonlyMap<string, string> {
  const replaced = new Map<string, string>();
  if (input.fleet === null || input.connect === null || input.connect.size === 0) return replaced;
  const fleetIds = new Set<string>(input.fleet.map((machine) => machine.environmentId));
  // Every machine whose computer name is known, by name, and which of them are alive.
  const byName = new Map<string, Set<string>>();
  const alive = new Set<string>();
  const add = (environmentId: string, name: string | undefined, live: boolean) => {
    if (name === undefined || name.trim() === "") return;
    const key = computerNameKey(name);
    byName.set(key, (byName.get(key) ?? new Set()).add(environmentId));
    if (live) alive.add(environmentId);
  };
  for (const machine of input.fleet)
    add(machine.environmentId, machine.machineName, machine.status === "reachable");
  for (const [environmentId, machine] of input.connect)
    add(environmentId, machine.label, machine.online);
  for (const record of input.saved)
    if (record.connected) add(record.environmentId, record.label, true);
  for (const record of input.saved) {
    const id = record.environmentId;
    if (id === input.primaryEnvironmentId || record.connected) continue;
    if (fleetIds.has(id) || input.connect.has(id) || record.label.trim() === "") continue;
    const others = [...(byName.get(computerNameKey(record.label)) ?? [])].filter(
      (other) => other !== id,
    );
    if (others.length === 1 && alive.has(others[0]!)) replaced.set(id, others[0]!);
  }
  return replaced;
}

/**
 * The machine a record joined again as, or null: the same test as
 * `replacedMachineRecords`, asked before the record leaves this machine's list,
 * so removing it can say there is nothing left on its old install and forget
 * this app's saved connection to it too. A record this app reaches, or that this
 * machine's list still reaches, is never one.
 */
export function rejoinedMachineOf(
  input: Parameters<typeof replacedMachineRecords>[0],
  id: string,
): string | null {
  const saved = input.saved.find((record) => record.environmentId === id);
  const listed = input.fleet?.find((machine) => machine.environmentId === id);
  if (saved?.connected || listed?.status === "reachable") return null;
  const label = saved?.label || listed?.machineName;
  if (!label) return null;
  const replaced = replacedMachineRecords({
    ...input,
    saved: [
      ...input.saved.filter((record) => record.environmentId !== id),
      { environmentId: id, label, connected: false },
    ],
    fleet: input.fleet?.filter((machine) => machine.environmentId !== id) ?? null,
  });
  return replaced.get(id) ?? null;
}

export type MachineTextTranslator = (
  text: string,
  values?: Readonly<Record<string, string | number>>,
) => string;

function roundMachineMemoryGb(value: number): number {
  return value < 10 ? Math.round(value * 10) / 10 : Math.round(value);
}

const LOW_DISK_REASON_RE = /^low disk \(([\d.]+) GB free\)$/;
const LOW_MEMORY_REASON_RE = /^low memory \(([\d.]+) GB free\)$/;
const HIGH_LOAD_REASON_RE = /^high CPU load \(([\d.]+)\/core\)$/;
const ACTIVE_RUNS_REASON_RE = /^(\d+)\/(\d+) active runs$/;

function formatBusyReason(reason: string, tx: MachineTextTranslator): string {
  const diskMatch = LOW_DISK_REASON_RE.exec(reason);
  if (diskMatch) {
    const memory = Number(diskMatch[1]);
    if (Number.isFinite(memory)) return tx("low disk ({memory} GB free)", { memory });
  }
  const memoryMatch = LOW_MEMORY_REASON_RE.exec(reason);
  if (memoryMatch) {
    const memory = Number(memoryMatch[1]);
    if (Number.isFinite(memory)) return tx("low memory ({memory} GB free)", { memory });
  }
  const loadMatch = HIGH_LOAD_REASON_RE.exec(reason);
  if (loadMatch) {
    const load = Number(loadMatch[1]);
    if (Number.isFinite(load)) return tx("high CPU load ({load}/core)", { load });
  }
  const runsMatch = ACTIVE_RUNS_REASON_RE.exec(reason);
  if (runsMatch) {
    const active = Number(runsMatch[1]);
    const cap = Number(runsMatch[2]);
    if (Number.isFinite(active) && Number.isFinite(cap)) {
      return tx("{active}/{cap} active runs", { active, cap });
    }
  }
  return reason;
}

/**
 * Concise hardware specs line for Settings > Machines, e.g.
 * "Apple M5 Max · 16 cores · 64 GB RAM". Returns null when absent.
 */
export function formatMachineHardware(
  hardware: OrchestratorMcpMachineHardware | undefined,
  tx: MachineTextTranslator,
): string | null {
  if (!hardware) return null;
  const parts: string[] = [];
  const cpuModel = hardware.cpuModel?.trim();
  if (cpuModel) parts.push(cpuModel);
  if (hardware.cpuCores > 0) {
    parts.push(tx("{cores} cores", { cores: hardware.cpuCores }));
  }
  if (hardware.memoryGiB > 0) {
    parts.push(tx("{memory} GB RAM", { memory: roundMachineMemoryGb(hardware.memoryGiB) }));
  }
  return parts.length > 0 ? parts.join(" · ") : null;
}

export interface FormattedMachineLoad {
  readonly busy: boolean;
  readonly text: string;
}

/**
 * Concise live load / busy badge text for Settings > Machines. Returns null
 * when live load is unavailable (older peers or unreachable machines).
 */
export function formatMachineLoad(
  load: OrchestratorMcpMachineLoad | undefined,
  tx: MachineTextTranslator,
): FormattedMachineLoad | null {
  if (!load) return null;
  if (load.busy) {
    const reasons = load.busyReasons
      .map((reason) => reason.trim())
      .filter((reason) => reason.length > 0)
      .map((reason) => formatBusyReason(reason, tx))
      .join(", ");
    return {
      busy: true,
      text: reasons.length > 0 ? tx("Busy: {reasons}", { reasons }) : tx("Busy"),
    };
  }
  const freeMemory =
    load.memoryAvailableGiB !== undefined && load.memoryAvailableGiB >= 0
      ? roundMachineMemoryGb(load.memoryAvailableGiB)
      : null;
  if (load.activeRuns > 0) {
    return {
      busy: false,
      text:
        freeMemory !== null
          ? tx("{count} running · {memory} GB free", {
              count: load.activeRuns,
              memory: freeMemory,
            })
          : tx("{count} running", { count: load.activeRuns }),
    };
  }
  return {
    busy: false,
    text:
      freeMemory !== null
        ? tx("Idle · {memory} GB free", { memory: freeMemory })
        : tx("No active runs"),
  };
}
