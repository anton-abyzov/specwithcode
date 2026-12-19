// @effect-diagnostics nodeBuiltinImport:off globalFetch:off anyUnknownInErrorContext:off -- A real loopback server, a real socket pair for fd 3, a fake provider fetch and server modules the desktop type program cannot see.
/**
 * Ask Persi end to end, offline: the real session, loop, pipe framing and server client on the
 * desktop side, the real routes, config, grant, spend and decision model on a loopback server,
 * and a fake helper that speaks the real protocol over a real socket pair. Only the provider's
 * fetch is fake; nothing posts input, captures the screen, opens the microphone or calls out.
 */
import * as NodeEvents from "node:events";
import * as NodeFS from "node:fs";
import * as NodeHttp from "node:http";
import * as NodeNet from "node:net";
import * as NodeOS from "node:os";
import * as NodePath from "node:path";
import * as NodeURL from "node:url";

import * as NodeHttpServer from "@effect/platform-node/NodeHttpServer";
import * as NodeServices from "@effect/platform-node/NodeServices";
import { it } from "@effect/vitest";
import { AuthAccessWriteScope, AuthOrchestrationOperateScope } from "@specweave-studio/contracts";
import { currentScreenShareHostProof } from "@specweave-studio/shared/desktopBootstrapToken";
import {
  LIVE_AGENT_CONSENT_VERSION,
  LIVE_AGENT_PLAN_VOICE_AUDIO_RECIPIENT,
  LIVE_AGENT_SHARE_SCREEN,
  LIVE_AGENT_PROTOCOL_VERSION,
  encodeHelperMessage,
  parseHelperRequest,
  type AgentCommand,
  type ConfirmAnswer,
  type HelperEvent,
  type HelperReply,
  type HelperRequest,
  type LiveAgentPermissions,
} from "@specweave-studio/shared/liveAgent/protocol";
import type { TeamRulesState } from "@specweave-studio/shared/teamRules";
import * as Clock from "effect/Clock";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Logger from "effect/Logger";
import * as References from "effect/References";
import * as HttpRouter from "effect/http/HttpRouter";
import * as HttpServer from "effect/http/HttpServer";
import { afterEach, describe, expect, vi } from "vite-plus/test";

import { liveControlGate } from "../window/liveControlGate.ts";
import type { LiveAgentPlanVoiceChunk } from "@specweave-studio/shared/liveAgent/voiceSession";
import type { OpenVoiceWindow, VoiceWindowHandlers } from "./LiveAgentVoiceWindow.ts";

const { spawn, app, power } = await vi.hoisted(async () => {
  const Events = await import("node:events");
  return {
    spawn: vi.fn(),
    app: new Events.EventEmitter(),
    power: Object.assign(new Events.EventEmitter(), {
      getSystemIdleState: vi.fn(() => "active"),
    }),
  };
});
vi.mock("electron", () => ({ app, powerMonitor: power }));
vi.mock("node:child_process", async (original) => ({
  ...(await original<typeof import("node:child_process")>()),
  spawn,
}));
vi.mock("../electron/DesktopOffscreen.ts", () => ({ isDesktopOffscreenTest: () => false }));

/**
 * The server's own modules, loaded by path: the desktop type program does not include the server
 * package, so they are untyped here. The server's own route test types the same calls.
 */
type ServerModule = Record<string, any>;
const load = (path: string): Promise<ServerModule> =>
  import(
    /* @vite-ignore */ NodeURL.fileURLToPath(
      new URL(`../../../server/src/${path}`, import.meta.url),
    )
  );
const { DESKTOP_OWNER_SUBJECT } = await load("auth/deviceApprover.ts");
const EnvironmentAuth = await load("auth/EnvironmentAuth.ts");
const ServerSecretStore = await load("auth/ServerSecretStore.ts");
const SessionStore = await load("auth/SessionStore.ts");
const ServerConfig = await load("config.ts");
const ServerEnvironment = await load("environment/ServerEnvironment.ts");
const { LiveAgentAsk, makeAsk } = await load("liveAgent/LiveAgentAsk.ts");
const LiveAgentConfig = await load("liveAgent/LiveAgentConfig.ts");
const LiveAgentDecider = await load("liveAgent/LiveAgentDecider.ts");
const { routeLayer } = await load("liveAgent/LiveAgentHttp.ts");
const LiveAgentModels = await load("liveAgent/LiveAgentModels.ts");
const LiveAgentSpend = await load("liveAgent/LiveAgentSpend.ts");
const LiveAgentVoice = await load("liveAgent/LiveAgentVoice.ts");
const SqlitePersistence = await load("persistence/Sqlite.ts");
const LiveAgentVoiceLayer = await load("liveAgent/LiveAgentVoice.ts");
const GptLivePort = await load("voice/live/gptLivePort.ts");
const LiveAgentCodexVoiceLayer = await load("liveAgent/LiveAgentCodexVoice.ts");
const { LiveAgentPlanVoice } = await load("liveAgent/LiveAgentPlanVoice.ts");
const { CodexInstallation } = await load("provider/CodexInstallation.ts");
const ServerSettings = await load("serverSettings.ts");
const { TeamRules } = await load("teamRules/TeamRules.ts");
const { GptLive, GptLiveError } = await load("voice/live/gptLivePort.ts");

const { codexArgs } = await load("liveAgent/adapters/codexPlan.ts");
const { spawn: realSpawn } =
  await vi.importActual<typeof import("node:child_process")>("node:child_process");
/** Binaries the real spawn runs: the fake Codex app-servers. Every other spawn is the helper. */
const realBinaries = new Set<string>();

const { LiveAgentServer } = await import("./LiveAgentServer.ts");
const { LiveAgentSessions } = await import("./LiveAgentSession.ts");
type TimingRow = import("./liveAgentLoop.ts").TimingRow;

const secret = "live-agent-e2e-fixture";
const utf8 = new TextEncoder();
const mac = {
  platform: "darwin",
  isPackaged: true,
  resourcesPath: "/Resources",
  rootDir: "/dev",
} as const;
const granted: LiveAgentPermissions = {
  microphone: "granted",
  speech: "granted",
  screen: "granted",
  accessibility: "granted",
  inputMonitoring: "granted",
};

// The provider: Responses SSE. Risk questions answer at once; a turn is written by the test. ----

interface TurnCall {
  readonly push: (text: string) => void;
  readonly finish: () => void;
}

