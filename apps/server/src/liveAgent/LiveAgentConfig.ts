/**
 * Persi Jarvis settings: their own private file, never part of the generic server settings, and
 * changed only through the owner-proved desktop route. The API key lives in the server secret
 * store under its own name, bound to the provider and origin it was saved for, and never leaves
 * the server: reads say only `hasKey`. No environment variable and never the voice key is used.
 *
 * Every saved change bumps `version`, which a session grant pins, so a change ends running grants.
 * A change to display settings alone (`isDisplayOnlyPatch`: showing the overlays in screen
 * recordings) keeps the version: it changes nothing a grant or consent covers, so a running
 * session goes on and the desktop applies it to the open windows.
 * Changing the provider, endpoint, model or decision model clears consent: the recipients change.
 * Changing the provider, endpoint or model also clears the prices: they were the old model's.
 *
 * The OpenAI Decisions check has its own key, bound to OpenAI, so a non-OpenAI planner and the
 * Decisions check can both have a key. OpenAI speech to text has one too, for the same reason.
 * Choosing where speech becomes text (`speechBackend`) moves a recipient, so it clears consent.
 * Changing what is shared (`share`) clears consent too: consent names the choice it was given for.
 * GPT-Live voice (`openai-live`, 1953) can be saved only while its build switch is on. Choosing it
 * clears consent like any speech choice, and so does changing which key pays while it is chosen.
 * Its model (`liveModel`) moves no recipient, so changing only the model keeps consent. The
 * default model is saved as no model at all, and a model is kept only beside `openai-live`.
 * ChatGPT voice (`chatgpt-voice`, 1953 route B) can be saved only while its own build switch is
 * on, and choosing it clears consent like any speech choice. Its payer is the Codex sign-in, not a
 * key, and the Codex home lives in the generic settings, which this file never sees. So a consent
 * given on it is bound to the Codex home Settings named then, in a side file
 * (`LIVE_AGENT_PLAN_VOICE_CONSENT_FILE`); once the home moves, the consent is cleared. Persi keeps
 * no account identity, so another account signed in to the same home is not detected.
 *
 * The safety check follows the planner until someone picks one: OpenAI Decisions for an OpenAI
 * planner when the team rules allow its model, else Same model (`defaultDecider`). The file marks
 * a picked check (`deciderChosen`), and a save never changes a picked one. A file written before
 * the mark counts as picked, so no check a person saved before is changed.
 *
 * The product always acts: a file that names Guide or Dry run loads as Act, and a save never
 * stores another mode. Until the first saved change, reads of such a file carry `modeChanged`, so
 * the settings page tells the person their earlier mode is gone. Speech is off by default: a file written before `SPEECH_DEFAULT` loads with
 * `speak: false` once, and every save after that keeps the person's own choice.
 *
 * The invariant, enforced in one place (`keyIn`): a key is handed out only from the slot the
 * published config file names, and only when that slot's record carries the id the file names
 * for it. Each kind of key has two slots. A save writes a new key into the slot the published file
 * does not name, under a new id, and only then publishes the file that names it; the old slot is
 * cleared after. So a save that fails, or a service that stops at any point of it, leaves the
 * published file naming the old slot, whose record is untouched: a restart never pairs the old
 * settings with a replacement key. A file that names no slot (or a damaged one) hands out no key
 * until the key is saved again. The file and both key reads take one lock, and a key is handed out
 * only for the config version published now, so a turn that passed its check on the old version
 * never gets a key saved after it.
 */
import {
  LIVE_AGENT_DEFAULT_CONFIG,
  LIVE_AGENT_LIVE_DEFAULT_MODEL,
  LIVE_AGENT_LIVE_TEAM_RULE,
  LIVE_AGENT_LIVE_VOICE,
  LIVE_AGENT_LIVE_VOICE_BACKEND,
  LIVE_AGENT_PLAN_VOICE,
  LIVE_AGENT_PLAN_VOICE_BACKEND,
  LIVE_AGENT_SHARE_SCREEN,
  liveModelOf,
  speechBackendOf,
  type LiveAgentLiveModel,
  type LiveAgentVoiceFallbackReason,
  isLiveAgentShare,
  sameLiveAgentShare,
  defaultDecider,
  isDisplayOnlyPatch,
  parseConfig,
  type LiveAgentConfig,
  type LiveAgentConfigPatch,
  type LiveAgentConsent,
  type LiveAgentVisionCheck,
} from "@specweave-studio/shared/liveAgent/protocol";
import type { LiveAgentPlanVoiceFallbackReason } from "@specweave-studio/shared/liveAgent/voiceSession";
import {
  anthropicPrices,
  compatibleRouteId,
  isAnthropicApiKey,
  visionCheckFor,
} from "@specweave-studio/shared/liveAgent/modelRoutes";
import { LIVE_AGENT_NAME } from "@specweave-studio/shared/liveAgent/names";
import { LIVE_AGENT_PLAN_DEFAULT_MODEL } from "@specweave-studio/shared/liveAgent/planStatus";
import {
  teamRulesModelAllowed,
  teamRulesProviderAllowed,
  type TeamRulesState,
} from "@specweave-studio/shared/teamRules";
import * as Context from "effect/Context";
import * as Crypto from "effect/Crypto";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Path from "effect/Path";
import * as Redacted from "effect/Redacted";
import * as Result from "effect/Result";
import * as Schema from "effect/Schema";
import * as Semaphore from "effect/Semaphore";

