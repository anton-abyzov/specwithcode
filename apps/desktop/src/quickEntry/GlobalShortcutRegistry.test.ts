import { LIVE_AGENT_DEFAULT_SHORTCUT } from "@specweave-studio/shared/liveAgent/protocol";
import { describe, expect, it } from "vite-plus/test";

import {
  canonicalAccelerator,
  globalShortcutClaimMessage,
  isReservedAccelerator,
  makeGlobalShortcutRegistry,
} from "./GlobalShortcutRegistry.ts";

function fakeBackend(taken: ReadonlyArray<string> = []) {
  const live = new Map<string, () => void>();
  const log: string[] = [];
  return {
    live,
    log,
    backend: {
      register: (accelerator: string, onPress: () => void) => {
        if (taken.includes(accelerator) || live.has(accelerator)) return false;
        live.set(accelerator, onPress);
        log.push(`+${accelerator}`);
        return true;
      },
      unregister: (accelerator: string) => {
        live.delete(accelerator);
        log.push(`-${accelerator}`);
      },
    },
  };
}

describe("canonicalAccelerator", () => {
  it("gives one spelling to the same chord", () => {
    expect(canonicalAccelerator("CommandOrControl+Shift+2", "darwin")).toBe("Command+Shift+2");
    expect(canonicalAccelerator("Shift+Ctrl+2", "win32")).toBe("Control+Shift+2");
    expect(canonicalAccelerator("CommandOrControl+Shift+2", "win32")).toBe("Control+Shift+2");
    expect(canonicalAccelerator("Alt+Shift+Space", "linux")).toBe("Alt+Shift+Space");
    expect(canonicalAccelerator("Shift+Option+SPACE", "darwin")).toBe("Alt+Shift+Space");
    expect(canonicalAccelerator("Super+Alt+k", "darwin")).toBe("Command+Alt+K");
    expect(canonicalAccelerator("Control+ESC", "linux")).toBe("Control+Escape");
    expect(canonicalAccelerator("Control+BACKSPACE", "linux")).toBe(
      canonicalAccelerator("Ctrl+Backspace", "linux"),
    );
  });

  it("refuses text that is not a chord", () => {
    expect(canonicalAccelerator("", "darwin")).toBeNull();
    expect(canonicalAccelerator("Shift+Shift+A", "darwin")).toBeNull();
    expect(canonicalAccelerator("Hyper+A", "darwin")).toBeNull();
    expect(canonicalAccelerator("Control+Shift", "darwin")).toBeNull();
    expect(canonicalAccelerator("Command+A", "win32")).toBeNull();
  });
});

describe("isReservedAccelerator", () => {
  it("keeps the system's own chords per platform", () => {
    expect(isReservedAccelerator("Command+Space", "darwin")).toBe(true);
    expect(isReservedAccelerator("Control+Alt+Space", "darwin")).toBe(true);
    expect(isReservedAccelerator("Alt+Space", "win32")).toBe(true);
    expect(isReservedAccelerator("Alt+Space", "darwin")).toBe(false);
    expect(isReservedAccelerator("Alt+Shift+Space", "darwin")).toBe(false);
    expect(isReservedAccelerator("Alt+Shift+Tab", "linux")).toBe(true);
  });
});