function fakeProvider() {
  const turns: TurnCall[] = [];
  const bodies: string[] = [];
  let waiting: ((call: TurnCall) => void)[] = [];
  let decisions = 0;
  const sse = (event: unknown) => utf8.encode(`data: ${JSON.stringify(event)}\n\n`);
  const send: typeof fetch = async (_input, init) => {
    bodies.push(String(init?.body));
    const body = JSON.parse(String(init?.body)) as { max_output_tokens: number };
    let controller!: ReadableStreamDefaultController<Uint8Array>;
    const stream = new ReadableStream<Uint8Array>({ start: (c) => (controller = c) });
    init?.signal?.addEventListener("abort", () => controller.error(new Error("aborted")));
    const finish = () => {
      controller.enqueue(
        sse({
          type: "response.completed",
          response: { status: "completed", usage: { input_tokens: 900, output_tokens: 40 } },
        }),
      );
      controller.close();
    };
    if (body.max_output_tokens === LiveAgentDecider.DECIDE_OUTPUT_TOKENS) {
      decisions++;
      controller.enqueue(sse({ type: "response.output_text.delta", delta: '{"score": 0.1}' }));
      finish();
    } else {
      const call: TurnCall = {
        push: (text) =>
          controller.enqueue(sse({ type: "response.output_text.delta", delta: text })),
        finish,
      };
      turns.push(call);
      for (const resolve of waiting) resolve(call);
      waiting = [];
    }
    return new Response(stream, { status: 200, headers: { "content-type": "text/event-stream" } });
  };
  return {
    send,
    turns,
    bodies,
    decisions: () => decisions,
    /** The next planner turn; ask before the request that causes it. */
    nextTurn: () => new Promise<TurnCall>((resolve) => waiting.push(resolve)),
  };
}

// The server: the real routes and services on a loopback socket ------------------------------

/** The owner session the desktop main process holds; the layer issues it once it is up. */
interface Owner {
  token: string;
}

/** ChatGPT voice's side of the server: the build switch, the Codex it finds, and its log. */
interface PlanVoiceWorld {
  readonly on: boolean;
  readonly codex: { executablePath: string; version: string } | null;
  readonly logs: string[];
}

function serverLayer(
  provider: ReturnType<typeof fakeProvider>,
  owner: Owner,
  plan: PlanVoiceWorld = { on: false, codex: null, logs: [] },
): Layer.Layer<HttpServer.HttpServer> {
  const rules: TeamRulesState = { status: "none" } as TeamRulesState;
  const port = {
    find: Effect.succeed({ projectId: "p" as never, threadId: "t" as never }),
    exists: () => Effect.succeed(false),
    send: () => Effect.succeed(true),
    observe: () => Effect.succeed(null),
  };
  const config = Layer.effect(
    ServerConfig.ServerConfig,
    Effect.map(ServerConfig.ServerConfig, (c: object) =>
      ServerConfig.make({ ...c, desktopBootstrapSecret: secret }),
    ),
  ).pipe(Layer.provide(ServerConfig.layerTest(process.cwd(), { prefix: "persi-hands-e2e-" })));
  const services = Layer.mergeAll(
    LiveAgentDecider.layer,
    Layer.effect(LiveAgentAsk, makeAsk(port)),
    // GPT-Live voice is off here: its port never reaches the network.
    LiveAgentVoiceLayer.layer.pipe(
      Layer.provide(
        Layer.succeed(GptLivePort.GptLive)({
          connect: () => Effect.fail(new GptLivePort.GptLiveError({ reason: "unreachable" })),
        }),
      ),
    ),
    // ChatGPT voice starts the Codex it finds, through the real spawn.
    LiveAgentCodexVoiceLayer.layer,
  ).pipe(
    Layer.provideMerge(LiveAgentModels.layer),
    Layer.provideMerge(Layer.mergeAll(LiveAgentConfig.layer, LiveAgentSpend.layer)),
    Layer.provide(Layer.succeed(LiveAgentModels.LiveAgentFetch, provider.send)),
    Layer.provide(
      Layer.succeed(TeamRules, {
        current: Effect.succeed(rules),
        forFolder: () => Effect.succeed(rules),
      }),
    ),
  );
  const issue = Layer.effectDiscard(
    Effect.gen(function* () {
      const session = yield* (yield* SessionStore.SessionStore).issue({
        subject: DESKTOP_OWNER_SUBJECT,
        method: "bearer-access-token",
        client: { deviceType: "desktop" },
        scopes: [AuthAccessWriteScope, AuthOrchestrationOperateScope],
      });
      owner.token = session.token;
    }),
  );
  const installation = Layer.succeed(CodexInstallation, {
    managedDirectory: "/nonexistent/persi-codex",
    resolve: () =>
      plan.codex === null
        ? Effect.fail({ _tag: "CodexInstallationError" })
        : Effect.sync(() => ({
            executablePath: plan.codex!.executablePath,
            source: "local",
            version: plan.codex!.version,
            managedVersionDirectory: null,
          })),
  });
  const capture = Logger.make(({ message, fiber }) => {
    plan.logs.push(
      JSON.stringify({ message, annotations: fiber.getRef(References.CurrentLogAnnotations) }),
    );
  });
  const stack = HttpRouter.serve(routeLayer, { disableListenLog: true, disableLogger: true }).pipe(
    Layer.provide(services),
    Layer.provide(installation),
    Layer.provide(Layer.succeed(LiveAgentPlanVoice, plan.on)),
    Layer.provide(Logger.layer([capture], { mergeWithExisting: true })),
    Layer.provide(ServerSettings.layerTest({ decisionModel: { provider: "off" } })),
    Layer.provideMerge(EnvironmentAuth.layer),
    Layer.provideMerge(SqlitePersistence.layerMemory),
    Layer.provideMerge(ServerSecretStore.layer),
    Layer.provideMerge(ServerEnvironment.layerIdentity),
    Layer.provideMerge(config),
    Layer.provideMerge(NodeServices.layer),
    Layer.provideMerge(
      NodeHttpServer.layer(() => NodeHttp.createServer(), { host: "127.0.0.1", port: 0 }),
    ),
  );
  // The voice check passed for the Codex this test runs: its binary, release and home.
  const checked = Layer.effectDiscard(
    Effect.gen(function* () {
      if (plan.codex === null) return;
      const { stateDir } = yield* ServerConfig.ServerConfig;
      NodeFS.mkdirSync(stateDir, { recursive: true });
      const key = {
        revision: LiveAgentCodexVoiceLayer.PLAN_VOICE_CHECK_REVISION,
        version: plan.codex.version,
        binary: plan.codex.executablePath,
        home: process.env.CODEX_HOME,
        account: "chatgpt",
      };
      const secret = yield* (yield* ServerSecretStore.ServerSecretStore)
        .getOrCreateRandom(LiveAgentCodexVoiceLayer.PLAN_VOICE_CHECK_SEAL_SECRET, 32)
        .pipe(Effect.orDie);
      NodeFS.writeFileSync(
        NodePath.join(stateDir, LiveAgentCodexVoiceLayer.PLAN_VOICE_CHECK_FILE),
        LiveAgentCodexVoiceLayer.sealPlanVoiceCheckRecord(secret, {
          key,
          passed: true,
          checkedAtMs: 1_000,
        }),
      );
    }),
  );
  // Built from untyped server modules; the routes' own test checks these types.
  const layer: ServerModule[string] = issue.pipe(
    Layer.provideMerge(checked),
    Layer.provideMerge(stack),
  );
  return layer;
}

