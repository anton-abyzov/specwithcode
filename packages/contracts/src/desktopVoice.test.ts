import { expect, it } from "vite-plus/test";

import { clientRpcRequiredScopes } from "./clientRpcPermissions.ts";
import { voiceTraceLanguage } from "./desktopVoice.ts";
import { WS_METHODS } from "./rpc.ts";

it("requires orchestration permission before using the configured cloud voice", () => {
  expect(clientRpcRequiredScopes(WS_METHODS.voiceSynthesize, { text: "Hello" })).toEqual([
    "orchestration:operate",
  ]);
  expect(clientRpcRequiredScopes(WS_METHODS.voiceTranscribe, { pcm: "AAAA" })).toEqual([
    "orchestration:operate",
  ]);
});

it("traces one named language code and nothing else", () => {
  expect(voiceTraceLanguage("en-US")).toBe("en");
  expect(voiceTraceLanguage("ru_RU")).toBe("ru");
  expect(voiceTraceLanguage("yue")).toBe("yue");
  expect(voiceTraceLanguage("zh-Hans-CN")).toBe("zh");
  expect(voiceTraceLanguage("en-x-mysecret")).toBe("en");
  // Text that only looks like a tag, or two codes that spell words.
  expect(voiceTraceLanguage("is-IT")).toBe("is");
  expect(voiceTraceLanguage("do-IT")).toBeUndefined();
  expect(voiceTraceLanguage("xx")).toBeUndefined();
  expect(voiceTraceLanguage("call my bank about the loan")).toBeUndefined();
  expect(voiceTraceLanguage(undefined)).toBeUndefined();
});
