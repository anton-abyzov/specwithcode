import * as NodeServices from "@effect/platform-node/NodeServices";
import { it as effectIt } from "@effect/vitest";
import {
  LIVE_AGENT_CONSENT_VERSION,
  LIVE_AGENT_DEFAULT_CONFIG,
  LIVE_AGENT_LIVE_AUDIO_RECIPIENT,
  LIVE_AGENT_PLAN_VOICE_AUDIO_RECIPIENT,
  LIVE_AGENT_SHARE_SCREEN,
} from "@specweave-studio/shared/liveAgent/protocol";
import { TEAM_RULES_NONE, type TeamRulesState } from "@specweave-studio/shared/teamRules";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import { describe, expect, it } from "vite-plus/test";

import * as ServerSecretStore from "../auth/ServerSecretStore.ts";
import * as ServerConfig from "../config.ts";
import {
  applyPatch,
  layer as configLayer,
  LiveAgentConfigStore,
  liveVoiceChoice,
  planVoiceChoice,
  planVoiceHomeState,
} from "./LiveAgentConfig.ts";
import { LiveAgentPlanVoice } from "./LiveAgentPlanVoice.ts";

const SPEECH_KEY = "sk-test-SYNTHETIC-gpt-live-speech";
const { hasKey: _k, hasDecisionsKey: _d, ...base } = LIVE_AGENT_DEFAULT_CONFIG;
const agreed = {
  recipients: ["OpenAI", LIVE_AGENT_LIVE_AUDIO_RECIPIENT],
  version: LIVE_AGENT_CONSENT_VERSION,
  share: LIVE_AGENT_SHARE_SCREEN,
  audio: [LIVE_AGENT_LIVE_AUDIO_RECIPIENT],
};
/** GPT-Live chosen and agreed to, with the switch on. */
const onLive = { ...base, speechBackend: "openai-live", consent: agreed };
const rules = (ai: Record<string, unknown>) =>
  ({
    status: "active",
    rules: { ai },
    fingerprint: "f",
    warnings: [],
  }) as unknown as TeamRulesState;

describe("Show what Persi Jarvis heard (1953)", () => {
  it("is a display setting: it keeps the version and consent, and is saved only when off", () => {
    const saved = { ...onLive, version: 4 };
    const off = applyPatch(saved, { showHeard: false }, null, true);
    expect(off).toEqual({ ...saved, showHeard: false });
    // On is the default and is saved as nothing, so an older build still reads the file.
    const on = applyPatch(off!, { showHeard: true }, null, true);
    expect(on).toEqual(saved);
    expect(on).not.toHaveProperty("showHeard");
    // Beside another change it is kept, off, and that change alone moves the version.
    const both = applyPatch(saved, { showHeard: false, speak: true }, null, true);
    expect(both).toMatchObject({ showHeard: false, speak: true, version: 5, consent: agreed });
  });
});

describe("GPT-Live voice in the Persi Jarvis settings (1953)", () => {
  it("cannot be saved while its switch is off, and choosing it asks for consent again", () => {
    const transcribing = { ...base, speechBackend: "openai-realtime", consent: agreed };
    expect(applyPatch(transcribing, { speechBackend: "openai-live" }, null, false)).toBeNull();
    expect(applyPatch(onLive, { liveModel: "gpt-live-1.1" }, null, false)).toBeNull();
    expect(applyPatch(transcribing, { speechBackend: "openai-live" }, null, true)).toMatchObject({
      speechBackend: "openai-live",
      consent: null,
    });
  });

  it("keeps consent in applyPatch when only the GPT-Live model changes (paying key changes are checked in save)", () => {
    const older = applyPatch(onLive, { liveModel: "gpt-live-1.1" }, null, true);
    expect(older).toMatchObject({ liveModel: "gpt-live-1.1", consent: agreed });
    expect(applyPatch(older!, { liveModel: "gpt-live-1.2" }, null, true)?.consent).toEqual(agreed);
  });

  it("saves the default model, or a model beside another choice, as none", () => {
    // An older build refuses a settings file that names a model, and would lose every setting.
    expect(applyPatch(onLive, { liveModel: "gpt-live-1.2" }, null, true)).not.toHaveProperty(
      "liveModel",
    );
    const older = applyPatch(onLive, { liveModel: "gpt-live-1.1" }, null, true)!;
    expect(
      applyPatch(older, { speechBackend: "apple", consent: null }, null, true),
    ).not.toHaveProperty("liveModel");
  });

  it("serves a turn only when chosen, offered and allowed by the team rules", () => {
    expect(liveVoiceChoice(base, true, TEAM_RULES_NONE)).toBeNull();
    expect(liveVoiceChoice(onLive, false, TEAM_RULES_NONE)).toEqual({ fallback: "not_built" });
    expect(liveVoiceChoice(onLive, true, TEAM_RULES_NONE)).toEqual({ model: "gpt-live-1.2" });
    expect(
      liveVoiceChoice({ ...onLive, liveModel: "gpt-live-1.1" }, true, TEAM_RULES_NONE),
    ).toEqual({ model: "gpt-live-1.1" });
    // The rule that turns GPT-Live off for the phone turns it off here.
    expect(liveVoiceChoice(onLive, true, rules({ providers: ["openai", "codex"] }))).toEqual({
      fallback: "team_rules",
    });
    expect(liveVoiceChoice(onLive, true, rules({ providers: ["openaiLive"] }))).toEqual({
      model: "gpt-live-1.2",
    });
    expect(liveVoiceChoice(onLive, true, rules({ models: ["gpt-live-1.1"] }))).toEqual({
      fallback: "team_rules",
    });
  });
});

