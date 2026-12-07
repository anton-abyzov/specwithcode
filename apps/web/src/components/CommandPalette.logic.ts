import { threadPullRequestSearchTerms } from "@specweave-studio/shared/threadPullRequests";
import type { CommandPaletteLinkedThreads } from "../commandPaletteBus";
import {
  type EnvironmentId,
  type KeybindingCommand,
  THREAD_JUMP_KEYBINDING_COMMANDS,
} from "@specweave-studio/contracts";
import type { SidebarThreadSortOrder } from "@specweave-studio/contracts/settings";
import * as Arr from "effect/Array";
import * as Result from "effect/Result";
import { type ReactNode } from "react";
import { getThreadSortTimestamp, sortThreads, type ThreadSortInput } from "../lib/threadSort";
import { findMachineAssistant } from "../studio/personalAssistant";
import { normalizeSearchText } from "../lib/utils";
import { formatRelativeTimeLabel } from "../timestampFormat";
import { type Project, type SidebarThreadSummary, type Thread } from "../types";

export const RECENT_THREAD_LIMIT = 12;
export const RECENT_PROJECT_LIMIT = 8;
export const ITEM_ICON_CLASS = "size-4 text-icon-muted";
export const ADDON_ICON_CLASS = "size-4";

/** A PR's relations include archived threads that normal palette search omits. */
export function buildLinkedThreadActionItems(
  input: CommandPaletteLinkedThreads & {
    query: string;
    icon: ReactNode;
    runThread: (thread: Pick<SidebarThreadSummary, "environmentId" | "id">) => Promise<void>;
  },
): CommandPaletteActionItem[] {
  return input.threads.map((thread) => ({
    kind: "action",
    value: `thread:${input.environmentId}:${thread.id}`,
    title: thread.title || "Untitled thread",
    description: thread.archivedAt === null ? "Linked thread" : "Archived thread",
    searchTerms: [input.query, thread.title],
    icon: input.icon,
    run: () => input.runThread({ environmentId: input.environmentId, id: thread.id }),
  }));
}

/**
 * The global search overlay hosts three mutually exclusive surfaces: the
 * command palette (⌘K), the project file picker (⌘P), and project content
 * search (⇧⌘F). One reducer owns open/mode state so the surfaces can never
 * stack and re-triggering a mode's shortcut toggles it closed.
 */
export type SearchOverlayMode = "command" | "files" | "content";

export type CommandPaletteOpenIntent =
  | { readonly kind: "add-project"; readonly environmentId?: EnvironmentId }
  | { readonly kind: "new-assistant" | "new-thread-in" | "change-theme" | "whiteboards" }
  | {
      readonly kind: "search";
      readonly query: string;
      readonly linkedThreads?: CommandPaletteLinkedThreads;
    };

export interface CommandPaletteUiState {
  readonly open: boolean;
  readonly mode: SearchOverlayMode;
  readonly openIntent: CommandPaletteOpenIntent | null;
}

export type CommandPaletteUiAction =
  | { readonly _tag: "SetOpen"; readonly open: boolean }
  | { readonly _tag: "ToggleMode"; readonly mode: SearchOverlayMode }
  | {
      readonly _tag: "OpenSearch";
      readonly query: string;
      readonly linkedThreads?: CommandPaletteLinkedThreads;
    }
  | { readonly _tag: "OpenAddProject"; readonly environmentId?: EnvironmentId }
  // `aideEnabled` false (Settings → General) leaves the palette as it is: no setup.
  | { readonly _tag: "OpenNewAssistant"; readonly aideEnabled: boolean }
  | { readonly _tag: "OpenNewThreadIn" }
  | { readonly _tag: "OpenChangeTheme" }
  | { readonly _tag: "OpenWhiteboards" }
  | { readonly _tag: "ClearOpenIntent" };

