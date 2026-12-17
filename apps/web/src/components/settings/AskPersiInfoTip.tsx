import { InfoIcon } from "lucide-react";
import { useId, useState } from "react";

import { Button } from "../ui/button";
import { Tooltip, TooltipPopup, TooltipTrigger } from "../ui/tooltip";

/**
 * A small info button beside a Persi Jarvis control. The text shows on hover, on keyboard focus and
 * on a click or tap, and screen readers hear it as the button's description, so it never lives in
 * a hover alone.
 */
export function InfoTip({
  label,
  children,
  className,
}: {
  /** What the button is about, as a screen reader names it: "About Speed". */
  label: string;
  children: string;
  className?: string;
}) {
  const id = useId();
  const [open, setOpen] = useState(false);
  return (
    <Tooltip open={open} onOpenChange={setOpen}>
      <TooltipTrigger
        render={
          <Button
            type="button"
            size="icon-micro"
            variant="ghost-muted"
            data-info-tip
            aria-label={label}
            aria-describedby={id}
            onClick={() => setOpen((shown) => !shown)}
            {...(className ? { className } : {})}
          />
        }
      >
        <InfoIcon aria-hidden className="size-3.5" />
      </TooltipTrigger>
      <TooltipPopup side="top">{children}</TooltipPopup>
      <span id={id} hidden>
        {children}
      </span>
    </Tooltip>
  );
}
