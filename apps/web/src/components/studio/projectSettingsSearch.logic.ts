import { normalizeSearchText } from "~/lib/utils";
import {
  searchSettingsGrouped,
  type GroupedSettingsSearchResult,
} from "../settings/settingsSearchModel";

export type ProjectSettingsTab =
  | "general"
  | "models"
  | "memory"
  | "services"
  | "environment"
  | "usage"
  | "routines";

export const PROJECT_SETTINGS_TAB_LABELS: Readonly<Record<ProjectSettingsTab, string>> = {
  general: "General",
  models: "Models",
  // The page holds the project's instructions and knowledge; its id stays "memory" for saved links.
  memory: "Instructions",
  services: "Services",
  environment: "Environment",
  usage: "Usage",
  routines: "Routines",
};

export const PROJECT_SETTINGS_TABS: readonly ProjectSettingsTab[] = [
  "general",
  "models",
  "memory",
  "environment",
  "usage",
  "routines",
];

/** Only the personal assistant has Services: its connections are one person's accounts. */
export function projectSettingsTabs(personal: boolean): readonly ProjectSettingsTab[] {
  return personal
    ? ["general", "models", "memory", "services", "environment", "usage", "routines"]
    : PROJECT_SETTINGS_TABS;
}

export function isProjectSettingsTab(value: string): value is ProjectSettingsTab {
  return Object.hasOwn(PROJECT_SETTINGS_TAB_LABELS, value);
}

export interface ProjectSettingsSearchRow {
  readonly id: string;
  readonly title: string;
  readonly tab: ProjectSettingsTab;
  /** Heading, label or legend text the row starts with in the dialog. */
  readonly anchors: readonly string[];
  readonly searchTerms?: readonly string[];
  /** The row renders only when the project's machines offer the advisor. */
  readonly requiresAdvisor?: boolean;
}

