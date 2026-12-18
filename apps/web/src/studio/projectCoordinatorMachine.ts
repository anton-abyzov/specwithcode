/**
 * Which machine's orchestrator a person is looking at. A project added on
 * several machines has a checkout per machine; with the copies linked, each
 * machine may run its own coordinator (0969). Viewing one only reads that
 * machine's server: it never moves a thread or a coordinator. The last viewed
 * checkout is saved per project so a reload opens the same view.
 *
 * @module projectCoordinatorMachine
 */
import type { EnvironmentProject } from "@specweave-studio/client-runtime/state/shell";
import type { LogicalProjectMember } from "@specweave-studio/contracts";
import { COORDINATOR_PENDING_PROBLEM, copyRoles, logicalCoordinators } from "./projectDomain";
import { deriveLogicalProjectKey } from "../logicalProject";
import { isOrdinaryProjectChoice } from "./projectListVisibility";
import { isProjectFolder } from "./projectMachineFolders";
import type { MachineRowRole } from "./machineRowState";
import type { CopyRoleText } from "./workersOnlyCopy";

export { coordinatorCheckout, coordinatorElsewhere } from "./workersOnlyCopy";

export interface CoordinatorMachineMember {
  readonly environmentId: string;
  readonly id: string;
}

/** The saved form of a checkout: `environmentId:projectId`. */
export function coordinatorMachineKey(member: CoordinatorMachineMember): string {
  return `${member.environmentId}:${member.id}`;
}

/**
 * An independent checkout can open a separate linked project for the same
 * repository and subfolder. Keep these destinations out of the checkout
 * list so navigation never writes a foreign key to the current project.
 */
export function linkedCoordinatorProjects(
  viewed: EnvironmentProject,
  projects: readonly EnvironmentProject[],
  placeOf: (project: EnvironmentProject) => string | null,
  retired?: { has(environmentId: string): boolean },
) {
  const eligible = (project: EnvironmentProject) =>
    !!project.workspaceRoot &&
    isProjectFolder(project.workspaceRoot, project.id) &&
    isOrdinaryProjectChoice(project, () => null, "code");
  if (viewed.workspaceSettings?.logicalProject || !eligible(viewed)) return [];
  const place = placeOf(viewed);
  if (place === null) return [];
  const groups = new Map<string, EnvironmentProject[]>();
  const matched = new Set<string>();
  for (const candidate of projects) {
    if (
      !candidate.workspaceSettings?.logicalProject ||
      !eligible(candidate) ||
      retired?.has(candidate.environmentId)
    )
      continue;
    const key = deriveLogicalProjectKey(candidate);
    if (placeOf(candidate) === place) matched.add(key);
    const members = groups.get(key) ?? [];
    members.push(candidate);
    groups.set(key, members);
  }
  return [...groups]
    .filter(([key]) => matched.has(key))
    .sort(([a], [b]) => a.localeCompare(b))
    .map(([key, members]) => {
      const sorted = members.toSorted((a, b) =>
        coordinatorMachineKey(a).localeCompare(coordinatorMachineKey(b)),
      );
      const main = logicalCoordinators(sorted, retired)?.coordinators[0] ?? sorted[0]!;
      const unseen = unloadedMachineRefs(sorted)
        .map((member) => member.environmentId)
        .filter((id) => !retired?.has(id))
        .sort();
      return {
        key,
        title: main.workspaceSettings?.logicalProject?.title || main.title,
        machines: [
          ...new Set([
            main.environmentId,
            ...sorted.map((member) => member.environmentId),
            ...unseen,
          ]),
        ],
      };
    });
}

/** A machine on a version from before every machine ran its own coordinator. */
export const COORDINATOR_NEEDS_UPDATE_PROBLEM =
  "This machine needs an update before the coordinator can take messages. Update Persi there.";
export const UNCONFIRMED_COORDINATOR_PROBLEM =
  "This machine has not confirmed where the coordinator is yet. Reconnect it to send messages.";