// The helper: the real protocol over a real socket pair ---------------------------------------

async function socketPair(): Promise<readonly [NodeNet.Socket, NodeNet.Socket]> {
  const listener = NodeNet.createServer();
  await new Promise<void>((resolve) => listener.listen(0, "127.0.0.1", resolve));
  const address = listener.address() as NodeNet.AddressInfo;
  const accepted = new Promise<NodeNet.Socket>((resolve) => listener.once("connection", resolve));
  const desktop = NodeNet.connect(address.port, "127.0.0.1");
  await new Promise<void>((resolve) => desktop.once("connect", resolve));
  const helper = await accepted;
  listener.close();
  return [desktop, helper];
}

/**
 * Answers every request the way the Swift helper does, with records built by the shared encoder.
 * Confirmations wait for the test; everything else answers at once. Lines are read across chunks.
 */
function fakeHelper(socket: NodeNet.Socket, liveVoice = false) {
  const received: HelperRequest[] = [];
  const waiters: { op: string; resolve: (request: HelperRequest) => void }[] = [];
  let confirm: ((answer: ConfirmAnswer) => void) | null = null;
  let buffer = "";
  let t = 1_000;
  /** Where focus is: the learner moving it is a step that really happened. */
  let focused: { role: string; name: string; isTextField: boolean; isSecure: boolean } | null =
    null;
  const write = (message: HelperReply | HelperEvent) => {
    const line = encodeHelperMessage(message);
    if (line === null)
      throw new Error(`The fake helper wrote an invalid ${JSON.stringify(message)}`);
    socket.write(line);
  };
  const answer = (request: HelperRequest): HelperReply | null => {
    const id = request.id;
    switch (request.op) {
      case "hello":
        return {
          id,
          op: "hello",
          version: LIVE_AGENT_PROTOCOL_VERSION,
          capabilities: [
            "capture",
            "elements",
            "ink",
            "input",
            "companion",
            "listen",
            ...(liveVoice ? (["liveVoice"] as const) : []),
          ],
          permissions: granted,
        };
      case "permissions":
        return { id, op: "permissions", permissions: granted };
      case "start":
        return { id, op: "start", started: true };
      case "listen":
        return { id, op: "listen", listening: request.on };
      case "windowTargets":
      case "selectWindow":
        return { id, op: request.op, error: "unsupported" };
      case "showInput":
        return { id, op: "showInput", shown: false };
      case "observe":
        return {
          id,
          op: "observe",
          obs: `o${id}`,
          frame: { jpeg: "AAAA", width: 1280, height: 800 },
          t: (t += 10),
          cursor: { x: 10, y: 10 },
          app: { name: "Fixture", bundleId: "com.example.fixture", pid: 4242 },
          window: { id: 7, title: "Fixture" },
          focused,
          elements: [
            { n: 1, role: "AXTextField", name: "Find", x: 100, y: 100, w: 300, h: 30 },
            { n: 2, role: "AXButton", name: "Search", x: 420, y: 100, w: 80, h: 30 },
            { n: 3, role: "AXButton", name: "Send", x: 520, y: 100, w: 80, h: 30 },
          ],
        };
      case "fly":
        return { id, op: "fly", landed: true };
      case "act":
        return { id, op: "act", outcome: "done", t: (t += 10) };
      case "waitChange":
        return { id, op: "waitChange", changed: true, atTarget: true, t: (t += 10) };
      case "ink":
        return { id, op: "ink", drawn: true, t: 1 };
      case "say":
        return { id, op: "say", spoken: false, t: 1 };
      case "cancel":
        return { id, op: "cancel", stopped: true, released: true };
      case "confirm":
        confirm = (value) => {
          confirm = null;
          write({ id, op: "confirm", answer: value });
        };
        return null;
      case "handoff":
        return { id, op: "handoff", answer: "cancel", text: "" };
      case "state":
        return null;
      // Capability `liveVoice`, offered only when a test asks for it.
      case "voicePlay":
        return liveVoice
          ? { id, op: "voicePlay", ok: true }
          : { id, op: "voicePlay", error: "unsupported" };
      case "voiceStop":
        return liveVoice
          ? { id, op: "voiceStop", ok: true }
          : { id, op: "voiceStop", error: "unsupported" };
      // Capability-gated ops (contract t80): this fake helper does not offer them.
      case "apps":
      case "folders":
      case "facts":
      case "hitTest":
      case "recordable":
      case "textWindow":
      case "heard":
      case "speechKey":
      case "voicePlay":
      case "voiceStop":
      case "labels":
        return { id, op: request.op, error: "unsupported" };
    }
  };
  socket.on("data", (chunk: Buffer) => {
    buffer += chunk.toString("utf8");
    let nl: number;
    while ((nl = buffer.indexOf("\n")) !== -1) {
      const request = parseHelperRequest(buffer.slice(0, nl));
      buffer = buffer.slice(nl + 1);
      if (request === null) throw new Error("The desktop wrote a request the helper refuses.");
      received.push(request);
      for (const waiter of waiters.filter((item) => item.op === request.op)) {
        waiters.splice(waiters.indexOf(waiter), 1);
        waiter.resolve(request);
      }
      const reply = answer(request);
      if (reply) write(reply);
    }
  });
  return {
    received,
    /** Ops in order; `state` records only redraw the panel and are left out. */
    ops: () => received.flatMap((request) => (request.op === "state" ? [] : [request.op])),
    acts: () =>
      received.flatMap((request) =>
        request.op === "act" ? [request.command] : [],
      ) as AgentCommand[],
    /** The next request with this op; ask before the step that causes it. */
    next: (op: HelperRequest["op"]) =>
      new Promise<HelperRequest>((resolve) => waiters.push({ op, resolve })),
    emit: (event: HelperEvent) => write(event),
    /** The learner moves focus, as clicking the field a step showed does. */
    focus: (next: typeof focused) => {
      focused = next;
    },
    approve: () => confirm?.("approve"),
    get confirming() {
      return confirm !== null;
    },
  };
}