import * as ServerSecretStore from "../auth/ServerSecretStore.ts";
import * as ServerConfig from "../config.ts";
import { LiveAgentLiveVoice } from "./LiveAgentLiveVoice.ts";
import { LiveAgentPlanVoice } from "./LiveAgentPlanVoice.ts";

/** The planner's key slots: `<name>.a` and `<name>.b`. */
export const LIVE_AGENT_KEY_SECRET = "live-agent-api-key";
/** The OpenAI key used only for OpenAI Decisions checks, bound to `OPENAI_ORIGIN`. */
export const LIVE_AGENT_DECISIONS_KEY_SECRET = "live-agent-decisions-api-key";
/** The OpenAI key used only to mint real-time transcription secrets, bound to `OPENAI_ORIGIN`. */
export const LIVE_AGENT_SPEECH_KEY_SECRET = "live-agent-speech-api-key";

export type KeySlot = "a" | "b";
/** Which slot holds a key kind's current record, and the id that record must carry. */
export interface KeyRef {
  readonly slot: KeySlot;
  readonly id: string;
}
export interface KeyRefs {
  readonly api: KeyRef | null;
  readonly decisions: KeyRef | null;
  readonly speech: KeyRef | null;
}
const NO_KEYS: KeyRefs = { api: null, decisions: null, speech: null };
const KIND_SECRET = {
  api: LIVE_AGENT_KEY_SECRET,
  decisions: LIVE_AGENT_DECISIONS_KEY_SECRET,
  speech: LIVE_AGENT_SPEECH_KEY_SECRET,
};
type KeyKind = keyof KeyRefs;

/** The secret name of one key slot. */
export const keySlotName = (kind: KeyKind, slot: KeySlot) => `${KIND_SECRET[kind]}.${slot}`;
export const LIVE_AGENT_CONFIG_FILE = "live-agent.json";
/** The Codex home a ChatGPT voice consent was given for, beside the consent it belongs to. */
const LIVE_AGENT_PLAN_VOICE_CONSENT_FILE = "live-agent-plan-voice.json";
/**
 * Written with every saved file. A file without it predates spoken replies being off by default
 * (and consent version 2), so it loads with `speak: false`; a later save keeps any choice.
 */
export const SPEECH_DEFAULT = 2;
export const OPENAI_ORIGIN = "https://api.openai.com";
export const ANTHROPIC_ORIGIN = "https://api.anthropic.com";

/** Only a Developer API key belongs in this slot, never an admin, OAuth or session credential.
 * A Claude credential copied into another draft cannot be submitted to that route by mistake. */
export function acceptsPlannerKey(provider: LiveAgentConfig["provider"], key: string): boolean {
  return provider === "anthropic" ? isAnthropicApiKey(key) : !/^sk-ant-/i.test(key);
}

export class LiveAgentConfigError extends Schema.TaggedError<LiveAgentConfigError>()(
  "LiveAgentConfigError",
  {
    /** `invalid`: the patch does not fit the provider; `persist`: the file or key could not be written. */
    reason: Schema.Literals(["invalid", "persist"]),
    cause: Schema.optional(Schema.Defect()),
  },
) {
  override get message(): string {
    return this.reason === "invalid"
      ? `The ${LIVE_AGENT_NAME} settings change does not fit the provider.`
      : `Could not save the ${LIVE_AGENT_NAME} settings.`;
  }
}

type Stored = Omit<
  LiveAgentConfig,
  "hasKey" | "hasDecisionsKey" | "hasSpeechKey" | "speechKeyFrom" | "hasEarlierOpenAIKey"
>;

/** Where the key may be sent; null when the provider uses no key. */
export function keyOrigin(config: Pick<LiveAgentConfig, "provider" | "baseUrl">): string | null {
  if (config.provider === "anthropic") return config.baseUrl === "" ? ANTHROPIC_ORIGIN : null;
  if (config.provider === "openai") return OPENAI_ORIGIN;
  if (config.provider !== "openai-compatible" || config.baseUrl === "") return null;
  try {
    return new URL(config.baseUrl).origin;
  } catch {
    return null;
  }
}

interface BoundKey {
  readonly provider: string;
  readonly origin: string;
  readonly key: string;
  readonly id: string;
}

const readBound = (bytes: Uint8Array): BoundKey | null => {
  try {
    const value: unknown = JSON.parse(new TextDecoder().decode(bytes));
    if (
      value !== null &&
      typeof value === "object" &&
      typeof (value as BoundKey).provider === "string" &&
      typeof (value as BoundKey).origin === "string" &&
      typeof (value as BoundKey).key === "string" &&
      (value as BoundKey).key !== "" &&
      typeof (value as BoundKey).id === "string" &&
      (value as BoundKey).id !== ""
    )
      return value as BoundKey;
  } catch {
    // A damaged entry is no key.
  }
  return null;
};

interface Published {
  readonly stored: Stored;
  readonly refs: KeyRefs;
  /** Whether a person picked the safety check; false means it follows `defaultDecider`. */
  readonly deciderChosen: boolean;
  /** The file named Guide or Dry run and no change was saved since. */
  readonly modeChanged: boolean;
  /**
   * The saved key record that paid for OpenAI speech when consent was given (`speechPayer`), or
   * null. Undefined only for a file written before it was recorded (M3-06). Saved under
   * `keyRefs`, which an older build reads past, so its settings file stays readable.
   */
  readonly speechAgreed?: string | null;
}

