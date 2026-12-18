import { teamRulesHoldRefusal, teamRulesStricterMode } from "@specweave-studio/shared/teamRules";
import { wakeBeforeLaunch } from "../cloudEnvironments/launchWake.ts";
import { currentTeamRules } from "../teamRules/TeamRules.ts";
import * as DateTime from "effect/DateTime";
import {
  EnvironmentId,
  ModelSelection,
  OrchestrationV2RunStatus,
  type OrchestrationV2ThreadLaunchWorkspaceStrategy,
  isLocalWorkerMachine,
  OrchestratorMcpFailure,
  type OrchestratorMcpDelegation,
  type OrchestratorMcpOriginHint,
  type OrchestratorMcpMachine,
  type OrchestratorMcpMachineListResult,
  type OrchestratorMcpMachineProvider,
  type OrchestratorMcpMachineRef,
  Project,
  ProjectId,
  type ProjectWorkerMachine,
  projectWorkerMachineOrder,
  type ProviderInteractionMode,
  RunId,
  type RuntimeMode,
  type TaskClass,
  ThreadId,
  decodeProjectFolderWire,
} from "@specweave-studio/contracts";
import {
  formatStudioThreadHref,
  formatStudioThreadLink,
  parseStudioThreadTarget,
} from "@specweave-studio/shared/studioThreadLinks";
import type {
  StudioFleetProjectRemoteWorkers,
  StudioFleetRemoteWorker,
} from "@specweave-studio/contracts/studioFleet";
import * as Clock from "effect/Clock";
import * as Context from "effect/Context";
import * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Ref from "effect/Ref";
import * as Schema from "effect/Schema";

import * as ServerConfig from "../config.ts";
import * as ServerEnvironment from "../environment/ServerEnvironment.ts";
import * as ProjectService from "../project/ProjectService.ts";
import * as ProviderRegistry from "../provider/ProviderRegistry.ts";
import type { FleetTarget } from "../studioFleet.ts";
import { ownerMachineNames } from "./machineNames.ts";
import * as FleetTargets from "./FleetTargets.ts";
import { incomingMachines, matchIncoming, reverseGrantMessage } from "./incomingMachines.ts";
import * as ServerSettings from "../serverSettings.ts";
import * as PhoneLinks from "./phoneLinks.ts";
import * as FleetWorkerGrants from "./FleetWorkerGrants.ts";
import * as RemoteStudioMcpClient from "./RemoteStudioMcpClient.ts";
import {
  allowWorkersStep,
  failure,
  grantFailure,
  noMachines,
  remoteFailure,
} from "./remoteFailure.ts";
import * as RemoteWorkerAdoption from "./RemoteWorkerAdoption.ts";
import * as RemoteWorkerFollower from "./RemoteWorkerFollower.ts";
import {
  clampRuntimeMode,
  grantMachineStatus,
  matchRemoteProject,
  isLogicalProjectBinding,
  logicalProjectBindingMatch,
  machineRowProjectMatch,
  matchLogicalRemoteProject,
  type RemoteProjectMatch,
  translateModel,
} from "./remoteWorkerMatching.ts";
import {
  decodeModelSelection,
  decodeRunStatus,
  readLaunchAnswer,
  readProviders,
} from "./remoteWorkerProbe.ts";

export { readProviderUsage } from "./remoteWorkerProbe.ts";
import { remoteRepositoryBrief } from "./remoteRepositories.ts";
import * as ProjectWorkspaceService from "../project/ProjectWorkspaceService.ts";
import * as RepositoryIdentityResolver from "../project/RepositoryIdentityResolver.ts";
import { afterHandoffRunEnded } from "./handoffDelivery.ts";
import { describeWorkersByProject } from "./remoteWorkerDescription.ts";
import * as RemoteWorkerStore from "./RemoteWorkerStore.ts";
import * as WorkerEpochStore from "./WorkerEpochStore.ts";
import {
  type CachedMachineFacts,
  deleteMapKey,
  type LaunchBeginToken,
  makeMachineFactsStore,
  type MachineProbeFacts,
} from "./machineProbeFacts.ts";

export type { CachedMachineFacts };

const PROBE_TTL = Duration.seconds(60);
/**
 * A machine reads its projects' repositories in the background after it
 * starts, so its first project list can lack them. Ask again a few times.
 */
const COLD_IDENTITY_RETRIES = 3;
const COLD_IDENTITY_DELAY = Duration.millis(500);
const MAX_REMOTE_PROJECT_PAGES = 5;
const LAUNCH_TIMEOUT_MS = 60_000;

/** The saved entry for `machine` in the project's worker machine list, if any. */
export function savedWorkerMachine(
  project: Project,
  machine: Pick<OrchestratorMcpMachineRef, "id" | "environmentId">,
): ProjectWorkerMachine | undefined {
  const settings = project.workspaceSettings;
  return [
    ...(settings?.workerMachines ?? []),
    ...(settings?.workerMachine ? [settings.workerMachine] : []),
  ].find(
    (entry) => entry.machineId === machine.id && entry.environmentId === machine.environmentId,
  );
}

/** What `studio_machine_list` reports about where this project's workers run. */
export function workerMachineSummary(
  project: Project | undefined,
  localEnvironmentId: EnvironmentId,
): Pick<OrchestratorMcpMachineListResult, "projectWorkerMachine" | "projectWorkerMachines"> {
  if (project === undefined) return { projectWorkerMachine: null };
  const order = projectWorkerMachineOrder(project.workspaceSettings, localEnvironmentId);
  return {
    projectWorkerMachine: order.find((entry) => !isLocalWorkerMachine(entry))?.machineId ?? null,
    projectWorkerMachines: order.map((entry) => entry.machineId),
  };
}

export type MachineTarget =
  | { readonly kind: "local" }
  | { readonly kind: "remote"; readonly machine: OrchestratorMcpMachineRef };

export type RemoteWorkerLauncher = RemoteWorkerStore.RemoteWorkerLauncher;

/**
 * Who launched a worker: `launchedBy`, or a thread here by its id as before
 * MCP clients could launch. A key naming neither names no worker.
 */
export interface LauncherKey {
  readonly callerThreadId?: ThreadId | undefined;
  readonly launchedBy?: RemoteWorkerLauncher | undefined;
}

export const launcherFrom = (key: LauncherKey): RemoteWorkerLauncher | undefined =>
  key.launchedBy ??
  (key.callerThreadId === undefined ? undefined : { kind: "thread", threadId: key.callerThreadId });

/** Whether `row` was launched by the launcher `key` names. */
const launchedByKey = (row: RemoteWorkerStore.RemoteWorkerRecord, key: LauncherKey) => {
  const launcher = launcherFrom(key);
  return (
    launcher !== undefined &&
    RemoteWorkerStore.sameLauncher(RemoteWorkerStore.launcherOf(row), launcher)
  );
};

