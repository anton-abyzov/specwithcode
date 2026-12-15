/**
 * The Persi Hands global shortcut. A new chord is checked before the settings save it, taken
 * before the old one is let go, and the old one stays active when the new one cannot be had, so a
 * saved shortcut is always the one that works or the save is refused.
 */
import type { LiveAgentConfig } from "@specweave-studio/shared/liveAgent/protocol";

import {
  canonicalAccelerator,
  type GlobalShortcutRegistry,
} from "../quickEntry/GlobalShortcutRegistry.ts";

export const LIVE_AGENT_SHORTCUT_OWNER = "live-agent";

export interface LiveAgentShortcut {
  /** The chord that starts a session now, or null. */
  readonly active: () => string | null;
  /**
   * Whether a settings patch may be saved: a new shortcut must be free for this owner. A patch
   * without a shortcut, or with the one already held, always may.
   */
  readonly admits: (patch: unknown) => boolean;
  /** Follows a saved config. False when its shortcut could not be taken; the old one stays. */
  readonly sync: (config: Pick<LiveAgentConfig, "enabled" | "shortcut">) => boolean;
  readonly release: () => void;
}

export function makeLiveAgentShortcut(
  registry: () => GlobalShortcutRegistry,
  open: () => void,
  platform: NodeJS.Platform,
): LiveAgentShortcut {
  let held: string | null = null;
  return {
    active: () => held,
    admits: (patch) => {
      if (typeof patch !== "object" || patch === null) return true;
      const wanted = (patch as { readonly shortcut?: unknown }).shortcut;
      if (typeof wanted !== "string") return true;
      if (wanted === held && registry().ownerOf(wanted) === LIVE_AGENT_SHORTCUT_OWNER) return true;
      return registry().probe(LIVE_AGENT_SHORTCUT_OWNER, wanted).ok;
    },
    sync: (config) => {
      const wanted = config.enabled ? config.shortcut : null;
      const shortcuts = registry();
      // The registry can lose a chord (another app took it during shortcut recording): then the
      // same config takes it again rather than trusting the remembered one (L-02).
      if (held !== null && shortcuts.ownerOf(held) !== LIVE_AGENT_SHORTCUT_OWNER) held = null;
      if (wanted === held) return true;
      if (wanted === null) {
        shortcuts.unregister(LIVE_AGENT_SHORTCUT_OWNER);
        held = null;
        return true;
      }
      // Take the new chord first: if it is refused, the old one keeps working.
      if (!shortcuts.register(LIVE_AGENT_SHORTCUT_OWNER, wanted, open).ok) return false;
      const same =
        held !== null &&
        canonicalAccelerator(held, platform) === canonicalAccelerator(wanted, platform);
      if (held !== null && !same) shortcuts.unregister(LIVE_AGENT_SHORTCUT_OWNER, held);
      held = wanted;
      return true;
    },
    release: () => {
      if (held !== null) registry().unregister(LIVE_AGENT_SHORTCUT_OWNER);
      held = null;
    },
  };
}
