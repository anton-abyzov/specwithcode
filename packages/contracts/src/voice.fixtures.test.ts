/**
 * The voice wire fixtures (1690 D-08): one JSON file per message, exactly as
 * it travels between the phone and the machine. The phone's tests decode the
 * same files, so a change on either side breaks a test on both.
 */
import { describe, expect, it } from "@effect/vitest";
import * as Schema from "effect/Schema";

import {
  VoiceAskInput,
  VoiceAskResult,
  VoiceConverseError,
  VoiceLiveDownlink,
  VoiceLiveEndInput,
  VoiceLiveEndResult,
  VoiceLiveSendInput,
  VoiceLiveSendResult,
  VoiceLiveStartInput,
  VoiceLiveStartResult,
  VoiceLiveStreamInput,
  VoiceLiveUplink,
  VoiceReplyInput,
  VoiceReplyResult,
  VoiceStatus,
} from "./voice.ts";
import {
  VoiceTranscribeError,
  VoiceTranscribeInput,
  VoiceTranscribeResult,
} from "./desktopVoice.ts";
import askRequest from "./voice.fixtures/ask.request.json" with { type: "json" };
import askResult from "./voice.fixtures/ask.result.json" with { type: "json" };
import downlinkAudio from "./voice.fixtures/downlink.audio.json" with { type: "json" };
import downlinkEnded from "./voice.fixtures/downlink.ended.json" with { type: "json" };
import downlinkEndedLockedPhoneOff from "./voice.fixtures/downlink.ended.locked-phone-off.json" with { type: "json" };
import downlinkEndedSpendLimit from "./voice.fixtures/downlink.ended.spend-limit.json" with { type: "json" };
import downlinkHeard from "./voice.fixtures/downlink.heard.json" with { type: "json" };
import downlinkSpeechStarted from "./voice.fixtures/downlink.speech-started.json" with { type: "json" };
import downlinkVoice from "./voice.fixtures/downlink.voice.json" with { type: "json" };
import liveEndRequest from "./voice.fixtures/live-end.request.json" with { type: "json" };
import liveEndResult from "./voice.fixtures/live-end.result.json" with { type: "json" };
import liveEndResultLockedPhoneOff from "./voice.fixtures/live-end.result.locked-phone-off.json" with { type: "json" };
import liveSendRequest from "./voice.fixtures/live-send.request.json" with { type: "json" };
import liveSendResult from "./voice.fixtures/live-send.result.json" with { type: "json" };
import liveStartErrorMonthlyCap from "./voice.fixtures/live-start.error.monthly-cap.json" with { type: "json" };
import liveStartErrorNoLiveKey from "./voice.fixtures/live-start.error.no-live-key.json" with { type: "json" };
import liveStartRequest from "./voice.fixtures/live-start.request.json" with { type: "json" };
import liveStartResult from "./voice.fixtures/live-start.result.json" with { type: "json" };
import liveStartRequestVoice from "./voice.fixtures/live-start.request.voice.json" with { type: "json" };
import liveStartResultVoice from "./voice.fixtures/live-start.result.voice.json" with { type: "json" };
import liveStreamRequest from "./voice.fixtures/live-stream.request.json" with { type: "json" };
import replyRequest from "./voice.fixtures/reply.request.json" with { type: "json" };
import replyResult from "./voice.fixtures/reply.result.json" with { type: "json" };
import statusResult from "./voice.fixtures/status.result.json" with { type: "json" };
import statusResultVoices from "./voice.fixtures/status.result.voices.json" with { type: "json" };
import statusResultTranscribe from "./voice.fixtures/status.result.transcribe.json" with { type: "json" };
import transcribeErrorUnavailable from "./voice.fixtures/transcribe.error.unavailable.json" with { type: "json" };
import transcribeRequest from "./voice.fixtures/transcribe.request.json" with { type: "json" };
import transcribeResult from "./voice.fixtures/transcribe.result.json" with { type: "json" };
import uplinkAudio from "./voice.fixtures/uplink.audio.json" with { type: "json" };
import uplinkClose from "./voice.fixtures/uplink.close.json" with { type: "json" };
import uplinkInterrupt from "./voice.fixtures/uplink.interrupt.json" with { type: "json" };

