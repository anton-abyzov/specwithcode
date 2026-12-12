import { isPersonalAssistantProject } from "@specweave-studio/shared/personalAssistant";
import {
  type AuthPrincipal,
  EnvironmentId,
  ORCHESTRATOR_MCP_DELEGATION_MAX_PATH,
  type OrchestratorMcpDelegation,
  type ProviderInstanceId,
  type TeamRulesCarried,
} from "@specweave-studio/contracts";
import {
  type StudioWorkGrantAccounts,
  type StudioWorkGrantKind,
  type StudioWorkGrantOwner,
  type StudioWorkGrantProjects,
  workGrantHopLimit,
} from "@specweave-studio/contracts/studioFleet";

/**
 * The rules a machine applies to work another machine starts on it. Pure, so
 * the worker's checks and the coordinator's pre-checks agree.
 */

/** The label a worker grant is minted under; the rest names the coordinator's environment. */
export const WORKER_CLIENT_LABEL_PREFIX = "SpecWithCode workers · ";

/** The coordinator a worker grant's client label names, or undefined for any other client. */
export function coordinatorOfWorkerLabel(label: string | undefined): EnvironmentId | undefined {
  if (label === undefined || !label.startsWith(WORKER_CLIENT_LABEL_PREFIX)) return undefined;
  const id = label.slice(WORKER_CLIENT_LABEL_PREFIX.length).trim();
  return id.length === 0 ? undefined : EnvironmentId.make(id);
}

export const coordinatorOfPrincipal = (principal: AuthPrincipal | undefined) =>
  principal?.kind === "coordinator" ? principal.environmentId : undefined;

/** Where a thread's work came from: the machines its launch came through. */
export interface WorkOrigin {
  readonly singleHop?: true;
  readonly coordinatorEnvironmentId: EnvironmentId;
  readonly path: ReadonlyArray<EnvironmentId>;
  readonly hops: number;
}

/** What a grant allows, after defaults: the worker machine's own decision. */
export interface EffectiveWorkGrant {
  readonly coordinatorEnvironmentId: EnvironmentId;
  readonly projects: StudioWorkGrantProjects;
  readonly accounts: StudioWorkGrantAccounts;
  readonly owner: StudioWorkGrantOwner;
  readonly hopLimit: number;
  readonly revoked: boolean;
  /** Whether its coordinator may manage scheduled routines in the grant's projects. */
  readonly routines: boolean;
  /**
   * `own` while the coordinator also holds a management pairing here and the
   * grant is the owner's: its work then acts on routines as the owner would.
   * Absent reads as `team`.
   */
  readonly kind?: StudioWorkGrantKind;
  /**
   * A grant this machine kept for a coordinator already allowed before grants
   * existed (the owner's own machines): its work keeps steering this
   * machine's threads as it did then.
   */
  readonly legacy?: boolean;
}

/** A grant from before scopes existed, and the fallback when no policy is kept. */
export const unscopedGrant = (coordinatorEnvironmentId: EnvironmentId): EffectiveWorkGrant => ({
  coordinatorEnvironmentId,
  projects: { kind: "all" },
  accounts: { kind: "all" },
  owner: "self",
  hopLimit: workGrantHopLimit("self"),
  revoked: false,
  routines: true,
});

/** Every coordinator that holds a management pairing (a fleet invitation) among `sessions`. */
export const managingCoordinators = (
  sessions: ReadonlyArray<{ readonly subject: string; readonly principal?: AuthPrincipal }>,
  managementSubject: string,
): ReadonlySet<string> =>
  new Set(
    sessions.flatMap((session) => {
      if (session.subject !== managementSubject) return [];
      const id = coordinatorOfPrincipal(session.principal);
      return id === undefined ? [] : [id as string];
    }),
  );

/** A grant is `own` only when it is the owner's and its coordinator manages this machine. */
export const grantKindOf = (
  policy: { readonly owner: StudioWorkGrantOwner; readonly coordinatorEnvironmentId: string },
  managers: ReadonlySet<string>,
): StudioWorkGrantKind =>
  policy.owner === "self" && managers.has(policy.coordinatorEnvironmentId) ? "own" : "team";

