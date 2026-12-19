import { boardWorkKind } from "@specweave-studio/shared/specweaveIncrement";
import { workKindLabels } from "./BoardWorkKind";
import { STATUSES, WORK_KINDS } from "../../../studio/boardFilterSearch";
import { useBoardFilters, type BoardFilterRoute } from "./useBoardFilter";
/**
 * The project's Board tab: its SpecWeave increments as cards in Active,
 * Ready to close, Planned and Done, read from the increment files by
 * `projects.board`. A health strip at the top filters open increments by
 * Live, Ready to close, Blocked, Stalled, and Not started. Each column folds,
 * remembered per project. Side by side when the panel is wide, stacked when
 * narrow. Cards can be moved via the card Move menu or drag-and-drop where
 * guarded transitions apply. A "Runs on" legend narrows open work by machine.
 * A card opens the increment view (BoardIncrementView). A project without
 * SpecWeave gets BoardSetup in its place.
 */
import type {
  EnvironmentId,
  ProjectBoardCard,
  ProjectBoardMoveTarget,
  ProjectId,
} from "@specweave-studio/contracts";
import { PROJECT_BOARD_DONE_DEFAULT, PROJECT_BOARD_DONE_MAX } from "@specweave-studio/contracts";
import {
  attentionLeadThreadId,
  type ProjectAttention,
} from "@specweave-studio/client-runtime/state/projectAttention";
import { squashAtomCommandFailure } from "@specweave-studio/client-runtime/state/runtime";
import type { EnvironmentThreadShell } from "@specweave-studio/client-runtime/state/shell";
import * as Schema from "effect/Schema";
import { SearchIcon } from "lucide-react";
import {
  useCallback,
  useEffect,
  useId,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type DragEvent,
  type KeyboardEvent,
  type ReactNode,
} from "react";

import { useOpenLink } from "../../../browser/useOpenLink";
import { useLocalStorage } from "../../../hooks/useLocalStorage";
import { useLifecycleNow } from "../../../hooks/useLifecycleNow";
import { useEnvironmentQuery } from "../../../state/query";
import { useAtomCommand } from "../../../state/use-atom-command";
import {
  BOARD_COLUMN_PAGE,
  BOARD_DONE_STEP,
  BOARD_GROUPS,
  BOARD_GROUPS_WIDE,
  BOARD_NEEDS_YOU_NOTE,
  BOARD_SHELF_NOTES,
  BOARD_SHELVES,
  BOARD_GROUP_LABELS,
  NO_BOARD_PROMOTIONS,
  boardCardGroup,
  boardCardMatchesHealth,
  boardCardMatchesKind,
  boardCardOnMachine,
  boardColumnMore,
  boardDropRefusalReason,
  boardDropTargetAllowed,
  boardExceptionRoutines,
  boardGroupCounts,
  boardGroupIsShelf,
  boardGroups,
  boardHealthOptions,
  boardIsEmpty,
  boardKindCounts,
  boardNotDone,
  boardMachineOptions,
  boardPullRequestStates,
  boardRoutineGroup,
  boardRoutineMatchesKind,
  boardThreadEvidence,
  boardWaitingEvidence,
  boardWithPromotions,
  nextBoardPromotions,
  type BoardGroupId,
  type BoardHealthFilterId,
  type BoardKindFilterId,
} from "../../../studio/projectBoardModel";
import { projectWorkspace } from "../../../studio/projectWorkspace";
import { routineFollowsCoordinator, routineRunnerOf } from "../../../studio/routineRunner";
import { useProjects } from "../../../state/entities";
import { useEnvironments } from "../../../state/environments";
import { serverEnvironment } from "../../../state/server";
import { projectThreadGroup } from "../../../studio/projectWorkspaceModel";
import { threadStatusWord, threadTone } from "../../../studio/shellModel";
import type { ListedDelegation } from "../../../studio/threadSubagents";
import { Button } from "../../ui/button";
import { BOARD_EMPTY_ACTION, BOARD_EMPTY_PROMPT, BOARD_EMPTY_TEXT } from "../specweaveSetup.logic";
import { BoardCard } from "./BoardCard";
import { BoardGroupSection } from "./BoardGroupSection";
import { BoardIncrementView, type BoardViewFile } from "./BoardIncrementView";
import { BoardMachineLegend } from "./BoardMachineLegend";
import { BoardHealthStrip, BoardKindStrip, BoardRoutineCard, BoardSummary } from "./BoardStrips";
import { useBoardThreads } from "./BoardThreads";
import { LibraryFileViewer } from "./LibraryFileViewer";
import { ProjectPaneBar, type ProjectPaneBarProps } from "./ProjectPaneBar";
import { useBoardScroll } from "./useBoardScroll";

/** How often an open board asks again; the server re-reads only files that changed. */
const BOARD_REFRESH_MS = 30_000;
/**
 * The panel width from which the increment view sits beside the board. Below
 * it the view takes the panel: at min(500px, 45%) for the view, the list
 * would fall under the 320 px a card needs. Keep in step with board-view.css.
 */
export const BOARD_SPLIT_MIN_WIDTH = 1040;
/** The board's own width from which its groups sit side by side. */
export const BOARD_COLUMNS_MIN_WIDTH = 720;
export type BoardViewLayout = "split" | "full";

/** Folded groups by `environmentId:projectId`: boards differ in size from project to project. */
const FOLDED_STORAGE_KEY = "studio:project-board-folded:v1";
const FoldedSchema = Schema.Record(Schema.String, Schema.Array(Schema.String));
const NO_FOLDS: ReadonlyArray<string> = [];
const EMPTY_THREAD_IDS: ReadonlySet<string> = new Set();
/** What the store holds for a group away from its default: a folded column, an opened drawer. */
const foldName = (group: BoardGroupId) => (boardGroupIsShelf(group) ? `${group}:open` : group);

interface BoardLayout {
  /** Where the increment view goes; null until the panel has been measured. */
  readonly view: BoardViewLayout | null;
  /** The board is wide enough for its groups side by side. */
  readonly columns: boolean;
}

/**
 * What the panel's width allows. Measured before paint, so the groups are in
 * the document in the order they are shown and never jump after the first
 * frame; `named` skips measuring (tests, fixtures).
 */