const fixtures: ReadonlyArray<readonly [string, Schema.Top, unknown]> = [
  ["ask.request.json", VoiceAskInput, askRequest],
  ["ask.result.json", VoiceAskResult, askResult],
  ["downlink.audio.json", VoiceLiveDownlink, downlinkAudio],
  ["downlink.ended.json", VoiceLiveDownlink, downlinkEnded],
  ["downlink.ended.locked-phone-off.json", VoiceLiveDownlink, downlinkEndedLockedPhoneOff],
  ["downlink.ended.spend-limit.json", VoiceLiveDownlink, downlinkEndedSpendLimit],
  ["downlink.heard.json", VoiceLiveDownlink, downlinkHeard],
  ["downlink.speech-started.json", VoiceLiveDownlink, downlinkSpeechStarted],
  ["downlink.voice.json", VoiceLiveDownlink, downlinkVoice],
  ["live-end.request.json", VoiceLiveEndInput, liveEndRequest],
  ["live-end.result.json", VoiceLiveEndResult, liveEndResult],
  ["live-end.result.locked-phone-off.json", VoiceLiveEndResult, liveEndResultLockedPhoneOff],
  ["live-send.request.json", VoiceLiveSendInput, liveSendRequest],
  ["live-send.result.json", VoiceLiveSendResult, liveSendResult],
  ["live-start.error.monthly-cap.json", VoiceConverseError, liveStartErrorMonthlyCap],
  ["live-start.error.no-live-key.json", VoiceConverseError, liveStartErrorNoLiveKey],
  ["live-start.request.json", VoiceLiveStartInput, liveStartRequest],
  ["live-start.result.json", VoiceLiveStartResult, liveStartResult],
  ["live-start.request.voice.json", VoiceLiveStartInput, liveStartRequestVoice],
  ["live-start.result.voice.json", VoiceLiveStartResult, liveStartResultVoice],
  ["live-stream.request.json", VoiceLiveStreamInput, liveStreamRequest],
  ["reply.request.json", VoiceReplyInput, replyRequest],
  ["reply.result.json", VoiceReplyResult, replyResult],
  ["status.result.json", VoiceStatus, statusResult],
  ["status.result.voices.json", VoiceStatus, statusResultVoices],
  ["status.result.transcribe.json", VoiceStatus, statusResultTranscribe],
  ["transcribe.request.json", VoiceTranscribeInput, transcribeRequest],
  ["transcribe.result.json", VoiceTranscribeResult, transcribeResult],
  ["transcribe.error.unavailable.json", VoiceTranscribeError, transcribeErrorUnavailable],
  ["uplink.audio.json", VoiceLiveUplink, uplinkAudio],
  ["uplink.close.json", VoiceLiveUplink, uplinkClose],
  ["uplink.interrupt.json", VoiceLiveUplink, uplinkInterrupt],
];

describe("voice wire fixtures", () => {
  it.each(fixtures)("%s decodes and encodes back unchanged", (_name, schema, fixture) => {
    const codec = schema as Schema.Codec<unknown, unknown>;
    const decoded = Schema.decodeUnknownSync(codec)(fixture);
    expect(Schema.encodeSync(codec)(decoded)).toEqual(fixture);
  });

  it("covers every live message kind in both directions", () => {
    const kinds = (prefix: string) =>
      fixtures
        .filter(([name]) => name.startsWith(prefix))
        .map(([, , fixture]) => Object.keys(fixture as object)[0]);
    expect(new Set(kinds("uplink."))).toEqual(new Set(["audio", "interrupt", "close"]));
    expect(new Set(kinds("downlink."))).toEqual(
      new Set(["audio", "speechStarted", "heard", "voice", "ended"]),
    );
  });

  it("takes one utterance of 100 ms to 60 s of 16 kHz PCM for transcription", () => {
    expect(atob(transcribeRequest.pcm)).toHaveLength(3_200);
    const decodes = (pcm: string) =>
      Schema.decodeUnknownExit(VoiceTranscribeInput)({ pcm })._tag === "Success";
    const base64Of = (bytes: number) => btoa("\0".repeat(bytes));
    expect(decodes(base64Of(60 * 32_000))).toBe(true);
    expect(decodes(base64Of(60 * 32_000 + 3))).toBe(false);
    expect(decodes(base64Of(3_197))).toBe(false);
    expect(decodes("not base64!")).toBe(false);
  });

  it("carries one 20 ms frame per uplink audio message and at most 100 ms down", () => {
    expect(uplinkAudio.audio.pcm).toHaveLength(1_280);
    expect(atob(uplinkAudio.audio.pcm)).toHaveLength(960);
    expect(atob(downlinkAudio.audio.pcm)).toHaveLength(4_800);
  });
});
