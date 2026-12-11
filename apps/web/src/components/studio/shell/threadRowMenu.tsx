import { PinIcon } from "lucide-react";
import type { KeyboardEvent, MouseEvent } from "react";

import { Tip } from "./Tip";

type OpenRowMenu = (position: { x: number; y: number }) => boolean;

/**
 * A thread row's own menu, from a right-click, the Menu key or Shift+F10. `open` says
 * whether a menu opened; when none did, the event keeps its default.
 */
export function threadRowMenuHandlers(open: OpenRowMenu | undefined) {
  if (!open) return {};
  return {
    onContextMenu: (event: MouseEvent<HTMLElement>) => {
      if (open({ x: event.clientX, y: event.clientY })) event.preventDefault();
    },
    onKeyDown: (event: KeyboardEvent<HTMLElement>) => {
      if (event.key !== "ContextMenu" && !(event.shiftKey && event.key === "F10")) return;
      // The menu belongs to the row, and opens under whichever of its buttons has focus.
      const rect = (event.target as HTMLElement).getBoundingClientRect();
      if (open({ x: rect.left, y: rect.bottom })) event.preventDefault();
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
