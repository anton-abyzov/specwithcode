import { describe, expect, it } from "vite-plus/test";

import {
  LIVE_AGENT_PLAN_TESTED_CODEX,
  LIVE_AGENT_VOICE_TESTED_CODEX,
  voiceCodexTested,
} from "./planStatus.ts";
import {
  consentCovers,
  LIVE_AGENT_CONSENT_VERSION,
  LIVE_AGENT_DEFAULT_CONFIG,
  LIVE_AGENT_LIVE_AUDIO_RECIPIENT,
  LIVE_AGENT_PLAN_VOICE,
  LIVE_AGENT_PLAN_VOICE_AUDIO_RECIPIENT,
  LIVE_AGENT_SHARE_SCREEN,
  speechAudioRecipients,
  speechBackendOf,
  speechChoiceOffered,
  type LiveAgentConfig,
} from "./protocol.ts";
import {
  encodePlanVoiceChunk,
  LIVE_AGENT_PLAN_VOICE_END_REASONS,
  LIVE_AGENT_PLAN_VOICE_FALLBACK_REASONS,
  LIVE_AGENT_PLAN_VOICE_MAX_SDP,
  parsePlanVoiceChunk,
  parsePlanVoiceOpen,
  parsePlanVoiceSend,
  reportedVoiceModel,
} from "./voiceSession.ts";

const SDP =
  "v=0\r\no=- 1 2 IN IP4 127.0.0.1\r\ns=-\r\nt=0 0\r\nm=audio 9 UDP/TLS/RTP/SAVPF 111\r\n";
const onPlan = { ...LIVE_AGENT_DEFAULT_CONFIG, speechBackend: "chatgpt-voice" } as LiveAgentConfig;
const consent = (audio: string[]) =>
  ({
    ...onPlan,
    consent: {
      recipients: ["OpenAI", ...audio],
      version: LIVE_AGENT_CONSENT_VERSION,
      share: LIVE_AGENT_SHARE_SCREEN,
      audio,
    },
  }) as LiveAgentConfig;

describe("ChatGPT voice contract (1953, route B)", () => {
  it("runs only on the Codex releases it was tested on, apart from the planner's list", () => {
    expect(LIVE_AGENT_VOICE_TESTED_CODEX).toEqual(["0.177.3"]);
    expect(voiceCodexTested("0.177.3")).toBe(true);
    for (const version of ["0.177.4", "0.178.0", "0.179.0", "0.177.3-alpha.1", "0.177", ""])
      expect(voiceCodexTested(version)).toBe(false);
    // The planner still runs on its own list.
    expect(LIVE_AGENT_PLAN_TESTED_CODEX).toContain("0.178.0");
  });

  it("is enabled in committed code, and reads as Apple while its switch is off", () => {
    expect(LIVE_AGENT_PLAN_VOICE).toBe(true);
    expect(speechBackendOf(onPlan)).toBe("chatgpt-voice");
    expect(speechBackendOf(onPlan, true, true, true, false)).toBe("apple");
    expect(speechBackendOf(onPlan, true, false, true, true)).toBe("chatgpt-voice");
    expect(speechBackendOf(LIVE_AGENT_DEFAULT_CONFIG, true, false, true, true)).toBe("apple");
    expect(
      speechChoiceOffered("chatgpt-voice", { cloud: true, local: true, live: true, plan: false }),
    ).toBe(false);
    expect(
      speechChoiceOffered("chatgpt-voice", { cloud: false, local: false, live: false, plan: true }),
    ).toBe(true);
  });

  it("names its own audio recipient, which no older consent covers", () => {
    expect(speechAudioRecipients(onPlan, true, true, false)).toEqual([]);
    const audio = speechAudioRecipients(onPlan, true, false, true);
    expect(audio).toEqual([LIVE_AGENT_PLAN_VOICE_AUDIO_RECIPIENT]);
    const recipients = ["OpenAI", LIVE_AGENT_PLAN_VOICE_AUDIO_RECIPIENT];
    expect(consentCovers(consent(["OpenAI"]), recipients, audio)).toBe(false);
    expect(consentCovers(consent([LIVE_AGENT_LIVE_AUDIO_RECIPIENT]), recipients, audio)).toBe(
      false,
    );
    expect(consentCovers(consent([LIVE_AGENT_PLAN_VOICE_AUDIO_RECIPIENT]), recipients, audio)).toBe(
      true,
    );
  });

  it("takes an offer and the session's own lines only in their exact shape", () => {
    expect(parsePlanVoiceOpen({ session: "hands-1", sdp: SDP })).toEqual({
      session: "hands-1",
      sdp: SDP,
    });
    expect(parsePlanVoiceOpen({ session: "hands-1", sdp: "o=-" })).toBeNull();
    expect(parsePlanVoiceOpen({ session: "hands-1", sdp: `${SDP}\u0000` })).toBeNull();
    expect(
      parsePlanVoiceOpen({
        session: "hands-1",
        sdp: SDP.padEnd(LIVE_AGENT_PLAN_VOICE_MAX_SDP + 1),
      }),
    ).toBeNull();
    expect(parsePlanVoiceOpen({ session: "hands-1", sdp: SDP, model: "x" })).toBeNull();

    const chunks = [
      { t: "answer", voice: "v1", sdp: SDP },
      { t: "transcript", utterance: 1, revision: 2, text: "open main dot py", final: true },
      { t: "line", line: 1, on: true },
      { t: "fallback", reason: "untested_version" },
      { t: "end", reason: "limit" },
    ] as const;
    for (const chunk of chunks) {
      const line = encodePlanVoiceChunk(chunk);
      expect(line?.endsWith("\n")).toBe(true);
      expect(parsePlanVoiceChunk(line!.trimEnd())).toEqual(chunk);
    }
    expect(encodePlanVoiceChunk({ t: "fallback", reason: "api_key" } as never)).toBeNull();
    // Every reason a person can see, and none that names a key or a fallback to one.
    for (const reason of LIVE_AGENT_PLAN_VOICE_FALLBACK_REASONS)
      expect(parsePlanVoiceChunk(JSON.stringify({ t: "fallback", reason }))).not.toBeNull();
    expect(LIVE_AGENT_PLAN_VOICE_FALLBACK_REASONS.join(" ")).not.toMatch(/key/);
    for (const reason of LIVE_AGENT_PLAN_VOICE_END_REASONS)
      expect(parsePlanVoiceChunk(JSON.stringify({ t: "end", reason }))).not.toBeNull();
    expect(parsePlanVoiceChunk('{"t":"answer","voice":"v1"}')).toBeNull();

    const base = { session: "hands-1", voice: "v1" };
    expect(
      parsePlanVoiceSend({ ...base, m: "utterance", utterance: 1, open: true }),
    ).not.toBeNull();
    expect(parsePlanVoiceSend({ ...base, m: "say", utterance: 1, text: "Done." })).not.toBeNull();
    expect(parsePlanVoiceSend({ ...base, m: "say", utterance: 1, text: "  " })).toBeNull();
    expect(parsePlanVoiceSend({ ...base, m: "interrupt" })).not.toBeNull();
    expect(parsePlanVoiceSend({ ...base, m: "close", extra: 1 })).toBeNull();
    expect(parsePlanVoiceSend({ ...base, m: "audio", seq: 1, pcm: "AAAA" })).toBeNull();
  });

  it("shows a model version only when the session names a GPT-Live one", () => {
    expect(reportedVoiceModel("gpt-live-1.1-codex")).toBe("gpt-live-1.1-codex");
    expect(reportedVoiceModel("gpt-live-2")).toBe("gpt-live-2");
    for (const value of [undefined, null, "", "gpt-4o-realtime", "gpt-live-1.1 fast", 3])
      expect(reportedVoiceModel(value)).toBeNull();
    expect(reportedVoiceModel(`gpt-live-1.${"1".repeat(40)}`)).toBeNull();
  });
});

