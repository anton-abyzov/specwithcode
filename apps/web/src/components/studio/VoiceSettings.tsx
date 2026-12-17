import { useEffect, useRef, useState } from "react";
import { AudioLinesIcon, PlayIcon } from "lucide-react";
import type {
  DesktopLocalVoice,
  VoiceSettings as VoiceSettingsValue,
} from "@specweave-studio/contracts";
import { usePrimarySettings } from "../../hooks/useSettings";
import { useAtomValue } from "@effect/atom-react";
import { primaryServerConfigAtom, serverEnvironment } from "../../state/server";
import { usePrimaryEnvironmentId } from "../../state/environments";
import { useAtomCommand } from "../../state/use-atom-command";
import { Dialog, DialogPopup, DialogTitle, DialogDescription } from "../ui/dialog";
import { Button } from "../ui/button";
import { Tip } from "./shell/Tip";
import { playCallAudio } from "../../studio/voiceCallAudio";
import { canHostVoiceCall, isLinuxVoiceHost, voiceHostName } from "../../studio/voiceCallSupport";

// Named ElevenLabs defaults. Only applied on explicit save, never to an existing custom voice.
const presets = [
  { id: "OZ0L6eISlOejga3XjDFt", label: "Talia · Warm and soft" },
  { id: "gOupLcAkjEnguROwi4oS", label: "Darian · Warm and grounded" },
  { id: "WQP7cQUF5aAS6Axh5yaa", label: "Elara · Clear narration" },
] as const;
function presetFor(id: string) {
  return id ? (presets.find((p) => p.id === id)?.id ?? "custom") : presets[0].id;
}

let legacyImport: Promise<void> | null = null;

/**
 * Moves voice settings an earlier build kept on this Mac into the server once.
 * Server settings that were already changed win; the local file is deleted
 * only after the server has accepted the move.
 */
function importLegacyVoiceSettings(
  bridge: NonNullable<Window["desktopBridge"]>,
  saved: VoiceSettingsValue,
  save: (voice: Partial<VoiceSettingsValue>) => Promise<VoiceSettingsValue | null>,
): Promise<void> {
  legacyImport ??= (async () => {
    const legacy = await bridge.readLegacyVoicePreferences?.().catch(() => null);
    if (!legacy) return;
    const untouched =
      saved.provider === "local" &&
      saved.elevenLabsApiKey.length === 0 &&
      saved.elevenLabsVoiceId.length === 0 &&
      saved.localVoiceId.length === 0;
    if (untouched) {
      const { apiKey, ...rest } = legacy;
      const stored = await save({ ...rest, ...(apiKey ? { elevenLabsApiKey: apiKey } : {}) });
      // A server without voice settings accepts the patch but drops it; keep the file then.
      if (
        stored === null ||
        stored.provider !== legacy.provider ||
        stored.elevenLabsVoiceId !== legacy.elevenLabsVoiceId ||
        (apiKey.length > 0 && stored.elevenLabsApiKey.length === 0)
      ) {
        legacyImport = null;
        return;
      }
    }
    await bridge.forgetLegacyVoicePreferences?.().catch(() => undefined);
  })();
  return legacyImport;
}

const fieldClass = "w-full rounded-md border border-border bg-background px-3 py-2 text-sm";
/**
 * One voice for every project on this machine: saved in the primary server's
 * settings, with the ElevenLabs key in that server's secret store. The key is
 * write-only here; the server only reports whether one is saved.
 */
