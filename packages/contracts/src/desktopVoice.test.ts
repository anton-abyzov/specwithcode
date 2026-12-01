import { expect, it } from "vite-plus/test";

import { clientRpcRequiredScopes } from "./clientRpcPermissions.ts";
import { voiceTraceLanguage } from "./desktopVoice.ts";
import { WS_METHODS } from "./rpc.ts";

it("requires orchestration permission before using the configured cloud voice", () => {
  expect(clientRpcRequiredScopes(WS_METHODS.voiceSynthesize, { text: "Hello" })).toEqual([
    "orchestration:operate",
  ]);
});

it("traces a named language and region and nothing else", () => {
  expect(voiceTraceLanguage("en-US")).toBe("en-US");
  expect(voiceTraceLanguage("ru_RU")).toBe("ru-RU");
  expect(voiceTraceLanguage("yue")).toBe("yue");
  expect(voiceTraceLanguage("es-419")).toBe("es-419");
  expect(voiceTraceLanguage("zh-Hans-CN")).toBe("zh-CN");
  expect(voiceTraceLanguage("en-x-mysecret")).toBe("en");
  // Text that only looks like a tag.
  expect(voiceTraceLanguage("do-IT")).toBeUndefined();
  expect(voiceTraceLanguage("xx")).toBeUndefined();
  expect(voiceTraceLanguage("call my bank about the loan")).toBeUndefined();
  expect(voiceTraceLanguage(undefined)).toBeUndefined();
});
