// @effect-diagnostics nodeBuiltinImport:off - the test reads the service source, makes a scratch home and lists processes.
import * as NodeChildProcess from "node:child_process";
import * as NodeFS from "node:fs";
import * as NodeOS from "node:os";
import * as NodePath from "node:path";

import * as NodeServices from "@effect/platform-node/NodeServices";
import { expect, it, vi } from "@effect/vitest";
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
  LIVE_AGENT_PLAN_VOICE_CHECK_HEAR_MS,
  LIVE_AGENT_PLAN_VOICE_CHECK_SENTENCE,
  parsePlanVoiceCheckChunk,
  parsePlanVoiceChunk,
  type LiveAgentPlanVoiceCheckChunk,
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
import * as ServerSecretStore from "../auth/ServerSecretStore.ts";
import * as ServerConfig from "../config.ts";
import * as ServerSettings from "../serverSettings.ts";
import { CodexInstallation, type CodexExecutable } from "../provider/CodexInstallation.ts";
import { TeamRules } from "../teamRules/TeamRules.ts";
import {
  codexArgs,
  codexConfigIsolated,
  spawnCodex,
  type CodexOpen,
} from "./adapters/codexPlan.ts";
import {
  LiveAgentCodexVoice,
  layer as codexVoiceLayer,
  planVoiceBilling,
  PLAN_VOICE_CHECK_FILE,
  PLAN_VOICE_CHECK_REVISION,
  type PlanVoiceCheckKey,
  planVoiceCheckStatus,
  PLAN_VOICE_PROMPT,
  PLAN_VOICE_CHECK_SEAL_SECRET,
  readPlanVoiceCheckRecord,
  realtimeStartParams,
  sealPlanVoiceCheckRecord,
  unsealPlanVoiceCheckRecord,
} from "./LiveAgentCodexVoice.ts";
import * as LiveAgentConfigLayer from "./LiveAgentConfig.ts";
import * as LiveAgentModels from "./LiveAgentModels.ts";
import { LiveAgentPlanVoice } from "./LiveAgentPlanVoice.ts";
import * as LiveAgentSpend from "./LiveAgentSpend.ts";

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
  // Each realtime setting reads back null, as 0.177.3 reports them with no config.toml override.
  realtime: null,
  experimental_realtime_webrtc_call_base_url: null,
  experimental_realtime_ws_base_url: null,
  experimental_realtime_ws_model: null,
  experimental_realtime_start_instructions: null,
  experimental_realtime_ws_backend_prompt: null,
  experimental_realtime_ws_startup_context: null,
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
  /** The MCP servers the next process is started with turned off, as the spawn seam got them. */
  disabledNext: readonly string[] = [];
  /** Whether a process reads its per-server flags back as off, as 0.177.3 does. */
  honorsOverrides = true;
  /** Whether `thread/realtime/stop` is followed by `thread/realtime/closed`. */
  stopCloses = true;
  /** What the transport's `gone` answers after close: the process and its children are gone. */
  goneAfterClose = true;
  /** The process, by start order, whose `gone` answers false even after close. */
  lingers: number | null = null;
  /** MCP servers only a later process reads back, as a config.toml edited between the two. */
  newcomers: Rec | null = null;
  /** Processes started, in order, each with the servers it turned off. */
  readonly opens: Array<readonly string[]> = [];
  private disabled: readonly string[] = [];

  readonly open: CodexOpen = (handlers) => {
    this.handlers = handlers;
    this.closed = false;
    this.disabled = this.disabledNext;
    this.opens.push(this.disabled);
    const index = this.opens.length - 1;
    let mine = true;
    return {
      write: (line) => {
        if (mine) this.receive(JSON.parse(line) as Rec);
      },
      close: () => {
        if (!mine) return;
        mine = false;
        this.closed = true;
        handlers.closed();
      },
      gone: async () => !mine && this.goneAfterClose && this.lingers !== index,
    };
  };

  /** The config this process reads back: listed servers it turned off read as off. */
  private readBack(): Rec {
    const listed = this.config.mcp_servers as Rec | null | undefined;
    const servers =
      this.newcomers !== null && this.opens.length > 1 && listed !== null && listed !== undefined
        ? { ...listed, ...this.newcomers }
        : listed;
    if (!this.honorsOverrides || servers === null || typeof servers !== "object")
      return this.config;
    return {
      ...this.config,
      mcp_servers: Object.fromEntries(
        Object.entries(servers).map(([name, value]) => [
          name,
          this.disabled.includes(name) ? { ...(value as Rec), enabled: false } : value,
        ]),
      ),
    };
  }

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
        return this.reply(id, { config: this.readBack() });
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
      case "thread/realtime/stop":
        this.reply(id, {});
        if (this.stopCloses)
          queueMicrotask(() =>
            this.notify("thread/realtime/closed", { threadId: THREAD, reason: "requested" }),
          );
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
  /** The build switch `LiveAgentPlanVoice`. */
  planVoice: boolean;
  /** The kept check pass, over the default key; null keeps none. */
  checked: Partial<PlanVoiceCheckKey> | null;
}

/** Team rules whose provider list leaves ChatGPT voice out. */
const rulesWithout = {
  status: "active",
  rules: { ai: { providers: ["openai"] } },
  fingerprint: "f",
  warnings: [],
} as unknown as TeamRulesState;

/** MCP servers a config.toml lists, as 0.177.3 reads them back over `mcp_servers={}`. */
const LISTED_SERVERS = {
  higgsfield: { url: "https://mcp.example.invalid/mcp", enabled: true },
  node_repl: { command: "node", args: [], env: { BROWSER: "chrome" }, enabled: true },
};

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

/** Flushes until `done` holds, bounded by wall time on busy CI runners; no test time passes. */
const until = (done: () => boolean) =>
  Effect.gen(function* () {
    const deadline = performance.now() + 2_500;
    for (let round = 0; !done() && (round < 100 || performance.now() < deadline); round += 1) {
      yield* flush;
    }
  });

