import { useTx } from "../../../i18n";
import { needsYouLabel } from "@specweave-studio/client-runtime/state/projectAttention";
import { useProjectReturnSearch } from "../../../studio/projectReturnNavigation";
import { assistantReturnSearch } from "../assistantEntries";
/**
 * The sidebar's Projects list: pinned projects, a divider, then the rest. A
 * project is dragged to a new place the way a Finder sidebar item is: it lifts
 * under the pointer, an insertion line shows where it lands, the list scrolls
 * near its edges and the row settles into place. Dropping it across the
 * divider pins or unpins it. Option+Command+Up/Down (Ctrl+Alt elsewhere) and
 * the row menu move it one place without a pointer.
 */
import {
  DndContext,
  DragOverlay,
  MouseSensor,
  TouchSensor,
  useDraggable,
  useSensor,
  useSensors,
  type DragEndEvent,
  type DragMoveEvent,
  type DragStartEvent,
  type DropAnimation,
} from "@dnd-kit/core";
import {
  PERSONAL_ASSISTANT_DESCRIPTION,
  PERSONAL_ASSISTANT_LABEL,
  type EnvironmentId,
  type ProjectId,
  type ProjectOrigin,
  projectDisplayTitle,
} from "@specweave-studio/contracts";
import { Link, useNavigate } from "@tanstack/react-router";
import {
  ArchiveIcon,
  ArrowDownIcon,
  ArrowRightLeftIcon,
  ArrowUpIcon,
  BellIcon,
  BellOffIcon,
  BotIcon,
  BotOffIcon,
  Link2Icon,
  Link2OffIcon,
  MonitorDownIcon,
  MessageCircleQuestionIcon,
  MoreHorizontalIcon,
  PaletteIcon,
  PencilIcon,
  PinIcon,
  PinOffIcon,
  Share2Icon,
} from "lucide-react";
import {
  lazy,
  Suspense,
  useCallback,
  useEffect,
  useId,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type FocusEvent,
  type KeyboardEvent,
  type ReactNode,
} from "react";

import { isMacPlatform } from "~/lib/utils";
import { createSidebarListMotion } from "../../Sidebar.motion";
import { ProjectFavicon } from "../../ProjectFavicon";
import {
  Menu,
  MenuItem,
  MenuPopup,
  MenuRadioGroup,
  MenuRadioItem,
  MenuRadioItemIndicator,
  MenuSeparator,
  MenuShortcut,
  MenuSub,
  MenuSubPopup,
  MenuSubTrigger,
  MenuTrigger,
} from "../../ui/menu";
import {
  PROJECT_NOTIFICATION_LEVEL_COPY,
  PROJECT_NOTIFICATION_LEVELS,
  projectShowsWaitingCount,
  type ProjectNotificationLevel,
} from "@specweave-studio/shared/projectNotifications";
import {
  hasNoCopyHere,
  remoteOnlyMachines,
  type SidebarProjectGroupMember,
  type SidebarProjectSnapshot,
} from "../../../sidebarProjectGrouping";
import { usePrimaryEnvironmentId } from "../../../state/environments";
import { addToMachineRoute } from "../../../studio/addToMachine";
import { useMachineIdentities } from "../../../studio/machineIdentity";
import { coordinatorMachineKey } from "../../../studio/projectCoordinatorMachine";
import { useMachineNicknames } from "../../../studio/machineNickname";
import { copyRolesSummary } from "../../../studio/projectDomain";
import { sharedProjectBadge } from "../../../studio/linkedMachines";
import type { ArrangedProjects, ProjectDropTarget } from "../../../studio/projectOrder";
import { isScratchMember, type ScratchRootLookup } from "../../../studio/projectListVisibility";
import { Tip } from "./Tip";
import { useRetiredMachineRecords } from "../../settings/useReplacedMachineRecords";
import { requestProjectSettings } from "../../../studio/projectSettingsRequests";
import type { ProjectNameCheck } from "../../../studio/projectRename";
import {
  copyActivityKey,
  copyActivityText,
  overallFraction,
  registerCopyNavigator,
  requestCopyReview,
  useCopyActivities,
  useKeyedCopyActivity,
  withoutMovingDestinations,
  type CopyActivity,
} from "../../../studio/folderCopyActivity";

// Loaded on first use: Add to this machine is rare, and the sidebar loads with every window.
const AddToMachineDialog = lazy(() =>
  import("../../chat/AddToMachineDialog").then((module) => ({
    default: module.AddToMachineDialog,
  })),
);
const DraftFolderCopy = lazy(() =>
  import("../../chat/DraftFolderCopy").then((module) => ({ default: module.DraftFolderCopy })),
);

// Environments without matchMedia (tests, some embeds) get no motion at all.
const canAnimate = () => typeof window !== "undefined" && typeof window.matchMedia === "function";
const prefersReducedMotion = () =>
  !canAnimate() || window.matchMedia("(prefers-reduced-motion: reduce)").matches;

// A slight overshoot, like an AppKit item settling into its slot.
const SETTLE: DropAnimation = { duration: 280, easing: "cubic-bezier(0.32, 1.36, 0.6, 1)" };

const isMac = () => typeof navigator !== "undefined" && isMacPlatform(navigator.platform);
const MOVE_SHORTCUT = { up: isMac() ? "⌥⌘↑" : "Ctrl+Alt+↑", down: isMac() ? "⌥⌘↓" : "Ctrl+Alt+↓" };

/** The step a keydown asks for: Option+Command+arrow on a Mac, Ctrl+Alt+arrow elsewhere. */
export function projectMoveKey(event: {
  key: string;
  altKey: boolean;
  metaKey: boolean;
  ctrlKey: boolean;
  shiftKey: boolean;
}): "up" | "down" | null {
  if (!event.altKey || event.shiftKey) return null;
  if (isMac() ? !event.metaKey || event.ctrlKey : !event.ctrlKey || event.metaKey) return null;
  return event.key === "ArrowUp" ? "up" : event.key === "ArrowDown" ? "down" : null;
}

