// Stand-ins for the server state, the desktop update state, the router and the settings layout
// (1730). The update cards, their pause and pre-release rows and the desktop switches are the
// app's own; only what they read and save is faked. Fictional machines and versions.
import { Atom } from "effect/reactivity";
import type { ReactNode } from "react";

export interface FixtureMachine {
  readonly environmentId: string;
  readonly label: string;
  readonly os: "darwin" | "linux";
  readonly includePrereleases: boolean;
  /** False for a machine whose Persi predates the setting. */
  readonly prereleaseSetting: boolean;
  readonly serviceVersion: string;
}

export const LOCAL_MACHINE: FixtureMachine = {
  environmentId: "this-mac",
  label: "This Mac",
  os: "darwin",
  includePrereleases: true,
  prereleaseSetting: true,
  serviceVersion: "1.2.6",
};
export const OTHER_MACHINES: ReadonlyArray<FixtureMachine> = [
  {
    environmentId: "office-mac",
    label: "Office Mac",
    os: "darwin",
    includePrereleases: false,
    prereleaseSetting: true,
    serviceVersion: "1.2.4",
  },
  {
    environmentId: "build-box",
    label: "Build box",
    os: "linux",
    includePrereleases: true,
    prereleaseSetting: true,
    serviceVersion: "1.2.6",
  },
  {
    environmentId: "old-linux",
    label: "Old Linux box",
    os: "linux",
    includePrereleases: false,
    prereleaseSetting: false,
    serviceVersion: "1.2.1",
  },
];
const machines = new Map(
  [LOCAL_MACHINE, ...OTHER_MACHINES].map((machine) => [machine.environmentId, machine]),
);

// This app runs 1.2.6, which GitHub still lists as a pre-release.
export const DESKTOP_UPDATE_STATE = {
  enabled: true,
  status: "up-to-date",
  channel: "latest",
  currentVersion: "1.2.6",
  hostArch: "arm64",
  appArch: "arm64",
  runningUnderArm64Translation: false,
  availableVersion: null,
  downloadedVersion: null,
  releaseNotes: [],
  omittedReleaseCount: 0,
  downloadPercent: null,
  checkedAt: "2026-12-17T16:50:00.000Z",
  includePrereleases: true,
  prereleaseVersions: ["1.2.6"],
  message: null,
  errorContext: null,
  canRetry: false,
};

const configAtoms = new Map<string, Atom.Writable<unknown>>();
function configAtom(environmentId: string) {
  let atom = configAtoms.get(environmentId);
  if (!atom) {
    const machine = machines.get(environmentId)!;
    atom = Atom.make<unknown>({
      environment: {
        environmentId,
        label: machine.label,
        platform: { os: machine.os, arch: "arm64" },
        serverVersion: machine.serviceVersion,
        capabilities: {
          updatePauseSetting: true,
          ...(machine.prereleaseSetting ? { prereleaseUpdateSetting: true } : {}),
        },
      },
      // An older machine's settings decode with the client's default.
      settings: {
        pauseWorkForUpdates: false,
        continueThreadsAfterServerUpdate: true,
        includePrereleases: machine.prereleaseSetting && machine.includePrereleases,
      },
    }).pipe(Atom.keepAlive);
    configAtoms.set(environmentId, atom);
  }
  return atom;
}

export const serverEnvironment = {
  configValueAtom: configAtom,
  updateSettings: "updateSettings",
};
// A save answers with the saved settings; the switch shows it until the machine reports it.
export const useAtomCommand =
  () => async (command: { input?: { patch?: Record<string, unknown> } }) => ({
    _tag: "Success" as const,
    value: { ...command.input?.patch },
  });
export const useEnvironmentScope = () => true;
export const useEnvironmentScopeAccess = () => "granted";
export const managedUpdates = {
  status: (request: { environmentId: string }) => request.environmentId,
  enroll: "enroll",
  revoke: "revoke",
  check: "check",
};
export function useEnvironmentQuery(environmentId: string | null) {
  const machine = environmentId === null ? undefined : machines.get(environmentId);
  return {
    data: machine
      ? {
          environmentId: machine.environmentId,
          installationId: `${machine.environmentId}-install`,
          support: machine.os === "darwin" ? "supported" : "unsupported",
          localAutomation: "enabled",
          remoteConsent: machine === LOCAL_MACHINE ? "not-enrolled" : "enrolled",
          revision: 1,
          operation: "up-to-date",
          currentVersion: machine.serviceVersion,
          availableVersion: null,
          checkedAt: "2026-12-17T16:50:00.000Z",
        }
      : null,
    error: null,
    failure: null,
    isPending: false,
    refresh: () => undefined,
  };
}
export const useDesktopUpdateState = () => DESKTOP_UPDATE_STATE;
export const usePrimaryEnvironment = () => ({
  environmentId: LOCAL_MACHINE.environmentId,
  label: LOCAL_MACHINE.label,
  connection: { phase: "connected" },
});
export const usePrimaryEnvironmentId = () => LOCAL_MACHINE.environmentId;
export const usePrimarySettings = <A,>(select: (settings: Record<string, unknown>) => A) =>
  select({ pauseWorkForUpdates: false, continueThreadsAfterServerUpdate: true });
export const useMachineNickname = (_environmentId: string, label?: string | null) => label ?? "";
export const ServerUpdateProgress = () => null;
export const useServiceUpdateFlow = () => ({ starting: false, progress: null });
export const startServiceUpdateNow = async () => undefined;
export const requestRestartToUpdate = () => false;
export const useNavigate = () => () => undefined;
export const Link = (props: { readonly children?: ReactNode; readonly className?: string }) => (
  <a href="#" className={props.className}>
    {props.children}
  </a>
);

/** The real row's layout without its scope, inheritance and reset machinery. */
export function SettingsRow(props: {
  readonly id?: string;
  readonly title: ReactNode;
  readonly description?: ReactNode;
  readonly status?: ReactNode;
  readonly control?: ReactNode;
}) {
  return (
    <div
      {...(props.id ? { id: props.id } : {})}
      data-slot="settings-row"
      className="@container/settings-row min-w-0 [overflow-wrap:anywhere] rounded-xl px-3 py-3 sm:px-4"
    >
      <div className="flex flex-col gap-3 @min-[32rem]/settings-row:grid @min-[32rem]/settings-row:grid-cols-[minmax(0,1fr)_minmax(10rem,40%)] @min-[32rem]/settings-row:items-center @min-[32rem]/settings-row:gap-8">
        <div className="min-w-0 flex-1 space-y-1">
          <h3 className="min-w-0 text-sm font-medium text-foreground">{props.title}</h3>
          {props.description ? (
            <div className="max-w-xl text-xs leading-normal text-muted-foreground">
              {props.description}
            </div>
          ) : null}
          {props.status ? (
            <div className="pt-0.5 text-xs text-muted-foreground">{props.status}</div>
          ) : null}
        </div>
        {props.control ? (
          <div className="flex w-full min-w-0 flex-wrap items-center gap-2 @min-[32rem]/settings-row:w-auto @min-[32rem]/settings-row:justify-end">
            {props.control}
          </div>
        ) : null}
      </div>
    </div>
  );
}
export const TeamRulesLabel = (props: { readonly children: string }) => (
  <span className="text-xs text-muted-foreground">{props.children}</span>
);
// Imported by modules on the path (toasts, entities, commands) that the page never calls.
export const useParams = () => ({});
export const useEnvironment = () => null;
export const environmentServerConfigsAtom = Atom.make(new Map());
export const awaitEnvironmentScope = async () => true;
export const readEnvironmentScope = () => true;
