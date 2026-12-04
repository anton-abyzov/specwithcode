import type { EnvironmentProject } from "@specweave-studio/client-runtime/state/shell";

import { deriveLogicalProjectKey, derivePhysicalProjectKey } from "../logicalProject";

/**
 * The sidebar group a project key names: the group itself, then the group holding
 * that checkout, then the only group sharing that logical project. Kept apart from
 * the project page so routes and settings can find a group without loading the page.
 */
export function findProjectGroup<
  G extends {
    projectKey: string;
    memberProjects: ReadonlyArray<Parameters<typeof derivePhysicalProjectKey>[0]>;
  },
>(groups: ReadonlyArray<G>, projectKey: string): G | undefined {
  return (
    groups.find((g) => g.projectKey === projectKey) ??
    groups.find((g) => g.memberProjects.some((m) => derivePhysicalProjectKey(m) === projectKey)) ??
    groups
      .filter((g) =>
        g.memberProjects.some(
          (m) =>
            "repositoryIdentity" in m &&
            deriveLogicalProjectKey({
              ...m,
              workspaceSettings: undefined,
            } as EnvironmentProject) === projectKey,
        ),
      )
      .filter((_g, _index, matches) => matches.length === 1)[0]
  );
}