export interface ProjectRowState {
  displayedProject: SidebarProjectGroupMember | undefined;
  archived: boolean;
  waiting: number;
  attentionLabel?: string | undefined;
  attentionComplete?: boolean | undefined;
  /** Opens the first worker that needs the person; absent when only the coordinator does. */
  onOpenNeedsYou?: (() => void) | undefined;
  current: boolean;
  /** Tells this project apart from another listed under the same name. */
  hint?: string | undefined;
  /** This row is the same repository as another row on another machine: offer the link. */
  linkSuggestion?: ProjectLinkSuggestion | undefined;
  rename?: ProjectRename | undefined;
  /** The project the Designs item opens; absent where the row has no Designs item. */
  designsProjectId?: ProjectId | undefined;
  /** True for a project a check or agent made for itself; see projectOrigin. */
  automated?: boolean | undefined;
  /** The project's notification level; absent where the row has no Notifications item. */
  notifications?: ProjectNotificationLevel | undefined;
}

/** "Same repository as specweave on M4. Link them?" and its answers. */
export interface ProjectLinkSuggestion {
  /** "Same repository (anton-abyzov/specweave) as specweave on M4". */
  readonly label: string;
  /** "Link with specweave on M4…". */
  readonly action: string;
  readonly onLink: () => void;
  /** "Not the same project": never suggested again for this copy. */
  readonly onDismiss: () => void;
}

/** Renames a project in place: `check` validates a draft, `commit` saves it or says why not. */
export interface ProjectRename {
  check: (draft: string) => ProjectNameCheck;
  commit: (name: string) => Promise<string | null>;
}

interface Insertion {
  target: ProjectDropTarget;
  /** The line's offset from the list's top edge. */
  top: number;
}

// Outside the component: the React Compiler cannot compile optional chains in
// a logical test, and would skip the whole list.
function sameInsertion(a: Insertion | null, b: Insertion | null): boolean {
  if (a === null || b === null) return a === b;
  return a.top === b.top && a.target.pinned === b.target.pinned;
}

