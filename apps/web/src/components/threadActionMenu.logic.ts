import { THREAD_LIFECYCLE_LABELS } from "@specweave-studio/shared/threadLifecycleLabels";
import type { ContextMenuItem, HandoffModeSnapshot, ProjectId } from "@specweave-studio/contracts";
import type { SnoozePreset } from "@specweave-studio/client-runtime/state/thread-settled";
import { paneWords } from "../studio/assistantTerms";

/**
 * Ids for the per-thread action menu. Snooze presets are dispatched as
 * `snooze:<presetId>` so the union stays closed while the preset list
 * remains data-driven.
 */
export type ThreadActionMenuId =
  | "new-thread-on-branch"
  | "filter-by-project"
  | "open-project-window"
  | "project-settings"
  | "chat-settings"
  | "pin"
  | "unpin"
  | "settle"
  | "unsettle"
  | "auto-settle"
  | "auto-settle:enabled"
  | "auto-settle:disabled"
  | "snooze"
  | `snooze:${string}`
  | "unsnooze"
  | "rename"
  | "regenerate-title"
  | "mark-unread"
  | "copy"
  | "copy-path"
  | "copy-branch"
  | "copy-thread-id"
  | "move-to-project"
  | "handoff-mode:inherit"
  | "handoff-mode:on"
  | "handoff-mode:off"
  | "handoff-mode"
  | "continue-personal"
  | "hand-off"
  | "switch-model"
  | "adversarial-review"
  | "archive"
  | "delete";

export type DraftActionMenuId =
  | "copy"
  | "copy-path"
  | "copy-branch"
  | "open-project-window"
  | "project-settings"
  | "chat-settings"
  | "discard";

/** A chat without a project has its own small settings in place of a project's. */
const CHAT_SETTINGS_ITEM = {
  id: "chat-settings" as const,
  label: "Chat settings",
  icon: "settings",
};

/** Right-click menu for an unsent draft row in the sidebar. */
export function buildDraftActionMenuItems(options: {
  readonly hasPath: boolean;
  readonly hasBranch: boolean;
  readonly hasProject: boolean;
  /** True where the desktop shell can open a project in its own window. */
  readonly canOpenProjectWindow: boolean;
  /** A draft chat without a project: it has Chat settings, never a project's. */
  readonly isChat?: boolean;
}): ReadonlyArray<ContextMenuItem<DraftActionMenuId>> {
  const project = options.hasProject && options.isChat !== true;
  return [
    {
      id: "copy",
      label: "Copy",
      icon: "copy",
      disabled: !options.hasPath && !options.hasBranch,
      children: [
        ...(options.hasPath ? [{ id: "copy-path" as const, label: "Path", icon: "folder" }] : []),
        ...(options.hasBranch
          ? [{ id: "copy-branch" as const, label: "Branch", icon: "git-branch" }]
          : []),
      ],
    },
    ...(project && options.canOpenProjectWindow
      ? [
          {
            id: "open-project-window" as const,
            label: "Open project in new window",
            icon: "app-window",
          },
        ]
      : []),
    ...(project
      ? [{ id: "project-settings" as const, label: "Project settings", icon: "settings" }]
      : []),
    ...(options.isChat === true ? [CHAT_SETTINGS_ITEM] : []),
    {
      id: "discard",
      label: "Discard draft",
      icon: "trash",
      destructive: true,
      separatorBefore: true,
    },
  ];
}

/** What a thread's "Keep ready to move" Default resolves to, and which setting decides it. */
export interface ThreadHandoffInherited {
  readonly mode: "on" | "off";
  readonly from: "project" | "settings";
}

/** The value Default takes for a thread in this project: the project's own setting, else the app's. */
export function threadHandoffInherited(
  snapshot: HandoffModeSnapshot | null,
  projectId: ProjectId,
): ThreadHandoffInherited | undefined {
  if (!snapshot) return undefined;
  const project = snapshot.projectModes[projectId];
  return project !== undefined
    ? { mode: project, from: "project" }
    : { mode: snapshot.config.defaultMode, from: "settings" };
}

