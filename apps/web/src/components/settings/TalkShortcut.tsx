import { CheckCircle2Icon } from "lucide-react";
import { useEffectEvent, useLayoutEffect, useState } from "react";
import { useTx } from "../../i18n";
import { cn } from "../../lib/utils";
import { macShortcut } from "./HandsArtwork";
import { shortcutParts } from "./HandsKeyboard";
import type { HandsBridge } from "./liveAgentBridge";

const GLYPHS: Readonly<Record<string, string>> = {
  Control: "⌃",
  Option: "⌥",
  Command: "⌘",
  Shift: "⇧",
};

/** One subscription for the whole dialog, including the review and voice check.
 * Only the registered desktop callback can confirm success. In particular, the
 * recorder seeing a keystroke says nothing about whether macOS gave us the chord. */
export function useShortcutTest(
  bridge: HandsBridge,
  shortcut: string | undefined,
  page: string,
  onConflict: (chord: string | null) => void,
) {
  const [tested, setTested] = useState<{ chord: string; page: string } | null>(null);
  const receive = useEffectEvent((chord: string, taken: boolean) => {
    if (chord !== shortcut) return;
    if (taken) {
      setTested(null);
      onConflict(chord);
    } else {
      onConflict(null);
      setTested({ chord, page });
    }
  });
  useLayoutEffect(() => bridge.testShortcut?.(receive), [bridge]);
  // A round trip to an earlier binding or step requires a fresh registered press.
  if (tested && (tested.chord !== shortcut || tested.page !== page)) {
    setTested(null);
    return null;
  }
  return tested;
}

export function ShortcutWorks() {
  const tx = useTx();
  return (
    <span role="status" className="flex flex-col gap-0.5">
      <span className="flex items-center gap-1.5 text-sm font-medium text-success-foreground">
        <CheckCircle2Icon aria-hidden className="size-4" />
        {tx("Shortcut works")}
      </span>
      <span className="text-xs text-muted-foreground">
        {tx("This was a test. Nothing started.")}
      </span>
    </span>
  );
}

/** Only track the displayed keys, never typed text. macOS can deliver the last
 * key to the global shortcut instead of the page. Light it from the receipt
 * until keyup, a modifier release (Command can mask keyup), or focus loss. */
export function TalkKeys({
  shortcut,
  tested,
  unavailable,
}: {
  unavailable: boolean;
  shortcut: string;
  tested: ReturnType<typeof useShortcutTest>;
}) {
  const tx = useTx();
  const parts = shortcutParts(shortcut);
  const [held, setHeld] = useState<readonly string[]>([]);
  const [released, setReleased] = useState<typeof tested>(null);
  const release = useEffectEvent(() => setReleased(tested));
  useLayoutEffect(() => {
    const keys = shortcutParts(shortcut).flatMap((part) => part.codes);
    const down = (event: KeyboardEvent) => {
      if (event.defaultPrevented || event.repeat || !keys.includes(event.code)) return;
      setHeld((old) => (old.includes(event.code) ? old : [...old, event.code]));
    };
    const up = (event: KeyboardEvent) => {
      if (!keys.includes(event.code)) return;
      release();
      setHeld((old) =>
        old.filter(
          (code) =>
            code !== event.code &&
            (!event.code.startsWith("Meta") || /^(Control|Shift|Alt|Meta)/.test(code)),
        ),
      );
    };
    const reset = () => {
      release();
      setHeld([]);
    };
    window.addEventListener("keydown", down);
    window.addEventListener("keyup", up);
    window.addEventListener("blur", reset);
    // A test in another app delivers a receipt without a local keyup.
    window.addEventListener("focus", reset);
    document.addEventListener("visibilitychange", reset);
    return () => {
      window.removeEventListener("keydown", down);
      window.removeEventListener("keyup", up);
      window.removeEventListener("blur", reset);
      window.removeEventListener("focus", reset);
      document.removeEventListener("visibilitychange", reset);
    };
  }, [shortcut]);
  const pressed = parts.map((part) => part.codes.some((code) => held.includes(code)));
  if (tested && released !== tested && pressed.slice(0, -1).every(Boolean))
    pressed[parts.length - 1] = true;
  return (
    <div className="flex flex-wrap items-center gap-3 rounded-lg border bg-muted/30 px-3.5 py-3">
      <div role="img" aria-label={macShortcut(shortcut)} className="flex flex-wrap gap-2">
        {parts.map((part, i) => (
          <kbd
            key={part.label + i}
            aria-hidden
            data-held={pressed[i] || undefined}
            className={cn(
              "flex h-13 min-w-13 flex-col items-center justify-center gap-0.5 rounded-md border border-b-2 px-2.5 font-sans shadow-xs",
              pressed[i]
                ? "translate-y-px border-success bg-success/12 text-success-foreground"
                : "bg-background",
            )}
          >
            <span className="text-lg leading-none font-medium">
              {GLYPHS[part.label] ?? part.label}
            </span>
            {GLYPHS[part.label] && <span className="text-2xs">{part.label}</span>}
          </kbd>
        ))}
      </div>
      {tested ? (
        <ShortcutWorks />
      ) : (
        <div className="flex flex-col gap-0.5">
          <span className="text-sm font-medium">{macShortcut(shortcut)}</span>
          <span className="text-xs text-muted-foreground">
            {unavailable
              ? tx("Shortcut unavailable")
              : tx("Press these keys to test. The mic stays off.")}
          </span>
        </div>
      )}
    </div>
  );
}