export function reduceCommandPaletteUiState(
  state: CommandPaletteUiState,
  action: CommandPaletteUiAction,
): CommandPaletteUiState {
  switch (action._tag) {
    case "SetOpen":
      return action.open
        ? { open: true, mode: "command", openIntent: state.openIntent }
        : { ...state, open: false, openIntent: null };
    case "ToggleMode":
      return state.open && state.mode === action.mode
        ? { ...state, open: false, openIntent: null }
        : { open: true, mode: action.mode, openIntent: null };
    case "OpenSearch":
      return {
        open: true,
        mode: "command",
        openIntent: {
          kind: "search",
          query: action.query,
          ...(action.linkedThreads ? { linkedThreads: action.linkedThreads } : {}),
        },
      };
    case "OpenAddProject":
      return {
        open: true,
        mode: "command",
        openIntent: {
          kind: "add-project",
          ...(action.environmentId ? { environmentId: action.environmentId } : {}),
        },
      };
    case "OpenNewAssistant":
      return action.aideEnabled
        ? { open: true, mode: "command", openIntent: { kind: "new-assistant" } }
        : state;
    case "OpenNewThreadIn":
      return { open: true, mode: "command", openIntent: { kind: "new-thread-in" } };
    case "OpenChangeTheme":
      return { open: true, mode: "command", openIntent: { kind: "change-theme" } };
    case "OpenWhiteboards":
      return { open: true, mode: "command", openIntent: { kind: "whiteboards" } };
    case "ClearOpenIntent":
      return state.openIntent ? { ...state, openIntent: null } : state;
  }
}

/**
 * Whether the palette offers to set up a personal assistant: only while it is on, a
 * machine can hold one and this machine has none yet. Once it has one, the Persi entry
 * opens it instead.
 */
export function personalAssistantActionOffered(input: {
  readonly aideEnabled: boolean;
  readonly newProjectMachineCount: number;
  readonly hasOwnAssistant?: boolean | undefined;
}): boolean {
  return input.aideEnabled && input.newProjectMachineCount > 0 && input.hasOwnAssistant !== true;
}

/**
 * Whether the machine already has its own assistant, archived or not: setup is not
 * offered while one exists, since unarchiving it is the way back.
 */
export function machineHasOwnAssistant(
  projects: readonly PaletteAssistantCandidate[],
  environmentId: string | null,
): boolean {
  return environmentId !== null && findMachineAssistant(projects, environmentId) !== undefined;
}

interface PaletteAssistantCandidate {
  readonly id: string;
  readonly environmentId: string;
  readonly createdAt?: string;
  readonly workspaceSettings?:
    | { readonly kind?: string | undefined; readonly archived?: boolean | undefined }
    | null
    | undefined;
}

/**
 * The palette's Persi entries: each machine's own assistant, this machine's first. An
 * archived assistant or a duplicate from before one assistant per machine is left out;
 * the sidebar still lists those.
 */
export function paletteAssistants<T extends PaletteAssistantCandidate>(
  projects: readonly T[],
  ownEnvironmentId: string | null,
): T[] {
  const machines = [
    ...new Set(
      projects
        .filter((project) => project.workspaceSettings?.kind === "personal")
        .map((project) => project.environmentId),
    ),
  ];
  return machines
    .flatMap((environmentId) => {
      const assistant = findMachineAssistant(projects, environmentId);
      return assistant && assistant.workspaceSettings?.archived !== true ? [assistant] : [];
    })
    .toSorted(
      (left, right) =>
        Number(right.environmentId === ownEnvironmentId) -
        Number(left.environmentId === ownEnvironmentId),
    );
}

export interface CommandPaletteThreadContentMatch {
  readonly source: "user" | "assistant";
  readonly snippet: string;
  readonly query: string;
}

export interface CommandPaletteItem {
  readonly kind: "action" | "submenu";
  readonly value: string;
  readonly searchTerms: ReadonlyArray<string>;
  readonly title: ReactNode;
  readonly description?: ReactNode;
  readonly threadContentMatch?: CommandPaletteThreadContentMatch;
  readonly timestamp?: string;
  readonly searchRecency?: number;
  readonly icon: ReactNode;
  readonly disabled?: boolean;
  /** Optional content rendered inline before the title text. */
  readonly titleLeadingContent?: ReactNode;
  /** Optional content rendered inline after the title text (before the timestamp). */
  readonly titleTrailingContent?: ReactNode;
  readonly shortcutCommand?: KeybindingCommand;
  /** Sorts after every other match in its group; see `SettingsSearchItem.secondary`. */
  readonly secondary?: boolean;
  /**
   * Set when the current query reaches this item by meaning (a spoken
   * sentence, a paraphrase, a server content match) rather than by its words:
   * the item is listed even without every query word, below word matches.
   */
  readonly meaningRank?: number;
}

