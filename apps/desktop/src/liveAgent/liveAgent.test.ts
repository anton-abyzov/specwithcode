// @effect-diagnostics nodeBuiltinImport:off -- The helper's fd 3 is a Node duplex socket.
import * as NodeEvents from "node:events";
import * as NodeStream from "node:stream";

import { LIVE_AGENT_MAX_RECORD_BYTES } from "@specweave-studio/shared/liveAgent/limits";
import {
  LIVE_AGENT_PROTOCOL_VERSION,
  encodeHelperMessage,
  parseHelperRequest,
  type HelperEvent,
  type HelperReply,
  type HelperReplyOp,
  type HelperRequest,
  type LiveAgentConfig,
  type LiveAgentGrant,
  type LiveAgentMode,
  type LiveAgentPermissions,
  type LiveAgentState,
  type LiveAgentStatus,
  type LiveAgentStreamChunk,
  type LiveAgentTurnRequest,
  type ObserveFrame,
} from "@specweave-studio/shared/liveAgent/protocol";
import { afterEach, beforeEach, describe, expect, it, vi } from "vite-plus/test";

import { rig as screenShareRig } from "../screenShare/screenShareSession.testkit.ts";
import { liveControlGate } from "../window/liveControlGate.ts";

const spawn = vi.fn();
const execFile = vi.fn();
const app = new NodeEvents.EventEmitter();
const power = Object.assign(new NodeEvents.EventEmitter(), {
  getSystemIdleState: vi.fn(() => "active"),
});
vi.mock("electron", () => ({ app, powerMonitor: power }));
vi.mock("node:child_process", () => ({ spawn, execFile }));
vi.mock("../electron/DesktopOffscreen.ts", () => ({ isDesktopOffscreenTest: () => false }));

const { LiveAgentPipe, PipeClosedError } = await import("./LiveAgentPipe.ts");
const { GrantKeeper, LiveAgentServer } = await import("./LiveAgentServer.ts");
const { HANDOFF_POLL_MS, LiveAgentLoop } = await import("./liveAgentLoop.ts");
const { LiveAgentSessions } = await import("./LiveAgentSession.ts");
type HelperRequestBody = import("./LiveAgentPipe.ts").HelperRequestBody;
type LoopGrants = import("./liveAgentLoop.ts").LoopGrants;
type LoopServer = import("./liveAgentLoop.ts").LoopServer;
type TimingRow = import("./liveAgentLoop.ts").TimingRow;
type TurnResult = import("./LiveAgentServer.ts").TurnResult;

const flush = () => new Promise<void>((resolve) => setImmediate(resolve));

const grant: LiveAgentGrant = {
  session: "session-0001",
  expiresAtMs: Number.MAX_SAFE_INTEGER,
  configVersion: 1,
  provider: "openai",
  model: "test-model",
  mode: "act",
  decider: "off",
  recipients: ["OpenAI"],
  grid: false,
  capUsd: 2,
};

const granted: LiveAgentPermissions = {
  microphone: "granted",
  speech: "granted",
  screen: "granted",
  accessibility: "granted",
  inputMonitoring: "granted",
};

const textFocus = (name: string, role = "AXTextField") => ({
  role,
  name,
  isTextField: true,
  isSecure: false,
});

const frameBody = (over: Partial<ObserveFrame> = {}) => ({
  obs: "obs-1",
  frame: { jpeg: "AAAA", width: 1280, height: 800 },
  t: 10,
  cursor: { x: 100, y: 200 },
  app: { name: "Safari", bundleId: "com.apple.Safari", pid: 7 },
  window: null,
  focused: null,
  elements: [{ n: 1, role: "AXButton", name: "Search", x: 600, y: 600, w: 80, h: 30 }],
  ...over,
});

// -----------------------------------------------------------------------------------------------
// Admission

describe("the agent gate", () => {
  afterEach(() => liveControlGate.end());

  it("refuses viewers, controllers and computer use while the agent runs", async () => {
    expect(liveControlGate.begin("agent")).toBe(true);
    expect(liveControlGate.admitViewer()).toBeNull();
    expect(liveControlGate.reserveController()).toBeNull();
    expect(liveControlGate.begin("controls")).toBe(false);
    expect(liveControlGate.begin("display")).toBe(false);
    await expect(liveControlGate.withAgent(async () => true)).rejects.toThrow("before using");
    liveControlGate.end();
    const release = liveControlGate.admitViewer();
    expect(release).not.toBeNull();
    release?.();
  });

  it("tells screen sharing it is busy for exactly as long as the agent runs", () => {
    const changes: boolean[] = [];
    const share = screenShareRig({ viewerBusy: () => liveControlGate.agentRunning });
    const stop = liveControlGate.onAgentChange(() => changes.push(share.sessions.status().busy));
    expect(share.sessions.status().busy).toBe(false);
    expect(liveControlGate.begin("controls")).toBe(true);
    liveControlGate.end();
    expect(changes).toEqual([]);
    expect(liveControlGate.begin("agent")).toBe(true);
    expect(share.sessions.status().busy).toBe(true);
    liveControlGate.end();
    expect(share.sessions.status().busy).toBe(false);
    expect(changes).toEqual([true, false]);
    stop();
    expect(liveControlGate.begin("agent")).toBe(true);
    expect(changes).toEqual([true, false]);
  });

  it("refuses the agent while a view is held, a remote grant is in flight or computer use runs", async () => {
    const viewer = liveControlGate.admitViewer()!;
    expect(liveControlGate.begin("agent")).toBe(false);
    viewer();
    viewer();
    const controller = liveControlGate.reserveController()!;
    expect(liveControlGate.begin("agent")).toBe(false);
    controller();
    const using = Promise.withResolvers<void>();
    const running = liveControlGate.withAgent(() => using.promise);
    expect(liveControlGate.begin("agent")).toBe(false);
    using.resolve();
    await running;
    expect(liveControlGate.begin("agent")).toBe(true);
  });
});

