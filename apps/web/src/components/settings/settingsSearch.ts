import { isElectron } from "~/env";
import { DESIGN_FEATURES } from "~/components/design/designFeatures";
import { isMacPlatform, isWindowsPlatform, normalizeSearchText } from "~/lib/utils";
import {
  STATIC_KEYBINDING_COMMANDS,
  type EnvironmentId,
  type KeybindingCommand,
  type SystemSettingsPane,
} from "@specweave-studio/contracts";
import type { EnvironmentConnectionPhase } from "@specweave-studio/client-runtime/connection";
import { DEFAULT_KEYBINDINGS } from "@specweave-studio/shared/keybindings";
import { commandLabel } from "./KeybindingsSettings.logic";
import {
  validateSettingsScopeSearch,
  type ResolvedSettingsScope,
  type SettingsScopeSearch,
} from "./settingsScope";
import { searchSettingsGrouped, type GroupedSettingsSearchResult } from "./settingsSearchModel";

export type SettingsPath =
  | "/settings/percy"
  | "/settings/threads"
  | "/settings/updates"
  | "/settings/projects"
  | "/settings/skills"
  | "/settings/general"
  | "/settings/privacy"
  | "/settings/agents"
  | "/settings/appearance"
  | "/settings/design-systems"
  | "/settings/keybindings"
  | "/settings/snap-shot"
  | "/settings/quick-ask"
  | "/settings/providers"
  | "/settings/models"
  | "/settings/integrations"
  | "/settings/scheduled-tasks"
  | "/settings/source-control"
  | "/settings/storage"
  | "/settings/mods"
  | "/settings/messaging"
  | "/settings/google"
  | "/settings/connections"
  | "/settings/machines"
  | "/settings/chrome"
  | "/settings/connect-admin"
  | "/settings/archived";

/**
 * Where a setting can be edited. Device-local rows have no scope: they render
 * at every selection. `project-defaults` rows accept project overrides, so
 * they are reachable from any server-backed selection.
 */
export type SettingsSearchScope =
  | "environment"
  | "environment-defaults"
  | "project-defaults"
  | "project"
  | "checkout"
  | "connections";

export interface SettingsSearchItem {
  readonly id: string;
  readonly title: string;
  readonly to: SettingsPath;
  readonly targetId?: string;
  /** Opens a macOS System Settings pane directly instead of navigating to a Settings route. */
  readonly systemSettingsPane?: SystemSettingsPane;
  /** Descriptions, option labels, and aliases people may remember instead of the title. */
  readonly searchTerms?: ReadonlyArray<string>;
  /** Exact intent phrases that should rank like a primary title match for this row. */
  readonly primaryTerms?: ReadonlyArray<string>;
  readonly scope?: SettingsSearchScope;
  // Its row only renders in the desktop app, so a browser result would land on
  // an anchor that isn't there.
  readonly desktopOnly?: boolean;
  readonly macOnly?: boolean;
  // Its row only renders on Windows desktop, so other desktop platforms must
  // not expose a result that points to a missing anchor.
  readonly windowsOnly?: boolean;
  /** Offered on macOS and Linux only. */
  readonly notOnWindows?: boolean;
  readonly cloudOnly?: boolean;
  readonly environmentOnly?: boolean;
  readonly providerSettingsOnly?: boolean;
  readonly localBackendManagementOnly?: boolean;
  readonly localEnvironmentOnly?: boolean;
  readonly wslAvailableOnly?: boolean;
  // Its row only renders while this environment's Studio Connect managed tunnel is on.
  readonly managedTunnelOnly?: boolean;
  /**
   * Sorts after every other match. Keybinding commands mirror rows on other
   * surfaces, so "model" must still lead with Default model, not Model Picker.
   */
  readonly secondary?: boolean;
  readonly requiresThreadAutoSettlement?: boolean;
  /** Its section renders only when every selected machine offers the advisor. */
  readonly requiresAdvisor?: boolean;
}

export interface SettingsSearchAvailability {
  readonly localEnvironmentDisabled?: boolean;
  readonly hasCloudPublicConfig: boolean;
  readonly hasEnvironment: boolean;
  readonly hasProviderSettingsEnvironment: boolean;
  readonly canManageLocalBackend: boolean;
  readonly isWslSettingsRowVisible: boolean;
  readonly hasThreadAutoSettlement: boolean;
  readonly managedTunnelActive?: boolean;
  /** Every selected, connected machine advertises the `advisor` capability. */
  readonly hasAdvisor?: boolean;
}

/**
 * Section labels in sidebar order. The sidebar nav and the search-result
 * subtitles both render from this record, so each label exists once.
 */
export const SETTINGS_SECTION_LABELS: Readonly<Record<SettingsPath, string>> = {
  "/settings/percy": "Persi",
  "/settings/google": "Google account",
  "/settings/messaging": "Messaging",
  "/settings/machines": "Machines",
  "/settings/updates": "Updates",
  "/settings/storage": "Storage",
  "/settings/chrome": "Chrome",
  "/settings/connections": "Advanced connections",
  // Owners of SpecWithCode Connect only; the sidebar hides it from everyone else.
  "/settings/connect-admin": "Connect admin",
  "/settings/agents": "Agents",
  "/settings/providers": "Providers",
  "/settings/models": "Models",
  "/settings/integrations": "Integrations",
  "/settings/skills": "Skills",
  "/settings/mods": "Mods",
  "/settings/projects": "Project",
  "/settings/threads": "Threads",
  "/settings/source-control": "Source Control",
  "/settings/scheduled-tasks": "Routines",
  "/settings/archived": "Archive",
  "/settings/design-systems": "Design systems",
  "/settings/general": "General",
  "/settings/appearance": "Appearance",
  "/settings/keybindings": "Keybindings",
  "/settings/snap-shot": "SnapShots",
  "/settings/quick-ask": "Quick ask",
  "/settings/privacy": "Data & privacy",
};

/**
 * The five areas of Settings, each one sidebar entry whose pages are its tabs,
 * in tab order. Each area answers one question: Persi (what the assistant can
 * do, hear and reach), Machines (which computers are mine and what each may
 * do), Agents (which AI tools and plans do the work), Projects (how project
 * work behaves) and App (how the window looks and behaves). Every path appears
 * exactly once. Advanced connections, Diagnostics and Open source licenses
 * open from a page and belong to its area (`settingsAreas.ts`).
 */
export const SETTINGS_NAV_GROUPS: ReadonlyArray<{
  readonly label: string;
  readonly paths: readonly SettingsPath[];
}> = [
  { label: "Persi", paths: ["/settings/percy", "/settings/google", "/settings/messaging"] },
  {
    label: "Machines",
    paths: [
      "/settings/machines",
      "/settings/updates",
      "/settings/storage",
      "/settings/chrome",
      "/settings/connections",
      "/settings/connect-admin",
    ],
  },
  {
    label: "Agents",
    paths: [
      "/settings/agents",
      "/settings/providers",
      "/settings/models",
      "/settings/integrations",
      "/settings/skills",
      "/settings/mods",
    ],
  },
  {
    label: "Projects",
    paths: [
      "/settings/projects",
      "/settings/threads",
      "/settings/source-control",
      "/settings/scheduled-tasks",
      "/settings/archived",
      // Shown once the server wires the design-system import (designFeatures.ts).
      ...(DESIGN_FEATURES.designSystems ? (["/settings/design-systems"] as const) : []),
    ],
  },
  {
    label: "App",
    paths: [
      "/settings/general",
      "/settings/appearance",
      "/settings/keybindings",
      "/settings/snap-shot",
      "/settings/quick-ask",
      "/settings/privacy",
    ],
  },
];