/** Adds what Default resolves to onto a thread's handoff menu state. */
export function withInheritedHandoff(
  handoff: ThreadActionMenuState["handoff"],
  inherited: ThreadHandoffInherited | undefined,
): ThreadActionMenuState["handoff"] {
  return handoff && inherited ? { ...handoff, inherited } : handoff;
}

/** "Default (On, from project)", or the plain words when the source is unknown. */
export function threadHandoffDefaultLabel(
  handoff: NonNullable<ThreadActionMenuState["handoff"]>,
): string {
  const inherited =
    handoff.inherited ??
    (handoff.mode === "inherit" ? { mode: handoff.effective, from: null } : null);
  if (!inherited) return "Default (project or app setting)";
  const value = inherited.mode === "on" ? "On" : "Off";
  return inherited.from === null
    ? `Default (${value})`
    : `Default (${value}, from ${inherited.from === "project" ? "project" : "settings"})`;
}

export interface ThreadActionMenuState {
  readonly canOperate: boolean;
  readonly branch: string | null;
  /**
   * Project scoping for the thread list. Null on surfaces with no scoped
   * list behind the menu (the chat header), where the item must not show.
   */
  readonly projectFilter: {
    readonly label: string;
    /** True when the list is already scoped to this thread's project. */
    readonly isActive: boolean;
  } | null;
  readonly isPinned: boolean;
  /**
   * True for a chat in a machine's "No project" folder. A chat is not a project's
   * thread: it is never resolved, only archived or moved into a project.
   */
  readonly isChat?: boolean;
  /**
   * Personal conversations have their own continuation flow, separate from project moves.
   */
  readonly isPersonal?: boolean;
  readonly isSettled: boolean;
  /** False while the user has turned automatic settlement off for this thread. */
  readonly autoSettleEnabled: boolean;
  readonly isSnoozed: boolean;
  readonly canSnoozeNow: boolean;
  readonly isRegeneratingTitle: boolean;
  /**
   * True for a thread its coordinator names (a delegated task, worker or
   * subagent): rename and regenerate stay out of the menu.
   */
  readonly titleLocked?: boolean;
  /** A thread heading's own menu: it renames any thread, so Rename stays on a locked title. */
  readonly renameFromHeading?: boolean;
  /** A list row has no title editor of its own: Rename stays with the open thread's heading. */
  readonly renameUnavailable?: boolean;
  /** Archive rejects a thread with an attached provider, so disable it here rather than let the action fail. */
  readonly isRunning: boolean;
  /**
   * True where the desktop shell can open a project in its own window. False
   * in the browser and on older desktop builds, where the item must not show.
   */
  readonly canOpenProjectWindow: boolean;
  /**
   * Why this thread cannot move to another project (a coordinator, a provider's
   * own subagent, a thread that already moved), or null when it can.
   * Undefined on surfaces that do not offer the move.
   */
  readonly moveToProjectBlockedReason?: string | null | undefined;
  /**
   * The thread's "Keep ready to move" setting and what it resolves to;
   * undefined where the server has no handoff mode. `continued` disables
   * "Move thread…" and "Switch model and continue…". `inherited`
   * is what Default resolves to and where that value comes from.
   */
  readonly handoff?:
    | {
        readonly mode: "inherit" | "on" | "off";
        readonly effective: "on" | "off";
        readonly continued: boolean;
        readonly inherited?: ThreadHandoffInherited | undefined;
      }
    | undefined;
  readonly supports: {
    readonly settlement: boolean;
    /** Server understands thread.auto-settle.set. */
    readonly autoSettleOptOut: boolean;
    readonly snooze: boolean;
    readonly pinning: boolean;
    readonly titleRegeneration: boolean;
    /** Server understands thread.move-to-project. */
    readonly projectMove?: boolean;
  };
  readonly snoozePresets: ReadonlyArray<SnoozePreset>;
}

/** The thread action that asks a different model family to review the thread's work. */
export const ADVERSARIAL_REVIEW_LABEL = "Adversarial review";
export const ADVERSARIAL_REVIEW_DESCRIPTION =
  "Have a different model family review this thread's work";