// -----------------------------------------------------------------------------------------------
// The fd 3 wire

function pipeRig() {
  const written: string[] = [];
  const socket = new NodeStream.Duplex({
    read() {},
    write(chunk, _encoding, done) {
      written.push(String(chunk));
      done();
    },
  });
  const events: HelperEvent[] = [];
  const closes: string[] = [];
  const pipe = new LiveAgentPipe(socket, {
    onEvent: (event) => events.push(event),
    onClose: (reason) => closes.push(reason),
  });
  return { socket, written, events, closes, pipe };
}

const helloReply = (id: number, permissions: LiveAgentPermissions = granted): HelperReply => ({
  id,
  op: "hello",
  version: LIVE_AGENT_PROTOCOL_VERSION,
  capabilities: ["capture"],
  permissions,
});

describe("the helper pipe", () => {
  afterEach(() => vi.useRealTimers());

  it("keeps partial lines and split characters across chunks and numbers requests in order", async () => {
    const r = pipeRig();
    const hello = r.pipe.request({
      op: "hello",
      version: LIVE_AGENT_PROTOCOL_VERSION,
      mode: "act",
    });
    const bytes = Buffer.from(
      encodeHelperMessage({ event: "typed", text: "café ☕ now" })! +
        encodeHelperMessage(helloReply(1))!,
    );
    const cut = bytes.indexOf(Buffer.from("☕")) + 1;
    r.socket.push(bytes.subarray(0, cut));
    r.socket.push(bytes.subarray(cut, cut + 20));
    r.socket.push(bytes.subarray(cut + 20));
    await expect(hello).resolves.toMatchObject({ id: 1, op: "hello" });
    expect(r.events).toEqual([{ event: "typed", text: "café ☕ now" }]);
    void r.pipe.request({ op: "cancel", generation: 1 }).catch(() => undefined);
    expect(r.written.map((line) => JSON.parse(line).id)).toEqual([1, 2]);
    // A second reply to id 1 is not trusted.
    r.socket.push(encodeHelperMessage(helloReply(1))!);
    await flush();
    expect(r.closes).toEqual(["unknown_reply"]);
  });

  it.each([
    ["malformed", Buffer.from("{not json\n")],
    ["too_large", Buffer.alloc(LIVE_AGENT_MAX_RECORD_BYTES, 0x20)],
    ["unknown_reply", Buffer.from(encodeHelperMessage({ id: 1, op: "say", spoken: true, t: 1 })!)],
  ])("closes on %s and fails the waiting request", async (reason, bytes) => {
    const r = pipeRig();
    const waiting = r.pipe.request({ op: "observe", elements: true });
    r.socket.push(bytes);
    await expect(waiting).rejects.toEqual(new PipeClosedError(reason as never));
    expect(r.closes).toEqual([reason]);
    expect(r.socket.destroyed).toBe(true);
  });

  it("closes when a reply does not come in time", async () => {
    vi.useFakeTimers();
    const r = pipeRig();
    const waiting = r.pipe.request({ op: "observe", elements: true });
    vi.advanceTimersByTime(4_999);
    expect(r.closes).toEqual([]);
    vi.advanceTimersByTime(1);
    await expect(waiting).rejects.toBeInstanceOf(PipeClosedError);
    expect(r.closes).toEqual(["timeout"]);
  });
});

// -----------------------------------------------------------------------------------------------
// The turn loop

type Answer = (body: HelperRequestBody) => object | Promise<object>;
type TurnScript = (
  onChunk: (chunk: LiveAgentStreamChunk) => void,
  signal: AbortSignal,
) => Promise<TurnResult>;

const stream =
  (...texts: string[]): TurnScript =>
  async (onChunk) => {
    for (const v of texts) onChunk({ t: "text", v });
    return { ok: true, end: { reason: "stop" } };
  };

const defaults: Record<HelperReplyOp, Answer> = {
  hello: () => helloReply(0),
  permissions: () => ({ permissions: granted }),
  start: () => ({ started: true }),
  observe: () => frameBody(),
  act: () => ({ outcome: "done", t: 20 }),
  waitChange: () => ({ changed: true, t: 30 }),
  fly: () => ({ landed: true }),
  ink: () => ({ drawn: true, t: 25 }),
  confirm: () => ({ answer: "approve" }),
  handoff: () => ({ answer: "cancel", text: "" }),
  say: () => ({ spoken: true, t: 26 }),
  cancel: () => ({ stopped: true, released: true }),
};

