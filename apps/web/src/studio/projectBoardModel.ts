/**
 * The project panel's Board tab: SpecWeave increments as cards in Planned,
 * Active, Ready to close and Done, with a Needs you band above them for work
 * that waits on the person, and a health strip for Live, Needs you, Ready to
 * close, Blocked, Stalled and Not started. Pure rules only; the pane is
 * components/studio/shell/BoardPane.tsx and the cards come from `projects.board`.
 */
import {
  PROJECT_BOARD_COLUMNS,
  PROJECT_BOARD_DONE_MAX,
  type ProjectBoardCard,
  type ProjectBoardColumn,
  type ProjectBoardMoveTarget,
  type ProjectBoardResult,
  type ProjectBoardShelf,
  PROJECT_BOARD_SHELVES,
} from "@specweave-studio/contracts";
import {
  type BoardCardKind,
  classifyBoardCardKind,
  fixFirstReasonText,
  incrementShelf,
  isParkedIncrementStatus,
} from "@specweave-studio/shared/specweaveIncrement";

export const BOARD_COLUMN_LABELS: Record<ProjectBoardColumn, string> = {
  planned: "Planned",
  active: "Active",
  review: "Ready to close",
  done: "Done",
};

/** Cards a column shows before "Show more", and how many each click adds. */
export const BOARD_COLUMN_PAGE = 40;
/** Done cards each "Show older" click asks the server for on top of what it has. */
export const BOARD_DONE_STEP = 60;

/** `1334-direct-lan-path` → `1334`; a folder with no number keeps its name. */
export function incrementNumber(incrementId: string): string {
  return /^\d{4,}[A-Za-z]?/.exec(incrementId)?.[0] ?? incrementId;
}

/** The card's heading: its title, else the folder name without its number, in words. */
export function boardCardTitle(card: Pick<ProjectBoardCard, "incrementId" | "title">): string {
  if (card.title) return card.title;
  const rest = card.incrementId.slice(incrementNumber(card.incrementId).length).replace(/^-/, "");
  return rest ? rest.replaceAll("-", " ") : card.incrementId;
}

/** `https://github.com/acme/app/pull/371` → `#371`. */
export function pullRequestLabel(url: string): string {
  const number = /\/pull\/(\d+)/.exec(url)?.[1];
  return number ? `#${number}` : "PR";
}

export function boardProgress(tasks: ProjectBoardCard["tasks"]): {
  readonly label: string;
  readonly percent: number;
} | null {
  if (tasks.total <= 0) return null;
  const done = Math.min(tasks.done, tasks.total);
  return {
    label: `${done}/${tasks.total} ${tasks.total === 1 ? "task" : "tasks"}`,
    percent: Math.round((done / tasks.total) * 100),
  };
}

/**
 * What sits under a group's cards: more of what the client already holds,
 * then, for Done only, older cards the server has not sent yet.
 */
export function boardColumnMore(input: {
  readonly column: BoardGroupId;
  /** Cards of the group the board holds, after any filter. */
  readonly held: number;
  readonly shown: number;
  /** Done cards the server has sent, whatever a filter keeps; `held` when absent. */
  readonly loaded?: number;
  /** Done cards the server counts. */
  readonly total: number;
}): { readonly kind: "more" | "older"; readonly label: string } | null {
  const hidden = input.held - input.shown;
  if (hidden > 0) {
    return { kind: "more", label: `Show ${Math.min(hidden, BOARD_COLUMN_PAGE)} more` };
  }
  const loaded = input.loaded ?? input.held;
  if (input.column === "done" && input.total > loaded && loaded < PROJECT_BOARD_DONE_MAX) {
    return { kind: "older", label: "Show older" };
  }
  return null;
}

export function boardIsEmpty(result: Pick<ProjectBoardResult, "counts">): boolean {
  return PROJECT_BOARD_COLUMNS.every((column) => result.counts[column] === 0);
}

export { PROJECT_BOARD_COLUMNS };

/** Thread lines a card shows before "N more". */
export const BOARD_CARD_THREADS = 2;

/** The states a card's thread line can be in, most urgent first. */
const TONE_URGENCY = ["waiting", "failed", "working", "background", "unknown", "idle", "resolved"];

/**
 * A card's threads in the order they matter: one that needs the person first,
 * then the ones at work, the resolved ones last; newest first within a state.
 */
export function boardThreadOrder<T extends { readonly tone: string; readonly updatedAt: string }>(
  threads: ReadonlyArray<T>,
): T[] {
  const rank = (tone: string) => {
    const index = TONE_URGENCY.indexOf(tone);
    return index === -1 ? TONE_URGENCY.length : index;
  };
  return threads.toSorted(
    (left, right) =>
      rank(left.tone) - rank(right.tone) || right.updatedAt.localeCompare(left.updatedAt),
  );
}

/** Thread states that show work on an increment; idle, offline and resolved ones do not. */
const WORK_TONES: ReadonlySet<string> = new Set(["working", "background", "waiting", "failed"]);
export function threadShowsWork(tone: string): boolean {
  return WORK_TONES.has(tone);
}

/** A thread that can still be opened and asked: not resolved and not on an unreachable machine. */
export function threadIsLive(tone: string): boolean {
  return tone !== "resolved" && tone !== "unknown";
}

/**
 * A thread on a machine that cannot be reached may still hold the work: it is
 * not resolved, only out of sight. A request to start or continue such an
 * increment names that thread and its machine and asks the coordinator to
 * check first, so a second worker is not started beside it. Empty without one.
 */
export function boardOutOfReachNote(
  threads: ReadonlyArray<{
    readonly tone: string;
    readonly thread: { readonly title: string };
    readonly machine: { readonly label: string };
  }>,
): string {
  const held = threads.filter((entry) => entry.tone === "unknown");
  const first = held[0];
  if (first === undefined) return "";
  const machine = first.machine.label.split(" → ").at(-1) ?? first.machine.label;
  const others = held.length - 1;
  const more = others === 0 ? "" : ` and ${others} more ${others === 1 ? "thread" : "threads"}`;
  return ` Check first: the thread "${first.thread.title || "Untitled thread"}" on ${machine}${more} cannot be reached now and may still hold this work. Do not start another worker beside it.`;
}

/* Blocked state ------------------------------------------------------------ */

type BlockedFields = Pick<
  ProjectBoardCard,
  "blocked" | "status" | "column" | "tasks" | "paused" | "blockedTasks"
