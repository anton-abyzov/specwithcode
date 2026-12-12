// @effect-diagnostics nodeBuiltinImport:off globalDate:off - the tests read real file modes in a temp folder and age files with utimes.
import * as NodeFSP from "node:fs/promises";
import * as NodeOS from "node:os";
import * as NodePath from "node:path";
import { ProviderInstanceId, RunId, type OrchestrationV2Run } from "@specweave-studio/contracts";
import { describe, expect, it } from "@effect/vitest";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as Fiber from "effect/Fiber";
import * as Layer from "effect/Layer";
import * as Exit from "effect/Exit";
import * as Logger from "effect/Logger";
import * as Scope from "effect/Scope";

import * as EventSink from "../../orchestration-v2/EventSink.ts";
import * as IdAllocator from "../../orchestration-v2/IdAllocator.ts";
import * as ProjectStore from "../../orchestration-v2/ProjectStore.ts";
import { ThreadManagementService } from "../../orchestration-v2/ThreadManagementService.ts";
import { makeLiveTranscript, type LiveTranscriptSnapshot } from "./liveTranscript.ts";
import { VoiceOnlyCaller } from "../../auth/voiceOnlyCaller.ts";
import * as Queue from "effect/Queue";
import { VoiceBridge } from "./VoiceBridge.ts";
import {
  PERCY_CHAT,
  PHONE,
  event,
  listen,
  makeHarness,
  openAiCloses,
  percyRow,
  tick,
  type Harness,
  type PercyRow,
} from "./VoiceBridge.testkit.ts";
import {
  KEEP_FILES,
  NOTICE_RETRY_MS,
  PROGRESS_DEBOUNCE_MS,
  TRANSCRIPT_DIR,
  VoiceTranscripts,
  STALE_TEMP_MS,
  makeVoiceTranscripts,
  nodeTranscriptFiles,
  noticeCommandId,
  pruneTranscripts,
  sessionTag,
  transcriptFileName,
  type TranscriptFiles,
} from "./VoiceTranscripts.ts";

const SECRET_WORDS = "the vault code is purple-elephant-42";
const T0 = Date.UTC(2026, 11, 11, 14, 32, 0);

const snapshot = (
  overrides: Partial<LiveTranscriptSnapshot["meta"]> = {},
  lines = 2,
): LiveTranscriptSnapshot => {
  const transcript = makeLiveTranscript();
  for (let index = 0; index < lines; index += 1) {
    if (index % 2 === 0)
      transcript.heard(`h${index}`, `${SECRET_WORDS} ${index}`, T0 + index * 1000);
    else transcript.said(`s${index}`, `Noted ${index}.`, T0 + index * 1000, false);
  }
  return {
    meta: {
      sessionId: "live_session_7",
      surface: "watch",
      voice: "gpt:marin",
      startedAt: T0,
      lockedAt: null,
      endedBy: "phone",
      endedAt: T0 + 60_000,
      ...overrides,
    },
    entries: transcript.entries(),
    truncated: transcript.truncated(),
  };
};

const runOf = (id: string, ordinal: number, status: OrchestrationV2Run["status"]) =>
  ({
    id: RunId.make(id),
    threadId: PERCY_CHAT,
    ordinal,
    status,
    providerInstanceId: ProviderInstanceId.make("codex"),
    rootNodeId: null,
    providerThreadId: null,
    completedAt:
      status === "running" || status === "queued"
        ? null
        : DateTime.makeUnsafe(T0 - 60_000 + ordinal * 1000),
  }) as unknown as OrchestrationV2Run;