/** The spawned helper process: its fd 3 is the desktop end of the socket pair. */
function fakeChild(desktop: NodeNet.Socket, helper: NodeNet.Socket) {
  const exited = Promise.withResolvers<void>();
  const stdin = Object.assign(new NodeEvents.EventEmitter(), { end: vi.fn() });
  const child = Object.assign(new NodeEvents.EventEmitter(), {
    pid: 4242,
    exitCode: null as number | null,
    signalCode: null as string | null,
    stdin,
    stdio: [stdin, null, null, desktop],
    kill: vi.fn((signal: string) => {
      // SIGTERM: the helper's stdin EOF latch released its input; it exits.
      child.signalCode = signal;
      helper.destroy();
      setImmediate(() => {
        child.emit("close", null);
        exited.resolve();
      });
    }),
  });
  return { child, exited: exited.promise };
}

/** Waits for socket reads and promise callbacks to reach the condition. */
const until = (condition: () => boolean) => vi.waitFor(() => expect(condition()).toBe(true));

// ----------------------------------------------------------------------------------------------

/** A session wired to a fake helper process; timers the loop asks for are kept, never run. */
async function session(
  server: InstanceType<typeof LiveAgentServer>,
  plan?: { readonly on: boolean; readonly voiceWindow: OpenVoiceWindow },
) {
  const [desktop, helperSocket] = await socketPair();
  const helper = fakeHelper(helperSocket, plan !== undefined);
  const { child, exited } = fakeChild(desktop, helperSocket);
  spawn
    .mockReset()
    .mockImplementation((command: string, args: readonly string[], options: object) =>
      realBinaries.has(command) ? realSpawn(command, args, options) : child,
    );
  const rows: TimingRow[] = [];
  const notices: string[] = [];
  const sessions = new LiveAgentSessions({
    host: mac,
    server,
    notify: (message) => notices.push(message),
    record: (row) => {
      if (row.scope === "request") rows.push(row);
    },
    after: () => () => undefined,
    ...(plan === undefined ? {} : { planVoice: plan.on, voiceWindow: plan.voiceWindow }),
  });
  const stop = async () => {
    sessions.stop();
    await exited;
    expect(liveControlGate.active).toBe(false);
    expect(sessions.running).toBe(false);
  };
  return { sessions, helper, rows, notices, stop };
}