/** What a save knows beyond the patch. */
export interface SaveContext {
  /** Whether the team rules allow the OpenAI Decisions model now. Absent: they do not. */
  readonly decisionsAllowed?: boolean;
  /**
   * The Codex home Settings name now (null: Codex's own default). A consent saved on ChatGPT voice
   * is bound to it. Absent: the save binds no home, so a ChatGPT voice consent covers nothing.
   */
  readonly codexHome?: string | null;
  /**
   * Whether the client was shown which saved key pays for speech (it asked for the key sources).
   * Absent: it was not, so its consent covers only a key that would have paid on 1.3.8 too.
   */
  readonly keySources?: boolean;
}

/** The side file's record: the consent it binds, and the Codex home that consent was given for. */
interface PlanVoiceHome {
  readonly consent: LiveAgentConsent;
  readonly codexHome: string | null;
}

/**
 * Whether the consent on file still covers ChatGPT voice for the Codex home named now. `holds`:
 * the record binds this very consent to this home. `moved`: it binds this consent to another home,
 * so the consent is cleared. `none`: no record binds this consent (never bound, or damaged).
 */
export function planVoiceHomeState(
  record: unknown,
  consent: LiveAgentConsent | null,
  codexHomeNow: string | null,
): "holds" | "moved" | "none" {
  if (consent === null || record === null || typeof record !== "object") return "none";
  const { consent: bound, codexHome } = record as Partial<PlanVoiceHome>;
  if (codexHome !== null && typeof codexHome !== "string") return "none";
  if (JSON.stringify(bound) !== JSON.stringify(consent)) return "none";
  return codexHome === codexHomeNow ? "holds" : "moved";
}

/** A payer that paid for speech before M3-06, which every consent page could have named. */
const paidBefore = (payer: string | null, provider: string) =>
  payer === null ||
  payer.startsWith("speech:") ||
  (payer.startsWith("model:") && provider === "openai");

const SLOT_ID = /^[A-Za-z0-9-]{1,64}$/;
const parseRef = (value: unknown): KeyRef | null => {
  if (value === null || typeof value !== "object") return null;
  const { slot, id } = value as { slot?: unknown; id?: unknown };
  return (slot === "a" || slot === "b") && typeof id === "string" && SLOT_ID.test(id)
    ? { slot, id }
    : null;
};

/**
 * The published config and its key references in a file's text, or null when the file is missing
 * or damaged. Missing or damaged references name no key.
 */
function parsePublished(text: string): Published | null {
  try {
    const { keyRefs, speechDefault, deciderChosen, ...fields } = JSON.parse(text) as Record<
      string,
      unknown
    >;
    // Only older files may omit the share. A malformed choice must never become whole screen.
    const parsed = parseConfig({ share: LIVE_AGENT_SHARE_SCREEN, ...fields, hasKey: false });
    if (parsed === null) return null;
    const {
      hasKey: _hasKey,
      hasDecisionsKey: _hasDecisionsKey,
      hasSpeechKey: _hasSpeechKey,
      speechKeyFrom: _speechKeyFrom,
      hasEarlierOpenAIKey: _hasEarlierOpenAIKey,
      ...saved
    } = parsed;
    const stored: Stored = {
      ...saved,
      // A file saved before the setting existed keeps the overlays out of recordings.
      showInRecordings: saved.showInRecordings === true,
      mode: "act",
      ...(speechDefault === SPEECH_DEFAULT ? {} : { speak: false }),
    };
    const refs = keyRefs as
      | { api?: unknown; decisions?: unknown; speech?: unknown; speechAgreed?: unknown }
      | null
      | undefined;
    return {
      stored,
      refs: {
        api: parseRef(refs?.api ?? null),
        decisions: parseRef(refs?.decisions ?? null),
        speech: parseRef(refs?.speech ?? null),
      },
      ...(typeof refs?.speechAgreed === "string" || refs?.speechAgreed === null
        ? { speechAgreed: refs.speechAgreed }
        : {}),
      // A file from before the mark counts as picked: its check is never changed.
      deciderChosen: deciderChosen !== false,
      // Read before `mode` is replaced. The file keeps the old mode until the next save, so this
      // holds across restarts and ends with the first saved change.
      modeChanged: saved.mode !== "act",
    };
  } catch {
    return null;
  }
}

/** The JSON in a file, or null when it is damaged. */
const readJson = (text: string): unknown => {
  try {
    return JSON.parse(text);
  } catch {
    return null;
  }
};

const encode = (value: unknown) => new TextEncoder().encode(JSON.stringify(value));

const CONSENT_FIELDS = ["provider", "baseUrl", "model", "decider", "speechBackend"] as const;
/** An absent speech choice is the recognizer on this Mac: naming it moves no recipient. */
const consentValue = (config: Stored, field: (typeof CONSENT_FIELDS)[number]) =>
  field === "speechBackend" ? (config.speechBackend ?? "apple") : config[field];
/** The prices belong to this provider, endpoint and model; any other one needs its own. */
const PRICE_FIELDS = ["provider", "baseUrl", "model"] as const;

