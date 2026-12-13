import type { EnvironmentId } from "@specweave-studio/contracts";

import {
  ineligibleSelectedMember,
  projectPickerMembers,
  type IneligibleProjectSelection,
  type ProjectListMember,
  type ScratchRootLookup,
} from "../../studio/projectListVisibility";
import type { AssignableProject } from "./pullRequestProjectAssignment.logic";

interface FilterProject extends AssignableProject {
  readonly title: string;
  readonly workspaceRoot: string | null;
}

function distinguishTitles<Project extends FilterProject>(
  projects: ReadonlyArray<Project>,
  suffix: (project: Project) => string,
) {
  const counts = new Map<string, number>();
  for (const project of projects) {
    counts.set(project.title, (counts.get(project.title) ?? 0) + 1);
  }
  return projects.map((project) =>
    (counts.get(project.title) ?? 0) > 1
      ? { ...project, title: `${project.title} · ${suffix(project)}` }
      : project,
  );
}

/** One choice per environment/project identity, with labels for distinct checkouts. */
export function pullRequestFilterProjects<Project extends FilterProject>(
  projects: ReadonlyArray<Project>,
  environmentLabels: ReadonlyMap<EnvironmentId, string>,
  selectedProject?: Pick<AssignableProject, "id" | "environmentId">,
) {
  const byIdentity = new Map<string, Project>();
  for (const project of projects) {
    const key = JSON.stringify([project.environmentId, project.id]);
    const selected =
      project.id === selectedProject?.id && project.environmentId === selectedProject.environmentId;
    if (!byIdentity.has(key) || selected) byIdentity.set(key, project);
  }

  const byServer = distinguishTitles(
    [...byIdentity.values()],
    (project) => environmentLabels.get(project.environmentId) ?? project.environmentId,
  );
  const byPath = distinguishTitles(byServer, (project) => project.workspaceRoot ?? "No folder");
  // Separate environments can share both their display name and their checkout path.
  const byEnvironment = distinguishTitles(byPath, (project) => project.environmentId);
  return distinguishTitles(byEnvironment, (project) => project.id).toSorted((left, right) =>
    left.title.localeCompare(right.title),
  );
}

/**
 * The project filter's rows: the person's own code projects only, then the scope the list is
 * narrowed to when that project was since archived or made by a check. The menus show
 * that last row as one that cannot be chosen, with `unavailable.reason` as why.
 */
export function pullRequestScopeFilterProjects<Project extends FilterProject & ProjectListMember>(
  projects: ReadonlyArray<Project>,
  scratchRootFor: ScratchRootLookup,
  environmentLabels: ReadonlyMap<EnvironmentId, string>,
  scopedProject: Project | undefined,
): {
  readonly projects: Project[];
  readonly unavailable: IneligibleProjectSelection<Project> | null;
} {
  const unavailable = ineligibleSelectedMember(projects, scopedProject, scratchRootFor, "code");
  const eligible = projectPickerMembers(projects, scratchRootFor, { purpose: "code" });
  // Decorate the retained context together with the choices, so a same-name
  // unavailable checkout receives its machine/path label too.
  const decorated = pullRequestFilterProjects(
    unavailable ? [...eligible, unavailable.project] : eligible,
    environmentLabels,
    scopedProject,
  );
  if (!unavailable) return { projects: decorated, unavailable: null };
  const current =
    decorated.find(
      (project) =>
        project.environmentId === unavailable.project.environmentId &&
        project.id === unavailable.project.id,
    ) ?? unavailable.project;
  return {
    projects: [...decorated.filter((project) => project !== current), current],
    unavailable: { project: current, reason: unavailable.reason },
  };
}