/** Local navigation, read markers, and copying remain available to read-only clients. */
export function threadActionRequiresOperate(action: ThreadActionMenuId): boolean {
  return ![
    "new-thread-on-branch",
    "open-project-window",
    "project-settings",
    "chat-settings",
    "mark-unread",
    "copy",
    "copy-path",
    "copy-branch",
    "copy-thread-id",
  ].includes(action);
}

/**
 * Single source for the per-thread action menu: the sidebar row's right-click
 * menu and the chat header menu share labels, ordering, and capability gating.
 * Each surface supplies state for the actions it supports.
 */
export function buildThreadActionMenuItems(
  state: ThreadActionMenuState,
): ReadonlyArray<ContextMenuItem<ThreadActionMenuId>> {
  const offersRename =
    state.renameUnavailable !== true && (!state.titleLocked || state.renameFromHeading === true);
  const say = paneWords(state.isPersonal);
  const offersProjectMove =
    !state.isPersonal &&
    state.supports.projectMove === true &&
    state.moveToProjectBlockedReason !== undefined;
  const offersRegenerate = state.supports.titleRegeneration && !state.titleLocked;
  const handoff = state.isPersonal ? undefined : state.handoff;
  const items: ReadonlyArray<ContextMenuItem<ThreadActionMenuId>> = [
    ...(state.branch
      ? [
          {
            id: "new-thread-on-branch" as const,
            label: say(`New thread on ${state.branch}`),
            icon: "message-square-plus",
          },
        ]
      : []),
    ...(state.supports.pinning
      ? [
          state.isPinned
            ? { id: "unpin" as const, label: say("Unpin thread"), icon: "pin-off" }
            : { id: "pin" as const, label: say("Pin thread"), icon: "pin" },
        ]
      : []),
    // Both lifecycle actions stay available on pinned threads: settling
    // clears the pin ("done" beats "keep on top"), and snoozing hides the
    // card until wake with the pin intact.
    ...(state.supports.settlement && !state.isChat
      ? [
          state.isSettled
            ? {
                id: "unsettle" as const,
                label: say(THREAD_LIFECYCLE_LABELS.reopenThread),
                icon: "circle-check",
              }
            : {
                id: "settle" as const,
                label: say(THREAD_LIFECYCLE_LABELS.resolveThread),
                icon: "circle-check",
              },
        ]
      : []),
    ...(state.supports.snooze
      ? [
          state.isSnoozed
            ? { id: "unsnooze" as const, label: say("Wake thread"), icon: "clock" }
            : {
                id: "snooze" as const,
                label: "Snooze",
                icon: "clock",
                disabled: !state.canSnoozeNow,
                children: [
                  ...state.snoozePresets.map((preset) => ({
                    id: `snooze:${preset.id}` as const,
                    label: `${preset.label} (${preset.whenLabel})`,
                  })),
                  { id: "snooze:custom" as const, label: "Custom…", separatorBefore: true },
                ],
              },
        ]
      : []),
    ...(offersRename
      ? [
          {
            id: "rename" as const,
            label: say("Rename thread"),
            icon: "pencil",
            separatorBefore: true,
          },
        ]
      : []),
    ...(offersRegenerate
      ? [
          {
            id: "regenerate-title" as const,
            label: state.isRegeneratingTitle ? "Regenerating…" : "Regenerate title",
            icon: "refresh-cw",
            disabled: state.isRegeneratingTitle,
            // Without Rename it opens the title group.
            ...(offersRename ? {} : { separatorBefore: true }),
          },
        ]
      : []),
    {
      id: "mark-unread",
      label: "Mark unread",
      icon: "mail-open",
      ...(offersRename || offersRegenerate ? {} : { separatorBefore: true }),
    },
    ...(state.projectFilter
      ? [
          {
            id: "filter-by-project" as const,
            label: state.projectFilter.isActive
              ? "Show all projects"
              : `Filter by ${state.projectFilter.label}`,
            icon: "folder-tree",
          },
        ]
      : []),
    // A submenu with the current option checked, not a one-shot action:
    // this is a setting, and it sits with the other per-thread settings
    // rather than the lifecycle verbs above. Disabled keeps long-running
    // threads out of the settled shelf no matter how quiet they get.
    ...(state.supports.autoSettleOptOut && !state.isChat
      ? [
          {
            id: "auto-settle" as const,
            label: THREAD_LIFECYCLE_LABELS.autoResolve,
            icon: "timer",
            children: [
              {
                id: "auto-settle:enabled" as const,
                label: "Enabled",
                checked: state.autoSettleEnabled,
              },
              {
                id: "auto-settle:disabled" as const,
                label: "Disabled",
                checked: !state.autoSettleEnabled,
              },
            ],
          },
        ]
      : []),
    {
      id: "copy",
      label: "Copy",
      icon: "copy",
      separatorBefore: true,
      children: [
        { id: "copy-path", label: "Path", icon: "folder" },
        ...(state.branch
          ? [{ id: "copy-branch" as const, label: "Branch", icon: "git-branch" }]
          : []),
        { id: "copy-thread-id", label: say("Thread ID"), icon: "hash" },
      ],
    },
    // A chat has no project: no project window and no project settings, only its own.
    ...(state.canOpenProjectWindow && !state.isChat
      ? [
          {
            id: "open-project-window" as const,
            label: "Open project in new window",
            icon: "app-window",
          },
        ]
      : []),
    state.isChat
      ? CHAT_SETTINGS_ITEM
      : { id: "project-settings" as const, label: "Project settings", icon: "settings" },
    // Archive removes the thread from the sidebar while keeping its
    // conversation under Settings > Projects > Archive — distinct from Settle
    // (stays visible in the Settled shelf) and Delete (clears history for
    // good), so it sits beside Delete without borrowing its destructive
    // styling.
    ...(offersProjectMove
      ? [
          {
            id: "move-to-project" as const,
            label: state.isChat ? "Move to project…" : "Move to another project…",
            icon: "folder-input",
            separatorBefore: true,
            disabled: state.moveToProjectBlockedReason !== null,
          },
        ]
      : []),
    ...(state.isPersonal
      ? [
          {
            id: "continue-personal" as const,
            label: "Continue on…",
            icon: "laptop",
            separatorBefore: true,
          },
        ]
      : []),
    ...(handoff
      ? [
          {
            id: "hand-off" as const,
            label: "Move thread…",
            icon: "laptop",
            separatorBefore: true,
            disabled: handoff.continued,
          },
          {
            id: "switch-model" as const,
            label: "Switch model and continue…",
            icon: "refresh-cw",
            disabled: handoff.continued,
          },
          {
            id: "handoff-mode" as const,
            label: "Keep ready to move",
            icon: "arrow-right-left",
            children: [
              {
                id: "handoff-mode:inherit" as const,
                label: threadHandoffDefaultLabel(handoff),
                checked: handoff.mode === "inherit",
              },
              { id: "handoff-mode:on" as const, label: "On", checked: handoff.mode === "on" },
              {
                id: "handoff-mode:off" as const,
                label: "Off",
                checked: handoff.mode === "off",
              },
            ],
          },
        ]
      : []),
    // A chat has no feature work to review. The server picks the reviewer and
    // refuses the author's model family.
    ...(!state.isChat
      ? [
          {
            id: "adversarial-review" as const,
            label: ADVERSARIAL_REVIEW_LABEL,
            icon: "shield-check",
            ...(handoff ? {} : { separatorBefore: true }),
          },
        ]
      : []),
    {
      id: "archive",
      label: state.isChat ? "Archive chat" : say("Archive thread"),
      icon: "archive",
      disabled: state.isRunning,
      separatorBefore: !offersProjectMove,
    },
    {
      id: "delete",
      label: "Delete",
      destructive: true,
      icon: "trash",
    },
  ];
  return state.canOperate
    ? items
    : items.map((item) =>
        threadActionRequiresOperate(item.id)
          ? {
              ...item,
              disabled: true,
              ...(item.children
                ? { children: item.children.map((child) => ({ ...child, disabled: true })) }
                : {}),
            }
          : item,
      );
}
