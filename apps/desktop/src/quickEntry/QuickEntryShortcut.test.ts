import { DEFAULT_CLIENT_SETTINGS, DEFAULT_QUICK_ASK_SHORTCUT } from "@specweave-studio/contracts";
import { describe, expect, it } from "vite-plus/test";

import { canonicalAccelerator } from "./GlobalShortcutRegistry.ts";
import {
  QUICK_ASK_NO_SHORTCUT_MESSAGE,
  QUICK_ASK_WAYLAND_MESSAGE,
  quickAskAccelerator,
  quickAskShortcutKey,
} from "./QuickEntryShortcut.ts";

const none = { metaKey: false, ctrlKey: false, shiftKey: false, altKey: false, modKey: false };

describe("quickAskAccelerator", () => {
  it("turns the default chord into Alt+Shift+Space", () => {
    const accelerator = quickAskAccelerator(DEFAULT_QUICK_ASK_SHORTCUT);
    expect(accelerator).not.toBeNull();
    expect(canonicalAccelerator(accelerator ?? "", "darwin")).toBe("Alt+Shift+Space");
    expect(canonicalAccelerator(accelerator ?? "", "win32")).toBe("Alt+Shift+Space");
  });

  it("refuses a key with Shift alone or with nothing held", () => {
    expect(quickAskAccelerator({ ...none, key: "k", shiftKey: true })).toBeNull();
    expect(quickAskAccelerator({ ...none, key: "k" })).toBeNull();
    expect(quickAskAccelerator({ ...none, key: "k", ctrlKey: true })).not.toBeNull();
  });
});

describe("quickAskShortcutKey", () => {
  it("changes with the switch and the chord, and with nothing else", () => {
    const on = quickAskShortcutKey(DEFAULT_CLIENT_SETTINGS);
    expect(quickAskShortcutKey({ ...DEFAULT_CLIENT_SETTINGS, quickAskSize: "large" })).toBe(on);
    expect(quickAskShortcutKey({ ...DEFAULT_CLIENT_SETTINGS, quickAskEnabled: false })).not.toBe(
      on,
    );
    expect(
      quickAskShortcutKey({
        ...DEFAULT_CLIENT_SETTINGS,
        quickAskShortcut: { ...none, key: "j", ctrlKey: true, altKey: true },
      }),
    ).not.toBe(on);
  });
});

describe("messages", () => {
  it("say that no shortcut is active, on Wayland too", () => {
    expect(QUICK_ASK_WAYLAND_MESSAGE.startsWith(QUICK_ASK_NO_SHORTCUT_MESSAGE)).toBe(true);
  });
});