/** The same for a machine this window can name: a phrase and its machine, translated where shown. */
export const unconfirmedCoordinatorProblem = (machine: string): CopyRoleText => ({
  text: "{machine} has not confirmed where the coordinator is yet. Reconnect it to send messages.",
  values: { machine },
});

export interface CoordinatorView<T extends CoordinatorMachineMember> {
  readonly member: T | undefined;
  /**
   * The route or the last viewed checkout is not listed now. The page says so
   * instead of quietly showing another machine in its place.
   */
  readonly missing: boolean;
  /** Why the viewed copy's coordinator cannot take messages; null when it can. */
  readonly problem: string | null;
}

/**
 * The checkout the project page shows. An explicit route checkout wins and is
 * never replaced. The last viewed checkout comes next, even while its machine
 * is unreachable: the page then shows that machine's last synced state,
 * read-only. Only with neither does a default apply: for a linked project, a
 * coordinator on this computer, then a reachable one; otherwise this
 * computer's checkout, then a reachable one.
 */
export function chooseCoordinatorView<T extends EnvironmentProject>(input: {
  readonly members: readonly T[];
  readonly checkoutKey?: string | null | undefined;
  readonly lastViewed?: string | undefined;
  readonly primaryEnvironmentId: string | null;
  /** Machines known to be unreachable now; a machine still connecting is not one. */
  readonly unreachable?: ReadonlySet<string>;
}): CoordinatorView<T> {
  const { members, checkoutKey, lastViewed, primaryEnvironmentId } = input;
  const unreachable = input.unreachable ?? new Set<string>();
  const roles = logicalCoordinators(members);
  const viewOf = (member: T | undefined, missing = false): CoordinatorView<T> => ({
    member,
    missing,
    problem: member && roles ? coordinatorProblem(member, roles) : null,
  });
  if (checkoutKey) {
    const exact = members.find((member) => coordinatorMachineKey(member) === checkoutKey);
    return exact ? viewOf(exact) : { member: undefined, missing: true, problem: null };
  }
  if (lastViewed) {
    const environmentId = checkoutKeyEnvironmentId(lastViewed);
    const viewed =
      members.find((member) => coordinatorMachineKey(member) === lastViewed) ??
      members.find((member) => member.environmentId === environmentId);
    if (viewed) return viewOf(viewed);
  }
  const reachable = (candidates: readonly T[]) =>
    candidates.filter((member) => !unreachable.has(member.environmentId));
  const preferred = (candidates: readonly T[]) =>
    (primaryEnvironmentId !== null
      ? candidates.find((member) => member.environmentId === primaryEnvironmentId)
      : undefined) ?? candidates[0];
  const fallback =
    (roles
      ? (roles.coordinators.find((member) => member.environmentId === primaryEnvironmentId) ??
        reachable(roles.coordinators)[0] ??
        roles.coordinators[0] ??
        roles.pending[0])
      : undefined) ??
    preferred(reachable(members)) ??
    preferred(members);
  return viewOf(fallback, Boolean(lastViewed) && members.length > 0);
}

/**
 * Why a linked checkout is not listed. host-unknown: this device is not paired
 * with the checkout's machine. host-refused: the connection stopped for good or
 * this build cannot talk to the machine, so it does not come back on its own.
 * host-offline: the machine is paired but cannot be reached now. host-loading:
 * the machine is connecting, or connected and has not sent its projects since.
 * not-registered: the machine sent its projects and has no such project.
 */
export type CheckoutUnavailableReason =
  | "host-unknown"
  | "host-refused"
  | "host-offline"
  | "host-loading"
  | "not-registered";

/** The machine part of a saved `environmentId:projectId` checkout key. */
export function checkoutKeyEnvironmentId(key: string): string {
  const separator = key.indexOf(":");
  return separator > 0 ? key.slice(0, separator) : key;
}