function loopRig(
  mode: LiveAgentMode,
  options: {
    answers?: Partial<Record<HelperReplyOp, Answer>>;
    turns?: TurnScript[];
    grants?: (clock: { now: number }) => LoopGrants;
    server?: (base: LoopServer) => LoopServer;
  } = {},
) {
  const clock = { now: 1_000 };
  const sent: HelperRequestBody[] = [];
  const states: LiveAgentState[] = [];
  const rows: TimingRow[] = [];
  const timers: { at: number; run: () => void; live: boolean }[] = [];
  const turnRequests: LiveAgentTurnRequest[] = [];
  const scripts = [...(options.turns ?? [])];
  const base: LoopServer = {
    turn: vi.fn(async (request, signal, onChunk) => {
      turnRequests.push(request);
      return (scripts.shift() ?? stream())(onChunk, signal);
    }),
    decide: vi.fn(async () => null),
    handoff: vi.fn(async () => ({ ok: false }) as const),
    handoffStatus: vi.fn(async () => ({ ok: false }) as const),
  };
  const server = options.server ? options.server(base) : base;
  const lost = vi.fn();
  const modeChanged = vi.fn();
  const loop = new LiveAgentLoop(
    {
      helper: {
        request: (body) => {
          sent.push(body);
          const answer = options.answers?.[body.op] ?? defaults[body.op];
          return Promise.resolve(answer(body)).then(
            (value) => ({ id: sent.length, op: body.op, ...value }) as never,
          );
        },
        notify: (body) => {
          states.push(body.state);
          return true;
        },
      },
      server,
      grants: options.grants?.(clock) ?? { grant, check: async () => true },
      speak: false,
      confirmSeconds: 8,
      now: () => clock.now,
      after: (ms, run) => {
        const timer = { at: clock.now + ms, run, live: true };
        timers.push(timer);
        return () => {
          timer.live = false;
        };
      },
      record: (row) => rows.push(row),
      lost,
      modeChanged,
      requestId: () => "request-0001",
    },
    mode,
  );
  const advance = (ms: number) => {
    clock.now += ms;
    for (const timer of timers.filter((item) => item.live && item.at <= clock.now)) {
      timer.live = false;
      timer.run();
    }
  };
  const ops = () => sent.map((body) => body.op);
  const count = (op: HelperReplyOp) => ops().filter((item) => item === op).length;
  const typed = (text: string) => loop.handle({ event: "typed", text });
  return {
    loop,
    clock,
    sent,
    states,
    rows,
    server,
    lost,
    modeChanged,
    advance,
    ops,
    count,
    typed,
    turnRequests,
  };
}

