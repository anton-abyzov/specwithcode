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
    : chip.captured && chip.keyboardHere
      ? "sent"
      : !chip.send
        ? "off"
        : chip.needsAccess
          ? "needs_access"
          : !chip.keyboardHere
            ? "click_picture"
            : "starting";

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
