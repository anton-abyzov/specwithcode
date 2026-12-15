/**
 * The voices a live session can speak in (1705 AC-01, AC-02): GPT-Live's
 * built-in voices, and the voices in the owner's ElevenLabs account when an
 * ElevenLabs key is saved on this machine (the key the composer's voice settings already
 * keep for spoken replies, D-04). With an ElevenLabs voice, GPT-Live still
 * hears and answers; this machine speaks its answers through ElevenLabs
 * (`elevenLabsSpeaker.ts`). The key never leaves this machine and no call
 * returns it.
 */
import {
  REDACTED_SECRET_MARKER,
  type VoiceLiveVoice,
  type VoiceLiveVoiceId,
} from "@specweave-studio/contracts";
import { teamRulesProviderAllowed } from "@specweave-studio/shared/teamRules";
import * as Clock from "effect/Clock";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Redacted from "effect/Redacted";

import * as ServerSettings from "../../serverSettings.ts";
import { currentTeamRules } from "../../teamRules/TeamRules.ts";

export const DEFAULT_GPT_LIVE_VOICE = "marin";

/** GPT-Live's built-in voices (`openai` `BuiltInVoice`), the two most natural first. */
const GPT_LIVE_VOICES: ReadonlyArray<readonly [name: string, description?: string]> = [
  ["marin", "Warm and natural. The default."],
  ["cedar", "Deep, calm and natural."],
  ["alloy", "Neutral and balanced."],
  ["ash", "Clear and confident."],
  ["ballad", "Soft and expressive."],
  ["coral", "Bright and friendly."],
  ["echo", "Even and steady."],
  ["sage", "Calm and thoughtful."],
  ["shimmer", "Light and upbeat."],
  ["verse", "Lively and expressive."],
  ["beacon"],
  ["bossa"],
  ["cinder"],
  ["delta"],
  ["gleam"],
  ["meridian"],
  ["quartz"],
  ["ripple"],
  ["shida"],
  ["stone"],
  ["tempo"],
  ["vesper"],
  ["willow"],
];

const capitalized = (name: string) => name.charAt(0).toUpperCase() + name.slice(1);

export const gptLiveVoices: ReadonlyArray<VoiceLiveVoice> = GPT_LIVE_VOICES.map(
  ([name, description]) => ({
    id: `gpt:${name}`,
    name: capitalized(name),
    provider: "gptLive",
    ...(description === undefined ? {} : { description }),
  }),
);

const GPT_NAMES = new Set(GPT_LIVE_VOICES.map(([name]) => name));
const ELEVENLABS_VOICE_ID = /^[A-Za-z0-9_-]{1,100}$/;

/** What a live session speaks in, from the phone's request. */
export interface LiveVoiceChoice {
  /** The voice the session reports (`VoiceLiveStartResult.voice`). */
  readonly id: VoiceLiveVoiceId;
  /** GPT-Live's own voice: what it says, or the fallback under ElevenLabs. */
  readonly gptVoice: string;
  /** Set when ElevenLabs speaks the answers. */
  readonly elevenLabsVoiceId: string | null;
}

/**
 * Absent or unknown: the default. An ElevenLabs voice without a usable key
 * (none saved, or team rules refuse ElevenLabs): the default too.
 */
export const resolveLiveVoice = (
  requested: string | undefined,
  /** The ElevenLabs voice ids this machine offers now; empty without a usable key. */
  elevenLabsOffered: ReadonlySet<string>,
): LiveVoiceChoice => {
  const fallback: LiveVoiceChoice = {
    id: `gpt:${DEFAULT_GPT_LIVE_VOICE}`,
    gptVoice: DEFAULT_GPT_LIVE_VOICE,
    elevenLabsVoiceId: null,
  };
  if (requested === undefined) return fallback;
  const split = requested.indexOf(":");
  const provider = requested.slice(0, split);
  const name = requested.slice(split + 1);
  if (provider === "gpt" && GPT_NAMES.has(name)) {
    return { id: `gpt:${name}`, gptVoice: name, elevenLabsVoiceId: null };
  }
  if (provider === "elevenlabs" && elevenLabsOffered.has(name)) {
    return {
      id: `elevenlabs:${name}`,
      gptVoice: DEFAULT_GPT_LIVE_VOICE,
      elevenLabsVoiceId: name,
    };
  }
  return fallback;
};

