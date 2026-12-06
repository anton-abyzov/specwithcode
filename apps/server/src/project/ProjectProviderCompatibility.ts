import {
  fullAccessAcpProjectFolders,
  providerEnforcesNoShell,
  providerEnforcesProjectFolders,
  type ModelSelection,
  type Project,
  type ServerProvider,
} from "@specweave-studio/contracts";

import { projectKeepsConversationsNarrow } from "./assistantNarrowMode.ts";

type ProjectProviderContext = Pick<Project, "workspaceRoot" | "workspaceSettings">;

/** Match the directory-grant shape enforced by ProjectEnvironmentRuntime. */
export function projectNeedsAdditionalDirectoryGrants(
  project: ProjectProviderContext | null | undefined,
  cwd?: string | null,
): boolean {
  const environment = project?.workspaceSettings?.environment;
  // Empty legacy environments bypass the runtime directory-grant wrapper.
  if (!project || !environment) return false;
  if (environment.additionalFolders.length > 0) return true;
  return environment.repositories.length > 0 && cwd != null && cwd !== project.workspaceRoot;
}

/**
 * Directory support is separate from readiness, quota and billing eligibility.
 * In a personal project whose narrow mode is on, automatic picks for its
 * conversations - a launch nobody named a model for, a provider fallback, a
 * coordinator's or routine's model - stay on providers that enforce the
 * no-shell mode (1687 AC-05). `worker: true` lifts that for `delegate_task`
 * workers, advisors and reviewers, which keep every provider, and for
 * validating an explicitly saved selection, which is the person's choice.
 */
export function projectCompatibleProviders(input: {
  readonly project: ProjectProviderContext | null | undefined;
  readonly cwd?: string | null;
  readonly providers: ReadonlyArray<ServerProvider>;
  readonly runtimePolicy?: Parameters<typeof fullAccessAcpProjectFolders>[0];
  readonly worker?: boolean;
}): ReadonlyArray<ServerProvider> {
  const providers =
    input.worker === true || !projectKeepsConversationsNarrow(input.project)
      ? input.providers
      : input.providers.filter((provider) => providerEnforcesNoShell(provider.driver));
  if (!projectNeedsAdditionalDirectoryGrants(input.project, input.cwd)) return providers;
  return providers.filter(
    (provider) =>
      providerEnforcesProjectFolders(provider.driver) ||
      (provider.driver === "acpRegistry" &&
        input.runtimePolicy !== undefined &&
        fullAccessAcpProjectFolders(input.runtimePolicy) &&
        (provider.supportedRuntimeModes === undefined ||
          provider.supportedRuntimeModes.length === 0 ||
          provider.supportedRuntimeModes.includes("full-access"))),
  );
}

/** An explicit saved model stays saved, but cannot bypass the directory boundary. */
export function isProjectModelSelectionCompatible(input: {
  readonly project: ProjectProviderContext | null | undefined;
  readonly cwd?: string | null;
  readonly providers: ReadonlyArray<ServerProvider>;
  readonly selection: ModelSelection;
  readonly runtimePolicy?: Parameters<typeof fullAccessAcpProjectFolders>[0];
}): boolean {
  if (!projectNeedsAdditionalDirectoryGrants(input.project, input.cwd)) return true;
  // A saved selection is the person's choice: the narrow mode constrains only
  // automatic picks, so validate against the unnarrowed list (1687 AC-05).
  return projectCompatibleProviders({ ...input, worker: true }).some(
    (provider) => provider.instanceId === input.selection.instanceId,
  );
}
