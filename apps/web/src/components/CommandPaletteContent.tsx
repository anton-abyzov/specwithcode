import { ArrowDownIcon, ArrowUpIcon } from "lucide-react";
import {
  type ComponentProps,
  type ReactNode,
  type RefObject,
  useLayoutEffect,
  useRef,
} from "react";

import { Command, CommandFooter, CommandInput, CommandPanel } from "./ui/command";
import { Kbd, KbdGroup } from "./ui/kbd";

type CommandPaletteContentProps = Omit<ComponentProps<typeof Command>, "children"> & {
  readonly children: ReactNode;
  readonly escapeLabel?: ReactNode;
  readonly footerActionLabel?: ReactNode;
  readonly footerTrailing?: ReactNode;
  readonly inputAccessory?: ReactNode;
  /** A line under the input, such as dictation status. */
  readonly inputStatus?: ReactNode;
  /** Receives the search input, for callers that write into it (dictation). */
  readonly fieldRef?: RefObject<HTMLInputElement | null>;
  readonly primaryAction?: ReactNode;
  readonly inputProps: ComponentProps<typeof CommandInput>;
  /**
   * How tall the results panel may grow: the palette's list, a taller file list, or the whole
   * dialog body (for modes that lay out their own status and empty states).
   */
  readonly panelSize?: "list" | "tall-list" | "fill" | "form";
  readonly showBackHint?: boolean;
  readonly testId?: string;
};

/**
 * Shared command palette chrome. Palette modes provide their query behavior,
 * results, and optional input accessory while retaining one input, panel, and
 * keyboard-hint gutter.
 */
export function CommandPaletteContent({
  children,
  escapeLabel = "Close",
  footerActionLabel,
  footerTrailing,
  inputAccessory,
  inputStatus,
  fieldRef,
  primaryAction,
  inputProps,
  panelSize = "list",
  showBackHint,
  testId,
  ...commandProps
}: CommandPaletteContentProps) {
  const inputRef = useRef<HTMLInputElement>(null);

  // Direct-open flows replace the initial palette view after the dialog has
  // already moved focus. Reclaim it when the replacement input mounts so
  // typing cannot continue in the composer behind the modal.
  useLayoutEffect(() => {
    inputRef.current?.focus();
  }, []);
  useLayoutEffect(() => {
    if (!fieldRef) return;
    fieldRef.current = inputRef.current;
    return () => {
      fieldRef.current = null;
    };
  }, [fieldRef]);

  return (
    <div
      className="contents"
      data-testid={testId}
      data-command-form={panelSize === "form" ? "" : undefined}
    >
      <Command {...commandProps}>
        <div className="relative">
          <CommandInput {...inputProps} ref={inputRef} />
          {inputAccessory}
        </div>
        {inputStatus}
        <CommandPanel
          className={
            panelSize === "form"
              ? "min-h-0 flex-1 overflow-y-auto overscroll-contain scroll-py-2"
              : panelSize === "fill"
                ? "flex min-h-0 flex-1 flex-col"
                : panelSize === "tall-list"
                  ? "max-h-[min(34rem,76vh)]"
                  : "max-h-[min(28rem,70vh)]"
          }
        >
          {children}
        </CommandPanel>
        {primaryAction}
        <CommandFooter className="max-sm:flex-col max-sm:items-start">
          <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
            {/* A form is tapped on a phone: arrow and Esc hints mean nothing there. */}
            <KbdGroup className={panelSize === "form" ? "max-sm:hidden" : undefined}>
              <Kbd>
                <ArrowUpIcon />
              </Kbd>
              <Kbd>
                <ArrowDownIcon />
              </Kbd>
              <span>Navigate</span>
            </KbdGroup>
            {footerActionLabel !== undefined ? (
              <KbdGroup>
                <Kbd keyName="enter" />
                <span>{footerActionLabel}</span>
              </KbdGroup>
            ) : null}
            {showBackHint ? (
              <KbdGroup>
                <Kbd keyName="backspace" />
                <span>Back</span>
              </KbdGroup>
            ) : null}
            <KbdGroup className={panelSize === "form" ? "max-sm:hidden" : undefined}>
              <Kbd keyName="escape" />
              <span>{escapeLabel}</span>
            </KbdGroup>
          </div>
          {footerTrailing}
        </CommandFooter>
      </Command>
    </div>
  );
}