export interface RemoteLaunchInput extends LauncherKey {
  readonly machine: OrchestratorMcpMachineRef;
  readonly commandId: string;
  /**
   * The project here it maps to there. Undefined launches in `machineProjectId`
   * there, or without one starts a scratch (projectless) thread there.
   */
  readonly localProject: Project | undefined;
  /**
   * The project here whose page lists a scratch launch: a project thread's reviewer
   * on a machine without that project is still the project's work.
   */
  readonly listedUnder?: ProjectId | undefined;
  readonly machineProjectId: ProjectId | undefined;
  readonly title: string;
  /** What the agent asked for; an unavailable model is then an error. */
  readonly explicitModelSelection: ModelSelection | undefined;
  /** What the thread would inherit here; the other machine's default replaces an unavailable one. */
  readonly inheritedModelSelection: ModelSelection | undefined;
  /**
   * The model this project's settings pick for an unnamed thread, tried before
   * the inherited one. It never starts there on a sign-in that machine's grant
   * excludes or holds back from automatic starts; the inherited model is next.
   */
  readonly pickedModelSelection?: ModelSelection | undefined;
  readonly runtimeMode: RuntimeMode;
  readonly requestedRuntimeMode: RuntimeMode | undefined;
  readonly interactionMode: ProviderInteractionMode;
  readonly workspaceStrategy: OrchestrationV2ThreadLaunchWorkspaceStrategy | undefined;
  /** Always false from this build: the other machine's Use worktrees switch alone decides. */
  readonly userAskedForWorktree?: boolean | undefined;
  readonly message: string | undefined;
  /** The SpecWeave increment ref, passed on unresolved. */
  readonly increment?: string | undefined;
  /** The kind of work; there it also decides whether the thread gets a worktree. */
  readonly taskClass?: TaskClass | undefined;
  /** Wakes the launching thread on completion; always false for an MCP client's launch. */
  readonly reportBack: boolean;
  /** The machines this launch came through, ending with this one. */
  readonly delegation: OrchestratorMcpDelegation;
  /** Who here asked for it, shown on the thread there; an older machine ignores it. */
  readonly originHint?: OrchestratorMcpOriginHint | undefined;
}

/** Where a launch goes there: a project, or none for a scratch thread. */
interface LaunchTarget {
  readonly projectId: ProjectId | undefined;
  readonly providers: ReadonlyArray<OrchestratorMcpMachineProvider>;
}

export interface RemoteLaunchResult {
  readonly threadId: ThreadId;
  readonly projectId: ProjectId;
  /** Unknown only for a launch found again after its answer was lost. */
  readonly modelSelection?: ModelSelection;
  readonly runId: RunId | null;
  readonly status: OrchestrationV2RunStatus | null;
  readonly machine: OrchestratorMcpMachineRef;
  /** `studio://thread/<environment>/<thread>`: the thread on its own machine. */
  readonly threadRef: string;
  /** Ready-made Markdown link to it, for the agent to give the user verbatim. */
  readonly threadLink: string;
  readonly reportsBack: boolean;
  /** The mode the worker was started with there. */
  readonly runtimeMode: RuntimeMode;
  /** Set when the machine's grant lowered the caller's own mode to `runtimeMode`. */
  readonly runtimeModeLoweredFrom?: RuntimeMode;
  /** Something the user should know about that machine, such as checks it is too old to make. */
  readonly machineNotice?: string;
  /** Why that machine kept the thread in its project folder although Use worktrees is on there. */
  readonly workspaceNotice?: string;
}

/**
 * Workers a coordinator here runs on the other machines in the owner's
 * private fleet. Everything reaches another machine through its own `/mcp`
 * with a grant the user allowed in Settings, so that machine applies its own
 * checks; this side adds who may ask, which machine, which project there, and
 * a mode no broader than the grant.
 */
export interface RemoteWorkersShape {
  readonly enabled: boolean;
  readonly resolveMachine: (
    target: string | undefined,
  ) => Effect.Effect<MachineTarget, OrchestratorMcpFailure>;
  /** A thread id or `studio://thread/...` link, and the machine it lives on. */
  readonly resolveThread: (input: {
    readonly machine: string | undefined;
    readonly threadId: string;
  }) => Effect.Effect<
    { readonly target: MachineTarget; readonly threadId: ThreadId },
    OrchestratorMcpFailure
  >;
  /**
   * The configured machines and this server's grant on each. Only `probe`
   * asks each machine for its providers and matching project and says
   * whether it answered (`reachable`); without it a row has the grant
   * status alone. `only` keeps one machine (the others are not asked), and
   * `fresh` skips the minute-long cache and leaves out a "none" match taken
   * from a project list that was cut short.
   */
  readonly listMachines: (input: {
    readonly projectId: ProjectId | undefined;
    readonly probe: boolean;
    readonly only?: string | undefined;
    readonly fresh?: boolean | undefined;
  }) => Effect.Effect<OrchestratorMcpMachineListResult, OrchestratorMcpFailure>;
  readonly launch: (
    input: RemoteLaunchInput,
  ) => Effect.Effect<RemoteLaunchResult, OrchestratorMcpFailure>;
  /** Calls a thread tool there and labels the answer with the machine. */
  readonly proxy: (input: {
    readonly machine: OrchestratorMcpMachineRef;
    readonly tool: RemoteStudioMcpClient.RemoteTool;
    readonly arguments: Record<string, unknown>;
    readonly timeoutMs?: number | undefined;
  }) => Effect.Effect<Record<string, unknown>, OrchestratorMcpFailure>;
  /** The other machine's project matching `localProjectId`, for listing its threads. */
  readonly remoteProjectFor: (input: {
    readonly machine: OrchestratorMcpMachineRef;
    readonly localProjectId: ProjectId;
  }) => Effect.Effect<ProjectId, OrchestratorMcpFailure>;
  /**
   * A new run on a followed thread, such as after a message sent to it. Only
   * the thread that launched the worker moves its follower.
   */
  readonly noteRun: (
    input: LauncherKey & {
      readonly machineId: string;
      readonly remoteThreadId: string;
      readonly runId: string;
    },
  ) => Effect.Effect<void>;
  /**
   * A run the launching thread already saw finish, so its wake is not sent
   * again. Anyone else seeing it finish changes nothing.
   */
  readonly noteFinished: (
    input: LauncherKey & {
      readonly machineId: string;
      readonly remoteThreadId: string;
      readonly runId: string | null;
      readonly status: string;
    },
  ) => Effect.Effect<void>;
  /** Whether that launcher launched `remoteThreadId` on that machine, for steering it there. */
  readonly launchedBy: (
    input: LauncherKey & {
      readonly machineId: string;
      readonly remoteThreadId: string;
    },
  ) => Effect.Effect<boolean>;
  /**
   * The machine a launch without `machine` tries first, when the caller is the
   * project's coordinator and that machine is not this one.
   */
  readonly coordinatorWorkerMachine: (input: {
    readonly projectId: ProjectId;
    readonly callerThreadId: ThreadId;
  }) => Effect.Effect<ProjectWorkerMachine | null>;
  readonly workersForProject: (
    projectId: ProjectId,
  ) => Effect.Effect<ReadonlyArray<StudioFleetRemoteWorker>>;
  readonly workersForProjects: (
    projectIds: ReadonlyArray<ProjectId>,
  ) => Effect.Effect<ReadonlyArray<StudioFleetProjectRemoteWorkers>>;
  /** Configured machines' names by environment id, for naming a delegation path. */
  readonly machineLabels: Effect.Effect<ReadonlyMap<string, string>>;
  readonly cachedMachineFacts?: Effect.Effect<ReadonlyMap<string, CachedMachineFacts>>;
  readonly localMachineFacts?: Effect.Effect<CachedMachineFacts>;
  readonly recordLaunch?: (machineId: string, peerObservedAt?: string) => Effect.Effect<void>;
  readonly forgetMachineProfile?: (environmentId: string) => Effect.Effect<void>;
  readonly dismissWorker?: (
    id: string,
  ) => Effect.Effect<boolean, RemoteWorkerStore.RemoteWorkerStoreError>;
  readonly recheckAuth?: Effect.Effect<void>;
}

/** A thread link's environment (for another machine's thread) and decoded thread id. */
const parseStudioThreadRef = (value: string) => {
  const target = parseStudioThreadTarget(value);
  return target === null
    ? undefined
    : { threadId: target.candidates[0]!, environmentId: target.environmentId ?? undefined };
};

const isLocalName = (target: string | undefined) =>
  target === undefined || target.trim().toLowerCase() === "local";