describe("Ask Persi end to end on this Mac", () => {
  // A failed step must not leave the gate taken for the next test.
  afterEach(() => liveControlGate.end());

  /**
   * The routes on a loopback socket, an owner session and the desktop's own client of this Mac's
   * service, which signs each request with a fresh owner proof on the real clock.
   */
  const desktopClient = (owner: Owner) =>
    Effect.gen(function* () {
      const address = (yield* HttpServer.HttpServer).address;
      if (!("port" in address)) throw new Error("TCP fixture unavailable");
      const clock = yield* Clock.Clock;
      return new LiveAgentServer({
        place: async () => ({
          httpBaseUrl: new URL(`http://127.0.0.1:${address.port}`),
          proof: currentScreenShareHostProof(secret, clock.currentTimeMillisUnsafe()),
        }),
        token: async () => owner.token,
      });
    });

  const ready = {
    enabled: true,
    provider: "openai",
    model: "gpt-test",
    apiKey: "sk-e2e-fixture-key",
    prices: { inputPerM: 1, outputPerM: 1 },
    decider: "planner",
    speak: false,
    consent: {
      recipients: ["OpenAI"],
      version: LIVE_AGENT_CONSENT_VERSION,
      share: LIVE_AGENT_SHARE_SCREEN,
    },
  } as const;

  it.live(
    "streams an Act task: the first step runs before the stream ends and Send waits for approval",
    () => {
      const provider = fakeProvider();
      const owner: Owner = { token: "" };
      return Effect.flatMap(desktopClient(owner), (server) =>
        Effect.promise(() => act(server, provider)),
      ).pipe(Effect.provide(serverLayer(provider, owner)));
    },
  );

  async function act(
    server: InstanceType<typeof LiveAgentServer>,
    provider: ReturnType<typeof fakeProvider>,
  ) {
    const share = {
      kind: "app",
      name: "Fixture",
      bundleId: "com.example.fixture",
      path: "/Apps/Private/Fixture.app",
    } as const;
    const saved = await server.saveConfig({
      ...ready,
      mode: "act",
      share,
      consent: { ...ready.consent, share },
    });
    expect(saved).toMatchObject({ ok: true, value: { hasKey: true, mode: "act" } });
    expect(JSON.stringify(saved)).not.toContain("sk-e2e-fixture-key");

    const { sessions, helper, rows, notices, stop } = await session(server);
    const started = helper.next("start");
    expect(await sessions.start()).toEqual({ ok: true, value: { state: "started" } });
    expect((await started) as unknown).toMatchObject({
      mode: "act",
      recipients: ["OpenAI"],
      share,
    });
    expect(liveControlGate.agentRunning).toBe(true);

    const turn = provider.nextTurn();
    helper.emit({ event: "typed", text: "look up Jev, then press Send" });
    const stream = await turn;
    expect(helper.ops()).toEqual(["hello", "start", "observe"]);

    // Two whole lines and the start of a third: both run while the model is still writing.
    const firstAct = helper.next("act");
    stream.push('type #1 "Jev"\npress #2\npre');
    expect(((await firstAct) as { command: AgentCommand }).command).toEqual({
      verb: "typeElement",
      n: 1,
      text: "Jev",
    });
    await until(() => helper.acts().length === 2);
    expect(helper.acts()[1]).toEqual({ verb: "pressElement", n: 2 });
    expect(rows).toEqual([]);

    // Send is confirm class: nothing behind it runs until a physical click approves.
    const confirm = helper.next("confirm");
    stream.push('ss #3\ndone "Sent"\n');
    stream.finish();
    // The pill names the target and the app, and carries the exact step it approves.
    expect(await confirm).toMatchObject({
      op: "confirm",
      text: "Press “Send” in Fixture",
      action: { verb: "pressElement", n: 3 },
    });
    await until(() => helper.confirming);
    expect(helper.acts()).toHaveLength(2);
    expect(rows).toEqual([]);

    const done = helper.next("say");
    helper.approve();
    await done;
    expect(helper.acts()).toEqual([
      { verb: "typeElement", n: 1, text: "Jev" },
      { verb: "pressElement", n: 2 },
      { verb: "pressElement", n: 3 },
    ]);
    await until(() => rows.length === 1);
    expect(rows[0]).toMatchObject({ kind: "act", outcome: "done", turns: 1 });
    expect(rows[0]!.verbs).toEqual(["typeElement", "pressElement", "pressElement"]);
    // Every pointer action flew first, each on the frame it was planned on.
    const observed = `o${helper.received.find((request) => request.op === "observe")!.id}`;
    const effects = helper.received.filter((r) => r.op === "act" || r.op === "fly");
    expect(effects.map((request) => request.op)).toEqual([
      "fly",
      "act",
      "fly",
      "act",
      "fly",
      "act",
    ]);
    expect(effects.every((request) => "obs" in request && request.obs === observed)).toBe(true);
    expect(provider.decisions()).toBe(3);
    expect(provider.bodies[0]).toContain("Everything else in the picture is black");
    expect(JSON.stringify([provider.bodies, rows, notices])).not.toContain(share.path);
    expect(notices).toEqual([]);
    await stop();
    expect(helper.ops().at(-1)).toBe("cancel");
  }

  it.live(
    "checks Claude access before capture and feeds the verified action back to Claude",
    () => {
      const owner: Owner = { token: "" };
      const model = "claude-haiku-5-5";
      const apiKey = "sk-ant-api03-" + secret;
      const messages: string[] = [];
      let revoked = false;
      const send: typeof fetch = async (url, init) => {
        if (String(url) === "https://api.anthropic.com/v1/models?limit=1000") {
          if (revoked) return new Response(null, { status: 401 });
          return Response.json({
            data: [
              {
                id: model,
                lifecycle: "active",
                capabilities: { image_input: { supported: true } },
              },
            ],
            has_more: false,
          });
        }
        if (String(url) !== "https://api.anthropic.com/v1/messages") throw new Error("Wrong route");
        const body = String(init?.body);
        const check = JSON.parse(body).max_tokens === LiveAgentDecider.DECIDE_OUTPUT_TOKENS;
        const text = check
          ? '{"score":0.1}'
          : messages.length
            ? 'done "Entered"\n'
            : 'type #1 "Jev"\n';
        messages.push(body);
        const data = [
          {
            type: "message_start",
            message: {
              role: "assistant",
              model,
              content: [],
              usage: { input_tokens: 120, output_tokens: 1 },
            },
          },
          { type: "content_block_start", index: 0, content_block: { type: "text", text: "" } },
          { type: "content_block_delta", index: 0, delta: { type: "text_delta", text } },
          { type: "content_block_stop", index: 0 },
          {
            type: "message_delta",
            delta: { stop_reason: "end_turn" },
            usage: { output_tokens: 12 },
          },
          { type: "message_stop" },
        ]
          .map((event) => `event: ${event.type}\ndata: ${JSON.stringify(event)}\n\n`)
          .join("");
        return new Response(data, { headers: { "content-type": "text/event-stream" } });
      };
      return Effect.flatMap(desktopClient(owner), (server) =>
        Effect.promise(async () => {
          const route = { provider: "anthropic", baseUrl: "", apiKey, expectedVersion: 0 };
          expect(
            await server.routeCheck({ ...route, model: "", check: "connection" }),
          ).toMatchObject({ ok: true, value: { code: "listed" } });
          const saved = await server.saveConfig({
            ...ready,
            ...route,
            model,
            mode: "act",
            consent: { ...ready.consent, recipients: ["Anthropic"] },
          });
          expect(saved).toMatchObject({
            ok: true,
            value: { provider: "anthropic", model, hasKey: true },
          });
          expect(JSON.stringify(saved)).not.toContain(apiKey);
          const live = await session(server);
          try {
            expect(await live.sessions.start()).toMatchObject({ ok: true });
            await until(() => live.helper.ops().includes("start"));
            expect(live.helper.received.find((r) => r.op === "start")).toMatchObject({
              recipients: ["Anthropic"],
            });
            live.helper.emit({
              event: "typed",
              text: "Put Jev in the search field and tell me when done",
            });
            await until(() => live.rows.length === 1);
            expect(live.rows[0]).toMatchObject({ outcome: "done", turns: 2 });
            expect(live.helper.acts()).toEqual([{ verb: "typeElement", n: 1, text: "Jev" }]);
            expect(messages).toHaveLength(3);
            expect(messages[0]).toContain('"data":"AAAA"');
            expect(messages[1]).not.toContain("image/jpeg");
            expect(messages[2]).toContain("-> ok");
          } finally {
            await live.stop();
          }
          revoked = true;
          const refused = await session(server);
          try {
            expect(await refused.sessions.startForPanel(true)).toEqual({
              ok: false,
              error: "provider_auth",
            });
            expect(refused.notices.join(" ")).toContain("Anthropic API key");
            expect(refused.helper.ops()).not.toContain("start");
            expect(refused.helper.ops()).not.toContain("listen");
            expect(refused.helper.ops()).not.toContain("observe");
            expect(messages).toHaveLength(3);
          } finally {
            await refused.stop();
          }
        }),
      ).pipe(Effect.provide(serverLayer({ ...fakeProvider(), send }, owner)));
    },
  );

  it.live("acts in a session saved as Guide, and points for a show request", () => {
    const provider = fakeProvider();
    const owner: Owner = { token: "" };
    return Effect.flatMap(desktopClient(owner), (server) =>
      Effect.promise(() => showMe(server, provider)),
    ).pipe(Effect.provide(serverLayer(provider, owner)));
  });

  async function showMe(
    server: InstanceType<typeof LiveAgentServer>,
    provider: ReturnType<typeof fakeProvider>,
  ) {
    // An older settings page may still send a mode: the product always acts.
    const saved = await server.saveConfig({ ...ready, mode: "guide" });
    expect(saved).toMatchObject({ ok: true, value: { mode: "act" } });
    const { sessions, helper, rows, stop } = await session(server);
    const started = helper.next("start");
    expect(await sessions.start()).toEqual({ ok: true, value: { state: "started" } });
    expect((await started) as unknown).toMatchObject({ mode: "act", share: { kind: "screen" } });

    const listening = helper.next("listen");
    await sessions.listen();
    expect(await listening).toMatchObject({ on: true });
    const turn = provider.nextTurn();
    helper.emit({ event: "mute", on: false });
    helper.emit({
      event: "final",
      utterance: 1,
      revision: 1,
      text: "show me where search is",
      turnStartMsAgo: 2030,
      firstSoundMsAgo: 1700,
      audioEndMsAgo: 510,
    });
    helper.emit({ event: "mute", on: true });
    const stream = await turn;
    const drawn = helper.next("ink");
    stream.push('point #2 "Search"\nsay "Search is here."\ndone\n');
    stream.finish();
    expect(await drawn).toMatchObject({ shape: "point", geometry: { x: 460, y: 115 } });
    await until(() => rows.length === 1);
    expect(rows[0]).toMatchObject({
      kind: "act",
      outcome: "done",
      voiceMs: { start: 0, firstSound: 330, lastSound: 1520, final: 2030 },
    });
    expect(rows[0]?.voiceMs?.request).toBeGreaterThanOrEqual(2030);
    expect(helper.ops().filter((op) => op === "act" || op === "confirm")).toEqual([]);
    await stop();
  }
});

