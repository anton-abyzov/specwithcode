import { describe, expect, it } from "@effect/vitest";
import { mkdtemp, mkdir, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { encodeStoredVocabulary, parseVocabulary } from "@specweave-studio/shared/voiceVocabulary";
import {
  initialLiveConversation,
  stepLiveConversation,
  type LiveConversationInput,
} from "./liveConversation.ts";
import { readWatchCorrector, watchCorrector } from "./watchVocabulary.ts";

const terms = parseVocabulary(
  "easy champ => EasyChamp\neasy => EZ\nEasyChamp => Other\nдима => Дима\nsee plus plus => C++\nAda Lovelace",
).terms;
const correct = watchCorrector(terms);

describe("Watch request vocabulary", () => {
  it("chooses the longest spoken phrase once, preserves identifiers and ordinary words", () => {
    expect(correct("easy champ, дима, ada lovelace, see plus plus!")).toBe(
      "EasyChamp, Дима, Ada Lovelace, C++!",
    );
    const exact = "easy.js /easy easy-foo easy_bar uneasy easy@host.com cursor fable";
    expect(correct(exact)).toBe(exact);
    expect(correct("spec weave, git hub, mcp and test flight")).toBe(
      "SpecWeave, GitHub, MCP and TestFlight",
    );
    expect(watchCorrector([{ phrase: "git hub", replacement: "MyHub" }])("git hub")).toBe("MyHub");
  });
  it("uses only opted-in local terms and rechecks on the next call", async () => {
    const dir = await mkdtemp(join(tmpdir(), "watch-terms-"));
    try {
      await mkdir(join(dir, "voice"));
      const path = join(dir, "voice", "vocabulary.json");
      for (const contents of [
        "{",
        JSON.stringify({ version: 1, terms }),
        encodeStoredVocabulary(terms, false),
        JSON.stringify({ version: 1, terms, watchLive: "true" }),
      ]) {
        await writeFile(path, contents);
        expect((await readWatchCorrector(dir))("easy champ")).toBe("easy champ");
      }
      await writeFile(
        path,
        encodeStoredVocabulary(
          [...terms, { phrase: "address", replacement: "test@example.org" }],
          true,
        ),
      );
      expect((await readWatchCorrector(dir))("easy champ address")).toBe("EasyChamp address");
      await rm(path);
      expect((await readWatchCorrector(dir))("easy champ")).toBe("easy champ");
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  });
  it("settles split words once across replay and leaves raw provider history untouched", () => {
    let state = initialLiveConversation;
    const run = (input: LiveConversationInput) => {
      const step = stepLiveConversation(state, input, correct);
      state = step.state;
      return step.commands;
    };
    const first = {
      type: "event",
      at: 1,
      event: { type: "session.input_transcript.delta", event_id: "a", delta: "find easy " },
    } as const;
    run(first);
    run({
      type: "event",
      at: 2,
      event: { type: "session.delegation.created", delegation: { id: "d" } },
    });
    run(first);
    run({
      type: "event",
      at: 3,
      event: { type: "session.input_transcript.delta", event_id: "b", delta: "champ" },
    });
    expect(run({ type: "settle", at: 503, delegationId: "d" })).toEqual([
      { type: "history", role: "user", text: "find easy champ" },
      { type: "ask-percy", delegationId: "d", text: "find EasyChamp" },
    ]);
    expect(run({ type: "settle", at: 504, delegationId: "d" })).toEqual([]);
    run({
      type: "event",
      at: 505,
      event: { type: "session.input_transcript.delta", delta: "no, дима" },
    });
    run({
      type: "event",
      at: 506,
      event: { type: "session.delegation.created", delegation: { id: "e" } },
    });
    expect(run({ type: "settle", at: 1006, delegationId: "e" }).at(-1)).toMatchObject({
      text: 'no, Дима\n\n(This corrects an earlier voice request: "find EasyChamp")',
    });
  });
});
