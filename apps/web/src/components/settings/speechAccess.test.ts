import { expect, it } from "vite-plus/test";

import { appleSpeechRole, speechGrantMet } from "./speechAccess";

it("requires Speech Recognition only where Apple speech hears (M3-03)", () => {
  expect(appleSpeechRole("apple")).toBe("required");
  expect(appleSpeechRole("openai-realtime")).toBe("backup");
  expect(appleSpeechRole("parakeet-v3")).toBe("none");
  expect(speechGrantMet("apple", "denied")).toBe(false);
  expect(speechGrantMet("apple", "granted")).toBe(true);
  expect(speechGrantMet("openai-realtime", "denied")).toBe(true);
  expect(speechGrantMet("parakeet-v3", "notRequired")).toBe(true);
});