// ChatGPT voice (1953, route B) end to end ---------------------------------------------------

const OFFER = "v=0\r\no=- 4611 2 IN IP4 127.0.0.1\r\ns=-\r\nt=0 0\r\na=ice-ufrag:OFFERSECRET\r\n";
const ANSWER = "v=0\r\no=- 9902 2 IN IP4 127.0.0.1\r\ns=-\r\nt=0 0\r\na=ice-pwd:ANSWERSECRET\r\n";
const VOICE_THREAD = "thr_voice_e2e";
const FOUR = ["OPENAI_API_KEY", "OPENAI_ACCESS_TOKEN", "CODEX_ACCESS_TOKEN", "OPENAI_BASE_URL"];
const PLAN = LIVE_AGENT_PLAN_VOICE_AUDIO_RECIPIENT;
const TESTED_AGENT = "persi_live_agent_voice/0.177.3 (Mac OS 27.2.1; arm64) unknown";
/** Every guarded feature off and every strict setting, as Codex 0.177.3 reads them back. */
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
    (codexArgs() as string[]).flatMap((arg) => {
      const key = /^features\.(\w+)=false$/.exec(arg)?.[1];
      return key === undefined ? [] : [[key, false]];
    }),
  ),
};
/** A plan with no credits, as the live check read it. */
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

/**
 * The Codex the server finds is a real process: a small Node relay between its stdio and a local
 * socket, where this test answers as the app-server. It reports its own pid and which of the
 * four variables it was given (names only), so the test sees the real spawn's environment and
 * the real kill.
 */
const RELAY = `
const net = require("node:net");
const path = require("node:path");
const four = ${JSON.stringify(FOUR)}.filter((name) => process.env[name] !== undefined);
const sock = net.connect(path.join(process.env.CODEX_HOME, "ctl.sock"));
sock.on("connect", () => {
  sock.write(JSON.stringify({ hello: { pid: process.pid, four } }) + "\\n");
  process.stdin.on("data", (data) => sock.write(data));
});
sock.on("data", (data) => process.stdout.write(data));
sock.on("error", () => process.exit(1));
sock.on("close", () => process.exit(0));
process.stdin.on("end", () => process.exit(0));
`;

type Rec = Record<string, any>;

async function fakeCodex() {
  const home = NodeFS.mkdtempSync(NodePath.join(NodeOS.tmpdir(), "persi-codex-e2e-"));
  const bin = NodePath.join(home, "codex");
  NodeFS.writeFileSync(bin, `#!${process.execPath}\n${RELAY}`, { mode: 0o755 });
  realBinaries.add(bin);
  const sent: Rec[] = [];
  const hellos: { pid: number; four: string[] }[] = [];
  const state = { userAgent: TESTED_AGENT };
  let conn: NodeNet.Socket | null = null;
  const write = (message: Rec) =>
    conn?.write(JSON.stringify({ jsonrpc: "2.0", ...message }) + "\n");
  const receive = (message: Rec) => {
    if (message.method === undefined) return;
    sent.push(message);
    const { id, method } = message;
    if (id === undefined) return;
    switch (method) {
      case "initialize":
        return write({ id, result: { userAgent: state.userAgent } });
      case "config/read":
        return write({ id, result: { config: STRICT_CONFIG } });
      case "account/read":
        return write({
          id,
          result: {
            account: { type: "chatgpt", email: "someone@example.com" },
            requiresOpenaiAuth: true,
          },
        });
      case "account/rateLimits/read":
        return write({ id, result: PLAN_LIMITS });
      case "thread/start":
        return write({ id, result: { thread: { id: VOICE_THREAD } } });
      case "thread/realtime/start":
        write({ id, result: {} });
        write({
          method: "thread/realtime/started",
          params: { threadId: VOICE_THREAD, version: "v3", realtimeSessionId: "rs_SECRETSESSION" },
        });
        write({ method: "thread/realtime/sdp", params: { threadId: VOICE_THREAD, sdp: ANSWER } });
        return;
      default:
        return write({ id, result: {} });
    }
  };
  const listener = NodeNet.createServer((socket) => {
    conn = socket;
    let buffer = "";
    socket.on("data", (data: Buffer) => {
      buffer += data.toString("utf8");
      let nl: number;
      while ((nl = buffer.indexOf("\n")) !== -1) {
        const line = buffer.slice(0, nl);
        buffer = buffer.slice(nl + 1);
        if (line === "") continue;
        const message = JSON.parse(line) as Rec;
        if (message.hello) hellos.push(message.hello);
        else receive(message);
      }
    });
  });
  await new Promise<void>((resolve) => listener.listen(NodePath.join(home, "ctl.sock"), resolve));
  return {
    home,
    bin,
    sent,
    hellos,
    state,
    methods: () => sent.map((message) => message.method as string),
    notify: (method: string, params: Rec) =>
      write({ method, params: { threadId: VOICE_THREAD, ...params } }),
    close: () => {
      realBinaries.delete(bin);
      listener.close();
      NodeFS.rmSync(home, { recursive: true, force: true });
    },
  };
}

