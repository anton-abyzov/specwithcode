import { CheckCircle2Icon } from "lucide-react";
import { useEffect, useState } from "react";
import { useTx } from "../../i18n";
import { cn } from "../../lib/utils";
import { holdAppShortcuts } from "./appShortcutHold";

/** One part of a shortcut: its name on screen and the physical keys (`event.code`) that press it. */
export interface ShortcutPart {
  readonly label: string;
  readonly codes: readonly string[];
}

const MODIFIERS: Readonly<Record<string, ShortcutPart>> = {
  Control: { label: "Control", codes: ["ControlLeft", "ControlRight"] },
  Ctrl: { label: "Control", codes: ["ControlLeft", "ControlRight"] },
  Alt: { label: "Option", codes: ["AltLeft", "AltRight"] },
  Option: { label: "Option", codes: ["AltLeft", "AltRight"] },
  Command: { label: "Command", codes: ["MetaLeft", "MetaRight"] },
  Cmd: { label: "Command", codes: ["MetaLeft", "MetaRight"] },
  CommandOrControl: { label: "Command", codes: ["MetaLeft", "MetaRight"] },
  CmdOrCtrl: { label: "Command", codes: ["MetaLeft", "MetaRight"] },
  Super: { label: "Command", codes: ["MetaLeft", "MetaRight"] },
  Meta: { label: "Command", codes: ["MetaLeft", "MetaRight"] },
  Shift: { label: "Shift", codes: ["ShiftLeft", "ShiftRight"] },
};
const NAMED: Readonly<Record<string, ShortcutPart>> = {
  Space: { label: "Space", codes: ["Space"] },
  Up: { label: "Up Arrow", codes: ["ArrowUp"] },
  Down: { label: "Down Arrow", codes: ["ArrowDown"] },
  Left: { label: "Left Arrow", codes: ["ArrowLeft"] },
  Right: { label: "Right Arrow", codes: ["ArrowRight"] },
  Tab: { label: "Tab", codes: ["Tab"] },
  Return: { label: "Return", codes: ["Enter"] },
  Enter: { label: "Return", codes: ["Enter"] },
};

/** The physical keys of an accelerator such as `Control+Alt+H`, in order. */
export function shortcutParts(shortcut: string): readonly ShortcutPart[] {
  return shortcut
    .split("+")
    .filter(Boolean)
    .map(
      (part) =>
        MODIFIERS[part] ??
        NAMED[part] ??
        (/^[A-Za-z]$/.test(part)
          ? { label: part.toUpperCase(), codes: [`Key${part.toUpperCase()}`] }
          : /^\d$/.test(part)
            ? { label: part, codes: [`Digit${part}`] }
            : { label: part, codes: [part] }),
    );
}

const MODIFIER_CODES = new Set(Object.values(MODIFIERS).flatMap((part) => part.codes));

type Key = {
  readonly code: string;
  readonly label: string;
  /** Mac modifier glyph, drawn in the top corner. */
  readonly glyph?: string;
  /** Width in key units. */
  readonly u?: number;
};
const letters = (codes: string, prefix = "Key"): Key[] =>
  [...codes].map((c) => ({ code: `${prefix}${c}`, label: c }));
const ROWS: readonly (readonly Key[])[] = [
  [
    { code: "Backquote", label: "`" },
    ...letters("1234567890", "Digit"),
    { code: "Minus", label: "-" },
    { code: "Equal", label: "=" },
    { code: "Backspace", label: "delete", u: 1.5 },
  ],
  [
    { code: "Tab", label: "tab", u: 1.5 },
    ...letters("QWERTYUIOP"),
    { code: "BracketLeft", label: "[" },
    { code: "BracketRight", label: "]" },
    { code: "Backslash", label: "\\" },
  ],
  [
    { code: "CapsLock", label: "caps lock", u: 1.75 },
    ...letters("ASDFGHJKL"),
    { code: "Semicolon", label: ";" },
    { code: "Quote", label: "'" },
    { code: "Enter", label: "return", u: 1.75 },
  ],
  [
    { code: "ShiftLeft", label: "shift", glyph: "⇧", u: 2.25 },
    ...letters("ZXCVBNM"),
    { code: "Comma", label: "," },
    { code: "Period", label: "." },
    { code: "Slash", label: "/" },
    { code: "ShiftRight", label: "shift", glyph: "⇧", u: 2.25 },
  ],
  [
    // A little wider than the real keys, so each word fits; the space bar gives the room.
    { code: "Fn", label: "fn" },
    { code: "ControlLeft", label: "control", glyph: "⌃", u: 1.25 },
    { code: "AltLeft", label: "option", glyph: "⌥", u: 1.25 },
    { code: "MetaLeft", label: "command", glyph: "⌘", u: 1.5 },
    { code: "Space", label: "", u: 3.75 },
    { code: "MetaRight", label: "command", glyph: "⌘", u: 1.5 },
    { code: "AltRight", label: "option", glyph: "⌥", u: 1.25 },
  ],
];
const DRAWN = new Set([
  ...ROWS.flat().map((key) => key.code),
  "ArrowLeft",
  "ArrowUp",
  "ArrowDown",
  "ArrowRight",
]);