>;

/** An older server sends no `paused`; its status still says so. */
export function boardCardPaused(card: {
  readonly paused?: boolean | undefined;
  readonly status?: string | undefined;
}): boolean {
  return card.paused ?? card.status === "paused";
}

/**
 * The shelf a card is on, off the sprint columns: Needs fix for a fix-first
 * pause, Parked for any other pause and for backlog; null for every other
 * card. The server says so in `shelf`; for one that does not yet, the status
 * and the pause reason tell the same.
 */
export function boardCardShelf(
  card: Pick<ProjectBoardCard, "column" | "status"> &
    Partial<Pick<ProjectBoardCard, "shelf" | "pausedReason">>,
): ProjectBoardShelf | null {
  if (card.column !== "planned") return null;
  return card.shelf ?? incrementShelf(card.status, { pausedReason: card.pausedReason });
}

/**
 * Whether the card is listed under Blocked: a task of it is blocked and the
 * increment is not planned, backlog or paused. A pause is not a block: it is
 * parked or needs a fix, and is counted there. Finished work never counts.
 */
export function boardCardBlocked(card: BlockedFields): boolean {
  if (card.column === "done" || isParkedIncrementStatus(card.status)) return false;
  return card.blocked || (card.blockedTasks ?? 0) > 0;
}

const tasksBlocked = (count: number) => `${count} ${count === 1 ? "task" : "tasks"} blocked`;

/** What a card's chip says is holding it, and how loudly. */
export interface BoardStuckChip {
  /** `blocked` and `needsFix` ask for someone; `paused` is a deliberate stop. */
  readonly kind: "blocked" | "needsFix" | "paused";
  readonly label: string;
}

/**
 * The chip that says what holds the card: blocked tasks, a fix a review asked
 * for, or a pause. A bare "Blocked" is left only for a server too old to
 * count the tasks.
 */
export function boardStuckChip(
  card: BlockedFields & Partial<Pick<ProjectBoardCard, "shelf" | "pausedReason">>,
): BoardStuckChip | null {
  if (card.column === "done") return null;
  const blocked = card.blockedTasks ?? 0;
  if (boardCardPaused(card)) {
    const also = blocked > 0 ? ` + ${tasksBlocked(blocked)}` : "";
    return boardCardShelf(card) === "needsFix"
      ? { kind: "needsFix", label: `Needs fix${also}` }
      : { kind: "paused", label: `Paused${also}` };
  }
  if (!boardCardBlocked(card)) return null;
  return { kind: "blocked", label: blocked > 0 ? tasksBlocked(blocked) : "Blocked" };
}

/** Some tasks are stuck but others are still open, so work can go on. */
export function boardRestCanContinue(card: BlockedFields): boolean {
  const blocked = card.blockedTasks ?? 0;
  if (
    card.column === "done" ||
    blocked === 0 ||
    boardCardPaused(card) ||
    isParkedIncrementStatus(card.status)
  )
    return false;
  return card.tasks.total - card.tasks.done > blocked;
}

/** Reason lines a card shows; the increment view lists every blocker. */
export const BOARD_CARD_REASONS = 2;

export interface BoardReason {
  /** The blocked task, or null for the pause of the whole increment. */
  readonly taskId: string | null;
  /** What the line starts with: the task, "Paused:" or "Fix first:". */
  readonly label: string;
  readonly text: string;
}

/** Why the card is stuck, the pause first, then the blocked tasks in spec order. */
export function boardReasons(
  card: Pick<ProjectBoardCard, "column" | "status" | "paused" | "pausedReason" | "blockers"> &
    Partial<Pick<ProjectBoardCard, "shelf">>,
): BoardReason[] {
  if (card.column === "done" || (isParkedIncrementStatus(card.status) && !boardCardPaused(card)))
    return [];
  const reasons: BoardReason[] = [];
  if (boardCardPaused(card) && card.paused !== undefined) {
    const needsFix = boardCardShelf(card) === "needsFix";
    const reason = card.pausedReason ?? "";
    reasons.push({
      taskId: null,
      // Under a "Needs fix" chip the line keeps the review's own words, said once.
      label: needsFix ? "Fix first:" : "Paused:",
      text: boardNoteText(needsFix ? fixFirstReasonText(reason) : reason) || "no reason given",
    });
  }
  for (const blocker of card.blockers ?? [])
    reasons.push({
      taskId: blocker.taskId,
      label: blocker.taskId,
      text: boardNoteText(blocker.note ?? "") || "blocked, no reason given",
    });
  return reasons;
}

/* Column by evidence -------------------------------------------------------- */

/**
 * The planned cards a thread is at work on. The server already moved the ones
 * whose ledger shows work; the thread list is only known here.
 */
export function boardThreadEvidence(
  cards: ReadonlyArray<Pick<ProjectBoardCard, "incrementId" | "column" | "status">>,
  threads: ReadonlyMap<
    string,
    ReadonlyArray<{ readonly tone: string; readonly needsYou?: boolean | undefined }>
  >,
): string[] {
  return cards
    .filter(
      (card) =>
        card.column === "planned" &&
        !isParkedIncrementStatus(card.status) &&
        // A thread waiting on the person is not at work: answered and idle, the
        // card goes back to Planned, not Active.
        (threads.get(card.incrementId) ?? []).some(
          (thread) => threadShowsWork(thread.tone) && !threadWaitsOnPerson(thread),
        ),
    )
    .map((card) => card.incrementId);
}

/** The cards threads moved into Active, and the board refresh they were last settled at. */
export interface BoardPromotions {
  readonly revision: number;
  readonly ids: ReadonlySet<string>;
}
export const NO_BOARD_PROMOTIONS: BoardPromotions = { revision: 0, ids: new Set() };

/**
 * A thread flips between working and idle many times a minute, and a card
 * must not jump columns with it. Within one board refresh a card only ever
 * moves into Active; the next refresh settles on what the threads say then.
 */
export function nextBoardPromotions(
  previous: BoardPromotions,
  revision: number,
  evidence: ReadonlyArray<string>,
): BoardPromotions {
  if (revision !== previous.revision) {
    const same =
      evidence.length === previous.ids.size && evidence.every((id) => previous.ids.has(id));
    return { revision, ids: same ? previous.ids : new Set(evidence) };
  }
  if (evidence.every((id) => previous.ids.has(id))) return previous;
  return { revision, ids: new Set([...previous.ids, ...evidence]) };
}