interface ElevenLabsVoiceRow {
  readonly voice_id?: unknown;
  readonly name?: unknown;
  readonly category?: unknown;
  readonly description?: unknown;
  readonly labels?: unknown;
}

const text = (value: unknown, max: number): string | null =>
  typeof value === "string" && value.trim() !== "" ? value.trim().slice(0, max) : null;

/** "American, female" from the voice's labels. */
const labelsOf = (row: ElevenLabsVoiceRow): string | null => {
  const labels =
    typeof row.labels === "object" && row.labels !== null
      ? (row.labels as Record<string, unknown>)
      : {};
  const parts = ["accent", "gender"]
    .map((key) => text(labels[key], 40)?.replaceAll("_", " "))
    .filter((part): part is string => part !== null && part !== undefined);
  if (parts.length === 0) return null;
  const joined = parts.join(", ");
  return joined.charAt(0).toUpperCase() + joined.slice(1);
};

/**
 * ElevenLabs names ready-made voices "Sarah - Mature, Reassuring, Confident":
 * the name is "Sarah" and the rest leads the description, then accent and
 * gender ("Mature, Reassuring, Confident · American, female").
 */
export const elevenLabsVoiceText = (
  row: ElevenLabsVoiceRow,
): { readonly name: string; readonly description: string | null } | null => {
  const full = text(row.name, 200);
  if (full === null) return null;
  const split = full.indexOf(" - ");
  const name = (split > 0 ? full.slice(0, split) : full).trim().slice(0, 100);
  const tagline = split > 0 ? full.slice(split + 3).trim() : null;
  const parts = [tagline || text(row.description, 120), labelsOf(row)].filter(
    (part): part is string => part !== null && part !== "",
  );
  return { name, description: parts.length === 0 ? null : parts.join(" · ").slice(0, 200) };
};

/** At most this many ElevenLabs voices are offered. */
const ELEVENLABS_LIST_MAX = 100;

/**
 * The account's voices, its own (cloned, generated, professional) first, then
 * ElevenLabs' ready-made ones, each in the account's order. Rows without a
 * usable id or name are skipped.
 */
export const elevenLabsVoicesFrom = (body: unknown): ReadonlyArray<VoiceLiveVoice> => {
  const rows =
    typeof body === "object" &&
    body !== null &&
    Array.isArray((body as { voices?: unknown }).voices)
      ? ((body as { voices: ReadonlyArray<ElevenLabsVoiceRow> }).voices ?? [])
      : [];
  const voices: Array<VoiceLiveVoice & { readonly own: boolean }> = [];
  for (const row of rows) {
    const id = text(row.voice_id, 100);
    const shown = elevenLabsVoiceText(row);
    if (id === null || shown === null || !ELEVENLABS_VOICE_ID.test(id)) continue;
    const { name, description } = shown;
    voices.push({
      id: `elevenlabs:${id}`,
      name,
      provider: "elevenLabs",
      ...(description === null ? {} : { description }),
      own: row.category !== "premade",
    });
  }
  return [...voices.filter((voice) => voice.own), ...voices.filter((voice) => !voice.own)]
    .slice(0, ELEVENLABS_LIST_MAX)
    .map(({ own: _own, ...voice }) => voice);
};

/** Never throws, never logs the key or the provider's text: an empty list on any failure. */
export const fetchElevenLabsVoices = async (
  apiKey: string,
  request: typeof fetch = fetch,
): Promise<ReadonlyArray<VoiceLiveVoice>> => {
  try {
    const response = await request("https://api.elevenlabs.io/v1/voices", {
      headers: { "xi-api-key": apiKey, Accept: "application/json" },
      signal: AbortSignal.timeout(10_000),
      redirect: "error",
    });
    if (!response.ok) {
      await response.body?.cancel();
      return [];
    }
    return elevenLabsVoicesFrom(await response.json());
  } catch {
    return [];
  }
};