describe("the turn loop", () => {
  it("runs an instant command with zero network", async () => {
    const fetch = vi.fn();
    const server = new LiveAgentServer({
      place: async () => ({ httpBaseUrl: new URL("http://127.0.0.1:3773"), proof: "test-proof" }),
      token: async () => "test-token",
      fetch,
    });
    const r = loopRig("act", {
      server: () => server,
      grants: (clock) => {
        const keeper = new GrantKeeper(
          server,
          () => clock.now,
          () => 0,
        );
        keeper.set(grant);
        return keeper;
      },
    });
    r.typed("scroll down");
    await vi.waitFor(() => expect(r.rows).toHaveLength(1));
    expect(fetch).not.toHaveBeenCalled();
    expect(r.ops()).toEqual(["observe", "fly", "act", "waitChange"]);
    expect(r.sent[2]).toMatchObject({ op: "act", obs: "obs-1", dryRun: false });
    expect(r.rows[0]).toMatchObject({ kind: "instant", outcome: "done", verbs: ["scroll"] });
  });

  it("refuses acting lines in Guide and posts nothing", async () => {
    const r = loopRig("guide", { turns: [stream("click 10 20\n")] });
    r.typed("scroll down");
    await vi.waitFor(() => expect(r.rows).toHaveLength(1));
    expect(r.server.turn).not.toHaveBeenCalled();
    expect(r.rows[0]).toMatchObject({ kind: "instant", outcome: "refused" });
    r.typed("click the blue button for me");
    await vi.waitFor(() => expect(r.rows).toHaveLength(2));
    expect(r.turnRequests[0]).toMatchObject({ mode: "guide" });
    expect(r.count("fly") + r.count("act")).toBe(0);
    expect(r.rows[1]).toMatchObject({ kind: "guide", outcome: "asked" });
  });

  it("runs only ink on partial speech and drops held lines when the final differs", async () => {
    const r = loopRig("act", { turns: [stream("point 10 20\nclick 10 20\n"), stream()] });
    r.loop.handle({
      event: "partial",
      utterance: 1,
      revision: 1,
      text: "find the email from Anna",
    });
    r.advance(360);
    await vi.waitFor(() => expect(r.count("ink")).toBe(1));
    expect(r.turnRequests[0]).toMatchObject({ speculative: true });
    r.loop.handle({ event: "final", utterance: 1, revision: 2, text: "find the email from Bob" });
    await vi.waitFor(() => expect(r.rows).toHaveLength(1));
    expect(r.turnRequests[1]).toMatchObject({
      speculative: false,
      task: "find the email from Bob",
    });
    expect(r.count("fly") + r.count("act")).toBe(0);
    expect(r.count("ink")).toBe(1);
  });

  it("blocks every later line behind a confirmation at the head", async () => {
    const confirm = Promise.withResolvers<object>();
    const r = loopRig("act", {
      answers: { confirm: () => confirm.promise },
      turns: [stream("press return\nclick 10 20\n"), stream("done\n")],
    });
    r.typed("send the reply to Anna");
    await vi.waitFor(() => expect(r.count("confirm")).toBe(1));
    await flush();
    expect(r.count("fly") + r.count("act")).toBe(0);
    confirm.resolve({ answer: "approve" });
    await vi.waitFor(() => expect(r.rows).toHaveLength(1));
    const effects = r.sent.filter((body) => body.op === "act" || body.op === "fly");
    expect(effects.map((body) => (body.op === "act" ? body.command.verb : "fly"))).toEqual([
      "press",
      "fly",
      "click",
    ]);
  });

  it("dispatches the first line before the stream ends", async () => {
    const rest = Promise.withResolvers<void>();
    const r = loopRig("act", {
      turns: [
        async (onChunk) => {
          onChunk({ t: "text", v: "click 10 20\n" });
          await rest.promise;
          onChunk({ t: "text", v: "done\n" });
          return { ok: true, end: { reason: "stop" } };
        },
      ],
    });
    r.typed("show me the first result");
    await vi.waitFor(() => expect(r.count("act")).toBe(1));
    expect(r.rows).toHaveLength(0);
    rest.resolve();
    await vi.waitFor(() => expect(r.rows).toHaveLength(1));
    expect(r.rows[0]).toMatchObject({ outcome: "done" });
  });

  it("never runs the cut-off tail of a broken stream", async () => {
    const r = loopRig("act", {
      turns: [
        async (onChunk) => {
          onChunk({ t: "text", v: "click 3 4" });
          return { ok: false, error: "malformed" };
        },
      ],
    });
    r.typed("show me the first result");
    await vi.waitFor(() => expect(r.rows).toHaveLength(1));
    expect(r.count("fly") + r.count("act")).toBe(0);
    expect(r.ops()).toContain("cancel");
    expect(r.rows[0]).toMatchObject({ outcome: "failed" });
  });

  it("ignores callbacks from an older generation", async () => {
    const late = Promise.withResolvers<object>();
    let observes = 0;
    const r = loopRig("act", {
      answers: { observe: () => (++observes === 1 ? late.promise : frameBody()) },
    });
    r.typed("find the email from Anna");
    await vi.waitFor(() => expect(r.count("observe")).toBe(1));
    r.typed("find the email from Bob");
    await vi.waitFor(() => expect(r.rows).toHaveLength(2));
    late.resolve(frameBody({ obs: "obs-late" }));
    await flush();
    expect(r.turnRequests.map((request) => request.task)).toEqual(["find the email from Bob"]);
    expect(r.rows.map((row) => row.outcome)).toEqual(["stopped", "asked"]);
  });

  it("pauses on takeover and observes again when the person is idle", async () => {
    const r = loopRig("act", {
      turns: [
        (_onChunk, signal) =>
          new Promise((resolve) =>
            signal.addEventListener("abort", () => resolve({ ok: false, error: "aborted" })),
          ),
        stream(),
      ],
    });
    r.typed("find the email from Anna");
    await vi.waitFor(() => expect(r.turnRequests).toHaveLength(1));
    r.loop.handle({ event: "takeover" });
    expect(r.loop.paused).toBe(true);
    expect(r.states.at(-1)).toBe("paused");
    await flush();
    expect(r.server.turn).toHaveBeenCalledTimes(1);
    r.loop.handle({ event: "idle" });
    await vi.waitFor(() => expect(r.rows).toHaveLength(1));
    expect(r.count("observe")).toBe(2);
    expect(r.turnRequests[1]?.feedback).toContain("mouse or keyboard");
  });

  it("never retries an unknown effect and reports it to the next turn", async () => {
    const r = loopRig("act", {
      answers: { act: () => ({ outcome: "unknown_effect", t: 20 }) },
      turns: [stream("click 10 20\nclick 30 40\n"), stream("done\n")],
    });
    r.typed("show me the first result");
    await vi.waitFor(() => expect(r.rows).toHaveLength(1));
    expect(r.count("act")).toBe(1);
    expect(r.count("observe")).toBe(2);
    expect(r.turnRequests[1]?.feedback).toContain("not certain");
    expect(r.turnRequests[1]?.history.at(-1)).toMatchObject({ outcome: "unknown_effect" });
    expect(r.rows[0]).toMatchObject({ outcome: "unverified" });
  });

  it("stops before the next effect when the grant is gone", async () => {
    const status = vi.fn(async () => ({
      ok: true as const,
      value: { ready: true, session: "session-other" } as LiveAgentStatus,
    }));
    const r = loopRig("act", {
      grants: (clock) => {
        const keeper = new GrantKeeper(
          { status },
          () => clock.now,
          () => 0,
        );
        keeper.set(grant);
        return keeper;
      },
      turns: [
        async (onChunk) => {
          r.clock.now += 6_000;
          onChunk({ t: "text", v: "click 10 20\n" });
          return { ok: true, end: { reason: "stop" } };
        },
      ],
    });
    r.typed("show me the first result");
    await vi.waitFor(() => expect(r.rows).toHaveLength(1));
    expect(status).toHaveBeenCalledTimes(1);
    expect(r.count("fly") + r.count("act")).toBe(0);
    expect(r.lost).toHaveBeenCalledTimes(1);
    expect(r.rows[0]).toMatchObject({ outcome: "stopped" });
  });

  it("sends a hand-off only after the helper answers send, and says the answer once", async () => {
    const pill = Promise.withResolvers<object>();
    const r = loopRig("act", {
      answers: { handoff: () => pill.promise },
      turns: [stream('ask persi "Compare my invoices"\n')],
      server: (base) => ({
        ...base,
        handoff: vi.fn(async () => ({ ok: true, value: { state: "working" } }) as const),
        handoffStatus: vi.fn(
          async () => ({ ok: true, value: { state: "done", answer: "March is higher." } }) as const,
        ),
      }),
    });
    r.typed("compare my invoices");
    await vi.waitFor(() => expect(r.count("handoff")).toBe(1));
    await flush();
    expect(r.server.handoff).not.toHaveBeenCalled();
    pill.resolve({ answer: "send", text: "Compare my March invoices" });
    await vi.waitFor(() => expect(r.server.handoff).toHaveBeenCalledTimes(1));
    expect(r.server.handoff).toHaveBeenCalledWith({
      session: grant.session,
      requestId: "request-0001",
      text: "Compare my March invoices",
    });
    r.advance(HANDOFF_POLL_MS);
    await vi.waitFor(() => expect(r.count("say")).toBe(1));
    r.advance(HANDOFF_POLL_MS);
    await flush();
    expect(r.server.handoffStatus).toHaveBeenCalledTimes(1);
    expect(r.sent.filter((body) => body.op === "say")).toEqual([
      { op: "say", text: "March is higher.", speak: false },
    ]);
  });

  const confirmedVerbs = (r: ReturnType<typeof loopRig>) =>
    r.sent.flatMap((body) =>
      body.op === "act" ? [body.command.verb] : body.op === "confirm" ? ["confirm"] : [],
    );

  it("judges Return by the focus an earlier line set, not the frame's", async () => {
    const r = loopRig("act", {
      answers: {
        observe: () =>
          frameBody({
            focused: {
              role: "AXTextField",
              name: "Address and search bar",
              isTextField: true,
              isSecure: false,
            },
            elements: [
              { n: 5, role: "AXButton", name: "Archive all", x: 600, y: 600, w: 80, h: 30 },
            ],
          }),
        confirm: () => ({ answer: "cancel" }),
      },
      turns: [stream("focus #5\npress return\n")],
    });
    r.typed("show my account page");
    await vi.waitFor(() => expect(r.rows).toHaveLength(1));
    // The address bar would take Return freely; the focused button gets the pill first.
    expect(confirmedVerbs(r)).toEqual(["focusElement", "confirm"]);
    expect(r.rows[0]).toMatchObject({ outcome: "stopped" });
  });

  it("asks before typing into a card field that a click focused", async () => {
    const r = loopRig("act", {
      answers: {
        observe: () =>
          frameBody({
            focused: textFocus("Address and search bar"),
            elements: [
              { n: 2, role: "AXTextField", name: "Card number", x: 100, y: 100, w: 200, h: 30 },
            ],
          }),
        confirm: () => ({ answer: "cancel" }),
      },
      turns: [stream('click 150 110\ntype "4111 1111 1111 1111"\n')],
    });
    r.typed("pay for the order");
    await vi.waitFor(() => expect(r.rows).toHaveLength(1));
    expect(confirmedVerbs(r)).toEqual(["click", "confirm"]);
  });

  it("never types into an editor's terminal that a click focused", async () => {
    const r = loopRig("act", {
      answers: {
        observe: () =>
          frameBody({
            app: { name: "Code", bundleId: "com.microsoft.VSCode", pid: 9 },
            focused: textFocus("editor", "AXTextArea"),
            elements: [
              { n: 3, role: "AXTextArea", name: "Terminal 1, zsh", x: 0, y: 500, w: 900, h: 200 },
            ],
          }),
      },
      turns: [stream('click 50 550\ntype "git push"\n'), stream("done\n")],
    });
    r.typed("push my branch");
    await vi.waitFor(() => expect(r.rows).toHaveLength(1));
    expect(confirmedVerbs(r)).toEqual(["click"]);
    expect(r.turnRequests[1]?.history.at(-1)).toMatchObject({ outcome: "denied" });
  });

  it("waits for a Guide step from when it was shown and said, not from the frame", async () => {
    const r = loopRig("guide", {
      answers: {
        ink: () => ({ drawn: true, t: 40 }),
        say: () => ({ spoken: true, t: 55 }),
        waitChange: () => ({ changed: false, t: 60 }),
      },
      turns: [stream('point 10 20\nsay "Click the search field."\n')],
    });
    r.typed("show me how to search");
    await vi.waitFor(() => expect(r.rows).toHaveLength(1));
    expect(r.sent.find((body) => body.op === "waitChange")).toMatchObject({ after: 55 });
    expect(r.rows[0]).toMatchObject({ outcome: "asked" });
  });

  it("ends a lesson as asked when the person brings Persi to the front", async () => {
    let observes = 0;
    const r = loopRig("guide", {
      answers: {
        observe: () => (++observes === 1 ? frameBody() : { withheld: "persi_front" }),
      },
      turns: [stream("point 10 20\n")],
    });
    r.typed("show me how to search");
    await vi.waitFor(() => expect(r.rows).toHaveLength(1));
    expect(observes).toBe(2);
    expect(r.rows[0]).toMatchObject({ kind: "guide", outcome: "asked" });
    expect(r.count("say")).toBe(0);
  });

  it("never calls a model to resume an instant command after a takeover", async () => {
    const r = loopRig("act", { answers: { act: () => new Promise<object>(() => undefined) } });
    r.typed("scroll down");
    await vi.waitFor(() => expect(r.count("act")).toBe(1));
    r.loop.handle({ event: "takeover" });
    r.loop.handle({ event: "idle" });
    await vi.waitFor(() => expect(r.rows).toHaveLength(1));
    expect(r.server.turn).not.toHaveBeenCalled();
    expect(r.rows[0]).toMatchObject({ kind: "instant", outcome: "unverified" });
  });

  it("does not call an instant scroll done when nothing on screen moved", async () => {
    const r = loopRig("act", { answers: { waitChange: () => ({ changed: false, t: 30 }) } });
    r.typed("scroll down");
    await vi.waitFor(() => expect(r.rows).toHaveLength(1));
    expect(r.rows[0]).toMatchObject({ kind: "instant", outcome: "unverified" });
  });

  it("stops following a hand-off once its grant ended, and says where the answer is", async () => {
    const r = loopRig("act", {
      answers: { handoff: () => ({ answer: "send", text: "Compare my invoices" }) },
      turns: [stream('ask persi "Compare my invoices"\n')],
      server: (base) => ({
        ...base,
        handoff: vi.fn(async () => ({ ok: true, value: { state: "working" } }) as const),
        handoffStatus: vi.fn(async () => ({ ok: false, error: "grant_expired" }) as const),
      }),
    });
    r.typed("compare my invoices");
    await vi.waitFor(() => expect(r.server.handoff).toHaveBeenCalledTimes(1));
    r.advance(HANDOFF_POLL_MS);
    await vi.waitFor(() => expect(r.count("say")).toBe(1));
    r.advance(HANDOFF_POLL_MS * 3);
    await flush();
    expect(r.server.handoffStatus).toHaveBeenCalledTimes(1);
    expect(r.sent.find((body) => body.op === "say")).toMatchObject({
      text: "The answer from the Persi assistant is in its chat.",
    });
  });

  it("passes on every mode change, also one made while a new grant is on its way", () => {
    const r = loopRig("guide");
    r.loop.handle({ event: "mode", mode: "act" });
    r.loop.handle({ event: "mode", mode: "guide" });
    r.loop.handle({ event: "mode", mode: "guide" });
    expect(r.modeChanged.mock.calls).toEqual([["act"], ["guide"]]);
    expect(r.loop.mode).toBe("guide");
  });
});