/** A thread that waits on the person: a question, a request, a plan, a Blockers line or a usage-limit stop. */
export function threadWaitsOnPerson(thread: {
  readonly tone: string;
  readonly needsYou?: boolean | undefined;
}): boolean {
  return thread.needsYou === true || thread.tone === "waiting" || thread.tone === "limited";
}

/** Cards Needs you never lists: finished, parked, paused or waiting for a fix. */
function cardCanNeedYou(
  card: Pick<ProjectBoardCard, "column" | "status"> &
    Partial<Pick<ProjectBoardCard, "shelf" | "pausedReason" | "paused">>,
): boolean {
  return card.column !== "done" && boardCardShelf(card) === null && !boardCardPaused(card);
}

/** The card is listed under Needs you: open, not shelved, and one of its threads waits on the person. */
export function boardCardNeedsYou(
  card: Pick<ProjectBoardCard, "column" | "status"> &
    Partial<Pick<ProjectBoardCard, "shelf" | "pausedReason" | "paused">>,
  threads: ReadonlyArray<{ readonly tone: string; readonly needsYou?: boolean | undefined }>,
): boolean {
  return cardCanNeedYou(card) && threads.some(threadWaitsOnPerson);
}

/**
 * Open cards whose thread waits on the person. They are listed under Needs
 * you, whatever their column, for as long as the thread waits: the set is
 * read from the live thread list on every render, so a card leaves Needs you
 * as soon as its question is answered and goes back to its own column. A
 * card whose tasks are all done but whose threads ask nothing is not here:
 * closing it is an agent's job (Ready to close).
 */
export function boardWaitingEvidence(
  cards: ReadonlyArray<
    Pick<ProjectBoardCard, "incrementId" | "column" | "status"> &
      Partial<Pick<ProjectBoardCard, "shelf" | "pausedReason" | "paused">>
  >,
  threads: ReadonlyMap<
    string,
    ReadonlyArray<{ readonly tone: string; readonly needsYou?: boolean }>
  >,
): ReadonlySet<string> {
  const ids = new Set<string>();
  for (const card of cards) {
    if (boardCardNeedsYou(card, threads.get(card.incrementId) ?? [])) ids.add(card.incrementId);
  }
  return ids;
}

/**
 * The board with active-thread promotions in Active. Planned and Active are
 * never cut by the server, so moving a card and its count is exact. Cards
 * waiting on the person keep their column; `boardGroups` lists them under
 * Needs you, so they come back to it once answered.
 */
export function boardWithPromotions<R extends Pick<ProjectBoardResult, "cards" | "counts">>(
  result: R,
  promoted: ReadonlySet<string>,
): R {
  let moved = 0;
  const cards = result.cards.map((card) => {
    if (card.column === "done" || isParkedIncrementStatus(card.status)) return card;
    if (card.column === "planned" && promoted.has(card.incrementId)) {
      moved += 1;
      return { ...card, column: "active" as const };
    }
    return card;
  });
  if (moved === 0) return result;
  return {
    ...result,
    cards,
    counts: {
      ...result.counts,
      planned: result.counts.planned - moved,
      active: result.counts.active + moved,
    },
  };
}

const READY_TO_CLOSE_STATUSES: ReadonlySet<string> = new Set([
  "ready-for-review",
  "ready_for_review",
  "in-review",
  "in_review",
  "review",
]);

/**
 * True when an increment is eligible for the closure gate (all tasks
 * done/skipped or status explicitly in review): an agent verifies its
 * criteria and closes it. Nothing here waits on the person; a card that also
 * has a thread waiting on them is listed under Needs you instead.
 */
export function boardCardReadyToClose(
  card: Pick<ProjectBoardCard, "column" | "tasks"> &
    Partial<Pick<ProjectBoardCard, "status" | "columnReason" | "paused">>,
): boolean {
  if (
    card.column === "done" ||
    boardCardPaused(card) ||
    (card.status !== undefined && isParkedIncrementStatus(card.status))
  ) {
    return false;
  }
  if (card.columnReason === "tasks") return true;
  if (card.tasks.total > 0 && card.tasks.done >= card.tasks.total) return true;
  if (card.status !== undefined && READY_TO_CLOSE_STATUSES.has(card.status.trim().toLowerCase())) {
    return true;
  }
  return false;
}

/* Requests for the coordinator ---------------------------------------------- */

/**
 * The request an open card with no thread hands the coordinator, and the word
 * on its button; null for finished work. Paused work is resumed, not continued.
 */
export function boardAsk(
  card: Pick<ProjectBoardCard, "incrementId" | "column" | "tasks"> &
    Partial<
      Pick<
        ProjectBoardCard,
        | "status"
        | "paused"
        | "pausedReason"
        | "blockedTasks"
        | "shelf"
        | "columnReason"
        | "reviewComplete"
      >
    >,
): { readonly label: string; readonly prompt: string } | null {
  if (card.column === "done") return null;
  if (boardCardPaused(card)) {
    const reason = card.pausedReason?.trim();
    if (
      card.status !== undefined &&
      boardCardShelf({ ...card, status: card.status }) === "needsFix"
    )
      return {
        label: "Fix it",
        prompt: `Increment ${card.incrementId} is paused until a review's findings are fixed${reason ? ` ("${reason}")` : ""}. Check which still hold, fix them, then resume it and ask for a new review.`,
      };
    return {
      label: "Resume",
      prompt: `Resume increment ${card.incrementId}: it is paused${reason ? ` ("${reason}")` : ""}. Check whether that still holds, then pick up its next open task.`,
    };
  }
  if (card.status !== undefined && isParkedIncrementStatus(card.status)) {
    return {
      label: "Start",
      prompt: `Start increment ${card.incrementId} and complete every remaining task.`,
    };
  }
  if (boardCardReadyToClose(card) && card.reviewComplete)
    return { label: "Verify and close", prompt: `Verify and close increment ${card.incrementId}.` };
  if (boardCardReadyToClose(card))
    return {
      label: "Review and close",
      prompt: `Verify, review and close increment ${card.incrementId}.`,
    };
  const started =
    card.tasks.done > 0 || (card.tasks.active ?? 0) > 0 || (card.blockedTasks ?? 0) > 0;
  return {
    label: started ? "Continue" : "Start",
    prompt: started
      ? `Continue increment ${card.incrementId}: pick up its next open task.`
      : `Start increment ${card.incrementId} and complete every remaining task.`,
  };
}