/**
 * A coordinator's first grant. The owner's own machine (one that manages this
 * machine) may use every project; any other starts with its linked projects.
 * Another person's gets no sign-ins.
 */
export const newGrantDefaults = (owner: StudioWorkGrantOwner, own = false) => ({
  projects: (own ? { kind: "all" } : { kind: "linked" }) as StudioWorkGrantProjects,
  accounts: (owner === "self" ? { kind: "all" } : { kind: "none" }) as StudioWorkGrantAccounts,
  owner,
  routines: false,
});

/** Names each machine on a path, by label where this machine knows one. */
export function describeDelegationPath(
  path: ReadonlyArray<string>,
  labels: ReadonlyMap<string, string>,
): string {
  return path.map((id) => labels.get(id) ?? id).join(" → ");
}

export type DelegationCheck =
  | { readonly ok: true; readonly origin: WorkOrigin }
  | {
      readonly ok: false;
      readonly code: "delegation_cycle" | "delegation_limit";
      readonly path: ReadonlyArray<EnvironmentId>;
      readonly hops: number;
      readonly limit: number;
    };

/**
 * The receiving machine's check. The path always ends with the machine whose
 * grant sent it, whatever the sender claimed; a sender too old to send a
 * path made one hop from itself.
 */
export function checkIncomingDelegation(input: {
  readonly ownEnvironmentId: EnvironmentId;
  readonly coordinatorEnvironmentId: EnvironmentId;
  readonly delegation: OrchestratorMcpDelegation | undefined;
  readonly hopLimit: number;
}): DelegationCheck {
  const claimed = input.delegation?.path ?? [];
  const path =
    claimed.at(-1) === input.coordinatorEnvironmentId
      ? [...claimed]
      : [...claimed, input.coordinatorEnvironmentId];
  const hops = Math.max(input.delegation?.hops ?? 1, path.length);
  if (path.includes(input.ownEnvironmentId))
    return { ok: false, code: "delegation_cycle", path, hops, limit: input.hopLimit };
  if (input.delegation?.singleHop && hops > 1)
    return { ok: false, code: "delegation_limit", path, hops, limit: 1 };
  if (hops > input.hopLimit)
    return { ok: false, code: "delegation_limit", path, hops, limit: input.hopLimit };
  return {
    ok: true,
    origin: {
      coordinatorEnvironmentId: input.coordinatorEnvironmentId,
      path,
      hops,
      ...(input.delegation?.singleHop ? { singleHop: true } : {}),
    },
  };
}

/**
 * What a launch from here to `targetEnvironmentId` carries: this thread's own
 * origin path with this machine added. Refused here already when the target
 * is on the path, so even a machine too old to check never sees the loop.
 */
export function outgoingDelegation(input: {
  readonly localEnvironmentId: EnvironmentId;
  readonly targetEnvironmentId: EnvironmentId;
  readonly origin: WorkOrigin | undefined;
  /** The ceiling the work carries there, if any. */
  readonly carried?: TeamRulesCarried | undefined;
  /** See {@link mayReturnToOrigin}: the launch goes back to the machine that sent this work. */
  readonly returnToOrigin?: boolean | undefined;
}):
  | { readonly ok: true; readonly delegation: OrchestratorMcpDelegation }
  | {
      readonly ok: false;
      readonly code: "delegation_cycle" | "delegation_limit";
      readonly path: ReadonlyArray<EnvironmentId>;
    } {
  // Going straight back runs under this machine's own grant there, so the path
  // starts here; the hop count carries on, so the machines cannot bounce work forever.
  const returning =
    input.returnToOrigin === true && input.origin?.path.at(-1) === input.targetEnvironmentId;
  const path = [...(returning ? [] : (input.origin?.path ?? [])), input.localEnvironmentId];
  const hops = (input.origin?.hops ?? 0) + 1;
  if (input.origin?.singleHop) return { ok: false, code: "delegation_limit", path };
  if (path.includes(input.targetEnvironmentId))
    return { ok: false, code: "delegation_cycle", path: [...path, input.targetEnvironmentId] };
  if (
    path.length > ORCHESTRATOR_MCP_DELEGATION_MAX_PATH ||
    hops > ORCHESTRATOR_MCP_DELEGATION_MAX_PATH
  )
    return { ok: false, code: "delegation_limit", path };
  return {
    ok: true,
    delegation: { path, hops, ...(input.carried === undefined ? {} : { carried: input.carried }) },
  };
}

