import { LIVE_AGENT_NAME } from "@specweave-studio/shared/liveAgent/names";
import type { InputCard } from "@specweave-studio/shared/liveAgent/protocol";
import { XIcon } from "lucide-react";
import { useId, useRef, useState, type RefObject } from "react";

import { useTx } from "../../i18n";
import { macShortcut } from "../settings/HandsArtwork";
import { Button } from "../ui/button";
import { Popover, PopoverPopup } from "../ui/popover";

type Anchor = RefObject<HTMLElement | null>;

/**
 * Only Escape and the popup's own buttons close the coach. A click elsewhere, or a click the
 * session makes on the screen, leaves it open: the person may still be reading it.
 */
function closeOnEscape(onClose: () => void) {
  return (open: boolean, details: { reason?: string }) => {
    if (!open && details.reason === "escape-key") onClose();
  };
}

/** What "Show the bar" came to; see `FirstCallCoach`'s `onShowBar`. */
export type ShowBarResult = "shown" | "open" | "failed";

/**
 * How to reach Persi Jarvis, true as built: typing goes to the bar only after a click in it (the
 * bar never takes the keyboard by itself, so the window in front keeps it), and the talk shortcut
 * opens one listening turn. Never "Type" without where: words typed anywhere else land in Persi.
 */
function useHowToAsk(shortcut: string | null | undefined) {
  const tx = useTx();
  const type = tx("Click in the {name} bar, type it and press Return.", { name: LIVE_AGENT_NAME });
  const speak = shortcut
    ? tx("Or press {keys} and say it.", { keys: macShortcut(shortcut) })
    : tx("Or click the microphone in the bar and say it.");
  return `${type} ${speak}`;
}

/**
 * The first hint beside the launcher, for someone who has never called it. It never blocks: a click
 * anywhere else or Escape closes it, like its own button.
 */
export function FirstCallHint({
  anchor,
  open,
  onDismiss,
  shortcut,
}: {
  anchor: Anchor;
  open: boolean;
  onDismiss: () => void;
  /** The talk shortcut as an accelerator, when known; null while it does nothing. */
  shortcut?: string | null | undefined;
}) {
  const tx = useTx();
  const title = useId();
  // Shown before any session: there is no bar yet, so it says how the bar appears first.
  const how = shortcut
    ? tx(
        "Click this button and the {name} bar appears. Click in it to type, or press {keys} and speak.",
        { name: LIVE_AGENT_NAME, keys: macShortcut(shortcut) },
      )
    : tx(
        "Click this button and the {name} bar appears. Click in it to type, or click its microphone and speak.",
        { name: LIVE_AGENT_NAME },
      );
  return (
    <Popover modal={false} open={open} onOpenChange={(next) => (next ? undefined : onDismiss())}>
      <PopoverPopup
        data-first-call="hint"
        finalFocus={false}
        anchor={anchor}
        side="top"
        align="end"
        width="sm"
        padding="compact"
        initialFocus={false}
        aria-labelledby={title}
      >
        <div className="grid gap-1.5">
          <p id={title} className="text-sm font-semibold">
            {tx("Talk to your Mac")}
          </p>
          <p className="text-sm text-muted-foreground">
            {how}{" "}
            {tx(
              "It works in other apps, never on Persi. If several windows fit, it asks which one.",
            )}
          </p>
          <div className="mt-1 flex justify-end">
            <Button size="sm" variant="outline" onClick={onDismiss}>
              {tx("Got it")}
            </Button>
          </div>
        </div>
      </PopoverPopup>
    </Popover>
  );
}

/**
 * A release-page walkthrough, a separate example on an already visible inbox, and a window
 * change. Shown once, after the first start. The card lives in Persi's window. "Show the bar"
 * sends its bounds so the two stay readable.
 */