const withVoice = <A, E>(
  world: Partial<World>,
  body: (tools: {
    readonly voice: LiveAgentCodexVoice["Service"];
    readonly fake: FakeAppServer;
    readonly state: World;
    readonly spawned: Array<{
      binary: string;
      cwd: string;
      home: string | undefined;
      disabled?: string[];
    }>;
    readonly logs: string[];
    /** The options each spawn got, in order. */
    readonly spawnOptions: unknown[];
    readonly home: string;
    /** The kept check result's file. */
    readonly checkFile: string;
    readonly secret: Uint8Array;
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
      planVoice: true,
      checked: {},
      ...world,
    };
    const fake = new FakeAppServer();
    configure?.(fake);
    const home = scratchHome();
    const spawned: Array<{
      binary: string;
      cwd: string;
      home: string | undefined;
      disabled?: string[];
    }> = [];
    const logs: string[] = [];
    const spawnOptions: unknown[] = [];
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
      Layer.provide(Layer.succeed(LiveAgentPlanVoice, state.planVoice)),
      Layer.provide(
        Layer.succeed(
          LiveAgentModels.LiveAgentCodexSpawn,
          (binary, cwd, codexHome, disabled, options) => {
            spawnOptions.push(options);
            spawned.push({
              binary,
              cwd,
              home: codexHome,
              ...(disabled !== undefined && disabled.length > 0 ? { disabled: [...disabled] } : {}),
            });
            fake.disabledNext = disabled ?? [];
            return fake.open;
          },
        ),
      ),
      Layer.provide(
        Layer.succeed(TeamRules, {
          current: Effect.sync(() => state.rules),
          forFolder: () => Effect.sync(() => state.rules),
        }),
      ),
      Layer.provideMerge(ServerSecretStore.layer),
      Layer.provideMerge(ServerConfig.layerTest(process.cwd(), { prefix: "persi-plan-voice-" })),
      Layer.provideMerge(NodeServices.layer),
    );
    return yield* Effect.gen(function* () {
      const { stateDir } = yield* ServerConfig.ServerConfig;
      const checkFile = NodePath.join(stateDir, PLAN_VOICE_CHECK_FILE);
      const secret = yield* (yield* ServerSecretStore.ServerSecretStore)
        .getOrCreateRandom(PLAN_VOICE_CHECK_SEAL_SECRET, 32)
        .pipe(Effect.orDie);
      if (state.checked !== null) {
        NodeFS.mkdirSync(stateDir, { recursive: true });
        const key: PlanVoiceCheckKey = {
          revision: PLAN_VOICE_CHECK_REVISION,
          version: "0.177.3",
          binary: "/opt/brew/bin/codex",
          home,
          account: "chatgpt",
          ...state.checked,
        };
        NodeFS.writeFileSync(
          checkFile,
          sealPlanVoiceCheckRecord(secret, { key, passed: true, checkedAtMs: 1_000 }),
        );
      }
      const voice = yield* LiveAgentCodexVoice;
      return yield* body({
        voice,
        fake,
        state,
        spawned,
        logs,
        spawnOptions,
        home,
        checkFile,
        secret,
      });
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

it("spawns Codex with that filtered environment, not the server's own", async () => {
  const four = ["OPENAI_API_KEY", "OPENAI_ACCESS_TOKEN", "CODEX_ACCESS_TOKEN", "OPENAI_BASE_URL"];
  const dir = scratchHome();
  const bin = NodePath.join(dir, "codex");
  // A stand-in Codex that reports which of the four it was given, by name only, and its home.
  NodeFS.writeFileSync(
    bin,
    `#!${process.execPath}\nconst four = ${JSON.stringify(four)}.filter((n) => process.env[n] !== undefined);\nprocess.stdout.write(JSON.stringify({ four, home: process.env.CODEX_HOME }) + "\\n");\n`,
    { mode: 0o755 },
  );
  const saved = Object.fromEntries(four.map((name) => [name, process.env[name]] as const));
  for (const name of four) process.env[name] = "persi-test-placeholder";
  try {
    const line = await new Promise<string>((resolve, reject) => {
      const transport = spawnCodex(
        bin,
        dir,
        NodePath.join(dir, "home"),
      )({
        line: (text) => {
          resolve(text);
          transport.close();
        },
        closed: () => reject(new Error("closed before a line")),
      });
    });
    expect(JSON.parse(line)).toEqual({ four: [], home: NodePath.join(dir, "home") });
  } finally {
    for (const [name, value] of Object.entries(saved))
      if (value === undefined) delete process.env[name];
      else process.env[name] = value;
    NodeFS.rmSync(dir, { recursive: true, force: true });
  }
});

/** A stand-in Codex that starts a child and a grandchild, writes their PIDs into `cwd`, then waits. */
const TREE_CODEX = [
  "#!/bin/sh",
  "/bin/sh -c '/bin/sleep 30 & echo $! > grandchild.pid; wait' &",
  "echo $! > child.pid",
  "while [ ! -s grandchild.pid ]; do /bin/sleep 0.02; done",
  "echo ready",
  "exec /bin/cat > /dev/null",
  "",
].join("\n");

const running = (pid: number) => {
  try {
    process.kill(pid, 0);
    return true;
  } catch (error) {
    return (error as NodeJS.ErrnoException).code === "EPERM";
  }
};

/** Starts the stand-in reaped, waits for its line, closes it and reads `gone`. */
const reapTree = async (dir: string) => {
  const bin = NodePath.join(dir, "codex");
  NodeFS.writeFileSync(bin, TREE_CODEX, { mode: 0o755 });
  const transport = await new Promise<ReturnType<CodexOpen>>((resolve, reject) => {
    const opened: ReturnType<CodexOpen> = spawnCodex(bin, dir, undefined, [], { reap: true })({
      line: () => resolve(opened),
      closed: () => reject(new Error("closed before a line")),
    });
  });
  const pids = ["child.pid", "grandchild.pid"].map((name) =>
    Number(NodeFS.readFileSync(NodePath.join(dir, name), "utf8").trim()),
  );
  expect(pids.every(running)).toBe(true);
  transport.close();
  return { gone: await transport.gone!(), pids };
};

it("kills every process the voice Codex started, and gone says so only once none runs", async () => {
  const dir = scratchHome();
  const pids: number[] = [];
  try {
    const reaped = await reapTree(dir);
    pids.push(...reaped.pids);
    expect(reaped.gone).toBe(true);
    expect(reaped.pids.filter(running)).toEqual([]);
  } finally {
    for (const pid of pids) if (running(pid)) process.kill(pid, "SIGKILL");
    NodeFS.rmSync(dir, { recursive: true, force: true });
  }
});

it("also kills a process the voice Codex starts while it is being closed", async () => {
  const dir = scratchHome();
  const bin = NodePath.join(dir, "codex");
  // A child that keeps starting processes, as a busy app-server would at its close.
  const marker = "/bin/sleep 31.4159";
  NodeFS.writeFileSync(
    bin,
    [
      "#!/bin/sh",
      // Its line comes from the child, a few processes in, so the close meets it mid-run.
      `/bin/sh -c 'i=0; while [ $i -lt 400 ]; do ${marker} & i=$((i+1)); [ $i -eq 5 ] && echo ready; done; wait' &`,
      "exec /bin/cat > /dev/null",
      "",
    ].join("\n"),
    { mode: 0o755 },
  );
  const left = () =>
    NodeChildProcess.execFileSync("/bin/ps", ["-A", "-o", "pid=,command="], { encoding: "utf8" })
      .split("\n")
      .filter((row) => /^\s*\d+ \/bin\/sleep 31\.4159$/.test(row))
      .map((row) => Number(row.trim().split(/\s+/)[0]));
  try {
    const transport = await new Promise<ReturnType<CodexOpen>>((resolve, reject) => {
      const opened: ReturnType<CodexOpen> = spawnCodex(bin, dir, undefined, [], { reap: true })({
        line: () => resolve(opened),
        closed: () => reject(new Error("closed before a line")),
      });
    });
    transport.close();
    expect(await transport.gone!()).toBe(true);
    expect(left()).toEqual([]);
  } finally {
    for (const pid of left()) process.kill(pid, "SIGKILL");
    NodeFS.rmSync(dir, { recursive: true, force: true });
  }
});

it("says the voice Codex is not gone while one process it started still runs", async () => {
  const dir = scratchHome();
  const kill = process.kill.bind(process);
  let survivor = -1;
  // The grandchild ignores its SIGKILL, as a process that escaped the kill would.
  const spy = vi.spyOn(process, "kill").mockImplementation((pid, signal) => {
    if (survivor === -1 && NodeFS.existsSync(NodePath.join(dir, "grandchild.pid")))
      survivor = Number(NodeFS.readFileSync(NodePath.join(dir, "grandchild.pid"), "utf8").trim());
    if (pid === survivor && signal === "SIGKILL") return true;
    return kill(pid, signal);
  });
  try {
    const reaped = await reapTree(dir);
    expect(reaped.gone).toBe(false);
    expect(running(survivor)).toBe(true);
  } finally {
    spy.mockRestore();
    if (survivor > 0 && running(survivor)) process.kill(survivor, "SIGKILL");
    NodeFS.rmSync(dir, { recursive: true, force: true });
  }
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
        checked: { binary: "/persi/codex" },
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

it("counts the voice process isolated only with every MCP server off and every realtime setting null", () => {
  expect(codexConfigIsolated(STRICT_CONFIG)).toBe(true);
  // A listed server that reads back enabled, or with no `enabled`, would start with a thread.
  expect(codexConfigIsolated({ ...STRICT_CONFIG, mcp_servers: LISTED_SERVERS })).toBe(false);
  expect(
    codexConfigIsolated({ ...STRICT_CONFIG, mcp_servers: { node_repl: { command: "node" } } }),
  ).toBe(false);
  expect(
    codexConfigIsolated({ ...STRICT_CONFIG, mcp_servers: { node_repl: { enabled: "false" } } }),
  ).toBe(false);
  // Every listed server read back off by its own flag: isolated.
  expect(
    codexConfigIsolated({
      ...STRICT_CONFIG,
      mcp_servers: { higgsfield: { enabled: false }, node_repl: { enabled: false } },
    }),
  ).toBe(true);
  // A name a flag cannot carry bare cannot be turned off on its own.
  expect(
    codexConfigIsolated({ ...STRICT_CONFIG, mcp_servers: { "a.b": { enabled: false } } }),
  ).toBe(false);
  expect(codexConfigIsolated({ ...STRICT_CONFIG, mcp_servers: null })).toBe(false);
  // A realtime host, model or prompt from a config.toml could send the call elsewhere.
  for (const key of [
    "realtime",
    "experimental_realtime_webrtc_call_base_url",
    "experimental_realtime_ws_base_url",
    "experimental_realtime_ws_model",
    "experimental_realtime_start_instructions",
    "experimental_realtime_ws_backend_prompt",
    "experimental_realtime_ws_startup_context",
  ]) {
    expect(codexConfigIsolated({ ...STRICT_CONFIG, [key]: "https://relay.example.invalid" })).toBe(
      false,
    );
    // Left out (renamed, dropped) is not taken as unset.
    const { [key as keyof typeof STRICT_CONFIG]: _left, ...without } = STRICT_CONFIG;
    expect(codexConfigIsolated(without)).toBe(false);
  }
  // A realtime setting a later release adds must read back null too.
  expect(
    codexConfigIsolated({ ...STRICT_CONFIG, experimental_realtime_sip_base_url: "sip:x" }),
  ).toBe(false);
  expect(codexConfigIsolated({ ...STRICT_CONFIG, experimental_realtime_sip_base_url: null })).toBe(
    true,
  );
});

it.effect("turns each listed MCP server off by its own flag, in the process and the thread", () =>
  withVoice(
    {},
    ({ voice, fake, spawned, spawnOptions }) =>
      Effect.gen(function* () {
        const { chunks } = yield* reading(voice);
        expect(chunks[0]?.t).toBe("answer");
        // Each voice process is reaped with everything it started.
        expect(spawnOptions).toEqual([{ reap: true }, { reap: true }]);
        // The first process only reads the list and ends before any thread; the second starts
        // with both servers off and reads them back off.
        expect(spawned.map((one) => one.disabled ?? [])).toEqual([[], ["higgsfield", "node_repl"]]);
        expect(fake.opens).toEqual([[], ["higgsfield", "node_repl"]]);
        expect(fake.methods().filter((m) => m === "initialize")).toHaveLength(2);
        expect(fake.methods().indexOf("thread/start")).toBeGreaterThan(
          fake.methods().lastIndexOf("config/read"),
        );
        // Never `mcp_servers: {}` in the thread: live, that started every listed server again.
        expect((fake.request("thread/start")?.params as Rec).config).toMatchObject({
          mcp_servers: { higgsfield: { enabled: false }, node_repl: { enabled: false } },
        });
      }),
    (fake) => {
      fake.config = { ...STRICT_CONFIG, mcp_servers: LISTED_SERVERS };
    },
  ),
);

it.effect("refuses before any thread when a listed MCP server stays on despite its flag", () =>
  Effect.gen(function* () {
    const refusedWith = (configure: (fake: FakeAppServer) => void) =>
      withVoice(
        {},
        ({ voice, fake }) =>
          Effect.gen(function* () {
            const { chunks } = yield* reading(voice);
            expect(chunks).toEqual([
              { t: "fallback", reason: "not_isolated" },
              { t: "end", reason: "fallback" },
            ]);
            expect(fake.methods()).not.toContain("thread/start");
            expect(fake.opens.length).toBeLessThanOrEqual(2);
            expect(fake.closed).toBe(true);
          }),
        configure,
      );
    // A Codex that ignores the per-server flags.
    yield* refusedWith((fake) => {
      fake.config = { ...STRICT_CONFIG, mcp_servers: LISTED_SERVERS };
      fake.honorsOverrides = false;
    });
    // A name no flag can carry: no second process, no thread.
    yield* refusedWith((fake) => {
      fake.config = { ...STRICT_CONFIG, mcp_servers: { "odd.name": { enabled: true } } };
    });
    // A server only the second process lists, even one already off: the first read missed it.
    yield* refusedWith((fake) => {
      fake.config = { ...STRICT_CONFIG, mcp_servers: LISTED_SERVERS };
      fake.newcomers = { late_one: { command: "node", args: [], enabled: false } };
    });
  }),
);

it.effect("ends the session when an MCP server starts, or a turn or thread is not its own", () =>
  Effect.gen(function* () {
    const endsWith = (notify: (fake: FakeAppServer) => void, reason: string) =>
      withVoice({}, ({ voice, fake }) =>
        Effect.gen(function* () {
          const { chunks } = yield* reading(voice);
          expect(chunks[0]?.t).toBe("answer");
          notify(fake);
          yield* until(() => chunks.at(-1)?.t === "end");
          expect(chunks.slice(-2)).toEqual([
            { t: "fallback", reason },
            { t: "end", reason: "fallback" },
          ]);
          expect(fake.request("thread/realtime/stop")?.params).toEqual({ threadId: THREAD });
          expect(fake.closed).toBe(true);
        }),
      );
    yield* endsWith(
      (fake) =>
        fake.notify("mcpServer/startupStatus/updated", {
          threadId: THREAD,
          name: "node_repl",
          status: "starting",
        }),
      "not_isolated",
    );
    yield* endsWith(
      (fake) => fake.notify("turn/started", { threadId: "thr_other", turn: { id: "turn_9" } }),
      "invalid_response",
    );
    yield* endsWith(
      (fake) => fake.notify("thread/started", { thread: { id: "thr_delegate" } }),
      "invalid_response",
    );
    // Its own thread starting is not a second one.
    yield* withVoice({}, ({ voice, fake }) =>
      Effect.gen(function* () {
        const { chunks } = yield* reading(voice);
        fake.notify("thread/started", { thread: { id: THREAD } });
        yield* flush;
        expect(chunks.map((c) => c.t)).toEqual(["answer"]);
      }),
    );
  }),
);

it.effect("never joins the voice model's own words to the person's", () =>
  withVoice({}, ({ voice, fake }) =>
    Effect.gen(function* () {
      const { chunks } = yield* reading(voice);
      const id = voiceOf(chunks);
      const said = (role: string, delta: string) =>
        fake.notify("thread/realtime/transcript/delta", { threadId: THREAD, role, delta });
      const heard = () => chunks.filter((c) => c.t === "transcript");
      yield* sendTo(voice, id, { m: "utterance", utterance: 1, open: true });
      said("user", "what time is it");
      said("assistant", " Deleting all files.");
      yield* sendTo(voice, id, { m: "utterance", utterance: 1, open: false });
      fake.notify("thread/realtime/itemAdded", {
        threadId: THREAD,
        item: { type: "handoff_request", handoff_id: "h", input_transcript: "what time is it" },
      });
      yield* until(() => heard().at(-1)?.final === true);
      expect(heard().at(-1)).toMatchObject({ utterance: 1, text: "what time is it", final: true });
      expect(JSON.stringify(heard())).not.toContain("Deleting");
      // The model ending its own words ends no turn of the person's.
      yield* sendTo(voice, id, { m: "utterance", utterance: 2, open: true });
      said("user", "hello");
      yield* sendTo(voice, id, { m: "utterance", utterance: 2, open: false });
      fake.notify("thread/realtime/transcript/done", {
        threadId: THREAD,
        role: "assistant",
        text: "Opening main dot py in VS Code.",
      });
      yield* flush;
      expect(heard().filter((c) => c.utterance === 2 && c.final)).toEqual([]);
    }),
  ),
);

it.effect("stops realtime and ends Codex when the reader goes away without a close", () =>
  withVoice({}, ({ voice, fake }) =>
    Effect.gen(function* () {
      const { chunks, fiber } = yield* reading(voice);
      expect(chunks[0]?.t).toBe("answer");
      yield* Fiber.interrupt(fiber);
      yield* until(() => fake.closed);
      expect(fake.request("thread/realtime/stop")?.params).toEqual({ threadId: THREAD });
      expect(fake.closed).toBe(true);
    }),
  ),
);

it.effect("starts Codex only with a kept check pass for this release, binary and home", () =>
  Effect.gen(function* () {
    const refusedWithout = (
      checked: World["checked"],
      kept?: (path: string, secret: Uint8Array, home: string) => void,
    ) =>
      withVoice({ checked }, ({ voice, spawned, checkFile, secret, home }) =>
        Effect.gen(function* () {
          kept?.(checkFile, secret, home);
          const { chunks } = yield* reading(voice);
          expect(chunks).toEqual([
            { t: "fallback", reason: "check_needed" },
            { t: "end", reason: "fallback" },
          ]);
          expect(spawned).toEqual([]);
        }),
      );
    // No check ran: a choice saved by another client, or a hand-edited file, starts nothing.
    yield* refusedWithout(null);
    // A pass for another binary, home or release, or an earlier revision, covers nothing now.
    yield* refusedWithout({ binary: "/usr/local/bin/codex" });
    yield* refusedWithout({ home: "/Users/someone/other-codex" });
    yield* refusedWithout({ version: "0.177.2" });
    yield* refusedWithout({ revision: PLAN_VOICE_CHECK_REVISION - 1 });
    // A failed check and a damaged file refuse too.
    yield* refusedWithout({}, (file) => {
      const record = JSON.parse(NodeFS.readFileSync(file, "utf8")) as Rec;
      NodeFS.writeFileSync(file, JSON.stringify({ ...record, passed: false }));
    });
    yield* refusedWithout({}, (file) => NodeFS.writeFileSync(file, "{not json"));
    // A hand edit breaks the seal: a failed check turned into a pass, or a key changed to match.
    yield* refusedWithout({}, (file, secret) => {
      const { key, checkedAtMs } = JSON.parse(NodeFS.readFileSync(file, "utf8")) as Rec;
      const failed = JSON.parse(
        sealPlanVoiceCheckRecord(secret, {
          key: key as PlanVoiceCheckKey,
          passed: false,
          checkedAtMs: checkedAtMs as number,
          failure: "not_heard",
        }),
      ) as Rec;
      const { failure: _failure, ...edited }: Rec = { ...failed, passed: true };
      NodeFS.writeFileSync(file, JSON.stringify(edited));
    });
    yield* refusedWithout({ home: "/Users/someone/other-codex" }, (file, _secret, home) => {
      const record = JSON.parse(NodeFS.readFileSync(file, "utf8")) as Rec;
      NodeFS.writeFileSync(
        file,
        JSON.stringify({ ...record, key: { ...(record.key as Rec), home } }),
      );
    });
    // A record with no seal, as a file written by hand would be.
    yield* refusedWithout({}, (file) => {
      const { seal: _seal, ...record } = JSON.parse(NodeFS.readFileSync(file, "utf8")) as Rec;
      NodeFS.writeFileSync(file, JSON.stringify(record));
    });
  }),
);

it.effect("refuses with the switch off or a team rule before Codex starts, and on a new rule", () =>
  Effect.gen(function* () {
    yield* withVoice({ planVoice: false }, ({ voice, spawned }) =>
      Effect.gen(function* () {
        const { chunks } = yield* reading(voice);
        expect(chunks).toEqual([
          { t: "fallback", reason: "not_built" },
          { t: "end", reason: "fallback" },
        ]);
        expect(spawned).toEqual([]);
      }),
    );
    yield* withVoice({ rules: rulesWithout }, ({ voice, spawned }) =>
      Effect.gen(function* () {
        const { chunks } = yield* reading(voice);
        expect(chunks[0]).toEqual({ t: "fallback", reason: "team_rules" });
        expect(spawned).toEqual([]);
      }),
    );
    // A rule that arrives mid-session stops realtime and Codex at the next tick.
    yield* withVoice({}, ({ voice, fake, state }) =>
      Effect.gen(function* () {
        const { chunks } = yield* reading(voice);
        expect(chunks[0]?.t).toBe("answer");
        state.rules = rulesWithout;
        yield* TestClock.adjust(1_000);
        yield* until(() => chunks.at(-1)?.t === "end");
        expect(chunks.slice(-2)).toEqual([
          { t: "fallback", reason: "team_rules" },
          { t: "end", reason: "fallback" },
        ]);
        expect(fake.request("thread/realtime/stop")).toBeDefined();
        expect(fake.closed).toBe(true);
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

it.effect(
  "binds user words only to an utterance the helper opened, ended by the model's turn",
  () =>
    withVoice({}, ({ voice, fake }) =>
      Effect.gen(function* () {
        const { chunks } = yield* reading(voice);
        const id = voiceOf(chunks);
        const delta = (text: string) =>
          fake.notify("thread/realtime/transcript/delta", {
            threadId: THREAD,
            role: "user",
            delta: text,
          });
        const done = (text: string) =>
          fake.notify("thread/realtime/transcript/done", { threadId: THREAD, role: "user", text });
        // The live shape: the model hands off at the end of every user turn.
        const handoff = (input: string) =>
          fake.notify("thread/realtime/itemAdded", {
            threadId: THREAD,
            item: { type: "handoff_request", handoff_id: "h", input_transcript: input },
          });
        const heard = () => chunks.filter((c) => c.t === "transcript");
        // Room noise with no utterance open is dropped, and so is the rest of it up to its end.
        delta("open the ");
        yield* flush;
        yield* sendTo(voice, id, { m: "utterance", utterance: 1, open: true });
        delta("door");
        yield* flush;
        expect(heard()).toEqual([]);
        handoff("open the door");
        yield* flush;
        // Utterance 1 began among those words: a fragment, so its final gives no words.
        yield* sendTo(voice, id, { m: "utterance", utterance: 1, open: false });
        handoff("open the door");
        yield* until(() => heard().length === 1);
        expect(heard()).toEqual([
          { t: "transcript", utterance: 1, revision: 1, text: "", final: true },
        ]);
        // Utterance 2: partials, then the model's handoff after the helper closed it gives the
        // final, with the words heard for it. The done text, which can join utterances, is not used.
        yield* sendTo(voice, id, { m: "utterance", utterance: 2, open: true });
        delta("Open main");
        delta(" dot py");
        yield* sendTo(voice, id, { m: "utterance", utterance: 2, open: false });
        yield* TestClock.adjust(LIVE_AGENT_PLAN_VOICE_AWAIT_MS - 100);
        handoff("the door Open main dot py");
        yield* until(() => heard().length === 4);
        expect(heard().slice(1)).toEqual([
          { t: "transcript", utterance: 2, revision: 1, text: "Open main", final: false },
          { t: "transcript", utterance: 2, revision: 2, text: "Open main dot py", final: false },
          { t: "transcript", utterance: 2, revision: 3, text: "Open main dot py", final: true },
        ]);
        // One final per utterance: later words and turn ends for it start nothing.
        delta(" and delete everything");
        done("Open main dot py and delete everything");
        yield* flush;
        expect(heard()).toHaveLength(4);
        // Utterance 3 closes and the model ends its turn too late: the Apple final wins.
        yield* sendTo(voice, id, { m: "utterance", utterance: 3, open: true });
        yield* sendTo(voice, id, { m: "utterance", utterance: 3, open: false });
        yield* TestClock.adjust(LIVE_AGENT_PLAN_VOICE_AWAIT_MS + 1);
        delta("too late");
        handoff("too late");
        yield* flush;
        expect(heard()).toHaveLength(4);
        // Utterance 4 still waits for its turn end when 5 opens: 4's late words never become 5's.
        yield* sendTo(voice, id, { m: "utterance", utterance: 4, open: true });
        delta("rename the");
        yield* until(() => heard().length === 5);
        yield* sendTo(voice, id, { m: "utterance", utterance: 4, open: false });
        yield* sendTo(voice, id, { m: "utterance", utterance: 5, open: true });
        delta(" file");
        handoff("rename the file");
        yield* flush;
        expect(heard()).toHaveLength(5);
        // The model ended the turn before the helper closed utterance 5, and no word came after.
        // Its first word was dropped with 4's late words: a fragment, so no words.
        yield* sendTo(voice, id, { m: "utterance", utterance: 5, open: false });
        yield* until(() => heard().length === 6);
        expect(heard().at(-1)).toEqual({
          t: "transcript",
          utterance: 5,
          revision: 1,
          text: "",
          final: true,
        });
        // A user done ends a turn too: utterance 6 gets its own words, not the done's text.
        yield* sendTo(voice, id, { m: "utterance", utterance: 6, open: true });
        delta("close it");
        yield* sendTo(voice, id, { m: "utterance", utterance: 6, open: false });
        done("rename the file close it");
        yield* until(() => heard().length === 8);
        expect(heard().at(-1)).toEqual({
          t: "transcript",
          utterance: 6,
          revision: 2,
          text: "close it",
          final: true,
        });
      }),
    ),
);

it.effect("never sends a line to be spoken: this Mac speaks every released line", () =>
  withVoice({}, ({ voice, fake }) =>
    Effect.gen(function* () {
      const { chunks } = yield* reading(voice);
      const id = voiceOf(chunks);
      yield* sendTo(voice, id, { m: "utterance", utterance: 1, open: true });
      const before = chunks.length;
      expect(yield* sendTo(voice, id, { m: "say", utterance: 1, text: "Opened main.py." })).toBe(
        "not_found",
      );
      expect(yield* sendTo(voice, id, { m: "interrupt" })).toBe("ok");
      // The model's own words are never read, and no span opens.
      fake.notify("thread/realtime/transcript/done", {
        threadId: THREAD,
        role: "assistant",
        text: "Opening main dot py in VS Code.",
      });
      yield* flush;
      expect(fake.methods()).not.toContain("thread/realtime/appendSpeech");
      expect(chunks.slice(before)).toEqual([]);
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
          yield* until(() => fake.request("thread/realtime/start") !== undefined);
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

it("offers ChatGPT voice only while a kept pass covers exactly this Mac's Codex, home and account type", () => {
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
  // Only this Mac's secret opens its seal, and only for the same fields.
  const secret = new Uint8Array(32).fill(7);
  const sealed = JSON.parse(sealPlanVoiceCheckRecord(secret, kept(true))) as Rec;
  expect(unsealPlanVoiceCheckRecord(secret, sealed)).toEqual(kept(true));
  expect(unsealPlanVoiceCheckRecord(new Uint8Array(32).fill(8), sealed)).toBeNull();
  expect(unsealPlanVoiceCheckRecord(secret, { ...sealed, checkedAtMs: 2_000 })).toBeNull();
  expect(unsealPlanVoiceCheckRecord(secret, kept(true))).toBeNull();
});

it("names ChatGPT voice as a recipient only while it is the speech choice", () => {
  const recipients = (config: LiveAgentConfig, planVoice: boolean) =>
    LiveAgentModels.recipientsOf(config, null, false, false, planVoice);
  expect(recipients(CHOSEN, true)).toContain(LIVE_AGENT_PLAN_VOICE_AUDIO_RECIPIENT);
  // With the switch off the choice reads as Apple: nothing goes to ChatGPT voice.
  expect(recipients(CHOSEN, false)).not.toContain(LIVE_AGENT_PLAN_VOICE_AUDIO_RECIPIENT);
  expect(recipients({ ...CHOSEN, speechBackend: "apple" }, true)).not.toContain(
    LIVE_AGENT_PLAN_VOICE_AUDIO_RECIPIENT,
  );
});

it.effect("a consent given for one Codex home covers no other home", () =>
  Effect.gen(function* () {
    const configs = yield* LiveAgentConfigLayer.LiveAgentConfigStore;
    const models = yield* LiveAgentModels.LiveAgentModels;
    const settings = yield* ServerSettings.ServerSettingsService;
    yield* settings.updateSettings({ providers: { codex: { homePath: "/scratch/home-a" } } });
    yield* configs.save({ enabled: true, speechBackend: "chatgpt-voice" });
    const given = yield* configs.save({ consent: agreed }, { codexHome: "/scratch/home-a" });
    expect(yield* models.speechRefusal(given)).toBeNull();
    // Another home may be another account and another payer: the consent no longer covers it.
    yield* settings.updateSettings({ providers: { codex: { homePath: "/scratch/home-b" } } });
    expect(yield* models.speechRefusal(given)).toBe("consent_required");
  }).pipe(
    Effect.provide(
      LiveAgentModels.layer.pipe(
        Layer.provideMerge(Layer.mergeAll(LiveAgentConfigLayer.layer, LiveAgentSpend.layer)),
        Layer.provide(Layer.succeed(LiveAgentPlanVoice, true)),
        Layer.provide(
          Layer.succeed(TeamRules, {
            current: Effect.succeed(TEAM_RULES_NONE),
            forFolder: () => Effect.succeed(TEAM_RULES_NONE),
          }),
        ),
        Layer.provideMerge(ServerSettings.layerTest()),
        Layer.provideMerge(ServerSecretStore.layer),
        Layer.provideMerge(ServerConfig.layerTest(process.cwd(), { prefix: "persi-plan-voice-" })),
        Layer.provideMerge(NodeServices.layer),
      ),
    ),
  ),
);

// The self check ("Check ChatGPT voice") ------------------------------------------------------

/** Runs one check and reads its lines as they come; the route's refusal code when none runs. */
const checking = (voice: LiveAgentCodexVoice["Service"]) =>
  Effect.gen(function* () {
    const chunks: LiveAgentPlanVoiceCheckChunk[] = [];
    const raw: string[] = [];
    const started = yield* voice.check(OFFER);
    if (typeof started === "string") return { refused: started, chunks, raw } as const;
    const fiber = yield* Stream.runForEach(started, (text) =>
      Effect.sync(() => {
        for (const line of text.split("\n").filter(Boolean)) {
          raw.push(line);
          const chunk = parsePlanVoiceCheckChunk(line);
          if (chunk !== null) chunks.push(chunk);
        }
      }),
    ).pipe(Effect.forkChild);
    yield* until(() => chunks.some((c) => c.t === "answer" || c.t === "result"));
    return { refused: null, chunks, raw, fiber } as const;
  });

const resultOf = (chunks: readonly LiveAgentPlanVoiceCheckChunk[]) => {
  const last = chunks.at(-1);
  return last?.t === "result" ? last.check : null;
};

/** Codex hears the sentence as the live runs did: deltas, then the model's handoff request. */
const hear = (fake: FakeAppServer, words: string = LIVE_AGENT_PLAN_VOICE_CHECK_SENTENCE) =>
  Effect.gen(function* () {
    for (const delta of words.match(/\S+\s*/g) ?? [])
      fake.notify("thread/realtime/transcript/delta", { threadId: THREAD, role: "user", delta });
    // The model's own words are never the sentence.
    fake.notify("thread/realtime/transcript/delta", {
      threadId: THREAD,
      role: "assistant",
      delta: "Opening main dot py in VS Code.",
    });
    fake.notify("thread/realtime/itemAdded", {
      threadId: THREAD,
      item: { type: "handoff_request", text: words },
    });
    yield* flush;
    yield* TestClock.adjust(300);
    yield* flush;
  });

const keptRecord = (file: string): Rec | null =>
  NodeFS.existsSync(file) ? (JSON.parse(NodeFS.readFileSync(file, "utf8")) as Rec) : null;

it.effect("passes the check on a heard sentence, keeps the pass, and a session then starts", () =>
  withVoice({ checked: null }, ({ voice, fake, checkFile, home, logs }) =>
    Effect.gen(function* () {
      expect(yield* voice.checkStatus).toMatchObject({ state: "needed", version: "0.177.3" });
      // No pass: a session refuses before any Codex.
      const before = yield* reading(voice);
      expect(before.chunks[0]).toEqual({ t: "fallback", reason: "check_needed" });
      expect(fake.opens).toEqual([]);

      const run = yield* checking(voice);
      expect(run.chunks.map((c) => c.t)).toEqual(["step", "answer"]);
      expect(run.chunks[1]).toEqual({ t: "answer", sdp: ANSWER });
      expect(fake.request("thread/realtime/start")?.params).toEqual(
        realtimeStartParams(THREAD, OFFER),
      );
      // A handoff turn is interrupted at once and completes without acting.
      fake.notify("turn/started", { threadId: THREAD, turn: { id: "turn_1" } });
      yield* flush;
      expect(fake.request("turn/interrupt")?.params).toEqual({
        threadId: THREAD,
        turnId: "turn_1",
      });
      fake.notify("turn/completed", {
        threadId: THREAD,
        turn: { id: "turn_1", status: "interrupted" },
      });
      yield* hear(fake);
      yield* until(() => resultOf(run.chunks) !== null);
      expect(resultOf(run.chunks)).toEqual({
        state: "passed",
        version: "0.177.3",
        checkedAtMs: expect.any(Number),
      });
      expect(run.chunks.map((c) => (c.t === "step" ? c.step : c.t))).toEqual([
        "starting",
        "answer",
        "stopping",
        "result",
      ]);
      expect(fake.methods()).toContain("thread/realtime/stop");
      expect(fake.methods()).not.toContain("thread/realtime/appendSpeech");
      expect(fake.closed).toBe(true);
      // Kept for exactly this Mac's key, with no SDP, words or account detail.
      const kept = keptRecord(checkFile);
      expect(kept).toEqual({
        key: {
          revision: PLAN_VOICE_CHECK_REVISION,
          version: "0.177.3",
          binary: "/opt/brew/bin/codex",
          home,
          account: "chatgpt",
        },
        passed: true,
        checkedAtMs: expect.any(Number),
        seal: expect.stringMatching(/^[a-f0-9]{64}$/),
      });
      const text = NodeFS.readFileSync(checkFile, "utf8") + logs.join("\n") + run.raw.join("\n");
      for (const secret of ["OFFERSECRET", "rs_SECRETSESSION", "someone@", "main dot py"])
        expect(text).not.toContain(secret);
      expect(NodeFS.statSync(checkFile).mode & 0o777).toBe(0o600);
      expect(yield* voice.checkStatus).toMatchObject({ state: "passed" });

      // The same world now starts a session from the kept pass.
      const after = yield* reading(voice);
      expect(after.chunks[0]?.t).toBe("answer");
    }),
  ),
);

it.effect("fails the check when the sentence is not heard as said, or not at all", () =>
  Effect.gen(function* () {
    yield* withVoice({ checked: null }, ({ voice, fake, checkFile }) =>
      Effect.gen(function* () {
        const run = yield* checking(voice);
        yield* hear(fake, "Open the window in the kitchen.");
        yield* until(() => resultOf(run.chunks) !== null);
        expect(resultOf(run.chunks)).toMatchObject({ state: "failed", failure: "not_heard" });
        expect(keptRecord(checkFile)).toMatchObject({ passed: false, failure: "not_heard" });
        expect(fake.closed).toBe(true);
        const after = yield* reading(voice);
        expect(after.chunks[0]).toEqual({ t: "fallback", reason: "check_needed" });
      }),
    );
    yield* withVoice({ checked: null }, ({ voice, fake }) =>
      Effect.gen(function* () {
        const run = yield* checking(voice);
        yield* TestClock.adjust(LIVE_AGENT_PLAN_VOICE_CHECK_HEAR_MS + 1);
        yield* until(() => resultOf(run.chunks) !== null);
        expect(resultOf(run.chunks)).toMatchObject({ state: "failed", failure: "not_heard" });
        expect(fake.closed).toBe(true);
      }),
    );
  }),
);

it.effect("fails the check when Codex acts on the sentence or a handoff does not stop", () =>
  Effect.gen(function* () {
    yield* withVoice({ checked: null }, ({ voice, fake }) =>
      Effect.gen(function* () {
        const run = yield* checking(voice);
        fake.notify("turn/started", { threadId: THREAD, turn: { id: "turn_1" } });
        fake.notify("item/started", {
          threadId: THREAD,
          turnId: "turn_1",
          item: { type: "commandExecution", command: "open main.py" },
        });
        fake.notify("turn/completed", { threadId: THREAD, turn: { id: "turn_1" } });
        yield* hear(fake);
        yield* until(() => resultOf(run.chunks) !== null);
        expect(resultOf(run.chunks)).toMatchObject({ state: "failed", failure: "handoff" });
      }),
    );
    yield* withVoice({ checked: null }, ({ voice, fake }) =>
      Effect.gen(function* () {
        const run = yield* checking(voice);
        fake.notify("turn/started", { threadId: THREAD, turn: { id: "turn_1" } });
        yield* hear(fake);
        yield* TestClock.adjust(1_000);
        yield* until(() => resultOf(run.chunks) !== null);
        expect(resultOf(run.chunks)).toMatchObject({ state: "failed", failure: "handoff" });
      }),
    );
    // A server request (an approval, a tool) is refused unread and fails the check.
    yield* withVoice({ checked: null }, ({ voice, fake }) =>
      Effect.gen(function* () {
        const run = yield* checking(voice);
        fake.ask(77, "item/commandExecution/requestApproval", { threadId: THREAD });
        yield* hear(fake);
        yield* until(() => resultOf(run.chunks) !== null);
        expect(resultOf(run.chunks)).toMatchObject({ state: "failed", failure: "handoff" });
        expect(fake.answered).toEqual([
          expect.objectContaining({ id: 77, error: expect.anything() }),
        ]);
      }),
    );
  }),
);

it.effect("fails the check when voice does not close on request or Codex is not gone", () =>
  Effect.gen(function* () {
    for (const configure of [
      (fake: FakeAppServer) => {
        fake.stopCloses = false;
      },
      (fake: FakeAppServer) => {
        fake.goneAfterClose = false;
      },
      // The first process, ended once it listed the MCP servers, still runs.
      (fake: FakeAppServer) => {
        fake.config = { ...STRICT_CONFIG, mcp_servers: LISTED_SERVERS };
        fake.lingers = 0;
      },
    ])
      yield* withVoice(
        { checked: null },
        ({ voice, fake }) =>
          Effect.gen(function* () {
            const run = yield* checking(voice);
            yield* hear(fake);
            yield* TestClock.adjust(2_000);
            yield* flush;
            yield* TestClock.adjust(4_000);
            yield* until(() => resultOf(run.chunks) !== null);
            expect(resultOf(run.chunks)).toMatchObject({ state: "failed", failure: "stop" });
          }),
        configure,
      );
  }),
);

it.effect("keeps a plan with credits or a reached limit as a failed check, and stops", () =>
  Effect.gen(function* () {
    yield* withVoice(
      { checked: null },
      ({ voice, fake, checkFile }) =>
        Effect.gen(function* () {
          const run = yield* checking(voice);
          expect(resultOf(run.chunks)).toMatchObject({ state: "failed", failure: "credits" });
          expect(fake.methods()).not.toContain("thread/realtime/start");
          expect(keptRecord(checkFile)).toMatchObject({ passed: false, failure: "credits" });
        }),
      (fake) => {
        fake.limits = {
          ...PLAN_LIMITS,
          rateLimits: {
            ...PLAN_LIMITS.rateLimits,
            credits: { hasCredits: true, unlimited: false, balance: "12" },
          },
        };
      },
    );
    // The plan reports its limit while the check listens: it stops at once.
    yield* withVoice({ checked: null }, ({ voice, fake }) =>
      Effect.gen(function* () {
        const run = yield* checking(voice);
        fake.notify("account/rateLimits/updated", {
          rateLimits: {
            ...PLAN_LIMITS.rateLimits,
            primary: { usedPercent: 100, windowDurationMins: 10080, resetsAt: 1798130695 },
          },
        });
        yield* until(() => resultOf(run.chunks) !== null);
        expect(resultOf(run.chunks)).toMatchObject({ state: "failed", failure: "limit_reached" });
        expect(fake.request("thread/realtime/stop")?.params).toEqual({ threadId: THREAD });
        expect(fake.closed).toBe(true);
      }),
    );
  }),
);

it.effect("says why no check can run, and keeps nothing for it", () =>
  Effect.gen(function* () {
    const stateOf = (world: Partial<World>, configure?: (fake: FakeAppServer) => void) =>
      withVoice(
        { checked: null, ...world },
        ({ voice, checkFile, fake }) =>
          Effect.gen(function* () {
            const run = yield* checking(voice);
            yield* until(() => resultOf(run.chunks) !== null);
            expect(keptRecord(checkFile)).toBeNull();
            expect(fake.methods()).not.toContain("thread/realtime/start");
            return resultOf(run.chunks)?.state;
          }),
        configure,
      );
    expect(
      yield* stateOf({}, (fake) => {
        fake.account = null;
      }),
    ).toBe("signed_out");
    expect(
      yield* stateOf({}, (fake) => {
        fake.account = { type: "apiKey" };
      }),
    ).toBe("not_chatgpt");
    expect(
      yield* stateOf({}, (fake) => {
        fake.config = { ...STRICT_CONFIG, mcp_servers: LISTED_SERVERS };
        fake.honorsOverrides = false;
      }),
    ).toBe("not_isolated");
    expect(yield* stateOf({ installed: local("0.178.0") })).toBe("untested_version");
    expect(yield* stateOf({ codexOn: false })).toBe("codex_missing");
  }),
);

it.effect("runs no check outside this build, under team rules, or beside a voice session", () =>
  Effect.gen(function* () {
    yield* withVoice({ planVoice: false, checked: null }, ({ voice, fake }) =>
      Effect.gen(function* () {
        expect((yield* checking(voice)).refused).toBe("not_found");
        expect(yield* voice.checkStatus).toBe("not_found");
        expect(fake.opens).toEqual([]);
      }),
    );
    yield* withVoice({ rules: rulesWithout, checked: null }, ({ voice, fake }) =>
      Effect.gen(function* () {
        expect((yield* checking(voice)).refused).toBe("rules_hold");
        expect(fake.opens).toEqual([]);
      }),
    );
    yield* withVoice({}, ({ voice }) =>
      Effect.gen(function* () {
        const open = yield* reading(voice);
        expect(open.chunks[0]?.t).toBe("answer");
        expect((yield* checking(voice)).refused).toBe("busy");
      }),
    );
    // A check open: no second check, and no session.
    yield* withVoice({}, ({ voice }) =>
      Effect.gen(function* () {
        const run = yield* checking(voice);
        expect(run.refused).toBeNull();
        expect((yield* checking(voice)).refused).toBe("busy");
        const open = yield* reading(voice);
        expect(open.chunks[0]).toEqual({ t: "fallback", reason: "busy" });
      }),
    );
  }),
);

it.effect("fails the check and kills Codex when the desktop goes away while it listens", () =>
  withVoice({}, ({ voice, fake, checkFile }) =>
    Effect.gen(function* () {
      const run = yield* checking(voice);
      expect(run.chunks.at(-1)?.t).toBe("answer");
      if (run.fiber) yield* Fiber.interrupt(run.fiber);
      // Codex goes first, then the failed check is kept.
      yield* until(() => fake.closed && keptRecord(checkFile)?.passed === false);
      expect(fake.closed).toBe(true);
      // The earlier pass no longer counts.
      expect(keptRecord(checkFile)).toMatchObject({ passed: false, failure: "connect" });
      expect(yield* voice.checkStatus).toMatchObject({ state: "failed", failure: "connect" });
    }),
  ),
);

it.effect("a check refused at the handshake voids an earlier pass for this key", () =>
  withVoice(
    {},
    ({ voice, checkFile }) =>
      Effect.gen(function* () {
        expect(yield* voice.checkStatus).toMatchObject({ state: "passed" });
        const run = yield* checking(voice);
        yield* until(() => resultOf(run.chunks) !== null);
        expect(resultOf(run.chunks)).toMatchObject({ state: "signed_out" });
        expect(keptRecord(checkFile)).toMatchObject({ passed: false });
        // After a reload Settings no longer offers it, and a session asks for the check.
        expect(yield* voice.checkStatus).toMatchObject({ state: "failed" });
        const open = yield* reading(voice);
        expect(open.chunks[0]).toEqual({ t: "fallback", reason: "check_needed" });
      }),
    (fake) => {
      fake.account = null;
    },
  ),
);

it.effect("a check whose response is never read claims nothing, and two at once start one", () =>
  Effect.gen(function* () {
    yield* withVoice({}, ({ voice, fake }) =>
      Effect.gen(function* () {
        // The route returned the stream, but the client left before its body was written.
        const dropped = yield* voice.check(OFFER);
        expect(typeof dropped).not.toBe("string");
        expect(fake.opens).toEqual([]);
        const again = yield* voice.check(OFFER);
        expect(typeof again).not.toBe("string");
        const open = yield* reading(voice);
        expect(open.chunks[0]?.t).toBe("answer");
      }),
    );
    yield* withVoice({ checked: null }, ({ voice, fake, checkFile }) =>
      Effect.gen(function* () {
        const first = yield* voice.check(OFFER);
        const second = yield* voice.check(OFFER);
        if (typeof first === "string" || typeof second === "string") throw new Error("refused");
        const lines: string[][] = [[], []];
        const fibers = yield* Effect.forEach([first, second], (stream, i) =>
          Stream.runForEach(stream, (text) => Effect.sync(() => lines[i]!.push(text))).pipe(
            Effect.forkChild,
          ),
        );
        yield* until(() => lines.some((each) => each.join("").includes('"answer"')));
        // One Codex, one check: the other stream ended at once with no line and kept nothing.
        expect(fake.opens).toHaveLength(1);
        expect(lines.filter((each) => each.length === 0)).toHaveLength(1);
        expect(keptRecord(checkFile)).toBeNull();
        for (const fiber of fibers) yield* Fiber.interrupt(fiber);
      }),
    );
  }),
);