/** Rows of the Project settings dialog, in the order each tab renders them. */
export const PROJECT_SETTINGS_SEARCH_ROWS: readonly ProjectSettingsSearchRow[] = [
  {
    id: "project-name",
    title: "Name and icon",
    tab: "general",
    anchors: ["Name and icon"],
    searchTerms: ["rename title favicon emoji"],
  },
  {
    id: "project-folder",
    title: "Where it runs (folder, optional)",
    tab: "environment",
    anchors: ["Where it runs"],
    searchTerms: [
      "project folder move path workspace root attach detach repository machine optional",
    ],
  },
  {
    id: "project-use-worktrees",
    title: "Use worktrees",
    tab: "environment",
    anchors: ["Workspace"],
    searchTerms: ["worktree isolated checkout branch new threads"],
  },
  {
    id: "project-goal",
    title: "Goal",
    tab: "general",
    anchors: ["Goal"],
    searchTerms: ["outcome objective"],
  },
  {
    id: "project-coordinator-model",
    title: "Coordinator model",
    tab: "models",
    anchors: ["Coordinator model", "Persi's model"],
    searchTerms: ["provider reasoning thinking effort advanced"],
  },
  {
    id: "thread-model-mode",
    title: "New threads use",
    tab: "models",
    anchors: ["New threads use"],
    searchTerms: ["tracks one model default start"],
  },
  {
    id: "project-worker-model",
    title: "Recommended model for threads",
    tab: "models",
    anchors: ["Recommended model for threads", "Recommended model for topics"],
    searchTerms: ["default worker subagent provider reasoning"],
  },
  {
    id: "project-recommended-model-providers",
    title: "Also served by",
    tab: "models",
    anchors: ["Also served by"],
    searchTerms: ["provider order copilot same model fallback"],
  },
  {
    id: "project-models-customize",
    title: "Customize for this project",
    tab: "models",
    anchors: ["Using your global setup", "Global setup, with"],
    searchTerms: ["inherit follow global override own reset customize models setup"],
  },
  {
    id: "project-daily-track",
    title: "Daily track",
    tab: "models",
    anchors: ["Daily track"],
    searchTerms: ["routine everyday model order fallback"],
  },
  {
    id: "project-complex-track",
    title: "Complex track",
    tab: "models",
    anchors: ["Complex track"],
    searchTerms: ["hard work frontier model order fallback"],
  },
  {
    id: "project-adversarial-review",
    title: "Reviewer order",
    tab: "models",
    anchors: ["Reviewer order"],
    searchTerms: ["adversarial review second opinion critique other model family reviewer"],
  },
  {
    id: "project-automatic-review",
    title: "Automatic review",
    tab: "models",
    anchors: ["Automatic review"],
    searchTerms: ["adversarial review finished feature increment automatic follow global on off"],
  },
  {
    id: "project-review-depth",
    title: "Review depth",
    tab: "models",
    anchors: ["Review depth"],
    searchTerms: ["adversarial review frontier regular model tier"],
  },
  {
    id: "project-usage-limits",
    title: "When a limit hits",
    tab: "models",
    anchors: ["When a limit hits"],
    searchTerms: ["usage limits fallback provider runs out quota model runs out"],
  },
  {
    id: "project-advisor",
    title: "Advisor",
    tab: "models",
    anchors: ["Advisor"],
    searchTerms: [
      "advisor second opinion stronger model consult review approach fable claude built-in brief consults",
    ],
    requiresAdvisor: true,
  },
  {
    id: "project-auto-resume",
    title: "Auto-continue when limits reset",
    tab: "general",
    anchors: ["Auto-continue this project's threads", "Auto-continue Persi's topics"],
    searchTerms: ["resume quota limit stop auto-continue recovery"],
  },
  {
    id: "project-assistant-access",
    title: "Persi can read and send work here",
    tab: "general",
    anchors: ["Persi can read and send work here"],
    searchTerms: ["personal assistant persi percy access route status reach project switch"],
  },
  {
    id: "project-shared-or-work",
    title: "Shared or work project",
    tab: "general",
    anchors: ["Shared or work project"],
    searchTerms: ["shared work employer team personal assistant persi percy access"],
  },
  {
    id: "project-worker-machine",
    title: "Machines for workers",
    tab: "general",
    anchors: ["Machines for workers"],
    searchTerms: ["worker machine host remote fleet order fallback"],
  },
  {
    id: "project-specweave",
    title: "SpecWeave",
    tab: "general",
    anchors: ["SpecWeave"],
    searchTerms: ["specweave init increments specs tasks handoff planning"],
  },
  {
    id: "project-pause",
    title: "Pause or resume",
    tab: "general",
    anchors: ["Pause new work", "Resume project"],
    searchTerms: ["stop admission"],
  },
  {
    id: "project-archive",
    title: "Archive project",
    tab: "general",
    anchors: ["Archive project", "Unarchive project"],
    searchTerms: ["hide unarchive"],
  },
  {
    id: "project-overrides",
    title: "Overrides",
    tab: "general",
    anchors: ["Overrides"],
    searchTerms: ["inherited defaults"],
  },
  {
    id: "project-delete",
    title: "Delete project",
    tab: "general",
    anchors: ["Danger zone"],
    searchTerms: ["remove danger zone"],
  },
  {
    id: "project-instructions",
    title: "Project instructions",
    tab: "memory",
    anchors: ["Project instructions"],
    searchTerms: ["prompt standing context agents.md claude.md"],
  },
  {
    id: "project-memory",
    title: "Project memory",
    tab: "memory",
    anchors: ["Project memory"],
    searchTerms: ["memory.md notes files"],
  },
  {
    id: "project-knowledge",
    title: "Project knowledge",
    tab: "memory",
    anchors: ["Project knowledge"],
    searchTerms: ["search mode index library rebuild rag"],
  },
  {
    id: "project-narrow-conversations",
    title: "Narrow conversations",
    tab: "environment",
    anchors: ["Narrow conversations"],
    searchTerms: ["percy no shell narrow mode writes folder personal assistant safety"],
  },
  {
    id: "project-assistant-reach",
    title: "Use all my projects",
    tab: "environment",
    anchors: ["Use all my projects"],
    searchTerms: ["persi percy reach all projects route approved folders card"],
  },
  {
    id: "project-additional-folders",
    title: "Other folders agents can use",
    tab: "environment",
    anchors: ["Other folders agents can use"],
    searchTerms: ["directories paths"],
  },
  {
    id: "project-repositories",
    title: "Repositories",
    tab: "environment",
    anchors: ["Repositories"],
    searchTerms: ["git clone checkout github"],
  },
  {
    id: "project-connections",
    title: "Connections",
    tab: "environment",
    anchors: ["SpecWithCode-managed connections"],
    searchTerms: ["mcp server command tools integrations"],
  },
  {
    id: "project-allowed-tools",
    title: "Allowed tools",
    tab: "environment",
    anchors: ["Allowed tools for this project"],
    searchTerms: ["mcp permissions grant"],
  },
  {
    id: "project-subscription-limits",
    title: "Subscription limits",
    tab: "usage",
    anchors: ["Subscription limits"],
    searchTerms: ["quota plan window"],
  },
  {
    id: "project-usage",
    title: "Project usage",
    tab: "usage",
    anchors: ["Project usage"],
    searchTerms: ["tokens cost spend threads"],
  },
  {
    id: "project-routines",
    title: "Project routines",
    tab: "routines",
    anchors: ["Project routines"],
    searchTerms: ["scheduled tasks cron recurring schedule"],
  },
];