export interface CommandPaletteActionItem extends CommandPaletteItem {
  readonly kind: "action";
  readonly keepOpen?: boolean;
  readonly run: () => Promise<void>;
}

export interface CommandPaletteSubmenuItem extends CommandPaletteItem {
  readonly kind: "submenu";
  readonly addonIcon: ReactNode;
  readonly groups: ReadonlyArray<CommandPaletteGroup>;
  readonly initialQuery?: string;
}

export interface CommandPaletteGroup {
  readonly value: string;
  readonly label: string;
  readonly items: ReadonlyArray<CommandPaletteActionItem | CommandPaletteSubmenuItem>;
}

export interface CommandPaletteView {
  readonly addonIcon: ReactNode;
  readonly groups: ReadonlyArray<CommandPaletteGroup>;
  readonly initialQuery?: string;
  /** Add project > Local folder: the input is an address bar whatever is typed in it. */
  readonly addFolder?: boolean;
}

export type CommandPaletteRow =
  | {
      readonly kind: "label";
      readonly key: string;
      readonly label: string;
      readonly first: boolean;
    }
  | {
      readonly kind: "item";
      readonly key: string;
      readonly item: CommandPaletteActionItem | CommandPaletteSubmenuItem;
      /** Position among enabled items, or null for disabled rows the keyboard skips. */
      readonly itemIndex: number | null;
    };

/**
 * Flattens groups into the rows a virtualized list renders. `itemValues` is the
 * highlightable item order Base UI navigates; `rowIndexByItemIndex` maps a
 * highlight back to its row for scrolling.
 */
export function buildCommandPaletteRows(groups: ReadonlyArray<CommandPaletteGroup>) {
  const rows: CommandPaletteRow[] = [];
  const itemValues: string[] = [];
  const rowIndexByItemIndex: number[] = [];
  for (const group of groups) {
    if (group.label) {
      rows.push({
        kind: "label",
        key: `group:${group.value}`,
        label: group.label,
        first: rows.length === 0,
      });
    }
    for (const item of group.items) {
      const itemIndex = item.disabled ? null : itemValues.length;
      if (itemIndex !== null) {
        itemValues.push(item.value);
        rowIndexByItemIndex.push(rows.length);
      }
      rows.push({ kind: "item", key: `${group.value}:${item.value}`, item, itemIndex });
    }
  }
  return { rows, itemValues, rowIndexByItemIndex };
}

/** The enabled item Enter should run for a highlight, whether or not its row is mounted. */
export function findHighlightedCommandPaletteItem(
  groups: ReadonlyArray<CommandPaletteGroup>,
  highlightedItemValue: string | null,
): CommandPaletteActionItem | CommandPaletteSubmenuItem | null {
  if (highlightedItemValue === null) return null;
  for (const group of groups) {
    for (const item of group.items) {
      if (item.value === highlightedItemValue && !item.disabled) return item;
    }
  }
  return null;
}

export function enumerateCommandPaletteItems(
  items: ReadonlyArray<CommandPaletteActionItem>,
): CommandPaletteActionItem[] {
  return items.map((item, index) => {
    const shortcutCommand = THREAD_JUMP_KEYBINDING_COMMANDS[index];
    if (shortcutCommand) return { ...item, shortcutCommand };

    const { shortcutCommand: _shortcutCommand, ...itemWithoutShortcut } = item;
    return itemWithoutShortcut;
  });
}

export type CommandPaletteMode = "root" | "root-browse" | "submenu" | "submenu-browse";

// A project as the palette shows it. `displayName` is the grouped label (for
// example "owner/repo" when projects are merged across machines). Keep `title`
// as the real project title: the automatic project icon is derived from it, and
// every other surface uses the real title, so overriding it desyncs the icon.
export type CommandPaletteProject = Project & { readonly displayName: string };