// -----------------------------------------------------------------------------------------------
// The session and its helper process

const mac = {
  platform: "darwin",
  isPackaged: true,
  resourcesPath: "/Resources",
  rootDir: "/dev",
} as const;

const config: LiveAgentConfig = {
  version: 1,
  enabled: true,
  provider: "openai",
  model: "test-model",
  baseUrl: "",
  hasKey: true,
  prices: null,
  decider: "off",
  mode: "act",
  speak: false,
  capUsd: 2,
  confirmSeconds: 8,
  shortcut: "Control+Alt+H",
  consent: { recipients: ["OpenAI"], version: 1 },
};

function helperWire(
  cancel: Promise<void>,
  afterStart?: HelperEvent,
  permissions: LiveAgentPermissions = granted,
) {
  const received: HelperRequest[] = [];
  const reply = (message: HelperReply, event?: HelperEvent) =>
    socket.push(encodeHelperMessage(message)! + (event ? encodeHelperMessage(event)! : ""));
  const socket: NodeStream.Duplex = new NodeStream.Duplex({
    read() {},
    write(chunk, _encoding, done) {
      for (const line of String(chunk).split("\n").filter(Boolean)) {
        const request = parseHelperRequest(line)!;
        received.push(request);
        if (request.op === "hello") reply(helloReply(request.id, permissions));
        // A request the person makes as the panel appears can share a read with the reply.
        if (request.op === "start")
          reply({ id: request.id, op: "start", started: true }, afterStart);
        if (request.op === "cancel")
          void cancel.then(() =>
            reply({ id: request.id, op: "cancel", stopped: true, released: true }),
          );
      }
      done();
    },
  });
  return { socket, received, ops: () => received.map((request) => request.op) };
}