export interface LiveVoicesShape {
  /** GPT-Live's voices, then the account's ElevenLabs voices when ElevenLabs is usable. */
  readonly list: Effect.Effect<ReadonlyArray<VoiceLiveVoice>>;
  /** The saved ElevenLabs key when team rules allow ElevenLabs; null otherwise. */
  readonly elevenLabsKey: Effect.Effect<Redacted.Redacted<string> | null>;
  /** How ElevenLabs is reached; tests replace it. */
  readonly request?: typeof fetch;
}

export class LiveVoices extends Context.Service<LiveVoices, LiveVoicesShape>()(
  "specweave-studio/voice/live/liveVoices",
) {}

/** A good list is kept this long; a failed fetch is tried again after a minute. */
const LIST_TTL_MS = 10 * 60_000;
const FAILED_TTL_MS = 60_000;

export const makeLiveVoices = (
  readKey: Effect.Effect<string | null>,
  request: typeof fetch = fetch,
): Effect.Effect<LiveVoicesShape> =>
  Effect.sync(() => {
    let cache: {
      readonly key: string;
      readonly at: number;
      readonly ttl: number;
      readonly voices: ReadonlyArray<VoiceLiveVoice>;
    } | null = null;

    const elevenLabsKey = Effect.map(readKey, (key) => (key === null ? null : Redacted.make(key)));

    let refreshing = false;
    const fetchInto = (key: string, at: number, beside: boolean) =>
      fetchElevenLabsVoices(key, request).then((voices) => {
        // A refresh that ran beside the call never replaces a newer key's list.
        if (beside && cache?.key !== key) return voices;
        // A failed refresh keeps the good list it had, and is tried again soon.
        const kept = voices.length === 0 && cache?.key === key ? cache.voices : voices;
        cache = { key, at, ttl: voices.length > 0 ? LIST_TTL_MS : FAILED_TTL_MS, voices: kept };
        return kept;
      });

    const list = Effect.gen(function* () {
      const key = yield* readKey;
      if (key === null) return gptLiveVoices;
      const now = yield* Clock.currentTimeMillis;
      if (cache === null || cache.key !== key) {
        // Its own read's answer: another caller may be reading for another key.
        return [...gptLiveVoices, ...(yield* Effect.promise(() => fetchInto(key, now, false)))];
      } else if (now - cache.at > cache.ttl && !refreshing) {
        // An old list answers at once and is read again beside the call: a
        // session start never waits on ElevenLabs for it (1886 AC-12).
        refreshing = true;
        void fetchInto(key, now, true).finally(() => {
          refreshing = false;
        });
      }
      return [...gptLiveVoices, ...(cache?.voices ?? [])];
    });

    return { list, elevenLabsKey, request };
  });

/**
 * The ElevenLabs key from the composer's voice settings, when one is saved and
 * team rules allow it. Live voices, and Scribe transcription with the flag
 * `voice.status` reports for it (1886), share this one test.
 */
export const elevenLabsSettingsKey = Effect.gen(function* () {
  const settings = yield* (yield* ServerSettings.ServerSettingsService).getSettings;
  if (!teamRulesProviderAllowed(yield* currentTeamRules, "elevenLabs")) return null;
  const key = settings.voice.elevenLabsApiKey.trim();
  return key === "" || key === REDACTED_SECRET_MARKER ? null : key;
}).pipe(Effect.orElseSucceed(() => null));

export const layer = Layer.effect(
  LiveVoices,
  Effect.gen(function* () {
    const settings = yield* ServerSettings.ServerSettingsService;
    return yield* makeLiveVoices(
      elevenLabsSettingsKey.pipe(
        Effect.provideService(ServerSettings.ServerSettingsService, settings),
      ),
    );
  }),
);
