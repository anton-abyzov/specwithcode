/**
 * 1519 `text`: "Type text…" in the Keys menu. The owner writes or pastes text here and clicks
 * Type; it is typed on the controlled Mac as characters (as Jump Desktop's "Paste as
 * keystrokes"). Only that click sends anything: this is not clipboard sharing, and the clipboard
 * is never read. Long text goes in paced records with progress; Stop, closing the dialog, the end
 * of control or a lock stops the rest.
 */
import { useEffect, useRef, useState } from "react";

import { useTx } from "../../i18n";
import { Button } from "../ui/button";
import {
  Dialog,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogPanel,
  DialogPopup,
  DialogTitle,
} from "../ui/dialog";
import { Textarea } from "../ui/textarea";
import {
  TYPE_TEXT_MAX,
  TypeTextRun,
  typeTextRecords,
  type TypeTextLink,
} from "./screenViewerText.logic";

/** How often the run looks whether its next record can go. */
const TYPE_TEXT_TICK_MS = 20;

export function ScreenViewerTypeText({
  machine,
  open,
  onOpenChange,
  ready,
  link,
}: {
  machine: string;
  open: boolean;
  onOpenChange: (open: boolean) => void;
  /** Text can be typed now: this device controls the Mac, it is unlocked, and it reads `text`. */
  ready: boolean;
  /** The view's session, for the records. */
  link: TypeTextLink;
}) {
  const tx = useTx();
  const [text, setText] = useState("");
  const [run, setRun] = useState<TypeTextRun | null>(null);
  // Bumped on each step, so the progress shows.
  const [, setSteps] = useState(0);
  const linkRef = useRef(link);
  const readyRef = useRef(ready);
  useEffect(() => {
    linkRef.current = link;
    readyRef.current = ready;
  });

  useEffect(() => {
    if (run === null || run.state !== "typing") return;
    const bump = () => setSteps((value) => value + 1);
    const timer = setInterval(() => {
      const link = linkRef.current;
      const now = performance.now();
      // Control ended or the Mac locked: the rest is not typed, now or after an unlock. (The
      // session stops the run itself as soon as it hears so; this is what the dialog shows.)
      if (!readyRef.current) run.stop("ended");
      run.expire(now);
      // One record at a time, each once the last was typed, and never behind other input.
      const next = link.busy() ? null : run.take(now);
      if (next !== null)
        link.send({ run: run.run, seq: next.seq }, next.events, (outcome, posted) => {
          run.settle(next.seq, outcome, posted);
          bump();
        });
      if (run.state !== "typing") {
        link.stop(run.run);
        clearInterval(timer);
      }
      bump();
    }, TYPE_TEXT_TICK_MS);
    return () => {
      clearInterval(timer);
      run.stop();
      linkRef.current.stop(run.run);
    };
  }, [run]);

  /** Stop and Close: what is not sent yet is not sent, including a record waiting in the session. */
  const stopRun = () => {
    if (run === null) return;
    run.stop();
    link.stop(run.run);
  };

  // Closing the dialog stops the rest, and the next one starts with no progress shown.
  const openChange = (next: boolean) => {
    if (!next) {
      stopRun();
      setRun(null);
    }
    onOpenChange(next);
  };

  const typing = run?.state === "typing";
  const progress =
    run === null
      ? null
      : run.state === "typing"
        ? tx("Typing {typed} of {total} characters on {machine}…", {
            typed: run.typed,
            total: run.total,
            machine,
          })
        : run.state === "done"
          ? tx("Typed {total} characters on {machine}.", { total: run.typed, machine })
          : run.reason === "refused"
            ? tx(
                "{machine} typed {typed} of {total} characters and refused the rest: it locked, or input came too fast.",
                { typed: run.typed, total: run.total, machine },
              )
            : run.reason === "refused_partly"
              ? tx(
                  "{machine} confirmed {typed} of {total} characters and refused the rest. Part of the last few may have been typed.",
                  { typed: run.typed, total: run.total, machine },
                )
              : run.reason === "unsent" || run.reason === "no_answer"
                ? tx(
                    "Stopped after {typed} of {total} characters: {machine} did not confirm the rest.",
                    { typed: run.typed, total: run.total, machine },
                  )
                : tx("Stopped after {typed} of {total} characters.", {
                    typed: run.typed,
                    total: run.total,
                  });

  return (
    <Dialog open={open} onOpenChange={openChange}>
      <DialogPopup className="max-w-lg" data-screen-type-text="">
        <DialogHeader>
          <DialogTitle>{tx("Type text on {machine}", { machine })}</DialogTitle>
          <DialogDescription>
            {tx(
              "Typed as characters, whatever keyboard layout {machine} uses. Return and Tab go as keys. Only what is in this box is sent, when you click Type; the clipboard is never read.",
              { machine },
            )}
          </DialogDescription>
        </DialogHeader>
        <DialogPanel>
          <Textarea
            aria-label={tx("Text to type")}
            value={text}
            maxLength={TYPE_TEXT_MAX}
            disabled={typing}
            onChange={(event) => setText(event.target.value)}
            data-screen-type-text-box=""
          />
          {progress !== null ? (
            <div className="mt-3 space-y-1.5" role="status" aria-live="polite">
              <div className="h-1.5 overflow-hidden rounded-full bg-muted">
                <div
                  className="h-full bg-primary transition-[width]"
                  style={{
                    width: `${run !== null && run.total > 0 ? Math.round((run.typed / run.total) * 100) : 100}%`,
                  }}
                />
              </div>
              <p
                className="text-xs text-muted-foreground tabular-nums"
                data-screen-type-text-progress={run?.state}
                data-screen-type-text-reason={run?.reason ?? undefined}
              >
                {progress}
              </p>
            </div>
          ) : null}
          {!ready ? (
            <p className="mt-3 text-xs text-muted-foreground" data-screen-type-text-blocked="">
              {tx("Nothing can be typed on {machine} now: control ended or it is locked.", {
                machine,
              })}
            </p>
          ) : null}
        </DialogPanel>
        <DialogFooter>
          {typing ? (
            <Button
              variant="outline"
              onClick={() => {
                stopRun();
                setSteps((value) => value + 1);
              }}
              data-screen-type-text-stop=""
            >
              {tx("Stop")}
            </Button>
          ) : (
            <Button variant="outline" onClick={() => openChange(false)}>
              {tx("Close")}
            </Button>
          )}
          <Button
            disabled={!ready || typing || text === ""}
            onClick={() => setRun(new TypeTextRun(typeTextRecords(text), link.start()))}
            data-screen-type-text-go=""
          >
            {tx("Type")}
          </Button>
        </DialogFooter>
      </DialogPopup>
    </Dialog>
  );
}