/**
 * Whether work another machine started here may reach that same machine
 * again: launch there, move a file with it or move a thread back. Only the
 * owner's own machine, only work that machine started itself (one hop, so
 * neither another person's work relayed through it nor work that already came
 * back qualifies), and only through the grant the user gave this machine
 * there, which the call itself must present. Work that must stay on this machine
 * (`singleHop`) reaches no other machine, the one that sent it included: its
 * result goes back as its reply.
 */
export const mayReturnToOrigin = (input: {
  readonly grant: Pick<EffectiveWorkGrant, "owner" | "revoked">;
  readonly origin: WorkOrigin | undefined;
  readonly targetEnvironmentId: string;
}) =>
  input.grant.owner === "self" &&
  !input.grant.revoked &&
  input.origin?.singleHop !== true &&
  input.origin?.hops === 1 &&
  input.origin.path?.length === 1 &&
  input.origin.path[0] === input.targetEnvironmentId;

/** The message a refused launch carries, naming the path. */
export function delegationRefusal(
  refusal: {
    readonly code: "delegation_cycle" | "delegation_limit";
    readonly path: ReadonlyArray<string>;
    readonly hops?: number;
    readonly limit?: number;
  },
  labels: ReadonlyMap<string, string>,
  ownEnvironmentId?: string,
): string {
  const path = describeDelegationPath(
    ownEnvironmentId === undefined || refusal.path.at(-1) === ownEnvironmentId
      ? refusal.path
      : [...refusal.path, ownEnvironmentId],
    labels,
  );
  if (refusal.code === "delegation_cycle")
    return `Refused: this launch would loop back to a machine it came from (${path}). Run the work on a machine not on that path, or here.`;
  if (refusal.hops === undefined || refusal.limit === undefined)
    return `Refused: this thread cannot delegate further (${path}). Start a new local thread on a machine with direct access to the destination.`;

  // The receiver is appended for display. Each sender in the checked path
  // represents one transfer. Returning to the sender can reset only the path.
  const earlier = refusal.hops - refusal.path.length;
  const history =
    earlier > 0
      ? ` This route omits ${earlier} earlier ${earlier === 1 ? "hop" : "hops"}. Returning to a sender keeps the total.`
      : "";
  return `Refused: ${path}. This launch would take ${refusal.hops} hops in total. The limit for this launch is ${refusal.limit}.${history} Start a new local thread on a machine with direct access to the destination.`;
}

/**
 * Whether `project` here is one the grant covers. A personal assistant is
 * never covered: it is private to this machine, whatever the grant says.
 */
export function projectInGrant(
  projects: StudioWorkGrantProjects,
  coordinatorEnvironmentId: EnvironmentId,
  project: {
    readonly id: string;
    readonly workspaceSettings?:
      | {
          readonly kind?: string;
          readonly logicalProject?:
            | { readonly members: ReadonlyArray<{ readonly environmentId: string }> }
            | null
            | undefined;
        }
      | null
      | undefined;
  },
): boolean {
  if (isPersonalAssistantProject(project)) return false;
  switch (projects.kind) {
    case "all":
      return true;
    case "linked":
      return (
        project.workspaceSettings?.logicalProject?.members.some(
          (member) => member.environmentId === coordinatorEnvironmentId,
        ) ?? false
      );
    case "listed":
      return projects.projectIds.includes(project.id as never);
  }
}

/** Whether a turn on `instanceId` may run under the grant. */
export function accountInGrant(
  accounts: StudioWorkGrantAccounts,
  instanceId: ProviderInstanceId | string,
): boolean {
  switch (accounts.kind) {
    case "all":
      return true;
    case "none":
      return false;
    case "listed":
      return accounts.instanceIds.includes(instanceId as ProviderInstanceId);
  }
}