/**
 * While this page has focus and shows, the app's global shortcuts are let go so the whole chord
 * reaches the page instead of starting a session; they come back when the page hides, loses
 * focus, unmounts or its window closes. The shortcut recorder uses the same hold.
 */
function useShortcutPractice() {
  useEffect(() => {
    let release: (() => Promise<void>) | null = null;
    const hold = () => {
      if (!release && document.visibilityState !== "hidden") release = holdAppShortcuts();
    };
    const letGo = () => {
      void release?.();
      release = null;
    };
    const onVisibility = () => {
      if (document.visibilityState === "hidden") letGo();
      else if (document.hasFocus()) hold();
    };
    if (document.hasFocus()) hold();
    window.addEventListener("focus", hold);
    window.addEventListener("blur", letGo);
    window.addEventListener("pagehide", letGo);
    window.addEventListener("beforeunload", letGo);
    document.addEventListener("visibilitychange", onVisibility);
    return () => {
      window.removeEventListener("focus", hold);
      window.removeEventListener("blur", letGo);
      window.removeEventListener("pagehide", letGo);
      window.removeEventListener("beforeunload", letGo);
      document.removeEventListener("visibilitychange", onVisibility);
      letGo();
    };
  }, []);
}

/**
 * The keys held now, by physical position (`event.code`). Nothing typed is read or kept: no
 * `event.key`, no text. Keys are let go on blur, and on Command up, since macOS sends no key up
 * for a letter released while Command is held.
 */
export function useHeldKeys(): ReadonlySet<string> {
  const [held, setHeld] = useState<ReadonlySet<string>>(() => new Set());
  useEffect(() => {
    const change = (code: string, down: boolean) =>
      setHeld((current) => {
        if (current.has(code) === down) return current;
        const next = new Set(current);
        if (down) next.add(code);
        else {
          next.delete(code);
          if (code === "MetaLeft" || code === "MetaRight")
            for (const other of next) if (!MODIFIER_CODES.has(other)) next.delete(other);
        }
        return next;
      });
    const onDown = (event: KeyboardEvent) => {
      // Caps Lock reports down while it is on and up when it goes off, so it would look held.
      if (!event.code || event.repeat || event.code === "CapsLock") return;
      change(event.code, true);
    };
    const onUp = (event: KeyboardEvent) => {
      if (event.code) change(event.code, false);
    };
    const clear = () => setHeld((current) => (current.size === 0 ? current : new Set()));
    const onVisibility = () => {
      if (document.visibilityState !== "visible") clear();
    };
    window.addEventListener("keydown", onDown, true);
    window.addEventListener("keyup", onUp, true);
    window.addEventListener("blur", clear);
    document.addEventListener("visibilitychange", onVisibility);
    return () => {
      window.removeEventListener("keydown", onDown, true);
      window.removeEventListener("keyup", onUp, true);
      window.removeEventListener("blur", clear);
      document.removeEventListener("visibilitychange", onVisibility);
    };
  }, []);
  return held;
}