describe("the ChatGPT voice check wire", () => {
  it("reads a failed step only on a failed check, and nothing extra", async () => {
    const { parsePlanVoiceCheck } = await import("./voiceSession.ts");
    const base = { state: "failed", version: "0.177.3", checkedAtMs: 1 };
    expect(parsePlanVoiceCheck(base)).toEqual(base);
    expect(parsePlanVoiceCheck({ ...base, failure: "not_heard" })).toEqual({
      ...base,
      failure: "not_heard",
    });
    expect(parsePlanVoiceCheck({ ...base, failure: "Codex said no" })).toBeNull();
    expect(parsePlanVoiceCheck({ ...base, state: "passed", failure: "stop" })).toBeNull();
    expect(parsePlanVoiceCheck({ ...base, extra: 1 })).toBeNull();
  });

  it("hears the check's sentence however the words are written, and nothing else", async () => {
    const { planVoiceCheckHeard, LIVE_AGENT_PLAN_VOICE_CHECK_SENTENCE } =
      await import("./voiceSession.ts");
    expect(planVoiceCheckHeard(LIVE_AGENT_PLAN_VOICE_CHECK_SENTENCE)).toBe(true);
    expect(planVoiceCheckHeard("open main.py in VS Code")).toBe(true);
    expect(planVoiceCheckHeard("Open main py in VS code.")).toBe(true);
    expect(planVoiceCheckHeard("Opening main dot py in VS Code.")).toBe(false);
    expect(planVoiceCheckHeard("Open the domain dot py file")).toBe(false);
    expect(planVoiceCheckHeard("")).toBe(false);
  });

  it("carries only steps, an SDP answer and a parsed result", async () => {
    const { encodePlanVoiceCheckChunk, parsePlanVoiceCheckChunk, parsePlanVoiceCheckOpen } =
      await import("./voiceSession.ts");
    const result = {
      t: "result",
      check: { state: "passed", version: "0.177.3", checkedAtMs: 2 },
    } as const;
    expect(parsePlanVoiceCheckChunk(encodePlanVoiceCheckChunk(result)!.trim())).toEqual(result);
    expect(encodePlanVoiceCheckChunk({ t: "step", step: "listening" })).toBe(
      '{"t":"step","step":"listening"}\n',
    );
    expect(parsePlanVoiceCheckChunk('{"t":"step","step":"acting"}')).toBeNull();
    expect(parsePlanVoiceCheckChunk('{"t":"answer","sdp":"not sdp"}')).toBeNull();
    expect(parsePlanVoiceCheckChunk('{"t":"transcript","text":"open main dot py"}')).toBeNull();
    expect(parsePlanVoiceCheckOpen({ sdp: "v=0\r\ns=-\r\n" })).not.toBeNull();
    expect(parsePlanVoiceCheckOpen({ sdp: "v=0\r\n", session: "x" })).toBeNull();
  });
});
