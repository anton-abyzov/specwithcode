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

type ShortcutConfig = Pick<LiveAgentConfig, "enabled" | "shortcut">;

/**
 * The chord a settings patch would leave active: its own `enabled` and `shortcut`, the current
 * config's for what it leaves out. Undefined when the patch leaves something out and the current
 * config is unknown.
 */
export function shortcutAfter(
  patch: unknown,
  current: ShortcutConfig | null,
): string | null | undefined {
  const fields =
    typeof patch === "object" && patch !== null ? (patch as Record<string, unknown>) : {};
  const enabled = typeof fields.enabled === "boolean" ? fields.enabled : current?.enabled;
  const shortcut = typeof fields.shortcut === "string" ? fields.shortcut : current?.shortcut;
  if (enabled === false) return null;
  if (enabled === undefined || shortcut === undefined) return undefined;
  return shortcut;
}

/** A chord taken while its settings save runs (L1): kept when the save holds, let go if not. */
export interface ShortcutReservation {
  /** False when the chord could not be taken: nothing is saved. */
  readonly ok: boolean;
  /** The save held: follow the saved config. False when its chord is not the active one. */
  readonly commit: (saved: ShortcutConfig) => boolean;
  /** The save failed: let go of the reserved chord; the old one keeps working. */
  readonly rollback: () => void;
}

export interface LiveAgentShortcut {
  /** The chord that starts a session now, or null. */
  readonly active: () => string | null;
  /** Previous registration to restore after a failed save, even during recording. */
  readonly retained: () => string | null;
  /** A shortcut in the patch must be available to this owner now. */
  readonly admits: (patch: unknown) => boolean;
  /**
   * Takes the chord a save would make active before the save runs, so no other app can claim it
   * between a check and the save. `wanted` is `shortcutAfter` of the patch.
   */
  readonly reserve: (wanted: string | null) => ShortcutReservation;
  /** Follows a saved config. False when its shortcut could not be taken; the old one stays. */
  readonly sync: (config: ShortcutConfig) => boolean;
  readonly release: () => void;
}

export function makeLiveAgentShortcut(
  registry: () => GlobalShortcutRegistry,
  open: () => void,
  platform: NodeJS.Platform,
): LiveAgentShortcut {
  let held: string | null = null;
  const same = (a: string | null, b: string | null) =>
    a !== null &&
    b !== null &&
    canonicalAccelerator(a, platform) === canonicalAccelerator(b, platform);
  const sync = (config: ShortcutConfig): boolean => {
    const wanted = config.enabled ? config.shortcut : null;
    const shortcuts = registry();
    // The registry can lose a chord (another app took it during shortcut recording): then the
    // same config takes it again rather than trusting the remembered one (L-02).
    if (held !== null && shortcuts.ownerOf(held) !== LIVE_AGENT_SHORTCUT_OWNER) held = null;
    if (wanted !== null && shortcuts.isRecordingSuppressed()) return false;
    if (wanted === held) return true;
    if (wanted === null) {
      shortcuts.unregister(LIVE_AGENT_SHORTCUT_OWNER);
      held = null;
      return true;
    }
    // Take the new chord first: if it is refused, the old one keeps working.
    if (!shortcuts.register(LIVE_AGENT_SHORTCUT_OWNER, wanted, open).ok) return false;
    if (held !== null && !same(held, wanted)) shortcuts.unregister(LIVE_AGENT_SHORTCUT_OWNER, held);
    held = wanted;
    return true;
  };
  const owned = (chord: string) => registry().ownerOf(chord) === LIVE_AGENT_SHORTCUT_OWNER;
  const retained = () => (held !== null && owned(held) ? held : null);
  return {
    retained,
    active: () => (registry().isRecordingSuppressed() ? null : retained()),
    admits: (patch) => {
      if (typeof patch !== "object" || patch === null) return true;
      const wanted = (patch as { readonly shortcut?: unknown }).shortcut;
      if (typeof wanted !== "string") return true;
      if (registry().isRecordingSuppressed()) return false;
      if (wanted === held && registry().ownerOf(wanted) === LIVE_AGENT_SHORTCUT_OWNER) return true;
      return registry().probe(LIVE_AGENT_SHORTCUT_OWNER, wanted).ok;
    },
    reserve: (wanted) => {
      const settle: ShortcutReservation = { ok: true, commit: sync, rollback: () => undefined };
      if (wanted === null) return settle;
      // A suppressed registry records a preference without actually securing the chord.
      if (registry().isRecordingSuppressed())
        return { ok: false, commit: () => false, rollback: () => undefined };
      // Already ours (taken earlier and never let go): nothing to take, nothing to give back.
      if (owned(wanted)) return settle;
      if (!registry().register(LIVE_AGENT_SHORTCUT_OWNER, wanted, open).ok)
        return { ok: false, commit: () => false, rollback: () => undefined };
      let pending = true;
      const rollback = () => {
        if (!pending) return;
        pending = false;
        registry().unregister(LIVE_AGENT_SHORTCUT_OWNER, wanted);
      };
      return {
        ok: true,
        commit: (saved) => {
          if (!pending) return sync(saved);
          pending = false;
          if (!saved.enabled || !same(saved.shortcut, wanted)) {
            // The service saved something else: give the reserved chord back, follow the save.
            if (owned(wanted)) registry().unregister(LIVE_AGENT_SHORTCUT_OWNER, wanted);
            return sync(saved);
          }
          // The reservation is checked again at commit (round 3 review, L1): shortcut recording
          // may have let it go and another app taken it. Then the old chord is kept and the
          // saved one is taken now or reported as not active.
          if (registry().isRecordingSuppressed()) {
            if (owned(wanted)) registry().unregister(LIVE_AGENT_SHORTCUT_OWNER, wanted);
            return false;
          }
          if (!owned(wanted)) return sync(saved);
          if (held !== null && !same(held, wanted))
            registry().unregister(LIVE_AGENT_SHORTCUT_OWNER, held);
          held = wanted;
          return true;
        },
        rollback,
      };
    },
    sync,
    release: () => {
      if (held !== null) registry().unregister(LIVE_AGENT_SHORTCUT_OWNER);
      held = null;
    },
  };
}
