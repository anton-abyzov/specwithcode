import { describe, expect, it } from "vite-plus/test";

import {
  screenViewerShortcutChipCase,
  screenViewerShortcutChipWords,
  type ScreenViewerShortcutChip,
} from "./screenViewerShortcuts.logic";

const chip = (over: Partial<ScreenViewerShortcutChip> = {}): ScreenViewerShortcutChip => ({
  asCharacters: false,
  captured: false,
  keyboardHere: true,
  send: true,
  needsAccess: false,
  ...over,
});

describe("Mac shortcuts chip (1975)", () => {
  it("says shortcuts go to the machine only while the capture is armed and the picture has focus", () => {
    expect(screenViewerShortcutChipCase(chip({ captured: true }))).toBe("sent");
    expect(screenViewerShortcutChipWords(chip({ captured: true }))).toBe(
      "Mac shortcuts go to {machine}, including ⌘Tab and ⌘`",
    );
    expect(screenViewerShortcutChipCase(chip({ captured: true, keyboardHere: false }))).toBe(
      "click_picture",
    );
  });

  it("names the switch when it is off, whatever else holds", () => {
    for (const over of [{}, { keyboardHere: false }, { needsAccess: true }, { captured: true }])
      expect(
        screenViewerShortcutChipCase(chip({ ...over, send: false, keyboardHere: false })),
      ).toBe("off");
    expect(screenViewerShortcutChipWords(chip({ send: false }))).toContain("Click to send");
  });

  it("names Accessibility when this Mac has not allowed Persi", () => {
    expect(screenViewerShortcutChipCase(chip({ needsAccess: true }))).toBe("needs_access");
    expect(screenViewerShortcutChipCase(chip({ needsAccess: true, keyboardHere: false }))).toBe(
      "needs_access",
    );
    expect(screenViewerShortcutChipWords(chip({ needsAccess: true }))).toBe(
      "Mac shortcuts stay on this Mac until Persi is allowed in Accessibility",
    );
  });

  it("asks for a click on the screen when the picture lost focus", () => {
    expect(screenViewerShortcutChipWords(chip({ keyboardHere: false }))).toBe(
      "Click the screen to send Mac shortcuts such as ⌘Tab and ⌘` to {machine}",
    );
  });

  it("keeps the characters text, ahead of every other case", () => {
    for (const over of [{}, { captured: true }, { send: false }, { needsAccess: true }])
      expect(screenViewerShortcutChipWords(chip({ ...over, asCharacters: true }))).toBe(
        "Mac system shortcuts stay on this Mac while keys go as characters",
      );
  });

  it("says they stay here while the capture is not running yet", () => {
    expect(screenViewerShortcutChipCase(chip())).toBe("starting");
    expect(screenViewerShortcutChipWords(chip())).toBe("Mac system shortcuts stay on this Mac");
  });
});