export function checkoutUnavailableReason(input: {
  readonly environmentId: string;
  readonly environments: ReadonlyArray<{
    readonly environmentId: string;
    readonly connection: { readonly phase: string };
  }>;
  /** Machines known to be unreachable now; a machine still connecting is not one. */
  readonly unreachable: ReadonlySet<string>;
  /** The machine's project list is synchronized since it last connected. */
  readonly projectsLive: boolean;
}): CheckoutUnavailableReason {
  const environment = input.environments.find(
    (candidate) => candidate.environmentId === input.environmentId,
  );
  if (!environment) return "host-unknown";
  const { phase } = environment.connection;
  if (phase === "error" || phase === "unsupported") return "host-refused";
  if (input.unreachable.has(input.environmentId)) return "host-offline";
  if (phase !== "connected" || !input.projectsLive) return "host-loading";
  return "not-registered";
}

/**
 * A checkout whose machine is online, has sent its projects since it connected and has
 * no such project: it is gone, not late, and the group's own checkout opens instead.
 * One the machine still has, in another group, is not gone.
 */
export function checkoutAnsweredMissing(input: {
  readonly key: string | null | undefined;
  readonly projects: ReadonlyArray<{ readonly environmentId: string; readonly id: string }>;
  readonly environments: Parameters<typeof checkoutUnavailableReason>[0]["environments"];
  readonly unreachable: ReadonlySet<string>;
  /** The key's machine has sent its projects since it last connected. */
  readonly projectsLive: boolean;
}): boolean {
  const { key } = input;
  if (!key) return false;
  if (input.projects.some((project) => `${project.environmentId}:${project.id}` === key))
    return false;
  return (
    checkoutUnavailableReason({
      environmentId: checkoutKeyEnvironmentId(key),
      environments: input.environments,
      unreachable: input.unreachable,
      projectsLive: input.projectsLive,
    }) === "not-registered"
  );
}

function coordinatorProblem<T extends EnvironmentProject>(
  member: T,
  roles: NonNullable<ReturnType<typeof logicalCoordinators<T>>>,
): string | null {
  // Every machine runs its own coordinator: an active one takes messages, whatever another
  // machine's record claims about it.
  if (roles.coordinators.includes(member) || roles.superseded.includes(member)) return null;
  if (roles.pending.includes(member)) return COORDINATOR_PENDING_PROBLEM;
  if (member.workspaceSettings?.coordinatorBinding?.state === "transferred")
    return COORDINATOR_NEEDS_UPDATE_PROBLEM;
  return UNCONFIRMED_COORDINATOR_PROBLEM;
}

/**
 * The checkout a project page must reach before it shows anything: the one the
 * route names, else this window's own seat of a linked Persi, else the last
 * machine viewed. The own seat comes before the saved choice, so a Persi last
 * viewed on a machine this window no longer reaches still opens here (1448
 * AC-20) instead of saying that machine cannot be opened.
 */
export function pageMachineKey(input: {
  readonly routeCheckout: string | null | undefined;
  readonly ownSeatKey: string | null | undefined;
  readonly lastChoice: string | null | undefined;
}): string | null {
  return input.routeCheckout ?? input.ownSeatKey ?? input.lastChoice ?? null;
}

/**
 * A linked machine the key names that this device has never loaded: the shared
 * project lists it, but no synced copy of it is here. Its state is Unknown, and
 * the page says so rather than showing another machine. Null when the key is
 * loaded, absent, or not one of the project's linked machines.
 */
export function unloadedMachineRef(
  members: ReadonlyArray<EnvironmentProject>,
  key: string | null | undefined,
): LogicalProjectMember | null {
  if (!key || members.some((member) => coordinatorMachineKey(member) === key)) return null;
  for (const member of members)
    for (const ref of member.workspaceSettings?.logicalProject?.members ?? [])
      if (`${ref.environmentId}:${ref.projectId}` === key) return ref;
  return null;
}

