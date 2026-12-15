/**
 * The one place the app registers system-wide key chords (1678). Capture, the quick
 * pop-up and installed pages each take chords from the same operating system table, so
 * one registry answers who holds a chord, refuses a second owner, and lets a shortcut
 * recorder hear a chord the app itself holds by releasing every app chord while it records.
 */
import { LIVE_AGENT_NAME } from "@specweave-studio/shared/liveAgent/names";

export interface GlobalShortcutBackend {
  readonly register: (accelerator: string, onPress: () => void) => boolean;
  readonly unregister: (accelerator: string) => void;
}

/** Capture, the quick pop-up, Persi Hands, or one installed page (`page:<install id>`). */
export type GlobalShortcutOwner = "snap-shot" | "quick-ask" | "live-agent" | `page:${string}`;

export type GlobalShortcutClaim =
  | { readonly ok: true }
  | { readonly ok: false; readonly reason: "owned"; readonly owner: GlobalShortcutOwner }
  | { readonly ok: false; readonly reason: "reserved" | "menu" | "system" | "invalid" };

const MODIFIER_ORDER = ["Command", "Control", "Alt", "Shift", "Super"] as const;
type Modifier = (typeof MODIFIER_ORDER)[number];

function modifierOf(token: string, platform: NodeJS.Platform): Modifier | undefined {
  switch (token.toLowerCase()) {
    case "commandorcontrol":
    case "cmdorctrl":
      return platform === "darwin" ? "Command" : "Control";
    case "command":
    case "cmd":
      return platform === "darwin" ? "Command" : undefined;
    case "control":
    case "ctrl":
      return "Control";
    case "alt":
    case "option":
      return "Alt";
    case "altgr":
      return undefined;
    case "shift":
      return "Shift";
    case "super":
    case "meta":
      return platform === "darwin" ? "Command" : "Super";
    default:
      return undefined;
  }
}

const KEY_ALIASES: ReadonlyMap<string, string> = new Map([
  ["esc", "Escape"],
  ["escape", "Escape"],
  ["return", "Enter"],
  ["enter", "Enter"],
  ["del", "Delete"],
  ["delete", "Delete"],
  ["space", "Space"],
  [" ", "Space"],
  ["tab", "Tab"],
  ["plus", "Plus"],
]);

/**
 * One spelling per chord on this platform, so `CommandOrControl+Shift+2` and
 * `Shift+Ctrl+2` are the same entry. Null when the text is not a chord.
 */
export function canonicalAccelerator(
  accelerator: string,
  platform: NodeJS.Platform,
): string | null {
  if (accelerator.length === 0 || accelerator.length > 64) return null;
  const tokens = accelerator === "+" ? ["+"] : accelerator.replace(/\+\+$/, "+Plus").split("+");
  const keyToken = tokens.pop();
  if (keyToken === undefined || keyToken.length === 0) return null;
  const modifiers = new Set<Modifier>();
  for (const token of tokens) {
    const modifier = modifierOf(token, platform);
    if (modifier === undefined || modifiers.has(modifier)) return null;
    modifiers.add(modifier);
  }
  if (modifierOf(keyToken, platform) !== undefined) return null;
  const key =
    KEY_ALIASES.get(keyToken.toLowerCase()) ??
    // Electron reads key names in any case, so one casing keeps equal chords equal.
    (keyToken.length === 1
      ? keyToken.toUpperCase()
      : keyToken.charAt(0).toUpperCase() + keyToken.slice(1).toLowerCase());
  return [...MODIFIER_ORDER.filter((modifier) => modifiers.has(modifier)), key].join("+");
}