export function FirstCallCoach({
  anchor,
  open,
  onDone,
  shortcut,
  onShowBar,
  initialStep = 0,
}: {
  anchor: Anchor;
  open: boolean;
  onDone: () => void;
  /** The talk shortcut as an accelerator, when known; null while it does nothing. */
  shortcut?: string | null | undefined;
  /**
   * Opens the bar's text field with the keyboard in it. Resolves "shown" when the field has the
   * keyboard, "open" when the bar runs but the field could not take it (an older helper), and
   * "failed" when the Mac could not say, so the bar may not be on screen.
   */
  onShowBar?: ((card?: InputCard) => Promise<ShowBarResult>) | undefined;
  initialStep?: number;
}) {
  const tx = useTx();
  const title = useId();
  const popup = useRef<HTMLDivElement>(null);
  const press = useRef(0);
  const [step, setStep] = useState(initialStep);
  // Only the latest press speaks, and only when the keyboard did not reach the bar.
  const [shown, setShown] = useState<"idle" | "busy" | "open" | "failed">("idle");
  const how = useHowToAsk(shortcut);
  const steps = [
    {
      heading: tx("Open the release notes"),
      say: tx("“Open Persi releases on GitHub in a new tab.”"),
      note: null,
    },
    {
      heading: tx("Scroll if you need to see the release"),
      say: tx("“Scroll down.”"),
      note: null,
    },
    {
      heading: tx("Point without clicking"),
      say: tx("“Point to the latest release.”"),
      note: tx("It points in the window in front."),
    },
    {
      heading: tx("In an inbox with the message in view"),
      say: tx("“Point to Maya’s message about the launch.”"),
      note: null,
    },
    {
      heading: tx("Change a window"),
      say: tx("“Make this window bigger.”"),
      note: tx(
        "If several windows fit, {name} suggests one. Answer “yes”, name an app or choose “the reply”.",
        { name: LIVE_AGENT_NAME },
      ),
    },
  ];
  const current = steps[Math.min(Math.max(step, 0), steps.length - 1)]!;
  // A line about an earlier press belongs to the step it was pressed on.
  const go = (next: number) => {
    press.current++;
    setShown("idle");
    setStep(next);
  };
  const last = step >= steps.length - 1;
  const showBar = async () => {
    if (!onShowBar || shown === "busy") return;
    const request = ++press.current;
    const rect = popup.current?.getBoundingClientRect();
    const card =
      rect && rect.width > 0 && rect.height > 0
        ? {
            x: Math.round(rect.x),
            y: Math.round(rect.y),
            w: Math.ceil(rect.width),
            h: Math.ceil(rect.height),
          }
        : undefined;
    setShown("busy");
    const result = await onShowBar(card).catch((): ShowBarResult => "failed");
    if (request === press.current) setShown(result === "shown" ? "idle" : result);
  };
  return (
    <Popover modal={false} open={open} onOpenChange={closeOnEscape(onDone)}>
      <PopoverPopup
        ref={popup}
        data-first-call="coach"
        initialFocus={false}
        finalFocus={false}
        anchor={anchor}
        side="top"
        align="end"
        width="md"
        aria-labelledby={title}
      >
        <div className="grid gap-3">
          <div className="flex items-start justify-between gap-3">
            <div className="grid gap-0.5">
              <p className="text-xs text-muted-foreground tabular-nums">
                {tx("Try it, {step} of {count}", {
                  step: String(step + 1),
                  count: String(steps.length),
                })}
              </p>
              <p id={title} className="text-base font-semibold">
                {current.heading}
              </p>
            </div>
            <Button
              size="icon-xs"
              variant="ghost-muted"
              aria-label={tx("Close tips")}
              onClick={onDone}
            >
              <XIcon aria-hidden className="size-3.5" />
            </Button>
          </div>
          <div aria-live="polite" className="grid gap-1 rounded-md bg-muted/60 px-3 py-2 text-sm">
            <p className="font-medium">{current.say}</p>
            <p className="text-muted-foreground">{how}</p>
          </div>
          {current.note && <p className="text-sm">{current.note}</p>}
          {onShowBar && (
            <div className="grid gap-1">
              <div>
                <Button
                  size="sm"
                  variant="outline"
                  aria-busy={shown === "busy"}
                  onClick={() => void showBar()}
                >
                  {tx("Show the bar")}
                </Button>
              </div>
              {(shown === "open" || shown === "failed") && (
                <p aria-live="polite" className="text-sm text-muted-foreground">
                  {shown === "open"
                    ? tx(
                        "The bar is open, but it could not take the keyboard. Click in it to type.",
                      )
                    : tx(
                        "{name} could not show the bar. If you don't see it, click the {name} button.",
                        { name: LIVE_AGENT_NAME },
                      )}
                </p>
              )}
            </div>
          )}
          <p className="text-sm text-muted-foreground">
            {tx("To stop at once, press Esc twice. Move the pointer to pause.")}
          </p>
          <div className="flex items-center justify-between gap-2">
            <div aria-hidden className="flex gap-1">
              {steps.map((entry, index) => (
                <span
                  key={entry.heading}
                  className={
                    index === step
                      ? "size-1.5 rounded-full bg-primary"
                      : "size-1.5 rounded-full bg-muted-foreground/40"
                  }
                />
              ))}
            </div>
            <div className="flex gap-2">
              {step > 0 && (
                <Button size="sm" variant="outline" onClick={() => go(step - 1)}>
                  {tx("Back")}
                </Button>
              )}
              <Button size="sm" onClick={() => (last ? onDone() : go(step + 1))}>
                {last ? tx("Done") : tx("Next")}
              </Button>
            </div>
          </div>
        </div>
      </PopoverPopup>
    </Popover>
  );
}
