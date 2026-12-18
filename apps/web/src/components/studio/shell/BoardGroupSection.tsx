/**
 * One group of the board: a heading that folds it, its cards, and what sits
 * under them. Folded, the cards are not rendered at all, so the keyboard and
 * the card walk never land in them; side by side a folded column is a rail.
 */
import { ChevronDownIcon, ChevronRightIcon } from "lucide-react";
import type { DragEvent, ReactNode, UIEvent } from "react";

import type { BoardGroupId } from "../../../studio/projectBoardModel";

export function BoardGroupSection(props: {
  group: BoardGroupId;
  label: string;
  /** What the heading counts: every card of the group, or the ones a filter keeps. */
  count: number;
  folded: boolean;
  /** A search opens every group on purpose; folding one then would change nothing. */
  locked: boolean;
  onToggle: () => void;
  /** Visual drop feedback while a board card is being dragged over this column. */
  dropState?: "allowed" | "refused" | undefined;
  onDragOver?: ((event: DragEvent<HTMLElement>) => void) | undefined;
  onDragLeave?: ((event: DragEvent<HTMLElement>) => void) | undefined;
  onDrop?: ((event: DragEvent<HTMLElement>) => void) | undefined;
  /** Scroll container ref & handler for independent column scroll persistence. */
  bodyRef?: ((element: HTMLDivElement | null) => void) | undefined;
  onBodyScroll?: ((event: UIEvent<HTMLDivElement>) => void) | undefined;
  /** One line under the open heading that says what the group holds: drawers and Needs you. */
  note?: string | undefined;
  /** Cards and, under them, "Show more" and notes. */
  children: ReactNode;
}) {
  const {
    group,
    label,
    count,
    folded,
    locked,
    dropState,
    onDragOver,
    onDragLeave,
    onDrop,
    bodyRef,
    onBodyScroll,
  } = props;
  const headingId = `sws-board-${group}`;
  const listId = `sws-board-${group}-cards`;
  return (
    <section
      className="sws-board-group"
      data-group={group}
      data-folded={folded ? "" : undefined}
      data-shelf={props.note === undefined || group === "needsYou" ? undefined : ""}
      data-drop={dropState}
      aria-labelledby={headingId}
      onDragOver={onDragOver}
      onDragLeave={onDragLeave}
      onDrop={onDrop}
    >
      <h3 id={headingId} className="sws-board-group-heading">
        <button
          type="button"
          className="sws-group-bar sws-board-group-bar"
          aria-expanded={!folded}
          aria-controls={folded ? undefined : listId}
          aria-disabled={locked || undefined}
          onClick={locked ? undefined : props.onToggle}
        >
          {folded ? <ChevronRightIcon aria-hidden /> : <ChevronDownIcon aria-hidden />}
          <span>{label}</span>
          <span className="sws-group-count">
            {count}
            <span className="sr-only"> {count === 1 ? "increment" : "increments"}</span>
          </span>
        </button>
      </h3>
      {folded ? null : (
        <div className="sws-board-group-body" id={listId} ref={bodyRef} onScroll={onBodyScroll}>
          {props.note === undefined ? null : <p className="sws-board-shelf-note">{props.note}</p>}
          {props.children}
        </div>
      )}
    </section>
  );
}
