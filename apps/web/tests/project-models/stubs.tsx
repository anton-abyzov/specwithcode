// Fixture stand-ins for the stores Project settings > Models reads: a few
// fictional machines that hold one project, each with its own global settings
// and its own project overrides. Plans are the real ones; running one applies
// its writes to these machines, so the page shows the result.
import {
  DEFAULT_SERVER_SETTINGS,
  type ProjectSettingsOverrides,
  type ServerSettings,
} from "@specweave-studio/contracts";
import { resolveProjectSettings } from "@specweave-studio/shared/projectSettings";
import { applyServerSettingsPatch } from "@specweave-studio/shared/serverSettings";
import { type ReactNode, useSyncExternalStore } from "react";

import { planScopedSettingsPatch } from "../../src/components/settings/scopedSettings";

export const PROJECT_ID = "atlas";

export interface FixtureMachine {
  readonly environmentId: string;
  readonly label: string;
  readonly connection: { readonly phase: "connected" | "offline" };
  readonly serverConfig: {
    readonly providers: readonly unknown[];
    readonly settings: ServerSettings;
    readonly environment: { readonly capabilities: Record<string, boolean> };
  };
}

export function fixtureMachine(
  label: string,
  providers: readonly unknown[],
  options: {
    readonly global?: Partial<ServerSettings>;
    readonly own?: ProjectSettingsOverrides;
    readonly connected?: boolean;
  } = {},
): FixtureMachine {
  return {
    environmentId: label,
    label,
    connection: { phase: options.connected === false ? "offline" : "connected" },
    serverConfig: {
      providers,
      settings: {
        ...DEFAULT_SERVER_SETTINGS,
        threadModelMode: "tracks",
        ...options.global,
        projectSettingsOverrides: options.own ? { [PROJECT_ID]: options.own } : {},
      } as ServerSettings,
      environment: {
        capabilities: {
          projectSettingsOverrides: true,
          projectSettingsOverrideChanges: true,
          projectTrackOverrides: true,
          advisor: true,
        },
      },
    },
  };
}

let machines: readonly FixtureMachine[] = [];
let scopeValue = buildScope();
const listeners = new Set<() => void>();
const writes: unknown[] = [];

function buildScope() {
  const connected = machines.filter((machine) => machine.connection.phase === "connected");
  const targets = connected.map((machine) => {
    const resolved = resolveProjectSettings(machine.serverConfig.settings, PROJECT_ID as never);
    return {
      environmentId: machine.environmentId,
      label: machine.label,
      projectId: PROJECT_ID,
      settings: resolved.settings,
      sources: resolved.sources,
      overrides: resolved.overrides,
    };
  });
  return {
    scope: {
      kind: "project",
      members: machines.map((machine) => ({
        id: PROJECT_ID,
        environmentId: machine.environmentId,
        environmentLabel: machine.label,
      })),
      environmentIds: machines.map((machine) => machine.environmentId),
    },
    environments: machines,
    connectedEnvironments: connected,
    targets,
    target: targets[0] ?? null,
  };
}

export const fixture = {
  set(next: readonly FixtureMachine[]) {
    machines = next;
    scopeValue = buildScope();
    for (const listener of listeners) listener();
  },
  machines: () => machines,
  writes: () => writes,
};

function useFixtureScope() {
  return useSyncExternalStore(
    (listener) => {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    () => scopeValue,
  );
}

// components/settings/SettingsScopeContext
export const useSettingsScope = () => useFixtureScope() as never;
export const useOptionalSettingsScope = useSettingsScope;
export const SettingsScopeProvider = (props: { children: ReactNode }) => <>{props.children}</>;

// components/settings/useScopedSettings
interface Plan {
  readonly serverWrites: readonly { readonly environmentId: string; readonly patch: unknown }[];
}
const runPlan = async (plan: Plan, feedback?: { title?: string; description?: string }) => {
  writes.push({ writes: plan.serverWrites, feedback: feedback ?? null });
  fixture.set(
    machines.map((machine) => {
      const write = plan.serverWrites.find(
        (candidate) => candidate.environmentId === machine.environmentId,
      );
      return write === undefined
        ? machine
        : {
            ...machine,
            serverConfig: {
              ...machine.serverConfig,
              settings: applyServerSettingsPatch(
                machine.serverConfig.settings,
                write.patch as never,
              ),
            },
          };
    }),
  );
  return {
    savedEnvironmentIds: new Set(plan.serverWrites.map((write) => write.environmentId)),
    failedLabels: [],
  };
};
export const useRunScopedPlan = () => runPlan;
export const useScopedSettings = () =>
  (useFixtureScope().target?.settings ?? DEFAULT_SERVER_SETTINGS) as never;
export const useScopedSettingsMixed = () => false;
export const useScopedSettingsWriteAllowed = () => true;
export const useUpdateScopedSettings = () => (patch: Record<string, unknown>) =>
  void runPlan(
    planScopedSettingsPatch(scopeValue.scope as never, machines as never, patch as never, {
      explicit: true,
    }) as never,
  );
export const useClearScopedSettings = () => () => {};
export const useClearProjectOverrides = () => async () => {};
export const useScopedSettingSource = () => "environment";
export const projectPartNotice = (unreachable: readonly string[]) =>
  unreachable.length === 0 ? {} : { description: `Not changed on ${unreachable.join(", ")}.` };

// state/environments, state/server, state/use-atom-command
export const useEnvironments = () => ({ environments: useFixtureScope().environments });
export const EMPTY_SERVER_PROVIDERS: ReadonlyArray<never> = [];
export const serverEnvironment = { refreshProviders: {} };
export const useAtomCommand = () => () => Promise.resolve();

// confirmDialog: the verifier answers through window.fixtureConfirm.
export const requestConfirmDialog = async (message: string) => {
  const hooks = window as unknown as { fixtureConfirms?: string[]; fixtureConfirm?: boolean };
  (hooks.fixtureConfirms ??= []).push(message);
  return hooks.fixtureConfirm !== false;
};

// The three editors that need a live server.
const StandIn = (props: { name: string }) => (
  <p className="rounded-lg border border-dashed border-border px-3 py-2 text-xs text-muted-foreground">
    {props.name} editor (fixture stand-in)
  </p>
);
export const ProviderLimitSettings = () => <StandIn name="When a limit hits" />;
export const AdversarialReviewSettings = () => <StandIn name="Review depth" />;
export const AdvisorSettings = () => <StandIn name="Advisor" />;
export const advisorSettingsAvailable = () => true;
export const FoldedSettingsSection = () => null;
