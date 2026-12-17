/** The talk shortcut as named keys, for the setup window's keycaps. */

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