export function buildCommandPaletteProjectMetadata(input: {
  readonly projects: ReadonlyArray<Pick<Project, "environmentId" | "title" | "workspaceRoot">>;
  readonly locationByEnvironmentId: ReadonlyMap<EnvironmentId, { readonly label: string }>;
}) {
  const searchTerms: string[] = [];
  const environmentLabels = new Set<string>();

  for (const project of input.projects) {
    const label = input.locationByEnvironmentId.get(project.environmentId)?.label ?? "Remote";
    searchTerms.push(
      project.title,
      ...(project.workspaceRoot !== null ? [project.workspaceRoot] : []),
      label,
    );
    environmentLabels.add(label);
  }

  return { searchTerms, environmentLabels: [...environmentLabels] };
}

export function buildProjectActionItems(input: {
  projects: ReadonlyArray<CommandPaletteProject>;
  valuePrefix: string;
  icon: (project: CommandPaletteProject) => ReactNode;
  runProject: (project: CommandPaletteProject) => Promise<void>;
  searchTerms?: (project: CommandPaletteProject) => ReadonlyArray<string>;
  renderDescription?: (project: CommandPaletteProject) => ReactNode;
  shortcutCommand?: KeybindingCommand;
}): CommandPaletteActionItem[] {
  return input.projects.map((project) => ({
    kind: "action",
    value: `${input.valuePrefix}:${project.environmentId}:${project.id}`,
    searchTerms: [
      project.displayName,
      project.title,
      ...(project.workspaceRoot !== null ? [project.workspaceRoot] : []),
      ...(input.searchTerms?.(project) ?? []),
    ],
    title: project.displayName,
    description: input.renderDescription?.(project) ?? project.workspaceRoot ?? "No folder",
    icon: input.icon(project),
    ...(input.shortcutCommand !== undefined ? { shortcutCommand: input.shortcutCommand } : {}),
    run: async () => {
      await input.runProject(project);
    },
  }));
}

export type BuildThreadActionItemsThread = Pick<
  SidebarThreadSummary,
  | "archivedAt"
  | "branch"
  | "createdAt"
  | "environmentId"
  | "id"
  | "modelSelection"
  | "projectId"
  | "runtime"
  | "title"
  | "worktreePath"
> & {
  pullRequests?: SidebarThreadSummary["pullRequests"];
  updatedAt: string;
  latestUserMessageAt?: string | null;
  /** The raw shell; an advisor child (purpose "advisor") is never listed. */
  source?: { readonly purpose?: string | null | undefined } | undefined;
};

export function buildThreadActionItems<TThread extends BuildThreadActionItemsThread>(input: {
  threads: ReadonlyArray<TThread>;
  activeThreadId?: Thread["id"];
  projectTitleById: ReadonlyMap<Project["id"], string>;
  sortOrder: SidebarThreadSortOrder;
  icon: ReactNode;
  /** Optional content rendered inline before the title text per-thread. */
  renderLeadingContent?: (thread: TThread) => ReactNode;
  /** Optional content rendered inline after the title text per-thread. */
  renderTrailingContent?: (thread: TThread) => ReactNode;
  /** Optional rich description (e.g. favicon + workspace icons). Falls back to text. */
  renderDescription?: (thread: TThread, meta: { projectTitle: string | undefined }) => ReactNode;
  getContentMatch?: (thread: TThread) => CommandPaletteThreadContentMatch | undefined;
  runThread: (thread: Pick<SidebarThreadSummary, "environmentId" | "id">) => Promise<void>;
  limit?: number;
}): CommandPaletteActionItem[] {
  const sortedThreads = sortThreads(
    input.threads.filter(
      (thread) => thread.archivedAt === null && thread.source?.purpose !== "advisor",
    ),
    input.sortOrder,
  );
  const visibleThreads =
    input.limit === undefined ? sortedThreads : sortedThreads.slice(0, input.limit);

  return visibleThreads.map((thread) => {
    const projectTitle = input.projectTitleById.get(thread.projectId);
    const descriptionParts: string[] = [];

    if (projectTitle) {
      descriptionParts.push(projectTitle);
    }
    if (thread.branch) {
      descriptionParts.push(`#${thread.branch}`);
    }
    if (thread.id === input.activeThreadId) {
      descriptionParts.push("Current thread");
    }

    const leadingContent = input.renderLeadingContent?.(thread);
    const trailingContent = input.renderTrailingContent?.(thread);
    const contentMatch = input.getContentMatch?.(thread);
    const description = input.renderDescription
      ? input.renderDescription(thread, { projectTitle })
      : descriptionParts.join(` · `);

    return Object.assign(
      {
        kind: "action" as const,
        value: `thread:${thread.id}`,
        searchTerms: [
          thread.title,
          ...threadPullRequestSearchTerms(thread),
          projectTitle ?? ``,
          thread.branch ?? ``,
          contentMatch?.snippet ?? ``,
          // Last so pasted IDs never outrank title matches for shared substrings.
          thread.id,
        ],
        title: thread.title,
        description,
        timestamp: formatRelativeTimeLabel(
          thread.latestUserMessageAt ?? thread.updatedAt ?? thread.createdAt,
        ),
        searchRecency: getThreadSortTimestamp(thread, "updated_at"),
        icon: input.icon,
      },
      leadingContent ? { titleLeadingContent: leadingContent } : {},
      trailingContent ? { titleTrailingContent: trailingContent } : {},
      contentMatch ? { threadContentMatch: contentMatch } : {},
      {
        run: async () => {
          await input.runThread(thread);
        },
      },
    );
  });
}

