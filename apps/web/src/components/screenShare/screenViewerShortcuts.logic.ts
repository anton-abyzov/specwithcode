/**
 * 1975: what the Mac shortcuts chip says while this device controls a machine. System shortcuts
 * (Command+Tab, Command+`, Command+Space) reach the machine only while the capture on this Mac is
 * armed, and four different things keep it off; the chip names the one that applies and what to
 * do about it. `{machine}` is filled in by the caller.
 */
export interface ScreenViewerShortcutChip {
  /** Keys go as characters: the capture is off and the switch disabled. */
  readonly asCharacters: boolean;
  /** The capture on this Mac is armed. */
  readonly captured: boolean;
  /** The picture has focus, so keys go to the machine. */
  readonly keyboardHere: boolean;
  /** The switch "send Mac shortcuts" is on. */
  readonly send: boolean;
  /** This Mac has not allowed Persi in Accessibility. */
  readonly needsAccess: boolean;
}

export type ScreenViewerShortcutChipCase =
  | "characters"
  | "sent"
  | "off"
  | "needs_access"
  | "click_picture"
  | "starting";

export const screenViewerShortcutChipCase = (
  chip: ScreenViewerShortcutChip,
): ScreenViewerShortcutChipCase =>
  chip.asCharacters
    ? "characters"
    : // The switch first: turned off, it reads off at once, before the capture has let go.
      !chip.send
      ? "off"
      : chip.captured && chip.keyboardHere
        ? "sent"
        : chip.needsAccess
          ? "needs_access"
          : !chip.keyboardHere
            ? "click_picture"
            : "starting";

/**
 * Whether a click on the chip flips the switch. Asking for a click on the screen, it only gives
 * the picture the keyboard: flipping there would turn off what the person is trying to get.
 */
export const screenViewerShortcutChipToggles = (chip: ScreenViewerShortcutChip): boolean =>
  screenViewerShortcutChipCase(chip) !== "click_picture";

/** What closed the Keys menu: a named action, "Type text…", or anything else. */
export type ScreenViewerKeysMenuClose = "action" | "type_text" | "plain";

/**
 * Where the keyboard goes when the Keys menu closes. After "Type text…", nowhere: its box already
 * has it. After Escape, the menu's own button, as any menu. After Tab or Shift+Tab out of it
 * (`focus-out`), nowhere: it is on the control the person moved to. After everything else (a named
 * action, a "Keys go" choice, a press outside), the picture: the menu is modal, so its closing
 * leaves the keyboard on nothing, and the person is controlling the machine, where the Mac
 * shortcut capture needs the picture to have it.
 */
export const screenViewerKeysMenuFocus = (
  close: ScreenViewerKeysMenuClose,
  reason: string | undefined,
): "picture" | "trigger" | "stay" =>
  close === "type_text"
    ? "stay"
    : close === "action"
      ? "picture"
      : reason === "escape-key"
        ? "trigger"
        : reason === "focus-out"
          ? "stay"
          : "picture";

const WORDS: Readonly<Record<ScreenViewerShortcutChipCase, string>> = {
  characters: "Mac system shortcuts stay on this Mac while keys go as characters",
  sent: "Mac shortcuts go to {machine}, including ⌘Tab and ⌘`",
  off: "Mac shortcuts stay on this Mac. Click to send ⌘Tab and ⌘` to {machine}",
  needs_access: "Mac shortcuts stay on this Mac until Persi is allowed in Accessibility",
  click_picture: "Click the screen to send Mac shortcuts such as ⌘Tab and ⌘` to {machine}",
  starting: "Mac system shortcuts stay on this Mac",
};

export const screenViewerShortcutChipWords = (chip: ScreenViewerShortcutChip): string =>
  WORDS[screenViewerShortcutChipCase(chip)];
