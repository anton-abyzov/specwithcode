/**
 * The all-projects confirmation card (1687 AC-07): one card, raised in the
 * personal assistant's coordinator by `studio_route_reach_propose` or by the
 * person from the assistant's Environment settings, that turns the reach to
 * every project. It lists every project with a tick, pre-unticking projects
 * flagged shared or work, projects already switched off, and projects a team
 * grant names; nothing else is guessed (D-07). On approve the server itself
 * applies the whole answer: reach "all", narrow conversations on, and each
 * project's own switch to its tick. Pure logic only; the card's plumbing
 * lives in ProjectActionRequests.
 */
import {
  projectAssistantAccess,
  type OrchestrationV2UserInputQuestion,
  type Project,
} from "@specweave-studio/contracts";

export const REACH_PROJECTS_QUESTION_ID = "projects";

/** One project on the card: named, with the tick the card opens with. */
export interface ReachCardProject {
  readonly id: string;
  readonly title: string;
  readonly ticked: boolean;
}

type ReachProject = Pick<Project, "id" | "title" | "deletedAt"> & {
  readonly workspaceSettings?: Project["workspaceSettings"] | undefined;
};

/**
 * Every project the card offers, with its opening tick. Another personal
 * assistant's project is not offered: the reach never grants it (AC-06).
 */
export function reachCardProjects(input: {
  readonly assistantId: string;
  readonly projects: ReadonlyArray<ReachProject>;
  /** Projects a team grant names (`kind: "listed"`), pre-unticked (D-07). */
  readonly grantListedProjectIds: ReadonlySet<string>;
}): ReadonlyArray<ReachCardProject> {
  return input.projects
    .filter(
      (project) =>
        project.deletedAt === null &&
        project.id !== input.assistantId &&
        project.workspaceSettings?.kind !== "personal",
    )
    .map((project) => ({
      id: project.id,
      title: project.title,
      ticked:
        projectAssistantAccess(project.workspaceSettings) &&
        project.workspaceSettings?.sharedOrWork !== true &&
        !input.grantListedProjectIds.has(project.id),
    }))
    .toSorted((left, right) => left.title.localeCompare(right.title));
}

/** The card's project list as a question; ticks are the recommended options. */
export function reachProjectsQuestion(
  projects: ReadonlyArray<ReachCardProject>,
): OrchestrationV2UserInputQuestion {
  return {
    id: REACH_PROJECTS_QUESTION_ID,
    header: "Projects",
    question:
      "Which projects may Persi reach? An unticked project stays switched off until you turn it on in that project's settings.",
    options: projects.map((project) => ({
      label: project.title,
      description: project.ticked ? "Reachable." : "Stays off.",
      value: project.id,
      ...(project.ticked ? { recommended: true } : {}),
    })),
    multiSelect: true,
    allowCustomAnswer: false,
    required: false,
  };
}

/** The approval question's text: what turning the reach on means, in the person's terms. */
export function reachApprovalText(input: {
  readonly assistantTitle: string;
  readonly reason: string;
}): string {
  return [
    `Let ${input.assistantTitle} reach all your projects?`,
    `${input.assistantTitle} could then send work to the ticked projects from its conversations, without a folder approval for each. Reading a project's status follows that project's own switch, which an untick turns off. In return its conversations run narrow: no shell commands, and writes kept inside its own folder. Turn the reach back off any time under ${input.assistantTitle}'s settings > Environment.`,
    `Reason: ${input.reason}`,
  ].join("\n\n");
}

/**
 * What the approved answer changes on the listed projects: each project's own
 * switch follows its tick, and only where it differs from the switch today.
 * A project the card opened ticked that has been switched off since (marked
 * shared or work, or turned off in its settings) stays off: the card's
 * default tick predates that choice, so only a tick the person added against
 * an unticked default turns a project back on.
 */
export function reachAnswerSwitchChanges(input: {
  readonly listed: ReadonlyArray<ReachCardProject>;
  readonly selectedIds: ReadonlySet<string>;
  /** Whether the assistant reaches the project today, by its stored settings. */
  readonly accessOf: (projectId: string) => boolean | undefined;
}): ReadonlyArray<{ readonly projectId: string; readonly assistantAccess: boolean }> {
  return input.listed.flatMap((entry) => {
    const access = input.accessOf(entry.id);
    if (access === undefined) return [];
    const wanted = input.selectedIds.has(entry.id);
    if (wanted === access) return [];
    if (wanted && entry.ticked) return [];
    return [{ projectId: entry.id, assistantAccess: wanted }];
  });
}

/** The ticked projects from the card's answer, held to the projects it listed. */
export function reachSelectedIds(
  listed: ReadonlyArray<ReachCardProject>,
  answer: unknown,
): ReadonlySet<string> {
  const offered = new Set(listed.map((entry) => entry.id));
  return new Set(
    Array.isArray(answer)
      ? answer.filter((value): value is string => typeof value === "string" && offered.has(value))
      : [],
  );
}