function rankSearchFieldMatch(
  field: string,
  normalizedQuery: string,
  queryTokens: ReadonlyArray<string>,
): number {
  const normalizedField = normalizeSearchText(field);
  if (
    normalizedField.length === 0 ||
    !queryTokens.every((token) => normalizedField.includes(token))
  ) {
    return Number.NEGATIVE_INFINITY;
  }
  if (normalizedField === normalizedQuery) {
    return 3;
  }
  if (normalizedField.startsWith(normalizedQuery)) {
    return 2;
  }
  if (normalizedField.includes(normalizedQuery)) {
    return 1;
  }
  return 0;
}

function rankCommandPaletteItemMatch(
  item: CommandPaletteActionItem | CommandPaletteSubmenuItem,
  normalizedQuery: string,
  queryTokens: ReadonlyArray<string>,
): number {
  const terms = item.searchTerms.filter((term) => term.length > 0);
  if (terms.length === 0) {
    return 0;
  }

  for (const [index, field] of terms.entries()) {
    const fieldRank = rankSearchFieldMatch(field, normalizedQuery, queryTokens);
    if (fieldRank !== Number.NEGATIVE_INFINITY) {
      if (index === 0 && item.searchRecency !== undefined) {
        // All non-exact thread title matches share a tier so recency breaks the tie.
        return 1_000 + Number(fieldRank === 3);
      }
      return 1_000 - index * 100 + fieldRank;
    }
  }

  return 0;
}