/**
 * Pages only the owners of SpecWithCode Connect may find. A search lists one
 * only when its caller names it, as the sidebar does once the relay confirmed
 * the account; the command palette never does.
 */
export const SETTINGS_OWNER_ONLY_PATHS: ReadonlySet<SettingsPath> = new Set([
  "/settings/connect-admin",
]);

/** Anchor id of the first row bound to `command` on the Keybindings page. */
export function keybindingSearchAnchorId<Command extends KeybindingCommand>(command: Command) {
  return `keybinding-${command}` as const;
}

/**
 * One result per built-in command, alphabetical by label. The anchor is
 * the command's first row; default keys are searchable so "mod+b" lands on
 * Sidebar: Toggle. A command with no default binding may have no row, so it
 * points at the section instead.
 */
const KEYBINDING_SEARCH_ITEMS = STATIC_KEYBINDING_COMMANDS.toSorted((left, right) =>
  commandLabel(left).localeCompare(commandLabel(right)),
).map((command) => {
  const defaultKeys = DEFAULT_KEYBINDINGS.filter((binding) => binding.command === command).map(
    (binding) => binding.key,
  );
  return {
    id: keybindingSearchAnchorId(command),
    title: commandLabel(command),
    to: "/settings/keybindings" as const,
    searchTerms: [command, ...defaultKeys],
    secondary: true,
    ...(defaultKeys.length === 0 ? { targetId: "keybindings" } : {}),
  };
});

/**
 * Searchable settings and stable destinations, in result order. Rows with a
 * dedicated anchor render their id and title via `searchableSetting`; items
 * that may not be mounted point at their nearest stable section instead.
 */