/** Every linked machine the project lists that this device has never loaded. */
export function unloadedMachineRefs(
  members: ReadonlyArray<EnvironmentProject>,
): LogicalProjectMember[] {
  const loaded = new Set(members.map(coordinatorMachineKey));
  const refs = new Map<string, LogicalProjectMember>();
  for (const member of members)
    for (const ref of member.workspaceSettings?.logicalProject?.members ?? []) {
      const key = `${ref.environmentId}:${ref.projectId}`;
      if (!loaded.has(key)) refs.set(key, ref);
    }
  return [...refs.values()];
}

/** One machine's copy of the project, as the orchestrator switcher lists it. */
export interface OrchestratorCopy {
  readonly key: string;
  readonly machine: string;
  /** Null when the project has no folder attached. */
  readonly folder: string | null;
  /**
   * coordinator: runs its own coordinator. workers: a linked copy that only runs
   * workers. pending: a coordinator move to it is not confirmed yet.
   * independent: the same repository, not linked, with its own orchestrator.
   */
  readonly role: "coordinator" | "workers" | "pending" | "independent";
  /** The copy project-wide settings are read from and written to (`copyRoles`). */
  readonly main: boolean;
  /** What the machine's menu row is built from (`machineRowState`). */
  readonly rowRole: MachineRowRole;
  /** "Separate project" for a checkout that is not linked; a linked machine has no word. */
  readonly label: CopyRoleText;
  /** A coordinator can be started on this linked copy now. */
  readonly canStart: boolean;
}

/**
 * The copies the switcher lists. Checkouts of one repository that were never
 * linked are independent projects with their own orchestrators: the switcher
 * views them, and nothing treats them as one project.
 */
export function orchestratorCopies<T extends EnvironmentProject>(
  members: readonly T[],
  machineOf: (member: T) => string,
  startReady: (environmentId: T["environmentId"]) => boolean,
  /** Old records of machines that joined again; the same set Settings passes. */
  retired?: { has(environmentId: string): boolean },
): OrchestratorCopy[] {
  const roles = copyRoles(members, retired);
  return members.map((member) => {
    const of = member.workspaceSettings?.logicalProject
      ? roles.get(coordinatorMachineKey(member))
      : undefined;
    const role: OrchestratorCopy["role"] = !of
      ? members.length > 1
        ? "independent"
        : "coordinator"
      : of.role === "main" || of.role === "also-main"
        ? "coordinator"
        : of.role === "moving"
          ? "pending"
          : "workers";
    return {
      key: coordinatorMachineKey(member),
      machine: machineOf(member),
      folder: member.workspaceRoot,
      role,
      main: of?.role === "main",
      rowRole: of ? "linked" : role === "independent" ? "independent" : "single",
      // A checkout registered on its own is a separate project, not part of this one.
      label: { text: !of && role === "independent" ? "Separate project" : "" },
      // Narrowed by keptCoordinatorCopies once the page has the threads.
      canStart:
        role === "workers" &&
        member.workspaceSettings?.coordinatorBinding?.state === "transferred" &&
        startReady(member.environmentId),
    };
  });
}

/**
 * Narrows `canStart` to copies that really kept a coordinator of their own: a
 * conversation exists in that copy's coordinator thread, and its coordinator moved
 * to another machine. A transferred binding alone does not say so: a copy that
 * joined as workers only is transferred too, and a move into a separate worktree
 * leaves the registered copy transferred with a successor on its own machine.
 */
export function keptCoordinatorCopies<T extends EnvironmentProject>(
  copies: readonly OrchestratorCopy[],
  members: readonly T[],
  hasThread: (environmentId: T["environmentId"], threadId: string) => boolean,
): OrchestratorCopy[] {
  return copies.map((copy) => {
    if (!copy.canStart) return copy;
    const member = members.find((candidate) => coordinatorMachineKey(candidate) === copy.key);
    const successor = member?.workspaceSettings?.coordinatorBinding?.successor;
    const kept =
      member !== undefined &&
      successor !== undefined &&
      successor.environmentId !== member.environmentId &&
      hasThread(
        member.environmentId,
        member.workspaceSettings?.coordinatorThreadId ?? `project-coordinator:${member.id}`,
      );
    return kept ? copy : { ...copy, canStart: false };
  });
}