export function SidebarProjectList(props: {
  /** The rows shown, each group in order; collapsed lists leave some out. */
  visible: ArrangedProjects<SidebarProjectSnapshot>;
  /** Every listed project's key, each group in order. */
  listedKeys: ArrangedProjects<string>;
  rowState: (group: SidebarProjectSnapshot) => ProjectRowState;
  onOpen: () => void;
  onMove: (projectKey: string, target: ProjectDropTarget) => void;
  onStep: (projectKey: string, direction: "up" | "down") => void;
  canStep: (projectKey: string, direction: "up" | "down") => boolean;
  onPin: (projectKey: string) => void;
  onArchive: (group: SidebarProjectSnapshot, archived: boolean) => void;
  onOriginChange?: ((group: SidebarProjectSnapshot, origin: ProjectOrigin) => void) | undefined;
  onNotificationsChange?:
    | ((group: SidebarProjectSnapshot, level: ProjectNotificationLevel) => void)
    | undefined;
}) {
  // Read once for the list: the same retired records Settings and the project menu use.
  const retired = useRetiredMachineRecords();
  const tx = useTx();
  // A move's destination joins the project only when the move finishes; until then it is
  // the same project mid-move, shown once on its source row.
  const copyActivities = useCopyActivities();
  const { visible, listedKeys } = useMemo(
    () => withoutMovingDestinations(props.visible, props.listedKeys, copyActivities),
    [props.visible, props.listedKeys, copyActivities],
  );
  const listRef = useRef<HTMLUListElement | null>(null);
  const motionRef = useRef<ReturnType<typeof createSidebarListMotion> | null>(null);
  const [dragKey, setDragKey] = useState<string | null>(null);
  const [insertion, setInsertion] = useState<Insertion | null>(null);
  const insertionRef = useRef<Insertion | null>(null);
  const [announcement, setAnnouncement] = useState("");
  // The click that ends a drag must not also open the project.
  const suppressClick = useRef(false);
  const clickSuppressed = useCallback(() => suppressClick.current, []);
  const focusAfterMove = useRef<string | null>(null);
  // A touch has to rest on a row first, so swiping still scrolls the list.
  const sensors = useSensors(
    useSensor(MouseSensor, { activationConstraint: { distance: 4 } }),
    useSensor(TouchSensor, { activationConstraint: { delay: 300, tolerance: 8 } }),
  );

  const setListNode = useCallback((node: HTMLUListElement | null) => {
    listRef.current = node;
    motionRef.current?.dispose();
    motionRef.current = node === null || !canAnimate() ? null : createSidebarListMotion(node);
    motionRef.current?.update(false);
  }, []);
  // Rows that change places glide there; reduced motion makes them jump. Rows
  // move only when the order changes; measuring them after every render forced
  // a layout of the whole window each time the open project changed.
  const rowOrder = [
    ...visible.pinned.map((group) => group.projectKey),
    "",
    ...visible.unpinned.map((group) => group.projectKey),
  ].join("\n");
  useLayoutEffect(() => {
    motionRef.current?.update(true);
    const key = focusAfterMove.current;
    if (key === null) return;
    focusAfterMove.current = null;
    rowNode(listRef.current, key)?.querySelector<HTMLElement>(".sws-side-row")?.focus();
    // oxlint-disable-next-line react/exhaustive-effect-dependencies -- Measures only when rows reorder.
  }, [rowOrder]);

  const allVisible = [...visible.pinned, ...visible.unpinned];
  const dragged = dragKey ? allVisible.find((group) => group.projectKey === dragKey) : undefined;
  const nameOf = (projectKey: string) => {
    const group = allVisible.find((entry) => entry.projectKey === projectKey);
    return group ? displayNameOf(group, props.rowState(group).displayedProject) : projectKey;
  };
  const describe = (projectKey: string, target: ProjectDropTarget) => {
    const group = target.pinned ? listedKeys.pinned : listedKeys.unpinned;
    const others = group.filter((key) => key !== projectKey);
    const index = target.beforeKey === null ? others.length : others.indexOf(target.beforeKey);
    return `${nameOf(projectKey)} moved to ${target.pinned ? "pinned" : "projects"}, position ${index + 1} of ${others.length + 1}`;
  };

  const locate = (event: DragMoveEvent): Insertion | null => {
    const list = listRef.current;
    const start = event.activatorEvent as (MouseEvent & TouchEvent) | null;
    const startY = start?.touches?.[0]?.clientY ?? start?.clientY;
    if (!list || typeof startY !== "number") return null;
    const y = startY + event.delta.y;
    const origin = list.getBoundingClientRect().top;
    const divider = list.querySelector<HTMLElement>("[data-project-divider]");
    const dividerRect = divider?.getBoundingClientRect();
    const pinned = dividerRect !== undefined && y < dividerRect.top + dividerRect.height / 2;
    const groupKeys = pinned ? listedKeys.pinned : listedKeys.unpinned;
    const rows = (pinned ? visible.pinned : visible.unpinned)
      .map((group) => group.projectKey)
      .flatMap((key) => {
        const node = rowNode(list, key);
        return node ? [{ key, rect: node.getBoundingClientRect() }] : [];
      });
    const below = rows.find((row) => y < row.rect.top + row.rect.height / 2);
    if (below) {
      return { target: { pinned, beforeKey: below.key }, top: below.rect.top - origin };
    }
    const last = rows.at(-1);
    if (!last) {
      // An empty group: the divider is the place to drop.
      const top = dividerRect ? dividerRect.top + dividerRect.height / 2 - origin : 0;
      return { target: { pinned, beforeKey: pinned ? null : (groupKeys[0] ?? null) }, top };
    }
    // After the last row shown, before the next listed one that the collapsed list hides.
    const next = groupKeys.slice(groupKeys.indexOf(last.key) + 1).find((key) => key !== dragKey);
    return { target: { pinned, beforeKey: next ?? null }, top: last.rect.bottom - origin };
  };

  const onDragStart = (event: DragStartEvent) => {
    setDragKey(String(event.active.id));
    setAnnouncement(`Picked up ${nameOf(String(event.active.id))}`);
  };
  const onDragMove = (event: DragMoveEvent) => {
    const next = locate(event);
    insertionRef.current = next;
    setInsertion((current) => (sameInsertion(current, next) ? current : next));
  };
  const onDragEnd = (event: DragEndEvent) => {
    const key = String(event.active.id);
    const target = insertionRef.current?.target ?? null;
    setDragKey(null);
    setInsertion(null);
    insertionRef.current = null;
    suppressClick.current = true;
    setTimeout(() => {
      suppressClick.current = false;
    }, 0);
    if (target === null || target.beforeKey === key) {
      setAnnouncement(`${nameOf(key)} dropped`);
      return;
    }
    props.onMove(key, target);
    setAnnouncement(describe(key, target));
  };
  const onDragCancel = () => {
    setDragKey(null);
    setInsertion(null);
    insertionRef.current = null;
  };

  const step = (projectKey: string, direction: "up" | "down") => {
    if (!props.canStep(projectKey, direction)) return;
    focusAfterMove.current = projectKey;
    props.onStep(projectKey, direction);
    setAnnouncement(`${nameOf(projectKey)} moved ${direction}`);
  };
  const onRowKeyDown = (projectKey: string, event: KeyboardEvent) => {
    const direction = projectMoveKey(event);
    if (direction === null) return;
    event.preventDefault();
    event.stopPropagation();
    step(projectKey, direction);
  };

  const renderRow = (group: SidebarProjectSnapshot, pinned: boolean): ReactNode => (
    <ProjectRow
      key={group.projectKey}
      group={group}
      retired={retired}
      {...props.rowState(group)}
      sortable
      pinned={pinned}
      dragging={group.projectKey === dragKey}
      onOpen={props.onOpen}
      clickSuppressed={clickSuppressed}
      onKeyDown={(event) => onRowKeyDown(group.projectKey, event)}
      onPin={() => props.onPin(group.projectKey)}
      onArchive={(archived) => props.onArchive(group, archived)}
      {...(props.onOriginChange
        ? { onOriginChange: (origin: ProjectOrigin) => props.onOriginChange?.(group, origin) }
        : {})}
      {...(props.onNotificationsChange
        ? {
            onNotificationsChange: (level: ProjectNotificationLevel) =>
              props.onNotificationsChange?.(group, level),
          }
        : {})}
      onStep={(direction) => step(group.projectKey, direction)}
      canStep={(direction) => props.canStep(group.projectKey, direction)}
    />
  );
  // The divider exists while something is pinned, and during a drag so the
  // first project can be dropped above it to pin it.
  const showDivider = visible.pinned.length > 0 || dragKey !== null;
  const reducedMotion = prefersReducedMotion();

  return (
    <DndContext
      sensors={sensors}
      autoScroll={{ threshold: { x: 0, y: 0.12 }, acceleration: 12 }}
      onDragStart={onDragStart}
      onDragMove={onDragMove}
      onDragEnd={onDragEnd}
      onDragCancel={onDragCancel}
      accessibility={{ screenReaderInstructions: { draggable: "" } }}
    >
      <div className="sws-project-list" data-dragging={dragKey !== null || undefined}>
        <ul ref={setListNode} className="sws-side-list" aria-label="Projects">
          {visible.pinned.map((group) => renderRow(group, true))}
          {showDivider ? (
            <li
              role="presentation"
              className="sws-project-pin-divider"
              data-project-divider
              data-empty={visible.pinned.length === 0 || undefined}
            >
              {visible.pinned.length === 0 ? <span>{tx("Drop here to pin")}</span> : null}
            </li>
          ) : null}
          {visible.unpinned.flatMap((group, index) => {
            const row = renderRow(group, false);
            // The list puts projects only on other machines last; a label starts them. The
            // label is its own keyed sibling, so no row is remounted when the first one changes.
            const startsElsewhere =
              hasNoCopyHere(group) && (index === 0 || !hasNoCopyHere(visible.unpinned[index - 1]!));
            return startsElsewhere
              ? [
                  <li
                    key="elsewhere-divider"
                    role="presentation"
                    className="sws-project-elsewhere-divider"
                    data-project-elsewhere-divider
                  >
                    <span>{tx("On other machines")}</span>
                  </li>,
                  row,
                ]
              : [row];
          })}
        </ul>
        {insertion ? (
          <div
            aria-hidden
            className="sws-project-insertion"
            style={{ transform: `translateY(${insertion.top}px)` }}
          />
        ) : null}
      </div>
      <DragOverlay dropAnimation={reducedMotion ? null : SETTLE}>
        {dragged ? (
          <div className="sws-project-lifted" data-reduced-motion={reducedMotion || undefined}>
            <ProjectFavicon
              project={props.rowState(dragged).displayedProject ?? dragged}
              className="size-[18px] shrink-0"
            />
            <span className="sws-side-row-label">
              {displayNameOf(dragged, props.rowState(dragged).displayedProject)}
            </span>
          </div>
        ) : null}
      </DragOverlay>
      <div className="sr-only" role="status" aria-live="polite">
        {announcement}
      </div>
    </DndContext>
  );
}

