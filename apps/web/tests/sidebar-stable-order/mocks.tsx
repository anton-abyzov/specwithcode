/**
 * Simulated data, routing and settings hooks for the sidebar fixture. The
 * sidebar component, its chat sort and its styles are the real ones.
 */
import type { PropsWithChildren } from "react";
import { createContext, useSyncExternalStore } from "react";
import * as Cause from "effect/Cause";
import { deriveProjectIdentity } from "~/projectIdentity";
import type { EnvironmentThreadShell } from "@specweave-studio/client-runtime/state/shell";

type Listener = () => void;
const listeners = new Set<Listener>();
export const fixture = {
  shells: [] as EnvironmentThreadShell[],
  params: {} as Record<string, string>,
  attentionMembers: [] as unknown[],
  navigations: [] as string[],
  /** Titles sent with thread.meta.update, in order. */
  renames: [] as Array<{ threadId: string; title: string }>,
  /** A reason the next rename is refused with, as the server would. */
  refuseNextRename: null as string | null,
  /** Project groups the sidebar lists; null keeps the default single project. */
  groups: null as unknown[] | null,
  /** Workspace-settings patches the sidebar sent, in order. */
  projectUpdates: [] as unknown[],
  /** Server configs by machine: the "No project" folder and capabilities. */
  configs: new Map() as Map<string, unknown>,
  /** Chats the person asked to move into a project. */
  moves: [] as string[],
  /** Machines the sidebar knows by name. */
  environments: [] as Array<{ environmentId: string; label: string }>,
  /** Machines this device can't reach. */
  unreachable: [] as string[],
  /** Plan progress by scoped thread key ("environment:thread"). */
  plans: new Map() as Map<string, unknown>,
};
export function publish(change: Partial<typeof fixture>): void {
  Object.assign(fixture, change);
  for (const listener of listeners) listener();
}
function useFixture<T>(select: () => T): T {
  return useSyncExternalStore((listener) => {
    listeners.add(listener);
    return () => listeners.delete(listener);
  }, select);
}

// @effect/atom-react
export const primaryServerKeybindingsAtom = { name: "keybindings" };
export const primaryServerConfigAtom = { name: "config" };
export const environmentServerConfigsAtom = { name: "server-configs" };
export const RegistryContext = createContext(null);
export const useAtomRefresh = () => () => {};
const keybindings = [
  {
    command: "thread.next",
    shortcut: {
      key: "]",
      metaKey: false,
      ctrlKey: true,
      shiftKey: false,
      altKey: false,
      modKey: false,
    },
  },
];
// The attention members the sidebar derives with its own Atom.make: no machine
// reports any here, so a project's waiting count is zero unless a scenario sets them.
const isDerivedAtom = (atom: unknown) =>
  typeof atom === "object" &&
  atom !== null &&
  typeof (atom as { read?: unknown }).read === "function";
export const useAtomValue = (atom: unknown) =>
  atom === primaryServerKeybindingsAtom
    ? keybindings
    : isDerivedAtom(atom)
      ? fixture.attentionMembers
      : null;

// @tanstack/react-router
export function Link({
  children,
  to,
  params,
  search: _search,
  ...rest
}: PropsWithChildren<{ to: string; params?: { projectKey: string }; search?: unknown }>) {
  return (
    <a href={params ? `#/projects/${params.projectKey}` : `#${to}`} {...rest}>
      {children}
    </a>
  );
}
export const useLocation = ({ select }: { select: (l: { pathname: string }) => unknown }) =>
  select({ pathname: "/" });
export const useParams = ({ select }: { select: (p: Record<string, string>) => unknown }) =>
  select(useFixture(() => fixture.params));
export const useSearch = ({ select }: { select: (s: Record<string, string>) => unknown }) =>
  select({});
const navigate = async (target: { params?: { environmentId?: string; threadId?: string } }) => {
  const { environmentId, threadId } = target.params ?? {};
  if (environmentId && threadId) {
    fixture.navigations.push(threadId);
    publish({ params: { environmentId, threadId } });
  }
};
export const useNavigate = () => navigate;
export const useRouter = () => ({ navigate, routesById: {} });

