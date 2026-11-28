import { STATIC_KEYBINDING_COMMANDS } from "@specweave-studio/contracts";
import { DEFAULT_RESOLVED_KEYBINDINGS } from "@specweave-studio/shared/keybindings";
import { describe, expect, it } from "vite-plus/test";

import { resolveShortcutCommand, shortcutLabelForCommand } from "../../keybindings";

const press = (overrides: Record<string, unknown>) => ({
  key: "M",
  code: "KeyM",
  metaKey: false,
  ctrlKey: false,
  shiftKey: false,
  altKey: false,
  ...overrides,
});
const command = (event: ReturnType<typeof press>, platform: string, terminalFocus = false) =>
  resolveShortcutCommand(event as never, DEFAULT_RESOLVED_KEYBINDINGS, {
    platform,
    context: { terminalFocus },
  });

describe("machines.open shortcut", () => {
  it("is Cmd+Option+Shift+M on a Mac and Ctrl+Alt+Shift+M on Windows and Linux", () => {
    expect(
      command(press({ metaKey: true, altKey: true, shiftKey: true, key: "Â" }), "MacIntel"),
    ).toBe("machines.open");
    for (const platform of ["Win32", "Linux x86_64"])
      expect(command(press({ ctrlKey: true, altKey: true, shiftKey: true }), platform)).toBe(
        "machines.open",
      );
  });

  it("leaves Minimize, Minimize All and the model picker alone", () => {
    expect(command(press({ metaKey: true, key: "m" }), "MacIntel")).not.toBe("machines.open");
    expect(command(press({ metaKey: true, altKey: true, key: "µ" }), "MacIntel")).not.toBe(
      "machines.open",
    );
    expect(command(press({ metaKey: true, shiftKey: true }), "MacIntel")).toBe(
      "modelPicker.toggle",
    );
  });

  it("is off while a terminal has focus", () => {
    expect(command(press({ ctrlKey: true, altKey: true, shiftKey: true }), "Win32", true)).toBe(
      null,
    );
  });

  it("is listed in Settings and labelled for the palette and the account menu", () => {
    expect(STATIC_KEYBINDING_COMMANDS).toContain("machines.open");
    expect(shortcutLabelForCommand(DEFAULT_RESOLVED_KEYBINDINGS, "machines.open", "Win32")).toBe(
      "Ctrl+Alt+Shift+M",
    );
  });
});
