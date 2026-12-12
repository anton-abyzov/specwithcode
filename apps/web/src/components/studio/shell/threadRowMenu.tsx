import { PinIcon } from "lucide-react";
import type { KeyboardEvent, MouseEvent } from "react";

import { Tip } from "./Tip";

const KEY_ECHO_MS = 500;
let openedByKeyAt = Number.NEGATIVE_INFINITY;

type OpenRowMenu = (position: { x: number; y: number }) => boolean;

/** A dialog a row's action opens is the row's child in React, not on the page: it keeps its own menu. */
const inRow = (event: { currentTarget: HTMLElement; target: EventTarget }) =>
  event.currentTarget.contains(event.target as Node);

/**
 * A thread row's own menu, from a right-click, the Menu key or Shift+F10. `open` says
 * whether a menu opened; when none did, the event keeps its default.
 */
export function threadRowMenuHandlers(open: OpenRowMenu | undefined) {
  if (!open) return {};
  return {
    onContextMenu: (event: MouseEvent<HTMLElement>) => {
      if (!inRow(event)) return;
      // The key that just opened the menu may send its own event too: one menu, not two.
      // A real right-click (button 2) always opens.
      if (event.button !== 2 && event.timeStamp - openedByKeyAt < KEY_ECHO_MS) {
        event.preventDefault();
        return;
      }
      if (open({ x: event.clientX, y: event.clientY })) event.preventDefault();
    },
    onKeyDown: (event: KeyboardEvent<HTMLElement>) => {
      if (event.key !== "ContextMenu" && !(event.shiftKey && event.key === "F10")) return;
      if (event.repeat || event.altKey || event.ctrlKey || event.metaKey) return;
      if (!inRow(event)) return;
      // The menu belongs to the row, and opens under whichever of its buttons has focus.
      const rect = (event.target as HTMLElement).getBoundingClientRect();
      if (!open({ x: rect.left, y: rect.bottom })) return;
      event.preventDefault();
      openedByKeyAt = event.timeStamp;
    },
  };
}

/** A pinned topic's pin, in its row: it says the topic is pinned, and one click unpins it. */
export function ThreadUnpinButton(props: {
  label: string;
  disabled: boolean;
  onUnpin: () => void;
}) {
  return (
    <Tip label={props.label}>
      <button
        type="button"
        className="sws-thread-pin-action"
        aria-label={props.label}
        disabled={props.disabled}
        onClick={props.onUnpin}
      >
        <PinIcon aria-hidden />
      </button>
    </Tip>
  );
}