// state/entities, state/environments, state/projects, state/use-atom-command
export const useThreadShells = () => useFixture(() => fixture.shells);
export const useThreadShell = () => null;
export const useAllEnvironmentProjectSnapshotsReady = () => true;
export const readThreadShell = (ref: { environmentId: string; threadId: string }) =>
  fixture.shells.find((t) => t.environmentId === ref.environmentId && t.id === ref.threadId) ??
  null;
export const useServerConfigs = () => useFixture(() => fixture.configs);

// ThreadMoveDialog: the dialog itself is covered by its own tests.
export const requestThreadMove = async (ref: { threadId: string }) => {
  fixture.moves.push(ref.threadId);
};
export const usePrimaryEnvironmentId = () => "host";
const useFixtureEnvironments = () => useFixture(() => fixture.environments);
export const useEnvironments = () => ({ environments: useFixtureEnvironments() });
export const unreachableEnvironmentIds = () => fixture.unreachable;
export const useUnreachableEnvironmentIds = () => useFixture(() => fixture.unreachable);
export const projectEnvironment = { update: {} };
export const useAtomCommand =
  () =>
  async ({
    environmentId,
    input,
  }: {
    environmentId: string;
    input: { projectId: string; workspaceSettings?: Record<string, unknown> };
  }) => {
    fixture.projectUpdates.push({ environmentId, input });
    // Stored on the simulated project, the way the server's projection would.
    if (fixture.groups && input.workspaceSettings) {
      const { expectedRevision: _revision, ...patch } = input.workspaceSettings;
      publish({
        groups: (fixture.groups as Array<{ memberProjects: Array<Record<string, any>> }>).map(
          (group) => ({
            ...group,
            memberProjects: group.memberProjects.map((member) =>
              member.environmentId === environmentId && member.id === input.projectId
                ? { ...member, workspaceSettings: { ...member.workspaceSettings, ...patch } }
                : member,
            ),
          }),
        ),
      });
    }
    return { _tag: "Success", value: undefined };
  };

// state/session, state/threads, state/use-orchestration-command: a rename is
// stored on the simulated shell, the way the server's projection would.
export const readEnvironmentScope = () => true;
// The fleet helpers the sidebar reaches read no session here.
const noSession = () => ({ name: "no-session" });
export const environmentSession = {
  sessionStateAtom: noSession,
  preparedConnectionValueAtom: noSession,
};
export const readPreparedConnection = () => null;
export const threadEnvironment = { updateMetadata: {} };
export const useOrchestrationCommand =
  () =>
  async ({ input }: { input: { threadId: string; title: string } }) => {
    if (fixture.refuseNextRename !== null) {
      const reason = fixture.refuseNextRename;
      fixture.refuseNextRename = null;
      return { _tag: "Failure", cause: Cause.fail(new Error(reason)) };
    }
    fixture.renames.push({ threadId: input.threadId, title: input.title });
    publish({
      shells: fixture.shells.map((t) =>
        t.id === input.threadId ? { ...t, title: input.title } : t,
      ),
    });
    return { _tag: "Success", value: undefined };
  };

// hooks
const NO_MACHINES = { projectCoordinatorMachines: {} };
export const useClientSettings = <T,>(select: (s: typeof NO_MACHINES) => T) => select(NO_MACHINES);
export const useAideEnabled = () => true;
export const persistClientSettingsPatch = async () => {};
export const useProjects = () => [];
export const useEnvironmentsWithScope = () => ({ environments: [] });
export const useEnvironmentScope = () => true;
export const useEnvironment = () => null;
export const useProject = () => null;
export const useEnvironmentSettings = () => null;
export const mergeEnvironmentSettings = <T,>(settings: T) => settings;
export const PRIMARY_SETTINGS_UNAVAILABLE_MESSAGE = "Settings are unavailable";
export const EMPTY_SERVER_PROVIDERS: ReadonlyArray<never> = [];
// Newer settings code reads machine atoms from it; the fixture has none to give.
export const serverEnvironment = new Proxy(
  {},
  { get: () => () => ({ name: "server-environment" }) },
) as Record<string, (...args: unknown[]) => unknown>;
// The quota banner reads its switch before asking whether settings have a server.
const NO_PRIMARY_SETTINGS: Record<string, unknown> = {};
export const usePrimarySettings = <T,>(select?: (s: typeof NO_PRIMARY_SETTINGS) => T) =>
  select ? select(NO_PRIMARY_SETTINGS) : NO_PRIMARY_SETTINGS;
