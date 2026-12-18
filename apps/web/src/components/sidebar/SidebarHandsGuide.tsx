import { LIVE_AGENT_NAME } from "@specweave-studio/shared/liveAgent/names";
import { XIcon } from "lucide-react";
import { useId, useState, type RefObject } from "react";

import { useTx } from "../../i18n";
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

/**
 * The first hint beside the launcher, for someone who has never called it. It never blocks: a click
 * anywhere else or Escape closes it, like its own button.
 */
export function FirstCallHint({
  anchor,
  open,
  onDismiss,
}: {
  anchor: Anchor;
  open: boolean;
  onDismiss: () => void;
}) {
  const tx = useTx();
  const title = useId();
  return (
    <Popover open={open} onOpenChange={(next) => (next ? undefined : onDismiss())}>
      <PopoverPopup
        data-first-call="hint"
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
            {tx("Type in the bar or speak when it says Listening. {name} acts on your screen.", {
              name: LIVE_AGENT_NAME,
            })}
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

/** A release-page walkthrough and a separate example on an already visible inbox. Shown once, after the first start. */
export function FirstCallCoach({
  anchor,
  open,
  onDone,
}: {
  anchor: Anchor;
  open: boolean;
  onDone: () => void;
}) {
  const tx = useTx();
  const title = useId();
  const [step, setStep] = useState(0);
  const steps = [
    {
      heading: tx("Open the release notes"),
      say: tx("“Open Persi releases on GitHub in a new tab.”"),
    },
    {
      heading: tx("Scroll if you need to see the release"),
      say: tx("“Scroll down.”"),
    },
    {
      heading: tx("Point without clicking"),
      say: tx("“Point to the latest release.”"),
    },
    {
      heading: tx("In an inbox with the message in view"),
      say: tx("“Point to Maya’s message about the launch.”"),
    },
  ];
  const current = steps[step]!;
  const last = step === steps.length - 1;
  return (
    <Popover open={open} onOpenChange={closeOnEscape(onDone)}>
      <PopoverPopup
        data-first-call="coach"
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
          <p aria-live="polite" className="rounded-md bg-muted/60 px-3 py-2 text-sm">
            {tx("Type {words} or say it when the bar says Listening.", { words: current.say })}
          </p>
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
                <Button size="sm" variant="outline" onClick={() => setStep(step - 1)}>
                  {tx("Back")}
                </Button>
              )}
              <Button size="sm" onClick={() => (last ? onDone() : setStep(step + 1))}>
                {last ? tx("Done") : tx("Next")}
              </Button>
            </div>
          </div>
        </div>
      </PopoverPopup>
    </Popover>
  );
}