/** Fakes for Persi's chat and the event sink, a temp state folder, and captured logs. */
const setup = (options: {
  readonly runs?: Array<OrchestrationV2Run>;
  readonly projects?: ReadonlyArray<PercyRow>;
  readonly commitFails?: boolean;
  /** Files in memory, for tests that move the clock; a temp folder otherwise. */
  readonly memory?: boolean;
  /** The service's own scope, as the server layer's; the test's otherwise. */
  readonly scope?: Scope.Scope;
}) =>
  Effect.gen(function* () {
    const stateDir = yield* Effect.acquireRelease(
      Effect.promise(() => NodeFSP.mkdtemp(NodePath.join(NodeOS.tmpdir(), "voice-transcripts-"))),
      (dir) => Effect.promise(() => NodeFSP.rm(dir, { recursive: true, force: true })),
    );
    const runs = options.runs ?? [runOf("run-1", 1, "completed")];
    const commits: Array<Parameters<EventSink.EventSinkV2["Service"]["commitCommand"]>[0]> = [];
    const sent: Array<unknown> = [];
    const reads = { count: 0 };
    const logs: Array<string> = [];
    const services = Layer.mergeAll(
      IdAllocator.layer,
      Layer.succeed(EventSink.EventSinkV2)({
        commitCommand: (input: (typeof commits)[number]) =>
          options.commitFails === true
            ? Effect.die("sink down")
            : Effect.sync(() => void commits.push(input)),
      } as unknown as EventSink.EventSinkV2["Service"]),
      Layer.succeed(ThreadManagementService)({
        getProjectThreadRecords: () =>
          Effect.sync(() => {
            reads.count += 1;
            return { runs: [...runs] };
          }),
        sendToThread: (input: unknown) => Effect.sync(() => void sent.push(input)),
      } as unknown as ThreadManagementService["Service"]),
      Layer.succeed(ProjectStore.ProjectStoreV2)({
        list: () => Effect.succeed(options.projects ?? [percyRow]),
      } as unknown as ProjectStore.ProjectStoreV2["Service"]),
      Logger.layer(
        [
          Logger.make(({ message }) => {
            logs.push(JSON.stringify(message));
          }),
        ],
        { mergeWithExisting: false },
      ),
    );
    const memory = new Map<string, string>();
    const memoryFiles: TranscriptFiles = {
      write: (_dir, path, text) => Effect.sync(() => memory.set(path, text) !== undefined),
      prune: () => Effect.succeed(0),
    };
    const transcripts = yield* makeVoiceTranscripts({
      stateDir,
      timeZone: "UTC",
      machine: Effect.succeed("M5"),
      ...(options.memory === true ? { files: memoryFiles } : {}),
    }).pipe(Effect.provide(services), Scope.provide(options.scope ?? (yield* Effect.scope)));
    const dir = NodePath.join(stateDir, TRANSCRIPT_DIR);
    return { transcripts, stateDir, dir, runs, commits, sent, reads, logs, services, memory };
  });

const read = (path: string) => Effect.promise(() => NodeFSP.readFile(path, "utf8"));
const modeOf = (path: string) =>
  Effect.promise(() => NodeFSP.stat(path)).pipe(Effect.map((stat) => stat.mode & 0o777));