export function filterCommandPaletteGroups(input: {
  activeGroups: ReadonlyArray<CommandPaletteGroup>;
  query: string;
  isInSubmenu: boolean;
  projectSearchItems: ReadonlyArray<CommandPaletteActionItem>;
  settingsSearchItems?: ReadonlyArray<CommandPaletteActionItem>;
  settingsSearchPreFiltered?: boolean;
  threadSearchItems: ReadonlyArray<CommandPaletteActionItem>;
}): CommandPaletteGroup[] {
  const isActionsFilter = input.query.startsWith(">");
  const searchQuery = isActionsFilter ? input.query.slice(1) : input.query;
  const normalizedQuery = normalizeSearchText(searchQuery);

  if (normalizedQuery.length === 0) {
    if (isActionsFilter) {
      return input.activeGroups.filter((group) => group.value === "actions");
    }
    return [...input.activeGroups];
  }
  const queryTokens = normalizedQuery.split(" ");

  let baseGroups = [...input.activeGroups];
  if (isActionsFilter) {
    baseGroups = baseGroups.filter((group) => group.value === "actions");
  } else if (!input.isInSubmenu) {
    // Typed queries list projects once, in the "projects-search" group below.
    baseGroups = baseGroups.filter(
      (group) => group.value !== "recent-threads" && group.value !== "projects",
    );
  }

  const searchableGroups = [...baseGroups];
  if (!input.isInSubmenu && !isActionsFilter) {
    if (input.projectSearchItems.length > 0) {
      searchableGroups.push({
        value: "projects-search",
        label: "Projects",
        items: input.projectSearchItems,
      });
    }
    if (input.settingsSearchItems && input.settingsSearchItems.length > 0) {
      searchableGroups.push({
        value: "settings-search",
        label: "Settings",
        items: input.settingsSearchItems,
      });
    }
    if (input.threadSearchItems.length > 0) {
      searchableGroups.push({
        value: "threads-search",
        label: "Threads",
        items: input.threadSearchItems,
      });
    }
  }

  return searchableGroups.flatMap((group) => {
    if (group.value === "settings-search" && input.settingsSearchPreFiltered) {
      const items = group.items
        .map((item, index) => ({ item, index }))
        .toSorted(
          (left, right) =>
            Number(left.item.secondary ?? false) - Number(right.item.secondary ?? false) ||
            left.index - right.index,
        )
        .map((entry) => entry.item);

      if (items.length === 0) {
        return [];
      }

      return [{ value: group.value, label: group.label, items }];
    }

    const items = Arr.filterMap(group.items, (item, index) => {
      const haystack = normalizeSearchText(item.searchTerms.join(" "));
      if (!queryTokens.every((token) => haystack.includes(token))) {
        if (item.meaningRank === undefined) return Result.failVoid;
        return Result.succeed({ item, index, rank: item.meaningRank });
      }

      return Result.succeed({
        item,
        index,
        rank: rankCommandPaletteItemMatch(item, normalizedQuery, queryTokens),
      });
    })
      .toSorted(
        (left, right) =>
          Number(left.item.secondary ?? false) - Number(right.item.secondary ?? false) ||
          right.rank - left.rank ||
          // Meaning matches keep the order they were ranked in (server order for content).
          (left.item.meaningRank !== undefined && right.item.meaningRank !== undefined
            ? 0
            : (right.item.searchRecency ?? 0) - (left.item.searchRecency ?? 0)) ||
          left.index - right.index,
      )
      .map((entry) => entry.item);

    if (items.length === 0) {
      return [];
    }

    return [{ value: group.value, label: group.label, items }];
  });
}

export function getCommandPaletteMode(input: {
  currentView: CommandPaletteView | null;
  isBrowsing: boolean;
}): CommandPaletteMode {
  if (input.currentView) {
    return input.isBrowsing ? "submenu-browse" : "submenu";
  }
  return input.isBrowsing ? "root-browse" : "root";
}

/**
 * Root Projects order: the current project, then projects by their latest thread
 * activity (newest first), then the rest in their incoming (sidebar) order.
 */
export function orderProjectsForPalette<T>(input: {
  items: ReadonlyArray<T>;
  keyOf: (item: T) => string;
  contextualKey: string | null;
  latestActivityByKey: ReadonlyMap<string, number>;
}): T[] {
  const activityOf = (item: T): number | null => {
    const timestamp = input.latestActivityByKey.get(input.keyOf(item));
    return timestamp !== undefined && Number.isFinite(timestamp) ? timestamp : null;
  };
  return input.items
    .map((item, index) => ({
      item,
      index,
      isContextual: input.contextualKey !== null && input.keyOf(item) === input.contextualKey,
      activity: activityOf(item),
    }))
    .toSorted(
      (left, right) =>
        Number(right.isContextual) - Number(left.isContextual) ||
        Number(right.activity !== null) - Number(left.activity !== null) ||
        (right.activity ?? 0) - (left.activity ?? 0) ||
        left.index - right.index,
    )
    .map((entry) => entry.item);
}

/** Latest thread activity per `${environmentId}:${projectId}`, ignoring archived threads. */
export function latestThreadActivityByProjectKey(
  threads: ReadonlyArray<
    ThreadSortInput & Pick<SidebarThreadSummary, "archivedAt" | "environmentId" | "projectId">
  >,
): Map<string, number> {
  const latest = new Map<string, number>();
  for (const thread of threads) {
    if (thread.archivedAt !== null) continue;
    const timestamp = getThreadSortTimestamp(thread, "updated_at");
    if (!Number.isFinite(timestamp)) continue;
    const key = `${thread.environmentId}:${thread.projectId}`;
    latest.set(key, Math.max(latest.get(key) ?? Number.NEGATIVE_INFINITY, timestamp));
  }
  return latest;
}