/* Groups -------------------------------------------------------------------- */

/**
 * What the board lists cards under, in the order a stacked list shows them:
 * what waits on the person first, then work in motion, what is ready to
 * close, what a review sent back, Planned, what is parked, and Done. Planned is the queue of what is next: backlog and paused
 * increments sit on two shelves beside it (`boardCardShelf`), each a drawer
 * that is folded until someone opens it. A card with a blocked task stays in
 * its column with a warning chip, and is filterable from the health strip.
 */
export const BOARD_GROUPS = [
  "needsYou",
  "active",
  "review",
  "needsFix",
  "planned",
  "parked",
  "done",
] as const;
export type BoardGroupId = (typeof BOARD_GROUPS)[number];

/** Side by side, the four lifecycle columns read in the order work moves. */
export const BOARD_GROUPS_WIDE: ReadonlyArray<ProjectBoardColumn> = [...PROJECT_BOARD_COLUMNS];
/** The two drawers, which sit above the columns when those are side by side. */
export const BOARD_SHELVES: ReadonlyArray<ProjectBoardShelf> = [...PROJECT_BOARD_SHELVES];

export function boardGroupIsShelf(group: BoardGroupId): group is ProjectBoardShelf {
  return group === "needsFix" || group === "parked";
}

export const BOARD_GROUP_LABELS: Record<BoardGroupId, string> = {
  ...BOARD_COLUMN_LABELS,
  needsYou: "Needs you",
  needsFix: "Needs fix",
  parked: "Parked",
};

/** What a drawer holds, for the line under its heading. */
export const BOARD_SHELF_NOTES: Record<ProjectBoardShelf, string> = {
  needsFix: "Paused until what a review found is fixed.",
  parked: "Backlog and paused work. Nothing here is waiting on anyone.",
};

/** The line under the Needs you heading. */
export const BOARD_NEEDS_YOU_NOTE =
  "A thread waits on you: a question, a request, a sign-in or a plan. Answer it and the card moves back on its own.";

type GroupFields = Pick<ProjectBoardCard, "column" | "status"> &
  Partial<Pick<ProjectBoardCard, "incrementId" | "shelf" | "pausedReason" | "paused">>;

const NO_WAITING: ReadonlySet<string> = new Set();

/**
 * The one group a card is listed under: Needs you while a thread waits on the
 * person (`waiting`, from `boardWaitingEvidence`), else its shelf when it is
 * on one, else its column.
 */
export function boardCardGroup(
  card: GroupFields,
  waiting: ReadonlySet<string> = NO_WAITING,
): BoardGroupId {
  if (card.incrementId !== undefined && waiting.has(card.incrementId) && cardCanNeedYou(card))
    return "needsYou";
  return boardCardShelf(card) ?? card.column;
}

export function boardGroups<C extends GroupFields>(
  cards: ReadonlyArray<C>,
  waiting: ReadonlySet<string> = NO_WAITING,
): Record<BoardGroupId, C[]> {
  const groups: Record<BoardGroupId, C[]> = {
    needsYou: [],
    active: [],
    review: [],
    needsFix: [],
    planned: [],
    parked: [],
    done: [],
  };
  for (const card of cards) groups[boardCardGroup(card, waiting)].push(card);
  return groups;
}

/**
 * What each heading counts. The server counts shelved cards inside `planned`
 * (an older client lists them there), so Planned is what is left. Planned is
 * never cut, so the cards at hand count the shelves of a server that does not.
 * Planned, Active and Ready to close are never cut either, so the cards Needs
 * you lists are taken off the column they came from exactly.
 */
export function boardGroupCounts(
  counts: ProjectBoardResult["counts"],
  cards: ReadonlyArray<GroupFields> = [],
  waiting: ReadonlySet<string> = NO_WAITING,
): Record<BoardGroupId, number> {
  const shelved = { needsFix: 0, parked: 0 };
  const lifted = { planned: 0, active: 0, review: 0 };
  let needsYou = 0;
  for (const card of cards) {
    if (boardCardGroup(card, waiting) === "needsYou") {
      needsYou += 1;
      if (card.column !== "done") lifted[card.column] += 1;
      continue;
    }
    const shelf = boardCardShelf(card);
    if (shelf !== null) shelved[shelf] += 1;
  }
  const needsFix = counts.needsFix ?? shelved.needsFix;
  const parked = counts.parked ?? shelved.parked;
  return {
    needsYou,
    active: Math.max(0, counts.active - lifted.active),
    review: Math.max(0, counts.review - lifted.review),
    needsFix,
    planned: Math.max(0, counts.planned - needsFix - parked - lifted.planned),
    parked,
    done: counts.done,
  };
}

/* Health strip -------------------------------------------------------------- */

/** Open non-planned increments idle for at least 14 days count as stalled. */
export const BOARD_STALLED_DAYS = 14;
export const BOARD_STALLED_MS = BOARD_STALLED_DAYS * 24 * 60 * 60 * 1000;

export const BOARD_HEALTH_FILTERS = [
  "live",
  "needsYou",
  "ready",
  "blocked",
  "needsFix",
  "stalled",
  "unstarted",
] as const;
export type BoardHealthFilterId = (typeof BOARD_HEALTH_FILTERS)[number];

export const BOARD_HEALTH_LABELS: Record<BoardHealthFilterId, string> = {
  live: "Live",
  needsYou: "Needs you",
  ready: "Ready to close",
  blocked: "Blocked",
  needsFix: "Needs fix",
  stalled: "Stalled",
  unstarted: "Not started",
};

export interface BoardHealthOption {
  readonly id: BoardHealthFilterId;
  readonly label: string;
  readonly count: number;
}

type HealthCard = Pick<
  ProjectBoardCard,
  | "incrementId"
  | "column"
  | "status"
  | "tasks"
  | "blocked"
  | "paused"
  | "blockedTasks"
  | "updatedAt"
> &
  Partial<Pick<ProjectBoardCard, "ledgerAt" | "hasTaskEvents" | "shelf" | "pausedReason">>;