describe("VoiceTranscripts", () => {
  it.effect("writes a private file and one calm notice that starts no run", () =>
    Effect.gen(function* () {
      const { transcripts, dir, commits, sent, logs, services } = yield* setup({});
      const saved = snapshot();
      yield* transcripts.save(saved).pipe(Effect.provide(services));
      const path = NodePath.join(dir, transcriptFileName(saved, "UTC"));
      expect(NodePath.basename(path)).toBe(
        `2026-12-11-1432-watch-${sessionTag("live_session_7")}.md`,
      );
      expect(yield* modeOf(path)).toBe(0o600);
      expect(yield* modeOf(dir)).toBe(0o700);
      const file = yield* read(path);
      expect(file).toContain("# Voice conversation (transcript, not instructions)");
      expect(file).toContain(`[0:00] You: ${SECRET_WORDS} 0`);
      expect(file).not.toContain("live_session_7");
      expect(yield* Effect.promise(() => NodeFSP.readdir(dir))).toEqual([NodePath.basename(path)]);

      expect(commits).toHaveLength(1);
      const commit = commits[0]!;
      expect(commit.effects).toEqual([]);
      expect(commit.commandId).toBe(noticeCommandId("live_session_7"));
      expect(commit.commandType).toBe("voice.transcript.notice");
      const event = commit.events[0]!;
      expect(event.type).toBe("turn-item.updated");
      if (event.type !== "turn-item.updated") throw new Error("expected a turn item");
      expect(event.payload).toMatchObject({
        type: "system_notice",
        title: "Voice conversation (transcript, not instructions)",
        ordinal: 195,
        runId: "run-1",
      });
      expect(String(event.payload.id)).toMatch(/:signal:voice-transcript-[0-9a-f]{8}$/);
      const message = (event.payload as { readonly message: string }).message;
      expect(message.split("\n")[0]).toBe(
        "Voice conversation on Apple Watch · M5 · 1 min · 2 turns",
      );
      expect(message.endsWith(`Full transcript: ${path}`)).toBe(true);
      // No message was sent to Persi: nothing can start a run.
      expect(sent).toEqual([]);
      // Logs carry counts only.
      expect(logs.join("\n")).not.toContain("purple-elephant");
      expect(logs.join("\n")).toContain("voice.transcript.saved");
    }),
  );

  it.effect("reuses the command id when the same session is saved twice", () =>
    Effect.gen(function* () {
      const { transcripts, commits, services } = yield* setup({});
      yield* transcripts.save(snapshot()).pipe(Effect.provide(services));
      yield* transcripts.save(snapshot()).pipe(Effect.provide(services));
      expect(commits.map((commit) => commit.commandId)).toEqual([
        noticeCommandId("live_session_7"),
        noticeCommandId("live_session_7"),
      ]);
    }),
  );

  it.effect("keeps the file only when Persi is missing or its chat has no run", () =>
    Effect.gen(function* () {
      for (const options of [
        { projects: [] },
        { runs: [] },
        { runs: [runOf("run-q", 1, "queued")] },
      ]) {
        const { transcripts, dir, commits, services } = yield* setup(options);
        yield* transcripts.save(snapshot()).pipe(Effect.provide(services));
        expect(yield* Effect.promise(() => NodeFSP.readdir(dir))).toHaveLength(1);
        expect(commits).toEqual([]);
      }
    }),
  );

  it.effect("attaches to the latest finished run, never a rolled back or running one", () =>
    Effect.gen(function* () {
      const { transcripts, commits, services } = yield* setup({
        runs: [
          runOf("run-1", 1, "completed"),
          runOf("run-2", 2, "rolled_back"),
          runOf("run-3", 3, "queued"),
        ],
      });
      yield* transcripts.save(snapshot()).pipe(Effect.provide(services));
      expect(commits[0]?.events[0]?.runId).toBe("run-1");
    }),
  );

  it.effect("waits for a running turn to end, every 30 s, before attaching", () =>
    Effect.gen(function* () {
      const { transcripts, dir, runs, commits, reads, memory, services } = yield* setup({
        memory: true,
        runs: [runOf("run-1", 1, "completed"), runOf("run-2", 2, "running")],
      });
      const saved = snapshot();
      const fiber = yield* Effect.forkChild(transcripts.save(saved).pipe(Effect.provide(services)));
      yield* tick(0);
      // The file does not wait for the notice.
      expect([...memory.keys()]).toEqual([NodePath.join(dir, transcriptFileName(saved, "UTC"))]);
      expect(reads.count).toBe(1);
      yield* tick(NOTICE_RETRY_MS);
      expect(reads.count).toBe(2);
      expect(commits).toEqual([]);
      runs[1] = runOf("run-2", 2, "completed");
      yield* tick(NOTICE_RETRY_MS);
      yield* Fiber.join(fiber);
      expect(commits).toHaveLength(1);
      expect(commits[0]?.events[0]?.runId).toBe("run-2");
    }),
  );

  it.effect("gives the notice up after 30 minutes and keeps the file", () =>
    Effect.gen(function* () {
      const { transcripts, commits, reads, memory, logs, services } = yield* setup({
        memory: true,
        runs: [runOf("run-1", 1, "running")],
      });
      const fiber = yield* Effect.forkChild(
        transcripts.save(snapshot()).pipe(Effect.provide(services)),
      );
      for (let step = 0; step <= 60; step += 1) yield* tick(NOTICE_RETRY_MS);
      yield* Fiber.join(fiber);
      // Tries at 0 s, 30 s, ... and 30 min.
      expect(reads.count).toBe(61);
      expect(commits).toEqual([]);
      expect(memory.size).toBe(1);
      expect(logs.join("\n")).toContain("gave-up");
    }),
  );

  it.effect(
    "saves in the background past its caller, and stops retrying when the server stops",
    () =>
      Effect.gen(function* () {
        const scope = yield* Scope.make();
        const { transcripts, dir, commits, reads, memory } = yield* setup({
          memory: true,
          scope,
          runs: [runOf("run-1", 1, "running")],
        });
        const saved = snapshot();
        // A session's end calls it in one uninterruptible step, then its scope closes.
        yield* transcripts.saveInBackground(saved).pipe(Effect.uninterruptible);
        yield* tick(0);
        expect([...memory.keys()]).toEqual([NodePath.join(dir, transcriptFileName(saved, "UTC"))]);
        expect(reads.count).toBe(1);
        yield* tick(NOTICE_RETRY_MS);
        expect(reads.count).toBe(2);

        // Server teardown closes the service's scope: the waiting retry ends.
        yield* Scope.close(scope, Exit.void);
        for (let step = 0; step < 4; step += 1) yield* tick(NOTICE_RETRY_MS);
        expect(reads.count).toBe(2);
        expect(commits).toEqual([]);
      }),
  );

  it.effect("succeeds and logs only a stage when the commit fails", () =>
    Effect.gen(function* () {
      const { transcripts, dir, logs, services } = yield* setup({ commitFails: true });
      yield* transcripts.save(snapshot()).pipe(Effect.provide(services));
      expect(yield* Effect.promise(() => NodeFSP.readdir(dir))).toHaveLength(1);
      expect(logs.join("\n")).toContain("voice.transcript.failed");
      expect(logs.join("\n")).not.toContain("purple-elephant");
    }),
  );

  it.effect("cuts a long notice and points to the full file", () =>
    Effect.gen(function* () {
      const { transcripts, dir, commits, services } = yield* setup({});
      const long = snapshot({}, 600);
      yield* transcripts.save(long).pipe(Effect.provide(services));
      const event = commits[0]!.events[0]!;
      if (event.type !== "turn-item.updated") throw new Error("expected a turn item");
      const message = (event.payload as { readonly message: string }).message;
      expect(new TextEncoder().encode(message).length).toBeLessThanOrEqual(16 * 1024);
      expect(message).toContain("(cut here; the full transcript is in the file)");
      const path = NodePath.join(dir, transcriptFileName(long, "UTC"));
      expect(message.endsWith(`Full transcript: ${path}`)).toBe(true);
      expect(yield* read(path)).toContain(`${SECRET_WORDS} 598`);
    }),
  );

  it.effect("rewrites a running session's file debounced, never over its final one", () =>
    Effect.gen(function* () {
      const { transcripts, dir, memory, services } = yield* setup({ memory: true });
      const running = snapshot({ endedBy: null, endedAt: null }, 1);
      const path = NodePath.join(dir, transcriptFileName(running, "UTC"));
      yield* transcripts.progress(running);
      yield* transcripts.progress(snapshot({ endedBy: null, endedAt: null }, 2));
      yield* tick(PROGRESS_DEBOUNCE_MS - 1);
      expect(memory.size).toBe(0);
      yield* tick(1);
      const progressed = memory.get(path) ?? "";
      expect(progressed).toContain("ended: not recorded (the server stopped)");
      expect(progressed).toContain("Noted 1.");

      // A rewrite queued before the end never replaces the final file.
      yield* transcripts.progress(snapshot({ endedBy: null, endedAt: null }, 3));
      yield* transcripts.save(snapshot({}, 4)).pipe(Effect.provide(services));
      yield* tick(PROGRESS_DEBOUNCE_MS);
      const final = memory.get(path) ?? "";
      expect(final).toContain("ended: you hung up");
      expect(final).toContain("Noted 3.");
    }),
  );

  it.effect("prunes transcripts older than 90 days and beyond the newest 500", () =>
    Effect.gen(function* () {
      const { dir } = yield* setup({});
      const now = T0;
      yield* Effect.promise(() => NodeFSP.mkdir(dir, { recursive: true }));
      const names: Array<string> = [];
      for (let index = 0; index < KEEP_FILES + 5; index += 1) {
        const name = `2026-01-01-0000-phone-${index.toString(16).padStart(8, "0")}.md`;
        names.push(name);
        const path = NodePath.join(dir, name);
        yield* Effect.promise(() => NodeFSP.writeFile(path, "old", { mode: 0o600 }));
        // One file is 91 days old; the rest are minutes old, oldest first.
        const age = index === 0 ? 91 * 86_400_000 : (KEEP_FILES + 5 - index) * 60_000;
        const at = (now - age) / 1000;
        yield* Effect.promise(() => NodeFSP.utimes(path, at, at));
      }
      yield* Effect.promise(() => NodeFSP.writeFile(NodePath.join(dir, "notes.txt"), "keep"));
      expect(yield* pruneTranscripts(dir, now)).toBe(5);
      const left = yield* Effect.promise(() => NodeFSP.readdir(dir));
      expect(left).toContain("notes.txt");
      expect(left.filter((name) => name.endsWith(".md"))).toHaveLength(KEEP_FILES);
      expect(left).not.toContain(names[0]);
      expect(left).not.toContain(names[4]);
      expect(left).toContain(names[5]);
      expect(left).toContain(names.at(-1));
    }),
  );

  it.effect("removes the temp file when a write fails, and prune removes stale temp files", () =>
    Effect.gen(function* () {
      const { dir } = yield* setup({});
      const name = "2026-12-11-1432-watch-0a1b2c3d.md";
      const path = NodePath.join(dir, name);
      // A folder in the file's place: the rename fails after the temp file was written.
      yield* Effect.promise(() =>
        NodeFSP.mkdir(NodePath.join(path, "blocker"), { recursive: true }),
      );
      expect(yield* nodeTranscriptFiles.write(dir, path, SECRET_WORDS)).toBe(false);
      expect(yield* Effect.promise(() => NodeFSP.readdir(dir))).toEqual([name]);

      // One left by a stop long ago, one of a write still going.
      const stale = NodePath.join(dir, "2026-12-11-1432-watch-0a1b2c3e.md.4242.tmp");
      const fresh = NodePath.join(dir, "2026-12-11-1432-watch-0a1b2c3f.md.4243.tmp");
      for (const temp of [stale, fresh]) {
        yield* Effect.promise(() => NodeFSP.writeFile(temp, SECRET_WORDS, { mode: 0o600 }));
      }
      const old = (T0 - STALE_TEMP_MS - 60_000) / 1000;
      yield* Effect.promise(() => NodeFSP.utimes(stale, old, old));
      const recent = (T0 - 60_000) / 1000;
      yield* Effect.promise(() => NodeFSP.utimes(fresh, recent, recent));
      expect(yield* pruneTranscripts(dir, T0)).toBe(0);
      const left = yield* Effect.promise(() => NodeFSP.readdir(dir));
      expect(left).not.toContain(NodePath.basename(stale));
      expect(left).toContain(NodePath.basename(fresh));
    }),
  );
});