type CommandPaletteProjectRef = Pick<Project, "environmentId" | "id">;
const projectKeyOf = (project: CommandPaletteProjectRef) =>
  `${project.environmentId}:${project.id}`;

/**
 * Orders the project search items (one per entry of `projects`, same order) for the
 * root Projects group. A grouped project counts the threads of every member project.
 */
export function buildRootProjectItems(input: {
  projects: ReadonlyArray<CommandPaletteProjectRef>;
  items: ReadonlyArray<CommandPaletteActionItem>;
  groupByKey: ReadonlyMap<
    string,
    { readonly memberProjects: ReadonlyArray<CommandPaletteProjectRef> }
  >;
  contextualProject: CommandPaletteProjectRef | null;
  threads: Parameters<typeof latestThreadActivityByProjectKey>[0];
}): CommandPaletteActionItem[] {
  const activityByProjectKey = latestThreadActivityByProjectKey(input.threads);
  const latestActivityByKey = new Map<string, number>();
  for (const project of input.projects) {
    const key = projectKeyOf(project);
    const members = input.groupByKey.get(key)?.memberProjects ?? [project];
    const timestamps = members.flatMap((member) => {
      const timestamp = activityByProjectKey.get(projectKeyOf(member));
      return timestamp === undefined ? [] : [timestamp];
    });
    if (timestamps.length > 0) latestActivityByKey.set(key, Math.max(...timestamps));
  }
  const entries = input.projects.flatMap((project, index) => {
    const item = input.items[index];
    return item ? [{ key: projectKeyOf(project), item }] : [];
  });
  return orderProjectsForPalette({
    items: entries,
    keyOf: (entry) => entry.key,
    contextualKey: input.contextualProject ? projectKeyOf(input.contextualProject) : null,
    latestActivityByKey,
  }).map((entry) => entry.item);
}

export function buildRootGroups(input: {
  projectItems: ReadonlyArray<CommandPaletteActionItem>;
  actionItems: ReadonlyArray<CommandPaletteActionItem | CommandPaletteSubmenuItem>;
  recentThreadItems: ReadonlyArray<CommandPaletteActionItem>;
  /** Persi's own entry, apart from projects. */
  assistantItems?: ReadonlyArray<CommandPaletteActionItem> | undefined;
}): CommandPaletteGroup[] {
  const groups: CommandPaletteGroup[] = [];
  if (input.projectItems.length > 0) {
    groups.push({
      value: "projects",
      label: "Projects",
      items: input.projectItems.slice(0, RECENT_PROJECT_LIMIT),
    });
  }
  if (input.actionItems.length > 0) {
    groups.push({ value: "actions", label: "Actions", items: input.actionItems });
  }
  if (input.assistantItems && input.assistantItems.length > 0) {
    groups.push({ value: "assistant", label: "Persi", items: input.assistantItems });
  }
  if (input.recentThreadItems.length > 0) {
    groups.push({
      value: "recent-threads",
      label: "Recent Threads",
      items: input.recentThreadItems,
    });
  }
  return groups;
}

export function getCommandPaletteInputPlaceholder(mode: CommandPaletteMode): string {
  switch (mode) {
    case "root":
      return "Search commands, projects, and threads...";
    case "root-browse":
      return "Enter project path (e.g. ~/projects/my-app)";
    case "submenu":
      return "Search...";
    case "submenu-browse":
      return "Enter path (e.g. ~/projects/my-app)";
  }
}

/**
 * The add-project box starts at "~/" (or the base directory); typing a full path after it
 * yields "~/~/code" or "~//Users/me". Keep the path the user started over with.
 */
export function collapseRestartedBrowsePath(query: string): string {
  const home = query.lastIndexOf("/~/");
  const root = Math.max(...[...query.matchAll(/(?<!:)\/\//g)].map((match) => match.index), -1);
  const drive = /[\\/]([A-Za-z]:[\\/])/.exec(query.slice(1));
  const restarts = [
    home >= 0 ? home + 1 : -1,
    root >= 0 ? root + 1 : -1,
    drive ? drive.index + 2 : -1,
  ];
  const start = Math.max(...restarts);
  return start > 0 ? query.slice(start) : query;
}