export const SETTINGS_SEARCH_ITEMS = [
  {
    id: "mcp-connections",
    title: "MCP connections",
    to: "/settings/integrations",
    searchTerms: ["external services integrations mcp servers tools connections"],
  },
  {
    id: "privacy-data",
    title: "Your data",
    to: "/settings/privacy",
    searchTerms: ["privacy local chats files providers logs storage"],
  },
  {
    id: "privacy-collection",
    title: "Product improvement and diagnostics",
    to: "/settings/privacy",
    searchTerms: ["telemetry analytics consent opt out data collection PostHog"],
  },
  {
    id: "privacy-crash-reports",
    title: "Send crash and error reports automatically",
    to: "/settings/privacy",
    searchTerms: [
      "crash reports error reports bug automatic telemetry opt out STUDIO_CRASH_REPORTS",
    ],
  },
  {
    id: "privacy-report",
    title: "Diagnostics report",
    to: "/settings/privacy",
    searchTerms: ["support feedback export download preview share logs redacted"],
  },
  {
    id: "agent-instructions",
    title: "Agent instructions",
    to: "/settings/agents",
    scope: "project-defaults",
    searchTerms: [
      "global project rules system context prompt worker subagent additive instructions",
    ],
  },
  {
    id: "response-style",
    title: "Response style",
    to: "/settings/agents",
    scope: "project-defaults",
    searchTerms: [
      "concise detailed short long reports replies brevity writing output style coordinator worker summary",
    ],
  },
  {
    id: "claude-workflow-mode",
    title: "Claude workflow mode",
    to: "/settings/agents",
    scope: "project-defaults",
    searchTerms: ["ultracode workflows disabled on request automatic multi agent orchestration"],
  },
  {
    id: "storage-worktrees",
    title: "Worktree cleanup",
    to: "/settings/storage",
    scope: "project-defaults",
    searchTerms: [
      "disk storage delete deleted archived threads old inactive merged unchanged worktrees retention days project inherit off custom",
    ],
  },
  {
    id: "storage-cleanup-plan",
    title: "What cleanup would remove",
    to: "/settings/storage",
    scope: "environment-defaults",
    searchTerms: [
      "disk storage free space dry run preview clean up now remove finished resolved merged closed chats worktrees kept reason leftover downloads",
    ],
  },
  {
    id: "storage-worktrees-location",
    title: "Worktree storage",
    to: "/settings/storage",
    scope: "project-defaults",
    searchTerms: [
      "worktree storage location folder directory path drive external disk managed inside project custom checkout",
    ],
  },
  {
    id: "storage-artifacts",
    title: "Artifacts and logs",
    to: "/settings/storage",
    scope: "environment-defaults",
    searchTerms: ["disk storage browser screenshots captures rotated logs cleanup retention"],
  },
  {
    id: "project-defaults",
    title: "Project defaults and overrides",
    to: "/settings/threads",
    scope: "project-defaults",
    searchTerms: ["model workspace environments projects inheritance checkout"],
  },
  {
    id: "project-overview",
    title: "Project overview",
    to: "/settings/projects",
    searchTerms: ["name icon emoji image checkout remove delete"],
  },
  {
    id: "project-skills",
    title: "Skills",
    to: "/settings/skills",
    searchTerms: [
      "agent skills SKILL.md vskill lockfile version drift duplicate",
      "turn off disable enable plugin machine user level",
    ],
  },
  {
    id: "default-model",
    title: "Default model",
    to: "/settings/agents",
    scope: "project-defaults",
    searchTerms: ["new thread project provider reasoning effort"],
  },
  {
    id: "default-permissions",
    title: "Permissions",
    to: "/settings/threads",
    scope: "project-defaults",
    searchTerms: [
      "new thread default runtime mode supervised approvals auto accept edits full access",
    ],
  },
  {
    id: "language",
    title: "Language",
    to: "/settings/appearance",
    searchTerms: [
      "language locale translation english russian spanish chinese русский español 中文",
    ],
  },
  {
    id: "color-scheme",
    title: "Color scheme",
    to: "/settings/appearance",
    searchTerms: ["appearance light dark system mode"],
    // The scheme tiles sit at the top of the Appearance section.
    targetId: "appearance",
  },
  {
    id: "theme",
    title: "Themes",
    to: "/settings/appearance",
    searchTerms: ["appearance colors palette custom import"],
    // Theme cards live directly under the scheme tiles; the section is the
    // stable scroll destination for both.
    targetId: "appearance",
  },
  {
    // Prefixed because the slider control already owns the `appearance-contrast` id.
    id: "setting-appearance-contrast",
    title: "Contrast",
    to: "/settings/appearance",
    searchTerms: ["colors borders interface"],
  },
  {
    // Prefixed because the slider control already owns the `glass-opacity` id.
    id: "setting-glass-opacity",
    title: "Glass opacity",
    to: "/settings/appearance",
    searchTerms: ["transparent transparency solid menus dialogs composer"],
  },
  {
    id: "diff-color-scheme",
    title: "Diff colors",
    to: "/settings/appearance",
    searchTerms: ["red green blue orange additions deletions changes counts palette colorblind"],
  },
  {
    id: "chat-width",
    title: "Chat width",
    to: "/settings/appearance",
    searchTerms: ["wide full width column layout messages composer monitor"],
  },
  {
    id: "timeline-detail",
    title: "What threads show",
    to: "/settings/appearance",
    searchTerms: [
      "timeline detail show results only folded steps everything verbose concise compact tool calls thinking expand collapse output transcript",
    ],
  },
  {
    id: "panel-animations",
    title: "Panel animations",
    to: "/settings/appearance",
  },
  {
    id: "environment-identification",
    title: "Environment identification",
    to: "/settings/appearance",
    searchTerms: ["dev nightly artwork pill label hide none"],
    // The setting is stage-dependent, so its parent section is the stable destination.
    targetId: "appearance-interface",
  },
  {
    id: "interface-font",
    title: "Interface font",
    to: "/settings/appearance",
    searchTerms: ["typography family size system sans"],
  },
  {
    id: "prompt-font",
    title: "Prompt font",
    to: "/settings/appearance",
    searchTerms: ["typography family size composer input"],
  },
  {
    id: "code-font",
    title: "Code font",
    to: "/settings/appearance",
    searchTerms: ["typography family size monospace code blocks diffs file previews"],
  },
  {
    id: "terminal-font",
    title: "Terminal font",
    to: "/settings/appearance",
    searchTerms: ["typography family size monospace output"],
  },
  {
    id: "font-smoothing",
    title: "Font smoothing",
    to: "/settings/appearance",
    searchTerms: ["typography text grayscale anti aliasing macos thin"],
    macOnly: true,
  },
  {
    id: "word-wrap",
    title: "Word wrap",
    to: "/settings/appearance",
    searchTerms: ["long lines code blocks diffs file previews"],
  },
  {
    id: "composer-context",
    title: "Composer context",
    to: "/settings/appearance",
  },
  {
    id: "project-grouping",
    title: "Project grouping",
    to: "/settings/general",
    searchTerms: ["combine matching repositories environments sidebar"],
  },
  {
    id: "project-order",
    title: "Project order",
    to: "/settings/general",
    searchTerms: ["sort projects sidebar manual created recent"],
  },
  {
    id: "snooze-limited-threads",
    title: "Snooze limited threads",
    to: "/settings/threads",
    searchTerms: ["usage quota rate limit reset wake recover continue"],
  },
  {
    id: "auto-resume-limited-threads",
    title: "Auto-resume limited threads",
    to: "/settings/threads",
    searchTerms: ["usage quota rate limit reset recover continue"],
  },
  {
    id: "working-shelf",
    title: "Working section (beta)",
    to: "/settings/general",
    searchTerms: ["hide fold running monitoring threads inbox sidebar shelf"],
  },
  {
    id: "auto-settle-merged-threads",
    title: "Auto-resolve verified merged threads",
    to: "/settings/threads",
    searchTerms: [
      "auto-settle auto-resolve resolve resolved reopen settle settled pull request merge checks review automatically sidebar",
    ],
    requiresThreadAutoSettlement: true,
    scope: "project-defaults",
  },
  {
    id: "thread-notifications",
    title: "Thread notifications",
    to: "/settings/general",
    searchTerms: ["notification sound alert completion input approval desktop"],
  },
  {
    id: "notification-project-scope",
    title: "Projects that alert this device",
    to: "/settings/general",
    searchTerms: [
      "notification alert toast sound projects this machine local other machines remote quiet",
    ],
  },
  {
    id: "input-needed-alerts",
    title: "Alert when a thread needs you",
    to: "/settings/general",
    searchTerms: [
      "notification native macos popup alert input approval question blocked waiting needs you",
    ],
  },
  {
    id: "in-app-notifications",
    title: "In-app notifications",
    to: "/settings/general",
    searchTerms: ["notification toast popup completion input approval failure"],
  },
  {
    id: "keep-awake",
    title: "Keep awake while sessions work",
    to: "/settings/updates",
    searchTerms: ["sleep idle power caffeinate mac laptop running turns background"],
    desktopOnly: true,
  },
  {
    id: "keep-awake-battery",
    title: "Keep awake on battery",
    to: "/settings/updates",
    searchTerms: ["battery drain power adapter unplugged laptop sleep hand off"],
    desktopOnly: true,
  },
  {
    id: "guided-tour",
    title: "Guided tour",
    to: "/settings/general",
    searchTerms: [
      "tour onboarding guide walkthrough help learn where settings skills machines tracks",
    ],
  },
  {
    id: "what-you-can-do",
    title: "Show What you can do",
    to: "/settings/general",
    searchTerms: ["onboarding checklist getting started tour first steps welcome overview"],
  },
  {
    id: "voice-calls",
    title: "Voice calls with the coordinator",
    to: "/settings/percy",
    searchTerms: ["voice call talk speak microphone mic dictation speech audio phone"],
    desktopOnly: true,
    notOnWindows: true,
  },
  {
    id: "dictation-language",
    title: "Dictation language",
    to: "/settings/percy",
    searchTerms: ["dictation dictate voice speech microphone mic language locale whisper"],
    desktopOnly: true,
    notOnWindows: true,
  },
  {
    id: "dictation-mode",
    title: "Dictation shortcut",
    to: "/settings/percy",
    searchTerms: ["dictation dictate hotkey shortcut keybinding hold to talk push to talk toggle"],
    desktopOnly: true,
    notOnWindows: true,
  },
  {
    id: "time-format",
    title: "Time format",
    to: "/settings/general",
    searchTerms: ["timestamp clock locale system browser os 12 hour 24 hour"],
  },
  {
    id: "response-streaming",
    title: "Response streaming",
    to: "/settings/general",
    scope: "project-defaults",
    searchTerms: ["output token paragraph buffered wait turn legacy"],
  },
  {
    id: "hide-whitespace-changes",
    title: "Hide whitespace changes",
    to: "/settings/threads",
    searchTerms: ["diff ignore spaces edits default"],
  },
  {
    id: "default-diff-file-state",
    title: "Default diff file state",
    to: "/settings/threads",
    searchTerms: ["collapsed expanded collapse expand files pull request pr code tab"],
  },
  {
    id: "diff-layout",
    title: "Diff layout",
    to: "/settings/threads",
    searchTerms: ["stacked split side by side unified inline view"],
  },
  {
    id: "proactive-panels",
    title: "Proactive panels",
    to: "/settings/general",
    searchTerms: ["automatically open diff pull request pr right panel agent completion"],
  },
  {
    id: "skills-in-slash-menu",
    title: "Show skills in slash menu",
    to: "/settings/general",
    searchTerms: ["command menu dollar $ slash /"],
  },
  {
    id: "composer-rich-text",
    title: "Rich text composer",
    to: "/settings/general",
    searchTerms: ["composer rich text tiptap bold italic markdown styled wysiwyg"],
  },
  {
    id: "composer-collapse",
    title: "Collapse composer on scroll",
    to: "/settings/general",
    searchTerms: ["composer rest resting scroll wheel conversation timeline shrink minimize"],
  },
  {
    id: "context-window-indicator",
    title: "Context window indicator",
    to: "/settings/general",
    searchTerms: ["composer meter usage tokens circle compact compaction"],
  },
  {
    id: "send-shortcut",
    title: "Send shortcut",
    to: "/settings/general",
    searchTerms: ["enter return command ctrl multiline prompt new line composer"],
  },
  {
    id: "follow-up-behavior",
    title: "Follow-up behavior",
    to: "/settings/threads",
    searchTerms: ["queue steer running turn send default behavior composer"],
  },
  {
    id: "prompt-suggestions",
    title: "Suggested prompts",
    to: "/settings/general",
    scope: "environment-defaults",
    searchTerms: [
      "next prompt suggestion ghost grey tab autocomplete predicted follow-up claude composer",
    ],
  },
  // A provider name should lead to setup before background update controls.
  {
    id: "providers",
    title: "Providers",
    to: "/settings/providers",
    searchTerms: [
      "agents cli codex claude cursor copilot gemini grok opencode antigravity google setup connect chat sign in sign out install subscription instances authentication api key models configuration binary path config directory endpoint arguments environment variables display name accent color custom favorite hidden auto compact",
    ],
  },
  {
    id: "provider-update-checks",
    title: "Provider update checks",
    to: "/settings/updates",
    searchTerms: ["installed cli versions newer available codex claude cursor grok opencode"],
    scope: "environment-defaults",
  },
  {
    id: "terminal-commands",
    title: "Use these commands in Terminal",
    to: "/settings/updates",
    searchTerms: [
      "terminal shell path command not found claude codex specweave node gh zprofile zshrc bashrc bash_profile startup file",
    ],
    scope: "environment-defaults",
  },
  {
    id: "continue-threads-after-server-update",
    title: "Continue threads after restarts",
    to: "/settings/updates",
    scope: "project-defaults",
    searchTerms: [
      "resume running active interrupted work restart reboot machine crash desktop update automatically",
    ],
  },
  {
    id: "background-activity",
    title: "Background activity",
    to: "/settings/updates",
    scope: "environment-defaults",
    searchTerms: [
      "balanced performance battery saver advanced git fetch provider health refresh host power monitor idle policy",
    ],
  },
  {
    id: "new-threads",
    title: "New threads",
    to: "/settings/threads",
    scope: "project-defaults",
    searchTerms: [
      "default workspace mode draft local worktree use worktrees coordinator new projects",
    ],
  },
  {
    id: "worktree-submodules",
    title: "Submodules",
    to: "/settings/threads",
    scope: "project-defaults",
    searchTerms: ["git submodule init recursive top-level none worktree specweave-studio.json"],
  },
  {
    id: "start-from-origin",
    title: "Start from origin",
    to: "/settings/threads",
    scope: "project-defaults",
    searchTerms: ["new worktrees latest matching remote branch local"],
  },
  {
    id: "add-project-starts-in",
    title: "Add project starts in",
    to: "/settings/threads",
    scope: "environment-defaults",
    searchTerms: ["base directory folder browser path home"],
  },
  {
    id: "unpin-confirmation",
    title: "Unpin confirmation",
    to: "/settings/general",
    searchTerms: ["ask before thread pinned section"],
  },
  {
    id: "archive-confirmation",
    title: "Archive confirmation",
    to: "/settings/general",
    searchTerms: ["ask before thread second click inline action"],
  },
  {
    id: "delete-confirmation",
    title: "Delete confirmation",
    to: "/settings/general",
    searchTerms: ["ask before thread chat history"],
  },
  {
    id: "quit-confirmation",
    title: "Quit shortcut",
    to: "/settings/general",
    searchTerms: ["confirmation desktop app exit direct hold double click press twice"],
    desktopOnly: true,
  },
  {
    id: "text-generation-model",
    title: "Text generation model",
    to: "/settings/agents",
    scope: "project-defaults",
    searchTerms: ["generated thread titles source control content default provider"],
  },
  {
    id: "app-updates",
    title: "Check for updates automatically",
    to: "/settings/updates",
    searchTerms: [
      "updates upgrade release version install download background service self-update",
    ],
    desktopOnly: true,
  },
  {
    id: "pause-work-for-updates",
    title: "Pause running work for updates",
    to: "/settings/updates",
    searchTerms: [
      "force update busy machine interrupt running turns wait quiet service update install automatically pause work",
    ],
    desktopOnly: true,
  },
  {
    id: "about-version",
    title: "Version",
    to: "/settings/general",
    searchTerms: ["about app application studio version build release current installed"],
  },
  {
    id: "star-on-github",
    title: "Star on GitHub",
    to: "/settings/general",
    searchTerms: ["github star repository source code open source mit license contribute"],
  },
  {
    id: "send-feedback",
    title: "Send feedback",
    to: "/settings/general",
    searchTerms: ["feedback bug report issue idea feature request question help support contact"],
  },
  {
    id: "usage-data",
    title: "Usage data",
    to: "/settings/general",
    searchTerms: ["telemetry analytics tracking privacy opt in opt out"],
  },
  {
    id: "diagnostics",
    title: "Diagnostics",
    to: "/settings/updates",
    searchTerms: ["logs traces processes resource history failures spans cpu memory"],
  },
  {
    id: "open-source-licenses",
    title: "Open source licenses",
    to: "/settings/general",
    searchTerms: ["notices third party attribution credits"],
  },
  {
    id: "aide-enabled",
    title: "Personal assistant",
    to: "/settings/percy",
    searchTerms: ["persi percy aide assistant private routines briefing show hide"],
  },
  {
    id: "percy-shared",
    title: "Use my Persi on this machine",
    to: "/settings/percy",
    searchTerms: [
      "persi percy assistant same every machine connect account link join merge undo memory",
    ],
  },
  {
    id: "legacy-plan-mode",
    title: "Plan mode (legacy)",
    to: "/settings/general",
    searchTerms: ["build plan composer old"],
  },
  {
    id: "legacy-sidebar",
    title: "Sidebar (legacy)",
    to: "/settings/general",
    searchTerms: ["project thread tree old flat list"],
  },
  {
    id: "inbox-sidebar",
    title: "Sidebar (inbox)",
    to: "/settings/general",
    searchTerms: ["projects recent tabs pin snooze old"],
  },
  {
    id: "keybindings",
    title: "Keybindings",
    to: "/settings/keybindings",
    searchTerms: ["keyboard shortcuts hotkeys commands bindings json"],
  },
  ...KEYBINDING_SEARCH_ITEMS,
  {
    id: "quick-ask-enabled",
    title: "Quick ask",
    searchTerms: [
      "pop-up popup quick entry ask anywhere global shortcut hotkey spotlight persi percy",
    ],
    to: "/settings/quick-ask",
  },
  {
    id: "quick-ask-shortcut",
    title: "Quick ask shortcut",
    to: "/settings/quick-ask",
    targetId: "quick-ask-enabled",
    searchTerms: ["global hotkey keyboard open pop-up"],
  },
  {
    id: "quick-ask-target",
    title: "Send to",
    to: "/settings/quick-ask",
    targetId: "quick-ask-enabled",
    searchTerms: ["quick ask default persi percy personal assistant plain chat"],
  },
  {
    id: "quick-ask-machine",
    title: "Quick ask machine",
    to: "/settings/quick-ask",
    targetId: "quick-ask-enabled",
    searchTerms: ["default machine run on"],
  },
  {
    id: "quick-ask-position",
    title: "Quick ask position",
    to: "/settings/quick-ask",
    targetId: "quick-ask-enabled",
    searchTerms: ["where pop-up opens upper third center last place"],
  },
  {
    id: "quick-ask-size",
    title: "Quick ask size",
    to: "/settings/quick-ask",
    targetId: "quick-ask-enabled",
    searchTerms: ["width compact regular large"],
  },
  {
    id: "quick-ask-glass",
    title: "Quick ask glass",
    to: "/settings/quick-ask",
    targetId: "quick-ask-enabled",
    searchTerms: ["translucent blur vibrancy acrylic transparency background"],
  },
  {
    id: "snap-shot-enabled",
    title: "SnapShots",
    searchTerms: ["window capture screenshot"],
    to: "/settings/snap-shot",
  },
  {
    id: "snap-shot-accessibility",
    title: "Include app text",
    to: "/settings/snap-shot",
    targetId: "snap-shot-enabled",
    searchTerms: [
      "capture accessibility data text UI structure elements privacy omit agent context",
    ],
  },
  {
    id: "snap-shot-shortcut",
    title: "Capture shortcut",
    to: "/settings/snap-shot",
    targetId: "snap-shot-enabled",
  },
  {
    id: "snap-shot-sound",
    title: "Capture sound",
    to: "/settings/snap-shot",
    targetId: "snap-shot-enabled",
  },
  {
    id: "snap-shot-flash",
    title: "Capture flash",
    to: "/settings/snap-shot",
    targetId: "snap-shot-enabled",
  },
  {
    id: "snap-shot-animations",
    title: "Capture animations",
    to: "/settings/snap-shot",
    targetId: "snap-shot-enabled",
  },
  {
    id: "usage-providers",
    title: "Usage reporting",
    to: "/settings/providers",
    searchTerms: [
      "usage providers reporting sources CLIProxyAPI CLI proxy hub quota subscription limits management key add remove",
    ],
    providerSettingsOnly: true,
  },
  {
    id: "cursor-keychain-usage",
    title: "Cursor account usage",
    to: "/settings/providers",
    searchTerms: ["cursor sign-in login keychain usage tokens cost limits permission terms"],
    providerSettingsOnly: true,
  },
  {
    id: "advisor",
    title: "Advisor",
    to: "/settings/models",
    searchTerms: [
      "advisor second opinion stronger model consult review approach stuck before done fable claude built-in brief size consults per run context limit",
    ],
    providerSettingsOnly: true,
    requiresAdvisor: true,
  },
  {
    id: "adversarial-review",
    title: "Adversarial review",
    to: "/settings/models",
    searchTerms: [
      "review finished features automatically second opinion critique other model family reviewer order depth frontier",
    ],
    providerSettingsOnly: true,
  },
  {
    id: "provider-model-tiers",
    title: "Regular and frontier models",
    to: "/settings/models",
    searchTerms: ["model tiers everyday strongest best model per provider review depth"],
    providerSettingsOnly: true,
  },
  {
    id: "provider-health-check-interval",
    title: "Health check interval",
    to: "/settings/providers",
    searchTerms: ["refresh availability versions auth state models background probes seconds off"],
    providerSettingsOnly: true,
  },
  {
    id: "agent-browser-access",
    title: "Agent browser access",
    to: "/settings/integrations",
    scope: "project-defaults",
    searchTerms: ["allow disable enable open drive preview tools sessions project override"],
  },
  {
    id: "agent-computer-access",
    title: "Agent computer access",
    to: "/settings/integrations",
    scope: "environment-defaults",
    searchTerms: [
      "computer use desktop control mac screen click type system settings native apps mouse",
    ],
  },
  {
    id: "agent-browser-profile",
    title: "Browser profile for agents",
    to: "/settings/integrations",
    scope: "project-defaults",
    searchTerms: [
      "logins signed in cookies account isolated incognito work personal project override",
    ],
  },
  {
    id: "device-hosts",
    title: "Device hosts",
    to: "/settings/integrations",
    searchTerms: ["ssh remote simulator emulator ios android mac mini identity key connection"],
  },
  {
    id: "agent-device-access",
    title: "Agent device access",
    to: "/settings/integrations",
    targetId: "devices",
    searchTerms: ["allow simulator emulator ios android drive tools sessions"],
  },
  {
    id: "device-hub",
    title: "Device hub",
    to: "/settings/integrations",
    targetId: "devices",
    searchTerms: ["simulator emulator ios android install start"],
  },
  {
    id: "max-booted-devices",
    title: "Simulator limit",
    to: "/settings/integrations",
    targetId: "devices",
    searchTerms: ["maximum booted simulators emulators memory mac mini at once concurrent"],
  },
  {
    id: "device-platform-support",
    title: "Simulator support",
    to: "/settings/integrations",
    targetId: "devices",
    searchTerms: ["xcode android studio sdk avd runtime"],
  },
  {
    id: "browser-profiles",
    title: "Browser profiles",
    to: "/settings/integrations",
    targetId: "browser",
  },
  {
    id: "browser-default-profile",
    title: "Default browser profile",
    to: "/settings/integrations",
    targetId: "browser-profiles",
  },
  {
    id: "browser-default-viewport",
    title: "Default browser viewport",
    to: "/settings/integrations",
    searchTerms: ["preview size width height device desktop mobile rotate"],
  },
  {
    id: "browser-default-zoom",
    title: "Default browser zoom",
    to: "/settings/integrations",
    searchTerms: ["preview page scale tabs percent"],
  },
  {
    id: "browser-default-appearance",
    title: "Default browser appearance",
    to: "/settings/integrations",
    searchTerms: ["preview color scheme light dark system os"],
  },
  {
    id: "browser-recording-frame-rate",
    title: "Browser recording frame rate",
    to: "/settings/integrations",
  },
  {
    id: "browser-recording-key-presses",
    title: "Show key presses in recordings",
    to: "/settings/integrations",
    searchTerms: ["browser preview keyboard shortcuts keystrokes overlay capture"],
  },
  {
    id: "browser-recording-mouse-presses",
    title: "Show mouse presses in recordings",
    to: "/settings/integrations",
    searchTerms: ["browser preview clicks buttons drag overlay capture"],
  },
  {
    id: "browser-link-target",
    title: "Open links in",
    to: "/settings/integrations",
    searchTerms: [
      "links default browser in-app browser external open chrome edge brave profile account work google ads",
    ],
  },
  {
    id: "browser-auto-show-floating-preview",
    title: "Auto-show floating preview",
    to: "/settings/integrations",
    searchTerms: ["agent opens browser device simulator pop into view hide"],
  },
  {
    id: "automatic-pull",
    title: "Refresh upstreams at startup",
    to: "/settings/source-control",
    scope: "project-defaults",
    searchTerms: [
      "auto pull automatic pull automatically pull fetch startup refresh default branch current checkout upstream",
    ],
  },
  {
    id: "remove-agent-credits-on-merge",
    title: "Remove agent credits when merging",
    to: "/settings/source-control",
    scope: "project-defaults",
    searchTerms: ["pull request github squash co-authored-by attribution claude codex generated"],
  },
  {
    id: "pull-request-merge-method",
    title: "Default merge method",
    to: "/settings/source-control",
    scope: "project-defaults",
    searchTerms: ["pull request merge squash rebase last selected"],
  },
  {
    id: "thread-finish-action",
    title: "When a thread finishes",
    to: "/settings/source-control",
    scope: "project-defaults",
    searchTerms: [
      "pull request auto-merge merge branch default develop main done finished worktree",
    ],
  },
  {
    id: "source-control",
    title: "Source control",
    to: "/settings/source-control",
    scope: "environment-defaults",
    searchTerms: [
      "version control git github gitlab forgejo gitea tea codeberg bitbucket azure devops hosting integrations credentials scan server environment",
    ],
  },
  {
    id: "git-fetch-interval",
    title: "Git fetch interval",
    to: "/settings/source-control",
    searchTerms: [
      "automatic remote branch refresh background credentials security keys seconds off",
    ],
    environmentOnly: true,
    scope: "environment-defaults",
  },
  {
    id: "worktree-branch-naming",
    title: "Worktree branch naming",
    to: "/settings/source-control",
    searchTerms: ["static semantic prefix custom prompt instructions feat fix refactor chore"],
    environmentOnly: true,
    scope: "project-defaults",
  },
  {
    id: "github-accounts",
    title: "GitHub accounts and token",
    to: "/settings/source-control",
    searchTerms: [
      "github gh account login user host enterprise ghes switch multiple accounts disable sign in token personal access token pat api key credential",
    ],
    environmentOnly: true,
    scope: "environment-defaults",
  },
  {
    id: "bitbucket-credentials",
    title: "Bitbucket credentials",
    to: "/settings/source-control",
    searchTerms: ["bitbucket atlassian access token api token email credentials sign in"],
    environmentOnly: true,
    scope: "environment-defaults",
  },
  {
    id: "source-control-writing-style",
    title: "Source control writing style",
    to: "/settings/source-control",
    searchTerms: [
      "repository conventions conventional commits custom instructions change descriptions request titles",
    ],
    environmentOnly: true,
  },
  {
    id: "follow-change-request-templates",
    title: "Follow change request templates",
    to: "/settings/source-control",
    searchTerms: ["repository pr pull request description structure"],
    environmentOnly: true,
  },
  {
    id: "source-control-writer-model",
    title: "Source control writer model",
    to: "/settings/source-control",
    searchTerms: [
      "override generated commit change request pr titles descriptions branch bookmark",
    ],
    environmentOnly: true,
    scope: "project-defaults",
  },
  {
    id: "project-actions",
    title: "Actions",
    to: "/settings/projects",
    searchTerms: [
      "commands scripts setup run dev server checkout worktree specweave-studio.json import",
    ],
  },
  {
    id: "chrome-browser-extension",
    title: "SpecWithCode Browser extension",
    to: "/settings/chrome",
    targetId: "chrome-browser-extension",
    searchTerms: [
      "browser extension chrome profile pair pairing code install add to chrome web store unpacked hand loaded developer mode update agents tabs stop reconnect test codex grok gemini copilot meta muse claude",
    ],
  },
  {
    id: "chrome-for-agents",
    title: "Chrome for agents",
    to: "/settings/chrome",
    searchTerms: [
      "browser extension claude in chrome connect reconnect test profile login linkedin youtube publish codex copilot gemini mcp",
    ],
  },
  {
    id: "environment-icon",
    title: "Machine icon",
    to: "/settings/machines",
    targetId: "connections-environment",
    searchTerms: [
      "environment machine glyph sidebar mac mini studio laptop desktop server cloud vm",
    ],
  },
  {
    id: "local-environment",
    title: "Run agents on this machine",
    to: "/settings/machines",
    targetId: "connections-environment",
    searchTerms: [
      "local environment turn off on disable enable local server agents remote only restart",
    ],
    desktopOnly: true,
  },
  {
    id: "network-access",
    title: "Network access",
    to: "/settings/machines",
    targetId: "connections-environment",
    searchTerms: [
      "expose backend remote pairing local machine interfaces host restart lan http unencrypted",
    ],
    localBackendManagementOnly: true,
  },
  {
    id: "tailscale-https",
    title: "Tailscale HTTPS",
    to: "/settings/machines",
    targetId: "connections-environment",
    searchTerms: ["serve magicdns endpoint remote secure network"],
    desktopOnly: true,
    localBackendManagementOnly: true,
  },
  {
    id: "wsl-backend",
    title: "WSL backend",
    to: "/settings/machines",
    searchTerms: [
      "windows subsystem linux distro second server projects stop windows backend restart",
    ],
    desktopOnly: true,
    windowsOnly: true,
    localBackendManagementOnly: true,
    wslAvailableOnly: true,
  },
  {
    id: "studio-connect",
    localEnvironmentOnly: true,
    title: "SpecWithCode Connect",
    to: "/settings/machines",
    targetId: "connections-environment",
    searchTerms: [
      "managed tunnel cloud other devices remote",
      "remote access tunnel without tailscale phone browser reach from anywhere",
    ],
    cloudOnly: true,
  },
  {
    id: "private-machines-add",
    title: "Add a machine",
    to: "/settings/machines",
    searchTerms: [
      "fleet invite add machine worker tailscale connect another computer mac linux vps network",
      "vps linux server rent hetzner",
    ],
  },
  {
    id: "private-machines-invite",
    title: "Join one of your machines",
    to: "/settings/machines",
    searchTerms: [
      "fleet invite join main machine primary tailscale connect serve line swc-machine add this mac",
      "invite this machine to another one make a join line",
    ],
  },
  {
    id: "machine-work-grants",
    title: "Who can run work here",
    to: "/settings/machines",
    searchTerms: [
      "worker grant revoke coordinator fleet remote work machine access projects sign-ins accounts delegation",
      "who can run work on this mac machine allowed incoming",
    ],
  },
  {
    id: "command-line-tool",
    title: "Command line",
    to: "/settings/machines",
    desktopOnly: true,
    searchTerms: [
      "specwithcode command terminal cli install command-line tool path shell zsh bash fish powershell local bin remove repair",
    ],
  },
  {
    id: "handoff-mode",
    title: "Moving work between machines",
    to: "/settings/machines",
    searchTerms: [
      "move threads another machine keep ready to move handoff hand off continue sync checkpoint replicate turn summary note push origin back up project default",
    ],
  },
  {
    id: "handoff-sleep-target",
    title: "Away target",
    to: "/settings/machines",
    searchTerms: ["away leave target move hand off running threads machine handoff"],
  },
  {
    id: "away-bring-back",
    title: "When this machine wakes",
    to: "/settings/machines",
    searchTerms: ["away wake bring back return"],
  },
  {
    id: "private-machines-auto-connect",
    title: "Connect private machines automatically",
    to: "/settings/machines",
    searchTerms: ["reconnect restart reboot fleet tailscale m1 m3 pair auto connect machines"],
  },
  {
    id: "hold-webhooks-while-offline",
    localEnvironmentOnly: true,
    title: "Hold webhooks while offline",
    to: "/settings/machines",
    targetId: "connections-environment",
    searchTerms: ["webhook automations offline queue mailbox specweave-studio connect"],
    cloudOnly: true,
    managedTunnelOnly: true,
  },
  {
    id: "publish-agent-activity",
    localEnvironmentOnly: true,
    title: "Activity for phone notifications",
    to: "/settings/machines",
    targetId: "connections-environment",
    searchTerms: ["publish agent activity mobile push notifications live activities cloud tunnel"],
    cloudOnly: true,
  },
  {
    id: "pair-phone",
    title: "Pair a phone with a private QR code",
    to: "/settings/machines",
    searchTerms: [
      "phone iphone ios mobile app pair pairing qr code scan link tailscale network direct",
    ],
  },
  {
    id: "connections-environment",
    title: "This machine",
    to: "/settings/machines",
    searchTerms: [
      "connections server backend local remote access administrative permissions scope pairing links qr code authorized clients sessions revoke endpoint",
    ],
  },
  {
    id: "machines",
    title: "Machines",
    to: "/settings/machines",
    targetId: "machines",
    primaryTerms: ["sharing", "share", "remote login", "ssh", "file transfer"],
    searchTerms: [
      "machines fleet see connect both ways pairing link workers allowed shared projects coordinator runs workers folder accounts also on",
      "file transfer send move share files between machines sharing remote login ssh scp rsync sftp airdrop",
    ],
  },
  {
    id: "remote-environments",
    title: "Saved connections",
    to: "/settings/machines",
    searchTerms: [
      "environments remote add pair backend host code ssh config agent tunnel saved specweave-studio connect",
    ],
  },
  {
    id: "load-balancing",
    title: "Load balancing",
    to: "/settings/machines",
    searchTerms: [
      "automatic machine environment resources cpu memory capacity preference weight shared projects",
    ],
  },
  {
    id: "github-routing",
    title: "GitHub sharing",
    to: "/settings/machines",
    searchTerms: ["pull request trusted environments shared credentials permissions read actions"],
  },
  {
    id: "macos-sharing-remote-login",
    title: "Open macOS Sharing (Remote Login)",
    to: "/settings/machines",
    systemSettingsPane: "sharing",
    desktopOnly: true,
    macOnly: true,
    secondary: true,
    searchTerms: [
      "macos system settings general sharing remote login ssh sftp file sharing screen sharing",
    ],
  },
  {
    id: "mods",
    title: "Mods",
    to: "/settings/mods",
    searchTerms: ["extensions plugins customize commands panes status approve sandbox"],
  },
  {
    id: "messaging",
    title: "Telegram channel",
    to: "/settings/messaging",
    searchTerms: ["telegram phone chat bot personal agent coordinator messages notify remote"],
  },
  {
    id: "google-account",
    title: "Google account",
    to: "/settings/google",
    searchTerms: [
      "gmail calendar drive google email persi percy aide assistant personal agent briefing proactive morning oauth sign in projects access",
    ],
  },
  ...(DESIGN_FEATURES.designSystems
    ? [
        {
          id: "design-systems",
          title: "Design systems",
          to: "/settings/design-systems",
          searchTerms: [
            "design system tokens components import figma variables dtcg tokens studio theme css proposals review rescan",
          ],
        } as const,
      ]
    : []),
  {
    id: "archive",
    title: "Archived threads",
    to: "/settings/archived",
    searchTerms: ["restore reopen deleted history projects"],
  },
] as const satisfies ReadonlyArray<SettingsSearchItem>;

