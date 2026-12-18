import { describe, expect, it } from "vite-plus/test";

import { parseOpenRequest } from "./openRequests.ts";
import { answerRunTests, isTestHost, parseRunTests, type RunTestsScope } from "./runTests.ts";
import { VoiceIntent } from "./voiceIntent.ts";

describe("requests to run tests in the editor in front", () => {
  const rows: ReadonlyArray<readonly [string, RunTestsScope | null]> = [
    ["run the test", "cursor"],
    ["Run this test.", "cursor"],
    ["run test", "cursor"],
    ["run that test", "cursor"],
    ["run the current test", "cursor"],
    ["run the test at the cursor", "cursor"],
    ["run the test under my cursor", "cursor"],
    ["run the test here", "cursor"],
    ["run this test again", "cursor"],
    ["rerun this test", "cursor"],
    ["execute this test", "cursor"],
    ["Hey Persi, run the test please", "cursor"],
    ["Can you run this test?", "cursor"],
    ["Um, run the test in VS Code.", "cursor"],
    ["run the test in V.S. Code", "cursor"],
    ["run the tests in this file", "file"],
    ["run all the tests in this file", "file"],
    ["run the tests in the current file", "file"],
    ["run this file's tests", "file"],
    ["run this file’s tests", "file"],
    ["run the tests of this file", "file"],
    ["run this test file", "file"],
    ["run all tests", "all"],
    ["run all of the tests", "all"],
    ["run every test", "all"],
    ["kick off the whole test suite", "all"],
    ["run the test suite", "all"],
    ["launch all tests in the workspace", "all"],
    ["run all the tests in this project in Visual Studio Code", "all"],
    ["run the tests", null],
    ["run my tests", null],
    ["run the unit tests", null],
    ["re-run the tests", null],
  ];
  it.each(rows)("%s -> %s", (text, scope) => {
    expect(parseRunTests(text)).toEqual({ scope });
    // None of them opens an app called "test" or "all tests" any more.
    expect(parseOpenRequest(text)).toBeNull();
  });

  it.each([
    "run the tests and lint",
    "run the login test",
    "run the test for checkout",
    "run npm test",
    "run pytest",
    "run the tests in the terminal",
    "run the test in debug",
    "debug the test",
    "run tests with coverage",
    "run the failed tests",
    "run the test again and commit",
    "run the test, then commit",
    "test this",
    "open the test",
    "run the script",
    "run VS Code",
    "test",
    'run "the test"',
    "why did you run the test?",
  ])("leaves %s to the rest of the grammar", (text) => {
    expect(parseRunTests(text)).toBeNull();
  });

  it("drives VS Code, Insiders and VSCodium only", () => {
    expect(isTestHost("com.microsoft.VSCode")).toBe(true);
    expect(isTestHost("com.vscodium")).toBe(true);
    // Another editor that hosts a terminal has no tested test shortcut.
    expect(isTestHost("com.todesktop.230313mzl4w4u92")).toBe(false);
  });

  it("starts no speculative plan on a request it settles itself", () => {
    const voice = new VoiceIntent();
    voice.onPartial(1, 1, "run the tests in this file", 0);
    expect(voice.onTick(5_000)).toEqual([]);
  });
});

describe("short answers to the scope question", () => {
  const both: readonly RunTestsScope[] = ["file", "all"];
  const rows: ReadonlyArray<
    readonly [string, readonly RunTestsScope[], RunTestsScope | "no" | null]
  > = [
    ["this file", both, "file"],
    ["Just this file, please.", both, "file"],
    ["the file's tests", both, "file"],
    ["all of them", both, "all"],
    ["everything", both, "all"],
    ["the whole suite", both, "all"],
    ["yes, the file", both, "file"],
    ["just this one", ["cursor", "file"], "cursor"],
    // A scope that was not offered is no answer.
    ["this test", both, null],
    ["yes", ["file"], "file"],
    ["yes", both, null],
    ["never mind", both, "no"],
    ["don’t", ["file"], "no"],
    // A new request goes through parseRunTests first; it is not an answer.
    ["run all tests", both, null],
    ["what is the weather", both, null],
  ];
  it.each(rows)("%s -> %s", (text, options, answer) => {
    expect(answerRunTests(text, options)).toBe(answer);
  });
});