describe("a session on this Mac", () => {
  let child: NodeEvents.EventEmitter & {
    pid: number;
    kill: ReturnType<typeof vi.fn>;
    exitCode: null;
    signalCode: null;
    stdin: NodeEvents.EventEmitter & { end: ReturnType<typeof vi.fn> };
    stdio: unknown[];
  };
  const server = {
    getConfig: vi.fn(async () => ({ ok: true, value: config }) as const),
    status: vi.fn(
      async () =>
        ({
          ok: true,
          value: {
            enabled: true,
            ready: true,
            provider: "openai",
            model: "test-model",
            mode: "act",
            decider: "off",
            recipients: ["OpenAI"],
            spentUsd: 0,
            capUsd: 2,
            session: null,
          },
        }) as const,
    ),
    startSession: vi.fn(
      async (_mode?: LiveAgentMode, _signal?: AbortSignal) =>
        ({ ok: true, value: grant as LiveAgentGrant }) as const,
    ),
    endSession: vi.fn(async () => ({ ok: true, value: { ended: true } }) as const),
    turn: vi.fn(),
    decide: vi.fn(),
    handoff: vi.fn(),
    handoffStatus: vi.fn(),
  };
  const notify = vi.fn();
  let cancel: PromiseWithResolvers<void>;
  let wire: ReturnType<typeof helperWire>;

  beforeEach(() => {
    cancel = Promise.withResolvers<void>();
    wire = helperWire(cancel.promise);
    const stdin = Object.assign(new NodeEvents.EventEmitter(), { end: vi.fn() });
    child = Object.assign(new NodeEvents.EventEmitter(), {
      pid: 12345,
      kill: vi.fn(),
      exitCode: null,
      signalCode: null,
      stdin,
      stdio: [stdin, null, null, wire.socket],
    });
    spawn.mockReset().mockReturnValue(child);
    server.endSession.mockClear();
    notify.mockClear();
    power.getSystemIdleState.mockReturnValue("active");
  });

  afterEach(() => {
    vi.useRealTimers();
    child.emit("close", 0);
    expect(liveControlGate.active).toBe(false);
    expect(power.eventNames()).toEqual([]);
    expect(app.eventNames()).toEqual([]);
  });

  const started = async () => {
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
    const sessions = new LiveAgentSessions({
      host: mac,
      server: server as never,
      notify,
      record: () => undefined,
    });
    expect(await sessions.start()).toEqual({ ok: true, value: { state: "started" } });
    await flush();
    expect(wire.ops()).toEqual(["hello", "start"]);
    return sessions;
  };

  it("launches one agent helper, focuses it on a second start and refuses viewers", async () => {
    const sessions = await started();
    expect(spawn).toHaveBeenCalledWith(
      expect.stringMatching(/^\/Resources\/voice\//),
      ["--agent"],
      {
        stdio: ["pipe", "ignore", "ignore", "pipe"],
        env: {
          HOME: process.env.HOME,
          TMPDIR: process.env.TMPDIR,
          LANG: process.env.LANG,
          PERSI_AGENT_PIPE: "3",
        },
      },
    );
    expect(await sessions.start()).toEqual({ ok: true, value: { state: "focused" } });
    expect(spawn).toHaveBeenCalledTimes(1);
    expect(liveControlGate.admitViewer()).toBeNull();
  });

  it("waits for the release before stdin, then SIGTERM and SIGKILL, and keeps the gate until close", async () => {
    const sessions = await started();
    power.emit("lock-screen");
    await flush();
    expect(wire.ops().at(-1)).toBe("cancel");
    expect(server.endSession).toHaveBeenCalledWith(grant.session);
    expect(child.stdin.end).not.toHaveBeenCalled();
    cancel.resolve();
    await flush();
    expect(child.stdin.end).toHaveBeenCalledTimes(1);
    expect(child.kill).toHaveBeenCalledWith("SIGTERM");
    vi.advanceTimersByTime(1_000);
    expect(child.kill).toHaveBeenLastCalledWith("SIGKILL");
    expect(liveControlGate.agentRunning).toBe(true);
    expect(sessions.running).toBe(true);
    child.emit("close", null);
    expect(liveControlGate.active).toBe(false);
    expect(sessions.running).toBe(false);
    expect(notify).not.toHaveBeenCalled();
  });

  it("gives a silent helper 400 ms to release", async () => {
    const sessions = await started();
    sessions.stop();
    vi.advanceTimersByTime(399);
    expect(child.stdin.end).not.toHaveBeenCalled();
    vi.advanceTimersByTime(1);
    expect(child.stdin.end).toHaveBeenCalledTimes(1);
    expect(liveControlGate.agentRunning).toBe(true);
  });

  it("runs a request that arrives in the same read as the start reply", async () => {
    wire = helperWire(cancel.promise, { event: "typed", text: "scroll down" });
    child.stdio[3] = wire.socket;
    const sessions = new LiveAgentSessions({
      host: mac,
      server: server as never,
      notify,
      record: () => undefined,
    });
    expect(await sessions.start()).toEqual({ ok: true, value: { state: "started" } });
    await flush();
    expect(wire.ops().filter((op) => op !== "state")).toEqual(["hello", "start", "observe"]);
  });

  it("sends the helper a new start when the person widens the mode in the panel", async () => {
    server.startSession.mockImplementation(
      async (mode?: LiveAgentMode) =>
        ({ ok: true, value: { ...grant, mode: mode ?? grant.mode } }) as const,
    );
    const sessions = await started();
    wire.socket.push(encodeHelperMessage({ event: "mode", mode: "dry-run" })!);
    await flush();
    expect(server.startSession).toHaveBeenLastCalledWith(
      "dry-run",
      expect.anything(),
      grant.session,
    );
    expect(wire.received.at(-1)).toMatchObject({ op: "start", mode: "dry-run" });
    expect(sessions.running).toBe(true);
    server.startSession.mockImplementation(
      async () => ({ ok: true, value: grant as LiveAgentGrant }) as const,
    );
  });

  it("keeps working in Guide while Act waits for a permission", async () => {
    const guideOnly = { ...granted, accessibility: "missing", inputMonitoring: "missing" } as const;
    wire = helperWire(cancel.promise, undefined, guideOnly);
    child.stdio[3] = wire.socket;
    server.getConfig.mockImplementation(
      async () => ({ ok: true, value: { ...config, mode: "guide" } }) as const,
    );
    server.startSession.mockImplementation(
      async (mode?: LiveAgentMode) =>
        ({ ok: true, value: { ...grant, mode: mode ?? "guide" } }) as const,
    );
    server.turn.mockImplementation(async () => ({ ok: true, end: { reason: "stop" } }));
    try {
      const sessions = await started();
      wire.socket.push(encodeHelperMessage({ event: "mode", mode: "act" })!);
      await flush();
      wire.socket.push(encodeHelperMessage({ event: "typed", text: "how do I search here" })!);
      await flush();
      // The Guide grant still holds: the request is observed, nothing asked for a new grant.
      expect(wire.ops()).toContain("observe");
      expect(server.startSession).toHaveBeenCalledTimes(1);
      expect(notify).not.toHaveBeenCalled();
      expect(sessions.running).toBe(true);
    } finally {
      server.getConfig.mockImplementation(async () => ({ ok: true, value: config }) as const);
      server.startSession.mockImplementation(
        async () => ({ ok: true, value: grant as LiveAgentGrant }) as const,
      );
      server.turn.mockReset();
    }
  });

  it("keeps a mode picked while the first grant was on its way, and asks for its grant", async () => {
    const first = Promise.withResolvers<{ ok: true; value: LiveAgentGrant }>();
    server.startSession
      .mockImplementationOnce(() => first.promise)
      .mockImplementation(
        async (mode?: LiveAgentMode) =>
          ({
            ok: true,
            value: { ...grant, session: "session-0002", mode: mode ?? "act" },
          }) as const,
      );
    try {
      vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
      const sessions = new LiveAgentSessions({
        host: mac,
        server: server as never,
        notify,
        record: () => undefined,
      });
      expect(await sessions.start()).toEqual({ ok: true, value: { state: "started" } });
      await flush();
      // The person picks Guide on the checklist while the Act grant is on its way.
      wire.socket.push(encodeHelperMessage({ event: "mode", mode: "guide" })!);
      await flush();
      first.resolve({ ok: true, value: grant });
      await vi.waitFor(() => expect(server.startSession).toHaveBeenCalledTimes(2));
      expect(server.startSession).toHaveBeenLastCalledWith(
        "guide",
        expect.anything(),
        grant.session,
      );
      await vi.waitFor(() =>
        expect(
          wire.received.filter((request) => request.op === "start").map((r) => r.mode),
        ).toEqual(["act", "guide"]),
      );
    } finally {
      server.startSession.mockImplementation(
        async () => ({ ok: true, value: grant as LiveAgentGrant }) as const,
      );
    }
  });

  it("refuses to start while a device views this Mac", async () => {
    const viewer = liveControlGate.admitViewer()!;
    const sessions = new LiveAgentSessions({
      host: mac,
      server: server as never,
      notify,
      record: () => undefined,
    });
    expect(await sessions.start()).toEqual({ ok: false, error: "remote_view" });
    expect(spawn).not.toHaveBeenCalled();
    expect(sessions.running).toBe(false);
    viewer();
  });
});