/** The checkout a project page keeps showing while its move dialog is open. */
export interface HeldCheckout {
  readonly projectKey: string;
  readonly checkout: string;
}

/**
 * The checkout to keep on screen for `projectKey`, or null. A move dialog holds the page it
 * was opened on: when the coordinator lands on the other machine mid-move, the page must not
 * switch to that checkout and hide the dialog's page (a hidden page's dialog stops updating).
 * A held checkout that is no longer a member is let go.
 */
export function heldCheckoutKey(
  held: HeldCheckout | null,
  projectKey: string,
  members: readonly CoordinatorMachineMember[],
): string | null {
  if (!held || held.projectKey !== projectKey) return null;
  return members.some((member) => coordinatorMachineKey(member) === held.checkout)
    ? held.checkout
    : null;
}

/**
 * Which checkout a project page shows, and whether it shows none: the rules
 * `ProjectWorkspace` renders by, shared so `thread.nextNeedsYou` reads the
 * coordinator that is on screen. A route checkout its online machine answers it
 * does not have is dropped for the group's own; a saved choice likewise, unless
 * its machine still has a copy here. A linked machine this device never loaded
 * (`unknownRef`) shows an error page, not a stand-in.
 */
export function resolveProjectPageCheckout<T extends EnvironmentProject>(input: {
  readonly projectKey: string;
  readonly members: readonly T[];
  readonly checkoutKey: string | null;
  readonly savedChoice: string | undefined;
  readonly projects: ReadonlyArray<{ readonly environmentId: string; readonly id: string }>;
  readonly environments: Parameters<typeof checkoutUnavailableReason>[0]["environments"];
  readonly unreachable: ReadonlySet<string>;
  /** The route checkout's machine has sent its projects since it last connected. */
  readonly checkoutProjectsLive: boolean;
  /** The saved choice's machine has sent its projects since it last connected. */
  readonly savedProjectsLive: boolean;
  readonly primaryEnvironmentId: string | null;
  /** This window's own seat of a linked Persi: it opens there (1448 AC-20). */
  readonly ownSeat: CoordinatorMachineMember | null | undefined;
  /** A checkout an open move dialog holds on screen. */
  readonly held?: HeldCheckout | null;
}) {
  const answeredMissing = (key: string | null | undefined, projectsLive: boolean) =>
    checkoutAnsweredMissing({
      key,
      projects: input.projects,
      environments: input.environments,
      unreachable: input.unreachable,
      projectsLive,
    });
  const routeCheckout = answeredMissing(input.checkoutKey, input.checkoutProjectsLive)
    ? null
    : input.checkoutKey;
  const savedEnvironmentId = input.savedChoice ? checkoutKeyEnvironmentId(input.savedChoice) : null;
  const savedChoiceGone =
    answeredMissing(input.savedChoice, input.savedProjectsLive) &&
    !input.members.some((candidate) => candidate.environmentId === savedEnvironmentId);
  const lastChoice = savedChoiceGone ? undefined : input.savedChoice;
  const ownSeatKey = input.ownSeat ? coordinatorMachineKey(input.ownSeat) : null;
  const view = chooseCoordinatorView({
    members: input.members,
    checkoutKey:
      routeCheckout ?? heldCheckoutKey(input.held ?? null, input.projectKey, input.members),
    lastViewed: ownSeatKey ?? lastChoice,
    primaryEnvironmentId: input.primaryEnvironmentId,
    unreachable: input.unreachable,
  });
  const unknownRef = unloadedMachineRef(
    input.members,
    pageMachineKey({ routeCheckout, ownSeatKey, lastChoice }),
  );
  return { routeCheckout, savedChoiceGone, lastChoice, view, unknownRef };
}