export function boardCardMatchesHealth(
  card: HealthCard,
  threads: ReadonlyArray<{ readonly tone: string; readonly needsYou?: boolean | undefined }>,
  filter: BoardHealthFilterId | null,
  now: number,
): boolean {
  if (filter === null) return true;
  if (card.column === "done") return false;
  const live = threads.some((entry) => threadShowsWork(entry.tone));
  const needsYou = boardCardNeedsYou(card, threads);
  switch (filter) {
    case "live":
      return live;
    case "needsYou":
      return needsYou;
    case "ready":
      return card.column === "review" && !needsYou;
    case "blocked":
      return boardCardBlocked(card);
    case "needsFix":
      return boardCardShelf(card) === "needsFix";
    case "stalled": {
      if (card.column === "planned" || live) return false;
      const stamp = card.ledgerAt ?? card.updatedAt;
      if (!stamp) return false;
      const parsed = Date.parse(stamp);
      return Number.isFinite(parsed) && now - parsed >= BOARD_STALLED_MS;
    }
    case "unstarted":
      // Planned, the queue: what is parked or needs a fix was put down, not left unstarted.
      return (
        (card.column === "planned" && boardCardShelf(card) === null) ||
        (card.column === "active" &&
          !live &&
          card.tasks.done === 0 &&
          (card.tasks.active ?? 0) === 0 &&
          card.hasTaskEvents !== true)
      );
  }
}

export function boardHealthOptions(
  cards: ReadonlyArray<HealthCard>,
  threadsByIncrement: ReadonlyMap<
    string,
    ReadonlyArray<{ readonly tone: string; readonly needsYou?: boolean | undefined }>
  >,
  now: number,
  routineExceptions = 0,
): BoardHealthOption[] {
  const counts: Record<BoardHealthFilterId, number> = {
    live: 0,
    needsYou: routineExceptions,
    ready: 0,
    blocked: 0,
    needsFix: 0,
    stalled: 0,
    unstarted: 0,
  };
  for (const card of cards) {
    if (card.column === "done") continue;
    const threads = threadsByIncrement.get(card.incrementId) ?? [];
    for (const id of BOARD_HEALTH_FILTERS) {
      if (boardCardMatchesHealth(card, threads, id, now)) counts[id] += 1;
    }
  }
  return BOARD_HEALTH_FILTERS.map((id) => ({
    id,
    label: BOARD_HEALTH_LABELS[id],
    count: counts[id],
  }));
}

/* Guarded card moves & drag-and-drop ---------------------------------------- */

export interface BoardMoveOption {
  readonly target: ProjectBoardMoveTarget;
  readonly label: string;
}

/** True only when a local open increment (not already plain planned) has zero task work recorded yet. */
export function boardCardCanDemoteToPlanned(
  card: Pick<
    ProjectBoardCard,
    "column" | "status" | "paused" | "tasks" | "blockedTasks" | "source" | "hasTaskEvents"
  >,
): boolean {
  if (card.column === "done") return false;
  if (card.column === "planned" && !boardCardPaused(card) && card.status === "planned") {
    return false;
  }
  if (card.source?.kind === "remote") return false;
  if (card.hasTaskEvents) return false;
  return card.tasks.done === 0 && (card.tasks.active ?? 0) === 0 && (card.blockedTasks ?? 0) === 0;
}

/** Allowed guarded status moves for a card's menu. */
export function boardCardMoveOptions(
  card: Pick<
    ProjectBoardCard,
    "column" | "status" | "paused" | "tasks" | "blockedTasks" | "source" | "hasTaskEvents"
  > &
    Partial<Pick<ProjectBoardCard, "columnReason">>,
): BoardMoveOption[] {
  if (card.column === "done" || card.source?.kind === "remote") return [];
  const options: BoardMoveOption[] = [];
  if (boardCardPaused(card)) {
    options.push({ target: "active", label: "Resume" });
    if (boardCardCanDemoteToPlanned(card)) {
      options.push({ target: "planned", label: "Move to Planned" });
    }
  } else {
    if (card.column === "planned") {
      options.push({ target: "active", label: "Move to Active" });
    }
    if (boardCardReadyToClose(card)) {
      options.push({ target: "done", label: "Close (run gate)" });
    }
    if (boardCardCanDemoteToPlanned(card)) {
      options.push({ target: "planned", label: "Move to Planned" });
    }
    options.push({ target: "paused", label: "Pause" });
  }
  return options;
}

type DropCard = Pick<
  ProjectBoardCard,
  "column" | "status" | "paused" | "tasks" | "blockedTasks" | "source" | "hasTaskEvents"
> &
  Partial<Pick<ProjectBoardCard, "incrementId" | "shelf" | "pausedReason" | "columnReason">>;

/** Returns the target status if dropping `card` onto `group` is allowed, else null. */
export function boardDropTargetAllowed(
  card: DropCard,
  group: BoardGroupId,
): ProjectBoardMoveTarget | null {
  if (card.column === "done" || card.source?.kind === "remote") return null;
  // Parking is the card menu's Pause; Needs fix is a review's word, not a place to drop.
  if (group === "parked")
    return boardCardPaused(card) || card.status === "backlog" ? null : "paused";
  if (group === "needsFix") return null;
  if (group === "active" && (card.column === "planned" || boardCardPaused(card))) {
    return "active";
  }
  if (
    group === "planned" &&
    boardCardGroup(card) !== "planned" &&
    boardCardCanDemoteToPlanned(card)
  ) {
    return "planned";
  }
  if (group === "done" && boardCardReadyToClose(card)) {
    return "done";
  }
  return null;
}

/** Explains why dropping `card` onto `group` is refused. */
export function boardDropRefusalReason(
  card: DropCard,
  group: BoardGroupId,
  waiting: ReadonlySet<string> = NO_WAITING,
): string | null {
  if (boardDropTargetAllowed(card, group) !== null) return null;
  if (group === boardCardGroup(card, waiting)) return null;
  if (card.source?.kind === "remote") {
    return "This increment only exists on a remote branch and cannot be moved here.";
  }
  if (group === "needsFix") {
    return 'Needs fix lists increments paused with a reason that starts with "Fix first". Pause it with that reason instead.';
  }
  if (group === "parked") {
    return "This increment is already paused or in the backlog.";
  }
  if (group === "needsYou") {
    return "Needs you lists work while one of its threads waits on you. Answer the thread and the card moves back on its own.";
  }
  if (group === "review") {
    return "Ready to close is set automatically when every task is done or skipped. An agent then verifies and closes it.";
  }
  if (group === "done") {
    return "Finish all tasks before dropping into Done to run the specweave complete closure gate.";
  }
  if (group === "planned") {
    return "Cannot move back to Planned after task work has started.";
  }
  return "This move is not allowed.";
}