function rowNode(list: HTMLElement | null, projectKey: string): HTMLElement | null {
  return list?.querySelector<HTMLElement>(`[data-project-key="${CSS.escape(projectKey)}"]`) ?? null;
}

export function displayNameOf(
  group: SidebarProjectSnapshot,
  displayedProject: SidebarProjectGroupMember | undefined,
): string {
  // A logical project keeps the group's name; otherwise the checkout's own title shows.
  if (
    !displayedProject ||
    group.memberProjects.some((member) => member.workspaceSettings?.logicalProject)
  ) {
    return group.displayName;
  }
  return projectDisplayTitle(displayedProject, displayedProject.title ?? group.displayName);
}

/**
 * The project whose designs the row's Designs item shows: the group's checkout on
 * the primary environment, preferring the one the row displays. A scratch folder
 * and a project with no checkout there have none.
 */
export function designsProjectId(
  group: SidebarProjectSnapshot,
  displayedProject: SidebarProjectGroupMember | undefined,
  primaryEnvironmentId: EnvironmentId | null,
  scratchRootFor: ScratchRootLookup,
): ProjectId | undefined {
  if (primaryEnvironmentId === null) return undefined;
  const candidates = group.memberProjects.filter(
    (member) =>
      member.environmentId === primaryEnvironmentId && !isScratchMember(member, scratchRootFor),
  );
  const displayed = candidates.find(
    (member) =>
      member.id === displayedProject?.id && member.environmentId === displayedProject.environmentId,
  );
  return (displayed ?? candidates[0])?.id;
}

function isPersonalGroup(group: SidebarProjectSnapshot): boolean {
  return group.memberProjects.some((member) => member.workspaceSettings?.kind === "personal");
}

/** One project in the Projects list, with its move, pin and archive actions. */
/** A thin bar along the row's bottom edge: how far a background copy is, or a sweep. */
function CopyProgressLine({ activity }: { readonly activity: CopyActivity }) {
  // The whole copy across its three phases, so the line never runs back to empty.
  const fraction = overallFraction(activity);
  return (
    <span
      className="sws-copy-progress"
      data-waiting={activity.waiting || undefined}
      data-indeterminate={(fraction === null && !activity.waiting) || undefined}
      aria-hidden
    >
      <span
        className="sws-copy-progress-fill"
        style={fraction === null ? undefined : { width: `${Math.round(fraction * 100)}%` }}
      />
    </span>
  );
}

