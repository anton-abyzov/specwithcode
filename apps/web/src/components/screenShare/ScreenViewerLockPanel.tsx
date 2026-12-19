import { packScreenShareUnlock } from "@specweave-studio/contracts";
import { KeyboardIcon, LockKeyholeIcon } from "lucide-react";
import { type FormEvent, useId, useLayoutEffect, useRef, useState } from "react";
import { useTx } from "../../i18n";
import { Button } from "../ui/button";
import { Input } from "../ui/input";
import { screenViewerCanRequestControl, type ScreenViewerModel } from "./screenViewer.logic";
import {
  screenViewerLockInputReady,
  screenViewerLockWords,
  screenViewerUnlockBlock,
} from "./screenViewerLock.logic";

/**
 * Always a sibling of the remote keyboard target. The native, uncontrolled
 * input owns its contents until submit. Only validation errors enter React.
 */
export function ScreenViewerLockPanel({
  machine,
  model,
  now,
  onUnlock,
  onRequestControl,
  onSendKeys,
  keyboardHere,
}: {
  machine: string;
  model: ScreenViewerModel;
  now: number;
  onUnlock: (record: Uint8Array) => void;
  onRequestControl?: (() => void) | undefined;
  onSendKeys: () => void;
  keyboardHere: boolean;
}) {
  const tx = useTx();
  const field = useRef<HTMLInputElement>(null);
  const statusId = useId();
  const [error, setError] = useState<"empty" | "too_long" | null>(null);
  const words = screenViewerLockWords(model, now);
  const block = screenViewerUnlockBlock(model, now);
  const canType = screenViewerLockInputReady(model);
  useLayoutEffect(() => {
    if (!canType) return;
    const input = field.current;
    if (!input) return;
    return () => {
      input.value = "";
    };
  }, [canType]);
  if (!words) return null;

  const submit = (event: FormEvent) => {
    event.preventDefault();
    event.stopPropagation();
    const input = field.current;
    if (block !== null || !input) return;
    const record = packScreenShareUnlock(input.value);
    input.value = "";
    if (typeof record === "string") {
      setError(record);
      input.focus();
      return;
    }
    setError(null);
    onUnlock(record);
  };
  return (
    <section
      aria-label={tx(words.title, { machine })}
      className={
        model.hasPicture
          ? "shrink-0 border-b border-border bg-background px-4 py-2"
          : "pointer-events-none absolute inset-0 z-10 flex items-center justify-center overflow-auto p-4"
      }
      data-screen-lock-panel=""
    >
      <div
        className={
          model.hasPicture
            ? "flex flex-wrap items-center justify-center gap-x-4 gap-y-2"
            : "pointer-events-auto my-auto w-full max-w-md space-y-4 rounded-xl border border-border bg-popover p-5 text-popover-foreground shadow-lg"
        }
      >
        <div className="min-w-0">
          <h3 className="flex items-center gap-2 text-sm font-medium">
            <LockKeyholeIcon className="size-4 shrink-0" aria-hidden />
            <span className="truncate">{tx(words.title, { machine })}</span>
          </h3>
          <p className="mt-1 text-xs text-muted-foreground" id={statusId} role="status">
            {tx(words.status, { machine, time: words.time ?? "" })}
          </p>
        </div>
        {model.control.mode === "viewing" && onRequestControl ? (
          <Button onClick={onRequestControl} disabled={!screenViewerCanRequestControl(model)}>
            {tx("Request control")}
          </Button>
        ) : null}
        {canType ? (
          <>
            <form onSubmit={submit} autoComplete="off" className="min-w-0 max-w-md grow basis-64">
              <div className="flex items-center gap-2">
                <Input
                  nativeInput
                  ref={field}
                  type="password"
                  autoComplete="off"
                  autoCorrect="off"
                  autoCapitalize="none"
                  spellCheck={false}
                  autoFocus
                  className="min-w-0 flex-1"
                  placeholder={tx("Login password")}
                  aria-label={tx("Login password for {machine}", { machine })}
                  aria-describedby={statusId}
                  aria-invalid={error !== null}
                  onInput={() => setError(null)}
                  onKeyDown={(event) => event.stopPropagation()}
                  onKeyUp={(event) => event.stopPropagation()}
                  onCopy={(event) => event.preventDefault()}
                  onCut={(event) => event.preventDefault()}
                  onDragStart={(event) => event.preventDefault()}
                />
                <Button type="submit" disabled={block !== null}>
                  {tx("Unlock")}
                </Button>
              </div>
              {error ? (
                <p role="alert" className="mt-1 text-xs text-error-foreground">
                  {tx(
                    error === "too_long"
                      ? "This password is too long to send."
                      : "Enter a password.",
                  )}
                </p>
              ) : null}
            </form>
            {keyboardHere ? (
              <p className="text-xs text-warning-foreground" role="status">
                {tx(
                  "Keys go to {machine}. Press Control+Option+Escape to stop. After a long pause, press Backspace once.",
                  { machine },
                )}
              </p>
            ) : (
              <Button variant="outline" size="compact" onClick={onSendKeys}>
                <KeyboardIcon />
                {tx("Send keys directly")}
              </Button>
            )}
          </>
        ) : null}
      </div>
    </section>
  );
}