/** Without a fleet, every target is this machine. Tests and servers without a fleet use this. */
const disabled: RemoteWorkersShape = {
  enabled: false,
  resolveMachine: (target) =>
    isLocalName(target) ? Effect.succeed({ kind: "local" }) : Effect.fail(noMachines(target!)),
  resolveThread: ({ machine, threadId }) => {
    const ref = parseStudioThreadRef(threadId);
    if (!isLocalName(machine)) return Effect.fail(noMachines(machine!));
    if (ref?.environmentId !== undefined) return Effect.fail(noMachines(ref.environmentId));
    return Effect.succeed({
      target: { kind: "local" },
      threadId: ThreadId.make(ref?.threadId ?? threadId),
    });
  },
  listMachines: () =>
    Effect.succeed({
      local: { id: "local", label: "This machine", environmentId: EnvironmentId.make("local") },
      machines: [],
      projectWorkerMachine: null,
    }),
  launch: (input) => Effect.fail(noMachines(input.machine.id)),
  proxy: (input) => Effect.fail(noMachines(input.machine.id)),
  remoteProjectFor: (input) => Effect.fail(noMachines(input.machine.id)),
  noteRun: () => Effect.void,
  noteFinished: () => Effect.void,
  launchedBy: () => Effect.succeed(false),
  coordinatorWorkerMachine: () => Effect.succeed(null),
  workersForProject: () => Effect.succeed([]),
  workersForProjects: (projectIds) =>
    Effect.succeed(projectIds.map((projectId) => ({ projectId, workers: [] }))),
  machineLabels: Effect.succeed(new Map()),
  cachedMachineFacts: Effect.succeed(new Map()),
  localMachineFacts: Effect.succeed({}),
  recordLaunch: () => Effect.void,
  forgetMachineProfile: () => Effect.void,
  dismissWorker: () => Effect.succeed(false),
  recheckAuth: Effect.void,
};

export { remoteFailure };

export class RemoteWorkers extends Context.Reference<RemoteWorkersShape>(
  "studio/fleet/RemoteWorkers",
  { defaultValue: () => disabled },
) {}

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === "object" && value !== null && !Array.isArray(value);

/**
 * A worker that does not confirm its checks runs a version from before
 * per-project grants: it neither refuses delegation loops nor limits projects
 * or sign-ins. The work still starts; the agent and user are told.
 */
export const olderWorkerNotice = (machine: Pick<OrchestratorMcpMachineRef, "label">) =>
  `${machine.label} runs an older Persi that does not check delegation loops, project scope or which sign-ins remote work uses. Update Persi on ${machine.label} to enforce them there.`;

interface Probe extends MachineProbeFacts {
  readonly at: number;
  readonly environmentId: string;
  readonly providers: ReadonlyArray<OrchestratorMcpMachineProvider>;
  readonly projects: ReadonlyArray<Project>;
  /** Whether the project list ended within the page cap. */
  readonly complete: boolean;
  /** That machine's "No project" folders, as it named them; older machines name none. */
  readonly scratchProjectIds: ReadonlySet<string>;
}