export function VoiceSettings({
  disabled = false,
  controlledOpen,
  startWithElevenLabs = false,
  onControlledOpenChange,
}: {
  disabled?: boolean;
  controlledOpen?: boolean;
  startWithElevenLabs?: boolean;
  onControlledOpenChange?: (open: boolean) => void;
}) {
  const bridge = typeof window === "undefined" ? undefined : window.desktopBridge;
  const environmentId = usePrimaryEnvironmentId();
  const saved = usePrimarySettings((settings) => settings.voice);
  const updateSettings = useAtomCommand(serverEnvironment.updateSettings, {
    label: "save voice settings",
    reportFailure: false,
  });
  const [localOpen, setLocalOpen] = useState(false);
  const open = controlledOpen ?? localOpen;
  const setOpen = onControlledOpenChange ?? setLocalOpen;
  const [value, setValue] = useState<VoiceSettingsValue>(saved);
  const [voices, setVoices] = useState<readonly DesktopLocalVoice[]>([]);
  const [preset, setPreset] = useState<string>(() => presetFor(saved.elevenLabsVoiceId));
  const [apiKey, setApiKey] = useState("");
  const [clearKey, setClearKey] = useState(false);
  const [busy, setBusy] = useState(false);
  const [previewing, setPreviewing] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [vocabulary, setVocabulary] = useState("");
  const savedVocabulary = useRef("");
  const [watchLive, setWatchLive] = useState(false);
  const savedWatchLive = useRef(false);
  const [canUseWatch, setCanUseWatch] = useState(false);
  const [builtInWords, setBuiltInWords] = useState<readonly string[]>([]);
  const preview = useRef<AbortController | null>(null);
  // Waits for the server's real settings, so defaults are never mistaken for "untouched".
  const settingsLoaded = useAtomValue(primaryServerConfigAtom) !== null;
  useEffect(() => {
    if (!bridge || environmentId === null || !settingsLoaded) return;
    void importLegacyVoiceSettings(bridge, saved, async (voice) => {
      const result = await updateSettings({ environmentId, input: { patch: { voice } } });
      return result._tag === "Success" ? result.value.voice : null;
    });
  }, [bridge, environmentId, settingsLoaded, saved, updateSettings]);
  const hasApiKey = saved.elevenLabsApiKey.length > 0;
  const loaded = environmentId !== null;
  // Each opening starts from what the server has; edits stay local until saved.
  const openDialog = () => {
    setValue(saved);
    setError(null);
    setApiKey("");
    setClearKey(false);
    setOpen(true);
  };
  useEffect(() => {
    if (!open) return;
    setValue(startWithElevenLabs ? { ...saved, provider: "elevenlabs" } : saved);
    setPreset(presetFor(saved.elevenLabsVoiceId));
    setError(null);
    setApiKey("");
    setClearKey(false);
  }, [open, saved, startWithElevenLabs]);
  useEffect(() => {
    if (!open || !bridge) return;
    let alive = true;
    setCanUseWatch(false);
    void bridge
      .readVoiceVocabulary?.()
      .then((stored) => {
        if (!alive) return;
        savedVocabulary.current = stored.text;
        setVocabulary(stored.text);
        setBuiltInWords(stored.builtIn ?? []);
        setCanUseWatch(stored.watchLive !== undefined);
        savedWatchLive.current = stored.watchLive === true;
        setWatchLive(savedWatchLive.current);
      })
      .catch(() => undefined);
    void bridge
      .listLocalVoices?.()
      .then((list) => {
        if (alive)
          setVoices(
            [...list].sort(
              (a, b) =>
                b.quality - a.quality ||
                a.language.localeCompare(b.language) ||
                a.name.localeCompare(b.name),
            ),
          );
      })
      .catch(() => {
        /* Automatic still works; preview reports a helper failure. */
      });
    return () => {
      alive = false;
      preview.current?.abort();
      setApiKey("");
    };
  }, [open, bridge]);
  if (!bridge?.synthesizeVoice || !canHostVoiceCall(bridge)) return null;
  const host = voiceHostName(bridge);
  const linux = isLinuxVoiceHost(bridge);
  const save = async () => {
    if (environmentId === null) return;
    const key = apiKey.trim();
    const voiceId =
      value.provider === "elevenlabs" && preset !== "custom"
        ? preset
        : value.elevenLabsVoiceId.trim();
    if (value.provider === "elevenlabs") {
      if ((!key && (!hasApiKey || clearKey)) || !voiceId) {
        setError(
          !voiceId ? "Enter a custom voice ID or choose a voice." : "Add your ElevenLabs API key.",
        );
        return;
      }
      if (!/^[a-zA-Z0-9_-]+$/.test(voiceId)) {
        setError("Enter a valid ElevenLabs voice ID.");
        return;
      }
    }
    setBusy(true);
    setError(null);
    try {
      const result = await updateSettings({
        environmentId,
        input: {
          patch: {
            voice: {
              provider: value.provider,
              localVoiceId: value.localVoiceId,
              rate: value.rate,
              elevenLabsVoiceId: voiceId,
              // An omitted key keeps the saved one; an empty one removes it.
              ...(key ? { elevenLabsApiKey: key } : clearKey ? { elevenLabsApiKey: "" } : {}),
            },
          },
        },
      });
      if (result._tag !== "Success") {
        setError("Could not save voice settings. Try again.");
        return;
      }
      if (result.value.voice.provider !== value.provider) {
        setError(`Update the Persi service on ${host} to save voice settings.`);
        return;
      }
      setApiKey("");
      if (
        (vocabulary !== savedVocabulary.current || watchLive !== savedWatchLive.current) &&
        bridge.saveVoiceVocabulary
      ) {
        const stored = await bridge
          .saveVoiceVocabulary({ text: vocabulary, ...(canUseWatch ? { watchLive } : {}) })
          .catch(() => null);
        if (stored === null) {
          setError("Could not save your vocabulary. Try again.");
          return;
        }
        savedVocabulary.current = stored.text;
        setVocabulary(stored.text);
        savedWatchLive.current = stored.watchLive === true;
        if (stored.refused > 0) {
          // The refused lines are gone from the box; keep the dialog open to say so.
          setError(
            `${stored.refused} ${stored.refused === 1 ? "line looks" : "lines look"} like a secret or ${stored.refused === 1 ? "is" : "are"} too long, and ${stored.refused === 1 ? "was" : "were"} not saved.`,
          );
          return;
        }
      }
      setOpen(false);
    } finally {
      setBusy(false);
    }
  };
  const listen = async () => {
    if (!bridge.previewLocalVoice) return;
    preview.current?.abort();
    const controller = new AbortController();
    preview.current = controller;
    setPreviewing(true);
    setError(null);
    try {
      const audio = await bridge.previewLocalVoice({
        voiceId: value.localVoiceId,
        rate: value.rate,
      });
      await playCallAudio(audio, controller.signal);
    } catch {
      if (!controller.signal.aborted) {
        const status = linux ? await bridge.getVoiceStatus?.().catch(() => null) : null;
        setError(
          (status?.setupBytes ?? 0) > 0
            ? "The free voice downloads with your first call or dictation."
            : "Could not preview the voice. Try Automatic.",
        );
      }
    } finally {
      if (preview.current === controller) {
        preview.current = null;
        setPreviewing(false);
      }
    }
  };
  return (
    <>
      {controlledOpen === undefined ? (
        <Tip label={disabled ? "End the call to change voice settings" : "Voice settings"}>
          <button
            type="button"
            className="sws-icon-button"
            aria-label="Voice settings"
            disabled={disabled}
            onClick={openDialog}
          >
            <AudioLinesIcon aria-hidden />
          </button>
        </Tip>
      ) : null}
      <Dialog
        open={open}
        onOpenChange={(next) => {
          if (!busy) setOpen(next);
        }}
      >
        <DialogPopup className="max-h-[calc(100dvh-3rem)] w-full space-y-4 overflow-y-auto p-6">
          <DialogTitle>Voice</DialogTitle>
          <DialogDescription>
            {value.provider === "elevenlabs"
              ? "Choose a voice for all projects on this computer."
              : "Use a free voice on this computer. Your agent’s usual text usage still applies."}
          </DialogDescription>
          <label className="block space-y-1 text-sm">
            Voice service
            <select
              className={fieldClass}
              aria-label="Voice service"
              value={value.provider}
              disabled={!loaded || busy}
              onChange={(e) =>
                setValue({ ...value, provider: e.target.value as "local" | "elevenlabs" })
              }
            >
              <option value="local">{linux ? "On this computer" : "On this Mac"} · Free</option>
              <option value="elevenlabs">ElevenLabs · Your own key</option>
            </select>
          </label>
          {value.provider === "local" ? (
            <>
              <label className="block space-y-1 text-sm" hidden={linux}>
                Local voice
                <select
                  className={fieldClass}
                  aria-label="Local voice"
                  value={value.localVoiceId}
                  onChange={(e) => setValue({ ...value, localVoiceId: e.target.value })}
                >
                  <option value="">Automatic · Best installed voice</option>
                  {voices.map((voice) => (
                    <option key={voice.id} value={voice.id}>
                      {voice.name} · {voice.language}
                      {voice.quality >= 3 ? " · Premium" : voice.quality >= 2 ? " · Enhanced" : ""}
                    </option>
                  ))}
                </select>
              </label>
              <label className="block space-y-1 text-sm">
                Speaking pace
                <select
                  className={fieldClass}
                  aria-label="Speaking pace"
                  value={value.rate}
                  onChange={(e) => setValue({ ...value, rate: Number(e.target.value) })}
                >
                  <option value={0.42}>Relaxed</option>
                  <option value={0.47}>Natural</option>
                  <option value={0.52}>Brisk</option>
                </select>
              </label>
              <p className="text-sm text-muted-foreground">
                {linux
                  ? "Audio is generated on this computer with Piper, in English."
                  : "Audio is generated on this Mac. For richer voices, download an Enhanced or Premium voice in macOS Accessibility → Read & Speak (Spoken Content on older macOS)."}
              </p>
              <Button
                variant="outline"
                disabled={!loaded || previewing || busy}
                onClick={() => void listen()}
              >
                <PlayIcon aria-hidden />
                {previewing ? "Playing…" : "Preview free voice"}
              </Button>
            </>
          ) : (
            <>
              <p className="text-sm text-muted-foreground">
                ElevenLabs receives reply text and charges your account. Microphone audio stays on{" "}
                {host}.
              </p>
              <label className="block space-y-1 text-sm">
                Your ElevenLabs API key
                <input
                  className={fieldClass}
                  type="password"
                  autoComplete="off"
                  spellCheck={false}
                  aria-label="ElevenLabs API key"
                  value={apiKey}
                  placeholder={
                    hasApiKey && !clearKey
                      ? "Saved securely · leave blank to keep"
                      : "Enter your API key"
                  }
                  onChange={(e) => {
                    setApiKey(e.target.value);
                    setClearKey(false);
                  }}
                />
              </label>
              <label className="block space-y-1 text-sm">
                Reply voice
                <select
                  aria-label="Reply voice"
                  className={fieldClass}
                  disabled={busy || !loaded}
                  value={preset}
                  onChange={(e) => {
                    const next = e.target.value;
                    if (next === "custom" && presetFor(value.elevenLabsVoiceId) !== "custom") {
                      setValue({ ...value, elevenLabsVoiceId: "" });
                    }
                    setPreset(next);
                  }}
                >
                  {presets.map((p) => (
                    <option key={p.id} value={p.id}>
                      {p.label}
                    </option>
                  ))}
                  <option value="custom">Custom voice…</option>
                </select>
              </label>
              {preset === "custom" && (
                <label className="block space-y-1 text-sm">
                  Voice ID
                  <input
                    className={fieldClass}
                    aria-label="ElevenLabs voice ID"
                    value={value.elevenLabsVoiceId}
                    onChange={(e) => setValue({ ...value, elevenLabsVoiceId: e.target.value })}
                    placeholder="Copy from your ElevenLabs voice library"
                  />
                </label>
              )}
              <p className="text-xs text-muted-foreground">
                Your key is stored securely on {host} and never synced.
              </p>
            </>
          )}
          {(hasApiKey || bridge.saveVoiceVocabulary) && (
            <details className="space-y-3 border-t pt-3">
              <summary className="cursor-pointer text-sm font-medium">Advanced</summary>
              {hasApiKey && !clearKey ? (
                <Button
                  variant="destructive-outline"
                  onClick={() => {
                    setClearKey(true);
                    setApiKey("");
                    setValue({ ...value, provider: "local" });
                  }}
                >
                  Remove saved key and use free voice
                </Button>
              ) : null}
              {bridge.saveVoiceVocabulary ? (
                <label className="block space-y-1 text-sm">
                  Your vocabulary
                  <textarea
                    className={`${fieldClass} min-h-28 font-mono text-xs`}
                    aria-label="Your vocabulary"
                    spellCheck={false}
                    value={vocabulary}
                    onChange={(e) => setVocabulary(e.target.value)}
                    placeholder={"SpecWeave\npasta => Postiz"}
                  />
                  <span className="block text-xs text-muted-foreground">
                    Names and terms to recognize, one per line, or heard =&gt; written. Earlier
                    lines count most. Kept only on {host}. Lines that look like passwords or keys
                    are refused.
                  </span>
                  {builtInWords.length > 0 ? (
                    <span className="block text-xs text-muted-foreground" data-voice-built-in-words>
                      Always recognized: {builtInWords.join(", ")}. A line of your own for the same
                      word wins.
                    </span>
                  ) : null}
                </label>
              ) : null}
              {canUseWatch && bridge.saveVoiceVocabulary ? (
                <label className="flex items-start gap-2 text-sm">
                  <input
                    type="checkbox"
                    checked={watchLive}
                    onChange={(event) => setWatchLive(event.target.checked)}
                  />
                  <span>
                    Use my vocabulary for Apple Watch live requests on {host}
                    <span className="block text-xs text-muted-foreground">
                      Applies from the next call served here, including while locked. Matching words
                      become part of requests sent to Persi and saved in transcripts. The list stays
                      here.
                    </span>
                  </span>
                </label>
              ) : null}
            </details>
          )}
          {error ? (
            <p role="alert" className="text-sm text-destructive-foreground">
              {error}
            </p>
          ) : null}
          <div className="flex justify-end gap-2">
            <Button variant="outline" disabled={busy} onClick={() => setOpen(false)}>
              Cancel
            </Button>
            <Button disabled={!loaded || busy} onClick={() => void save()}>
              {busy ? "Saving…" : "Save voice"}
            </Button>
          </div>
        </DialogPopup>
      </Dialog>
    </>
  );
}
