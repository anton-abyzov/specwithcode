import { boardWorkKind } from "@specweave-studio/shared/specweaveIncrement";
import { BoardKindChip } from "./BoardWorkKind";
/**
 * One board card, in at most four parts: the number and title; one status row
 * with the meter, the task count, the pull requests and the card's one action;
 * what is stuck and why; the threads on it. The card itself always opens the
 * increment view; its thread lines, the pull request chip and the action keep
 * their own targets. A stuck card says what is stuck and why, never a bare word.
 */
import type { ProjectBoardCard, ProjectBoardMoveTarget } from "@specweave-studio/contracts";
import type { EnvironmentThreadShell } from "@specweave-studio/client-runtime/state/shell";
import { ChevronDownIcon, MoreHorizontalIcon, PauseIcon, TriangleAlertIcon } from "lucide-react";
import { useId, type DragEvent } from "react";

import { threadsBusy, viewPrimaryAction } from "../../../studio/boardIncrementModel";
import { boardCardWaits } from "../../../studio/boardNeedsYou";
import {
  BOARD_CARD_REASONS,
  BOARD_EDGE_MACHINES,
  boardCardBlocked,
  boardCardShelf,
  boardCardMachines,
  boardCardMoveOptions,
  boardCardNeedsYou,
  boardCardReadyToClose,
  boardCardReadyToPost,
  boardCardStaleActive,
  boardCardTitle,
  boardWaitStateChip,
  boardEdgeLabel,
  boardOutOfReachNote,
  boardProgress,
  boardPullRequestChip,
  boardReasons,
  boardRestCanContinue,
  boardSourceLine,
  boardSourceTitle,
  boardStuckChip,
  incrementNumber,
  threadIsLive,
  threadShowsWork,
} from "../../../studio/projectBoardModel";
import { useTx } from "../../../i18n";
import { compactAge } from "../../../studio/shellModel";
import { PullRequestGlyph } from "../../pullRequest/pullRequestIcons";
import { Menu, MenuItem, MenuPopup, MenuTrigger } from "../../ui/menu";
import { Tooltip, TooltipPopup, TooltipTrigger } from "../../ui/tooltip";
import { BoardNeedsYouBlock } from "./BoardNeedsYouBlock";
import { BoardThreadLines, type BoardThread } from "./BoardThreads";

export interface BoardCardProps {
  card: ProjectBoardCard;
  /** Its increment view is open. */
  open: boolean;
  threads: ReadonlyArray<BoardThread>;
  /** Every thread has said which increment it works on. */
  threadsAnswered: boolean;
  multiMachine: boolean;
  now: number;
  /** The id of the view region, for the card's `aria-controls`. */
  viewId: string;
  /** What the project's threads say of a pull request, by URL: "Open", "Merged"… */
  pullRequestStates?: ReadonlyMap<string, string> | undefined;
  /** Machine filter currently active on the board, when any. */
  selectedMachine?: string | undefined;
  filterableMachines?: ReadonlySet<string> | undefined;
  /** True while this card has a move request in flight. */
  moving?: boolean | undefined;
  /** True while this card is being dragged. */
  dragging?: boolean | undefined;
  /** Show a subtle `Marketing` pill when viewing mixed kinds. */
  showKindBadge?: boolean | undefined;
  onOpen: (incrementId: string) => void;
  onOpenThread: (thread: EnvironmentThreadShell) => void;
  onOpenLink: (url: string) => void;
  onPickMachine?: ((machineId: string) => void) | undefined;
  onAsk?: ((prompt: string) => void) | undefined;
  onMove?: ((incrementId: string, target: ProjectBoardMoveTarget) => void) | undefined;
  onDragStart?: ((event: DragEvent<HTMLElement>, card: ProjectBoardCard) => void) | undefined;
  onDragEnd?: (() => void) | undefined;
}

