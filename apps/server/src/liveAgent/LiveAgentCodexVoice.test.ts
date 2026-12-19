// @effect-diagnostics nodeBuiltinImport:off - the test reads the service source and makes a scratch home.
import * as NodeFS from "node:fs";
import * as NodeOS from "node:os";
import * as NodePath from "node:path";

import * as NodeServices from "@effect/platform-node/NodeServices";
import { expect, it } from "@effect/vitest";
import {
  LIVE_AGENT_CONSENT_VERSION,
  LIVE_AGENT_DEFAULT_CONFIG,
  LIVE_AGENT_PLAN_VOICE_AUDIO_RECIPIENT,
  LIVE_AGENT_SHARE_SCREEN,
  type LiveAgentConfig,
} from "@specweave-studio/shared/liveAgent/protocol";
import {
  LIVE_AGENT_PLAN_VOICE_AWAIT_MS,
  LIVE_AGENT_PLAN_VOICE_IDLE_MS,
  LIVE_AGENT_PLAN_VOICE_LIMIT_MS,
  LIVE_AGENT_PLAN_VOICE_SDP_MS,
  parsePlanVoiceChunk,
  type LiveAgentPlanVoiceChunk,
  type LiveAgentPlanVoiceSend,
} from "@specweave-studio/shared/liveAgent/voiceSession";
import { TEAM_RULES_NONE, type TeamRulesState } from "@specweave-studio/shared/teamRules";
import * as Effect from "effect/Effect";
import * as Fiber from "effect/Fiber";
import * as Layer from "effect/Layer";
import * as Logger from "effect/Logger";
import * as References from "effect/References";
import * as Stream from "effect/Stream";
import * as TestClock from "effect/testing/TestClock";

import { memoEnvironment } from "../assets/recordedMemo.ts";
import * as ServerConfig from "../config.ts";
import { CodexInstallation, type CodexExecutable } from "../provider/CodexInstallation.ts";
import { TeamRules } from "../teamRules/TeamRules.ts";
import { codexArgs, type CodexOpen } from "./adapters/codexPlan.ts";
import {
  LiveAgentCodexVoice,
  layer as codexVoiceLayer,
  planVoiceBilling,
  PLAN_VOICE_CHECK_REVISION,
  planVoiceCheckStatus,
  PLAN_VOICE_PROMPT,
  readPlanVoiceCheckRecord,
  realtimeStartParams,
  spanCapMs,
} from "./LiveAgentCodexVoice.ts";
import * as LiveAgentConfigLayer from "./LiveAgentConfig.ts";
import * as LiveAgentModels from "./LiveAgentModels.ts";
import { LiveAgentPlanVoice } from "./LiveAgentPlanVoice.ts";

const GRANT = "hands-plan-voice-grant-1";
const OFFER = "v=0\r\no=- 4611 2 IN IP4 127.0.0.1\r\ns=-\r\nt=0 0\r\na=ice-ufrag:OFFERSECRET\r\n";
const ANSWER = "v=0\r\no=- 9902 2 IN IP4 127.0.0.1\r\ns=-\r\nt=0 0\r\na=ice-pwd:ANSWERSECRET\r\n";
const USER_AGENT = "persi_live_agent_voice/0.177.3 (Mac OS 27.2.1; arm64) unknown";
const THREAD = "thr_voice_1";
const STRICT_CONFIG = {
  model_provider: "openai",
  forced_login_method: "chatgpt",
  web_search: "disabled",
  project_doc_max_bytes: 0,
  check_for_update_on_startup: false,
  analytics: { enabled: false },
  skills: { include_instructions: false, bundled: { enabled: false } },
  mcp_servers: {},
  features: Object.fromEntries(
    codexArgs().flatMap((arg) => {
      const key = /^features\.(\w+)=false$/.exec(arg)?.[1];
      return key === undefined ? [] : [[key, false]];
    }),
  ),
};
/** The shape the proven runs read on a plan with no credits. */
const PLAN_LIMITS = {
  ordinaryUsageAllowed: true,
  rateLimits: {
    limitId: "codex",
    primary: { usedPercent: 49, windowDurationMins: 10080, resetsAt: 1798130695 },
    secondary: null,
    credits: { hasCredits: false, unlimited: false, balance: "0E-10" },
    rateLimitReachedType: null,
  },
};
const agreed = {
  recipients: ["OpenAI", LIVE_AGENT_PLAN_VOICE_AUDIO_RECIPIENT],
  version: LIVE_AGENT_CONSENT_VERSION,
  share: LIVE_AGENT_SHARE_SCREEN,
  audio: [LIVE_AGENT_PLAN_VOICE_AUDIO_RECIPIENT],
};
const CHOSEN = {
  ...LIVE_AGENT_DEFAULT_CONFIG,
  enabled: true,
  speechBackend: "chatgpt-voice",
  consent: agreed,
} as LiveAgentConfig;