/**
 * The config after a patch, or null when the patch cannot apply. Pure. With `followDefault` (no
 * check was ever picked and the patch picks none), the check follows `defaultDecider`.
 */
/**
 * "Show what Persi Jarvis heard" is saved only when off: on is the default, and a build from before
 * the setting refuses a settings file that names it, and would lose every other setting with it.
 */
const heardSaved = (config: Stored): Stored => {
  if (config.showHeard !== true) return config;
  const { showHeard: _on, ...shown } = config;
  return shown;
};

export function applyPatch(
  current: Stored,
  patch: LiveAgentConfigPatch,
  followDefault: { readonly decisionsAllowed: boolean } | null = null,
  /** Whether GPT-Live voice is offered (`LiveAgentLiveVoice`); while off it cannot be saved. */
  liveVoice: boolean = LIVE_AGENT_LIVE_VOICE,
  /** Whether ChatGPT voice is offered (`LiveAgentPlanVoice`); while off it cannot be saved. */
  planVoice: boolean = LIVE_AGENT_PLAN_VOICE,
): Stored | null {
  if (patch.expectedVersion !== undefined && patch.expectedVersion !== current.version) return null;
  if (
    !liveVoice &&
    (patch.speechBackend === LIVE_AGENT_LIVE_VOICE_BACKEND || patch.liveModel !== undefined)
  )
    return null;
  if (!planVoice && patch.speechBackend === LIVE_AGENT_PLAN_VOICE_BACKEND) return null;
  // Display only: nothing else moves, not even a check that follows its default, and the version
  // stays, so no grant or consent depends on it.
  if (isDisplayOnlyPatch(patch)) return heardSaved({ ...current, ...patch });
  if (Object.hasOwn(patch, "share") && !isLiveAgentShare(patch.share)) return null;
  const {
    apiKey: _apiKey,
    decisionsApiKey: _decisionsApiKey,
    speechApiKey: _speechApiKey,
    requireVision: _requireVision,
    expectedVersion: _expectedVersion,
    ...fields
  } = patch;
  // No client chooses another mode: an older settings page may still send one.
  // Moving to the plan without naming a model names the plan default, never Codex's own default
  // or a model chosen for another provider.
  const toPlan =
    fields.provider === "codex-plan" &&
    current.provider !== "codex-plan" &&
    fields.model === undefined;
  const merged: Stored = heardSaved({
    ...current,
    ...fields,
    ...(toPlan ? { model: LIVE_AGENT_PLAN_DEFAULT_MODEL } : {}),
    ...(fields.provider !== undefined &&
    fields.provider !== current.provider &&
    !toPlan &&
    (fields.provider === "anthropic" || current.provider === "anthropic") &&
    fields.model === undefined
      ? { model: "" }
      : {}),
    mode: "act",
    version: current.version + 1,
  });
  // The recognizer on this Mac is saved as no choice at all: a build from before speech choices
  // refuses a settings file that names one, and would lose every other setting with it.
  const { speechBackend, ...onThisMac } = merged;
  const spoken: Stored = speechBackend === "apple" ? onThisMac : merged;
  // The default model, or any model beside another choice, is saved as none: a build from before
  // GPT-Live refuses a settings file that names one. Picking a model again is one click.
  const { liveModel, ...noModel } = spoken;
  const next: Stored =
    liveModel === undefined ||
    liveModel === LIVE_AGENT_LIVE_DEFAULT_MODEL ||
    spoken.speechBackend !== LIVE_AGENT_LIVE_VOICE_BACKEND
      ? noModel
      : spoken;
  const decided =
    followDefault !== null &&
    patch.decider === undefined &&
    // A sharing choice alone, also with the version it was read at, never moves the check.
    !(patch.share && Object.keys(patch).filter((key) => key !== "expectedVersion").length === 1)
      ? { ...next, decider: defaultDecider(next, followDefault.decisionsAllowed) }
      : next;
  const withUrl =
    decided.provider === "openai-compatible" ? decided : { ...decided, baseUrl: "" as const };
  const changed = CONSENT_FIELDS.some(
    (field) => consentValue(withUrl, field) !== consentValue(current, field),
  );
  const repriced = PRICE_FIELDS.some((field) => withUrl[field] !== current[field]);
  if (
    patch.apiKey &&
    (keyOrigin(withUrl) === null || !acceptsPlannerKey(withUrl.provider, patch.apiKey))
  )
    return null;
  if (
    [patch.decisionsApiKey, patch.speechApiKey].some(
      (key) => key && !acceptsPlannerKey("openai", key),
    )
  )
    return null;
  const direct = withUrl.provider === "anthropic";
  const directPrices = direct ? anthropicPrices(withUrl.model) : null;
  if (direct && (patch.baseUrl || (withUrl.model && !directPrices))) return null;
  const priced = direct
    ? { ...withUrl, prices: directPrices }
    : repriced && patch.prices === undefined
      ? { ...withUrl, prices: null }
      : withUrl;
  const { visionCheck: _check, ...unchecked } = priced;
  const checked = repriced ? unchecked : priced;
  // A change of the key that pays for speech is checked in `save`, which can read the keys.
  // Consent names what is shared. Another choice, even one agreed to before, is agreed to again.
  const reshared = !sameLiveAgentShare(checked.share, current.share);
  return (changed || reshared) && patch.consent === undefined
    ? { ...checked, consent: null }
    : checked;
}