const make = Effect.gen(function* () {
  const targets = yield* FleetTargets.FleetTargets;
  const grants = yield* FleetWorkerGrants.FleetWorkerGrants;
  const client = yield* RemoteStudioMcpClient.RemoteStudioMcpClient;
  const store = yield* RemoteWorkerStore.RemoteWorkerStore;
  const follower = yield* RemoteWorkerFollower.RemoteWorkerFollower;
  const projects = yield* ProjectService.ProjectService;
  const providers = yield* ProviderRegistry.ProviderRegistry;
  const environment = yield* ServerEnvironment.ServerEnvironment;
  // Read here, not at each launch: a launch runs in its caller's context.
  const identities = yield* Effect.serviceOption(
    RepositoryIdentityResolver.RepositoryIdentityResolver,
  );
  const workspace = yield* Effect.serviceOption(ProjectWorkspaceService.ProjectWorkspaceService);
  const config = yield* Effect.serviceOption(ServerConfig.ServerConfig);
  const probes = yield* Ref.make<ReadonlyMap<string, Probe>>(new Map());
  const factsStore = yield* makeMachineFactsStore(
    Option.map(config, (c) => c.stateDir),
    {
      isMachineConfigured: (environmentId) =>
        targets.load.pipe(
          Effect.map((fleet) =>
            (fleet?.machines ?? []).some((m) => m.environmentId === environmentId),
          ),
          Effect.catchCause(() => Effect.succeed(false)),
        ),
    },
  );
  const settings = yield* Effect.serviceOption(ServerSettings.ServerSettingsService);

  // A row naming this machine itself (a line added while the server was down, or a copied
  // file) is never a remote machine: it would list as needing a grant and resolve to itself.
  const nicknames = ownerMachineNames(settings);
  // This machine's name, so a step relayed by another machine's coordinator says where.
  const ownName = Effect.all([environment.getDescriptor, nicknames]).pipe(
    Effect.map(([own, names]) => names.get(own.environmentId) ?? own.label),
  );
  const failWith = (make: (name: string) => OrchestratorMcpFailure) =>
    Effect.flatMap(ownName, (name) => Effect.fail(make(name)));
  const failedOn =
    (machine: OrchestratorMcpMachineRef) => (error: RemoteStudioMcpClient.RemoteMcpError) =>
      failWith((name) => remoteFailure(machine, error, name));
  // Rows carry the owner's name for a machine, so agents see and resolve the name the app
  // shows. The name saved when a machine joined is its host name, which can equal this one's.
  const everyRow = Effect.all([
    targets.load.pipe(
      Effect.map((config) => config?.machines ?? []),
      Effect.mapError(() =>
        failure("orchestration_error", "Private machine configuration could not be read securely."),
      ),
    ),
    nicknames,
  ]).pipe(
    Effect.map(([rows, names]) =>
      rows.map((row) => {
        const name = names.get(row.environmentId);
        return name === undefined ? row : { ...row, label: name };
      }),
    ),
  );
  const machines = Effect.all([everyRow, environment.getEnvironmentId]).pipe(
    Effect.map(([rows, own]) => rows.filter((machine) => machine.environmentId !== own)),
  );
  /** Whether `lower` names this machine: its own name, or a row that points at it. */
  const namesThisMachine = (lower: string) =>
    Effect.gen(function* () {
      const descriptor = yield* environment.getDescriptor;
      // Once the owner names this machine, its host name stops being its name here: another
      // machine may have joined under that host name and must stay reachable by it.
      const own = (yield* nicknames).get(descriptor.environmentId) ?? descriptor.label;
      if (own.toLowerCase() === lower) return true;
      return (yield* everyRow).some(
        (machine) =>
          machine.environmentId === descriptor.environmentId &&
          (machine.id === lower || machine.label.toLowerCase() === lower),
      );
    });
  const refOf = (target: FleetTarget): OrchestratorMcpMachineRef => ({
    id: target.id,
    label: target.label,
    environmentId: target.environmentId,
  });

  /** Machines that run work here but are not in this machine's own fleet. */
  const incoming = (configured: ReadonlyArray<FleetTarget>) =>
    Effect.gen(function* () {
      const descriptor = yield* environment.getDescriptor;
      const labels = new Map<string, string>(
        configured.map((machine) => [machine.environmentId, machine.label]),
      );
      for (const [environmentId, name] of yield* nicknames) labels.set(environmentId, name);
      const hereLabel = labels.get(descriptor.environmentId) ?? descriptor.label;
      return {
        hereLabel,
        machines: yield* incomingMachines({
          ownEnvironmentId: descriptor.environmentId,
          hereLabel,
          configured: new Set(configured.map((machine) => machine.environmentId)),
          labels,
        }),
      };
    });

  /** No configured machine is called `wanted`; name the one-click step when one sends work here. */
  const notConfigured = (wanted: string, configured: ReadonlyArray<FleetTarget>) =>
    Effect.gen(function* () {
      const { hereLabel, machines: others } = yield* incoming(configured);
      const meant = matchIncoming(wanted, others);
      if (meant !== undefined)
        return yield* failure(
          "machine_not_authorized",
          reverseGrantMessage(hereLabel, meant.label),
        );
      if (others.length === 0) return yield* noMachines(wanted);
      return yield* failure(
        "unknown_machine",
        `No machine named "${wanted}". studio_machine_list shows the machines this one can use, and under incoming the ones that run work here with the step that lets this machine use them.`,
      );
    });

  const resolveMachine: RemoteWorkersShape["resolveMachine"] = (target) =>
    Effect.gen(function* () {
      if (isLocalName(target)) return { kind: "local" } as const;
      const wanted = target!.trim();
      if (wanted === (yield* environment.getEnvironmentId)) return { kind: "local" } as const;
      const configured = yield* machines;
      const lower = wanted.toLowerCase();
      const byId = configured.find((machine) => machine.id === lower);
      if (byId) return { kind: "remote", machine: refOf(byId) } as const;
      const byEnvironment = configured.find((machine) => machine.environmentId === wanted);
      if (byEnvironment) return { kind: "remote", machine: refOf(byEnvironment) } as const;
      // An id is the exact handle saved launches use, so it always wins. A name must point at
      // one machine: two machines answering to it, or this machine and another, is refused
      // instead of guessed, because the wrong guess runs work on the wrong machine.
      const byLabel = configured.filter((machine) => machine.label.toLowerCase() === lower);
      const here = yield* namesThisMachine(lower);
      if (byLabel.length === 1 && !here)
        return { kind: "remote", machine: refOf(byLabel[0]!) } as const;
      if (byLabel.length === 0 && here) return { kind: "local" } as const;
      if (byLabel.length > 0)
        return yield* failure(
          "unknown_machine",
          `More than one machine is called "${wanted}": ${[
            ...(here ? ['this machine (machine "local")'] : []),
            ...byLabel.map((machine) => `the one with id "${machine.id}"`),
          ].join(
            ", ",
          )}. Pass the id from studio_machine_list, and tell the user to give one of them another name in Settings > Machines.`,
        );
      return yield* notConfigured(wanted, configured);
    });

  const resolveThread: RemoteWorkersShape["resolveThread"] = ({ machine, threadId }) =>
    Effect.gen(function* () {
      const ref = parseStudioThreadRef(threadId);
      const bareId = ThreadId.make(ref?.threadId ?? threadId);
      const fromMachine = yield* resolveMachine(machine);
      if (ref?.environmentId === undefined) return { target: fromMachine, threadId: bareId };
      const fromLink = yield* resolveMachine(ref.environmentId);
      if (machine !== undefined) {
        const same =
          fromMachine.kind === fromLink.kind &&
          (fromMachine.kind === "local" ||
            (fromLink.kind === "remote" && fromLink.machine.id === fromMachine.machine.id));
        if (!same)
          return yield* failure(
            "invalid_request",
            "The thread link names a different machine than machine; pass one of them.",
          );
      }
      return { target: fromLink, threadId: bareId };
    });

  const call = (
    machine: OrchestratorMcpMachineRef,
    tool: RemoteStudioMcpClient.RemoteTool,
    args: Record<string, unknown>,
    timeoutMs?: number,
  ) =>
    client
      .call({ machineId: machine.id, tool, arguments: args, timeoutMs })
      .pipe(Effect.catch(failedOn(machine)));

  /** The other machine's providers and projects, kept for a minute. */
  const probe = (machine: OrchestratorMcpMachineRef, fresh = false) =>
    Effect.gen(function* () {
      const now = yield* Clock.currentTimeMillis;
      const cached = (yield* Ref.get(probes)).get(machine.environmentId);
      if (!fresh && cached && now - cached.at < Duration.toMillis(PROBE_TTL)) return cached;
      const probeToken = yield* factsStore.beginProbe(machine.environmentId);
      const capabilities = yield* client.call({
        machineId: machine.id,
        tool: "orchestrator_capabilities",
        arguments: {},
      });
      const listed: Project[] = [];
      let cursor: number | null = 0;
      // A page without a project array is not an empty list: the list is then incomplete.
      let readable = true;
      const scratchProjectIds = new Set<string>();
      for (let page = 0; page < MAX_REMOTE_PROJECT_PAGES && cursor !== null; page++) {
        const result: unknown = yield* client.call({
          machineId: machine.id,
          tool: "studio_project_list",
          arguments: { cursor, limit: 100 },
        });
        if (!isRecord(result) || !Array.isArray(result.projects)) {
          readable = false;
          break;
        }
        // A row may come in the wire form (a placeholder folder plus `folderless`).
        listed.push(
          ...(result.projects
            .filter(isRecord)
            .map((row) =>
              typeof row.workspaceRoot === "string" || row.workspaceRoot === null
                ? decodeProjectFolderWire(
                    row as { id: string; workspaceRoot: string | null; folderless?: boolean },
                  )
                : row,
            ) as unknown as Project[]),
        );
        if (typeof result.scratchProjectId === "string")
          scratchProjectIds.add(result.scratchProjectId);
        cursor = typeof result.nextCursor === "number" ? result.nextCursor : null;
      }
      const facts = yield* factsStore.noteCapabilities(machine, capabilities, probeToken);
      const next: Probe = {
        at: probeToken.startedAt,
        environmentId: machine.environmentId,
        providers: readProviders(capabilities),
        projects: listed,
        complete: readable && cursor === null,
        scratchProjectIds,
        ...facts,
      };
      if ((yield* factsStore.currentForgetEpoch(machine.environmentId)) === probeToken.forgetEpoch)
        yield* Ref.update(probes, (current) => new Map(current).set(machine.environmentId, next));
      return next;
    });

  const localProject = (projectId: ProjectId) =>
    projects.getById(projectId).pipe(
      Effect.map(Option.getOrUndefined),
      Effect.mapError(() => failure("orchestration_error", "The project could not be read.")),
    );

  const matchFor = (
    machine: OrchestratorMcpMachineRef,
    project: Project,
    remoteProjects: ReadonlyArray<Project>,
    explicit: ProjectId | undefined,
  ): RemoteProjectMatch => {
    // The saved project only counts on the machine it was saved for.
    const configured = savedWorkerMachine(project, machine);
    const projectId = explicit ?? configured?.projectId ?? undefined;
    const logical = project.workspaceSettings?.logicalProject;
    return logical != null
      ? matchLogicalRemoteProject({
          logical,
          environmentId: machine.environmentId,
          remote: remoteProjects,
          projectId,
        })
      : matchRemoteProject({ local: project, remote: remoteProjects, projectId });
  };

  const listMachines: RemoteWorkersShape["listMachines"] = ({
    projectId,
    probe: probing,
    only,
    fresh = false,
  }) =>
    Effect.gen(function* () {
      const descriptor = yield* environment.getDescriptor;
      const project = projectId === undefined ? undefined : yield* localProject(projectId);
      const configured = yield* machines;
      const rows = yield* Effect.forEach(
        only === undefined ? configured : configured.filter((target) => target.id === only),
        (target) =>
          Effect.gen(function* () {
            const machine = refOf(target);
            const workers = yield* grants.status(target.id);
            let status = grantMachineStatus(workers);
            const persistedHardware = yield* factsStore.persistedHardware(machine.environmentId);
            const row: {
              -readonly [K in keyof OrchestratorMcpMachine]: OrchestratorMcpMachine[K];
            } = {
              ...machine,
              status,
              access: workers.access,
              grantExpiresAt: workers.expiresAt,
              ...(persistedHardware === undefined ? {} : { hardware: persistedHardware }),
            };
            if (!probing || (status !== "ready" && status !== "grant_expiring")) return row;
            let probed = yield* probe(machine, fresh).pipe(Effect.result);
            if (probed._tag === "Failure") {
              const error = probed.failure;
              if (error.remoteCode === RemoteStudioMcpClient.TEAM_RULES_REMOTE_CODE) {
                return {
                  ...row,
                  reachable: false,
                  teamRulesRefused: error.remoteMessage ?? error.message,
                };
              }
              status =
                error.reason === "identity_mismatch"
                  ? "identity_mismatch"
                  : error.reason === "unsupported"
                    ? "unsupported"
                    : error.reason === "not_authorized"
                      ? error.grant === "expired"
                        ? "grant_expired"
                        : error.grant === "not_allowed"
                          ? "needs_grant"
                          : "grant_revoked"
                      : "unreachable";
              return { ...row, status, reachable: false };
            }
            row.reachable = true;
            row.providers = probed.success.providers;
            // Whether it keeps a review thread's reviewer lock, as its descriptor said just now.
            const said = yield* client.peerRules(machine.id).pipe(Effect.result);
            if (said._tag === "Success" && said.success?.reviewLock === true)
              row.handoffReviewLock = true;
            if (probed.success.platform !== undefined) row.platform = probed.success.platform;
            Object.assign(row, yield* factsStore.evaluateRow(machine));
            let scope = probed.success.projectScope;
            if (project !== undefined) {
              let listed = probed.success;
              let found = matchFor(machine, project, listed.projects, undefined);
              // That machine's own "No project" folder is not a repository and never
              // will be, so it is no sign of repositories still being read.
              const unread = () =>
                listed.projects.some(
                  (candidate) =>
                    !candidate.repositoryIdentity && !listed.scratchProjectIds.has(candidate.id),
                );
              // A machine that just started may not have read its repositories yet: ask
              // again, as a launch does, before a fresh read says nothing matches.
              for (
                let attempt = 0;
                fresh && attempt < COLD_IDENTITY_RETRIES && found.match === "none" && unread();
                attempt++
              ) {
                if (attempt > 0) yield* Effect.sleep(COLD_IDENTITY_DELAY);
                probed = yield* probe(machine, true).pipe(Effect.result);
                if (probed._tag === "Failure") break;
                listed = probed.success;
                found = matchFor(machine, project, listed.projects, undefined);
              }
              // The scope and the match come from the same, last read.
              scope = listed.projectScope;
              const match = machineRowProjectMatch(found);
              // A list cut short, or one with repositories still unread, cannot show
              // that no checkout matches.
              if (!(fresh && match.match === "none" && (!listed.complete || unread())))
                row.project = match;
              // That machine lists only projects its grant covers, so no match there means
              // the grant leaves this one out: work for it cannot start there yet.
              if (scope !== undefined && scope !== "all" && match.match === "none")
                row.status = "project_not_in_grant";
            }
            if (scope !== undefined) row.projectScope = scope;
            return row;
          }),
        { concurrency: 4 },
      );
      return {
        local: yield* factsStore.withLocal({
          id: "local" as const,
          label: yield* ownName,
          environmentId: descriptor.environmentId,
        }),
        machines: rows,
        ...workerMachineSummary(project, descriptor.environmentId),
        ...(yield* incoming(configured).pipe(
          Effect.map(({ machines: others }) => (others.length === 0 ? {} : { incoming: others })),
        )),
      };
    });

  const remoteProjectId = (
    machine: OrchestratorMcpMachineRef,
    project: Project,
    explicit: ProjectId | undefined,
  ) =>
    Effect.gen(function* () {
      const logical = project.workspaceSettings?.logicalProject;
      if (logical != null) {
        const configured = savedWorkerMachine(project, machine);
        const selected = logicalProjectBindingMatch({
          logical,
          environmentId: machine.environmentId,
          projectId: explicit ?? configured?.projectId ?? undefined,
        });
        if (selected.match === "ambiguous")
          return yield* failure(
            "project_ambiguous_on_machine",
            `${machine.label}: ${selected.reason}`,
          );
        if (selected.match === "none" || selected.projectId === undefined)
          return yield* failure(
            "project_unavailable_on_machine",
            `${machine.label}: ${selected.reason}`,
          );
        const member = logical.members.find(
          (binding) =>
            binding.environmentId === machine.environmentId &&
            binding.projectId === selected.projectId,
        )!;
        // A fresh exact read avoids stale probe caches and the paginated project-list cap.
        const linked = yield* call(machine, "studio_project_read", {
          projectId: member.projectId,
        }).pipe(
          Effect.flatMap(Schema.decodeUnknownEffect(Project)),
          Effect.mapError((error) =>
            Schema.is(OrchestratorMcpFailure)(error)
              ? error
              : failure(
                  "project_unavailable_on_machine",
                  "The destination project could not be verified.",
                ),
          ),
        );
        if (!isLogicalProjectBinding(linked, logical, member))
          return yield* failure(
            "project_unavailable_on_machine",
            "The destination project no longer belongs to this logical project.",
          );
        const capToken = yield* factsStore.beginProbe(machine.environmentId);
        const capabilities = yield* call(machine, "orchestrator_capabilities", {});
        yield* factsStore.noteCapabilities(machine, capabilities, capToken);
        return { projectId: member.projectId, providers: readProviders(capabilities) };
      }
      const probed = yield* probe(machine).pipe(Effect.catch(failedOn(machine)));
      let match = matchFor(machine, project, probed.projects, explicit);
      if (match.match === "none" && explicit !== undefined) {
        // The project may have been registered there in the last minute.
        const fresh = yield* probe(machine, true).pipe(Effect.catch(failedOn(machine)));
        match = matchFor(machine, project, fresh.projects, explicit);
      }
      let listed = probed.projects;
      for (
        let attempt = 0;
        attempt < COLD_IDENTITY_RETRIES &&
        match.match === "none" &&
        listed.some((candidate) => !candidate.repositoryIdentity);
        attempt++
      ) {
        if (attempt > 0) yield* Effect.sleep(COLD_IDENTITY_DELAY);
        const fresh = yield* probe(machine, true).pipe(Effect.catch(failedOn(machine)));
        listed = fresh.projects;
        match = matchFor(machine, project, listed, explicit);
      }
      if (match.match === "ambiguous")
        return yield* failure(
          "project_ambiguous_on_machine",
          `Several projects on ${machine.label} match this one: ${(match.candidates ?? [])
            .map((candidate) => `${candidate.title} (${candidate.projectId})`)
            .join(", ")}. Pass machineProjectId.`,
        );
      if (match.match === "none" || match.projectId === undefined)
        return yield* failure(
          "project_unavailable_on_machine",
          `${machine.label}: ${match.reason ?? "no matching project."}`,
        );
      return { projectId: match.projectId, providers: probed.providers };
    });

  const driverKindOf = (instanceId: string) =>
    providers.getProviders.pipe(
      Effect.map((list) => list.find((provider) => provider.instanceId === instanceId)?.driver),
    );

  const translate = (
    machine: OrchestratorMcpMachineRef,
    selection: ModelSelection,
    remote: ReadonlyArray<OrchestratorMcpMachineProvider>,
    picked = false,
  ) =>
    Effect.map(driverKindOf(selection.instanceId), (driverKind) =>
      translateModel({ selection, driverKind, remote, picked }),
    ).pipe(Effect.map((translation) => ({ machine, translation })));

  const modelUnavailable = (machine: OrchestratorMcpMachineRef, selection: ModelSelection) =>
    failure(
      "model_unavailable_on_machine",
      `${machine.label} has no provider offering ${selection.model}. studio_machine_list shows its providers and models.`,
    );

  const isoNow = Effect.map(Clock.currentTimeMillis, (millis) =>
    DateTime.formatIso(DateTime.makeUnsafe(millis)),
  );

  const writeRow = (
    rowId: string,
    change: (
      row: RemoteWorkerStore.RemoteWorkerRecord | undefined,
    ) => RemoteWorkerStore.RemoteWorkerRecord | undefined,
  ) =>
    store
      .modify(rowId, change)
      .pipe(
        Effect.mapError(() =>
          failure("orchestration_error", "The remote worker could not be recorded."),
        ),
      );

  const launch: RemoteWorkersShape["launch"] = (input) =>
    Effect.gen(function* () {
      const { machine } = input;
      // Work leaves only under readable rules; a broken file could be hiding `none`.
      const held = teamRulesHoldRefusal(yield* currentTeamRules);
      if (held !== null) return yield* failure("capability_denied", held.message);
      // A sleeping cloud environment wakes first (1648); it says so when it is not up in time.
      const woken = yield* wakeBeforeLaunch(machine.id);
      if (!woken.ready && woken.progress !== null)
        return yield* failure("machine_unreachable", woken.progress);
      const credential = yield* grants
        .credential(machine.id)
        .pipe(
          Effect.catch((error) =>
            failWith((name) =>
              input.delegation.singleHop && error.reason === "not_allowed"
                ? failure(
                    "machine_not_authorized",
                    `I don’t have access to ${machine.label}. ${allowWorkersStep(name, machine.label)}`,
                  )
                : grantFailure(machine, error, name),
            ),
          ),
        );
      // A worker too old to hold a carried ceiling would drop it the moment it arrives.
      const carried = input.delegation.carried;
      if (carried !== undefined || input.delegation.singleHop) {
        const peer = yield* client.peerRules(machine.id).pipe(Effect.catch(failedOn(machine)));
        // Nor would one too old to keep the worker from starting work on a further machine.
        if (input.delegation.singleHop && !peer?.singleHopWorkers)
          return yield* failure(
            "machine_unsupported",
            `Update Persi on ${machine.label} so it can enforce single-hop workers.`,
          );
        if (carried !== undefined && peer?.carried !== true)
          return yield* failure(
            "machine_unsupported",
            `${carried.owner}'s rules travel with this work, and ${machine.label} runs a Persi too old to enforce them. Update Persi on ${machine.label}.`,
          );
      }
      const ceiling =
        teamRulesStricterMode(credential.access, carried?.ceiling) ?? credential.access;
      const clamped = clampRuntimeMode({
        started: input.runtimeMode,
        requested: input.requestedRuntimeMode,
        ceiling,
      });
      if (!clamped.ok)
        return yield* failure(
          "runtime_mode_escalation_denied",
          input.delegation.singleHop &&
            carried?.workerPolicyCeiling === null &&
            credential.access !== ceiling
            ? "Persi starts personal assistant workers in Supervised. Omit runtimeMode to start the worker. Only the owner can raise access in the chat."
            : `${machine.label} allows workers up to ${ceiling}; ${input.requestedRuntimeMode} is broader.`,
        );
      const launcher = launcherFrom(input);
      if (launcher === undefined)
        return yield* failure(
          "invalid_request",
          "A remote launch needs the thread or client starting it.",
        );
      if (clamped.loweredFrom !== undefined)
        yield* Effect.logWarning("Remote worker starts below its caller's mode", {
          machineId: machine.id,
          launchedBy: launcher.kind,
          runtimeMode: clamped.mode,
          loweredFrom: clamped.loweredFrom,
        });
      // Without a project here there is nothing to map: the project named
      // there, or none, and that machine makes its own scratch folder.
      const target: LaunchTarget =
        input.localProject === undefined
          ? {
              projectId: input.machineProjectId,
              providers: (yield* probe(machine).pipe(Effect.catch(failedOn(machine)))).providers,
            }
          : yield* remoteProjectId(machine, input.localProject, input.machineProjectId);

      let modelSelection: ModelSelection | undefined;
      if (input.explicitModelSelection !== undefined) {
        const { translation } = yield* translate(
          machine,
          input.explicitModelSelection,
          target.providers,
        );
        if (translation.type === "unavailable")
          return yield* modelUnavailable(machine, input.explicitModelSelection);
        modelSelection = translation.modelSelection;
      } else {
        const unnamed = [
          [input.pickedModelSelection, true],
          [input.inheritedModelSelection, false],
        ] as const;
        for (const [selection, picked] of unnamed) {
          if (selection === undefined || modelSelection !== undefined) continue;
          const { translation } = yield* translate(machine, selection, target.providers, picked);
          if (translation.type !== "unavailable") modelSelection = translation.modelSelection;
        }
      }

      // The worker is told which repositories the project uses; it clones
      // one its task needs itself. Nothing is copied or cloned for it.
      const brief =
        input.localProject === undefined || input.message === undefined || Option.isNone(identities)
          ? undefined
          : yield* remoteRepositoryBrief(input.localProject).pipe(
              Effect.provideService(
                RepositoryIdentityResolver.RepositoryIdentityResolver,
                identities.value,
              ),
              Option.isSome(workspace)
                ? Effect.provideService(
                    ProjectWorkspaceService.ProjectWorkspaceService,
                    workspace.value,
                  )
                : (effect) => effect,
            );
      const message =
        brief === undefined || input.message === undefined
          ? input.message
          : `${input.message}\n\n${brief}`;
      // A prompt already at the launch limit goes as it was.
      const briefed: RemoteLaunchInput =
        message === undefined || message.length > 120_000 ? input : { ...input, message };

      const rowId = `rwt:${input.commandId}`;
      const startedAt = yield* isoNow;
      yield* writeRow(rowId, () => ({
        id: rowId,
        callerThreadId: launcher.kind === "thread" ? launcher.threadId : "",
        launchedBy: launcher,
        projectId: input.localProject?.id ?? input.listedUnder ?? "",
        machineId: machine.id,
        environmentId: machine.environmentId,
        remoteProjectId: target.projectId ?? null,
        remoteThreadId: null,
        title: input.title,
        launchStartedAt: startedAt,
        followedRunId: null,
        // Only a thread can be woken; a client follows by reading and waiting.
        reportBack: launcher.kind === "thread" && input.reportBack,
        state: "launching",
        lastStatus: null,
        deliveredRunIds: [],
        lostContactNotified: false,
        lastError: null,
        updatedAt: startedAt,
        runtimeMode: clamped.mode,
        // Kept so the lowered mode can be shown, not only logged.
        ...(clamped.loweredFrom === undefined ? {} : { loweredFrom: clamped.loweredFrom }),
      }));
      const launchToken = yield* factsStore.beginLaunch(machine.environmentId);
      return yield* follower.trackLaunch(rowId)(
        sendAndRecord({ input: briefed, rowId, target, modelSelection, clamped, launchToken }),
      );
    });

  const sendAndRecord = ({
    input,
    rowId,
    target,
    modelSelection,
    clamped,
    launchToken,
  }: {
    readonly input: RemoteLaunchInput;
    readonly rowId: string;
    readonly target: LaunchTarget;
    readonly modelSelection: ModelSelection | undefined;
    readonly clamped: { readonly mode: RuntimeMode; readonly loweredFrom?: RuntimeMode };
    readonly launchToken: LaunchBeginToken;
  }) =>
    Effect.gen(function* () {
      const { machine } = input;
      const dispose = (lastError: string) =>
        Effect.gen(function* () {
          const updatedAt = yield* isoNow;
          yield* store
            .modify(rowId, (row) =>
              row ? { ...row, state: "disposed", lastError, updatedAt } : undefined,
            )
            .pipe(Effect.ignore);
        });

      const send = (selection: ModelSelection | undefined) =>
        client.call({
          machineId: machine.id,
          tool: "studio_thread_launch",
          arguments: {
            ...(target.projectId === undefined
              ? { scratch: true }
              : { projectId: target.projectId }),
            title: input.title,
            ...(selection === undefined ? {} : { modelSelection: selection }),
            // Nobody named this model's speed here: that machine fits it to its
            // catalog instead of refusing it. An older one ignores the flag (1907 AC-06).
            ...(selection === undefined || input.explicitModelSelection !== undefined
              ? {}
              : { speedInherited: true }),
            runtimeMode: clamped.mode,
            interactionMode: input.interactionMode,
            ...(input.workspaceStrategy === undefined
              ? {}
              : { workspaceStrategy: input.workspaceStrategy }),
            ...(input.userAskedForWorktree === true ? { userAskedForWorktree: true } : {}),
            ...(input.message === undefined ? {} : { message: input.message }),
            ...(input.increment === undefined ? {} : { increment: input.increment }),
            ...(input.taskClass === undefined ? {} : { taskClass: input.taskClass }),
            delegation: input.delegation,
            ...(input.originHint === undefined ? {} : { originHint: input.originHint }),
          },
          timeoutMs: LAUNCH_TIMEOUT_MS,
        });

      let attempt = yield* send(modelSelection).pipe(Effect.result);
      // The other machine's project has no default model and none was translatable.
      if (
        attempt._tag === "Failure" &&
        attempt.failure.reason === "tool_failure" &&
        modelSelection === undefined &&
        /Pass modelSelection/u.test(attempt.failure.remoteMessage ?? "")
      ) {
        const fallback = input.localProject?.defaultModelSelection ?? null;
        const translated =
          fallback === null
            ? undefined
            : (yield* translate(machine, fallback, target.providers)).translation;
        if (translated === undefined || translated.type === "unavailable") {
          yield* dispose("No model available there.");
          return yield* modelUnavailable(
            machine,
            fallback ??
              input.inheritedModelSelection ??
              ({ model: "a default model" } as ModelSelection),
          );
        }
        attempt = yield* send(translated.modelSelection).pipe(Effect.result);
      }

      let launched: {
        readonly threadId: ThreadId;
        /** The project there, which a scratch launch learns only from the answer. */
        readonly projectId: ProjectId | undefined;
        readonly runId: RunId | null;
        readonly status: OrchestrationV2RunStatus | null;
        readonly modelSelection: ModelSelection | undefined;
        /** Whether that machine said it checked the delegation path and its grant's scope. */
        readonly grantChecked: boolean | undefined;
        readonly workspaceNotice?: string | undefined;
        readonly loadObservedAt?: string | undefined;
      };
      if (attempt._tag === "Success") {
        const answer = readLaunchAnswer(attempt.success);
        // A scratch thread's project there is known only from the answer.
        if (
          Option.isNone(answer) ||
          (target.projectId === undefined && answer.value.projectId === undefined)
        ) {
          yield* dispose("Unreadable launch answer.");
          return yield* failure(
            "remote_launch_unconfirmed",
            `${machine.label} sent an unreadable answer; check studio_thread_list {machine:"${machine.id}"} before retrying.`,
          );
        }
        launched = {
          ...answer.value,
          modelSelection: answer.value.modelSelection ?? modelSelection,
          grantChecked: isRecord(attempt.success) && attempt.success.delegationChecked === true,
          workspaceNotice:
            isRecord(attempt.success) && typeof attempt.success.workspaceNotice === "string"
              ? attempt.success.workspaceNotice
              : undefined,
          loadObservedAt:
            isRecord(attempt.success) && typeof attempt.success.loadObservedAt === "string"
              ? attempt.success.loadObservedAt
              : undefined,
        };
      } else {
        const error = attempt.failure;
        // Only these leave it open whether the other machine started the thread.
        if (error.reason !== "unreachable" && error.reason !== "invalid_response") {
          yield* dispose(error.message);
          return yield* remoteFailure(machine, error, yield* ownName);
        }
        const row = yield* store.list.pipe(
          Effect.map((rows) => rows.find((candidate) => candidate.id === rowId)),
          Effect.orElseSucceed(() => undefined),
        );
        const found =
          row === undefined
            ? undefined
            : yield* follower.reconcile(row).pipe(Effect.orElseSucceed(() => undefined));
        if (found === undefined) {
          const updatedAt = yield* isoNow;
          yield* store
            .modify(rowId, (current) =>
              current
                ? { ...current, state: "launch_unknown", lastError: error.message, updatedAt }
                : undefined,
            )
            .pipe(Effect.ignore);
          return yield* failure(
            "remote_launch_unconfirmed",
            `The launch on ${machine.label} may or may not have started a thread. Check studio_thread_list {machine:"${machine.id}"} before launching again.`,
          );
        }
        const foundModel: ModelSelection | undefined =
          found.providerInstanceId !== null && found.model !== null
            ? Option.getOrUndefined(
                decodeModelSelection({
                  instanceId: found.providerInstanceId,
                  model: found.model,
                }),
              )
            : undefined;
        launched = {
          threadId: ThreadId.make(found.threadId),
          projectId: target.projectId,
          runId: found.runId === null ? null : RunId.make(found.runId),
          status: Option.getOrNull(decodeRunStatus(found.status)),
          modelSelection: foundModel ?? modelSelection,
          // A launch found again after a lost answer says nothing about its checks.
          grantChecked: undefined,
        };
      }

      const runId = launched.runId;
      // Once the thread exists there, recording and following it must not be cut off.
      yield* Effect.uninterruptible(
        Effect.gen(function* () {
          const updatedAt = yield* isoNow;
          yield* store
            .modify(rowId, (row) =>
              row
                ? {
                    ...row,
                    remoteThreadId: launched.threadId,
                    remoteProjectId: launched.projectId ?? row.remoteProjectId,
                    followedRunId: runId,
                    state: runId === null ? "idle" : "following",
                    lastStatus: launched.status,
                    updatedAt,
                  }
                : undefined,
            )
            .pipe(Effect.ignore);
          if (runId !== null) yield* follower.follow(rowId);
          yield* factsStore.recordLaunch(machine.environmentId, {
            token: launchToken,
            peerObservedAt: launched.loadObservedAt,
          });
        }),
      );
      return {
        threadId: launched.threadId,
        // Set for every launch: a scratch launch without one was refused as unreadable above.
        projectId: (launched.projectId ?? target.projectId) as ProjectId,
        ...(launched.modelSelection === undefined
          ? {}
          : { modelSelection: launched.modelSelection }),
        runId: launched.runId,
        status: launched.status,
        machine,
        threadRef: formatStudioThreadHref(launched.threadId, machine.environmentId),
        threadLink: formatStudioThreadLink(launched.threadId, input.title, machine.environmentId),
        reportsBack: launcherFrom(input)?.kind === "thread" && input.reportBack,
        runtimeMode: clamped.mode,
        ...(clamped.loweredFrom === undefined
          ? {}
          : { runtimeModeLoweredFrom: clamped.loweredFrom }),
        ...(launched.grantChecked === false ? { machineNotice: olderWorkerNotice(machine) } : {}),
        ...(launched.workspaceNotice === undefined
          ? {}
          : { workspaceNotice: launched.workspaceNotice }),
      };
    });

  const proxy: RemoteWorkersShape["proxy"] = (input) =>
    call(input.machine, input.tool, input.arguments, input.timeoutMs).pipe(
      Effect.flatMap((result) =>
        isRecord(result)
          ? Effect.succeed({ ...result, machine: input.machine })
          : Effect.fail(
              failure("orchestration_error", `${input.machine.label} sent an unreadable answer.`),
            ),
      ),
    );

  const remoteProjectFor: RemoteWorkersShape["remoteProjectFor"] = ({ machine, localProjectId }) =>
    Effect.gen(function* () {
      const project = yield* localProject(localProjectId);
      if (project === undefined)
        return yield* failure("invalid_request", "The project was not found.");
      const logical = project.workspaceSettings?.logicalProject;
      if (logical != null) {
        const bindings = [
          ...new Map(
            logical.members
              .filter((member) => member.environmentId === machine.environmentId)
              .map((member) => [member.projectId, member]),
          ).values(),
        ];
        if (bindings.length !== 1)
          return yield* failure(
            "invalid_request",
            bindings.length === 0
              ? "This logical project has no binding on that machine. Pass an explicit projectId."
              : "This logical project has multiple bindings on that machine. Use the default federated inventory or pass an explicit projectId.",
          );
        const member = bindings[0]!;
        const linked = yield* call(machine, "studio_project_read", {
          projectId: member.projectId,
        }).pipe(
          Effect.flatMap(Schema.decodeUnknownEffect(Project)),
          Effect.mapError((error) =>
            Schema.is(OrchestratorMcpFailure)(error)
              ? error
              : failure("invalid_request", "The linked project could not be verified."),
          ),
        );
        if (!isLogicalProjectBinding(linked, logical, member))
          return yield* failure(
            "invalid_request",
            "The linked project no longer belongs to this logical project.",
          );
        return member.projectId;
      }
      return (yield* remoteProjectId(machine, project, undefined)).projectId;
    });

  const noteRun: RemoteWorkersShape["noteRun"] = (key) =>
    Effect.gen(function* () {
      const { machineId, remoteThreadId, runId } = key;
      const rows = yield* store.list.pipe(Effect.orElseSucceed(() => []));
      const row = rows.find(
        (candidate) =>
          launchedByKey(candidate, key) &&
          candidate.machineId === machineId &&
          candidate.remoteThreadId === remoteThreadId &&
          candidate.state !== "disposed",
      );
      if (!row) return;
      const updatedAt = yield* isoNow;
      yield* store
        .modify(row.id, (current) =>
          current
            ? { ...current, followedRunId: runId, state: "following", lastError: null, updatedAt }
            : undefined,
        )
        .pipe(Effect.ignore);
      yield* follower.follow(row.id);
    });

  const launchedBy: RemoteWorkersShape["launchedBy"] = (input) =>
    store.list.pipe(
      Effect.map((rows) =>
        rows.some(
          (row) =>
            launchedByKey(row, input) &&
            row.machineId === input.machineId &&
            row.remoteThreadId === input.remoteThreadId &&
            row.state !== "disposed",
        ),
      ),
      // A store this machine cannot read names no thread.
      Effect.orElseSucceed(() => false),
    );

  const noteFinished: RemoteWorkersShape["noteFinished"] = (input) =>
    Effect.gen(function* () {
      const rows = yield* store.list.pipe(Effect.orElseSucceed(() => []));
      const row = rows.find(
        (candidate) =>
          launchedByKey(candidate, input) &&
          candidate.machineId === input.machineId &&
          candidate.remoteThreadId === input.remoteThreadId &&
          candidate.state === "following" &&
          (input.runId === null || candidate.followedRunId === input.runId),
      );
      if (!row) return;
      const key = input.runId ?? "no-run";
      const updatedAt = yield* isoNow;
      yield* store
        .modify(row.id, (current) => {
          if (!current) return undefined;
          // A handed-off thread's result is still the follower's to tell: seeing a run
          // end here, least of all one that was only stopped, does not deliver it.
          const stillOwed = afterHandoffRunEnded(current, input.status);
          if (stillOwed !== undefined) return { ...current, ...stillOwed, updatedAt };
          return {
            ...current,
            state: "idle",
            lastStatus: input.status,
            deliveredRunIds: current.deliveredRunIds.includes(key)
              ? current.deliveredRunIds
              : [...current.deliveredRunIds, key].slice(-50),
            updatedAt,
          };
        })
        .pipe(Effect.ignore);
    });

  const coordinatorWorkerMachine: RemoteWorkersShape["coordinatorWorkerMachine"] = (input) =>
    localProject(input.projectId).pipe(
      Effect.flatMap((project) =>
        project?.workspaceSettings?.coordinatorThreadId === input.callerThreadId
          ? environment.getDescriptor.pipe(
              Effect.map((descriptor) => {
                const first = projectWorkerMachineOrder(
                  project.workspaceSettings,
                  descriptor.environmentId,
                )[0];
                return first === undefined || isLocalWorkerMachine(first) ? null : first;
              }),
            )
          : Effect.succeed(null),
      ),
      Effect.orElseSucceed(() => null),
    );

  const workersForProjects: RemoteWorkersShape["workersForProjects"] = (projectIds) =>
    Effect.gen(function* () {
      const rows = yield* store.list.pipe(Effect.orElseSucceed(() => []));
      const targets = yield* machines.pipe(Effect.orElseSucceed(() => []));
      const here = yield* environment.getDescriptor;
      return yield* describeWorkersByProject(projectIds, rows, targets, here, follower.reachable);
    });

  const workersForProject: RemoteWorkersShape["workersForProject"] = (projectId) =>
    Effect.map(workersForProjects([projectId]), ([project]) => project?.workers ?? []);

  const dismissWorker: NonNullable<RemoteWorkersShape["dismissWorker"]> = (id) =>
    Effect.gen(function* () {
      const updatedAt = DateTime.formatIso(DateTime.makeUnsafe(yield* Clock.currentTimeMillis));
      let dismissed = false;
      yield* store.modify(id, (current) => {
        if (current?.state !== "paused_auth") return undefined;
        dismissed = true;
        return {
          ...current,
          state: "stopped",
          lastError: "Stopped following.",
          updatedAt,
        };
      });
      return dismissed;
    });

  const machineLabels: RemoteWorkersShape["machineLabels"] = machines.pipe(
    Effect.map(
      (configured) =>
        new Map(configured.map((target) => [target.environmentId as string, target.label])),
    ),
    Effect.orElseSucceed(() => new Map<string, string>()),
  );

  const cachedMachineFacts: NonNullable<RemoteWorkersShape["cachedMachineFacts"]> = machines.pipe(
    Effect.orElseSucceed(() => []),
    Effect.flatMap((configured) => factsStore.cachedFacts(configured)),
  );

  return {
    enabled: true,
    machineLabels,
    cachedMachineFacts,
    localMachineFacts: factsStore.localFacts,
    recordLaunch: (environmentId: string, peerObservedAt?: string) =>
      factsStore.recordLaunch(environmentId, peerObservedAt),
    forgetMachineProfile: (environmentId: string) =>
      Ref.update(probes, (m) => deleteMapKey(m, environmentId)).pipe(
        Effect.andThen(factsStore.forgetMachineProfile(environmentId)),
      ),
    resolveMachine,
    resolveThread,
    listMachines,
    launch,
    proxy,
    remoteProjectFor,
    noteRun,
    noteFinished,
    launchedBy,
    coordinatorWorkerMachine,
    workersForProject,
    workersForProjects,
    dismissWorker,
    recheckAuth: follower.recheckAuth,
  } satisfies RemoteWorkersShape;
});

export const layer = Layer.effect(RemoteWorkers, make);

/** Everything remote workers need, with the follower resuming at boot. */
export const layerFleetWorkers = Layer.mergeAll(
  layer,
  RemoteWorkerFollower.layerResume,
  // Takes on the old coordinator's workers after an automatic takeover.
  RemoteWorkerAdoption.layer,
  FleetWorkerGrants.layerRenewal,
  // Carries a phone revocation between this machine and the machines it linked the phone to.
  PhoneLinks.layerSweep,
).pipe(
  Layer.provideMerge(RemoteWorkerFollower.layer),
  Layer.provideMerge(RemoteStudioMcpClient.layer),
  // The coordinator epochs the client names to the machines it calls.
  Layer.provideMerge(WorkerEpochStore.layerCoordinatorEpochSource),
  Layer.provideMerge(Layer.merge(FleetWorkerGrants.layer, RemoteWorkerStore.layer)),
  Layer.provideMerge(FleetTargets.layer),
);