/* Kind filter & exception-only routines ------------------------------------- */

export const BOARD_KIND_FILTERS = ["all", "engineering", "marketing", "routines"] as const;
export type BoardKindFilterId = (typeof BOARD_KIND_FILTERS)[number];

export const BOARD_KIND_LABELS: Record<BoardKindFilterId, string> = {
  all: "All",
  engineering: "Engineering",
  marketing: "Marketing",
  routines: "Routines",
};

/** Resolve a card's workstream kind, falling back conservatively for older servers. */
export function boardCardKind(
  card: Pick<ProjectBoardCard, "incrementId" | "title"> & Partial<Pick<ProjectBoardCard, "kind">>,
): BoardCardKind {
  return card.kind ?? classifyBoardCardKind({ incrementId: card.incrementId, title: card.title });
}

export function boardCardMatchesKind(
  card: Pick<ProjectBoardCard, "incrementId" | "title"> & Partial<Pick<ProjectBoardCard, "kind">>,
  filter: BoardKindFilterId,
): boolean {
  if (filter === "all") return true;
  if (filter === "routines") return false;
  return boardCardKind(card) === filter;
}

export type BoardRoutineExceptionKind = "failed" | "waiting" | "draft" | "schedule";

export interface BoardRoutineException {
  readonly id: string;
  readonly title: string;
  readonly kind: BoardCardKind;
  readonly exception: BoardRoutineExceptionKind;
  readonly statusLabel: string;
  readonly reason: string;
  readonly threadId: string | null;
  readonly environmentId?: string | undefined;
  readonly lastRunAt: string | null;
  readonly updatedAt: string | null;
}

export interface BoardRoutineInput {
  readonly id: string;
  readonly projectId: string;
  readonly title: string;
  readonly enabled: boolean;
  readonly threadId?: string | null | undefined;
  readonly environmentId?: string | undefined;
  readonly lastRunStatus?: string | null | undefined;
  readonly lastRunError?: string | null | undefined;
  readonly lastRunAt?: string | null | undefined;
  readonly updatedAt?: string | null | undefined;
  readonly brief?: { readonly prepareOnly?: boolean | undefined } | null | undefined;
}

export interface BoardRoutineThreadState {
  readonly tone: string;
  readonly status: string;
  readonly needsYou?: boolean | undefined;
}

function routineThreadKey(environmentId: string | undefined, threadId: string): string {
  return environmentId !== undefined ? `${environmentId}\u0000${threadId}` : threadId;
}

/**
 * Scheduled routines that need a person's attention right now, scoped to the
 * active project (or pre-scoped across linked runner + local copy when
 * `projectId` is `null`) and enabled routines only. Quiet healthy routines
 * never appear on the Board. Failed routines always surface; waiting/draft
 * routines whose thread is already shown on a visible Needs you increment card
 * are skipped so they are not duplicated.
 */
export function boardExceptionRoutines(
  tasks: ReadonlyArray<BoardRoutineInput>,
  projectId: string | null,
  threadsById: ReadonlyMap<string, BoardRoutineThreadState>,
  incrementThreadIds: ReadonlySet<string>,
  includeSchedules = false,
): BoardRoutineException[] {
  const result: BoardRoutineException[] = [];
  for (const task of tasks) {
    if ((projectId !== null && task.projectId !== projectId) || !task.enabled) continue;
    const threadId = task.threadId ?? null;
    const lastRunAt = task.lastRunAt ?? null;
    const updatedAt = task.updatedAt ?? "";
    const scopedKey = threadId !== null ? routineThreadKey(task.environmentId, threadId) : null;
    const thread =
      threadId !== null ? (threadsById.get(scopedKey!) ?? threadsById.get(threadId)) : undefined;
    const kind = classifyBoardCardKind({ incrementId: "", title: task.title });
    if (task.lastRunStatus === "failed") {
      result.push({
        id: task.id,
        title: task.title,
        kind,
        exception: "failed",
        statusLabel: "Failed",
        reason: task.lastRunError?.trim() || "Last run failed",
        threadId,
        ...(task.environmentId !== undefined ? { environmentId: task.environmentId } : {}),
        lastRunAt,
        updatedAt,
      });
      continue;
    }
    if (
      threadId !== null &&
      (incrementThreadIds.has(scopedKey!) || incrementThreadIds.has(threadId))
    ) {
      continue;
    }
    if (thread?.needsYou === true || thread?.tone === "waiting" || thread?.tone === "limited") {
      result.push({
        id: task.id,
        title: task.title,
        kind,
        exception: "waiting",
        statusLabel: "Answer needed",
        reason: thread.status.trim() || "Waiting on your reply",
        threadId,
        ...(task.environmentId !== undefined ? { environmentId: task.environmentId } : {}),
        lastRunAt,
        updatedAt,
      });
      continue;
    }
    if (
      task.brief?.prepareOnly === true &&
      task.lastRunStatus === "succeeded" &&
      thread !== undefined &&
      thread.tone !== "resolved" &&
      thread.tone !== "working"
    ) {
      result.push({
        id: task.id,
        title: task.title,
        kind,
        exception: "draft",
        statusLabel: "Draft ready",
        reason: "Prepared for your review. Settle its thread once posted or dismissed.",
        threadId,
        ...(task.environmentId !== undefined ? { environmentId: task.environmentId } : {}),
        lastRunAt,
        updatedAt,
      });
    } else if (includeSchedules && kind === "marketing") {
      result.push({
        id: task.id,
        title: task.title,
        kind,
        exception: "schedule",
        statusLabel: task.lastRunStatus === "running" ? "Running" : "Scheduled",
        reason: "Recurring schedule",
        threadId,
        ...(task.environmentId !== undefined ? { environmentId: task.environmentId } : {}),
        lastRunAt,
        updatedAt,
      });
    }
  }
  return result.toSorted((left, right) =>
    (right.lastRunAt ?? right.updatedAt ?? "").localeCompare(
      left.lastRunAt ?? left.updatedAt ?? "",
    ),
  );
}

export function boardRoutineMatchesKind(
  routine: Pick<BoardRoutineException, "kind">,
  filter: BoardKindFilterId,
): boolean {
  if (filter === "all" || filter === "routines") return true;
  return routine.kind === filter;
}

/* Machines ------------------------------------------------------------------ */

