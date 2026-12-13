/**
 * Dictation into a finder's search field (sidebar thread search, project
 * scope menu, command palette). It is the composer's dictation: the same
 * desktop speech bridge, language and consent. Each finished phrase lands in
 * the field at the caret, where it can be edited like typed text, and the
 * finder searches it exactly as if it had been typed. Speaking never opens a
 * result: the person still picks one. Closing the finder turns the microphone
 * off and drops anything not yet written. Without the desktop bridge (a
 * browser, an unsupported machine) there is no button and typing works as before.
 */
import { MicIcon, SettingsIcon, XIcon } from "lucide-react";
import { type RefObject, useCallback, useEffect, useLayoutEffect, useRef } from "react";

import { cn } from "~/lib/utils";
import {
  insertDictatedText,
  useVoiceDictation,
  type VoiceDictation,
} from "./studio/VoiceDictation";
import { registerDictationTarget } from "./studio/dictationShortcut";
import { VoiceConsentDialog } from "./studio/VoiceCall";
import { Button } from "./ui/button";
import { Tooltip, TooltipPopup, TooltipTrigger } from "./ui/tooltip";

export function useFinderDictation(input: {
  readonly inputRef: RefObject<HTMLInputElement | null>;
  /** Called with the field's next value; the finder treats it as typed. */
  readonly onChange: (value: string) => void;
  /** False once the finder closes: the microphone goes off with it. */
  readonly open: boolean;
  /** Distinguishes finders so leaving one never ends another's recording. */
  readonly scope: string;
}): VoiceDictation {
  const onChangeRef = useRef(input.onChange);
  const openRef = useRef(input.open);
  useLayoutEffect(() => {
    onChangeRef.current = input.onChange;
    openRef.current = input.open;
  });
  const insert = useCallback(
    (text: string) => {
      const field = input.inputRef.current;
      if (!field || !openRef.current) return;
      const focused = document.activeElement === field;
      const next = focused
        ? insertDictatedText(
            field.value,
            text,
            field.selectionStart ?? undefined,
            field.selectionEnd ?? undefined,
          )
        : insertDictatedText(field.value, text);
      onChangeRef.current(next.value);
      window.requestAnimationFrame(() => {
        if (document.activeElement === field) field.setSelectionRange(next.caret, next.caret);
      });
    },
    [input.inputRef],
  );
  const dictation = useVoiceDictation(
    (update) => {
      const field = input.inputRef.current;
      onChangeRef.current(update(field?.value ?? ""));
    },
    input.scope,
    { insert },
  );
  // Joins the composers' registry so a composer that starts dictating stops
  // this finder, and the other way round: the desktop grants one microphone
  // per window. The dictation shortcut never picks a finder.
  const latest = useRef(dictation);
  useLayoutEffect(() => {
    latest.current = dictation;
  });
  useEffect(
    () =>
      registerDictationTarget({
        root: { current: null },
        // Never "available" to the shortcut's pick; still stopped by stopOtherDictation.
        control: () => ({ ...latest.current, available: false }),
        disabled: () => true,
      }),
    [],
  );
  const { cancel } = dictation;
  useEffect(() => {
    if (!input.open) cancel();
  }, [cancel, input.open]);
  // The consent dialog takes focus, which can close a popup finder: allowing
  // then saves the choice without opening the microphone for a closed finder.
  const allow = useCallback(() => {
    dictation.allow();
    if (!openRef.current) cancel();
  }, [cancel, dictation]);
  return { ...dictation, allow };
}

/** The microphone button at the end of a finder's search field; nothing when dictation is unavailable. */
export function FinderDictationButton({
  dictation,
  label,
  className,
}: {
  dictation: VoiceDictation;
  /** What is being searched, for the button's name: "threads", "projects". */
  label: string;
  className?: string;
}) {
  if (!dictation.available) return null;
  const name = dictation.active ? "Stop dictating" : `Search ${label} by voice`;
  return (
    <>
      <Tooltip>
        <TooltipTrigger
          render={
            <Button
              type="button"
              size="icon-micro"
              variant={dictation.active ? "ghost-destructive" : "ghost-muted"}
              className={cn("shrink-0", className)}
              aria-label={name}
              aria-pressed={dictation.active}
              data-finder-dictation=""
              disabled={dictation.phase === "finishing"}
              // Keep focus (and the caret) in the field the words land in.
              onMouseDown={(event) => event.preventDefault()}
              onClick={() => void (dictation.active ? dictation.stop() : dictation.start())}
            />
          }
        >
          <MicIcon className="size-3.5" />
        </TooltipTrigger>
        <TooltipPopup side="bottom">{name}</TooltipPopup>
      </Tooltip>
      <VoiceConsentDialog
        open={dictation.consentOpen}
        setupBytes={dictation.setupBytes}
        onCancel={dictation.cancelConsent}
        onAllow={dictation.allow}
        allowLabel="Allow and dictate"
      />
    </>
  );
}

export function finderDictationStatus(
  dictation: Pick<VoiceDictation, "phase" | "writing" | "notice" | "setupPercent">,
): string | null {
  switch (dictation.phase) {
    case "idle":
    case "error":
      return null;
    case "starting":
      return dictation.setupPercent !== null
        ? `Downloading free speech files: ${dictation.setupPercent}%`
        : "Getting ready…";
    case "finishing":
      return "Writing…";
    case "listening":
      return (
        dictation.notice ??
        (dictation.writing
          ? "Listening · writing…"
          : "Listening. Your words fill the search; nothing opens until you pick a result.")
      );
  }
}

/** One line under a finder's field while dictating, or the error that stopped it. */
export function FinderDictationStatus({
  dictation,
  className,
}: {
  dictation: VoiceDictation;
  className?: string;
}) {
  if (dictation.phase === "error") {
    return (
      <div
        role="alert"
        className={cn(
          "flex items-start gap-1 px-2 py-1 text-destructive-foreground text-xs",
          className,
        )}
      >
        <span className="min-w-0 flex-1">{dictation.error}</span>
        {/Sound settings|System Settings/.test(dictation.error ?? "") ? (
          <Button
            type="button"
            size="icon-micro"
            variant="ghost-muted"
            aria-label="Open microphone settings"
            onClick={dictation.openMicrophoneSettings}
          >
            <SettingsIcon className="size-3" />
          </Button>
        ) : null}
        <Button
          type="button"
          size="icon-micro"
          variant="ghost-muted"
          aria-label="Dismiss dictation error"
          onClick={dictation.dismiss}
        >
          <XIcon className="size-3" />
        </Button>
      </div>
    );
  }
  const text = finderDictationStatus(dictation);
  if (text === null) return null;
  return (
    <div
      role="status"
      className={cn("px-2 py-1 text-muted-foreground text-xs", className)}
      data-finder-dictation-status=""
    >
      {text}
    </div>
  );
}