export type SettingsSearchItemId = (typeof SETTINGS_SEARCH_ITEMS)[number]["id"];

const SEARCH_ITEMS_BY_ID = new Map(SETTINGS_SEARCH_ITEMS.map((item) => [item.id, item] as const));

const SETTINGS_CATEGORY_SCOPES: Readonly<Record<SettingsPath, SettingsSearchScope | null>> = {
  "/settings/percy": null,
  "/settings/threads": null,
  "/settings/updates": null,
  "/settings/projects": "project",
  // With no project picked it shows the machine's user-level skills.
  "/settings/skills": null,
  "/settings/general": null,
  "/settings/agents": "project-defaults",
  "/settings/appearance": null,
  "/settings/design-systems": null,
  "/settings/snap-shot": null,
  "/settings/quick-ask": null,
  // Keybindings fan out to the selection; Providers shows the representative
  // environment at any selection. Neither needs a particular scope to render.
  "/settings/keybindings": null,
  "/settings/providers": null,
  "/settings/models": null,
  "/settings/integrations": null,
  "/settings/source-control": "environment-defaults",
  "/settings/storage": "project-defaults",
  "/settings/mods": null,
  "/settings/messaging": null,
  "/settings/google": null,
  "/settings/privacy": null,
  "/settings/connections": "connections",
  "/settings/machines": null,
  "/settings/chrome": null,
  "/settings/connect-admin": null,
  "/settings/scheduled-tasks": null,
  "/settings/archived": "project-defaults",
};