function Keycap({
  k,
  target,
  down,
  done,
}: {
  k: Key;
  target: boolean;
  down: boolean;
  done: boolean;
}) {
  const modifier = k.glyph !== undefined || k.code === "Fn";
  return (
    <div
      data-code={k.code}
      data-target={target || undefined}
      data-down={down || undefined}
      style={{ flex: `${k.u ?? 1} 1 0` }}
      className={cn(
        "relative flex h-full min-w-0 select-none rounded-sm border text-2xs leading-none shadow-xs motion-safe:transition-[background-color,border-color,transform,box-shadow] motion-safe:duration-100",
        modifier || k.label.length > 1
          ? "flex-col justify-between px-1 py-1"
          : "items-center justify-center text-xs font-medium",
        k.label.length > 1 && !modifier && "justify-end",
        target
          ? done
            ? "border-success bg-success/15 text-success-foreground"
            : down
              ? "border-gold bg-gold-fill text-gold-fill-foreground"
              : "border-gold bg-gold-surface font-medium text-gold-strong ring-2 ring-gold/35"
          : down
            ? "border-border bg-accent text-foreground"
            : "border-border bg-background text-muted-foreground",
        down && "translate-y-px shadow-none",
      )}
    >
      {modifier ? (
        <>
          <span className="self-end text-xs">{k.glyph ?? ""}</span>
          <span className="truncate text-3xs leading-tight">{k.label}</span>
        </>
      ) : (
        <span className="truncate leading-tight">{k.label}</span>
      )}
    </div>
  );
}

/**
 * A Mac keyboard with the shortcut's keys marked where they are. It follows the real keyboard:
 * a held key lights, and the whole chord shows that it works.
 */
export function HandsKeyboard({ shortcut }: { shortcut: string }) {
  const tx = useTx();
  useShortcutPractice();
  const held = useHeldKeys();
  const parts = shortcutParts(shortcut);
  const targets = new Set(parts.flatMap((part) => part.codes));
  const pressed = parts.filter((part) => part.codes.some((code) => held.has(code)));
  // Once the whole chord has been held, the page keeps saying so.
  const [worked, setWorked] = useState(false);
  const complete = parts.length > 0 && pressed.length === parts.length;
  if (complete && !worked) setWorked(true);
  const missing = parts.filter((part) => !pressed.includes(part));
  const offBoard = parts.filter((part) => !part.codes.some((code) => DRAWN.has(code)));
  const names = (list: readonly ShortcutPart[]) => list.map((part) => tx(part.label)).join(" + ");
  const key = (k: Key) => (
    <Keycap key={k.code} k={k} target={targets.has(k.code)} down={held.has(k.code)} done={worked} />
  );
  const arrow = (code: string, label: string) => key({ code, label });
  return (
    <div className="w-full">
      <div
        aria-hidden="true"
        className="mx-auto w-full max-w-2xl rounded-xl border bg-muted/60 p-2 shadow-xs"
      >
        <div className="grid gap-1">
          {ROWS.map((row, index) => (
            <div key={row[0]!.code} className="flex h-10 gap-1">
              {row.map(key)}
              {index === ROWS.length - 1 && (
                <div className="flex gap-1" style={{ flex: "3 1 0" }}>
                  {arrow("ArrowLeft", "◀")}
                  <div className="flex min-w-0 flex-col gap-px" style={{ flex: "1 1 0" }}>
                    {arrow("ArrowUp", "▲")}
                    {arrow("ArrowDown", "▼")}
                  </div>
                  {arrow("ArrowRight", "▶")}
                </div>
              )}
            </div>
          ))}
        </div>
      </div>
      <p
        className={cn(
          "mt-3 flex min-h-6 items-center justify-center gap-1.5 text-sm",
          worked ? "font-medium text-success-foreground" : "text-muted-foreground",
        )}
        aria-live="polite"
      >
        {worked ? (
          <>
            <CheckCircle2Icon aria-hidden className="size-4" />
            {tx("That’s it. Your shortcut works.")}
          </>
        ) : pressed.length === 0 ? (
          tx("Try it now: hold {keys}.", { keys: names(parts) })
        ) : (
          tx("Holding {held}. Now add {next}.", { held: names(pressed), next: names(missing) })
        )}
      </p>
      {offBoard.length > 0 && (
        <p className="text-center text-xs text-muted-foreground">
          {tx("{keys} is not drawn on this keyboard.", { keys: names(offBoard) })}
        </p>
      )}
    </div>
  );
}