/**
 * Whether GPT-Live voice may serve a turn for this config, before the key, consent and spend are
 * checked: the GPT-Live model to run, or why the turn falls back to the recognizer on this Mac.
 * Null: GPT-Live is not the choice (or not offered), so nothing about it applies. Pure; the voice
 * service asks it for every session it would open.
 */
export function liveVoiceChoice(
  config: Pick<LiveAgentConfig, "speechBackend" | "liveModel">,
  liveVoice: boolean,
  rules: TeamRulesState,
):
  | { readonly model: LiveAgentLiveModel }
  | { readonly fallback: Extract<LiveAgentVoiceFallbackReason, "not_built" | "team_rules"> }
  | null {
  if (config.speechBackend !== LIVE_AGENT_LIVE_VOICE_BACKEND) return null;
  if (speechBackendOf(config, false, false, liveVoice) !== LIVE_AGENT_LIVE_VOICE_BACKEND)
    return { fallback: "not_built" };
  const model = liveModelOf(config);
  // The team rule that turns GPT-Live off for the phone turns it off here too, and so does a
  // model list that leaves this model out.
  if (
    !teamRulesProviderAllowed(rules, LIVE_AGENT_LIVE_TEAM_RULE) ||
    !teamRulesModelAllowed(rules, model)
  )
    return { fallback: "team_rules" };
  return { model };
}

/**
 * Whether ChatGPT voice may serve a turn for this config, before consent and the Codex checks.
 * Null: it is not the choice, so nothing about it applies. It is GPT-Live family, so the team rule
 * `openaiLive` that turns GPT-Live off turns it off too.
 */
export function planVoiceChoice(
  config: Pick<LiveAgentConfig, "speechBackend">,
  planVoice: boolean,
  rules: TeamRulesState,
): {
  readonly fallback: Extract<LiveAgentPlanVoiceFallbackReason, "not_built" | "team_rules">;
} | null {
  if (config.speechBackend !== LIVE_AGENT_PLAN_VOICE_BACKEND) return null;
  if (speechBackendOf(config, false, false, false, planVoice) !== LIVE_AGENT_PLAN_VOICE_BACKEND)
    return { fallback: "not_built" };
  if (!teamRulesProviderAllowed(rules, LIVE_AGENT_LIVE_TEAM_RULE))
    return { fallback: "team_rules" };
  return null;
}

export class LiveAgentConfigStore extends Context.Service<
  LiveAgentConfigStore,
  {
    /** The redacted config: `hasKey` instead of the key. */
    readonly read: Effect.Effect<LiveAgentConfig>;
    readonly save: (
      patch: LiveAgentConfigPatch,
      context?: SaveContext,
    ) => Effect.Effect<LiveAgentConfig, LiveAgentConfigError>;
    /** A check of an unsaved address stays in memory until that address and model are saved. */
    readonly recordVision: (
      version: number,
      check: LiveAgentVisionCheck,
    ) => Effect.Effect<"active" | "draft" | "stale", LiveAgentConfigError>;
    /** The key bound to this config's provider and origin, or null. Only adapters read it. */
    readonly apiKey: (config: LiveAgentConfig) => Effect.Effect<Redacted.Redacted<string> | null>;
    /**
     * The OpenAI key for OpenAI Decisions: its own slot, else the planner's key when the planner
     * is OpenAI itself. Never another endpoint's key. Only the decision adapter reads it.
     */
    readonly decisionsKey: (
      config: LiveAgentConfig,
    ) => Effect.Effect<Redacted.Redacted<string> | null>;
    /**
     * The OpenAI key for speech (real-time transcription and GPT-Live voice): its own slot, else
     * the OpenAI key saved for the model (also once the model moved to a plan), else the one saved
     * for safety checks. Never another endpoint's key, and never the phone's voice key. Only the
     * speech secret route and the voice service read it.
     */
    readonly speechKey: (
      config: LiveAgentConfig,
    ) => Effect.Effect<Redacted.Redacted<string> | null>;
    /**
     * Whether the published consent covers ChatGPT voice for the Codex home Settings name now
     * (`codexHomeNow`, null for Codex's own default). A consent given for another home is cleared
     * here, which bumps the version and so ends every grant. False when ChatGPT voice is not the
     * saved choice or no consent binds a home.
     */
    readonly planVoiceConsent: (codexHomeNow: string | null) => Effect.Effect<boolean>;
  }
>()("specweave-studio/liveAgent/LiveAgentConfig/LiveAgentConfigStore") {}