/** Search keeps the selected target. A missing row can explain its owning scope instead. */
export function getSettingsSearchTargetScope(targetId: string) {
  const items: readonly SettingsSearchItem[] = SETTINGS_SEARCH_ITEMS;
  const item =
    items.find((candidate) => candidate.id === targetId) ??
    items.find((candidate) => candidate.targetId === targetId);
  return item
    ? {
        title: item.title,
        scope: item.scope ?? SETTINGS_CATEGORY_SCOPES[item.to],
        ...(item.requiresThreadAutoSettlement ? { requiresThreadAutoSettlement: true } : {}),
      }
    : null;
}

interface AutoSettlementSearchEnvironment {
  readonly environmentId: EnvironmentId;
  readonly connection: { readonly phase: EnvironmentConnectionPhase };
  readonly serverConfig: {
    readonly environment: {
      readonly capabilities: { readonly threadAutoSettlement?: boolean };
    };
  } | null;
}

/** Discovery needs one capable environment; the selected page needs every connected target to support it. */
export function getThreadAutoSettlementSearchAvailability(
  environments: readonly AutoSettlementSearchEnvironment[],
  scope?: Pick<ResolvedSettingsScope, "kind" | "environmentIds">,
) {
  const connected = environments.filter(
    (environment) =>
      environment.connection.phase === "connected" && environment.serverConfig !== null,
  );
  const eligibleEnvironmentIds = connected
    .filter(
      (environment) =>
        environment.serverConfig?.environment.capabilities.threadAutoSettlement === true,
    )
    .map((environment) => environment.environmentId);
  const selected = connected.filter((environment) =>
    scope?.environmentIds.includes(environment.environmentId),
  );
  return {
    eligibleEnvironmentIds,
    isTargetAvailable:
      scope !== undefined &&
      scope.kind !== "unavailable" &&
      selected.length > 0 &&
      selected.every((environment) => eligibleEnvironmentIds.includes(environment.environmentId)),
  };
}