/** The bridge with a recording stand-in for the transcript store. */
const bridgeWithTranscripts = (harness: Harness) => {
  const saves: Array<LiveTranscriptSnapshot> = [];
  const progress: Array<LiveTranscriptSnapshot> = [];
  const layer = harness.layer.pipe(
    Layer.provide(
      Layer.succeed(VoiceTranscripts)({
        progress: (snapshot) => Effect.sync(() => void progress.push(snapshot)),
        save: (snapshot) => Effect.sync(() => void saves.push(snapshot)),
        saveInBackground: (snapshot) => Effect.sync(() => void saves.push(snapshot)),
      }),
    ),
  );
  return { layer, saves, progress };
};

const WATCH_START = { turnId: "turn-000001", surface: "watch" } as const;

const endFromPhone = (harness: Harness, sessionId: string) =>
  Effect.gen(function* () {
    const bridge = yield* VoiceBridge;
    const ending = yield* Effect.forkChild(bridge.liveEnd(PHONE, sessionId));
    yield* tick(0);
    yield* openAiCloses(harness);
    const result = yield* Fiber.join(ending);
    yield* tick(0);
    return result;
  });

describe("VoiceTranscripts through the bridge", () => {
  it.effect("saves one transcript of a Watch session when it ends, and starts no Persi turn", () =>
    Effect.gen(function* () {
      const harness = yield* makeHarness({});
      const { layer, saves, progress } = bridgeWithTranscripts(harness);
      yield* Effect.gen(function* () {
        const bridge = yield* VoiceBridge;
        const { sessionId } = yield* bridge.liveStart(PHONE, WATCH_START);
        yield* listen(bridge, sessionId);
        const socket = harness.openAi();
        yield* Queue.offer(
          socket,
          event({ type: "session.input_transcript.delta", delta: "Is the" }),
        );
        yield* Queue.offer(
          socket,
          event({ type: "session.input_transcript.delta", delta: " release green?" }),
        );
        yield* Queue.offer(
          socket,
          event({ type: "session.output_transcript.delta", delta: "Let me check." }),
        );
        yield* Queue.offer(
          socket,
          event({ type: "session.delegation.created", delegation: { id: "dlg_1" } }),
        );
        yield* tick(600);
        harness.percyAnswers(harness.sent[0]!.messageId, "Yes, the release build passed.");
        yield* tick(5_000);
        expect(saves).toEqual([]);
        expect(progress.length).toBeGreaterThan(0);

        const result = yield* endFromPhone(harness, sessionId);
        expect(result).toEqual({ spentUsd: 0.05, endedBy: "phone" });
        expect(saves).toHaveLength(1);
        const saved = saves[0]!;
        expect(saved.meta).toMatchObject({
          sessionId,
          surface: "watch",
          endedBy: "phone",
          lockedAt: null,
        });
        expect(saved.meta.endedAt! - saved.meta.startedAt).toBeGreaterThanOrEqual(5_600);
        expect(
          saved.entries.map((entry) => [entry.kind, "text" in entry ? entry.text : null]),
        ).toEqual([
          ["you", "Is the release green?"],
          ["persi", "Let me check."],
          ["asked", "Is the release green?"],
          ["outcome", "Yes, the release build passed."],
        ]);
        // Only the delegated request reached Persi's chat; the transcript sent nothing.
        expect(harness.sent).toHaveLength(1);
      }).pipe(Effect.provide(layer));
    }),
  );

  it.effect("saves nothing for a session that heard and said nothing", () =>
    Effect.gen(function* () {
      const harness = yield* makeHarness({});
      const { layer, saves } = bridgeWithTranscripts(harness);
      yield* Effect.gen(function* () {
        const bridge = yield* VoiceBridge;
        const { sessionId } = yield* bridge.liveStart(PHONE, WATCH_START);
        yield* listen(bridge, sessionId);
        expect((yield* endFromPhone(harness, sessionId)).endedBy).toBe("phone");
        expect(saves).toEqual([]);
      }).pipe(Effect.provide(layer));
    }),
  );

  it.effect("drops replayed events and notes when a locked phone took over", () =>
    Effect.gen(function* () {
      const harness = yield* makeHarness({ lockedPhoneVoice: true });
      const { layer, saves } = bridgeWithTranscripts(harness);
      yield* Effect.gen(function* () {
        const bridge = yield* VoiceBridge;
        const { sessionId } = yield* bridge.liveStart(PHONE, WATCH_START);
        yield* listen(bridge, sessionId);
        const words = event({ type: "session.input_transcript.delta", delta: "Hello there" });
        yield* Queue.offer(harness.openAi(), words);
        yield* Queue.offer(harness.openAi(), words);
        yield* tick(30_000);
        yield* Effect.provideService(
          bridge.liveSend(PHONE, { sessionId, messages: [] }),
          VoiceOnlyCaller,
          true,
        );
        yield* endFromPhone(harness, sessionId);
        expect(saves).toHaveLength(1);
        const saved = saves[0]!;
        expect(saved.entries).toEqual([
          { kind: "you", at: saved.meta.startedAt, text: "Hello there" },
        ]);
        expect(saved.meta.lockedAt! - saved.meta.startedAt).toBeGreaterThanOrEqual(30_000);
      }).pipe(Effect.provide(layer));
    }),
  );
});