const TAB_SEARCH_TERMS: Readonly<Record<ProjectSettingsTab, readonly string[]>> = {
  general: ["settings name goal"],
  models: ["model tracks review advisor limits global customize"],
  memory: ["instructions notes knowledge memory"],
  services: ["connect google email calendar drive notion todoist health finances browser"],
  environment: ["folders repositories connections"],
  usage: ["limits tokens"],
  routines: ["scheduled tasks"],
};

export type ProjectSettingsSearchResult = GroupedSettingsSearchResult<
  ProjectSettingsTab,
  ProjectSettingsSearchRow
>;

/** What the open project's machines offer; a row they lack is not searchable. */
export interface ProjectSettingsSearchAvailability {
  /** False hides the advisor row; left out, the row stays, as for callers without a project. */
  readonly hasAdvisor?: boolean;
}

export function searchProjectSettings(
  query: string,
  tabs: readonly ProjectSettingsTab[],
  availability: ProjectSettingsSearchAvailability = {},
): ProjectSettingsSearchResult[] {
  return searchSettingsGrouped(
    query,
    tabs.map((tab) => ({
      section: tab,
      label: PROJECT_SETTINGS_TAB_LABELS[tab],
      searchTerms: TAB_SEARCH_TERMS[tab],
    })),
    PROJECT_SETTINGS_SEARCH_ROWS.filter(
      (row) =>
        tabs.includes(row.tab) && (!row.requiresAdvisor || availability.hasAdvisor !== false),
    ),
    (row) => row.tab,
  );
}

/** The block a row's heading, label or legend belongs to inside `root`. */
export function findProjectSettingsAnchor(
  root: ParentNode,
  row: Pick<ProjectSettingsSearchRow, "anchors">,
): HTMLElement | null {
  const anchors = row.anchors.map(normalizeSearchText);
  for (const element of root.querySelectorAll<HTMLElement>("h2, h3, label, legend")) {
    if (element.closest("[hidden]")) continue;
    const text = normalizeSearchText(element.textContent ?? "");
    if (!anchors.some((anchor) => text.startsWith(anchor))) continue;
    if (element.tagName === "LABEL") return element;
    return (
      element.closest<HTMLElement>("fieldset, .project-setting-row, [data-settings-section]") ??
      element.parentElement ??
      element
    );
  }
  return null;
}