export function isSettingsSearchScopeAvailable(
  requiredScope: SettingsSearchScope | null,
  scopeKind: ResolvedSettingsScope["kind"],
): boolean {
  switch (requiredScope) {
    case null:
    case "connections":
      return true;
    case "environment":
    case "checkout":
      return requiredScope === scopeKind;
    case "project":
      return scopeKind === "project" || scopeKind === "checkout";
    case "environment-defaults":
      return scopeKind === "environment" || scopeKind === "all";
    case "project-defaults":
      return (
        scopeKind === "environment" ||
        scopeKind === "all" ||
        scopeKind === "project" ||
        scopeKind === "checkout"
      );
  }
}

function settingsScopeKindFromSearch(search: SettingsScopeSearch): ResolvedSettingsScope["kind"] {
  const target = validateSettingsScopeSearch({ ...search });
  if (target.checkout && !target.project) return "unavailable";
  if (target.project) return target.checkout ? "checkout" : "project";
  return target.machine ? "environment" : "all";
}

export function isSettingsOverviewVisible(search: SettingsScopeSearch): boolean {
  const kind = settingsScopeKindFromSearch(search);
  return kind === "project" || kind === "checkout";
}

/**
 * Rows a picked project edits on its Project page. Their category pages keep
 * the defaults every project inherits and point here instead.
 */