/** What the edge, the legend and the filter read of a card's thread. */
export interface BoardMachineThread {
  readonly tone: string;
  /** The machine's color id. */
  readonly color: string;
  readonly machine: {
    readonly executionMachineId: string;
    readonly label: string;
    readonly moved: boolean;
  };
}

export interface BoardCardMachine {
  readonly id: string;
  readonly name: string;
  readonly color: string;
}

/** Segments a card's edge shows; its label and the legend name every machine. */
export const BOARD_EDGE_MACHINES = 3;

/** The edge in words: "Runs on desk, laptop and 2 more machines". */
export function boardEdgeLabel(machines: ReadonlyArray<Pick<BoardCardMachine, "name">>): string {
  const named = machines.slice(0, BOARD_EDGE_MACHINES).map((machine) => machine.name);
  const rest = machines.length - named.length;
  if (rest > 0)
    return `Runs on ${named.join(", ")} and ${rest} more ${rest === 1 ? "machine" : "machines"}`;
  const last = named.pop();
  return named.length === 0 ? `Runs on ${last}` : `Runs on ${named.join(", ")} and ${last}`;
}

/**
 * The machines a card's work runs on: one entry per machine that has a
 * thread of the card which is not resolved, in the card's thread order. A
 * thread on a machine that cannot be reached still counts; its line names it.
 */
export function boardCardMachines(threads: ReadonlyArray<BoardMachineThread>): BoardCardMachine[] {
  const machines = new Map<string, BoardCardMachine>();
  for (const thread of threads) {
    if (thread.tone === "resolved") continue;
    const id = thread.machine.executionMachineId;
    if (machines.has(id)) continue;
    machines.set(id, {
      id,
      name: thread.machine.label.split(" → ").at(-1) ?? thread.machine.label,
      color: thread.color,
    });
  }
  return [...machines.values()];
}

/** The filter entry for open work nobody holds. */
export const BOARD_NO_THREAD = "no-thread";

export interface BoardMachineOption {
  /** A machine id, or `BOARD_NO_THREAD`. */
  readonly id: string;
  readonly name: string;
  /** Null for "No thread". */
  readonly color: string | null;
  readonly cards: number;
}

/**
 * Whether the machine filter keeps the card: the same rule the edge is drawn
 * by. The edge, the legend and the filter speak of open work only: finished
 * work runs nowhere, and only its newest cards are loaded.
 */
export function boardCardOnMachine(
  card: Pick<ProjectBoardCard, "column">,
  threads: ReadonlyArray<BoardMachineThread>,
  pick: string | null,
): boolean {
  if (pick === null) return true;
  if (card.column === "done") return false;
  const machines = boardCardMachines(threads);
  if (pick === BOARD_NO_THREAD) return machines.length === 0;
  return machines.some((machine) => machine.id === pick);
}

/**
 * The legend's entries: each machine with an open card, most cards first, then
 * "No thread" for open cards without an unresolved thread. That last one is
 * only known once every thread has said which increment it works on.
 */
export function boardMachineOptions(
  cards: ReadonlyArray<Pick<ProjectBoardCard, "incrementId" | "column" | "status">>,
  threads: ReadonlyMap<string, ReadonlyArray<BoardMachineThread>>,
  answered: boolean,
): BoardMachineOption[] {
  const options = new Map<string, { name: string; color: string; cards: number }>();
  let free = 0;
  for (const card of cards) {
    if (card.column === "done") continue;
    const machines = boardCardMachines(threads.get(card.incrementId) ?? []);
    if (machines.length === 0) free += 1;
    for (const machine of machines) {
      const held = options.get(machine.id);
      if (held) held.cards += 1;
      else options.set(machine.id, { name: machine.name, color: machine.color, cards: 1 });
    }
  }
  const result: BoardMachineOption[] = [...options]
    .map(([id, entry]) => ({ id, ...entry }))
    .toSorted((left, right) => right.cards - left.cards || left.name.localeCompare(right.name));
  if (answered && free > 0 && result.length > 0)
    result.push({ id: BOARD_NO_THREAD, name: "No thread", color: null, cards: free });
  return result;
}

/* Reasons and pull requests ------------------------------------------------- */

const isDigit = (value: string | undefined) => value !== undefined && /\p{N}/u.test(value);

/**
 * A run of text without a space that is one thing and not squeezed prose: a
 * link, a path or a file name. A slash between two numbers is a ratio
 * ("12/40"), not a path.
 */
function isOneThing(token: string): boolean {
  if (token.includes("://") || token.includes("\\") || /^(data|mailto|file):/i.test(token))
    return true;
  if (/\p{L}\/|\/\p{L}|^[.~]*\//u.test(token)) return true;
  return /\.[\p{L}\p{N}]{1,8}$/u.test(token.replace(/[.,;:!?)\]]+$/, ""));
}

const OPENERS = "([{";
const CLOSERS = ")]}";

/**
 * Adds the space a writer left out after a comma or semicolon. `depth` is how
 * many brackets are open before the token: a list in brackets may hold spaces.
 * `from` is where the token starts in its note and `loose` holds the places of
 * brackets that never close, which open nothing.
 */
