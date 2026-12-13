import {
  DndContext,
  type DragEndEvent,
  DragOverlay,
  type DragStartEvent,
  KeyboardSensor,
  PointerSensor,
  TouchSensor,
  closestCenter,
  useSensor,
  useSensors,
} from "@dnd-kit/core";
import { restrictToParentElement, restrictToVerticalAxis } from "@dnd-kit/modifiers";
import {
  SortableContext,
  sortableKeyboardCoordinates,
  useSortable,
  verticalListSortingStrategy,
} from "@dnd-kit/sortable";
import { CSS } from "@dnd-kit/utilities";
import { GripVerticalIcon, MoreHorizontalIcon } from "lucide-react";
import { createContext, type ReactNode, useContext, useMemo, useRef, useState } from "react";

import { useTx } from "../../i18n";
import { cn } from "../../lib/utils";
import { Button } from "../ui/button";
import { Menu, MenuItem, MenuPopup, MenuShortcut, MenuTrigger } from "../ui/menu";
import { toastManager } from "../ui/toast";
import {
  ORDER_SPRING,
  type OrderMove,
  orderMoveForKey,
  orderMoveTarget,
  prefersReducedMotion,
} from "./sortableOrder.logic";

interface OrderContext {
  readonly ids: ReadonlyArray<string>;
  readonly labels: ReadonlyMap<string, string>;
  readonly move: (from: number, to: number) => void;
  readonly compact: boolean;
}

const Order = createContext<OrderContext | null>(null);

/** Option-arrow inside a field, a select or an open menu is that control's own key. */
const ORDER_KEY_CONTROLS =
  'input, textarea, select, [contenteditable="true"], [role="combobox"], [role="listbox"], [role="menu"], [role="menuitem"], [role="option"]';

function orderKeyBelongsToControl(target: EventTarget | null, row: Element): boolean {
  const element = target as Element | null;
  if (typeof element?.closest !== "function") return false;
  const control = element.closest(ORDER_KEY_CONTROLS);
  // A menu or select popup is portaled outside the row; its events still bubble here.
  return control !== null && (row.contains(control) || !row.contains(element));
}

/**
 * Keeps a stale Undo from overwriting later edits: Undo restores the list only
 * while nothing else in this list was saved since the move.
 */
export function useOrderSave<T>(onSave: (value: T) => void) {
  const revision = useRef(0);
  const save = (value: T) => {
    revision.current += 1;
    onSave(value);
  };
  /** Call right after the move's own save. */
  const undoTo = (before: T) => {
    const at = revision.current;
    return () => {
      if (revision.current === at) save(before);
    };
  };
  return { save, undoTo };
}

/**
 * Says where a row went and offers to put it back. The caller passes how to
 * restore the list as it was before the move.
 */
export function announceOrderMove(input: {
  readonly name: string;
  readonly position: number;
  readonly undo: () => void;
  readonly tx: ReturnType<typeof useTx>;
}) {
  const id = toastManager.add({
    type: "success",
    title: input.tx("{name} is now number {position}", {
      name: input.name,
      position: input.position,
    }),
    actionProps: {
      children: input.tx("Undo"),
      onClick: () => {
        toastManager.close(id);
        input.undo();
      },
    },
  });
}

/**
 * An ordered list a person rearranges (1709): drag by the grip (mouse, pen or
 * touch) with the lifted row following the pointer and a line where it will
 * land, a short spring as rows settle; Option or Alt with an arrow moves the
 * focused row; and each row's menu has Move to top, Move up and Move down.
 * `onMove` gets the indices; the caller saves and announces.
 */
export function SortableOrderList(props: {
  readonly label: string;
  readonly ids: ReadonlyArray<string>;
  /** Each id's name, for the lifted row and the menu. */
  readonly labels: ReadonlyMap<string, string>;
  readonly onMove: (from: number, to: number) => void;
  /** Tighter rows, for a provider chain inside a row. */
  readonly compact?: boolean;
  readonly children: ReactNode;
}) {
  const sensors = useSensors(
    useSensor(PointerSensor, { activationConstraint: { distance: 4 } }),
    useSensor(TouchSensor, { activationConstraint: { delay: 150, tolerance: 6 } }),
    useSensor(KeyboardSensor, { coordinateGetter: sortableKeyboardCoordinates }),
  );
  const [active, setActive] = useState<string | null>(null);
  const reduced = prefersReducedMotion();
  const context = useMemo<OrderContext>(
    () => ({
      ids: props.ids,
      labels: props.labels,
      move: props.onMove,
      compact: props.compact === true,
    }),
    [props.ids, props.labels, props.onMove, props.compact],
  );
  const onDragStart = (event: DragStartEvent) => setActive(String(event.active.id));
  const onDragEnd = (event: DragEndEvent) => {
    setActive(null);
    const from = props.ids.indexOf(String(event.active.id));
    const to = event.over === null ? -1 : props.ids.indexOf(String(event.over.id));
    if (from !== -1 && to !== -1 && from !== to) props.onMove(from, to);
  };
  const activeIndex = active === null ? -1 : props.ids.indexOf(active);
  return (
    <Order.Provider value={context}>
      <DndContext
        sensors={sensors}
        collisionDetection={closestCenter}
        modifiers={[restrictToVerticalAxis, restrictToParentElement]}
        onDragStart={onDragStart}
        onDragEnd={onDragEnd}
        onDragCancel={() => setActive(null)}
      >
        <SortableContext items={[...props.ids]} strategy={verticalListSortingStrategy}>
          <ol aria-label={props.label} className="flex flex-col" data-sortable-order="">
            {props.children}
          </ol>
        </SortableContext>
        <DragOverlay dropAnimation={reduced ? null : { duration: 260, easing: ORDER_SPRING }}>
          {active !== null ? (
            <div
              className={cn(
                "flex items-center gap-2 rounded-lg border bg-popover px-3 text-sm font-medium shadow-lg ring-1 ring-primary/30",
                props.compact ? "py-1" : "py-2",
                !reduced && "scale-[1.02]",
              )}
              data-sortable-overlay=""
            >
              <GripVerticalIcon className="size-3.5 text-muted-foreground" />
              <span className="w-4 text-xs tabular-nums text-muted-foreground">
                {activeIndex + 1}
              </span>
              <span className="truncate">{props.labels.get(active) ?? active}</span>
            </div>
          ) : null}
        </DragOverlay>
      </DndContext>
    </Order.Provider>
  );
}