const PROJECT_PAGE_SEARCH_IDS: ReadonlySet<string> = new Set([
  "project-defaults",
  "new-threads",
  "default-model",
  "default-permissions",
  "worktree-submodules",
  "start-from-origin",
  "automatic-pull",
  "remove-agent-credits-on-merge",
  "pull-request-merge-method",
  "thread-finish-action",
  "agent-browser-access",
  "agent-browser-profile",
]);

/** Where a search result opens: the Project page while a project is picked, else its category. */
export function settingsSearchDestination(
  item: Pick<SettingsSearchItem, "id" | "to">,
  search: SettingsScopeSearch,
): SettingsPath {
  return isSettingsOverviewVisible(search) && PROJECT_PAGE_SEARCH_IDS.has(item.id)
    ? "/settings/projects"
    : item.to;
}

/**
 * `id` and `title` props for the element a search item anchors to. Panels
 * spread (or pick from) this instead of restating the strings, so the catalog
 * and the rendered settings cannot drift apart.
 */
export function searchableSetting(id: SettingsSearchItemId): {
  readonly id: string;
  readonly title: string;
} {
  const { id: anchorId, title } = SEARCH_ITEMS_BY_ID.get(id)!;
  return { id: anchorId, title };
}

export function filterAvailableSettingsSearchItems(
  availability: SettingsSearchAvailability,
): ReadonlyArray<SettingsSearchItem> {
  const items: ReadonlyArray<SettingsSearchItem> = SETTINGS_SEARCH_ITEMS;
  return items.filter(
    (item) =>
      (!item.cloudOnly || availability.hasCloudPublicConfig) &&
      (!item.environmentOnly || availability.hasEnvironment) &&
      (!item.providerSettingsOnly || availability.hasProviderSettingsEnvironment) &&
      (!item.localBackendManagementOnly || availability.canManageLocalBackend) &&
      (!item.localEnvironmentOnly || !availability.localEnvironmentDisabled) &&
      (!item.wslAvailableOnly || availability.isWslSettingsRowVisible) &&
      (!item.requiresThreadAutoSettlement || availability.hasThreadAutoSettlement) &&
      (!item.requiresAdvisor || availability.hasAdvisor === true) &&
      (!item.managedTunnelOnly || availability.managedTunnelActive === true),
  );
}

