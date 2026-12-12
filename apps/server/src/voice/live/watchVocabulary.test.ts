import { describe, expect, it } from "@effect/vitest";
import * as NodeServices from "@effect/platform-node/NodeServices";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Layer from "effect/Layer";
import * as Path from "effect/Path";
import * as Queue from "effect/Queue";
import * as ServerConfig from "../../config.ts";
import { VoiceBridge } from "./VoiceBridge.ts";
import { PHONE, START, event, listen, makeHarness, tick } from "./VoiceBridge.testkit.ts";
import { VoiceTranscripts } from "./VoiceTranscripts.ts";
import type { LiveTranscriptSnapshot } from "./liveTranscript.ts";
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
  it.effect("uses only opted-in local terms and rechecks on the next call", () =>
    Effect.gen(function* () {
      const fs = yield* FileSystem.FileSystem;
      const { join } = yield* Path.Path;
      const dir = yield* fs.makeTempDirectoryScoped();
      const read = (dir: string) => Effect.promise(() => readWatchCorrector(dir));
      yield* fs.makeDirectory(join(dir, "voice"));
      const path = join(dir, "voice", "vocabulary.json");
      for (const contents of [
        "{",
        JSON.stringify({ version: 1, terms }),
        encodeStoredVocabulary(terms, false),
        JSON.stringify({ version: 1, terms, watchLive: "true" }),
      ]) {
        yield* fs.writeFileString(path, contents);
        expect((yield* read(dir))("easy champ")).toBe("easy champ");
      }
      yield* fs.writeFileString(
        path,
        encodeStoredVocabulary(
          [...terms, { phrase: "address", replacement: "test@example.org" }],
          true,
        ),
      );
      expect((yield* read(dir))("easy champ address")).toBe("EasyChamp address");
      yield* fs.remove(path);
      expect((yield* read(dir))("easy champ")).toBe("easy champ");
    }).pipe(Effect.scoped, Effect.provide(NodeServices.layer)),
  );

  it.effect("only falls back for a matching managed home and honors its local opt-out", () =>
    Effect.gen(function* () {
      const fs = yield* FileSystem.FileSystem;
      const { join } = yield* Path.Path;
      const root = join(yield* fs.makeTempDirectoryScoped(), ".specwithcode");
      const home = join(root, "mac");
      yield* fs.makeDirectory(join(root, "voice"), { recursive: true });
      yield* fs.makeDirectory(join(home, "voice"), { recursive: true });
      yield* fs.writeFileString(
        join(root, "voice", "vocabulary.json"),
        encodeStoredVocabulary(terms, true),
      );
      const read = () => Effect.promise(async () => (await readWatchCorrector(home))("easy champ"));
      expect(yield* read()).toBe("easy champ");
      for (const identity of ["other", "mac"]) {
        yield* fs.writeFileString(
          join(home, "installation.json"),
          JSON.stringify({
            schemaVersion: 1,
            identity,
            studioHome: home,
            stateDir: join(home, "userdata"),
          }),
        );
        expect(yield* read()).toBe(identity === "mac" ? "EasyChamp" : "easy champ");
      }
      yield* fs.writeFileString(
        join(home, "voice", "vocabulary.json"),
        encodeStoredVocabulary(terms, false),
      );
      expect(yield* read()).toBe("easy champ");
    }).pipe(Effect.scoped, Effect.provide(NodeServices.layer)),
  );

  it.effect("the live bridge corrects only Watch delegations and preserves the heard words", () =>
    Effect.gen(function* () {
      const fs = yield* FileSystem.FileSystem;
      const { join } = yield* Path.Path;
      const dir = yield* fs.makeTempDirectoryScoped();
      yield* fs.makeDirectory(join(dir, "voice"));
      yield* fs.writeFileString(
        join(dir, "voice", "vocabulary.json"),
        encodeStoredVocabulary(terms, true),
      );
      for (const surface of ["watch", "phone", "carplay", "siri"] as const) {
        const harness = yield* makeHarness({});
        const snapshots: LiveTranscriptSnapshot[] = [];
        const capture = (snapshot: LiveTranscriptSnapshot) =>
          Effect.sync(() => void snapshots.push(snapshot));
        const layer = harness.layer.pipe(
          Layer.provide(
            Layer.merge(
              ServerConfig.layerTest(dir, dir),
              Layer.succeed(VoiceTranscripts)({
                progress: capture,
                save: capture,
                saveInBackground: capture,
              }),
            ),
          ),
        );
        yield* Effect.gen(function* () {
          const bridge = yield* VoiceBridge;
          const { sessionId } = yield* bridge.liveStart(PHONE, { ...START, surface });
          yield* listen(bridge, sessionId);
          const socket = harness.openAi();
          for (const delta of ["find easy ", "champ"])
            yield* Queue.offer(socket, event({ type: "session.input_transcript.delta", delta }));
          yield* Queue.offer(
            socket,
            event({ type: "session.delegation.created", delegation: { id: "dlg_1" } }),
          );
          yield* tick(600);
          const expected = surface === "watch" ? "find EasyChamp" : "find easy champ";
          expect(harness.sent[0]?.text).toContain(expected);
          expect(snapshots.at(-1)?.entries).toMatchObject([
            { kind: "you", text: "find easy champ" },
            { kind: "asked", text: expected },
          ]);
        }).pipe(Effect.provide(layer));
      }
    }).pipe(Effect.scoped, Effect.provide(NodeServices.layer)),
  );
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