const make = Effect.gen(function* () {
  const fs = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;
  const crypto = yield* Crypto.Crypto;
  const secrets = yield* ServerSecretStore.ServerSecretStore;
  const { stateDir } = yield* ServerConfig.ServerConfig;
  const file = path.join(stateDir, LIVE_AGENT_CONFIG_FILE);
  const lock = yield* Semaphore.make(1);
  const liveVoice = yield* LiveAgentLiveVoice;
  const planVoice = yield* LiveAgentPlanVoice;
  const homeFile = path.join(stateDir, LIVE_AGENT_PLAN_VOICE_CONSENT_FILE);
  let cached: Published | null = null;
  // Setup holds one unsaved choice per route, so probing a second route keeps the first.
  const drafts = new Map<ReturnType<typeof compatibleRouteId>, LiveAgentVisionCheck>();

  const load = Effect.gen(function* () {
    if (cached !== null) return cached;
    const text = yield* fs.readFileString(file).pipe(Effect.option);
    // A missing or damaged file reads as the default: off, and no key.
    const read = (Option.isSome(text) ? parsePublished(text.value) : null) ?? {
      stored: LIVE_AGENT_DEFAULT_CONFIG,
      refs: NO_KEYS,
      deciderChosen: false,
      modeChanged: false,
      speechAgreed: null,
    };
    const published = yield* agreedOnLoad(read);
    cached = published;
    return published;
  });

  /**
   * Consent for OpenAI speech covers the key that paid when it was given. A file written before
   * the payer was recorded keeps its consent only when that key would have paid then too (speech's
   * own key, or the model's while the model is OpenAI). A key that only pays from M3-06 on was
   * never named on the consent page, so that consent is asked for again once, with the key named.
   */
  const usesOpenAISpeechKey = (backend: LiveAgentConfig["speechBackend"]) =>
    backend === "openai-realtime" || backend === LIVE_AGENT_LIVE_VOICE_BACKEND;

  const agreedOnLoad = (read: Published) =>
    Effect.gen(function* () {
      if (!usesOpenAISpeechKey(read.stored.speechBackend) || read.stored.consent === null)
        return { ...read, speechAgreed: null };
      const payer = yield* speechPayer(read);
      const agreed =
        read.speechAgreed === undefined
          ? paidBefore(payer, read.stored.provider)
          : read.speechAgreed === payer;
      return agreed
        ? { ...read, speechAgreed: payer }
        : { ...read, stored: { ...read.stored, consent: null }, speechAgreed: null };
    });

  /**
   * The one key read: the record in the slot `ref` names, carrying `ref`'s id, saved for this
   * provider and origin. Anything else (no reference, an unreadable slot, another id, another
   * binding) is no key.
   */
  const keyIn = (
    kind: KeyKind,
    ref: KeyRef | null,
    config: Pick<LiveAgentConfig, "provider" | "baseUrl">,
  ) =>
    ref === null
      ? Effect.succeed(null)
      : secrets.get(keySlotName(kind, ref.slot)).pipe(
          Effect.map((bytes) => {
            if (Option.isNone(bytes)) return null;
            const bound = readBound(bytes.value);
            const origin = keyOrigin(config);
            return bound !== null &&
              bound.id === ref.id &&
              origin !== null &&
              bound.provider === config.provider &&
              bound.origin === origin &&
              acceptsPlannerKey(config.provider, bound.key)
              ? bound.key
              : null;
          }),
          Effect.orElseSucceed(() => null),
        );

  const OPENAI_ONLY = { provider: "openai", baseUrl: "" } as const;
  const planKey = (published: Published) => keyIn("api", published.refs.api, published.stored);
  const ownDecisionsKey = (published: Published) =>
    keyIn("decisions", published.refs.decisions, OPENAI_ONLY);
  const decisionsKeyFor = (published: Published) =>
    Effect.flatMap(ownDecisionsKey(published), (own) =>
      own !== null || published.stored.provider !== "openai"
        ? Effect.succeed(own)
        : planKey(published),
    );
  const ownSpeechKey = (published: Published) =>
    keyIn("speech", published.refs.speech, OPENAI_ONLY);
  /**
   * An OpenAI key saved for an earlier OpenAI model, kept on disk after the model moved to a plan
   * or another provider, bound to OpenAI's address. Null while the model is OpenAI itself (then it
   * is the model's key) and for a key saved for another endpoint, which is bound there.
   */
  const earlierOpenAIKey = (published: Published) =>
    published.stored.provider === "openai"
      ? Effect.succeed(null)
      : keyIn("api", published.refs.api, OPENAI_ONLY);
  /**
   * The key that pays for speech, and where it was saved (M3-06): speech's own key; the model's
   * key while the model is OpenAI; the key saved for safety checks; then an OpenAI key kept from
   * an earlier OpenAI model, which Settings shows as its own removable row. Every one is an
   * OpenAI API key bound to `OPENAI_ORIGIN`; a plan, Claude or compatible-server credential never
   * pays.
   */
  const speechKeyWithSource = (published: Published) =>
    Effect.gen(function* () {
      const own = yield* ownSpeechKey(published);
      if (own !== null) return { key: own, from: "speech" as const };
      if (published.stored.provider === "openai") {
        const model = yield* planKey(published);
        if (model !== null) return { key: model, from: "model" as const };
      }
      const decisions = yield* ownDecisionsKey(published);
      if (decisions !== null) return { key: decisions, from: "decisions" as const };
      const earlier = yield* earlierOpenAIKey(published);
      if (earlier !== null) return { key: earlier, from: "model" as const };
      return null;
    });
  /** Which saved record pays for speech: its kind and the id of that record. */
  const payerOf = (
    published: Published,
    found: { readonly from: "speech" | "model" | "decisions" },
  ) => `${found.from}:${published.refs[found.from === "model" ? "api" : found.from]?.id ?? ""}`;
  const speechPayer = (published: Published) =>
    Effect.map(speechKeyWithSource(published), (found) =>
      found === null ? null : payerOf(published, found),
    );
  /**
   * With OpenAI speech chosen, only the key consent was given for pays. A key that cannot be read
   * now never passes payment to the next one in line under the same agreement.
   */
  const speechKeyFor = (published: Published) =>
    Effect.map(speechKeyWithSource(published), (found) =>
      found === null ||
      (usesOpenAISpeechKey(published.stored.speechBackend) &&
        payerOf(published, found) !== published.speechAgreed)
        ? null
        : found.key,
    );

  const redact = (published: Published) =>
    Effect.gen(function* () {
      const key = yield* planKey(published);
      const decisions = yield* ownDecisionsKey(published);
      const speech = yield* speechKeyWithSource(published);
      const earlier = yield* earlierOpenAIKey(published);
      return {
        ...published.stored,
        hasKey: key !== null,
        hasDecisionsKey: decisions !== null,
        hasSpeechKey: speech?.from === "speech",
        // Sent only to a client that asks for them (`withKeySources`): an older desktop's parser
        // refuses a config with fields it does not know.
        ...(speech !== null ? { speechKeyFrom: speech.from } : {}),
        ...(earlier !== null ? { hasEarlierOpenAIKey: true } : {}),
        ...(published.modeChanged ? { modeChanged: true } : {}),
      } satisfies LiveAgentConfig;
    });

  /** Writes `value` as JSON to a private temporary file of its own, then moves it into place. */
  const writePrivate = (target: string, value: unknown) =>
    Effect.gen(function* () {
      yield* fs.makeDirectory(stateDir, { recursive: true, mode: 0o700 });
      const temp = `${target}.${yield* crypto.randomUUIDv4}.tmp`;
      yield* Effect.scoped(
        Effect.gen(function* () {
          const handle = yield* fs.open(temp, { flag: "wx", mode: 0o600 });
          yield* handle.writeAll(encode(value));
          yield* handle.sync;
        }),
      );
      yield* fs.chmod(temp, 0o600);
      yield* fs
        .rename(temp, target)
        .pipe(Effect.tapError(() => fs.remove(temp).pipe(Effect.ignore)));
    });

  const persist = (published: Published) =>
    writePrivate(file, {
      ...published.stored,
      keyRefs:
        typeof published.speechAgreed === "string"
          ? { ...published.refs, speechAgreed: published.speechAgreed }
          : published.refs,
      speechDefault: SPEECH_DEFAULT,
      deciderChosen: published.deciderChosen,
    });

  const planVoiceConsent = (codexHomeNow: string | null) =>
    lock
      .withPermits(1)(
        Effect.gen(function* () {
          const current = yield* load;
          if (current.stored.speechBackend !== LIVE_AGENT_PLAN_VOICE_BACKEND) return false;
          const text = yield* fs.readFileString(homeFile).pipe(Effect.option);
          const record = Option.isSome(text) ? readJson(text.value) : null;
          const state = planVoiceHomeState(record, current.stored.consent, codexHomeNow);
          if (state === "holds") return true;
          if (state === "none" && current.stored.consent === null) return false;
          // Another Codex home or a missing home binding means consent no longer holds: clear it so
          // Settings asks again instead of staying stuck on consent_required.
          const published: Published = {
            ...current,
            stored: { ...current.stored, consent: null, version: current.stored.version + 1 },
          };
          const saved = yield* persist(published).pipe(Effect.result);
          if (Result.isSuccess(saved)) cached = published;
          yield* fs.remove(homeFile).pipe(Effect.ignore);
          return false;
        }),
      )
      .pipe(Effect.uninterruptible);

  const recordVision = (version: number, check: LiveAgentVisionCheck) =>
    lock
      .withPermits(1)(
        Effect.gen(function* () {
          const current = yield* load;
          if (current.stored.version !== version) return "stale" as const;
          if (!visionCheckFor({ ...current.stored, visionCheck: check })) {
            // Trying a different server must not erase a failure of the active planner or change
            // its grant, keys, consent or recipient. Do not write drafts to the settings file.
            drafts.set(compatibleRouteId(check.baseUrl), check);
            return "draft" as const;
          }
          const published = {
            ...current,
            stored: {
              ...current.stored,
              version: check.ok ? version : version + 1,
              visionCheck: check,
            },
          };
          yield* persist(published).pipe(
            Effect.mapError((cause) => new LiveAgentConfigError({ reason: "persist", cause })),
          );
          cached = published;
          return "active" as const;
        }),
      )
      .pipe(Effect.uninterruptible);

  const otherSlot = (ref: KeyRef | null): KeySlot => (ref?.slot === "a" ? "b" : "a");
  /** Best effort: a slot left behind is named by no published file, so it is never read. */
  const clear = (name: string) => secrets.remove(name).pipe(Effect.ignore);

  const save = (patch: LiveAgentConfigPatch, context: SaveContext = {}) =>
    lock
      .withPermits(1)(
        Effect.gen(function* () {
          const current = yield* load;
          const next = applyPatch(
            current.stored,
            patch,
            current.deciderChosen ? null : { decisionsAllowed: context.decisionsAllowed === true },
            liveVoice,
            planVoice,
          );
          if (next === null) return yield* new LiveAgentConfigError({ reason: "invalid" });
          // A setup draft can disappear on restart or be replaced by another check. Check the
          // precondition under the same lock as publication, before even staging a new secret.
          const route = compatibleRouteId(next.baseUrl);
          const draft = drafts.get(route);
          const checked = draft && visionCheckFor({ ...next, visionCheck: draft });
          if (patch.requireVision && !(checked ?? visionCheckFor(next))?.ok)
            return yield* new LiveAgentConfigError({ reason: "invalid" });
          const writes: Array<{ readonly kind: KeyKind; readonly value: string }> = [];
          if (patch.apiKey !== undefined) writes.push({ kind: "api", value: patch.apiKey });
          if (patch.decisionsApiKey !== undefined)
            writes.push({ kind: "decisions", value: patch.decisionsApiKey });
          if (patch.speechApiKey !== undefined)
            writes.push({ kind: "speech", value: patch.speechApiKey });
          let refs: KeyRefs = current.refs;
          /** Slots written for this save, cleared again when it is not published. */
          const staged: string[] = [];
          const failed = (cause: unknown) =>
            Effect.andThen(
              Effect.forEach(staged, clear, { discard: true }),
              new LiveAgentConfigError({ reason: "persist", cause }),
            );
          for (const { kind, value } of writes) {
            if (value === "") {
              refs = { ...refs, [kind]: null };
              continue;
            }
            // Never the slot the published file names: it stays valid until publication.
            const ref: KeyRef = {
              slot: otherSlot(current.refs[kind]),
              id: yield* crypto.randomUUIDv4.pipe(Effect.orDie),
            };
            const bound =
              kind === "api"
                ? { provider: next.provider, origin: keyOrigin(next), key: value, id: ref.id }
                : { provider: "openai", origin: OPENAI_ORIGIN, key: value, id: ref.id };
            const name = keySlotName(kind, ref.slot);
            staged.push(name);
            yield* secrets.set(name, encode(bound)).pipe(Effect.catch((cause) => failed(cause)));
            refs = { ...refs, [kind]: ref };
          }
          // Consent for OpenAI speech covers the key that paid when it was given (M3-06). Any
          // saved OpenAI key can pay, so the payer is compared, not the keys the patch names:
          // another payer under the agreement made for the one before asks again.
          const payer =
            usesOpenAISpeechKey(next.speechBackend) && next.consent !== null
              ? yield* speechPayer({ ...current, stored: next, refs })
              : null;
          // New consent covers the payer the client named; a client that was not shown the
          // payer (an older desktop) agrees only to a key that paid on 1.3.8 too.
          const kept =
            !usesOpenAISpeechKey(next.speechBackend) ||
            next.consent === null ||
            (patch.consent !== undefined
              ? context.keySources === true || paidBefore(payer, next.provider)
              : payer === current.speechAgreed);
          const agreed = kept ? next : { ...next, consent: null };
          const speechAgreed = kept && agreed.consent !== null ? payer : null;
          const published: Published = {
            stored: checked ? { ...agreed, visionCheck: checked } : agreed,
            refs,
            deciderChosen: current.deciderChosen || patch.decider !== undefined,
            // A saved change came from the settings page, where the note was shown.
            modeChanged: false,
            speechAgreed,
          };
          yield* persist(published).pipe(Effect.catch((cause) => failed(cause)));
          cached = published;
          if (checked) drafts.delete(route);
          // Published: the slots the file no longer names are cleared.
          for (const { kind } of writes)
            for (const slot of ["a", "b"] as const)
              if (refs[kind]?.slot !== slot) yield* clear(keySlotName(kind, slot));
          // A consent given on ChatGPT voice is bound to the Codex home named now. A save that
          // cannot bind it leaves no record, so that consent covers nothing.
          const given = published.stored.consent;
          if (
            given !== null &&
            patch.consent !== undefined &&
            published.stored.speechBackend === LIVE_AGENT_PLAN_VOICE_BACKEND
          ) {
            yield* fs.remove(homeFile).pipe(Effect.ignore);
            if (context.codexHome !== undefined)
              yield* writePrivate(homeFile, {
                consent: given,
                codexHome: context.codexHome,
              } satisfies PlanVoiceHome).pipe(
                Effect.catch(() => fs.remove(homeFile).pipe(Effect.ignore)),
              );
          }
          return yield* redact(published);
        }),
      )
      .pipe(Effect.uninterruptible);

  /** The key for `config` only while it is the published version. */
  const published = (
    config: LiveAgentConfig,
    read: (published: Published) => Effect.Effect<string | null>,
  ) =>
    lock.withPermits(1)(
      Effect.gen(function* () {
        const current = yield* load;
        if (
          current.stored.version !== config.version ||
          current.stored.provider !== config.provider ||
          current.stored.baseUrl !== config.baseUrl ||
          current.stored.model !== config.model
        )
          return null;
        const key = yield* read(current);
        return key === null ? null : Redacted.make(key);
      }),
    );

  return LiveAgentConfigStore.of({
    read: lock.withPermits(1)(Effect.flatMap(load, redact)),
    save,
    recordVision,
    // The key of the published config itself, so the provider, origin and version agree.
    apiKey: (config) => published(config, planKey),
    decisionsKey: (config) => published(config, decisionsKeyFor),
    speechKey: (config) => published(config, speechKeyFor),
    planVoiceConsent,
  });
});

export const layer = Layer.effect(LiveAgentConfigStore, make);