function useBoardLayout(
  element: HTMLElement | null,
  named: { view?: BoardViewLayout | undefined; columns?: boolean | undefined },
): BoardLayout {
  // Null until the panel has been measured, so nothing acts on a guess.
  const [measured, setMeasured] = useState<{ view: BoardViewLayout; columns: boolean } | null>(
    null,
  );
  const known = named.view !== undefined && named.columns !== undefined;
  useLayoutEffect(() => {
    if (known || element === null) return;
    const measure = () => {
      const style = getComputedStyle(element);
      const inner =
        element.clientWidth -
        (Number.parseFloat(style.paddingLeft) || 0) -
        (Number.parseFloat(style.paddingRight) || 0);
      const view = element.clientWidth >= BOARD_SPLIT_MIN_WIDTH ? "split" : "full";
      const columns = inner >= BOARD_COLUMNS_MIN_WIDTH;
      setMeasured((held) =>
        held !== null && held.view === view && held.columns === columns ? held : { view, columns },
      );
    };
    measure();
    if (typeof ResizeObserver === "undefined") return;
    const observer = new ResizeObserver(measure);
    observer.observe(element);
    return () => observer.disconnect();
  }, [element, known]);
  return {
    view: named.view ?? measured?.view ?? null,
    columns: named.columns ?? measured?.columns ?? false,
  };
}

export interface BoardPaneProps {
  environmentId: EnvironmentId;
  projectId: ProjectId;
  workspaceRoot: string;
  bar: ProjectPaneBarProps;
  /** The project plans with SpecWeave; false shows `setup` instead of the board. */
  specweave: boolean;
  /** The tab while the project has no board: SpecWeave off or unfinished (BoardSetup). */
  setup: ReactNode;
  /** The project's threads on every machine; a card lists the ones working on it. */
  threads: ReadonlyArray<EnvironmentThreadShell>;
  /** Includes archived, system and nested review threads that are not workers. */
  reviewCandidates?: ReadonlyArray<EnvironmentThreadShell>;
  coordinatorIds?: ReadonlySet<string> | undefined;
  delegation?: ListedDelegation | undefined;
  attention?: ProjectAttention | undefined;
  machineLabels?: ReadonlyMap<string, string> | undefined;
  onOpenThread: (thread: EnvironmentThreadShell) => void;
  /** Puts a request in the coordinator's composer; absent when the person cannot send. */
  onAsk?: ((prompt: string) => void) | undefined;
  /**
   * The increment whose view is open, from the page's navigation state, so
   * back closes it and a link can name it. Without `onOpenIncrement` the pane
   * keeps it itself.
   */
  filterRoute?: BoardFilterRoute | undefined;
  openIncrement?: string | null | undefined;
  /** Opens a card's view, or closes it with null; `replace` when walking from card to card. */
  onOpenIncrement?:
    | ((incrementId: string | null, options?: { readonly replace?: boolean }) => void)
    | undefined;
  /** Names the view's layout instead of measuring the panel (tests, fixtures). */
  layout?: BoardViewLayout | undefined;
  /** Names whether the groups sit side by side instead of measuring (tests, fixtures). */
  columns?: boolean | undefined;
}

const STATUS_LABELS = {
  all: "All statuses",
  pending: "Pending",
  active: "Active",
  "in-review": "In review",
  "needs-you": "Needs you",
  done: "Done",
};
const groupStatus: Record<BoardGroupId, string> = {
  planned: "pending",
  active: "active",
  readyToPost: "in-review",
  review: "in-review",
  done: "done",
  parked: "pending",
  scheduled: "pending",
  needsFix: "active",
  needsYou: "needs-you",
};

export function BoardPane(props: BoardPaneProps) {
  if (props.specweave) return <BoardCards {...props} />;
  return (
    <>
      <ProjectPaneBar {...props.bar} />
      <div
        className="sws-threads-body sws-board"
        id="sws-pane-board"
        role="tabpanel"
        aria-labelledby="sws-pane-tab-board"
      >
        {props.setup}
      </div>
    </>
  );
}