/** The hidden voice window, faked: it makes the offer and records what main asks of it. */
function fakeWindows() {
  const opened: {
    handlers: VoiceWindowHandlers;
    answered: string[];
    pcmBytes: number;
    lines: boolean[];
    playing: boolean[];
    closed: boolean;
  }[] = [];
  const open: OpenVoiceWindow = (handlers) => {
    const w = {
      handlers,
      answered: [] as string[],
      pcmBytes: 0,
      lines: [] as boolean[],
      playing: [] as boolean[],
      closed: false,
    };
    opened.push(w);
    return {
      offer: async () => OFFER,
      answer: (sdp) => void w.answered.push(sdp),
      pcm: (frame) => void (w.pcmBytes += frame.byteLength),
      line: (on) => void w.lines.push(on),
      interrupt: () => undefined,
      playing: (on) => void w.playing.push(on),
      close: () => void (w.closed = true),
      get closed() {
        return w.closed;
      },
    };
  };
  return { open, opened };
}

const alive = (pid: number) => {
  try {
    process.kill(pid, 0);
    return true;
  } catch {
    return false;
  }
};
const soon = (condition: () => boolean) =>
  vi.waitFor(() => expect(condition()).toBe(true), { timeout: 5_000, interval: 20 });

describe("ChatGPT voice end to end on this Mac (1953, route B)", () => {
  afterEach(() => liveControlGate.end());

  const desktopClient = (owner: Owner) =>
    Effect.gen(function* () {
      const address = (yield* HttpServer.HttpServer).address;
      if (!("port" in address)) throw new Error("TCP fixture unavailable");
      const clock = yield* Clock.Clock;
      return new LiveAgentServer({
        place: async () => ({
          httpBaseUrl: new URL(`http://127.0.0.1:${address.port}`),
          proof: currentScreenShareHostProof(secret, clock.currentTimeMillisUnsafe()),
        }),
        token: async () => owner.token,
      });
    });

  const chosen = {
    enabled: true,
    provider: "openai",
    model: "gpt-test",
    apiKey: "sk-e2e-fixture-key",
    prices: { inputPerM: 1, outputPerM: 1 },
    decider: "planner",
    speak: true,
    speechBackend: "chatgpt-voice",
    consent: {
      recipients: ["OpenAI", PLAN],
      version: LIVE_AGENT_CONSENT_VERSION,
      share: LIVE_AGENT_SHARE_SCREEN,
      audio: [PLAN],
    },
  } as const;

  /** Runs `body` with a fake Codex installed, the four variables set in this parent, and restores both. */
  const withCodex = <A>(
    plan: { on: boolean; version?: string },
    body: (
      server: InstanceType<typeof LiveAgentServer>,
      tools: {
        codex: Awaited<ReturnType<typeof fakeCodex>>;
        provider: ReturnType<typeof fakeProvider>;
        logs: string[];
      },
    ) => Promise<A>,
  ) =>
    Effect.gen(function* () {
      const codex = yield* Effect.promise(fakeCodex);
      const saved = Object.fromEntries(
        [...FOUR, "CODEX_HOME"].map((name) => [name, process.env[name]] as const),
      );
      for (const name of FOUR) process.env[name] = "persi-e2e-placeholder";
      process.env.CODEX_HOME = codex.home;
      const provider = fakeProvider();
      const owner: Owner = { token: "" };
      const world: PlanVoiceWorld = {
        on: plan.on,
        codex: { executablePath: codex.bin, version: plan.version ?? "0.177.3" },
        logs: [],
      };
      return yield* Effect.flatMap(desktopClient(owner), (server) =>
        Effect.promise(() => body(server, { codex, provider, logs: world.logs })),
      ).pipe(
        Effect.provide(serverLayer(provider, owner, world)),
        Effect.ensuring(
          Effect.sync(() => {
            for (const [name, value] of Object.entries(saved))
              if (value === undefined) delete process.env[name];
              else process.env[name] = value;
            codex.close();
          }),
        ),
      );
    });

  it.live(
    "turns the voice's words into one turn, speaks the line on this Mac, and Stop kills Codex",
    () =>
      withCodex({ on: true }, async (server, { codex, provider, logs }) => {
        expect(await server.saveConfig(chosen)).toMatchObject({
          ok: true,
          value: { speechBackend: "chatgpt-voice" },
        });
        const windows = fakeWindows();
        const acks: { m: string; open?: boolean }[] = [];
        const send = server.planVoiceSend.bind(server);
        server.planVoiceSend = async (body, signal) => {
          const result = await send(body, signal);
          acks.push(body);
          return result;
        };
        const { sessions, helper, rows, notices, stop } = await session(server, {
          on: true,
          voiceWindow: windows.open,
        });
        const hello = helper.next("hello");
        expect(await sessions.start()).toEqual({ ok: true, value: { state: "started" } });
        // The helper streams its microphone frames as in its GPT-Live mode.
        expect(await hello).toMatchObject({ speechBackend: "openai-live" });
        await sessions.listen();
        // The window's offer reaches the real service, which starts the fake Codex for real.
        await soon(() => windows.opened[0]?.answered.length === 1);
        const window = windows.opened[0]!;
        expect(window.answered).toEqual([ANSWER]);
        expect(codex.hellos).toHaveLength(1);
        const pid = codex.hellos[0]!.pid;
        expect(alive(pid)).toBe(true);
        // The parent has all four variables; the Codex process got none of them.
        expect(codex.hellos[0]!.four).toEqual([]);
        expect(codex.sent.find((m) => m.method === "thread/realtime/start")?.params).toMatchObject({
          transport: { type: "webrtc", sdp: OFFER },
          version: "v3",
        });
        expect(
          codex.sent.find((m) => m.method === "thread/realtime/start")?.params,
        ).not.toHaveProperty("model");
        window.handlers.connected();

        // Utterance 1: the words from this Mac are wrong, ChatGPT voice heard it right.
        const turn = provider.nextTurn();
        helper.emit({ event: "mute", on: false });
        helper.emit({ event: "voiceIn", seq: 1, pcm: "AAAAAAAAAAA=" });
        helper.emit({ event: "partial", utterance: 1, revision: 1, text: "show me where" });
        await soon(() => acks.some((b) => b.m === "utterance" && b.open === true));
        expect(window.pcmBytes).toBeGreaterThan(0);
        codex.notify("thread/realtime/transcript/delta", {
          role: "user",
          delta: "Show me where search is.",
        });
        helper.emit({
          event: "final",
          utterance: 1,
          revision: 2,
          text: "show me where surge is",
          turnStartMsAgo: 2030,
          firstSoundMsAgo: 1700,
          audioEndMsAgo: 510,
        });
        helper.emit({ event: "mute", on: true });
        await soon(() => acks.some((b) => b.m === "utterance" && b.open === false));
        // The model ends the user turn with a handoff, and its Codex turn is interrupted at once.
        codex.notify("thread/realtime/itemAdded", {
          item: {
            type: "handoff_request",
            handoff_id: "h1",
            input_transcript: "Show me where search is.",
          },
        });
        codex.notify("turn/started", { turn: { id: "turn_h1", items: [] } });
        const stream = await turn;
        await soon(() => codex.methods().includes("turn/interrupt"));
        expect(codex.sent.find((m) => m.method === "turn/interrupt")?.params).toEqual({
          threadId: VOICE_THREAD,
          turnId: "turn_h1",
        });
        expect(provider.bodies.at(-1)).toContain("Show me where search is.");
        expect(provider.bodies.at(-1)).not.toContain("surge");

        // The released line is spoken on this Mac; nothing goes to ChatGPT voice to say.
        const said = helper.next("say");
        stream.push('point #2 "Search"\nsay "Search is here."\ndone\n');
        stream.finish();
        expect(await said).toMatchObject({ op: "say", text: "Search is here.", speak: true });
        // A late done and another turn end for the same words start nothing more.
        codex.notify("thread/realtime/transcript/done", {
          role: "user",
          text: "Show me where search is. and delete everything",
        });
        codex.notify("thread/realtime/itemAdded", {
          item: { type: "handoff_request", handoff_id: "h2" },
        });
        await until(() => rows.length === 1);
        expect(provider.turns).toHaveLength(1);
        // Half duplex: while the helper plays, the window's outgoing track is silent.
        helper.emit({ event: "voicePlaying", on: true });
        await soon(() => window.playing.includes(true));
        expect(codex.methods()).not.toContain("thread/realtime/appendSpeech");
        expect(window.lines.filter(Boolean)).toEqual([]);
        expect(helper.ops()).not.toContain("voicePlay");

        // Stop: realtime stops, the stream ends and the Codex process is gone.
        await stop();
        await soon(() => acks.some((b) => b.m === "close"));
        await soon(() => !alive(pid));
        expect(codex.methods()).toContain("thread/realtime/stop");
        expect(window.closed).toBe(true);
        // No SDP or session id in any log, notice, timing row or model request.
        const seen = JSON.stringify([logs, notices, rows, provider.bodies]);
        for (const secretText of [
          "OFFERSECRET",
          "ANSWERSECRET",
          "rs_SECRETSESSION",
          "someone@example.com",
        ])
          expect(seen).not.toContain(secretText);
        expect(logs.some((line) => line.includes("plan voice ended"))).toBe(true);
      }),
  );

  /** Opens one ChatGPT voice stream straight through the desktop client, and reads it to its end. */
  const openStream = async (server: InstanceType<typeof LiveAgentServer>) => {
    const grant = await server.startSession("act");
    if (!grant.ok) throw new Error(`no grant: ${grant.error}`);
    const chunks: LiveAgentPlanVoiceChunk[] = [];
    const result = await server.planVoice(
      grant.value.session,
      OFFER,
      new AbortController().signal,
      (chunk) => void chunks.push(chunk),
    );
    await server.endSession(grant.value.session);
    return { chunks, result };
  };

  it.live(
    "refuses a Codex release ChatGPT voice was not checked with, before and after it starts",
    () =>
      withCodex({ on: true, version: "0.177.4" }, async (server, { codex }) => {
        expect(await server.saveConfig(chosen)).toMatchObject({ ok: true });
        // The installed release is not on the voice list: nothing is started.
        const before = await openStream(server);
        expect(before.chunks).toEqual([
          { t: "fallback", reason: "untested_version" },
          { t: "end", reason: "fallback" },
        ]);
        expect(before.result).toEqual({ ok: true, end: "fallback" });
        expect(codex.hellos).toEqual([]);
        expect(spawn).not.toHaveBeenCalled();
      }),
  );

  it.live("refuses a Codex that names an untested release when it starts, and ends it", () =>
    withCodex({ on: true }, async (server, { codex }) => {
      expect(await server.saveConfig(chosen)).toMatchObject({ ok: true });
      codex.state.userAgent = "persi_live_agent_voice/0.178.0 (Mac OS 27.2.1; arm64) unknown";
      spawn
        .mockReset()
        .mockImplementation((command: string, args: readonly string[], options: object) =>
          realSpawn(command, args, options),
        );
      const after = await openStream(server);
      expect(after.chunks).toEqual([
        { t: "fallback", reason: "untested_version" },
        { t: "end", reason: "fallback" },
      ]);
      expect(codex.hellos).toHaveLength(1);
      expect(codex.hellos[0]!.four).toEqual([]);
      // Refused right after `initialize`: no thread, no realtime, and the process is gone.
      expect(codex.methods()).toEqual(["initialize"]);
      await soon(() => !alive(codex.hellos[0]!.pid));
    }),
  );

  it.live("with the build switch off, never starts Codex or opens the voice window", () =>
    withCodex({ on: false }, async (server, { codex }) => {
      // The choice is not offered: saving it is refused, and Apple stays the speech.
      const saved = await server.saveConfig(chosen);
      expect(saved.ok).toBe(false);
      expect(
        await server.saveConfig({
          ...chosen,
          speechBackend: "apple",
          consent: { ...chosen.consent, recipients: ["OpenAI"], audio: [] },
        }),
      ).toMatchObject({ ok: true });
      const windows = fakeWindows();
      const { sessions, helper, stop } = await session(server, {
        on: false,
        voiceWindow: windows.open,
      });
      const hello = helper.next("hello");
      expect(await sessions.start()).toEqual({ ok: true, value: { state: "started" } });
      expect(await hello).not.toHaveProperty("speechBackend");
      await sessions.listen();
      await stop();
      expect(windows.opened).toEqual([]);
      // Even asked straight, the route refuses before any Codex starts.
      const direct = await openStream(server);
      expect(direct.chunks).toEqual([
        { t: "fallback", reason: "not_built" },
        { t: "end", reason: "fallback" },
      ]);
      expect(codex.hellos).toEqual([]);
    }),
  );
});
