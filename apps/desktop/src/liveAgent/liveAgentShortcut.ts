/**
 * The Ask Persi global shortcut. A new chord is checked before the settings save it, taken
 * before the old one is let go, and the old one stays active when the new one cannot be had, so a
 * saved shortcut is always the one that works or the save is refused.
 */
import {
  LIVE_AGENT_SETUP_REFUSALS,
  type LiveAgentBridgeError,
  type LiveAgentConfig,
} from "@specweave-studio/shared/liveAgent/protocol";
import type { StartResult } from "./LiveAgentSession.ts";
import { ShortcutSuppression, type SuppressingContents } from "../snapShot/shortcutSuppression.ts";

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
  /** Report only a lost saved binding, in the spelling displayed by setup. */
  readonly onLost: (listener: (shortcut: string) => void) => () => void;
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
  readonly recording: () => boolean;
}

export function makeLiveAgentShortcut(
  registry: () => GlobalShortcutRegistry,
  open: (shortcut: string) => void,
  platform: NodeJS.Platform,
  onChanged?: () => void,
): LiveAgentShortcut {
  let held: string | null = null;
  const same = (a: string | null, b: string | null) =>
    a !== null &&
    b !== null &&
    canonicalAccelerator(a, platform) === canonicalAccelerator(b, platform);
  const register = (wanted: string) =>
    registry().register(LIVE_AGENT_SHORTCUT_OWNER, wanted, () => {
      // A retired callback or a reservation that has not committed is never a press.
      if (held && same(wanted, held) && owned(wanted) && !registry().isRecordingSuppressed())
        open(held);
    }).ok;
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
      onChanged?.();
      return true;
    }
    // Take the new chord first: if it is refused, the old one keeps working.
    if (!register(wanted)) return false;
    if (held !== null && !same(held, wanted)) shortcuts.unregister(LIVE_AGENT_SHORTCUT_OWNER, held);
    held = wanted;
    onChanged?.();
    return true;
  };
  const owned = (chord: string) => registry().ownerOf(chord) === LIVE_AGENT_SHORTCUT_OWNER;
  const retained = () => (held !== null && owned(held) ? held : null);
  return {
    retained,
    onLost: (listener) =>
      registry().onLost((owner, chord) => {
        // The registry normalizes aliases and modifier order. A pending reservation
        // can also be lost, but its save already reports that failure.
        if (owner === LIVE_AGENT_SHORTCUT_OWNER && held && same(held, chord)) listener(held);
      }),
    recording: () => registry().isRecordingSuppressed(),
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
      if (!register(wanted)) return { ok: false, commit: () => false, rollback: () => undefined };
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
          onChanged?.();
          return true;
        },
        rollback,
      };
    },
    sync,
    release: () => {
      const had = held !== null;
      if (had) registry().unregister(LIVE_AGENT_SHORTCUT_OWNER);
      held = null;
      if (had) onChanged?.();
    },
  };
}

/** Keep the OS registration throughout setup. Only the talk callback changes destination.
 * Each document holds its own claim through blur/hide, until close, navigation or a crash.
 * The sidebar button, the menu and the shortcut share this one activation: the same start, the
 * same "bring a running session forward", and the same routing of a refusal to setup. */
export function makeLiveAgentActivation(options: {
  start: () => Promise<StartResult>;
  tested: (shortcut: string, taken?: boolean) => void;
  opened: () => void;
  refused: (reason: LiveAgentBridgeError) => void;
}) {
  const setup = new ShortcutSuppression(() => undefined);
  let opening: {
    talk: boolean;
    quiet: boolean;
    showSetup: (() => void) | undefined;
    done: Promise<StartResult>;
  } | null = null;
  /**
   * Starts or brings forward a session. A refusal with its next step in setup calls `showSetup`;
   * any other is told as a notice, unless `quiet`: the sidebar button tells its own. Answers the
   * start's result; a call that joins a pending one answers that one's.
   */
  const open = (showSetup?: () => void, talk = false, quiet = false): Promise<StartResult> => {
    if (setup.suppressed) {
      // The setup window is open and testing the shortcut: it is the next step already.
      showSetup?.();
      return Promise.resolve({ ok: false, error: "not_configured" });
    }
    if (opening) {
      // A shortcut may join a pending menu launch. The menu and the sidebar never listen. A menu
      // or shortcut press that joins a sidebar start takes over its refusal: main reveals setup or
      // tells the notice, once. A sidebar click that joins a shortcut start may tell it again,
      // which is rare and harmless.
      // Each talk press toggles the mic (M3-07), so presses that join a pending start keep their
      // parity: an even number asks for no listening.
      if (talk) opening.talk = !opening.talk;
      if (opening.quiet && !quiet) {
        opening.quiet = false;
        opening.showSetup = showSetup ?? opening.showSetup;
      }
      return opening.done;
    }
    const request = { talk, quiet, showSetup };
    const done = options.start().then(
      (result) => {
        opening = null;
        if (result.ok) {
          if (request.talk && !setup.suppressed) options.opened();
          return result;
        }
        if (request.showSetup && LIVE_AGENT_SETUP_REFUSALS.includes(result.error))
          request.showSetup();
        else if (!request.quiet) options.refused(result.error);
        return result;
      },
      () => {
        opening = null;
        if (!request.quiet) options.refused("unavailable");
        return { ok: false, error: "unavailable" } as const;
      },
    );
    // The same object, so a shortcut that joins turns on listening for this start.
    opening = Object.assign(request, { done });
    return done;
  };
  return {
    open,
    test: (contents: SuppressingContents, active: boolean) => setup.set({ contents }, active),
    lost: (shortcut: string) => {
      if (setup.suppressed) options.tested(shortcut, true);
      else options.refused("shortcut_taken");
    },
    press: (shortcut: string, showSetup: () => void) => {
      if (setup.suppressed) options.tested(shortcut);
      else void open(showSetup, true);
    },
  };
}