describe("ChatGPT voice in the Persi Jarvis settings (1953, route B)", () => {
  const voiceAgreed = {
    recipients: ["OpenAI", LIVE_AGENT_PLAN_VOICE_AUDIO_RECIPIENT],
    version: LIVE_AGENT_CONSENT_VERSION,
    share: LIVE_AGENT_SHARE_SCREEN,
    audio: [LIVE_AGENT_PLAN_VOICE_AUDIO_RECIPIENT],
  };
  const onPlan = { ...base, speechBackend: "chatgpt-voice", consent: voiceAgreed };

  it("cannot be saved while its own switch is off, and choosing it asks for consent again", () => {
    const live = { ...base, speechBackend: "openai-live", consent: agreed };
    // The GPT-Live switch does not turn it on when its own switch is off.
    expect(applyPatch(live, { speechBackend: "chatgpt-voice" }, null, true, false)).toBeNull();
    expect(applyPatch(live, { speechBackend: "chatgpt-voice" }, null, false, false)).toBeNull();
    expect(applyPatch(live, { speechBackend: "chatgpt-voice" }, null, false, true)).toMatchObject({
      speechBackend: "chatgpt-voice",
      consent: null,
    });
    // Leaving it asks again too.
    expect(applyPatch(onPlan, { speechBackend: "apple" }, null, false, true)?.consent).toBeNull();
  });

  it("binds a consent to the Codex home it was given for", () => {
    const record = { consent: voiceAgreed, codexHome: "/Users/me/.codex-work" };
    expect(planVoiceHomeState(record, voiceAgreed, "/Users/me/.codex-work")).toBe("holds");
    expect(planVoiceHomeState(record, voiceAgreed, null)).toBe("moved");
    expect(planVoiceHomeState({ ...record, codexHome: null }, voiceAgreed, null)).toBe("holds");
    // A record for another consent, a damaged one, or none binds nothing.
    expect(planVoiceHomeState(record, agreed, "/Users/me/.codex-work")).toBe("none");
    expect(planVoiceHomeState({ consent: voiceAgreed, codexHome: 3 }, voiceAgreed, null)).toBe(
      "none",
    );
    expect(planVoiceHomeState(null, voiceAgreed, null)).toBe("none");
    expect(planVoiceHomeState(record, null, "/Users/me/.codex-work")).toBe("none");
  });

  it("serves a turn only when chosen and offered, and the GPT-Live team rule turns it off", () => {
    expect(planVoiceChoice(base, true, TEAM_RULES_NONE)).toBeNull();
    expect(planVoiceChoice(onPlan, false, TEAM_RULES_NONE)).toEqual({ fallback: "not_built" });
    expect(planVoiceChoice(onPlan, true, TEAM_RULES_NONE)).toBeNull();
    expect(planVoiceChoice(onPlan, true, rules({ providers: ["openai", "codex"] }))).toEqual({
      fallback: "team_rules",
    });
    expect(planVoiceChoice(onPlan, true, rules({ providers: ["openaiLive"] }))).toBeNull();
  });

  const store = configLayer.pipe(
    Layer.provide(Layer.succeed(LiveAgentPlanVoice, true)),
    Layer.provideMerge(ServerSecretStore.layer),
    Layer.provideMerge(ServerConfig.layerTest(process.cwd(), { prefix: "persi-plan-voice-" })),
    Layer.provideMerge(NodeServices.layer),
  );

  effectIt.effect("clears the consent once the Codex home moves", () =>
    Effect.gen(function* () {
      const configs = yield* LiveAgentConfigStore;
      const chosen = yield* configs.save({ speechBackend: "chatgpt-voice" });
      expect(chosen.consent).toBeNull();
      expect(yield* configs.planVoiceConsent(null)).toBe(false);
      // A consent saved without a home binds nothing.
      yield* configs.save({ consent: voiceAgreed });
      expect(yield* configs.planVoiceConsent(null)).toBe(false);
      const given = yield* configs.save({ consent: voiceAgreed }, { codexHome: "/scratch/a" });
      expect(yield* configs.planVoiceConsent("/scratch/a")).toBe(true);
      expect((yield* configs.read).version).toBe(given.version);
      // Another home may be another account: the consent is gone and grants end.
      expect(yield* configs.planVoiceConsent("/scratch/b")).toBe(false);
      const after = yield* configs.read;
      expect(after.consent).toBeNull();
      expect(after.version).toBe(given.version + 1);
      expect(yield* configs.planVoiceConsent("/scratch/a")).toBe(false);
    }).pipe(Effect.provide(store)),
  );
});