// Chords the operating system or every app relies on, in canonical spelling.
const RESERVED_EVERYWHERE = [
  "Control+Shift+I",
  "Control+Shift+V",
  "Control+Shift+Z",
  "Control+Shift+Escape",
  "Control+Shift+Tab",
  "Control+Alt+Delete",
  "Control+Alt+Tab",
  "Alt+Shift+Tab",
];
const RESERVED_BY_PLATFORM: Partial<Record<NodeJS.Platform, ReadonlyArray<string>>> = {
  darwin: [
    "Command+Shift+3",
    "Command+Shift+4",
    "Command+Shift+5",
    "Command+Shift+Z",
    "Command+Shift+Q",
    "Command+Shift+Tab",
    "Command+Shift+V",
    "Command+Alt+Escape",
    "Command+Alt+D",
    "Command+Alt+H",
    "Command+Alt+I",
    "Command+Alt+M",
    "Command+Alt+W",
    "Command+Control+Q",
    "Command+Control+F",
    "Command+Control+Space",
    // Spotlight, Finder search, and the input source switchers.
    "Command+Space",
    "Command+Alt+Space",
    "Control+Space",
    "Control+Alt+Space",
    "Command+Tab",
    "Command+Q",
  ],
  win32: [
    "Shift+Super+S",
    // The window menu, the layout switchers and the task switchers.
    "Alt+Space",
    "Super+Space",
    "Control+Shift+Super+Space",
    "Alt+Tab",
    "Alt+F4",
    "Control+Escape",
    "Alt+Escape",
    "Super+L",
    "Super+D",
    "Super+E",
    "Super+R",
    "Super+Tab",
  ],
  linux: ["Shift+Super+S", "Alt+Tab", "Alt+F4", "Super+Space", "Alt+F2", "Super+L"],
};

/** True when the system keeps this canonical chord for itself on this platform. */
export function isReservedAccelerator(canonical: string, platform: NodeJS.Platform): boolean {
  return (
    RESERVED_EVERYWHERE.includes(canonical) ||
    (RESERVED_BY_PLATFORM[platform]?.includes(canonical) ?? false)
  );
}

export function globalShortcutOwnerLabel(owner: GlobalShortcutOwner): string {
  if (owner === "snap-shot") return "Capture";
  if (owner === "quick-ask") return "Quick ask";
  if (owner === "live-agent") return LIVE_AGENT_NAME;
  return "An installed page";
}

/** What a settings page says about a refused chord. */
export function globalShortcutClaimMessage(claim: GlobalShortcutClaim): string | null {
  if (claim.ok) return null;
  switch (claim.reason) {
    case "owned":
      return `${globalShortcutOwnerLabel(claim.owner)} already uses this shortcut.`;
    case "reserved":
      return "The system keeps this shortcut for itself.";
    case "menu":
      return "Persi's menu already uses this shortcut.";
    case "invalid":
      return "This is not a shortcut the system can register.";
    case "system":
      return "This shortcut is already used by the system or another app.";
  }
}

interface Entry {
  readonly owner: GlobalShortcutOwner;
  readonly accelerator: string;
  readonly onPress: () => void;
  /** False while a recorder holds the chords, or when the system took the chord back. */
  live: boolean;
}

export interface GlobalShortcutRegistry {
  /** Takes the chord for this owner. The owner's same chord is replaced, never doubled. */
  readonly register: (
    owner: GlobalShortcutOwner,
    accelerator: string,
    onPress: () => void,
  ) => GlobalShortcutClaim;
  /** Releases one chord of this owner, or all of them. Another owner's chord is left alone. */
  readonly unregister: (owner: GlobalShortcutOwner, accelerator?: string) => void;
  /** Whether this owner could take the chord now, without taking it. */
  readonly probe: (owner: GlobalShortcutOwner, accelerator: string) => GlobalShortcutClaim;
  readonly ownerOf: (accelerator: string) => GlobalShortcutOwner | undefined;
  /**
   * While a shortcut recorder listens, every app chord is released so the recorder hears
   * the keys; they come back, in the order they were taken, when recording ends.
   */
  readonly setRecordingSuppressed: (suppressed: boolean) => void;
  readonly isRecordingSuppressed: () => boolean;
  /**
   * Called after recording ends with the chords the system would not give back. Such a
   * chord is released, so its owner must say that no shortcut is active.
   */
  readonly onLost: (
    listener: (owner: GlobalShortcutOwner, accelerator: string) => void,
  ) => () => void;
}

export interface GlobalShortcutRegistryOptions {
  /** The app menu's accelerators now, in any spelling. A global chord would take them from the menu. */
  readonly appAccelerators?: () => ReadonlyArray<string>;
}

