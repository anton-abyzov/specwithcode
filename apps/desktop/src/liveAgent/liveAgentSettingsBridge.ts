import {
  parseConfigPatch,
  type LiveAgentBridge,
  type LiveAgentBridgeResult,
  type LiveAgentConfig,
  type LiveAgentConfigPatch,
} from "@specweave-studio/shared/liveAgent/protocol";

import { shortcutAfter, type LiveAgentShortcut } from "./liveAgentShortcut.ts";

type Result = LiveAgentBridgeResult<LiveAgentConfig & { readonly shortcutTaken?: true }>;
const unavailable = { ok: false, error: "unavailable" } as const;
const taken = { ok: false, error: "shortcut_taken" } as const;

/** One queue for all app windows. A read or a later save must not see a half-installed shortcut. */
export function makeLiveAgentSettingsBridge(
  server: Pick<LiveAgentBridge, "getConfig" | "saveConfig">,
  shortcut: LiveAgentShortcut,
  onSaved: (config: LiveAgentConfig | null) => void,
) {
  let tail = Promise.resolve();
  let saving = 0;
  let closed = false;
  const enqueue = (work: () => Promise<Result>): Promise<Result> => {
    const result = tail.then(() => (closed ? unavailable : work())).catch(() => unavailable);
    tail = result.then(() => undefined);
    return result;
  };

  const persist = async (patch: LiveAgentConfigPatch): Promise<Result> => {
    const result = await server.saveConfig(patch).catch(() => unavailable);
    // Any write (including a restore) can invalidate a session's grant.
    onSaved(result.ok ? result.value : null);
    return result;
  };

  const save = async (patch: LiveAgentConfigPatch): Promise<Result> => {
    // Turning off must still work during recording or if the initial read fails.
    const current = patch.enabled === false ? null : await server.getConfig();
    if (closed || (current && !current.ok)) return unavailable;
    const before = current?.value ?? null;
    const wanted = shortcutAfter(patch, before) ?? null;
    // A disabled preference can still be edited while another window records.
    // Recording releases all chords temporarily, so only probe outside that interval.
    if (!wanted && patch.shortcut && !shortcut.recording() && !shortcut.admits(patch)) return taken;
    const reservation = shortcut.reserve(wanted);
    if (!reservation.ok) return taken;
    const result = await persist(patch);
    if (!result.ok) {
      reservation.rollback();
      return result;
    }
    if (reservation.commit(result.value)) return result;

    // On first enable there is no old OS registration. Restore the disabled preference
    // even if the caller supplied both enabled and shortcut. Never copy other settings.
    if (before && !before.enabled && result.value.enabled) {
      const restored = await persist({ enabled: false, shortcut: before.shortcut });
      if (!restored.ok || restored.value.enabled || restored.value.shortcut !== before.shortcut)
        return unavailable;
      shortcut.release();
    } else {
      // Recording may have cost us the original chord too. Undo the write
      // even then, without claiming the old shortcut still works.
      const retained = shortcut.retained();
      const prior = retained ?? before?.shortcut;
      if (prior === undefined) return unavailable;
      if (prior !== result.value.shortcut) {
        const restored = await persist({ shortcut: prior });
        if (!restored.ok || restored.value.shortcut !== prior) return unavailable;
      }
      if (retained === null) return unavailable;
    }
    return taken;
  };

  return {
    getConfig: () =>
      enqueue(async () => {
        const result = await server.getConfig();
        // Keep the saved settings editable even when macOS refused the saved chord.
        if (!closed && result.ok && !shortcut.sync(result.value) && !shortcut.recording())
          return { ok: true, value: { ...result.value, shortcutTaken: true } };
        return result;
      }),
    saveConfig: (input: unknown): Promise<Result> => {
      const patch = parseConfigPatch(input);
      if (!patch) return Promise.resolve({ ok: false, error: "bad_request" });
      saving++;
      return enqueue(() => save(patch)).finally(() => {
        saving--;
        if (closed) shortcut.release();
      });
    },
    saving: () => saving > 0,
    close: () => {
      closed = true;
      shortcut.release();
    },
  };
}
