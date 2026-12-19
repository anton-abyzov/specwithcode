import {
  LIVE_AGENT_CONSENT_VERSION,
  LIVE_AGENT_DEFAULT_CONFIG,
  LIVE_AGENT_LIVE_AUDIO_RECIPIENT,
  LIVE_AGENT_SHARE_SCREEN,
} from "@specweave-studio/shared/liveAgent/protocol";
import { TEAM_RULES_NONE, type TeamRulesState } from "@specweave-studio/shared/teamRules";
import { describe, expect, it } from "vite-plus/test";

import { applyPatch, liveVoiceChoice } from "./LiveAgentConfig.ts";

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

  it("asks again when the paying key changes, and keeps consent when only the model changes", () => {
    expect(applyPatch(onLive, { speechApiKey: SPEECH_KEY }, null, true)?.consent).toBeNull();
    expect(
      applyPatch({ ...onLive, provider: "openai" }, { apiKey: SPEECH_KEY }, null, true)?.consent,
    ).toBeNull();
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
