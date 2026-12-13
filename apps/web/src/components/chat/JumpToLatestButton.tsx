import { renderRich } from "../../i18n/rich";
import { useTx } from "../../i18n";
import { ArrowDownIcon } from "lucide-react";
import { type PointerEvent, type ReactNode, useLayoutEffect, useRef, useState } from "react";
import { Button } from "../ui/button";
import { useChatCanvas } from "./ChatCanvasContext";
import { resolveJumpToLatestShift } from "./jumpToLatestPlacement";

/**
 * The pill's place in a thread: the middle of the chat lane, `bottom` above
 * the canvas's bottom edge, moved clear of the floating preview when that
 * covers it.
 */
export function JumpToLatestSlot({ bottom, children }: { bottom: number; children: ReactNode }) {
  const canvas = useChatCanvas();
  const elementRef = useRef<HTMLDivElement | null>(null);
  const [pill, setPill] = useState({ width: 150, height: 44 });
  useLayoutEffect(() => {
    const element = elementRef.current;
    if (!element) return;
    const measure = () => {
      const width = element.firstElementChild?.getBoundingClientRect().width ?? 150;
      const height = element.getBoundingClientRect().height;
      setPill((current) =>
        current.width === width && current.height === height ? current : { width, height },
      );
    };
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(element);
    // The label grows with "New" and with the language; the slot's width does not.
    if (element.firstElementChild) observer.observe(element.firstElementChild);
    return () => observer.disconnect();
  }, []);
  const shift = canvas
    ? resolveJumpToLatestShift({
        container: canvas.container,
        insetStart: canvas.layout.chat.insetStart,
        insetEnd: canvas.layout.chat.insetEnd,
        bottom,
        pill,
        frame: canvas.layout.frame,
      })
    : { x: 0, lift: 0 };
  return (
    <div
      ref={elementRef}
      data-jump-to-latest-slot=""
      data-jump-to-latest-preview={canvas?.layout.frame ? "" : undefined}
      className="chat-scroll-to-bottom pointer-events-none absolute z-30 flex justify-center py-1.5"
      style={{
        bottom: bottom + shift.lift,
        ...(shift.x ? { transform: `translateX(${shift.x}px)` } : {}),
      }}
    >
      {children}
    </div>
  );
}

/**
 * The way back to the newest message, shown whenever a conversation is read
 * further up. The coordinator conversation and every thread use this one
 * control, so it reads and behaves the same in both.
 */
export function JumpToLatestButton({
  unseen = false,
  onJump,
  onPointerDown,
}: {
  /** Something arrived below since the reader left the end. */
  unseen?: boolean;
  onJump: () => void;
  onPointerDown?: (event: PointerEvent<HTMLButtonElement>) => void;
}) {
  const tx = useTx();
  return (
    <Button
      type="button"
      size="sm"
      variant="default"
      className="pointer-events-auto rounded-full shadow-lg before:rounded-full"
      aria-label={unseen ? tx("Jump to latest, new messages below") : tx("Jump to latest")}
      data-jump-to-latest=""
      data-unseen={unseen ? "" : undefined}
      onPointerDown={onPointerDown}
      onClick={onJump}
    >
      <ArrowDownIcon aria-hidden />
      {renderRich(tx("Jump to latest{value}"), {
        value: unseen ? (
          <span
            className="ms-0.5 rounded-full bg-background px-1.5 text-2xs font-semibold leading-4 text-foreground"
            aria-hidden
          >
            {tx("New")}
          </span>
        ) : null,
      })}
    </Button>
  );
}