function isSettingsSearchItemOnPlatform(item: SettingsSearchItem, platform: string) {
  if (!isElectron && item.desktopOnly === true) return false;
  if (item.macOnly && !isMacPlatform(platform)) return false;
  if (item.windowsOnly && !isWindowsPlatform(platform)) return false;
  if (item.notOnWindows && isWindowsPlatform(platform)) return false;
  return true;
}

export type SettingsSearchResult = GroupedSettingsSearchResult<SettingsPath, SettingsSearchItem>;

/**
 * Sections first as roots, each followed by its matching rows. `sections` are
 * the sections this surface can open, in sidebar order. `translate` gives the
 * titles in the interface language, so a query matches what the person reads
 * as well as the English.
 */
export function searchSettingsBySection(
  query: string,
  items: ReadonlyArray<SettingsSearchItem> = SETTINGS_SEARCH_ITEMS,
  sections: ReadonlyArray<SettingsPath> = SETTINGS_NAV_GROUPS.flatMap((group) =>
    group.paths.filter((path) => !SETTINGS_OWNER_ONLY_PATHS.has(path)),
  ),
  translate?: (english: string) => string,
): SettingsSearchResult[] {
  const platform = typeof navigator === "undefined" ? "" : navigator.platform;
  const open = new Set(sections);
  const translated = (english: string) => {
    const text = translate?.(english);
    return text !== undefined && text !== english ? [text] : [];
  };
  return searchSettingsGrouped(
    query,
    sections.map((section) => {
      const label = SETTINGS_SECTION_LABELS[section];
      return { section, label, searchTerms: translated(label) };
    }),
    items
      .filter((item) => open.has(item.to) && isSettingsSearchItemOnPlatform(item, platform))
      .map((item) => {
        const extra = [...translated(item.title), ...translated(SETTINGS_SECTION_LABELS[item.to])];
        return extra.length === 0
          ? item
          : { ...item, searchTerms: [...(item.searchTerms ?? []), ...extra] };
      }),
    (item) => item.to,
  );
}

export function searchSettings(
  query: string,
  items: ReadonlyArray<SettingsSearchItem> = SETTINGS_SEARCH_ITEMS,
): ReadonlyArray<SettingsSearchItem> {
  const normalizedQuery = normalizeSearchText(query);
  if (normalizedQuery.length === 0) return [];
  const queryTokens = normalizedQuery.split(" ");
  const platform = typeof navigator === "undefined" ? "" : navigator.platform;

  return items
    .flatMap((item, index) => {
      if (!isSettingsSearchItemOnPlatform(item, platform)) return [];

      const title = normalizeSearchText(item.title);
      const fields = [
        title,
        normalizeSearchText(SETTINGS_SECTION_LABELS[item.to]),
        ...(item.searchTerms ?? []).map(normalizeSearchText),
      ];
      if (!queryTokens.every((token) => fields.some((field) => field.includes(token)))) return [];

      const exactPhraseField = fields.findIndex((field) => field.includes(normalizedQuery));
      const rank =
        title === normalizedQuery
          ? 5
          : title.startsWith(normalizedQuery)
            ? 4
            : title.includes(normalizedQuery)
              ? 3
              : queryTokens.every((token) => title.includes(token))
                ? 2
                : exactPhraseField >= 0
                  ? 1
                  : 0;
      return [{ item, index, rank }];
    })
    .toSorted(
      (left, right) =>
        Number(left.item.secondary ?? false) - Number(right.item.secondary ?? false) ||
        right.rank - left.rank ||
        left.index - right.index,
    )
    .map(({ item }) => item);
}