type Rec = Record<string, unknown>;

/** A scripted `codex app-server` on the other end of the pipe. */
class FakeAppServer {
  readonly sent: Rec[] = [];
  /** Answers to the server requests the fake sent, by id. */
  readonly answered: Rec[] = [];
  closed = false;
  private handlers: Parameters<CodexOpen>[0] | null = null;
  userAgent = USER_AGENT;
  config: Rec = STRICT_CONFIG;
  account: Rec | null = { type: "chatgpt", email: "someone@example.com", planType: "pro" };
  limits: unknown = PLAN_LIMITS;
  /** What `thread/realtime/start` gets: the answer and start, an error, or nothing at all. */
  realtime: "answer" | "error" | "silent" = "answer";

  readonly open: CodexOpen = (handlers) => {
    this.handlers = handlers;
    return {
      write: (line) => this.receive(JSON.parse(line) as Rec),
      close: () => {
        if (this.closed) return;
        this.closed = true;
        handlers.closed();
      },
    };
  };

  methods(): string[] {
    return this.sent.flatMap((m) => (typeof m.method === "string" ? [m.method] : []));
  }

  request(method: string): Rec | undefined {
    return this.sent.find((m) => m.method === method);
  }

  notify(method: string, params: Rec): void {
    this.handlers?.line(JSON.stringify({ jsonrpc: "2.0", method, params }));
  }

  ask(id: number, method: string, params: Rec): void {
    this.handlers?.line(JSON.stringify({ jsonrpc: "2.0", id, method, params }));
  }

  private reply(id: unknown, result: unknown): void {
    queueMicrotask(() => this.handlers?.line(JSON.stringify({ jsonrpc: "2.0", id, result })));
  }

  private receive(message: Rec): void {
    if (this.closed) return;
    if (message.method === undefined) {
      this.answered.push(message);
      return;
    }
    this.sent.push(message);
    const { id, method } = message;
    if (id === undefined) return;
    switch (method) {
      case "initialize":
        return this.reply(id, { userAgent: this.userAgent });
      case "config/read":
        return this.reply(id, { config: this.config });
      case "account/read":
        return this.reply(id, { account: this.account, requiresOpenaiAuth: true });
      case "account/rateLimits/read":
        return this.reply(id, this.limits);
      case "thread/start":
        return this.reply(id, { thread: { id: THREAD } });
      case "thread/realtime/start":
        if (this.realtime === "error") {
          queueMicrotask(() =>
            this.handlers?.line(
              JSON.stringify({ jsonrpc: "2.0", id, error: { code: -1, message: "denied" } }),
            ),
          );
          return;
        }
        this.reply(id, {});
        if (this.realtime === "answer")
          queueMicrotask(() => {
            this.notify("thread/realtime/started", {
              threadId: THREAD,
              version: "v3",
              realtimeSessionId: "rs_SECRETSESSION",
            });
            this.notify("thread/realtime/sdp", { threadId: THREAD, sdp: ANSWER });
          });
        return;
      default:
        return this.reply(id, {});
    }
  }
}

interface World {
  config: LiveAgentConfig;
  grantOk: boolean;
  rules: TeamRulesState;
  refusal: "rules_hold" | "busy" | "consent_required" | null;
  codexOn: boolean;
  installed: CodexExecutable | null;
  managed: CodexExecutable | null;
}

const local = (version: string): CodexExecutable => ({
  executablePath: "/opt/brew/bin/codex",
  source: "local",
  version,
  managedVersionDirectory: null,
});

/** A new scratch Codex home, never the real one. */
const scratchHome = () => NodeFS.mkdtempSync(NodePath.join(NodeOS.tmpdir(), "persi-codex-home-"));

/** Lets the pipe's microtasks and forked fibers run; no test time passes. */
const flush = Effect.gen(function* () {
  for (let i = 0; i < 6; i += 1) {
    yield* Effect.promise(() => new Promise<void>((resolve) => setImmediate(resolve)));
    yield* Effect.yieldNow;
  }
});

/** Flushes until `done` holds, at most a bounded number of rounds; no test time passes. */
const until = (done: () => boolean) =>
  Effect.gen(function* () {
    for (let round = 0; round < 100 && !done(); round += 1) yield* flush;
  });