const MOVE_LABELS: Record<Exclude<OrderMove, "bottom">, string> = {
  top: "Move to top",
  up: "Move up",
  down: "Move down",
};

const MOVE_KEYS: Record<Exclude<OrderMove, "bottom">, string> = {
  top: "⌥⇧↑",
  up: "⌥↑",
  down: "⌥↓",
};

/**
 * One row: grip, position, the caller's content, then a menu with the moves.
 * A locked row (one nothing here can run, or a held source) stays put.
 */
export function SortableOrderRow(props: {
  readonly id: string;
  readonly position: number;
  readonly locked?: boolean;
  readonly children: ReactNode;
}) {
  const tx = useTx();
  const order = useContext(Order);
  const reduced = prefersReducedMotion();
  const sortable = useSortable({
    id: props.id,
    disabled: props.locked === true,
    transition: reduced ? null : { duration: 280, easing: ORDER_SPRING },
  });
  const ids = order?.ids ?? [];
  const index = ids.indexOf(props.id);
  const label = order?.labels.get(props.id) ?? props.id;
  const run = (move: OrderMove) => {
    if (!order || props.locked) return;
    const to = orderMoveTarget(index, ids.length, move);
    if (to !== null) order.move(index, to);
  };
  const movable = order !== null && props.locked !== true && index !== -1;
  return (
    <li
      ref={sortable.setNodeRef}
      style={{
        transform: CSS.Translate.toString(sortable.transform),
        transition: sortable.transition,
      }}
      data-sortable-row={props.id}
      data-dragging={sortable.isDragging || undefined}
      onKeyDown={(event) => {
        if (event.defaultPrevented || orderKeyBelongsToControl(event.target, event.currentTarget))
          return;
        const move = orderMoveForKey(event);
        if (move === null) return;
        // A nested list (a row's sources) keeps its keys from the row around it.
        event.stopPropagation();
        if (!movable) return;
        event.preventDefault();
        run(move);
      }}
      className={cn(
        "group/order relative flex items-center gap-2 border-b border-border/70 last:border-b-0",
        order?.compact ? "px-2 py-1" : "px-3 py-1.5",
        // The empty slot where the row lands: a dashed box with a line on top.
        sortable.isDragging &&
          "rounded-md border border-dashed border-primary/60 bg-primary/5 before:absolute before:inset-x-2 before:-top-px before:h-0.5 before:rounded-full before:bg-primary [&>*]:opacity-30",
      )}
    >
      <button
        type="button"
        ref={sortable.setActivatorNodeRef}
        {...sortable.attributes}
        {...sortable.listeners}
        disabled={props.locked === true}
        aria-label={tx("Reorder {name}, position {position}. Option and an arrow key moves it.", {
          name: label,
          position: props.position,
        })}
        className="flex size-6 shrink-0 cursor-grab touch-none items-center justify-center rounded text-muted-foreground outline-none hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring active:cursor-grabbing disabled:cursor-default disabled:opacity-40"
      >
        <GripVerticalIcon className="size-3.5" />
      </button>
      <span className="w-4 shrink-0 text-xs text-muted-foreground tabular-nums">
        {props.position}
      </span>
      {props.children}
      {movable ? (
        <Menu>
          <MenuTrigger
            render={
              <Button
                type="button"
                variant="ghost-muted"
                size="icon-xs"
                aria-label={tx("Move {name}", { name: label })}
                data-sortable-menu={props.id}
              />
            }
          >
            <MoreHorizontalIcon className="size-3.5" />
          </MenuTrigger>
          <MenuPopup align="end">
            {(["top", "up", "down"] as const).map((move) => (
              <MenuItem
                key={move}
                disabled={orderMoveTarget(index, ids.length, move) === null}
                onClick={() => run(move)}
                data-sortable-move={move}
              >
                {tx(MOVE_LABELS[move])}
                <MenuShortcut>{MOVE_KEYS[move]}</MenuShortcut>
              </MenuItem>
            ))}
          </MenuPopup>
        </Menu>
      ) : null}
    </li>
  );
}