export function ProjectRow(props: {
  group: SidebarProjectSnapshot;
  /** Old records of machines that joined again; they never lead in the copies line. */
  retired?: ReadonlyMap<string, string>;
  displayedProject: SidebarProjectGroupMember | undefined;
  archived: boolean;
  /** Absent in the archived list, which keeps no order. */
  pinned?: boolean;
  dragging?: boolean;
  waiting: number;
  attentionLabel?: string | undefined;
  attentionComplete?: boolean | undefined;
  /** Opens the first worker that needs the person; absent when only the coordinator does. */
  onOpenNeedsYou?: (() => void) | undefined;
  current: boolean;
  hint?: string | undefined;
  /** Shown in place of the name, such as "Persi on Laptop"; renaming still edits the real name. */
  label?: string | undefined;
  linkSuggestion?: ProjectLinkSuggestion | undefined;
  onOpen: () => void;
  onPin?: () => void;
  onStep?: (direction: "up" | "down") => void;
  canStep?: (direction: "up" | "down") => boolean;
  onArchive: (archived: boolean) => void;
  /** Moves the project to or from the Automated list; absent where it cannot move. */
  onOriginChange?: ((origin: ProjectOrigin) => void) | undefined;
  /** True for a project a check or agent made for itself; see projectOrigin. */
  automated?: boolean | undefined;
  /** The project's notification level; see projectNotifications. */
  notifications?: ProjectNotificationLevel | undefined;
  /** Saves a new level; absent where the row has no Notifications item. */
  onNotificationsChange?: ((level: ProjectNotificationLevel) => void) | undefined;
  /** Rows of the main list can be dragged; archived rows keep no order. */
  sortable?: boolean;
  onKeyDown?: (event: KeyboardEvent) => void;
  clickSuppressed?: () => boolean;
  /** Absent where the name cannot change; a double click then opens settings. */
  rename?: ProjectRename | undefined;
  /** Absent where the project has no designs to show, such as a remote-only project. */
  designsProjectId?: ProjectId | undefined;
}) {
  const { group, archived, pinned, designsProjectId } = props;
  const tx = useTx();
  const navigate = useNavigate();
  // An archived project never asks for attention from the sidebar, nor does one
  // whose notifications the person turned off.
  const muted = props.notifications !== undefined && !projectShowsWaitingCount(props.notifications);
  const quiet = archived || muted;
  const coverageText =
    !quiet && props.attentionComplete === false
      ? (props.attentionLabel ?? "Some machines can't be reached")
      : null;
  const waiting = quiet ? 0 : props.waiting;
  const waitingLabel = props.attentionLabel ?? needsYouLabel(waiting);
  // The ask belongs to the thread that holds it: with a worker waiting, the count
  // opens that worker instead of the project page, whose coordinator is not asking.
  const openNeedsYou = waiting > 0 ? props.onOpenNeedsYou : undefined;
  const [renaming, setRenaming] = useState<RenameState | null>(null);
  // Losing the right to rename mid-edit ends the edit; it does not come back later.
  if (renaming !== null && !props.rename) setRenaming(null);
  const refocusRow = useRef(false);
  // Renaming from the menu: the closing menu must not take focus back from the field.
  const renameFromMenu = useRef(false);
  const linkRef = useRef<HTMLAnchorElement | null>(null);
  useLayoutEffect(() => {
    if (renaming !== null || !refocusRow.current) return;
    refocusRow.current = false;
    linkRef.current?.focus();
  }, [renaming]);
  const { attributes, listeners, setNodeRef } = useDraggable({
    id: group.projectKey,
    disabled: !props.sortable || renaming !== null,
  });
  // dnd-kit's own role and keyboard handling would turn the row into a button.
  const { role: _role, tabIndex: _tabIndex, ...dragAttributes } = attributes;
  // The group keeps repository identity; its visible name and icon belong to
  // the checkout the workspace opens, including an explicit remote checkout.
  const project = props.displayedProject ?? group;
  const rememberedSearch = useProjectReturnSearch(
    group.projectKey,
    props.displayedProject && !props.displayedProject.workspaceSettings?.logicalProject
      ? coordinatorMachineKey(props.displayedProject)
      : undefined,
  );
  // A linked Persi never returns to a machine this window has not loaded.
  const returnSearch = assistantReturnSearch(
    rememberedSearch,
    group.memberProjects,
    usePrimaryEnvironmentId(),
    coordinatorMachineKey,
  );
  const displayName = displayNameOf(group, props.displayedProject);
  const personal = isPersonalGroup(group);
  const nickname = useMachineNicknames();
  // The linked Persi is one assistant: its row names no machine (1448 AC-11).
  const copiesText = personal
    ? null
    : copyRolesSummary(
        group.memberProjects,
        (member) => nickname(member.environmentId, member.environmentLabel),
        props.retired,
      );
  const copies = copiesText ? tx(copiesText.text, copiesText.values) : null;
  // A project shared with or handed off from another machine wears a badge.
  const badge = personal
    ? null
    : sharedProjectBadge(
        props.displayedProject ?? group.memberProjects[0],
        group.memberProjects,
        (id) => {
          const name = nickname(id);
          return name === id ? tx("another machine") : name;
        },
      );
  const shared = badge
    ? { role: badge.role, label: tx(badge.label.text, badge.label.values) }
    : null;
  // A folder copy to another machine running in the background: dimmed with its progress.
  const keyedCopy = useKeyedCopyActivity(group.memberProjects);
  const copying = keyedCopy?.activity ?? null;
  // A copy's toast opens its details from any project: this row knows the page to open.
  // Every member stays registered, so a done or failed toast's button still works after
  // the copy's activity clears, and a second copy in the same group has its own.
  const memberKeys = group.memberProjects
    .map((member) => copyActivityKey(member.environmentId, member.id))
    .join("\n");
  useEffect(() => {
    const unregister = memberKeys.split("\n").map((key) =>
      registerCopyNavigator(key, () => {
        void navigate({
          to: "/projects/$projectKey",
          params: { projectKey: group.projectKey },
          search: { checkout: key },
        });
      }),
    );
    return () => unregister.forEach((stop) => stop());
  }, [memberKeys, group.projectKey, navigate]);
  const copyingText = copying ? copyActivityText(copying) : null;
  // A project with no copy on this device still opens and runs on its machine; the
  // row says where, mutes its name, and offers to bring a copy here.
  const here = usePrimaryEnvironmentId();
  const machineIdentity = useMachineIdentities();
  const elsewhere = personal ? [] : remoteOnlyMachines(group, nickname);
  const elsewhereName = elsewhere.map((machine) => machine.name).join(", ");
  const elsewhereText =
    elsewhere.length > 0
      ? tx("On {machine}. Not on this device.", { machine: elsewhereName })
      : null;
  const [addingHere, setAddingHere] = useState<{ seq: number } | null>(null);
  const addSource = props.displayedProject ?? group.memberProjects[0];
  return (
    <>
      <li
        ref={setNodeRef}
        {...(props.sortable && renaming === null ? { ...dragAttributes, ...listeners } : {})}
        onKeyDown={props.onKeyDown}
        onClickCapture={(event) => {
          if (props.clickSuppressed?.()) {
            event.preventDefault();
            event.stopPropagation();
          }
        }}
        className="sws-project-row"
        data-project-key={group.projectKey}
        data-archived={archived || undefined}
        data-pinned={pinned || undefined}
        data-dragging={props.dragging || undefined}
        data-renaming={(renaming !== null && props.rename !== undefined) || undefined}
        data-copying={(copying !== null && !copying.waiting) || undefined}
        data-elsewhere={elsewhere.length > 0 || undefined}
      >
        {renaming !== null && props.rename ? (
          <SidebarNameEditor
            icon={<ProjectFavicon project={project} className="size-[18px] shrink-0" />}
            label={tx("Project name")}
            rename={props.rename}
            state={renaming}
            onChange={setRenaming}
            onDone={(refocus) => {
              refocusRow.current = refocus;
              setRenaming(null);
            }}
          />
        ) : (
          <Tip
            side="right"
            label={
              personal
                ? `${props.label ?? displayName} · ${PERSONAL_ASSISTANT_LABEL}: ${PERSONAL_ASSISTANT_DESCRIPTION}`
                : `${displayName} · ${project.workspaceRoot}${elsewhereText ? ` · ${elsewhereText}` : ""}${shared ? ` · ${shared.label}` : ""}${props.linkSuggestion ? ` · ${props.linkSuggestion.label}. Link them?` : ""}${copies ? ` · ${copies}` : ""}${archived ? " · Archived" : ""}${copyingText ? ` · ${copyingText}` : ""}${coverageText ? ` · ${coverageText}` : ""}`
            }
          >
            <Link
              to="/projects/$projectKey"
              params={{ projectKey: group.projectKey }}
              search={returnSearch}
              ref={linkRef}
              className="sws-side-row"
              aria-current={props.current ? "page" : undefined}
              draggable={false}
              onClick={props.onOpen}
              // A double click renames the project in place, or opens its settings where it cannot be renamed.
              onMouseDown={(event) => {
                if (event.detail > 1) event.preventDefault();
              }}
              onDoubleClick={(event) => {
                if (props.clickSuppressed?.()) return;
                event.preventDefault();
                if (props.rename) setRenaming({ draft: displayName, error: null });
                else requestProjectSettings(group.projectKey);
              }}
            >
              <ProjectFavicon project={project} className="size-[18px] shrink-0" />
              <span className="sws-side-row-label">{props.label ?? displayName}</span>
              {copies ? <span className="sr-only">, {copies}</span> : null}
              {elsewhereText ? <span className="sr-only">, {elsewhereText}</span> : null}
              {copyingText ? <span className="sr-only">, {copyingText}</span> : null}
              {props.hint ? (
                <span className="sws-side-row-hint sws-side-row-namesake" title={props.hint}>
                  {props.hint}
                </span>
              ) : null}
              {props.linkSuggestion && !shared ? (
                // Opens the link dialog, which compares both folders before anything links.
                // A mouse shortcut, as Review is below: the row is a link, so no control
                // nests in it. The row's name says the offer, and its menu holds the same
                // action for the keyboard and screen readers.
                <>
                  <span className="sr-only">, {props.linkSuggestion.label}</span>
                  <span
                    className="sws-side-row-link-suggestion"
                    aria-hidden="true"
                    data-link-suggestion=""
                    title={`${props.linkSuggestion.label}. ${props.linkSuggestion.action}`}
                    onClick={(event) => {
                      event.preventDefault();
                      event.stopPropagation();
                      props.linkSuggestion?.onLink();
                    }}
                    onDoubleClick={(event) => event.stopPropagation()}
                  >
                    <Link2Icon aria-hidden />
                    {tx("Link")}
                  </span>
                </>
              ) : null}
              {shared ? (
                <span
                  className="sws-side-row-pin sws-side-row-shared sws-side-row-on-hover"
                  data-shared-project={shared.role}
                  role="img"
                  aria-label={shared.label}
                  title={shared.label}
                >
                  {shared.role === "workers" ? (
                    <ArrowRightLeftIcon aria-hidden />
                  ) : (
                    <Share2Icon aria-hidden />
                  )}
                </span>
              ) : null}
              {/* Automated rows start without alerts; a bell on each would say nothing. */}
              {muted && !archived && !props.automated ? (
                <BellOffIcon
                  className="sws-side-row-pin"
                  aria-label={tx("Notifications off")}
                  role="img"
                />
              ) : null}
              {pinned ? (
                // The pinned group above the divider already says it; the pin shows on hover.
                <PinIcon
                  className="sws-side-row-pin sws-side-row-on-hover"
                  aria-label={tx("Pinned")}
                  role="img"
                />
              ) : null}
              {/* Count and availability stay visible while the adjacent menu opens. */}
              {copying?.waiting && keyedCopy ? (
                // A copy waiting for the person is a clear call to act, not a stalled bar.
                // A mouse shortcut: the row's accessible name says the copy waits, and the
                // project's banner holds the Review button for keyboard and screen readers.
                <span
                  className="sws-copy-review"
                  aria-hidden="true"
                  onClick={(event) => {
                    // Open the checkout the copy started from: its page holds the review.
                    event.preventDefault();
                    event.stopPropagation();
                    props.onOpen();
                    void navigate({
                      to: "/projects/$projectKey",
                      params: { projectKey: group.projectKey },
                      search: { checkout: keyedCopy.key },
                    });
                    requestCopyReview(keyedCopy.key);
                  }}
                >
                  {tx("Review")}
                </span>
              ) : null}
              {elsewhere.length > 0 ? (
                // The main machine in its color, as the Chats list names machines. "+N" for
                // the others drops on a narrow sidebar; the tooltip names them all.
                <span
                  className="sws-row-machine sws-project-elsewhere machine-mark"
                  data-machine-color={machineIdentity(elsewhere[0]!.environmentId).color}
                  data-project-elsewhere=""
                  aria-hidden
                >
                  <span className="sws-row-machine-name">{elsewhere[0]!.name}</span>
                  {elsewhere.length > 1 ? (
                    <span className="sws-row-machine-more">+{elsewhere.length - 1}</span>
                  ) : null}
                </span>
              ) : null}
              {/* One indicator per row: the count. That a machine is offline, so the count
                  may be short, is said by the tooltip and to screen readers. */}
              {coverageText ? (
                <span className="sws-project-coverage sr-only">{coverageText}</span>
              ) : null}
              <span className="sws-side-row-end">
                {waiting > 0 ? (
                  // A mouse shortcut, as Review is above: the row is a link, so no control
                  // nests in it. The row's menu holds the same action for the keyboard and
                  // screen readers, and the next-needs-you shortcut walks every waiting thread.
                  <span
                    className="sws-count sws-count-waiting"
                    data-opens-needs-you={openNeedsYou ? "" : undefined}
                    title={openNeedsYou ? `${waitingLabel} · ${tx("open it")}` : waitingLabel}
                    onClick={
                      openNeedsYou
                        ? (event) => {
                            event.preventDefault();
                            event.stopPropagation();
                            props.onOpen();
                            openNeedsYou();
                          }
                        : undefined
                    }
                    onDoubleClick={openNeedsYou ? (event) => event.stopPropagation() : undefined}
                  >
                    <span aria-hidden="true">{waiting}</span>
                    <span className="sr-only">{waitingLabel}</span>
                  </span>
                ) : null}
              </span>
              {copying && !copying.waiting ? <CopyProgressLine activity={copying} /> : null}
            </Link>
          </Tip>
        )}
        <Menu>
          <MenuTrigger
            render={
              <button
                type="button"
                className="sws-icon-button sws-chat-menu"
                aria-label={tx("Actions for {name}", { name: displayName })}
              />
            }
          >
            <MoreHorizontalIcon aria-hidden />
          </MenuTrigger>
          <MenuPopup
            align="start"
            side="bottom"
            finalFocus={() => {
              const keep = !renameFromMenu.current;
              renameFromMenu.current = false;
              return keep;
            }}
          >
            {openNeedsYou ? (
              <>
                <MenuItem
                  onClick={() => {
                    props.onOpen();
                    openNeedsYou();
                  }}
                >
                  <MessageCircleQuestionIcon aria-hidden />
                  {`${waitingLabel} · ${tx("open it")}`}
                </MenuItem>
                <MenuSeparator />
              </>
            ) : null}
            {designsProjectId ? (
              <>
                <MenuItem
                  onClick={() => {
                    props.onOpen();
                    void navigate({ to: "/design", search: { project: designsProjectId } });
                  }}
                >
                  <PaletteIcon aria-hidden />
                  {tx("Designs")}
                </MenuItem>
                <MenuSeparator />
              </>
            ) : null}
            {props.rename ? (
              <>
                <MenuItem
                  onClick={() => {
                    renameFromMenu.current = true;
                    setRenaming({ draft: displayName, error: null });
                  }}
                >
                  <PencilIcon aria-hidden />
                  {tx("Rename project")}
                </MenuItem>
                <MenuSeparator />
              </>
            ) : null}
            {props.onPin ? (
              <MenuItem onClick={props.onPin}>
                {pinned ? <PinOffIcon aria-hidden /> : <PinIcon aria-hidden />}
                {pinned ? tx("Unpin project") : tx("Pin project")}
              </MenuItem>
            ) : null}
            {props.onStep ? (
              <>
                <MenuItem disabled={!props.canStep?.("up")} onClick={() => props.onStep?.("up")}>
                  <ArrowUpIcon aria-hidden />
                  {tx("Move up")}
                  <MenuShortcut>{MOVE_SHORTCUT.up}</MenuShortcut>
                </MenuItem>
                <MenuItem
                  disabled={!props.canStep?.("down")}
                  onClick={() => props.onStep?.("down")}
                >
                  <ArrowDownIcon aria-hidden />
                  {tx("Move down")}
                  <MenuShortcut>{MOVE_SHORTCUT.down}</MenuShortcut>
                </MenuItem>
                <MenuSeparator />
              </>
            ) : null}
            {props.onNotificationsChange && props.notifications ? (
              <>
                <ProjectNotificationsMenu
                  level={props.notifications}
                  onChange={props.onNotificationsChange}
                />
                <MenuSeparator />
              </>
            ) : null}
            {props.linkSuggestion ? (
              <>
                <MenuItem onClick={props.linkSuggestion.onLink}>
                  <Link2Icon aria-hidden />
                  {props.linkSuggestion.action}
                </MenuItem>
                <MenuItem onClick={props.linkSuggestion.onDismiss}>
                  <Link2OffIcon aria-hidden />
                  {tx("Not the same project")}
                </MenuItem>
                <MenuSeparator />
              </>
            ) : null}
            {elsewhere.length > 0 && here !== null && addSource ? (
              <>
                <MenuItem
                  onClick={() => setAddingHere((previous) => ({ seq: (previous?.seq ?? 0) + 1 }))}
                >
                  <MonitorDownIcon aria-hidden />
                  {tx("Add to this machine…")}
                </MenuItem>
                <MenuSeparator />
              </>
            ) : null}
            {props.onOriginChange ? (
              <MenuItem
                onClick={() => props.onOriginChange?.(props.automated ? "user" : "automated")}
              >
                {props.automated ? <BotOffIcon aria-hidden /> : <BotIcon aria-hidden />}
                {props.automated ? "Move to my projects" : "Move to Automated"}
              </MenuItem>
            ) : null}
            <MenuItem onClick={() => props.onArchive(!archived)}>
              <ArchiveIcon aria-hidden />
              {archived ? tx("Restore project") : tx("Archive project")}
            </MenuItem>
          </MenuPopup>
        </Menu>
      </li>
      {/* Outside the row, so typing and clicks in the dialog never reach its drag and key handlers. */}
      {addingHere && here !== null && addSource ? (
        <Suspense fallback={null}>
          {
            // The Add to another machine flow, with this device as the destination: a clone
            // from the project's Git remote, or the folder copy review when it has none.
            addToMachineRoute(addSource) === "clone" ? (
              <AddToMachineDialog
                open
                onOpenChange={(next) => {
                  if (!next) setAddingHere(null);
                }}
                source={addSource}
                destinationEnvironmentId={here}
                onAdded={() => setAddingHere(null)}
              />
            ) : (
              <DraftFolderCopy
                key={`${addSource.environmentId}:${addSource.id}`}
                project={addSource}
                machine={here}
                seq={addingHere.seq}
                onClose={() => setAddingHere(null)}
              />
            )
          }
        </Suspense>
      ) : null}
    </>
  );
}

