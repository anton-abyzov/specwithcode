// @effect-diagnostics nodeBuiltinImport:off globalFetch:off anyUnknownInErrorContext:off -- A real loopback server, a real socket pair for fd 3, a fake provider fetch and server modules the desktop type program cannot see.
/**
 * Ask Persi end to end, offline: the real session, loop, pipe framing and server client on the
 * desktop side, the real routes, config, grant, spend and decision model on a loopback server,
 * and a fake helper that speaks the real protocol over a real socket pair. Only the provider's
 * fetch is fake; nothing posts input, captures the screen, opens the microphone or calls out.
 */
import * as NodeEvents from "node:events";
import * as NodeHttp from "node:http";
import * as NodeNet from "node:net";
import * as NodeURL from "node:url";

import * as NodeHttpServer from "@effect/platform-node/NodeHttpServer";
import * as NodeServices from "@effect/platform-node/NodeServices";
import { it } from "@effect/vitest";
import { AuthAccessWriteScope, AuthOrchestrationOperateScope } from "@specweave-studio/contracts";
import { currentScreenShareHostProof } from "@specweave-studio/shared/desktopBootstrapToken";
import {
  LIVE_AGENT_CONSENT_VERSION,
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
import * as HttpRouter from "effect/http/HttpRouter";
import * as HttpServer from "effect/http/HttpServer";
import { afterEach, describe, expect, vi } from "vite-plus/test";

import { liveControlGate } from "../window/liveControlGate.ts";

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
const ServerSettings = await load("serverSettings.ts");
const { TeamRules } = await load("teamRules/TeamRules.ts");
const { GptLive, GptLiveError } = await load("voice/live/gptLivePort.ts");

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

function serverLayer(
  provider: ReturnType<typeof fakeProvider>,
  owner: Owner,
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
    LiveAgentVoice.layer.pipe(
      Layer.provide(
        Layer.succeed(GptLive)({
          connect: () => Effect.fail(new GptLiveError({ reason: "unreachable" })),
        }),
      ),
    ),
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
  const stack = HttpRouter.serve(routeLayer, { disableListenLog: true, disableLogger: true }).pipe(
    Layer.provide(services),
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
  // Built from untyped server modules; the routes' own test checks these types.
  const layer: ServerModule[string] = issue.pipe(Layer.provideMerge(stack));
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
function fakeHelper(socket: NodeNet.Socket) {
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
          capabilities: ["capture", "elements", "ink", "input", "companion", "listen"],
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

  /** A session wired to a fake helper process; timers the loop asks for are kept, never run. */
  async function session(server: InstanceType<typeof LiveAgentServer>) {
    const [desktop, helperSocket] = await socketPair();
    const helper = fakeHelper(helperSocket);
    const { child, exited } = fakeChild(desktop, helperSocket);
    spawn.mockReset().mockReturnValue(child);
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
    });
    const stop = async () => {
      sessions.stop();
      await exited;
      expect(liveControlGate.active).toBe(false);
      expect(sessions.running).toBe(false);
    };
    return { sessions, helper, rows, notices, stop };
  }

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
