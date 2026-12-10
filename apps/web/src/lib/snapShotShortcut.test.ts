import { describe, expect, it } from "vite-plus/test";

import {
  parseDesktopSnapShotShortcut,
  sameSnapShotShortcut,
  snapShotKeybindingConflict,
  snapShotShortcutKeyLabels,
} from "./snapShotShortcut";

describe("desktop-approved window capture shortcut labels", () => {
  it.each([
    ["Press <Shift><Control>2", ["Ctrl", "⇧", "2"]],
    ["<Control><Shift>2", ["Ctrl", "⇧", "2"]],
    ["Ctrl+Shift+8", ["Ctrl", "⇧", "8"]],
    ["Meta+F12", ["Super", "F12"]],
    ["<Primary><Alt>Return", ["Ctrl", "Alt", "Enter"]],
    ["<Control>space", ["Ctrl", "Space"]],
    ["<Control>plus", ["Ctrl", "+"]],
    ["Ctrl++", ["Ctrl", "+"]],
  ])("formats %s using the shared keycap labels", (label, expected) => {
    const shortcut = parseDesktopSnapShotShortcut(label);
    expect(shortcut).not.toBeNull();
    expect(snapShotShortcutKeyLabels(shortcut!, "Linux")).toEqual(expected);
  });

  it.each([
    "",
    "Press the shortcut configured in your desktop",
    "Ctrl+Shift+2 or Ctrl+Shift+3",
    "<Unknown>2",
    "<Control>UnknownKey",
  ])("does not guess keys from an unrecognized description: %s", (label) => {
    expect(parseDesktopSnapShotShortcut(label)).toBeNull();
  });
});

describe("window capture shortcut labels", () => {
  it.each([
    ["MacIntel", { kind: "modifier-pair", modifier: "meta" } as const, ["⌘", "⌘"]],
    ["MacIntel", { kind: "both-shift-keys" } as const, ["⇧", "⇧"]],
    ["MacIntel", { kind: "modifier-pair", modifier: "alt" } as const, ["⌥", "⌥"]],
    ["MacIntel", { kind: "modifier-pair", modifier: "control" } as const, ["⌃", "⌃"]],
    ["Win32", { kind: "modifier-pair", modifier: "meta" } as const, ["⊞", "⊞"]],
    ["Linux", { kind: "modifier-pair", modifier: "meta" } as const, ["Super", "Super"]],
    ["Linux", { kind: "modifier-pair", modifier: "alt" } as const, ["Alt", "Alt"]],
    ["Linux", { kind: "modifier-pair", modifier: "control" } as const, ["Ctrl", "Ctrl"]],
  ])("renders modifier-pair key caps on %s", (platform, shortcut, expected) => {
    expect(snapShotShortcutKeyLabels(shortcut, platform)).toEqual(expected);
  });

  it.each([
    ["MacIntel", ["⇧", "⌘", "2"]],
    ["Win32", ["Ctrl", "⇧", "2"]],
  ])("renders chord key caps on %s", (platform, expected) => {
    expect(
      snapShotShortcutKeyLabels(
        {
          key: "2",
          metaKey: false,
          ctrlKey: false,
          shiftKey: true,
          altKey: false,
          modKey: true,
        },
        platform,
      ),
    ).toEqual(expected);
  });
});

describe("window capture keybinding conflicts", () => {
  it("finds an effective SpecWithCode keybinding on the current platform", () => {
    expect(
      snapShotKeybindingConflict(
        {
          key: "n",
          metaKey: false,
          ctrlKey: false,
          shiftKey: false,
          altKey: false,
          modKey: true,
        },
        [
          {
            command: "chat.new",
            shortcut: {
              key: "n",
              metaKey: true,
              ctrlKey: false,
              shiftKey: false,
              altKey: false,
              modKey: false,
            },
          },
        ],
        "MacIntel",
      ),
    ).toBe("chat.new");
  });

  it("does not conflict with regular keybindings for both Shift keys", () => {
    expect(snapShotKeybindingConflict({ kind: "both-shift-keys" }, [], "Linux")).toBeNull();
  });

  it("keeps symbols on different physical keys distinct", () => {
    const modifiers = {
      metaKey: false,
      ctrlKey: false,
      shiftKey: true,
      altKey: false,
      modKey: true,
    } as const;

    expect(
      snapShotKeybindingConflict(
        { key: '"', ...modifiers },
        [
          {
            command: "capture.other",
            shortcut: { key: "'", ...modifiers },
          },
        ],
        "MacIntel",
      ),
    ).toBeNull();
  });
});

describe("sameSnapShotShortcut", () => {
  it("compares the physical Shift pair and platform-equivalent chords", () => {
    expect(
      sameSnapShotShortcut({ kind: "both-shift-keys" }, { kind: "both-shift-keys" }, "MacIntel"),
    ).toBe(true);
    expect(
      sameSnapShotShortcut(
        { kind: "both-shift-keys" },
        { kind: "modifier-pair", modifier: "shift" },
        "MacIntel",
      ),
    ).toBe(true);
    expect(
      sameSnapShotShortcut(
        { kind: "modifier-pair", modifier: "meta" },
        { kind: "both-shift-keys" },
        "MacIntel",
      ),
    ).toBe(false);
    expect(
      sameSnapShotShortcut(
        { key: "n", metaKey: false, ctrlKey: false, shiftKey: false, altKey: false, modKey: true },
        { key: "n", metaKey: true, ctrlKey: false, shiftKey: false, altKey: false, modKey: false },
        "MacIntel",
      ),
    ).toBe(true);
  });
});