function BoardCards({
  environmentId,
  projectId,
  workspaceRoot,
  bar,
  threads,
  reviewCandidates,
  coordinatorIds,
  delegation,
  attention,
  machineLabels,
  onOpenThread,
  onAsk,
  filterRoute,
  openIncrement,
  onOpenIncrement,
  layout: namedLayout,
  columns: namedColumns,
}: BoardPaneProps) {
  const [filter, setFilter] = useState("");
  const [searched, setSearched] = useState("");
  const [doneLimit, setDoneLimit] = useState(PROJECT_BOARD_DONE_DEFAULT);
  const [shown, setShown] = useState<Partial<Record<BoardGroupId, number>>>({});
  const [machineChoice, setMachineChoice] = useState<string | null>(null);
  const [healthChoice, setHealthChoice] = useState<BoardHealthFilterId | null>(null);
  const [kindChoice, setKindChoice] = useState<BoardKindFilterId>("all");
  const { kind: workKind, status, change } = useBoardFilters(environmentId, projectId, filterRoute);
  const [movingId, setMovingId] = useState<string | null>(null);
  const [moveNotice, setMoveNotice] = useState<string | null>(null);
  const [draggedId, setDraggedId] = useState<string | null>(null);
  const [dragOverGroup, setDragOverGroup] = useState<BoardGroupId | null>(null);
  const boardMoveCommand = useAtomCommand(projectWorkspace.boardMove, {
    label: "Move increment",
    reportFailure: false,
  });
  const [foldedByProject, setFoldedByProject] = useLocalStorage<
    Readonly<Record<string, ReadonlyArray<string>>>,
    Readonly<Record<string, ReadonlyArray<string>>>
  >(FOLDED_STORAGE_KEY, {}, FoldedSchema);
  const foldKey = `${environmentId}:${projectId}`;
  const folds = foldedByProject[foldKey] ?? NO_FOLDS;
  // A column is open until it is folded; a drawer is folded until it is
  // opened. Each is remembered by the one name that says it left its default.
  const storedFolded = useCallback(
    (group: BoardGroupId) => folds.includes(foldName(group)) !== boardGroupIsShelf(group),
    [folds],
  );
  const setGroupFolded = useCallback(
    (group: BoardGroupId, fold: boolean) =>
      setFoldedByProject((current) => {
        const { [foldKey]: held = NO_FOLDS, ...rest } = current;
        const name = foldName(group);
        const next = held.filter((entry) => entry !== name);
        if (fold !== boardGroupIsShelf(group)) next.push(name);
        return next.length === 0 ? rest : { ...rest, [foldKey]: next };
      }),
    [foldKey, setFoldedByProject],
  );
  const [opened, setOpened] = useState<{
    files: ReadonlyArray<BoardViewFile>;
    path: string;
    /** Which copy of the increment a file comes from. */
    where: (path: string) => string;
  } | null>(null);
  useEffect(() => {
    const next = filter.trim();
    if (next === searched) return;
    const timer = window.setTimeout(() => {
      setSearched(next);
      // A new search starts each column at its first page again.
      setShown({});
      setDoneLimit(PROJECT_BOARD_DONE_DEFAULT);
    }, 250);
    return () => window.clearTimeout(timer);
  }, [filter, searched]);
  const query = useEnvironmentQuery(
    useMemo(
      () =>
        projectWorkspace.board({
          environmentId,
          input: {
            projectId,
            ...(searched === "" ? {} : { query: searched }),
            ...(doneLimit === PROJECT_BOARD_DONE_DEFAULT ? {} : { doneLimit }),
          },
        }),
      [doneLimit, environmentId, projectId, searched],
    ),
  );
  // A new search or a longer Done column starts a fresh query; keep the last
  // reply on screen until it lands, so the board does not blank.
  const [data, setData] = useState(query.data);
  const [dataRevision, setDataRevision] = useState(0);
  if (query.data && query.data !== data) {
    setData(query.data);
    setDataRevision((n) => n + 1);
  }
  const working = useBoardThreads({
    environmentId,
    threads,
    allShells: reviewCandidates,
    machineLabels,
    coordinatorIds,
    delegation,
    attention,
  });

  // Planned cards a thread is at work on show in Active. Within one board
  // refresh a card only moves in; each refresh settles on the threads' state
  // then, so a thread that flips between working and idle does not move it.
  const [promotions, setPromotions] = useState(NO_BOARD_PROMOTIONS);
  const evidence = useMemo(
    () => boardThreadEvidence(data?.cards ?? [], working.byIncrement),
    [data, working.byIncrement],
  );
  const latestEvidence = useRef(evidence);
  useEffect(() => {
    latestEvidence.current = evidence;
    setPromotions((held) => nextBoardPromotions(held, held.revision, evidence));
  }, [evidence]);
  const settlePromotions = useCallback(
    () =>
      setPromotions((held) => nextBoardPromotions(held, held.revision + 1, latestEvidence.current)),
    [],
  );
  const threadsAnswered = working.answered;
  useEffect(() => {
    if (threadsAnswered) settlePromotions();
  }, [settlePromotions, threadsAnswered]);
  const refresh = query.refresh;
  useEffect(() => {
    const timer = window.setInterval(() => {
      if (document.visibilityState !== "visible") return;
      settlePromotions();
      refresh();
    }, BOARD_REFRESH_MS);
    return () => window.clearInterval(timer);
  }, [refresh, settlePromotions]);

  const openLink = useOpenLink(null);
  const onOpenLink = useCallback(
    (url: string) => void openLink(url).catch(() => undefined),
    [openLink],
  );
  const now = useLifecycleNow(reviewCandidates ?? threads);
  const board = useMemo(
    () => (data ? boardWithPromotions(data, promotions.ids) : null),
    [data, promotions.ids],
  );
  // Cards whose thread waits on the person, read from the live thread list on
  // every render: Needs you lists them, and lets go as soon as they are answered.
  const waitingIds = useMemo(
    () => boardWaitingEvidence(board?.cards ?? [], working.byIncrement),
    [board, working.byIncrement],
  );
  const projects = useProjects();
  const { environments } = useEnvironments();
  const runner = useMemo(() => {
    const connectedById = new Map(
      environments.map((env) => [env.environmentId, env.connection?.phase === "connected"]),
    );
    return routineRunnerOf(
      projects.find((p) => p.environmentId === environmentId && p.id === projectId),
      projects,
      (member) => connectedById.get(member.environmentId) === true,
    );
  }, [environmentId, environments, projectId, projects]);
  const runnerEnvironmentId = runner?.online ? runner.member.environmentId : environmentId;
  const runnerProjectId = runner?.online ? runner.member.id : projectId;
  const routinesAtom = useMemo(
    () =>
      typeof serverEnvironment?.scheduledTasksLive === "function"
        ? serverEnvironment.scheduledTasksLive({ environmentId: runnerEnvironmentId, input: {} })
        : null,
    [runnerEnvironmentId],
  );
  const hereRoutinesAtom = useMemo(
    () =>
      runner?.online && typeof serverEnvironment?.scheduledTasksLive === "function"
        ? serverEnvironment.scheduledTasksLive({ environmentId, input: {} })
        : null,
    [environmentId, runner?.online],
  );
  const routinesQuery = useEnvironmentQuery(routinesAtom);
  const hereRoutinesQuery = useEnvironmentQuery(hereRoutinesAtom);
  const routineTasks = useMemo(() => {
    const listed = (
      Array.isArray(routinesQuery.data?.tasks) ? routinesQuery.data.tasks : []
    ).filter((t) => t.projectId === runnerProjectId);
    const main = (runner ? listed.filter(routineFollowsCoordinator) : listed).map((t) => ({
      ...t,
      environmentId: runnerEnvironmentId,
    }));
    const here = runner
      ? (runner.online
          ? (Array.isArray(hereRoutinesQuery.data?.tasks)
              ? hereRoutinesQuery.data.tasks
              : []
            ).filter((t) => t.projectId === projectId)
          : listed
        )
          .filter((t) => !routineFollowsCoordinator(t))
          .map((t) => ({ ...t, environmentId }))
      : [];
    return [...main, ...here];
  }, [
    environmentId,
    hereRoutinesQuery.data,
    projectId,
    routinesQuery.data,
    runner,
    runnerEnvironmentId,
    runnerProjectId,
  ]);
  const threadShellsById = useMemo(() => {
    const map = new Map<string, EnvironmentThreadShell>();
    for (const thread of threads) {
      if (thread.deletedAt != null) continue;
      map.set(`${thread.environmentId}\u0000${thread.id}`, thread);
    }
    return map;
  }, [threads]);
  const threadsById = useMemo(() => {
    const map = new Map<string, { tone: string; status: string; needsYou: boolean }>();
    for (const thread of threads) {
      if (thread.deletedAt != null) continue;
      const tone = threadTone(thread);
      const leadId = attentionLeadThreadId(thread);
      const lead =
        leadId === null
          ? undefined
          : threadShellsById.get(`${thread.environmentId}\u0000${leadId}`);
      const coordinatorThreadId = leadId !== null && coordinatorIds?.has(leadId) ? leadId : null;
      map.set(`${thread.environmentId}\u0000${thread.id}`, {
        tone,
        status: threadStatusWord(thread) ?? "",
        needsYou: projectThreadGroup(thread, false, { lead, coordinatorThreadId }) === "Needs you",
      });
    }
    // A thread an increment links reads as the board reads it: a host that
    // cannot be reached makes it unknown, never a question to answer.
    for (const list of working.byIncrement.values())
      for (const entry of list)
        map.set(`${entry.thread.environmentId}\u0000${entry.thread.id}`, {
          tone: entry.tone,
          status: entry.status ?? "",
          needsYou: entry.needsYou === true,
        });
    return map;
  }, [coordinatorIds, threadShellsById, threads, working.byIncrement]);
  const reviewThreadIdsFor = useCallback(
    (cards: ReadonlyArray<ProjectBoardCard>) => {
      const ids = new Set<string>();
      for (const card of cards) {
        const list = working.byIncrement.get(card.incrementId);
        if (!list) continue;
        for (const entry of list) {
          ids.add(`${entry.thread.environmentId}\u0000${entry.thread.id}`);
        }
      }
      return ids;
    },
    [working.byIncrement],
  );
  const openCards = useMemo(
    () => (board?.cards ?? []).filter((card) => card.column !== "done"),
    [board],
  );
  const openThreadIds = useMemo(
    () => reviewThreadIdsFor(openCards),
    [openCards, reviewThreadIdsFor],
  );
  const allRoutines = useMemo(
    () => boardExceptionRoutines(routineTasks, null, threadsById, openThreadIds, true),
    [openThreadIds, routineTasks, threadsById],
  );
  const routinesOnly = useMemo(
    () => boardExceptionRoutines(routineTasks, null, threadsById, EMPTY_THREAD_IDS, true),
    [routineTasks, threadsById],
  );
  const searchedAllRoutines = useMemo(() => {
    const needle = searched.toLowerCase();
    if (needle === "") return allRoutines;
    return allRoutines.filter(
      (routine) =>
        routine.title.toLowerCase().includes(needle) ||
        routine.reason.toLowerCase().includes(needle) ||
        routine.statusLabel.toLowerCase().includes(needle),
    );
  }, [allRoutines, searched]);
  const searchedRoutinesOnly = useMemo(() => {
    const needle = searched.toLowerCase();
    if (needle === "") return routinesOnly;
    return routinesOnly.filter(
      (routine) =>
        routine.title.toLowerCase().includes(needle) ||
        routine.reason.toLowerCase().includes(needle) ||
        routine.statusLabel.toLowerCase().includes(needle),
    );
  }, [routinesOnly, searched]);
  const kindCounts = useMemo(
    () => ({
      ...boardKindCounts(openCards, searchedAllRoutines),
      routines: searchedRoutinesOnly.length,
    }),
    [openCards, searchedAllRoutines, searchedRoutinesOnly.length],
  );
  const groups = useMemo(() => boardGroups(board?.cards ?? [], waitingIds), [board, waitingIds]);
  const counts = useMemo(
    () => (board ? boardGroupCounts(board.counts, board.cards, waitingIds) : null),
    [board, waitingIds],
  );
  const routineHealthCounts = useMemo(() => {
    let needsYou = 0;
    let readyToPost = 0;
    for (const routine of searchedAllRoutines) {
      const target = boardRoutineGroup(routine);
      if (target === "needsYou") needsYou += 1;
      else if (target === "readyToPost") readyToPost += 1;
    }
    return { needsYou, readyToPost };
  }, [searchedAllRoutines]);
  const healthOptions = useMemo(
    () =>
      board ? boardHealthOptions(board.cards, working.byIncrement, now, routineHealthCounts) : [],
    [board, routineHealthCounts, now, working.byIncrement],
  );
  const moveCard = useCallback(
    async (incrementId: string, target: ProjectBoardMoveTarget) => {
      if (movingId !== null) return;
      setMoveNotice(null);
      setMovingId(incrementId);
      try {
        const result = await boardMoveCommand({
          environmentId,
          input: { projectId, incrementId, target },
        });
        if (result._tag === "Success") {
          refresh();
        } else {
          const error = squashAtomCommandFailure(result);
          setMoveNotice(
            error instanceof Error
              ? error.message
              : typeof error === "string" && error.trim() !== ""
                ? error
                : "Could not move increment.",
          );
        }
      } finally {
        setMovingId(null);
      }
    },
    [boardMoveCommand, environmentId, movingId, projectId, refresh],
  );
  const draggedCard = useMemo(
    () =>
      draggedId && board ? (board.cards.find((c) => c.incrementId === draggedId) ?? null) : null,
    [board, draggedId],
  );
  const onCardDragStart = useCallback((event: DragEvent<HTMLElement>, card: ProjectBoardCard) => {
    setDraggedId(card.incrementId);
    setDragOverGroup(null);
    setMoveNotice(null);
    event.dataTransfer.effectAllowed = "move";
    event.dataTransfer.setData("text/plain", card.incrementId);
  }, []);
  // The refused group the card was last over. A refused group sets dropEffect
  // "none", so the browser never fires its drop: the reason is given at
  // dragend instead. A ref, not state: dragleave and dragend can land before a
  // render, and a handled drop clears it so the reason is said once.
  const refusedOver = useRef<BoardGroupId | null>(null);
  const onCardDragEnd = useCallback(() => {
    const group = refusedOver.current;
    refusedOver.current = null;
    if (draggedCard && group !== null) {
      const refusal = boardDropRefusalReason(draggedCard, group, waitingIds);
      if (refusal) setMoveNotice(refusal);
    }
    setDraggedId(null);
    setDragOverGroup(null);
  }, [draggedCard, waitingIds]);
  const onGroupDragOver = useCallback(
    (group: BoardGroupId, event: DragEvent<HTMLElement>) => {
      if (!draggedCard) return;
      event.preventDefault();
      const allowed = boardDropTargetAllowed(draggedCard, group) !== null;
      event.dataTransfer.dropEffect = allowed ? "move" : "none";
      refusedOver.current = allowed ? null : group;
      if (dragOverGroup !== group) setDragOverGroup(group);
    },
    [dragOverGroup, draggedCard],
  );
  const onGroupDragLeave = useCallback(
    (group: BoardGroupId, event: DragEvent<HTMLElement>) => {
      if (dragOverGroup !== group) return;
      const related = event.relatedTarget as Node | null;
      if (related && event.currentTarget.contains(related)) return;
      // Moved onto something else on the page: letting go there is no refused drop.
      if (related !== null && refusedOver.current === group) refusedOver.current = null;
      setDragOverGroup(null);
    },
    [dragOverGroup],
  );
  const onGroupDrop = useCallback(
    (group: BoardGroupId, event: DragEvent<HTMLElement>) => {
      event.preventDefault();
      refusedOver.current = null;
      const card = draggedCard;
      setDraggedId(null);
      setDragOverGroup(null);
      if (!card) return;
      const target = boardDropTargetAllowed(card, group);
      if (target !== null) {
        void moveCard(card.incrementId, target);
        return;
      }
      const refusal = boardDropRefusalReason(card, group, waitingIds);
      if (refusal) setMoveNotice(refusal);
    },
    [draggedCard, moveCard, waitingIds],
  );
  // The legend: shown whenever a card can carry a machine's color on its edge.
  const showMachines = useMemo(() => {
    if (working.multiMachine) return true;
    for (const threads of working.byIncrement.values())
      if (threads.some((entry) => entry.machine.moved && entry.tone !== "resolved")) return true;
    return false;
  }, [working.byIncrement, working.multiMachine]);
  const machineOptions = useMemo(
    () =>
      showMachines && board
        ? boardMachineOptions(board.cards, working.byIncrement, working.answered)
        : [],
    [board, showMachines, working.answered, working.byIncrement],
  );
  // A choice whose machine has no card left would hide the whole board. It
  // lets go, so a thread that starts there later does not narrow it unasked;
  // but only once the threads have answered, never on a half-read list. A
  // search that leaves the machine no match lets it go too: an empty board
  // would read as "not found" while the match sits on another machine.
  // While the threads are read again the choice holds, so the board does not
  // widen and narrow under the person. A choice stays valid as the only entry.
  const offered = machineOptions.some((option) => option.id === machineChoice);
  const filterableMachines = useMemo(
    () => new Set(machineOptions.map((option) => option.id)),
    [machineOptions],
  );
  const machine = offered || !working.answered ? machineChoice : null;
  if (machineChoice !== null && !offered && board !== null && working.answered)
    setMachineChoice(null);
  // A search looks inside folded groups too; hiding a match would read as "not found".
  const searching = filter.trim() !== "" || searched !== "";
  const filtered =
    workKind !== "all" ||
    status !== "all" ||
    machine !== null ||
    healthChoice !== null ||
    kindChoice !== "all";
  const held = useMemo(() => {
    const result = {} as Record<BoardGroupId, ProjectBoardCard[]>;
    for (const group of BOARD_GROUPS)
      result[group] = !filtered
        ? groups[group]
        : groups[group].filter((card) => {
            const cardThreads = working.byIncrement.get(card.incrementId) ?? NO_THREADS;
            return (
              (workKind === "all" || (card.workKind ?? boardWorkKind(card)) === workKind) &&
              (status === "all" || groupStatus[group] === status) &&
              boardCardMatchesKind(card, kindChoice) &&
              boardCardOnMachine(card, cardThreads, machine) &&
              boardCardMatchesHealth(card, cardThreads, healthChoice, now)
            );
          });
    return result;
  }, [
    filtered,
    groups,
    healthChoice,
    kindChoice,
    workKind,
    status,
    machine,
    now,
    working.byIncrement,
  ]);
  // A health filter opens a drawer that holds a match, as a search opens every
  // group: "Needs fix 20" over a folded drawer would show nothing.
  const forcedOpen = useCallback(
    (group: BoardGroupId) =>
      boardGroupIsShelf(group) && healthChoice !== null && held[group].length > 0,
    [healthChoice, held],
  );
  const isFolded = useCallback(
    (group: BoardGroupId) => !searching && !forcedOpen(group) && storedFolded(group),
    [forcedOpen, searching, storedFolded],
  );
  const listed = useMemo(() => {
    const result = {} as Record<BoardGroupId, ProjectBoardCard[]>;
    for (const group of BOARD_GROUPS)
      result[group] = isFolded(group)
        ? []
        : held[group].slice(0, shown[group] ?? BOARD_COLUMN_PAGE);
    return result;
  }, [held, isFolded, shown]);
  const visibleRoutines = useMemo(() => {
    if (machine !== null) return [];
    if (healthChoice !== null && healthChoice !== "needsYou" && healthChoice !== "readyToPost") {
      return [];
    }
    const sourceRoutines = kindChoice === "routines" ? searchedRoutinesOnly : searchedAllRoutines;
    return sourceRoutines.filter((routine) => {
      const target = boardRoutineGroup(routine);
      if (status !== "all" && groupStatus[target] !== status) return false;
      if (workKind !== "all" && boardWorkKind({ title: routine.title }) !== workKind) return false;
      if (healthChoice === "needsYou" && target !== "needsYou") return false;
      if (healthChoice === "readyToPost" && target !== "readyToPost") return false;
      if (!boardRoutineMatchesKind(routine, kindChoice)) return false;
      return true;
    });
  }, [
    searchedAllRoutines,
    searchedRoutinesOnly,
    healthChoice,
    kindChoice,
    workKind,
    status,
    machine,
  ]);
  const pullRequestStates = useMemo(() => boardPullRequestStates(threads), [threads]);

  // The open increment: the page's navigation state when it gives one, else our own.
  const [ownOpen, setOwnOpen] = useState<string | null>(null);
  const openId = (onOpenIncrement ? (openIncrement ?? null) : ownOpen) || null;
  const openCard = useCallback(
    (incrementId: string | null, options?: { readonly replace?: boolean }) => {
      if (onOpenIncrement) onOpenIncrement(incrementId, options);
      else setOwnOpen(incrementId);
    },
    [onOpenIncrement],
  );
  const [body, setBody] = useState<HTMLDivElement | null>(null);
  const measured = useBoardLayout(body, { view: namedLayout, columns: namedColumns });
  const knownLayout = measured.view;
  const layout = knownLayout ?? "full";
  const viewOpen = openId !== null && board !== null;
  // Beside the open view the board is a stacked list, whatever the panel's width.
  const sideBySide = measured.columns && !viewOpen;
  const scroll = useBoardScroll({
    environmentId,
    projectId,
    searchKey: searched,
    revision: dataRevision + promotions.revision,
    sideBySide,
    viewOpen,
  });
  const { bindStackContainer } = scroll;
  const bindBoardRoot = useCallback(
    (el: HTMLDivElement | null) => {
      setBody(el);
      if (!sideBySide && !viewOpen) bindStackContainer(el);
    },
    [bindStackContainer, sideBySide, viewOpen],
  );
  const bindBoardList = useCallback(
    (el: HTMLDivElement | null) => {
      if (!sideBySide && viewOpen && layout === "split") bindStackContainer(el);
    },
    [bindStackContainer, layout, sideBySide, viewOpen],
  );
  const viewId = useId();
  const heading = useRef<HTMLHeadingElement>(null);
  const openedCard = openId === null ? null : board?.cards.find((c) => c.incrementId === openId);
  const openedGroup = openedCard ? boardCardGroup(openedCard, waitingIds) : null;

  // An increment opened by a link or by going back, in a folded group: the
  // group opens at once, so it never waits on a machine that does not answer.
  // One later move is followed, the threads' own: a planned card they find at
  // work goes to Active, so the fold it opened is given back and Active opens
  // instead. Any other change of group, while its view is open, unfolds
  // nothing; and once the person folds or unfolds by hand the card's group,
  // or the group a promotion would move it to, those are theirs: nothing is
  // followed or given back after that.
  const revealed = useRef<{
    id: string;
    group: BoardGroupId | null;
    opened: boolean;
    settled: boolean;
  } | null>(null);
  const openedColumn =
    openId === null ? null : data?.cards.find((card) => card.incrementId === openId)?.column;
  const openedPromoted = openId !== null && promotions.ids.has(openId);
  const groupSettled =
    openId !== null &&
    (openedColumn !== "planned" ||
      openedPromoted ||
      ((working.answered || working.cut) && !evidence.includes(openId)));
  useEffect(() => {
    if (openId === null) {
      revealed.current = null;
      return;
    }
    if (revealed.current?.id !== openId)
      revealed.current = { id: openId, group: null, opened: false, settled: false };
    const state = revealed.current;
    if (state.settled || openedGroup === null) return;
    if (state.group === null) {
      state.opened = storedFolded(openedGroup);
      if (state.opened) setGroupFolded(openedGroup, false);
      state.group = openedGroup;
    } else if (state.group !== openedGroup) {
      // The board moved the card. Only the threads' promotion is followed.
      if (openedPromoted && openedColumn === "planned") {
        if (state.opened) setGroupFolded(state.group, true);
        if (storedFolded(openedGroup)) setGroupFolded(openedGroup, false);
      }
      state.settled = true;
      return;
    }
    if (groupSettled) state.settled = true;
  }, [
    groupSettled,
    openId,
    openedColumn,
    openedGroup,
    openedPromoted,
    setGroupFolded,
    storedFolded,
  ]);
  const toggleGroup = (group: BoardGroupId, folded: boolean) => {
    // The card's group, or the one the threads would move a planned card to.
    const follow = revealed.current;
    if (follow && (follow.group === group || (follow.group === "planned" && group === "active")))
      follow.settled = true;
    setGroupFolded(group, folded);
  };

  // The cards on screen in reading order; with the view open that is the stacked list.
  const walk = useMemo(
    () => BOARD_GROUPS.flatMap((group) => listed[group].map((card) => card.incrementId)),
    [listed],
  );
  const walkIndex = openId === null ? -1 : walk.indexOf(openId);
  const step = (offset: -1 | 1) => {
    // A card the search or the filter hid is not listed: start from the top.
    const next = walkIndex === -1 ? (offset === 1 ? walk[0] : undefined) : walk[walkIndex + offset];
    return next === undefined ? null : () => openCard(next, { replace: true });
  };

  // In the panel-filling layout the list is gone, so the keyboard goes to the
  // view. Beside the board, focus stays on the card: Up and Down keep walking.
  useEffect(() => {
    if (viewOpen && knownLayout === "full") heading.current?.focus();
  }, [knownLayout, openId, viewOpen]);
  // Closing hands the keyboard back to the card, or to its group's heading
  // when a search, a fold, the filter or a refresh took the card away.
  const closed = useRef<{ id: string; group: BoardGroupId | null } | null>(null);
  useEffect(() => {
    if (openId !== null) {
      closed.current = { id: openId, group: openedGroup ?? closed.current?.group ?? null };
      return;
    }
    const last = closed.current;
    closed.current = null;
    if (last === null || body === null) return;
    const active = document.activeElement;
    // Only when the keyboard was here: never take it from the composer.
    if (active !== null && active !== document.body && !body.contains(active)) return;
    const target =
      [...body.querySelectorAll<HTMLElement>("[data-board-card]")].find(
        (node) => node.dataset.boardCard === last.id,
      ) ??
      body.querySelector<HTMLElement>(`[data-group="${last.group ?? ""}"] .sws-group-bar`) ??
      body.querySelector<HTMLElement>(".sws-board-group .sws-group-bar");
    target?.focus({ preventScroll: true });
  }, [body, openId, openedGroup]);

  // A refresh can move or remove the card the keyboard is on. Focus then goes
  // to the card in its new place, or to the heading of the group it was in,
  // instead of falling to the page.
  const focused = useRef<{ id: string; group: string } | null>(null);
  useEffect(() => {
    const last = focused.current;
    if (last === null || body === null) return;
    const active = document.activeElement;
    if (active !== null && active !== document.body && active.isConnected) return;
    focused.current = null;
    const target =
      [...body.querySelectorAll<HTMLElement>("[data-board-card]")].find(
        (node) => node.dataset.boardCard === last.id,
      ) ??
      body.querySelector<HTMLElement>(`[data-group="${last.group}"] .sws-group-bar`) ??
      body.querySelector<HTMLElement>(".sws-board-group .sws-group-bar");
    target?.focus({ preventScroll: true });
  });

  const onKeyDown = (event: KeyboardEvent<HTMLDivElement>) => {
    if (event.defaultPrevented || event.metaKey || event.ctrlKey || event.altKey) return;
    // A menu a card opened lives outside the pane; its keys are its own.
    if (body === null || !body.contains(event.target as Node)) return;
    if (event.key === "Escape") {
      if (!viewOpen || event.shiftKey) return;
      event.preventDefault();
      event.stopPropagation();
      openCard(null, { replace: true });
      return;
    }
    if (event.key !== "ArrowDown" && event.key !== "ArrowUp") return;
    // Arrows walk cards only from the card list: the search box, the pane's
    // buttons and everything inside the view keep them.
    const from = (event.target as HTMLElement).closest<HTMLElement>(".sws-board-card");
    const current = from?.querySelector<HTMLElement>("[data-board-card]") ?? null;
    if (current === null) return;
    // The groups are in the document in the order they are shown.
    const cards = [...body.querySelectorAll<HTMLElement>("[data-board-card]")];
    const next = cards[cards.indexOf(current) + (event.key === "ArrowDown" ? 1 : -1)];
    event.preventDefault();
    if (next === undefined) return;
    next.focus();
    const id = next.dataset.boardCard;
    if (viewOpen && id) openCard(id, { replace: true });
  };

  // A drawer with nothing in it is not drawn: an empty bar would only add noise.
  // Under a machine or health filter that is what the filter keeps: "Parked 0"
  // over a filtered board says nothing.
  const shelfShown = (group: BoardGroupId) => {
    const routineCount = visibleRoutines.filter((r) => boardRoutineGroup(r) === group).length;
    return (filtered ? held[group].length : (counts?.[group] ?? 0)) + routineCount > 0;
  };
  const renderGroup = (group: BoardGroupId) => {
    if (board === null) return null;
    if (status !== "all" && groupStatus[group] !== status) return null;
    const shelf = boardGroupIsShelf(group);
    if (shelf && !shelfShown(group)) return null;
    const groupRoutines = visibleRoutines.filter((routine) => boardRoutineGroup(routine) === group);
    // Needs you and Ready to post appear only when they hold cards or surfaced routines.
    if (group === "needsYou" && held.needsYou.length === 0 && groupRoutines.length === 0)
      return null;
    if (group === "readyToPost" && held.readyToPost.length === 0 && groupRoutines.length === 0)
      return null;

    const total = counts?.[group] ?? 0;
    const folded = isFolded(group);
    const limit = shown[group] ?? BOARD_COLUMN_PAGE;
    // Finished work is not narrowed by open-work filters (machine, health, or kind).
    // Its count stays the whole count.
    const unsorted =
      group === "done" && (machine !== null || healthChoice !== null || kindChoice !== "all");
    const displayedCount =
      !filtered || unsorted
        ? total + groupRoutines.length
        : held[group].length + groupRoutines.length;
    const more = unsorted
      ? null
      : boardColumnMore({
          column: group,
          held: held[group].length,
          shown: limit,
          loaded: groups[group].length,
          total: board.counts.done,
        });
    const dropState =
      draggedCard && dragOverGroup === group
        ? boardDropTargetAllowed(draggedCard, group) !== null
          ? "allowed"
          : group !== boardCardGroup(draggedCard, waitingIds)
            ? "refused"
            : undefined
        : undefined;
    return (
      <BoardGroupSection
        key={group}
        group={group}
        label={BOARD_GROUP_LABELS[group]}
        count={displayedCount}
        folded={folded}
        locked={searching || forcedOpen(group)}
        note={
          shelf ? BOARD_SHELF_NOTES[group] : group === "needsYou" ? BOARD_NEEDS_YOU_NOTE : undefined
        }
        dropState={dropState}
        onDragOver={(event) => onGroupDragOver(group, event)}
        onDragLeave={(event) => onGroupDragLeave(group, event)}
        onDrop={(event) => onGroupDrop(group, event)}
        bodyRef={
          sideBySide && !shelf && group !== "needsYou" ? scroll.bindColumnBody(group) : undefined
        }
        onBodyScroll={
          sideBySide && !shelf && group !== "needsYou"
            ? (event) => scroll.onColumnScroll(group, event)
            : undefined
        }
        onToggle={() => toggleGroup(group, !folded)}
      >
        <div className="sws-board-cards">
          {!folded
            ? groupRoutines.map((routine) => (
                <BoardRoutineCard
                  key={JSON.stringify([routine.environmentId, routine.id])}
                  routine={routine}
                  now={now}
                  thread={
                    routine.threadId !== null
                      ? (threadShellsById.get(
                          `${routine.environmentId ?? environmentId}\u0000${routine.threadId}`,
                        ) ?? null)
                      : null
                  }
                  onOpenThread={onOpenThread}
                />
              ))
            : null}
          {listed[group].map((card) => (
            <BoardCard
              key={card.incrementId}
              card={card}
              open={openId === card.incrementId}
              threads={working.byIncrement.get(card.incrementId) ?? NO_THREADS}
              threadsAnswered={working.answered}
              multiMachine={working.multiMachine}
              now={now}
              viewId={viewId}
              pullRequestStates={pullRequestStates}
              selectedMachine={machine ?? undefined}
              filterableMachines={
                group !== "done" &&
                showMachines &&
                working.answered &&
                (machineOptions.length > 1 || machine !== null)
                  ? filterableMachines
                  : undefined
              }
              moving={movingId === card.incrementId}
              dragging={draggedId === card.incrementId}
              showKindBadge
              onOpen={openCard}
              onOpenThread={onOpenThread}
              onOpenLink={onOpenLink}
              onPickMachine={
                group !== "done" &&
                showMachines &&
                working.answered &&
                (machineOptions.length > 1 || machine !== null)
                  ? (machineId) =>
                      setMachineChoice((current) => (current === machineId ? null : machineId))
                  : undefined
              }
              onAsk={onAsk}
              onMove={(incrementId, target) => void moveCard(incrementId, target)}
              onDragStart={onCardDragStart}
              onDragEnd={onCardDragEnd}
            />
          ))}
        </div>
        {unsorted ? (
          <p className="sws-board-group-note">
            {machine !== null
              ? "Finished work is not sorted by machine. Choose All to see it."
              : "Finished work is hidden while an open-work filter is active. Choose All to see it."}
          </p>
        ) : null}
        {more ? (
          <button
            type="button"
            className="sws-board-more"
            disabled={more.kind === "older" && query.isPending}
            onClick={() => {
              if (more.kind === "older") {
                setDoneLimit((value) => Math.min(PROJECT_BOARD_DONE_MAX, value + BOARD_DONE_STEP));
                setShown((value) => ({ ...value, done: limit + BOARD_DONE_STEP }));
              } else {
                setShown((value) => ({ ...value, [group]: limit + BOARD_COLUMN_PAGE }));
              }
            }}
          >
            {more.label}
          </button>
        ) : null}
      </BoardGroupSection>
    );
  };

  return (
    <>
      <ProjectPaneBar {...bar} />
      <div
        className="sws-threads-body sws-board"
        id="sws-pane-board"
        role="tabpanel"
        aria-labelledby="sws-pane-tab-board"
        data-view={viewOpen ? layout : undefined}
        data-layout={sideBySide ? "columns" : "stack"}
        ref={bindBoardRoot}
        onScroll={!sideBySide && !viewOpen ? scroll.onStackScroll : undefined}
        onKeyDown={onKeyDown}
      >
        <div
          className="sws-board-list"
          ref={bindBoardList}
          onScroll={
            !sideBySide && viewOpen && layout === "split" ? scroll.onStackScroll : undefined
          }
          onFocus={(event) => {
            const card = (event.target as HTMLElement).closest<HTMLElement>(".sws-board-card");
            const group = card?.closest<HTMLElement>("[data-group]")?.dataset.group;
            const id = card?.dataset.increment;
            focused.current = id && group ? { id, group } : null;
          }}
          onBlur={() => {
            focused.current = null;
          }}
        >
          <div className="sws-board-tools">
            <label className="sws-find">
              <SearchIcon aria-hidden />
              <input
                type="search"
                aria-label="Find an increment"
                placeholder="Find an increment"
                value={filter}
                onChange={(event) => setFilter(event.target.value)}
                onKeyDown={(event) => {
                  if (event.key !== "Escape" || filter === "") return;
                  event.stopPropagation();
                  setFilter("");
                }}
              />
            </label>
            <div className="sws-board-work-filters">
              <label>
                Kind{" "}
                <select
                  aria-label="Kind"
                  value={workKind}
                  onChange={(event) =>
                    change({ kind: WORK_KINDS.find((k) => k === event.target.value) ?? "all" })
                  }
                >
                  {WORK_KINDS.map((k) => (
                    <option key={k} value={k}>
                      {k === "all" ? "All kinds" : workKindLabels[k]}
                    </option>
                  ))}
                </select>
              </label>
              <label>
                Status{" "}
                <select
                  aria-label="Status"
                  value={status}
                  onChange={(event) =>
                    change({ status: STATUSES.find((s) => s === event.target.value) ?? "all" })
                  }
                >
                  {STATUSES.map((s) => (
                    <option key={s} value={s}>
                      {STATUS_LABELS[s]}
                    </option>
                  ))}
                </select>
              </label>
            </div>
          </div>
          {board !== null ? (
            <BoardSummary
              notDone={boardNotDone(board)}
              routines={searchedAllRoutines.length}
              behind={board.behind}
              now={now}
            />
          ) : null}
          {board !== null ? (
            <BoardKindStrip counts={kindCounts} pick={kindChoice} onPick={setKindChoice} />
          ) : null}
          {board !== null &&
          (!boardIsEmpty(board) || allRoutines.length > 0 || healthChoice !== null) ? (
            <BoardHealthStrip
              options={healthOptions}
              pick={healthChoice}
              onPick={setHealthChoice}
            />
          ) : null}
          {moveNotice ? (
            <div className="sws-board-move-notice" role="alert">
              <span>{moveNotice}</span>
              <button
                type="button"
                className="sws-board-move-dismiss"
                onClick={() => setMoveNotice(null)}
              >
                Dismiss
              </button>
            </div>
          ) : null}
          <BoardMachineLegend
            options={machineOptions}
            pick={machine}
            answered={working.answered}
            cut={working.cut}
            onPick={setMachineChoice}
          />
          {board === null ? (
            <p className="sws-empty sws-pane-empty" role="status">
              {query.error ? `The board could not be read: ${query.error}` : "Reading increments…"}
            </p>
          ) : boardIsEmpty(board) && visibleRoutines.length === 0 ? (
            searched === "" ? (
              <div className="sws-empty sws-pane-empty sws-board-empty" role="status">
                <p>{BOARD_EMPTY_TEXT}</p>
                {onAsk ? (
                  <Button size="sm" variant="outline" onClick={() => onAsk(BOARD_EMPTY_PROMPT)}>
                    {BOARD_EMPTY_ACTION}
                  </Button>
                ) : null}
              </div>
            ) : (
              <p className="sws-empty sws-pane-empty" role="status">
                {`No increment matches "${searched}".`}
              </p>
            )
          ) : sideBySide ? (
            <>
              <div className="sws-board-attention">{renderGroup("needsYou")}</div>
              {BOARD_SHELVES.some((group) => shelfShown(group)) ? (
                <div className="sws-board-shelves">{BOARD_SHELVES.map(renderGroup)}</div>
              ) : null}
              <div
                className="sws-board-columns"
                data-layout="columns"
                ref={scroll.bindColumnsTrack}
                onScroll={scroll.onColumnsTrackScroll}
              >
                {BOARD_GROUPS_WIDE.map(renderGroup)}
              </div>
            </>
          ) : (
            <div className="sws-board-columns" data-layout="stack">
              {BOARD_GROUPS.map(renderGroup)}
            </div>
          )}
        </div>
        {viewOpen && openId !== null ? (
          <BoardIncrementView
            reviewThreads={(reviewCandidates ?? threads).filter(
              (thread) =>
                thread.source?.deletedAt == null && thread.source?.reviewOf?.incrementId === openId,
            )}
            id={viewId}
            environmentId={environmentId}
            projectId={projectId}
            incrementId={openId}
            card={openedCard ?? null}
            supported={board.detail === true}
            movedByThreads={
              promotions.ids.has(openId) &&
              data?.cards.find((card) => card.incrementId === openId)?.column === "planned"
            }
            threads={working.byIncrement.get(openId) ?? NO_THREADS}
            showMachine={working.multiMachine}
            pullRequestStates={pullRequestStates}
            now={now}
            headingRef={heading}
            onClose={() => openCard(null, { replace: true })}
            onStep={{ previous: step(-1), next: step(1) }}
            onOpenThread={onOpenThread}
            onOpenLink={onOpenLink}
            onOpenFiles={(files, path, where) => setOpened({ files, path, where })}
            onAsk={onAsk}
          />
        ) : null}
      </div>
      {working.loaders}
      {opened ? (
        <LibraryFileViewer
          environmentId={environmentId}
          workspaceRoot={workspaceRoot}
          files={opened.files}
          path={opened.path}
          unreadableWhere={opened.where(opened.path)}
          onPath={(path) => setOpened({ ...opened, path })}
          onClose={() => setOpened(null)}
        />
      ) : null}
    </>
  );
}

const NO_THREADS: ReadonlyArray<never> = [];