const withVoice = <A, E>(
  world: Partial<World>,
  body: (tools: {
    readonly voice: LiveAgentCodexVoice["Service"];
    readonly fake: FakeAppServer;
    readonly state: World;
    readonly spawned: Array<{ binary: string; cwd: string; home: string | undefined }>;
    readonly logs: string[];
    readonly home: string;
  }) => Effect.Effect<A, E>,
  configure?: (fake: FakeAppServer) => void,
) =>
  Effect.gen(function* () {
    const state: World = {
      config: CHOSEN,
      grantOk: true,
      rules: TEAM_RULES_NONE,
      refusal: null,
      codexOn: true,
      installed: local("0.177.3"),
      managed: null,
      ...world,
    };
    const fake = new FakeAppServer();
    configure?.(fake);
    const home = scratchHome();
    const spawned: Array<{ binary: string; cwd: string; home: string | undefined }> = [];
    const logs: string[] = [];
    const models = Layer.succeed(LiveAgentModels.LiveAgentModels, {
      check: () =>
        Effect.sync(() =>
          state.grantOk
            ? { ok: true, grant: {}, config: state.config, jev: null }
            : { ok: false, error: "grant_revoked" },
        ),
      speechRefusal: () => Effect.sync(() => state.refusal),
      codexAvailable: Effect.sync(() => state.codexOn),
      codexHome: Effect.succeed(home),
    } as never);
    const store = Layer.succeed(LiveAgentConfigLayer.LiveAgentConfigStore, {
      read: Effect.sync(() => state.config),
    } as never);
    const installation = Layer.succeed(CodexInstallation, {
      managedDirectory: "/persi/codex",
      resolve: () =>
        state.installed === null ? Effect.fail("none" as never) : Effect.succeed(state.installed),
      resolveManaged: () =>
        state.managed === null ? Effect.fail("none" as never) : Effect.succeed(state.managed),
    } as never);
    const capture = Logger.make(({ message, fiber }) => {
      logs.push(
        JSON.stringify({ message, annotations: fiber.getRef(References.CurrentLogAnnotations) }),
      );
    });
    const layer = codexVoiceLayer.pipe(
      Layer.provide(Layer.mergeAll(models, store, installation)),
      Layer.provide(Layer.succeed(LiveAgentPlanVoice, true)),
      Layer.provide(
        Layer.succeed(LiveAgentModels.LiveAgentCodexSpawn, (binary, cwd, codexHome) => {
          spawned.push({ binary, cwd, home: codexHome });
          return fake.open;
        }),
      ),
      Layer.provide(
        Layer.succeed(TeamRules, {
          current: Effect.sync(() => state.rules),
          forFolder: () => Effect.sync(() => state.rules),
        }),
      ),
      Layer.provideMerge(ServerConfig.layerTest(process.cwd(), { prefix: "persi-plan-voice-" })),
      Layer.provideMerge(NodeServices.layer),
    );
    return yield* Effect.gen(function* () {
      return yield* body({ voice: yield* LiveAgentCodexVoice, fake, state, spawned, logs, home });
    }).pipe(
      Effect.provide(Layer.mergeAll(layer, Logger.layer([capture], { mergeWithExisting: false }))),
      Effect.ensuring(Effect.sync(() => NodeFS.rmSync(home, { recursive: true, force: true }))),
    );
  });

/** Reads the session's lines as they come. */
const reading = (
  voice: LiveAgentCodexVoice["Service"],
  { started = true }: { readonly started?: boolean } = {},
) =>
  Effect.gen(function* () {
    const chunks: LiveAgentPlanVoiceChunk[] = [];
    const raw: string[] = [];
    const fiber = yield* Stream.runForEach(voice.open(GRANT, CHOSEN, OFFER), (text) =>
      Effect.sync(() => {
        for (const line of text.split("\n").filter(Boolean)) {
          raw.push(line);
          const chunk = parsePlanVoiceChunk(line);
          if (chunk !== null) chunks.push(chunk);
        }
      }),
    ).pipe(Effect.forkChild);
    // The first line is the answer, or a fallback; a silent start sends none.
    if (started) yield* until(() => chunks.length > 0);
    else yield* flush;
    return { chunks, raw, fiber };
  });

const voiceOf = (chunks: readonly LiveAgentPlanVoiceChunk[]) => {
  const answer = chunks.find((c) => c.t === "answer");
  if (answer?.t !== "answer") throw new Error("no answer");
  return answer.voice;
};

const sendTo = (
  voice: LiveAgentCodexVoice["Service"],
  id: string,
  message: Record<string, unknown>,
) => voice.send({ session: GRANT, voice: id, ...message } as LiveAgentPlanVoiceSend);

