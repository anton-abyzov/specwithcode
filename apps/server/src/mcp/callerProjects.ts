import type { Project, ProjectId } from "@specweave-studio/contracts";
import { isPersonalAssistantProject } from "@specweave-studio/shared/personalAssistant";

import { projectInGrant } from "../fleet/workGrantPolicy.ts";
import { assistantMayReach } from "../project/assistantAccess.ts";
import type { WorkGrantContext } from "./workGrantAccess.ts";

type ListedProject = Pick<Project, "id" | "deletedAt" | "workspaceSettings"> &
  Parameters<typeof projectInGrant>[2];

/**
 * The projects a caller may list and read: what `studio_project_list` shows
 * and what `studio_thread_search` searches when asked for every project.
 *
 * - A personal assistant project is seen only by its own threads.
 * - A personal assistant's threads see only the projects switched on for it
 *   ("Persi can read and send work here", 1687).
 * - Another machine's work sees only the projects its grant covers, and
 *   nothing once the grant is revoked.
 */
export function callerListedProjects<P extends ListedProject>(
  projects: ReadonlyArray<P>,
  ownProjectId: ProjectId | undefined,
  work: WorkGrantContext | undefined,
): P[] {
  const assistantCaller = projects.some(
    (project) => project.id === ownProjectId && isPersonalAssistantProject(project),
  );
  return projects.filter(
    (project) =>
      project.deletedAt === null &&
      (!isPersonalAssistantProject(project) || project.id === ownProjectId) &&
      (!assistantCaller || project.id === ownProjectId || assistantMayReach(project)) &&
      (work === undefined ||
        projectInGrant(work.grant.projects, work.grant.coordinatorEnvironmentId, project)),
  );
}

/** `callerListedProjects` for reads: a revoked grant reads nothing. */
export function callerReadableProjectIds(
  projects: ReadonlyArray<ListedProject>,
  ownProjectId: ProjectId | undefined,
  work: WorkGrantContext | undefined,
): ProjectId[] {
  if (work?.grant.revoked === true) return [];
  return callerListedProjects(projects, ownProjectId, work).map((project) => project.id);
}