export function BoardCard({
  card,
  open,
  threads,
  threadsAnswered,
  multiMachine,
  now,
  viewId,
  pullRequestStates,
  selectedMachine,
  filterableMachines,
  moving,
  dragging,
  showKindBadge,
  onOpen,
  onOpenThread,
  onOpenLink,
  onPickMachine,
  onAsk,
  onMove,
  onDragStart,
  onDragEnd,
}: BoardCardProps) {
  const countId = useId();
  const tx = useTx();
  const progress = card.column === "done" ? null : boardProgress(card.tasks);
  const title = boardCardTitle(card);
  const number = incrementNumber(card.incrementId);
  const readyToPost = boardCardReadyToPost(card);
  const readyToClose = card.column === "review" && !readyToPost && boardCardReadyToClose(card);
  const hasLiveRunner = threads.some((entry) => threadShowsWork(entry.tone));
  const staleActive = boardCardStaleActive(card, hasLiveRunner);
  const waitChip = boardWaitStateChip(card);
  const workKind = card.workKind ?? boardWorkKind(card);
  // The edge takes the color of every machine the card's open work runs on;
  // finished work runs nowhere.
  const machines = boardCardMachines(threads);
  const colored =
    multiMachine || threads.some((entry) => entry.machine.moved && entry.tone !== "resolved");
  const edge = colored && card.column !== "done" ? machines : [];
  // One action, by the rule the increment view uses: a thread that can be
  // opened, else a request for the coordinator. Until the threads have
  // answered, a card with none is not known to be free. A thread on a machine
  // that cannot be reached may still hold the work, so the request names it
  // and asks the coordinator to check before starting anyone.
  const live = threads.find((entry) => threadIsLive(entry.tone));
  // A card that waits on the person says what for, and its block's button
  // opens that thread; it does not offer a second "Open thread" beside it.
  const waits = boardCardNeedsYou(card, threads) ? boardCardWaits(threads) : [];
  const inReview =
    card.column === "review" &&
    !readyToPost &&
    card.columnReason === "status" &&
    waits.length === 0;
  const primary = viewPrimaryAction({
    card,
    abandoned: false,
    liveThreads: live ? 1 : 0,
    busyThreads: threadsBusy(threads),
  });
  const openThread = primary?.kind === "thread" && live && waits.length === 0 ? live.thread : null;
  const ask =
    primary?.kind === "ask" && threadsAnswered && onAsk
      ? { ...primary, prompt: primary.prompt + boardOutOfReachNote(threads) }
      : null;
  const pulls = boardPullRequestChip(card.pullRequests);
  const chip = boardStuckChip(card);
  const reasons = boardReasons(card);
  const shownReasons = reasons.slice(0, BOARD_CARD_REASONS);
  const moreReasons = reasons.length - shownReasons.length;
  // "Paused" over a line that starts "Paused:" would say it twice. A fix a
  // review asked for always says so: that chip is what the card is found by.
  const stuck =
    chip !== null && !(chip.label === "Paused" && reasons.length > 0) ? chip.label : null;
  const shelf = boardCardShelf(card);
  const moveOptions = onMove ? boardCardMoveOptions(card) : [];
  const canDrag =
    Boolean(onDragStart) &&
    moveOptions.some(
      (option) =>
        option.target === "active" ||
        option.target === "planned" ||
        option.target === "done" ||
        // Pause: a drop on the Parked drawer.
        option.target === "paused",
    );
  const hasStatus =
    progress !== null ||
    pulls !== null ||
    ask !== null ||
    openThread !== null ||
    moveOptions.length > 0;
  return (
    <article
      className="sws-board-card"
      data-increment={card.incrementId}
      data-blocked={boardCardBlocked(card) ? "" : undefined}
      data-needs-you={waits.length > 0 ? "" : undefined}
      data-shelf={shelf ?? undefined}
      data-open={open ? "" : undefined}
      data-edge={edge.length > 0 ? "" : undefined}
      data-dragging={dragging ? "" : undefined}
      draggable={canDrag}
      onDragStart={canDrag && onDragStart ? (event) => onDragStart(event, card) : undefined}
      onDragEnd={canDrag ? onDragEnd : undefined}
    >
      {edge.length > 0 ? (
        <Tooltip>
          <TooltipTrigger
            render={
              <span className="sws-board-card-edge" role="img" aria-label={boardEdgeLabel(edge)} />
            }
          >
            {edge.slice(0, BOARD_EDGE_MACHINES).map((machine) => (
              <span
                key={machine.id}
                data-machine-color={machine.color}
                data-machine={machine.name}
              />
            ))}
          </TooltipTrigger>
          <TooltipPopup side="right">{boardEdgeLabel(edge)}</TooltipPopup>
        </Tooltip>
      ) : null}
      <button
        type="button"
        className="sws-board-card-open"
        data-board-card={card.incrementId}
        aria-label={`Open ${number} ${title}`}
        aria-describedby={progress ? countId : undefined}
        aria-expanded={open}
        aria-controls={open ? viewId : undefined}
        onClick={() => onOpen(card.incrementId)}
      >
        <span className="sws-board-card-top">
          <strong className="sws-board-card-title">
            <span className="sws-board-card-id">{number}</span>
            {title}
          </strong>
          <span className="sws-board-card-aside">
            {card.updatedAt ? (
              <time className="sws-thread-age" dateTime={card.updatedAt}>
                {compactAge(card.updatedAt, now)}
              </time>
            ) : null}
          </span>
        </span>
        {readyToPost ||
        inReview ||
        readyToClose ||
        staleActive ||
        waitChip !== null ||
        showKindBadge ||
        card.reviews?.length ? (
          <span className="sws-board-card-tags">
            {readyToPost ? (
              <span
                className="sws-board-card-tag sws-board-card-tag-ready-to-post"
                data-ready-to-post=""
              >
                Ready to post
              </span>
            ) : inReview ? (
              <span className="sws-board-card-tag">In review</span>
            ) : readyToClose ? (
              <span className="sws-board-card-tag sws-board-card-tag-ready">Ready to close</span>
            ) : null}
            {staleActive ? (
              <span className="sws-board-card-tag sws-board-card-tag-stale" data-stale-active="">
                No active runner
              </span>
            ) : null}
            {waitChip !== null ? (
              <span
                className="sws-board-card-tag sws-board-wait-chip"
                data-wait-state={waitChip.state}
                data-wait-tone={waitChip.tone}
              >
                {waitChip.label}
              </span>
            ) : null}
            {card.reviews?.[0] ? (
              <span className="sws-board-card-tag">
                {card.reviews[0].verdict === "fix first"
                  ? "Fix first"
                  : card.reviews[0].verdict === "ship"
                    ? "Reviewed"
                    : "No verdict"}{" "}
                · {card.reviews.length}
              </span>
            ) : null}
            {showKindBadge ? <BoardKindChip kind={workKind} /> : null}
          </span>
        ) : null}
      </button>
      {waitChip !== null && stuck === null && shownReasons.length === 0 ? (
        <p
          className="sws-board-wait-reason"
          data-wait-state={waitChip.state}
          title={waitChip.reason}
        >
          {waitChip.reason}
        </p>
      ) : null}
      {hasStatus ? (
        <div className="sws-board-card-status">
          {progress ? (
            <span className="sws-board-card-progress">
              <span className="sws-board-meter" aria-hidden>
                <span style={{ width: `${progress.percent}%` }} />
              </span>
              <span className="sws-board-card-count" id={countId}>
                {Math.min(card.tasks.done, card.tasks.total)}/{card.tasks.total}
                <span className="sr-only"> {card.tasks.total === 1 ? "task" : "tasks"} done</span>
              </span>
            </span>
          ) : null}
          <span className="sws-board-card-controls">
            {pulls?.kind === "one" ? (
              <Tooltip>
                <TooltipTrigger
                  render={
                    <button
                      type="button"
                      className="sws-chip"
                      aria-label={`Open pull request ${pulls.label}`}
                      onClick={() => onOpenLink(pulls.url)}
                    />
                  }
                >
                  <PullRequestGlyph.pullRequest aria-hidden />
                  {pulls.label}
                </TooltipTrigger>
                <TooltipPopup side="bottom">
                  {pullRequestStates?.get(pulls.url)
                    ? `${pulls.label} (${pullRequestStates.get(pulls.url)}) — open pull request`
                    : `${pulls.label} — open pull request`}
                </TooltipPopup>
              </Tooltip>
            ) : pulls ? (
              <Menu>
                <MenuTrigger
                  render={<button type="button" className="sws-chip sws-board-chip-pulls" />}
                  aria-label={`${pulls.label} on ${number}: choose one to open`}
                >
                  <PullRequestGlyph.pullRequest aria-hidden />
                  {pulls.label}
                  <ChevronDownIcon aria-hidden />
                </MenuTrigger>
                <MenuPopup align="end" side="bottom" className="min-w-40">
                  {pulls.items.map((item) => (
                    <MenuItem key={item.url} onClick={() => onOpenLink(item.url)}>
                      <span className="flex w-full items-center justify-between gap-6">
                        <span className="font-mono">{item.label}</span>
                        {pullRequestStates?.get(item.url) ? (
                          <span className="text-muted-foreground">
                            {pullRequestStates.get(item.url)}
                          </span>
                        ) : null}
                      </span>
                    </MenuItem>
                  ))}
                </MenuPopup>
              </Menu>
            ) : null}
            <span className="sws-board-card-primary">
              {openThread ? (
                <Tooltip>
                  <TooltipTrigger
                    render={
                      <button
                        type="button"
                        className="sws-board-action"
                        aria-label={`Open thread ${openThread.title} on ${number}`}
                        onClick={() => onOpenThread(openThread)}
                      />
                    }
                  >
                    Open thread
                  </TooltipTrigger>
                  <TooltipPopup side="bottom">Open thread {openThread.title}</TooltipPopup>
                </Tooltip>
              ) : ask && onAsk ? (
                <Tooltip>
                  <TooltipTrigger
                    render={
                      <button
                        type="button"
                        className="sws-board-action"
                        aria-label={`${ask.label} ${number} ${title} with the coordinator`}
                        onClick={() => onAsk(ask.prompt)}
                      />
                    }
                  >
                    {ask.label}
                  </TooltipTrigger>
                  <TooltipPopup side="bottom">
                    {ask.label} {number} with the coordinator
                  </TooltipPopup>
                </Tooltip>
              ) : null}
              {moveOptions.length > 0 && onMove ? (
                <Menu>
                  <MenuTrigger
                    render={
                      <button
                        type="button"
                        className="sws-board-move"
                        disabled={moving}
                        aria-label={`Move ${number}`}
                      />
                    }
                  >
                    <MoreHorizontalIcon aria-hidden />
                  </MenuTrigger>
                  <MenuPopup align="end" side="bottom" className="min-w-36">
                    {moveOptions.map((option) => (
                      <MenuItem
                        key={option.target}
                        onClick={() => onMove(card.incrementId, option.target)}
                      >
                        {option.label}
                      </MenuItem>
                    ))}
                  </MenuPopup>
                </Menu>
              ) : null}
            </span>
          </span>
        </div>
      ) : null}
      <BoardNeedsYouBlock entries={waits} place="card" onOpenThread={onOpenThread} />
      {card.source ? (
        <Tooltip>
          <TooltipTrigger
            render={
              <button
                type="button"
                className="sws-board-card-source"
                onClick={() => onOpen(card.incrementId)}
              />
            }
          >
            {boardSourceLine(card.source, tx)}
          </TooltipTrigger>
          <TooltipPopup side="bottom">
            {[
              boardSourceLine(card.source, tx),
              card.specPath,
              `${boardSourceTitle(tx)} Click to inspect provenance.`,
            ]
              .filter(Boolean)
              .join(" · ")}
          </TooltipPopup>
        </Tooltip>
      ) : null}
      {stuck !== null || shownReasons.length > 0 ? (
        <ul
          className="sws-board-reasons"
          data-kind={chip?.kind}
          aria-label={
            chip?.kind === "needsFix"
              ? "What needs a fix"
              : chip?.kind === "paused"
                ? "Why it is paused"
                : "Why it is blocked"
          }
        >
          {stuck !== null ? (
            <li className="sws-board-stuck">
              <button
                type="button"
                className="sws-board-reason-trigger"
                onClick={() => onOpen(card.incrementId)}
              >
                {chip?.kind === "paused" ? (
                  <PauseIcon aria-hidden />
                ) : (
                  <TriangleAlertIcon aria-hidden />
                )}
                <span>
                  <span className="sws-board-chip-blocked" data-chip={chip?.kind}>
                    {stuck}
                  </span>
                  {boardRestCanContinue(card) ? (
                    <span className="sws-board-rest"> · rest can continue</span>
                  ) : null}
                </span>
              </button>
            </li>
          ) : null}
          {shownReasons.map((reason) => (
            <li key={reason.taskId ?? "paused"} className="sws-board-reason">
              <Tooltip>
                <TooltipTrigger
                  render={
                    <button
                      type="button"
                      className="sws-board-reason-trigger"
                      onClick={() => onOpen(card.incrementId)}
                    />
                  }
                >
                  <span className="sws-board-reason-text">
                    <strong>{reason.label}</strong> {reason.text}
                  </span>
                </TooltipTrigger>
                <TooltipPopup side="bottom">
                  {`${reason.label} ${reason.text} — click to open increment`}
                </TooltipPopup>
              </Tooltip>
            </li>
          ))}
          {moreReasons > 0 ? (
            <li className="sws-board-reason-more">
              <button
                type="button"
                className="sws-board-reason-trigger"
                onClick={() => onOpen(card.incrementId)}
              >
                and {moreReasons} more, open the card to see {moreReasons === 1 ? "it" : "them"}
              </button>
            </li>
          ) : null}
        </ul>
      ) : null}
      <BoardThreadLines
        threads={threads}
        showMachine={colored}
        selectedMachine={selectedMachine}
        filterableMachines={filterableMachines}
        onOpen={onOpenThread}
        onPickMachine={onPickMachine}
      />
    </article>
  );
}