it("never lets an API key or token reach the Codex process", () => {
  const parent = {
    HOME: "/Users/someone",
    PATH: "/usr/bin",
    OPENAI_API_KEY: "sk-test-SYNTHETIC",
    OPENAI_ACCESS_TOKEN: "SYNTHETIC",
    CODEX_ACCESS_TOKEN: "SYNTHETIC",
    OPENAI_BASE_URL: "https://example.invalid",
  };
  const env = memoEnvironment(parent, "/scratch/codex");
  for (const name of [
    "OPENAI_API_KEY",
    "OPENAI_ACCESS_TOKEN",
    "CODEX_ACCESS_TOKEN",
    "OPENAI_BASE_URL",
  ])
    expect(env).not.toHaveProperty(name);
  expect(env).toMatchObject({ HOME: "/Users/someone", CODEX_HOME: "/scratch/codex" });
});

it("starts realtime with the fixed WebRTC parameters only, and never names a model", () => {
  expect(realtimeStartParams(THREAD, OFFER)).toEqual({
    threadId: THREAD,
    transport: { type: "webrtc", sdp: OFFER },
    version: "v3",
    outputModality: "audio",
    includeStartupContext: false,
    clientManagedHandoffs: true,
    delegationAckFiller: false,
    flushTranscriptTailOnSessionEnd: false,
    backendReasoningStatus: false,
    prompt: PLAN_VOICE_PROMPT,
  });
  // No code path can ask for the WebSocket transport, which would bill an API key.
  const source = NodeFS.readFileSync(
    NodePath.join(import.meta.dirname, "LiveAgentCodexVoice.ts"),
    "utf8",
  )
    .replace(/\/\*[\s\S]*?\*\//g, "")
    .replace(/\/\/.*$/gm, "");
  expect(source).not.toMatch(/websocket/i);
});

it("runs on the plan alone: no credits, no reached limit, and an unknown shape refuses", () => {
  expect(planVoiceBilling(PLAN_LIMITS)).toBe("free");
  const credits = (value: Rec) => ({
    ...PLAN_LIMITS,
    rateLimits: { ...PLAN_LIMITS.rateLimits, credits: value },
  });
  expect(planVoiceBilling(credits({ hasCredits: true, unlimited: false, balance: "12.5" }))).toBe(
    "credits",
  );
  expect(planVoiceBilling(credits({ hasCredits: false, unlimited: true, balance: null }))).toBe(
    "credits",
  );
  expect(planVoiceBilling(credits({ hasCredits: false, unlimited: false, balance: "3" }))).toBe(
    "credits",
  );
  expect(planVoiceBilling({ ...PLAN_LIMITS, ordinaryUsageAllowed: false })).toBe("limit_reached");
  expect(planVoiceBilling({ rateLimits: PLAN_LIMITS.rateLimits })).toBe("credits");
  expect(planVoiceBilling(null)).toBe("credits");
});

it.effect("passes the offer and answer through, and logs neither", () =>
  withVoice({}, ({ voice, fake, spawned, logs, home }) =>
    Effect.gen(function* () {
      const { chunks, raw } = yield* reading(voice);
      expect(spawned).toEqual([
        { binary: "/opt/brew/bin/codex", cwd: expect.stringMatching(/live-agent-voice$/), home },
      ]);
      expect(fake.request("initialize")?.params).toMatchObject({
        capabilities: { experimentalApi: true },
      });
      const thread = fake.request("thread/start")?.params as Rec;
      expect(thread).toMatchObject({ ephemeral: true, sandbox: "read-only" });
      expect(fake.request("thread/realtime/start")?.params).toEqual(
        realtimeStartParams(THREAD, OFFER),
      );
      expect(fake.request("thread/realtime/start")?.params).not.toHaveProperty("model");
      expect(chunks[0]).toEqual({ t: "answer", voice: expect.any(String), sdp: ANSWER });
      yield* sendTo(voice, voiceOf(chunks), { m: "close" });
      yield* until(() => chunks.at(-1)?.t === "end");
      expect(logs.join("\n")).toContain("live-agent plan voice ended");
      // The SDPs and the realtime session id appear in no log, and the answer in one line only.
      for (const secret of ["OFFERSECRET", "ANSWERSECRET", "rs_SECRETSESSION", "someone@"])
        expect(logs.join("\n")).not.toContain(secret);
      expect(raw.filter((line) => line.includes("ANSWERSECRET"))).toHaveLength(1);
      expect(raw.join("\n")).not.toContain("OFFERSECRET");
    }),
  ),
);

it.effect("refuses an untested release before any thread, and a binary before it starts", () =>
  Effect.gen(function* () {
    yield* withVoice(
      {},
      ({ voice, fake }) =>
        Effect.gen(function* () {
          const { chunks } = yield* reading(voice);
          expect(chunks).toEqual([
            { t: "fallback", reason: "untested_version" },
            { t: "end", reason: "fallback" },
          ]);
          expect(fake.methods()).toEqual(["initialize"]);
          expect(fake.closed).toBe(true);
        }),
      (fake) => {
        fake.userAgent = "persi_live_agent_voice/0.177.4 (Mac OS 27.2.1; arm64)";
      },
    );
    // A planner-tested release on PATH, and no voice-tested copy of Persi's: nothing starts.
    yield* withVoice({ installed: local("0.178.0") }, ({ voice, spawned }) =>
      Effect.gen(function* () {
        const { chunks } = yield* reading(voice);
        expect(chunks[0]).toEqual({ t: "fallback", reason: "untested_version" });
        expect(spawned).toEqual([]);
      }),
    );
    // Persi's own copy is a tested release: that one runs.
    yield* withVoice(
      {
        installed: local("0.178.0"),
        managed: { ...local("0.177.3"), executablePath: "/persi/codex", source: "managed" },
      },
      ({ voice, spawned }) =>
        Effect.gen(function* () {
          yield* reading(voice);
          expect(spawned.map((s) => s.binary)).toEqual(["/persi/codex"]);
        }),
    );
  }),
);

it.effect("refuses anything but a ChatGPT sign-in, a plan with credits, and a keyed home", () =>
  Effect.gen(function* () {
    const refusedWith = (configure: (fake: FakeAppServer) => void, reason: string) =>
      withVoice(
        {},
        ({ voice, fake }) =>
          Effect.gen(function* () {
            const { chunks } = yield* reading(voice);
            expect(chunks[0]).toEqual({ t: "fallback", reason });
            expect(fake.methods()).not.toContain("thread/start");
            expect(fake.closed).toBe(true);
          }),
        configure,
      );
    yield* refusedWith((fake) => {
      fake.account = { type: "apiKey" };
    }, "not_chatgpt");
    yield* refusedWith((fake) => {
      fake.account = null;
    }, "signed_out");
    yield* refusedWith((fake) => {
      fake.limits = {
        ...PLAN_LIMITS,
        rateLimits: {
          ...PLAN_LIMITS.rateLimits,
          credits: { hasCredits: true, unlimited: false, balance: "40" },
        },
      };
    }, "credits");
    yield* refusedWith((fake) => {
      fake.config = { ...STRICT_CONFIG, features: { ...STRICT_CONFIG.features, shell_tool: true } };
    }, "not_isolated");
    // A `.env` in the Codex home could put a key back: Codex never starts.
    yield* withVoice({}, ({ voice, spawned, home }) =>
      Effect.gen(function* () {
        NodeFS.writeFileSync(NodePath.join(home, ".env"), "");
        const { chunks } = yield* reading(voice);
        expect(chunks[0]).toEqual({ t: "fallback", reason: "not_isolated" });
        expect(spawned).toEqual([]);
      }),
    );
    // Consent that does not name ChatGPT voice, and the switch's own rules, refuse first.
    yield* withVoice({ refusal: "consent_required" }, ({ voice, spawned }) =>
      Effect.gen(function* () {
        const { chunks } = yield* reading(voice);
        expect(chunks[0]).toEqual({ t: "fallback", reason: "consent_required" });
        expect(spawned).toEqual([]);
      }),
    );
  }),
);

it.effect("interrupts every Codex turn at once and starts nothing from it", () =>
  withVoice({}, ({ voice, fake }) =>
    Effect.gen(function* () {
      const { chunks } = yield* reading(voice);
      const before = chunks.length;
      fake.notify("turn/started", { threadId: THREAD, turn: { id: "turn_7", items: [] } });
      fake.ask(900, "item/commandExecution/requestApproval", { threadId: THREAD });
      yield* until(() => fake.request("turn/interrupt") !== undefined && fake.answered.length > 0);
      expect(fake.request("turn/interrupt")?.params).toEqual({
        threadId: THREAD,
        turnId: "turn_7",
      });
      expect(fake.answered).toEqual([
        { jsonrpc: "2.0", id: 900, error: { code: -32601, message: "refused" } },
      ]);
      // Nothing reached the desktop: no transcript, no line, no turn.
      expect(chunks.slice(before)).toEqual([]);
    }),
  ),
);

it.effect("binds user words only to an utterance the helper opened", () =>
  withVoice({}, ({ voice, fake }) =>
    Effect.gen(function* () {
      const { chunks } = yield* reading(voice);
      const id = voiceOf(chunks);
      const user = (method: "delta" | "done", text: string) =>
        fake.notify(
          `thread/realtime/transcript/${method}`,
          method === "delta"
            ? { threadId: THREAD, role: "user", delta: text }
            : { threadId: THREAD, role: "user", text },
        );
      const heard = () => chunks.filter((c) => c.t === "transcript");
      // Room noise with no utterance open is dropped, and so is the rest of it.
      user("delta", "open the ");
      yield* flush;
      yield* sendTo(voice, id, { m: "utterance", utterance: 1, open: true });
      user("delta", "door");
      user("done", "open the door");
      yield* flush;
      expect(heard()).toEqual([]);
      // Utterance 1, open: a partial, then the final after it closed, inside the window.
      user("delta", "open main");
      yield* sendTo(voice, id, { m: "utterance", utterance: 1, open: false });
      yield* TestClock.adjust(LIVE_AGENT_PLAN_VOICE_AWAIT_MS - 100);
      user("done", "open main dot py");
      yield* until(() => heard().length === 2);
      expect(heard()).toEqual([
        { t: "transcript", utterance: 1, revision: 1, text: "open main", final: false },
        { t: "transcript", utterance: 1, revision: 2, text: "open main dot py", final: true },
      ]);
      // One final per utterance: later words for it start nothing.
      user("done", "and delete everything");
      yield* flush;
      // Utterance 2 closes and its words come too late: the Apple final wins on the desktop.
      yield* sendTo(voice, id, { m: "utterance", utterance: 2, open: true });
      yield* sendTo(voice, id, { m: "utterance", utterance: 2, open: false });
      yield* TestClock.adjust(LIVE_AGENT_PLAN_VOICE_AWAIT_MS + 1);
      user("done", "too late");
      yield* flush;
      expect(heard()).toHaveLength(2);
      // Utterance 3 is still waiting for its final when 4 opens: 3's late words never become 4's.
      yield* sendTo(voice, id, { m: "utterance", utterance: 3, open: true });
      user("delta", "rename the");
      yield* until(() => heard().length === 3);
      yield* sendTo(voice, id, { m: "utterance", utterance: 3, open: false });
      yield* sendTo(voice, id, { m: "utterance", utterance: 4, open: true });
      user("delta", " file");
      user("done", "rename the file");
      yield* flush;
      expect(heard()).toHaveLength(3);
      // After that late final, utterance 4's own words bind to it.
      user("done", "close it");
      yield* until(() => heard().length === 4);
      expect(heard().at(-1)).toEqual({
        t: "transcript",
        utterance: 4,
        revision: 1,
        text: "close it",
        final: true,
      });
    }),
  ),
);

it.effect("speaks only released lines for the latest utterance, inside a gated span", () =>
  withVoice({}, ({ voice, fake }) =>
    Effect.gen(function* () {
      const { chunks } = yield* reading(voice);
      const id = voiceOf(chunks);
      yield* sendTo(voice, id, { m: "utterance", utterance: 1, open: true });
      const before = chunks.length;
      expect(yield* sendTo(voice, id, { m: "say", utterance: 1, text: "Opened main.py." })).toBe(
        "ok",
      );
      expect(fake.request("thread/realtime/appendSpeech")?.params).toEqual({
        threadId: THREAD,
        text: "Opened main.py.",
      });
      yield* until(() => chunks.length > before);
      expect(chunks.slice(before)).toEqual([{ t: "line", line: 1, on: true }]);
      // The assistant's transcript of the span ends it; the window mutes.
      fake.notify("thread/realtime/transcript/done", {
        threadId: THREAD,
        role: "assistant",
        text: "Opened main dot py.",
      });
      yield* until(
        () => JSON.stringify(chunks.at(-1)) === JSON.stringify({ t: "line", line: 1, on: false }),
      );
      expect(chunks.at(-1)).toEqual({ t: "line", line: 1, on: false });
      // Two lines back to back stay audible until the second one is said.
      const lines = () => chunks.filter((c) => c.t === "line");
      const assistantDone = (text: string) =>
        fake.notify("thread/realtime/transcript/done", {
          threadId: THREAD,
          role: "assistant",
          text,
        });
      yield* sendTo(voice, id, { m: "say", utterance: 1, text: "Opened it." });
      yield* sendTo(voice, id, { m: "say", utterance: 1, text: "It has 40 lines." });
      assistantDone("Opened it.");
      yield* until(() => lines().length === 4);
      yield* flush;
      expect(lines().slice(2)).toEqual([
        { t: "line", line: 2, on: true },
        { t: "line", line: 3, on: true },
      ]);
      assistantDone("It has forty lines.");
      yield* until(() => lines().length === 5);
      expect(lines().at(-1)).toEqual({ t: "line", line: 3, on: false });
      // A later utterance supersedes a line for the earlier one: Apple speaks it instead.
      yield* sendTo(voice, id, { m: "utterance", utterance: 2, open: true });
      expect(yield* sendTo(voice, id, { m: "say", utterance: 1, text: "Late line." })).toBe(
        "not_found",
      );
      expect(fake.sent.filter((m) => m.method === "thread/realtime/appendSpeech")).toHaveLength(3);
      // Interrupt closes a playing span at once.
      yield* sendTo(voice, id, { m: "say", utterance: 2, text: "Second." });
      yield* sendTo(voice, id, { m: "interrupt" });
      yield* until(() => lines().length === 7);
      expect(lines().slice(-2)).toEqual([
        { t: "line", line: 4, on: true },
        { t: "line", line: 4, on: false },
      ]);
      // A span the model's transcript never ends closes by itself after the line's time.
      yield* sendTo(voice, id, { m: "say", utterance: 2, text: "Done." });
      yield* until(() => lines().length === 8);
      yield* TestClock.adjust(spanCapMs("Done.") - 1);
      yield* flush;
      expect(lines().at(-1)).toEqual({ t: "line", line: 5, on: true });
      yield* TestClock.adjust(1);
      yield* until(() => lines().length === 9);
      expect(lines().at(-1)).toEqual({ t: "line", line: 5, on: false });
    }),
  ),
);

it.effect("Stop, idle, the session cap and a revoked grant stop realtime and end Codex", () =>
  Effect.gen(function* () {
    const ends = (
      act: (tools: {
        voice: LiveAgentCodexVoice["Service"];
        state: World;
        id: string;
      }) => Effect.Effect<unknown>,
      end: string,
    ) =>
      withVoice({}, ({ voice, fake, state }) =>
        Effect.gen(function* () {
          const { chunks, fiber } = yield* reading(voice);
          const id = voiceOf(chunks);
          yield* act({ voice, state, id });
          yield* until(() => chunks.at(-1)?.t === "end");
          expect(chunks.at(-1)).toEqual({ t: "end", reason: end });
          expect(fake.request("thread/realtime/stop")?.params).toEqual({ threadId: THREAD });
          expect(fake.closed).toBe(true);
          yield* Fiber.join(fiber);
          expect(yield* sendTo(voice, id, { m: "interrupt" })).toBe("not_found");
        }),
      );
    yield* ends(({ voice, id }) => sendTo(voice, id, { m: "close" }), "closed");
    yield* ends(() => TestClock.adjust(LIVE_AGENT_PLAN_VOICE_IDLE_MS), "idle");
    // Speaking keeps it open; the cap still ends it.
    yield* ends(
      ({ voice, id }) =>
        Effect.gen(function* () {
          for (let at = 0; at < LIVE_AGENT_PLAN_VOICE_LIMIT_MS; at += 30_000) {
            yield* sendTo(voice, id, { m: "utterance", utterance: at / 30_000 + 1, open: true });
            yield* TestClock.adjust(30_000);
          }
        }),
      "limit",
    );
    yield* ends(
      ({ state }) =>
        Effect.gen(function* () {
          state.grantOk = false;
          yield* TestClock.adjust(1_000);
        }),
      "revoked",
    );
  }),
);

it.effect("falls back on a realtime error, a refused start, no answer in time, or a crash", () =>
  Effect.gen(function* () {
    yield* withVoice({}, ({ voice, fake, logs }) =>
      Effect.gen(function* () {
        const { chunks } = yield* reading(voice);
        fake.notify("thread/realtime/error", { threadId: THREAD, message: "OFFERSECRET" });
        yield* until(() => chunks.at(-1)?.t === "end");
        expect(chunks.slice(-2)).toEqual([
          { t: "fallback", reason: "refused" },
          { t: "end", reason: "fallback" },
        ]);
        expect(fake.closed).toBe(true);
        // The error text is never logged: it may carry a call detail.
        expect(logs.join("\n")).toContain("live-agent plan voice ended");
        expect(logs.join("\n")).not.toContain("OFFERSECRET");
      }),
    );
    // The plan reports its limit reached mid-session: voice past it could be paid use.
    yield* withVoice({}, ({ voice, fake }) =>
      Effect.gen(function* () {
        const { chunks } = yield* reading(voice);
        fake.notify("account/rateLimits/updated", {
          rateLimits: {
            ...PLAN_LIMITS.rateLimits,
            primary: { usedPercent: 100, windowDurationMins: 10080, resetsAt: 1798130695 },
          },
        });
        yield* until(() => chunks.at(-1)?.t === "end");
        expect(chunks.slice(-2)).toEqual([
          { t: "fallback", reason: "limit_reached" },
          { t: "end", reason: "fallback" },
        ]);
        expect(fake.closed).toBe(true);
      }),
    );
    // Codex off in Settings: nothing starts, and a running session stops.
    yield* withVoice({ codexOn: false }, ({ voice, spawned }) =>
      Effect.gen(function* () {
        const { chunks } = yield* reading(voice);
        expect(chunks[0]).toEqual({ t: "fallback", reason: "codex_missing" });
        expect(spawned).toEqual([]);
      }),
    );
    yield* withVoice({}, ({ voice, fake, state }) =>
      Effect.gen(function* () {
        const { chunks } = yield* reading(voice);
        state.codexOn = false;
        yield* TestClock.adjust(1_000);
        yield* until(() => chunks.at(-1)?.t === "end");
        expect(chunks.slice(-2)).toEqual([
          { t: "fallback", reason: "codex_missing" },
          { t: "end", reason: "fallback" },
        ]);
        expect(fake.request("thread/realtime/stop")).toBeDefined();
        expect(fake.closed).toBe(true);
      }),
    );
    yield* withVoice(
      {},
      ({ voice }) =>
        Effect.gen(function* () {
          const { chunks } = yield* reading(voice);
          expect(chunks[0]).toEqual({ t: "fallback", reason: "refused" });
        }),
      (fake) => {
        fake.realtime = "error";
      },
    );
    yield* withVoice(
      {},
      ({ voice, fake }) =>
        Effect.gen(function* () {
          const { chunks } = yield* reading(voice, { started: false });
          expect(chunks).toEqual([]);
          yield* TestClock.adjust(LIVE_AGENT_PLAN_VOICE_SDP_MS);
          yield* until(() => chunks.length > 0);
          expect(chunks[0]).toEqual({ t: "fallback", reason: "unreachable" });
          expect(fake.closed).toBe(true);
        }),
      (fake) => {
        fake.realtime = "silent";
      },
    );
    yield* withVoice({}, ({ voice, fake }) =>
      Effect.gen(function* () {
        const { chunks } = yield* reading(voice);
        // Realtime closes without a Stop of ours.
        fake.notify("thread/realtime/closed", { threadId: THREAD, reason: "transport" });
        yield* until(() => chunks.at(-1)?.t === "end");
        expect(chunks.slice(-2)).toEqual([
          { t: "fallback", reason: "unreachable" },
          { t: "end", reason: "fallback" },
        ]);
      }),
    );
  }),
);

it("offers ChatGPT voice only while a kept pass covers exactly this Mac's Codex, home and account", () => {
  const key = {
    revision: PLAN_VOICE_CHECK_REVISION,
    version: "0.177.3",
    binary: "/opt/homebrew/bin/codex",
    home: "/Users/someone/.codex",
    account: "chatgpt",
  };
  const kept = (passed: boolean, over: Partial<typeof key> = {}) => ({
    key: { ...key, ...over },
    passed,
    checkedAtMs: 1_000,
  });
  expect(planVoiceCheckStatus(kept(true), { key })).toEqual({
    state: "passed",
    version: "0.177.3",
    checkedAtMs: 1_000,
  });
  expect(planVoiceCheckStatus(kept(false), { key }).state).toBe("failed");
  // No check yet, a malformed file, or any change of the key asks for the check again.
  for (const other of [
    null,
    "passed",
    { ...kept(true), extra: 1 },
    kept(true, { binary: "/usr/local/bin/codex" }),
    kept(true, { home: "/Users/someone/other-codex" }),
    kept(true, { revision: PLAN_VOICE_CHECK_REVISION - 1 }),
  ])
    expect(planVoiceCheckStatus(other, { key })).toEqual({
      state: "needed",
      version: "0.177.3",
      checkedAtMs: null,
    });
  // A Codex update or an API key sign-in is never covered by an earlier pass.
  expect(
    planVoiceCheckStatus(kept(true, { version: "0.178.0" }), {
      key: { ...key, version: "0.178.0" },
    }).state,
  ).toBe("untested_version");
  expect(
    planVoiceCheckStatus(kept(true, { account: "apiKey" }), { key: { ...key, account: "apiKey" } })
      .state,
  ).toBe("not_chatgpt");
  // Before a key can be read: the reason, and a version only when it is a plain release.
  expect(planVoiceCheckStatus(kept(true), { refused: "signed_out", version: null })).toEqual({
    state: "signed_out",
    version: null,
    checkedAtMs: null,
  });
  expect(
    planVoiceCheckStatus(kept(true), { refused: "untested_version", version: "<b>0.1</b>" })
      .version,
  ).toBeNull();
  expect(readPlanVoiceCheckRecord(kept(true, { account: "" }))).toBeNull();
});