/**
 * The row menu's Notifications item: the current level beside it, and a
 * submenu that picks another, each with what it lets through.
 */
function ProjectNotificationsMenu(props: {
  level: ProjectNotificationLevel;
  onChange: (level: ProjectNotificationLevel) => void;
}) {
  const tx = useTx();
  return (
    <MenuSub>
      <MenuSubTrigger>
        {props.level === "none" ? <BellOffIcon aria-hidden /> : <BellIcon aria-hidden />}
        <span className="flex-1">{tx("Notifications")}</span>
        <span className="text-muted-foreground text-xs">
          {PROJECT_NOTIFICATION_LEVEL_COPY[props.level].short}
        </span>
      </MenuSubTrigger>
      <MenuSubPopup className="w-64">
        <MenuRadioGroup
          value={props.level}
          // Also fires for the shown level: a check's "Nothing" is not saved until it is picked.
          onValueChange={(value) => props.onChange(value as ProjectNotificationLevel)}
        >
          {PROJECT_NOTIFICATION_LEVELS.map((level) => (
            <MenuRadioItem key={level} value={level} closeOnClick>
              <span className="flex items-start gap-3 py-0.5">
                <span className="flex min-w-0 flex-1 flex-col">
                  <span>{PROJECT_NOTIFICATION_LEVEL_COPY[level].label}</span>
                  <span className="text-muted-foreground text-xs">
                    {PROJECT_NOTIFICATION_LEVEL_COPY[level].description}
                  </span>
                </span>
                <MenuRadioItemIndicator className="mt-0.5" />
              </span>
            </MenuRadioItem>
          ))}
        </MenuRadioGroup>
      </MenuSubPopup>
    </MenuSub>
  );
}