export const usePrimarySettingsAvailable = () => false;
export const useUpdatePrimarySettings = () => () => {};
export const useScratchProject = () => ({
  scratchEnvironmentId: (environmentId: string | null) => environmentId,
  startScratchThread: async () => true,
  startNewChat: async () => true,
});
const noop = async () => {};
export const useThreadActions = () => ({
  settleThread: noop,
  unsettleThread: noop,
  archiveThread: noop,
});
export const startNewThreadFromContext = async () => true;

// threadRoutes
export const buildThreadRouteParams = (ref: { environmentId: string; threadId: string }) => ref;
export const resolveThreadRouteTarget = (params: Record<string, string>) =>
  params.threadId
    ? {
        kind: "server",
        threadRef: { environmentId: params.environmentId, threadId: params.threadId },
      }
    : null;

// settings, plan progress, favicons, model marks
const GROUPS = [
  {
    projectKey: "host:/specweave",
    displayName: "specweave",
    memberProjects: [{ environmentId: "host", id: "p-specweave" }],
  },
];
export const useSettingsProjectGroups = () => useFixture(() => fixture.groups ?? GROUPS);
let plansFor: unknown = null;
let planResult = { plans: new Map(), loaders: null };
export const useSidebarThreadPlans = () =>
  useFixture(() => {
    if (plansFor !== fixture.plans) {
      plansFor = fixture.plans;
      planResult = { plans: fixture.plans, loaders: null };
    }
    return planResult;
  });
export const ProjectFavicon = ({ project }: { project?: { title?: string } }) =>
  new URLSearchParams(location.search).get("scenario") === "automated-attention" ? (
    <b className="inline-block w-5 text-center text-[11px]" data-monogram>
      {deriveProjectIdentity(project?.title ?? "").monogram}
    </b>
  ) : (
    <i className="inline-block size-4 rounded bg-amber-500/60" />
  );
export const ModelBadgeMark = () => (
  <i className="inline-block size-4 rounded-full bg-orange-500/70" />
);
const NO_ENTRIES = new Map();
export const useProviderEntriesByEnvironment = () => NO_ENTRIES;

// sidebar chrome: the brand header and footer are not under test
export const SidebarChromeHeader = () => null;
export const SidebarChromeFooter = () => null;
// Later app imports reached through the sidebar (attention raise, Run on menu).
let environmentIdsFor: unknown = null;
let environmentIds: string[] = [];
const currentEnvironmentIds = () => {
  if (environmentIdsFor !== fixture.environments) {
    environmentIdsFor = fixture.environments;
    environmentIds = fixture.environments.map((environment) => environment.environmentId);
  }
  return environmentIds;
};
export const useEnvironmentIds = () => useFixture(currentEnvironmentIds);
// Hooks the sidebar's imports gained after this fixture was written.
export const useAtomSet = () => () => {};
export const useClientSettingsHydrationStatus = () => "ready";
export const useEnvironmentScopeAccess = () => true;
export const readEnvironmentScopeAccess = () => true;
export const useEnvironmentShellLive = () => true;
export const useMachineReachStates = () => new Map();
export const usePrimaryEnvironment = () => null;
export const useRelayEnvironmentDiscovery = () => ({
  refreshing: false,
  offline: false,
  error: { _tag: "None" },
  environments: new Map(),
});
export const useThreadVisibleTurnItems = () => [];
export const useUpdateClientSettings = () => () => {};