export function makeGlobalShortcutRegistry(
  backend: GlobalShortcutBackend,
  platform: NodeJS.Platform,
  options: GlobalShortcutRegistryOptions = {},
): GlobalShortcutRegistry {
  const entries = new Map<string, Entry>();
  const lostListeners = new Set<(owner: GlobalShortcutOwner, accelerator: string) => void>();
  let suppressed = false;
  const usedByMenu = (canonical: string): boolean => {
    try {
      return (options.appAccelerators?.() ?? []).some(
        (accelerator) => canonicalAccelerator(accelerator, platform) === canonical,
      );
    } catch {
      return false;
    }
  };

  const tryRegister = (canonical: string, onPress: () => void): boolean => {
    try {
      return backend.register(canonical, onPress);
    } catch {
      return false;
    }
  };
  const tryUnregister = (canonical: string) => {
    try {
      backend.unregister(canonical);
    } catch {
      // Already gone.
    }
  };
  const refusal = (
    owner: GlobalShortcutOwner,
    canonical: string | null,
  ): GlobalShortcutClaim | undefined => {
    if (canonical === null) return { ok: false, reason: "invalid" };
    if (isReservedAccelerator(canonical, platform)) return { ok: false, reason: "reserved" };
    if (usedByMenu(canonical)) return { ok: false, reason: "menu" };
    const held = entries.get(canonical);
    if (held !== undefined && held.owner !== owner) {
      return { ok: false, reason: "owned", owner: held.owner };
    }
    return undefined;
  };

  return {
    register: (owner, accelerator, onPress) => {
      const canonical = canonicalAccelerator(accelerator, platform);
      const refused = refusal(owner, canonical);
      if (refused !== undefined || canonical === null) {
        return refused ?? { ok: false, reason: "invalid" };
      }
      const previous = entries.get(canonical);
      if (previous?.live === true) tryUnregister(canonical);
      entries.delete(canonical);
      // The entry press goes through the map, so a chord taken back cannot fire a stale owner.
      const entry: Entry = { owner, accelerator: canonical, onPress, live: false };
      if (suppressed) {
        entries.set(canonical, entry);
        return { ok: true };
      }
      if (!tryRegister(canonical, onPress)) return { ok: false, reason: "system" };
      entry.live = true;
      entries.set(canonical, entry);
      return { ok: true };
    },
    unregister: (owner, accelerator) => {
      const canonical =
        accelerator === undefined ? undefined : canonicalAccelerator(accelerator, platform);
      if (canonical === null) return;
      for (const [key, entry] of entries) {
        if (entry.owner !== owner || (canonical !== undefined && key !== canonical)) continue;
        if (entry.live) tryUnregister(key);
        entries.delete(key);
      }
    },
    probe: (owner, accelerator) => {
      const canonical = canonicalAccelerator(accelerator, platform);
      const refused = refusal(owner, canonical);
      if (refused !== undefined || canonical === null) {
        return refused ?? { ok: false, reason: "invalid" };
      }
      if (entries.has(canonical)) return { ok: true };
      if (!tryRegister(canonical, () => undefined)) return { ok: false, reason: "system" };
      tryUnregister(canonical);
      return { ok: true };
    },
    ownerOf: (accelerator) => {
      const canonical = canonicalAccelerator(accelerator, platform);
      return canonical === null ? undefined : entries.get(canonical)?.owner;
    },
    setRecordingSuppressed: (next) => {
      if (next === suppressed) return;
      suppressed = next;
      const lost: Array<Entry> = [];
      for (const entry of [...entries.values()]) {
        if (next) {
          if (entry.live) tryUnregister(entry.accelerator);
          entry.live = false;
        } else {
          entry.live = tryRegister(entry.accelerator, entry.onPress);
          if (!entry.live) {
            // Another app took it meanwhile: no claim is kept on a chord nobody here holds.
            entries.delete(entry.accelerator);
            lost.push(entry);
          }
        }
      }
      for (const entry of lost) {
        for (const listener of lostListeners) {
          try {
            listener(entry.owner, entry.accelerator);
          } catch {
            // One owner's handler never stops another's.
          }
        }
      }
    },
    isRecordingSuppressed: () => suppressed,
    onLost: (listener) => {
      lostListeners.add(listener);
      return () => lostListeners.delete(listener);
    },
  };
}