describe("makeGlobalShortcutRegistry", () => {
  it("registers the Persi Hands default shortcut on every platform", () => {
    for (const platform of ["darwin", "win32", "linux"] as const) {
      const { backend, live } = fakeBackend();
      const registry = makeGlobalShortcutRegistry(backend, platform, {
        appAccelerators: () => ["CmdOrCtrl+,", "Control+Command+L", "CmdOrCtrl+Shift+V"],
      });
      // Quick ask's default chord is taken first, so the two defaults must differ.
      expect(registry.register("quick-ask", "Alt+Shift+Space", () => undefined).ok).toBe(true);
      const canonical = canonicalAccelerator(LIVE_AGENT_DEFAULT_SHORTCUT, platform);
      expect(canonical).not.toBeNull();
      expect(isReservedAccelerator(canonical!, platform)).toBe(false);
      expect(registry.register("live-agent", LIVE_AGENT_DEFAULT_SHORTCUT, () => undefined)).toEqual(
        { ok: true },
      );
      expect(live.has(LIVE_AGENT_DEFAULT_SHORTCUT)).toBe(true);
      expect(registry.ownerOf(LIVE_AGENT_DEFAULT_SHORTCUT)).toBe("live-agent");
    }
  });

  it("refuses a chord another owner holds, in both directions", () => {
    const { backend } = fakeBackend();
    const registry = makeGlobalShortcutRegistry(backend, "darwin");
    expect(registry.register("snap-shot", "CommandOrControl+Shift+2", () => undefined)).toEqual({
      ok: true,
    });
    const refused = registry.register("quick-ask", "Shift+Command+2", () => undefined);
    expect(refused).toEqual({ ok: false, reason: "owned", owner: "snap-shot" });
    expect(globalShortcutClaimMessage(refused)).toBe("Capture already uses this shortcut.");

    expect(registry.register("quick-ask", "Alt+Shift+Space", () => undefined).ok).toBe(true);
    const back = registry.probe("snap-shot", "Option+Shift+Space");
    expect(back).toEqual({ ok: false, reason: "owned", owner: "quick-ask" });
    expect(globalShortcutClaimMessage(back)).toBe("Quick ask already uses this shortcut.");
    expect(registry.probe("page:installed", "Alt+Shift+Space").ok).toBe(false);
    expect(registry.ownerOf("Alt+Shift+Space")).toBe("quick-ask");
  });

  it("refuses reserved chords and chords the system will not give", () => {
    const { backend, live } = fakeBackend(["Alt+Shift+K"]);
    const registry = makeGlobalShortcutRegistry(backend, "darwin");
    expect(registry.register("quick-ask", "Command+Space", () => undefined)).toEqual({
      ok: false,
      reason: "reserved",
    });
    expect(registry.register("quick-ask", "Alt+Shift+K", () => undefined)).toEqual({
      ok: false,
      reason: "system",
    });
    expect(registry.probe("quick-ask", "Alt+Shift+K")).toEqual({ ok: false, reason: "system" });
    expect(registry.probe("quick-ask", "nonsense+")).toEqual({ ok: false, reason: "invalid" });
    expect(live.size).toBe(0);
  });

  it("probes without keeping the chord, and answers yes for the owner's own chord", () => {
    const { backend, live, log } = fakeBackend();
    const registry = makeGlobalShortcutRegistry(backend, "linux");
    expect(registry.probe("quick-ask", "Alt+Shift+Space").ok).toBe(true);
    expect(live.size).toBe(0);
    registry.register("quick-ask", "Alt+Shift+Space", () => undefined);
    log.length = 0;
    expect(registry.probe("quick-ask", "Alt+Shift+Space").ok).toBe(true);
    expect(log).toEqual([]);
  });

  it("releases only the owner's chords", () => {
    const { backend, live } = fakeBackend();
    const registry = makeGlobalShortcutRegistry(backend, "linux");
    registry.register("snap-shot", "Control+Shift+2", () => undefined);
    registry.register("quick-ask", "Alt+Shift+Space", () => undefined);
    registry.unregister("quick-ask", "Control+Shift+2");
    expect(live.has("Control+Shift+2")).toBe(true);
    registry.unregister("quick-ask");
    expect([...live.keys()]).toEqual(["Control+Shift+2"]);
    expect(registry.ownerOf("Alt+Shift+Space")).toBeUndefined();
  });

  it("releases every app chord while a recorder listens and restores them after", () => {
    const { backend, live } = fakeBackend();
    const registry = makeGlobalShortcutRegistry(backend, "win32");
    let presses = 0;
    registry.register("snap-shot", "Control+Shift+2", () => undefined);
    registry.register("quick-ask", "Alt+Shift+Space", () => presses++);
    registry.register("page:installed", "Control+Alt+K", () => undefined);

    registry.setRecordingSuppressed(true);
    expect(live.size).toBe(0);
    // Ownership still counts while recording: the recorder's check refuses the other owner.
    expect(registry.probe("snap-shot", "Alt+Shift+Space")).toEqual({
      ok: false,
      reason: "owned",
      owner: "quick-ask",
    });
    // A chord saved while recording is held, and goes live when recording ends.
    expect(registry.register("quick-ask", "Control+Alt+Shift+Space", () => presses++).ok).toBe(
      true,
    );
    expect(live.size).toBe(0);

    registry.setRecordingSuppressed(false);
    expect([...live.keys()].toSorted()).toEqual([
      "Alt+Shift+Space",
      "Control+Alt+K",
      "Control+Alt+Shift+Space",
      "Control+Shift+2",
    ]);
    live.get("Alt+Shift+Space")?.();
    expect(presses).toBe(1);
  });
});

describe("the app menu and chords lost while recording", () => {
  it("refuses a chord the app menu uses, in any spelling", () => {
    const { backend } = fakeBackend();
    const registry = makeGlobalShortcutRegistry(backend, "darwin", {
      appAccelerators: () => ["CmdOrCtrl+,", "CmdOrCtrl+Shift+V"],
    });
    const claim = registry.probe("quick-ask", "Command+,");
    expect(claim).toEqual({ ok: false, reason: "menu" });
    expect(globalShortcutClaimMessage(claim)).toBe("Persi's menu already uses this shortcut.");
    expect(registry.register("snap-shot", "Cmd+,", () => undefined).ok).toBe(false);
    expect(registry.probe("quick-ask", "Alt+Shift+Space").ok).toBe(true);
  });

  it("keeps PageUp and other long key names as one chord whatever the casing", () => {
    expect(canonicalAccelerator("Control+PageUp", "linux")).toBe(
      canonicalAccelerator("ctrl+PAGEUP", "linux"),
    );
  });

  it("drops a chord another app took during recording and tells its owner", () => {
    const taken: string[] = [];
    const { backend, live } = fakeBackend(taken);
    const registry = makeGlobalShortcutRegistry(backend, "win32");
    const lost: string[] = [];
    registry.onLost((owner, accelerator) => lost.push(`${owner}:${accelerator}`));
    expect(registry.register("quick-ask", "Alt+Shift+Space", () => undefined).ok).toBe(true);
    expect(registry.register("snap-shot", "Control+Shift+2", () => undefined).ok).toBe(true);
    registry.setRecordingSuppressed(true);
    expect(live.size).toBe(0);
    taken.push("Alt+Shift+Space");
    registry.setRecordingSuppressed(false);
    expect(lost).toEqual(["quick-ask:Alt+Shift+Space"]);
    expect(registry.ownerOf("Alt+Shift+Space")).toBeUndefined();
    expect(registry.ownerOf("Control+Shift+2")).toBe("snap-shot");
    // No ghost claim: the other owner is not told Quick ask holds it.
    expect(registry.probe("snap-shot", "Alt+Shift+Space")).toEqual({ ok: false, reason: "system" });
  });
});