function spaceAfterMarks(
  token: string,
  depth: number,
  from: number,
  loose: ReadonlySet<number>,
): { text: string; depth: number } {
  let open = depth;
  const bracket = (mark: string, at: number) => {
    if (OPENERS.includes(mark)) open += loose.has(from + at) ? 0 : 1;
    else if (CLOSERS.includes(mark)) open = Math.max(0, open - 1);
  };
  if (isOneThing(token)) {
    for (let at = 0; at < token.length; at += 1) bracket(token[at]!, at);
    return { text: token, depth: open };
  }
  let result = "";
  for (let at = 0; at < token.length; at += 1) {
    const mark = token[at]!;
    result += mark;
    bracket(mark, at);
    if (mark !== "," && mark !== ";") continue;
    const next = token[at + 1];
    if (next === undefined || !/[\p{L}\p{N}]/u.test(next)) continue;
    // Arguments and lists in brackets ("f(a,b)") are written that way.
    if (open > 0) continue;
    // "1,234" and "1,5x" are one number, and "&amp;" is one character.
    if (mark === "," && isDigit(token[at - 1]) && isDigit(next)) continue;
    if (mark === ";" && /&#?\w+;$/.test(result)) continue;
    result += " ";
  }
  return { text: result, depth: open };
}

/**
 * A block or pause reason as the board shows it: punctuation spacing only.
 * Agents often write these with the spaces squeezed out. Outside backticks
 * this collapses runs of whitespace and puts the space back after a comma or
 * semicolon that a letter or digit (of any script) follows, except between two
 * digits, inside brackets, in a character reference and in a link, path or
 * file name. It never splits a word: where a word ends inside a squeezed run
 * of letters and digits cannot be known, and a guess would also cut task ids,
 * versions and hashes. Text in backticks is left exactly as written. Requests
 * to the coordinator quote the note unrepaired.
 */
export function boardNoteText(note: string): string {
  const parts = note.split(/(`[^`]*`)/);
  // A list in brackets may run across spaces, so the depth is carried from
  // word to word. A bracket that never closes is not a list (":(" or a
  // sentence cut short) and opens nothing, or everything after it would be
  // left unrepaired; the lists that do close stay as written.
  const unclosed: number[] = [];
  let offset = 0;
  parts.forEach((part, index) => {
    if (index % 2 === 0)
      for (let at = 0; at < part.length; at += 1) {
        if (OPENERS.includes(part[at]!)) unclosed.push(offset + at);
        else if (CLOSERS.includes(part[at]!)) unclosed.pop();
      }
    offset += part.length;
  });
  const loose = new Set(unclosed);
  let depth = 0;
  offset = 0;
  return parts
    .map((part, index) => {
      let from = offset;
      offset += part.length;
      if (index % 2 === 1) return part;
      return part
        .split(/(\s+)/)
        .map((token, order) => {
          const start = from;
          from += token.length;
          if (order % 2 === 1) return " ";
          const spaced = spaceAfterMarks(token, depth, start, loose);
          depth = spaced.depth;
          return spaced.text;
        })
        .join("");
    })
    .join("")
    .trim();
}

/** What a pull request's state reads as beside its number. */
const PULL_REQUEST_STATE_WORDS: Record<string, string> = {
  open: "Open",
  draft: "Draft",
  merged: "Merged",
  closed: "Closed",
};

/**
 * What the project's threads know of each pull request, by URL. Only a link a
 * thread has read from the host has a state; one it only linked has no word,
 * and "Open" is never assumed. The newest link wins.
 */
export function boardPullRequestStates(
  threads: ReadonlyArray<{
    readonly deletedAt?: string | null | undefined;
    readonly pullRequests?:
      | ReadonlyArray<{
          readonly url: string;
          readonly source?: string | undefined;
          readonly linkedAt: string;
          readonly snapshot?:
            | { readonly state: string; readonly isDraft?: boolean | undefined }
            | null
            | undefined;
        }>
      | undefined;
  }>,
): Map<string, string> {
  const newest = new Map<string, { linkedAt: string; word: string }>();
  for (const thread of threads) {
    if (thread.deletedAt != null) continue;
    for (const link of thread.pullRequests ?? []) {
      const snapshot = link.snapshot;
      if (link.source === "stack-dismissed" || !snapshot) continue;
      const state = snapshot.state === "open" && snapshot.isDraft ? "draft" : snapshot.state;
      const held = newest.get(link.url);
      if (held && held.linkedAt >= link.linkedAt) continue;
      newest.set(link.url, {
        linkedAt: link.linkedAt,
        word: PULL_REQUEST_STATE_WORDS[state] ?? state,
      });
    }
  }
  return new Map([...newest].map(([url, entry]) => [url, entry.word]));
}

export type BoardPullRequestChip =
  | { readonly kind: "one"; readonly url: string; readonly label: string }
  | {
      readonly kind: "many";
      readonly label: string;
      readonly items: ReadonlyArray<{ readonly url: string; readonly label: string }>;
    };

/** One chip for a card's pull requests: the number of a single one, else "N PRs" and a menu. */
export function boardPullRequestChip(urls: ReadonlyArray<string>): BoardPullRequestChip | null {
  const [first] = urls;
  if (first === undefined) return null;
  if (urls.length === 1) return { kind: "one", url: first, label: pullRequestLabel(first) };
  return {
    kind: "many",
    label: `${urls.length} PRs`,
    items: urls.map((url) => ({ url, label: pullRequestLabel(url) })),
  };
}

/* Where a card was read from, and how far the project folder lags ---------- */

/** Fills `{name}` slots in an English phrase, translated or not (`useTx`). */
type BoardPhrase = (english: string, values?: Readonly<Record<string, string | number>>) => string;

/**
 * Increments of the project that are not done: Planned, Active and In review.
 * The server's whole-project count when it sends one, so a search does not
 * change it; an older server's column counts otherwise.
 */
export function boardNotDone(result: Pick<ProjectBoardResult, "counts" | "notDone">): number {
  return result.notDone ?? result.counts.planned + result.counts.active + result.counts.review;
}

/** The tooltip of a card's source line. */
export const boardSourceTitle = (tx: BoardPhrase) =>
  tx("This is the newest copy of the increment. The project folder's copy is older or missing.");

/**
 * "From worktree fix-x" or "From origin/main" for a card whose copy is not the
 * project folder's. With `age` (compactAge of when the branch was last
 * fetched: "2h", "now", or "" when unknown) a remote copy also says that.
 */
export function boardSourceLine(
  source: NonNullable<ProjectBoardCard["source"]>,
  tx: BoardPhrase,
  age = "",
): string {
  if (source.kind === "worktree") return tx("From worktree {name}", { name: source.name });
  if (age === "now") return tx("From {branch}, fetched just now", { branch: source.name });
  if (age !== "") return tx("From {branch}, fetched {age} ago", { branch: source.name, age });
  return tx("From {branch}", { branch: source.name });
}

/**
 * "Project folder is 61 commits behind origin/main", with a title that adds
 * when the branch was last fetched; null when it is not behind or the server
 * does not say.
 */
export function boardBehindLine(
  behind: ProjectBoardResult["behind"],
  tx: BoardPhrase,
  age = "",
): { readonly text: string; readonly title: string } | null {
  if (behind === undefined || behind.count <= 0) return null;
  const values = { count: behind.count, branch: behind.ref };
  const text =
    behind.count === 1
      ? tx("Project folder is {count} commit behind {branch}", values)
      : tx("Project folder is {count} commits behind {branch}", values);
  const fetched =
    age === "now"
      ? tx("Last fetched just now.")
      : age !== ""
        ? tx("Last fetched {age} ago.", { age })
        : null;
  return { text, title: fetched ? `${text}. ${fetched}` : `${text}.` };
}