export interface RenameState {
  draft: string;
  /** Why the last save was refused; cleared as soon as the name changes. */
  error: string | null;
  saving?: boolean;
}

/** Focus taken without the person pointing or tabbing away is given back this many times. */
const MAX_FOCUS_RETURNS = 3;

/**
 * A project's or chat's name as a text field, in the row's place. Enter saves
 * and Esc cancels; leaving the field saves a valid new name and drops anything
 * else. `rename.check` refuses a bad name as it is typed. Only the person leaves
 * the field: the double click's first click opens the chat or project, whose
 * composer then takes focus by itself, and that must not end the edit.
 */
export function SidebarNameEditor(props: {
  icon: ReactNode;
  /** The field's accessible name, such as "Project name". */
  label: string;
  rename: ProjectRename;
  state: RenameState;
  onChange: (state: RenameState) => void;
  /** `refocus` returns the keyboard to the row; leaving the field by pointer does not. */
  onDone: (refocus: boolean) => void;
}) {
  const { state, rename } = props;
  const errorId = useId();
  // Escape removes the field, and a field removed while focused may still report a blur.
  const closed = useRef(false);
  const inputRef = useRef<HTMLInputElement | null>(null);
  const selectedOnce = useRef(false);
  const focusReturns = useRef(0);
  // When the person last pointed outside the field or pressed Tab.
  const leftAt = useRef(Number.NEGATIVE_INFINITY);
  useEffect(() => {
    const onPointerDown = (event: PointerEvent) => {
      if (event.target !== inputRef.current) leftAt.current = event.timeStamp;
    };
    // Tab, F6 and shortcuts are the person moving on; plain typing is not.
    const onKeyDown = (event: globalThis.KeyboardEvent) => {
      if (
        event.key === "Tab" ||
        event.key === "F6" ||
        event.metaKey ||
        event.ctrlKey ||
        event.altKey
      )
        leftAt.current = event.timeStamp;
    };
    document.addEventListener("pointerdown", onPointerDown, true);
    document.addEventListener("keydown", onKeyDown, true);
    return () => {
      document.removeEventListener("pointerdown", onPointerDown, true);
      document.removeEventListener("keydown", onKeyDown, true);
    };
  }, []);
  const onBlur = (event: FocusEvent) => {
    const leaving =
      event.timeStamp - leftAt.current < 1_000 ||
      !document.hasFocus() ||
      focusReturns.current >= MAX_FOCUS_RETURNS;
    if (leaving || closed.current) {
      void submit(true);
      return;
    }
    focusReturns.current += 1;
    requestAnimationFrame(() => {
      if (!closed.current) inputRef.current?.focus({ preventScroll: true });
    });
  };
  const done = (refocus: boolean) => {
    closed.current = true;
    props.onDone(refocus);
  };
  const check = rename.check(state.draft);
  const error = state.error ?? (check.kind === "invalid" ? check.error : null);
  const submit = async (leaving: boolean) => {
    if (state.saving || closed.current) return;
    if (check.kind !== "valid") {
      // Enter keeps the field open on a refused name; leaving it gives up the edit.
      if (check.kind === "unchanged" || leaving) done(!leaving);
      return;
    }
    props.onChange({ ...state, saving: true });
    const refused = await rename.commit(check.name);
    if (refused === null) done(!leaving);
    else props.onChange({ draft: state.draft, error: refused });
  };
  return (
    <div className="sws-project-rename">
      <div className="sws-side-row" data-invalid={error !== null || undefined}>
        {props.icon}
        <input
          className="sws-project-rename-input"
          aria-label={props.label}
          aria-invalid={error !== null || undefined}
          aria-describedby={error !== null ? errorId : undefined}
          autoFocus
          spellCheck={false}
          autoComplete="off"
          value={state.draft}
          // Read-only, not disabled, while saving: a disabled field drops focus, and a
          // refused name should stay ready to correct.
          readOnly={state.saving}
          aria-busy={state.saving || undefined}
          ref={inputRef}
          // Selected once, so typing replaces the name; focus given back keeps what was typed.
          onFocus={(event) => {
            if (selectedOnce.current) return;
            selectedOnce.current = true;
            event.currentTarget.select();
          }}
          onChange={(event) => props.onChange({ draft: event.currentTarget.value, error: null })}
          onBlur={onBlur}
          onKeyDown={(event) => {
            // The row's move shortcuts and the sidebar's chat keys stay out of the field.
            event.stopPropagation();
            // Safari confirms a composed candidate with keyCode 229 and isComposing false.
            if (event.nativeEvent.isComposing || event.keyCode === 229) return;
            if (event.key === "Enter") {
              event.preventDefault();
              void submit(false);
            } else if (event.key === "Escape") {
              event.preventDefault();
              done(true);
            }
          }}
        />
      </div>
      {error !== null ? (
        <p id={errorId} className="sws-project-rename-error" aria-live="polite">
          {error}
        </p>
      ) : null}
    </div>
  );
}
