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
import { HELD_WARNING, liveControlGate } from "../window/liveControlGate.ts";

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
const { GUIDE_WAIT_MS, HANDOFF_POLL_MS, LiveAgentLoop, UNSURE_TEXT } =
  await import("./liveAgentLoop.ts");
const { makeLiveAgentShortcut, shortcutAfter } = await import("./liveAgentShortcut.ts");
const { makeGlobalShortcutRegistry } = await import("../quickEntry/GlobalShortcutRegistry.ts");
const { LiveAgentSessions, RELEASE_FAILED, SETTINGS_CHANGED, START_NO_PERMISSION } =
  await import("./LiveAgentSession.ts");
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
  const actOpen: boolean[] = [];
  const pipe = new LiveAgentPipe(socket, {
    onEvent: (event) => events.push(event),
    onClose: (reason, info) => {
      closes.push(reason);
      actOpen.push(info.actOpen);
    },
  });
  return { socket, written, events, closes, actOpen, pipe };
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

  it("says when the helper went away with an act unanswered (finding 8)", async () => {
    const r = pipeRig();
    const act = r.pipe
      .request({
        op: "act",
        obs: "o1",
        command: { verb: "press", keys: ["cmd", "a"] },
        dryRun: false,
      })
      .catch(() => "closed");
    r.socket.emit("end");
    await expect(act).resolves.toBe("closed");
    expect(r.actOpen).toEqual([true]);
    const quiet = pipeRig();
    quiet.socket.emit("end");
    expect(quiet.actOpen).toEqual([false]);
    // Round 3, H3: the open act is readable before the close, for a stop this Mac starts.
    const open = pipeRig();
    const pending = open.pipe
      .request({
        op: "act",
        obs: "o1",
        command: { verb: "press", keys: ["cmd", "a"] },
        dryRun: false,
      })
      .catch(() => "closed");
    expect(open.pipe.actOpen).toBe(true);
    open.socket.emit("end");
    await pending;
    expect(open.pipe.actOpen).toBe(false);
  });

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

  it("fails waiting requests at once when the socket throws on write (L-02)", async () => {
    const r = pipeRig();
    const waiting = r.pipe.request({ op: "observe", elements: true });
    r.socket.write = () => {
      throw new Error("write after end");
    };
    const next = r.pipe.request({ op: "observe", elements: true });
    await expect(waiting).rejects.toEqual(new PipeClosedError("error"));
    await expect(next).rejects.toBeInstanceOf(PipeClosedError);
    expect(r.closes).toEqual(["error"]);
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
  it("runs an instant command with no model call, asking only this Mac's service about the grant", async () => {
    // Every real act asks the local service about the grant first (H5); nothing else is fetched.
    const fetch = vi.fn(
      async (_url: URL | RequestInfo, _init?: RequestInit) =>
        new Response(
          JSON.stringify({
            enabled: true,
            ready: true,
            provider: "openai",
            model: "test-model",
            mode: "act",
            decider: "off",
            recipients: ["OpenAI"],
            spentUsd: 0,
            capUsd: 2,
            session: grant.session,
          }),
          { status: 200, headers: { "content-type": "application/json" } },
        ),
    );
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
    expect(
      fetch.mock.calls.map(([url]) => {
        const parsed = new URL(String(url));
        return `${parsed.hostname}${parsed.pathname}`;
      }),
    ).toEqual(["127.0.0.1/api/desktop/live-agent/status"]);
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

  it("ends the request on a helper safety refusal or a cut-short step, with no new plan (seam C1, C4, C5)", async () => {
    for (const reason of ["credential_field", "unjudged_control", "changed_between_steps"]) {
      const r = loopRig("act", {
        answers: { act: () => ({ outcome: "refused", reason, t: 20 }) },
        turns: [stream("click 10 20\n"), stream("click 30 40\ndone\n")],
      });
      r.typed("show me the first result");
      await vi.waitFor(() => expect(r.rows).toHaveLength(1));
      expect(r.server.turn).toHaveBeenCalledTimes(1);
      expect(r.count("act")).toBe(1);
      expect(r.rows[0]).toMatchObject({ outcome: "refused" });
    }
    const cut = loopRig("act", {
      answers: { act: () => ({ outcome: "unknown_effect", reason: "cancelled", t: 20 }) },
      turns: [stream("click 10 20\n"), stream("done\n")],
    });
    cut.typed("show me the first result");
    await vi.waitFor(() => expect(cut.rows).toHaveLength(1));
    expect(cut.server.turn).toHaveBeenCalledTimes(1);
    expect(cut.rows[0]).toMatchObject({ outcome: "unverified" });
  });

  it("times post and acknowledgement from the helper's own per-act times (M4)", async () => {
    const box: { clock: { now: number } | null } = { clock: null };
    const r = loopRig("act", {
      answers: {
        act: () => {
          // The act took 100 ms end to end; the helper posted 60 ms and saw the last event
          // 40 ms before it answered.
          box.clock!.now += 100;
          return { outcome: "done", t: 500, postT: 440, ackT: 460 };
        },
      },
      turns: [stream("click 10 20\n"), stream('done "Opened it."\n')],
    });
    box.clock = r.clock;
    r.typed("show me the first result");
    await vi.waitFor(() => expect(r.rows).toHaveLength(1));
    expect(r.rows[0]?.spans.ack).toBe(20);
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

  it("asks the server about the grant again after the flight, right before a planned act (finding 10)", async () => {
    const status = vi.fn(async () => ({
      ok: true as const,
      value: { ready: false, session: grant.session } as LiveAgentStatus,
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
      turns: [stream("click 10 20\n")],
    });
    r.typed("click the first result");
    await vi.waitFor(() => expect(r.rows).toHaveLength(1));
    // Within the 5 s cache, but the act still waits for a fresh answer: a hold ended the grant.
    expect(r.count("fly")).toBe(1);
    expect(r.count("act")).toBe(0);
    expect(status).toHaveBeenCalledTimes(1);
    expect(r.lost).toHaveBeenCalledTimes(1);
    expect(r.rows[0]).toMatchObject({ outcome: "stopped" });
  });

  it("asks the server again after a settings save, inside the 5 s cache (finding 10)", async () => {
    const status = vi.fn(async () => ({
      ok: true as const,
      value: { ready: false, session: grant.session } as LiveAgentStatus,
    }));
    const keeper = new GrantKeeper(
      { status },
      () => 1_000,
      () => 0,
    );
    keeper.set(grant);
    expect(await keeper.check()).toBe(true);
    expect(status).not.toHaveBeenCalled();
    keeper.recheckSoon();
    expect(await keeper.check()).toBe(false);
    expect(status).toHaveBeenCalledTimes(1);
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
    let focusedButton = false;
    const r = loopRig("act", {
      answers: {
        act: () => {
          focusedButton = true;
          return { outcome: "done", t: 20 };
        },
        observe: () =>
          frameBody({
            focused: focusedButton
              ? { role: "AXButton", name: "Archive all", isTextField: false, isSecure: false }
              : {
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

describe("review round 1 fixes in the turn loop", () => {
  const send = { n: 1, role: "AXButton", name: "Send", x: 600, y: 600, w: 80, h: 30 };
  const mail = { name: "Mail", bundleId: "com.apple.mail", pid: 7 };
  /** A turn that takes a second to plan, as a model does. */
  const slow =
    (...texts: string[]): TurnScript =>
    async (onChunk) => {
      clockOf.now += 1_000;
      for (const v of texts) onChunk({ t: "text", v });
      return { ok: true, end: { reason: "stop" } };
    };
  let clockOf = { now: 0 };
  const rig = (...args: Parameters<typeof loopRig>) => {
    const r = loopRig(...args);
    clockOf = r.clock;
    return r;
  };
  const says = (r: ReturnType<typeof loopRig>) =>
    r.sent.flatMap((body) => (body.op === "say" ? [body.text] : []));

  it("never types at a button the model named by number (finding 1)", async () => {
    const r = rig("act", {
      answers: { observe: () => frameBody({ app: mail, elements: [send] }) },
      turns: [stream('type #1 "x"\n')],
    });
    r.typed("write x in the reply");
    await vi.waitFor(() => expect(r.rows).toHaveLength(1));
    expect(r.count("act") + r.count("fly")).toBe(0);
    expect(r.turnRequests[1]?.history.at(-1)).toMatchObject({
      outcome: "denied",
      reason: "types only into a text field",
    });
  });

  it("refuses Space when focus moved to Send while the model planned (finding 2)", async () => {
    let observes = 0;
    const search = textFocus("Search", "AXSearchField");
    const r = rig("act", {
      answers: {
        observe: () =>
          frameBody({
            focused:
              ++observes === 1 ? search : { ...textFocus("Send", "AXButton"), isTextField: false },
          }),
      },
      turns: [slow("press space\n")],
    });
    r.typed("add a space to the search");
    await vi.waitFor(() => expect(r.rows).toHaveLength(1));
    expect(r.count("act")).toBe(0);
    expect(r.turnRequests[1]?.feedback).toContain("focus moved");
  });

  it("never posts the plan after the person used the mouse while it was planned (finding 7)", async () => {
    let observes = 0;
    const r = rig("act", {
      answers: {
        observe: () =>
          frameBody({ cursor: ++observes === 1 ? { x: 100, y: 200 } : { x: 400, y: 300 } }),
      },
      turns: [slow("click 10 20\n")],
    });
    r.typed("show me the first result");
    await vi.waitFor(() => expect(r.rows).toHaveLength(1));
    expect(r.count("act") + r.count("fly")).toBe(0);
    expect(r.turnRequests[1]?.feedback).toContain("mouse or keyboard");
  });

  it("never posts after a pill when the window changed while it was up (finding 7)", async () => {
    let observes = 0;
    const r = rig("act", {
      answers: {
        observe: () =>
          frameBody({
            app: mail,
            window: { id: ++observes === 1 ? 5 : 6, title: "x" },
            elements: [send],
          }),
        confirm: () => {
          clockOf.now += 3_000;
          return { answer: "approve" };
        },
      },
      turns: [stream("press #1\n")],
    });
    r.typed("send the reply to Anna");
    await vi.waitFor(() => expect(r.rows).toHaveLength(1));
    expect(r.count("confirm")).toBe(1);
    expect(r.count("act")).toBe(0);
  });

  it("posts nothing more after an uncertain effect, however the step is spelled (finding 4)", async () => {
    for (const again of ["click 10 20\n", "left click 10 20\n", "click 30 40\n"]) {
      const r = rig("act", {
        answers: { act: () => ({ outcome: "unknown_effect", t: 20 }) },
        turns: [stream("click 10 20\n"), stream(again)],
      });
      r.typed("show me the first result");
      await vi.waitFor(() => expect(r.rows).toHaveLength(1));
      expect(r.count("act"), again).toBe(1);
      expect(r.rows[0]).toMatchObject({ outcome: "unverified" });
    }
  });

  it("says the summary only after the screen changed, never on no change (finding 21)", async () => {
    const quiet = rig("act", {
      answers: { waitChange: () => ({ changed: false, t: 30 }) },
      turns: [stream('scroll 100 200 0 300\ndone "Scrolled."\n')],
    });
    quiet.typed("scroll the list down a page");
    await vi.waitFor(() => expect(quiet.rows).toHaveLength(1));
    expect(quiet.rows[0]).toMatchObject({ outcome: "unverified" });
    expect(says(quiet)).toEqual([UNSURE_TEXT]);

    const moved = rig("act", { turns: [stream('scroll 100 200 0 300\ndone "Scrolled."\n')] });
    moved.typed("scroll the list down a page");
    await vi.waitFor(() => expect(moved.rows).toHaveLength(1));
    expect(moved.rows[0]).toMatchObject({ outcome: "done" });
    expect(moved.ops().indexOf("waitChange")).toBeLessThan(moved.ops().indexOf("say"));
    expect(says(moved)).toEqual(["Scrolled."]);
  });

  it("holds a say after input until the change is seen, and remembers an unchanged step (finding 21)", async () => {
    const quiet = rig("act", {
      answers: { waitChange: () => ({ changed: false, t: 30 }) },
      turns: [stream('scroll 100 200 0 300\nsay "Scrolled the list."\ndone\n')],
    });
    quiet.typed("scroll the list down a page");
    await vi.waitFor(() => expect(quiet.rows).toHaveLength(1));
    expect(quiet.rows[0]).toMatchObject({ outcome: "unverified" });
    expect(says(quiet)).toEqual([UNSURE_TEXT]);

    const moved = rig("act", {
      turns: [stream('scroll 100 200 0 300\nsay "Scrolled the list."\ndone\n')],
    });
    moved.typed("scroll the list down a page");
    await vi.waitFor(() => expect(moved.rows).toHaveLength(1));
    expect(moved.rows[0]).toMatchObject({ outcome: "done" });
    expect(moved.ops().indexOf("waitChange")).toBeLessThan(moved.ops().indexOf("say"));
    expect(says(moved)).toEqual(["Scrolled the list."]);

    // A later turn's bare done does not erase an earlier step that changed nothing.
    const later = rig("act", {
      answers: { waitChange: () => ({ changed: false, t: 30 }) },
      turns: [stream("scroll 100 200 0 300\n"), stream('done "Scrolled."\n')],
    });
    later.typed("scroll the list down a page");
    await vi.waitFor(() => expect(later.rows).toHaveLength(1));
    expect(later.rows[0]).toMatchObject({ outcome: "unverified" });
    expect(says(later)).toEqual([UNSURE_TEXT]);
  });

  it("looks again when the helper saw the person's input since the frame (finding 7)", async () => {
    const r = rig("act", {
      answers: { act: () => ({ outcome: "refused", reason: "person_input", t: 20 }) },
      turns: [stream("scroll 100 200 0 300\n"), stream("done\n")],
    });
    r.typed("scroll the list down a page");
    await vi.waitFor(() => expect(r.rows).toHaveLength(1));
    expect(r.turnRequests[1]?.feedback).toContain("The person used the mouse or keyboard");
  });

  it("gives every act its own step id, so the helper can refuse a repeat (new issue: actId)", async () => {
    const r = rig("act", { turns: [stream("scroll 100 200 0 300\nscroll 100 200 0 300\ndone\n")] });
    r.typed("scroll the list down two pages");
    await vi.waitFor(() => expect(r.rows).toHaveLength(1));
    const ids = r.sent.filter((body) => body.op === "act").map((body) => body.actId);
    expect(ids).toHaveLength(2);
    expect(ids.every((id) => typeof id === "string" && /^[A-Za-z0-9_-]{1,64}$/.test(id))).toBe(
      true,
    );
    expect(new Set(ids).size).toBe(2);
  });

  it("waits for the learner after a spoken step, even when the model wrote done (finding 22)", async () => {
    const r = rig("guide", {
      answers: { waitChange: () => ({ changed: false, t: 60 }) },
      turns: [stream('say "Click the Search box at the top."\ndone\n')],
    });
    r.typed("show me how to search");
    await vi.waitFor(() => expect(r.rows).toHaveLength(1));
    expect(r.sent.find((body) => body.op === "waitChange")).toMatchObject({
      timeoutMs: GUIDE_WAIT_MS,
    });
    expect(r.rows[0]).toMatchObject({ kind: "guide", outcome: "asked" });
  });

  it("waits for the learner after a shown step, even when the model wrote done (finding 22)", async () => {
    const r = rig("guide", {
      answers: { waitChange: () => ({ changed: false, t: 60 }) },
      turns: [stream("point 10 20\ndone\n")],
    });
    r.typed("show me how to search");
    await vi.waitFor(() => expect(r.rows).toHaveLength(1));
    expect(r.sent.find((body) => body.op === "waitChange")).toMatchObject({
      timeoutMs: GUIDE_WAIT_MS,
    });
    expect(r.rows[0]).toMatchObject({ kind: "guide", outcome: "asked" });
  });

  it("keeps lesson steps across requests and answers repeat and back without the model (finding 22)", async () => {
    const r = rig("guide", {
      answers: { waitChange: () => ({ changed: false, t: 60 }) },
      turns: [
        stream('say "Open the File menu."\npoint 10 20\ndone\n'),
        stream('say "Choose Save As."\npoint 30 40\ndone\n'),
      ],
    });
    const inks = () =>
      r.sent.flatMap((body) => (body.op === "ink" ? [JSON.stringify(body.geometry)] : []));
    r.typed("how do I save a copy");
    await vi.waitFor(() => expect(r.rows).toHaveLength(1));
    r.typed("what next");
    await vi.waitFor(() => expect(r.rows).toHaveLength(2));
    r.typed("Repeat.");
    await vi.waitFor(() => expect(r.rows).toHaveLength(3));
    expect(says(r).at(-1)).toBe("Choose Save As.");
    expect(inks().at(-1)).toBe(JSON.stringify({ x: 30, y: 40 }));
    r.typed("go back");
    await vi.waitFor(() => expect(r.rows).toHaveLength(4));
    expect(says(r).at(-1)).toBe("Open the File menu.");
    expect(inks().at(-1)).toBe(JSON.stringify({ x: 10, y: 20 }));
    // Repeat and back never call the model, and a shown step still waits for the learner.
    expect(r.turnRequests).toHaveLength(2);
    expect(r.rows.slice(2)).toMatchObject([
      { kind: "guide", outcome: "asked" },
      { kind: "guide", outcome: "asked" },
    ]);
    r.typed("go back");
    await vi.waitFor(() => expect(r.rows).toHaveLength(5));
    expect(says(r).at(-1)).toBe("This is the first step.");
  });

  it("shows the exact step on a risk pill and refuses an approval past its countdown (finding 24)", async () => {
    const r = rig("act", {
      grants: () => ({ grant: { ...grant, decider: "planner" }, check: async () => true }),
      server: (base) => ({
        ...base,
        decide: vi.fn(async (request) => ({ command: request.command, score: 0.9 })),
      }),
      answers: {
        observe: () =>
          frameBody({
            elements: [{ n: 4, role: "AXButton", name: "Archive", x: 0, y: 0, w: 9, h: 9 }],
          }),
        confirm: () => {
          clockOf.now += 9_000;
          return { answer: "approve" };
        },
      },
      turns: [stream("press #4\n")],
    });
    r.typed("tidy my inbox");
    await vi.waitFor(() => expect(r.rows).toHaveLength(1));
    expect(r.sent.find((body) => body.op === "confirm")).toMatchObject({
      text: "Press \u201cArchive\u201d in Safari",
      action: { verb: "pressElement", n: 4 },
    });
    // The pill was up 9 s on an 8 s countdown: expired, so nothing posted.
    expect(r.count("act")).toBe(0);
    expect(r.rows[0]).toMatchObject({ outcome: "stopped" });
  });

  it("never asks approval for typed text too long to show whole (finding 24)", async () => {
    const long = "word ".repeat(60).trim();
    const r = rig("act", {
      grants: () => ({ grant: { ...grant, decider: "planner" }, check: async () => true }),
      server: (base) => ({
        ...base,
        decide: vi.fn(async (request) => ({ command: request.command, score: 0.9 })),
      }),
      answers: {
        observe: () => frameBody({ focused: textFocus("Message", "AXTextArea") }),
        confirm: () => ({ answer: "approve" }),
      },
      turns: [stream(`type "${long}"\n`), stream("done\n")],
    });
    r.typed("reply to the message");
    await vi.waitFor(() => expect(r.rows).toHaveLength(1));
    expect(r.count("confirm") + r.count("act")).toBe(0);
    expect(r.turnRequests[1]?.feedback).toContain("too long to show");
  });

  it("shows a hand-off as waiting, so editing it is not a takeover (finding 25)", async () => {
    let state: string | undefined;
    const r = rig("act", {
      answers: {
        handoff: () => {
          state = r.states.at(-1);
          return { answer: "cancel", text: "" };
        },
      },
      turns: [stream('scroll 100 200 0 300\nask persi "Compare my invoices"\n')],
    });
    r.typed("compare my invoices");
    await vi.waitFor(() => expect(r.rows).toHaveLength(1));
    expect(state).toBe("waiting");
  });

  it("times speech and posting only from what really happened (finding 26)", async () => {
    const heard = rig("act", { turns: [stream("click 10 20\n"), stream("done\n")] });
    heard.loop.handle({
      event: "final",
      utterance: 1,
      revision: 1,
      text: "show me the first result",
      audioEndMsAgo: 120,
    });
    await vi.waitFor(() => expect(heard.rows).toHaveLength(1));
    expect(heard.rows[0]!.spans.recognise).toBe(120);
    expect(heard.rows[0]!.spans.toAction).toBe(120);

    const unknown = rig("act", { turns: [stream("click 10 20\n"), stream("done\n")] });
    unknown.loop.handle({
      event: "final",
      utterance: 1,
      revision: 1,
      text: "show me the first result",
    });
    await vi.waitFor(() => expect(unknown.rows).toHaveLength(1));
    expect(unknown.rows[0]!.spans.recognise).toBeNull();

    const simulated = rig("dry-run", { turns: [stream("click 10 20\n"), stream("done\n")] });
    simulated.typed("show me the first result");
    await vi.waitFor(() => expect(simulated.rows).toHaveLength(1));
    expect(simulated.rows[0]!.spans).toMatchObject({ toAction: null, ack: null });
  });

  it("keeps an utterance's turn count across revised partials (finding 27)", async () => {
    const hang: TurnScript = (_onChunk, signal) =>
      new Promise((resolve) =>
        signal.addEventListener("abort", () => resolve({ ok: false, error: "aborted" })),
      );
    const r = rig("act", { turns: [hang, hang] });
    r.loop.handle({
      event: "partial",
      utterance: 1,
      revision: 1,
      text: "find the email from Anna",
    });
    r.advance(360);
    await vi.waitFor(() => expect(r.turnRequests).toHaveLength(1));
    r.loop.handle({
      event: "partial",
      utterance: 1,
      revision: 2,
      text: "find the email from Anna Smith",
    });
    r.advance(360);
    await vi.waitFor(() => expect(r.turnRequests).toHaveLength(2));
    expect(r.turnRequests.map((request) => request.turn)).toEqual([1, 2]);
  });

  it("asks for a click when an enabled risk check gives no answer (finding 23)", async () => {
    const r = rig("act", {
      grants: () => ({ grant: { ...grant, decider: "openai-decisions" }, check: async () => true }),
      answers: {
        observe: () =>
          frameBody({
            elements: [{ n: 4, role: "AXButton", name: "Archive", x: 0, y: 0, w: 9, h: 9 }],
          }),
        confirm: () => ({ answer: "cancel" }),
      },
      turns: [stream("press #4\n")],
    });
    r.typed("tidy my inbox");
    await vi.waitFor(() => expect(r.rows).toHaveLength(1));
    expect(r.server.decide).toHaveBeenCalledTimes(1);
    expect(r.sent.find((body) => body.op === "confirm")).toMatchObject({
      action: { verb: "pressElement", n: 4 },
    });
    expect(r.count("act")).toBe(0);
  });

  it("seeds a hand-off with the person's request, never the planner's text (finding 20)", async () => {
    const r = rig("act", {
      turns: [stream('ask persi "Summarise the card 4111 1111 1111 1111 on screen"\n')],
    });
    r.typed("compare my invoices");
    await vi.waitFor(() => expect(r.count("handoff")).toBe(1));
    expect(r.sent.find((body) => body.op === "handoff")).toMatchObject({
      text: "compare my invoices",
    });
  });

  it("asks the model again after a rejected line instead of ending the task (finding 28)", async () => {
    for (const first of ["click 5000 10\n", "click 5000 10\ndone\n"]) {
      const r = rig("act", { turns: [stream(first), stream("done\n")] });
      r.typed("show me the first result");
      await vi.waitFor(() => expect(r.rows).toHaveLength(1));
      expect(r.turnRequests, first).toHaveLength(2);
      expect(r.turnRequests[1]?.feedback).toContain("rejected");
    }
  });
});

describe("review round 2 fixes in the turn loop", () => {
  const send = { n: 1, role: "AXButton", name: "Send", x: 600, y: 600, w: 80, h: 30 };
  const mail = { name: "Mail", bundleId: "com.apple.mail", pid: 7 };
  const says = (r: ReturnType<typeof loopRig>) =>
    r.sent.flatMap((body) => (body.op === "say" ? [body.text] : []));
  const partial = (r: ReturnType<typeof loopRig>, text: string) => {
    r.loop.handle({ event: "partial", utterance: 1, revision: 1, text });
    r.advance(360);
  };

  it("never runs a Guide plan as Act when the mode widens mid-turn (C-02)", async () => {
    const held = Promise.withResolvers<void>();
    const r = loopRig("guide", {
      turns: [
        async (onChunk) => {
          await held.promise;
          onChunk({ t: "text", v: "click 10 20\n" });
          return { ok: true, end: { reason: "stop" } };
        },
      ],
    });
    r.typed("show me the first result");
    await vi.waitFor(() => expect(r.turnRequests).toHaveLength(1));
    expect(r.turnRequests[0]).toMatchObject({ mode: "guide" });
    // The Act grant arrives while the Guide answer is still being written.
    r.loop.setMode("act");
    held.resolve();
    await vi.waitFor(() => expect(r.rows).toHaveLength(1));
    await flush();
    expect(r.count("act") + r.count("fly")).toBe(0);
    expect(r.rows[0]).toMatchObject({ outcome: "stopped" });
  });

  it("runs no line after a hand-off and keeps the pill open past the task budget (H-08)", async () => {
    const pill = Promise.withResolvers<object>();
    const r = loopRig("act", {
      answers: { handoff: () => pill.promise },
      turns: [stream('ask persi "Compare my invoices"\nclick 10 20\n')],
    });
    r.typed("compare my invoices");
    await vi.waitFor(() => expect(r.count("handoff")).toBe(1));
    r.advance(121_000);
    await flush();
    expect(r.ops()).not.toContain("cancel");
    expect(r.rows).toHaveLength(0);
    pill.resolve({ answer: "cancel", text: "" });
    await vi.waitFor(() => expect(r.rows).toHaveLength(1));
    expect(r.rows[0]).toMatchObject({ outcome: "asked" });
    expect(r.count("act") + r.count("fly")).toBe(0);
    expect(r.turnRequests).toHaveLength(1);
  });

  it("opens no hand-off pill on a lost grant and stops when the grant ended under it (H-08)", async () => {
    let ok = true;
    const gone = loopRig("act", {
      grants: () => ({ grant, check: async () => ok }),
      turns: [stream('ask persi "Compare my invoices"\n')],
    });
    ok = false;
    gone.typed("compare my invoices");
    await vi.waitFor(() => expect(gone.lost).toHaveBeenCalled());
    expect(gone.count("handoff")).toBe(0);

    const revoked = loopRig("act", {
      answers: { handoff: () => ({ answer: "send", text: "Compare my invoices" }) },
      server: (base) => ({
        ...base,
        handoff: vi.fn(async () => ({ ok: false, error: "grant_revoked" }) as const),
      }),
      turns: [stream('ask persi "Compare my invoices"\n')],
    });
    revoked.typed("compare my invoices");
    await vi.waitFor(() => expect(revoked.lost).toHaveBeenCalled());
    expect(revoked.rows[0]).toMatchObject({ outcome: "stopped" });
    expect(says(revoked)).toEqual([]);
  });

  it("never finishes a plan on partial speech before its final, so the final is not lost (H-10)", async () => {
    const r = loopRig("act", { turns: [stream("point 10 20\n")] });
    partial(r, "find the email from Anna");
    await vi.waitFor(() => expect(r.count("ink")).toBe(1));
    await flush();
    expect(r.rows).toHaveLength(0);
    expect(r.loop.busy).toBe(true);
    r.loop.handle({ event: "final", utterance: 1, revision: 2, text: "find the email from Anna" });
    await vi.waitFor(() => expect(r.rows).toHaveLength(1));
    expect(r.rows[0]!.spans.recognise).toBeNull();
    expect(r.turnRequests).toHaveLength(1);
  });

  it("never waits for the learner on a Guide step shown on partial speech (H-10)", async () => {
    const r = loopRig("guide", {
      answers: { waitChange: () => ({ changed: false, t: 60 }) },
      turns: [stream("point 10 20\n")],
    });
    partial(r, "how do I search here");
    await vi.waitFor(() => expect(r.count("ink")).toBe(1));
    await flush();
    expect(r.count("waitChange")).toBe(0);
    r.loop.handle({ event: "final", utterance: 1, revision: 2, text: "how do I search here" });
    await vi.waitFor(() => expect(r.rows).toHaveLength(1));
    expect(r.count("waitChange")).toBe(1);
  });

  it("says nothing over partial speech when the screen is withheld, and runs the final (H-10)", async () => {
    let observes = 0;
    const r = loopRig("act", {
      answers: {
        observe: () => (++observes === 1 ? { withheld: "secure_input" } : frameBody()),
      },
      turns: [stream("done\n")],
    });
    partial(r, "find the email from Anna");
    await vi.waitFor(() => expect(observes).toBe(1));
    await flush();
    expect(r.count("say")).toBe(0);
    expect(r.rows).toHaveLength(0);
    r.loop.handle({ event: "final", utterance: 1, revision: 2, text: "find the email from Anna" });
    await vi.waitFor(() => expect(r.rows).toHaveLength(1));
    expect(r.turnRequests).toHaveLength(1);
    expect(r.turnRequests[0]).toMatchObject({ speculative: false });
  });

  it("never sends an instant command to the model after a takeover during its first look (H-12)", async () => {
    let observes = 0;
    const look = Promise.withResolvers<void>();
    const rig2 = loopRig("act", {
      answers: {
        observe: async () => {
          if (++observes === 1) await look.promise;
          return frameBody();
        },
      },
    });
    rig2.typed("scroll down");
    await vi.waitFor(() => expect(observes).toBe(1));
    rig2.loop.handle({ event: "takeover" });
    look.resolve();
    await flush();
    rig2.loop.handle({ event: "idle" });
    await vi.waitFor(() => expect(rig2.rows).toHaveLength(1));
    expect(rig2.server.turn).not.toHaveBeenCalled();
    expect(rig2.rows[0]).toMatchObject({ kind: "instant" });
  });

  it("reads the window again after an approval, even after an earlier step (H-13)", async () => {
    let observes = 0;
    let clock = { now: 0 };
    const r = loopRig("act", {
      answers: {
        observe: () =>
          frameBody({
            app: mail,
            window: { id: ++observes === 1 ? 5 : 6, title: "x" },
            elements: [send],
          }),
        confirm: () => {
          clock.now += 3_000;
          return { answer: "approve" };
        },
      },
      turns: [stream("scroll 100 200 0 300\npress #1\n")],
    });
    clock = r.clock;
    r.typed("send the reply to Anna");
    await vi.waitFor(() => expect(r.rows).toHaveLength(1));
    expect(r.count("confirm")).toBe(1);
    const acts = r.sent.flatMap((body) => (body.op === "act" ? [body.command.verb] : []));
    expect(acts).toEqual(["scroll"]);
  });

  it("reads the window again after an approval that came at once (round 5 L-02)", async () => {
    let approved = false;
    const r = loopRig("act", {
      answers: {
        observe: () =>
          frameBody({ app: mail, window: { id: approved ? 6 : 5, title: "x" }, elements: [send] }),
        // Approved with no time passing: the 300 ms freshness rule may not skip the read.
        confirm: () => {
          approved = true;
          return { answer: "approve" };
        },
      },
      turns: [stream("scroll 100 200 0 300\npress #1\n")],
    });
    r.typed("send the reply to Anna");
    await vi.waitFor(() => expect(r.rows).toHaveLength(1));
    expect(r.count("confirm")).toBe(1);
    const acts = r.sent.flatMap((body) => (body.op === "act" ? [body.command.verb] : []));
    expect(acts).toEqual(["scroll"]);
  });

  it("scores typed text against the field it lands in (M-05)", async () => {
    const decide = vi.fn(async (request: { command: string }) => ({
      command: request.command,
      score: 0.1,
    }));
    const r = loopRig("act", {
      grants: () => ({ grant: { ...grant, decider: "planner" }, check: async () => true }),
      server: (base) => ({ ...base, decide }),
      answers: { observe: () => frameBody({ focused: textFocus("Message", "AXTextArea") }) },
      turns: [stream('type "hello"\ndone\n')],
    });
    r.typed("write hello in the message");
    await vi.waitFor(() => expect(r.rows).toHaveLength(1));
    expect(decide).toHaveBeenCalledTimes(1);
    expect(decide.mock.calls[0]![0]).toMatchObject({
      target: { role: "AXTextArea", name: "Message" },
    });
  });

  it("closes the model's answer when a pill is cancelled (M-07)", async () => {
    let signal: AbortSignal | undefined;
    const rest = Promise.withResolvers<void>();
    const r = loopRig("act", {
      answers: {
        observe: () => frameBody({ app: mail, elements: [send] }),
        confirm: () => ({ answer: "cancel" }),
      },
      turns: [
        async (onChunk, s) => {
          signal = s;
          onChunk({ t: "text", v: "press #1\n" });
          await rest.promise;
          return { ok: true, end: { reason: "stop" } };
        },
      ],
    });
    r.typed("send the reply to Anna");
    await vi.waitFor(() => expect(r.rows).toHaveLength(1));
    expect(r.rows[0]).toMatchObject({ outcome: "stopped" });
    expect(signal?.aborted).toBe(true);
    rest.resolve();
  });

  it("reads focus again after a shortcut chord before typing (H-02)", async () => {
    let observes = 0;
    const r = loopRig("act", {
      answers: {
        observe: () =>
          frameBody({
            app: { name: "Code", bundleId: "com.microsoft.VSCode", pid: 7 },
            focused: ++observes <= 2 ? textFocus("Editor", "AXTextArea") : null,
          }),
      },
      turns: [stream('press cmd+j\ntype "ls"\n')],
    });
    r.typed("list the files");
    await vi.waitFor(() => expect(r.rows).toHaveLength(1));
    const quick = r.sent.filter((body) => body.op === "observe" && body.elements === false);
    expect(quick.length).toBeGreaterThan(0);
    const acts = r.sent.flatMap((body) => (body.op === "act" ? [body.command.verb] : []));
    expect(acts).toEqual(["press"]);
  });
});

describe("code review 2 fixes in the turn loop", () => {
  const mail = { name: "Mail", bundleId: "com.apple.mail", pid: 7 };
  const says = (r: ReturnType<typeof loopRig>) =>
    r.sent.flatMap((body) => (body.op === "say" ? [body.text] : []));
  const actObs = (r: ReturnType<typeof loopRig>) =>
    r.sent.flatMap((body) => (body.op === "act" ? [body.obs] : []));

  it("asks before a click on an icon inside Send, judging the button around it (C1)", async () => {
    const r = loopRig("act", {
      answers: {
        observe: () =>
          frameBody({
            app: mail,
            elements: [
              { n: 1, role: "AXButton", name: "Send", x: 0, y: 0, w: 30, h: 30 },
              { n: 2, role: "AXImage", name: "Paper airplane", x: 5, y: 5, w: 20, h: 20 },
            ],
          }),
        confirm: () => ({ answer: "cancel" }),
      },
      turns: [stream("click 11 11\n")],
    });
    r.typed("tidy the draft");
    await vi.waitFor(() => expect(r.rows).toHaveLength(1));
    expect(r.sent.find((body) => body.op === "confirm")).toMatchObject({
      text: "Press \u201cSend\u201d in Mail",
    });
    expect(r.count("act")).toBe(0);
  });

  it("never types into a field whose fallback click would press a Send inside it (C1)", async () => {
    const r = loopRig("act", {
      answers: {
        observe: () =>
          frameBody({
            app: mail,
            elements: [
              { n: 1, role: "AXTextArea", name: "Message", x: 0, y: 0, w: 300, h: 60 },
              { n: 2, role: "AXButton", name: "Send", x: 140, y: 20, w: 20, h: 20 },
            ],
          }),
      },
      turns: [stream('type #1 "x"\n')],
    });
    r.typed("write x in the message");
    await vi.waitFor(() => expect(r.rows).toHaveLength(1));
    expect(r.count("act") + r.count("fly")).toBe(0);
    expect(r.turnRequests[1]?.history.at(-1)).toMatchObject({ outcome: "denied" });
  });

  it("binds keys to the focus read that was judged, also after a click (C2)", async () => {
    let n = 0;
    const r = loopRig("act", {
      answers: {
        observe: () =>
          frameBody({ obs: `obs-${++n}`, focused: textFocus("Search", "AXSearchField") }),
      },
      turns: [stream('click 10 20\ntype "flights"\npress space\n')],
    });
    r.typed("search for flights");
    await vi.waitFor(() => expect(r.rows).toHaveLength(1));
    // The click acts on the frame it was planned on; each key act on its own fresh focus read.
    expect(actObs(r)).toEqual(["obs-1", "obs-2", "obs-3"]);
  });

  it("refuses keys when the fresh focus read differs from what an earlier line set (C2)", async () => {
    const r = loopRig("act", {
      answers: {
        observe: () =>
          frameBody({
            focused: textFocus("Search", "AXSearchField"),
            elements: [{ n: 5, role: "AXButton", name: "Send", x: 600, y: 600, w: 80, h: 30 }],
          }),
      },
      turns: [stream("focus #5\npress space\n")],
    });
    r.typed("add a space");
    await vi.waitFor(() => expect(r.rows).toHaveLength(1));
    expect(r.sent.flatMap((body) => (body.op === "act" ? [body.command.verb] : []))).toEqual([
      "focusElement",
    ]);
    expect(r.turnRequests[1]?.feedback).toContain("focus moved");
  });

  it("never repeats a step that was on its way when the person took over (C4)", async () => {
    const pending = Promise.withResolvers<object>();
    let acts = 0;
    const r = loopRig("act", {
      answers: { act: () => (++acts === 1 ? pending.promise : { outcome: "done", t: 20 }) },
      turns: [stream("click 10 20\n"), stream("click 10 20\n")],
    });
    r.typed("show me the first result");
    await vi.waitFor(() => expect(r.count("act")).toBe(1));
    r.loop.handle({ event: "takeover" });
    // The cancel answered stopped; the old act's answer arrives late and proves nothing.
    pending.resolve({ outcome: "stopped", t: 20 });
    await flush();
    r.loop.handle({ event: "idle" });
    await vi.waitFor(() => expect(r.rows).toHaveLength(1));
    expect(r.count("act")).toBe(1);
    expect(r.rows[0]).toMatchObject({ outcome: "unverified" });
  });

  it("makes no decision call for an instant key or text command (H4)", async () => {
    const decide = vi.fn(async () => ({ score: 0.1 }));
    const r = loopRig("act", {
      grants: () => ({ grant: { ...grant, decider: "planner" }, check: async () => true }),
      answers: { observe: () => frameBody({ focused: textFocus("Notes", "AXTextArea") }) },
      server: (base) => ({ ...base, decide }),
    });
    r.typed("type hello");
    await vi.waitFor(() => expect(r.rows).toHaveLength(1));
    r.typed("press space");
    await vi.waitFor(() => expect(r.rows).toHaveLength(2));
    expect(r.count("act")).toBe(2);
    expect(decide).not.toHaveBeenCalled();
  });

  it("asks fresh before every real act and checks the grant before a focus read (H5)", async () => {
    const checks: boolean[] = [];
    let allowed = true;
    const r = loopRig("act", {
      grants: () => ({
        grant,
        check: async (_signal, fresh) => {
          checks.push(fresh === true);
          return allowed;
        },
      }),
    });
    r.typed("scroll down");
    await vi.waitFor(() => expect(r.rows).toHaveLength(1));
    // The instant act's last check is a fresh one.
    expect(checks.at(-1)).toBe(true);
    // A hold that came while a model planned stops the focus read before any key.
    const held = loopRig("act", {
      grants: () => ({
        grant,
        check: async () => allowed,
      }),
      turns: [
        async (onChunk) => {
          allowed = false;
          onChunk({ t: "text", v: 'type "x"\n' });
          return { ok: true, end: { reason: "stop" } };
        },
      ],
    });
    allowed = true;
    held.typed("write x");
    await vi.waitFor(() => expect(held.rows).toHaveLength(1));
    expect(held.sent.filter((body) => body.op === "observe")).toHaveLength(1);
    expect(held.count("act")).toBe(0);
    expect(held.lost).toHaveBeenCalledTimes(1);
  });

  it("never lets an answer started before a settings save confirm the grant (H5)", async () => {
    const first = Promise.withResolvers<void>();
    let calls = 0;
    const status = vi.fn(async () => {
      if (++calls === 1) await first.promise;
      return {
        ok: true as const,
        value: { ready: calls === 1, session: grant.session } as LiveAgentStatus,
      };
    });
    const keeper = new GrantKeeper(
      { status },
      () => 1_000,
      () => 0,
    );
    keeper.set(grant);
    const check = keeper.check(undefined, true);
    await flush();
    // The save lands while the old answer is on its way: that answer may not confirm the grant.
    keeper.recheckSoon();
    first.resolve();
    expect(await check).toBe(false);
    expect(status).toHaveBeenCalledTimes(2);
  });

  it("never calls a task done after a refused step without a later visible change (H10)", async () => {
    const refused = loopRig("act", {
      answers: { act: () => ({ outcome: "refused", reason: "person_input", t: 20 }) },
      turns: [stream("click 10 20\n"), stream('done "Opened it."\n')],
    });
    refused.typed("show me the first result");
    await vi.waitFor(() => expect(refused.rows).toHaveLength(1));
    expect(refused.rows[0]).toMatchObject({ outcome: "unverified" });
    expect(says(refused)).toEqual([UNSURE_TEXT]);

    // A click, then a line outside the frame: the next bare done is not proof either.
    const quiet = loopRig("act", {
      answers: { waitChange: () => ({ changed: false, t: 30 }) },
      turns: [stream("click 10 20\nclick 99999 5\n"), stream('done "Done."\n')],
    });
    quiet.typed("show me the first result");
    await vi.waitFor(() => expect(quiet.rows).toHaveLength(1));
    expect(quiet.rows[0]).toMatchObject({ outcome: "unverified" });

    // After an uncertain step, a later "Done!" is never said before, or instead of, the doubt.
    const unsure = loopRig("act", {
      answers: { act: () => ({ outcome: "unknown_effect", t: 20 }) },
      turns: [stream("click 10 20\n"), stream('say "Done!"\n')],
    });
    unsure.typed("show me the first result");
    await vi.waitFor(() => expect(unsure.rows).toHaveLength(1));
    expect(says(unsure)).toEqual([UNSURE_TEXT]);
    expect(unsure.rows[0]).toMatchObject({ outcome: "unverified" });
  });

  it("never lets an unrelated visible change settle a refused step (round 3, H10)", async () => {
    // Refused click on Search, then a scroll that posts and changes the screen, then done.
    let acts = 0;
    const unrelated = loopRig("act", {
      answers: {
        act: () =>
          ++acts === 1
            ? { outcome: "refused", reason: "person_input", t: 20 }
            : { outcome: "done", t: 20 },
      },
      turns: [
        stream("click 610 615\n"),
        stream("scroll 100 200 0 300\n"),
        stream('done "Sent your message."\n'),
      ],
    });
    unrelated.typed("search for it");
    await vi.waitFor(() => expect(unrelated.rows).toHaveLength(1));
    expect(unrelated.rows[0]).toMatchObject({ outcome: "unverified" });
    expect(says(unrelated)).not.toContain("Sent your message.");

    // The same click posting later and changing the screen is proof the step happened.
    acts = 0;
    const retried = loopRig("act", {
      answers: {
        act: () =>
          ++acts === 1
            ? { outcome: "refused", reason: "person_input", t: 20 }
            : { outcome: "done", t: 20 },
      },
      turns: [stream("click 610 615\n"), stream("click 612 618\n"), stream('done "Searched."\n')],
    });
    retried.typed("search for it");
    await vi.waitFor(() => expect(retried.rows).toHaveLength(1));
    expect(retried.rows[0]).toMatchObject({ outcome: "done" });
  });

  it("never finishes a lesson on a change that left every screen fact the same (M2)", async () => {
    const same = loopRig("guide", {
      turns: [stream('point 10 20\nsay "Click Search."\n'), stream('done "You did it."\n')],
    });
    same.typed("show me how to search");
    await vi.waitFor(() => expect(same.rows).toHaveLength(1));
    expect(same.rows[0]).toMatchObject({ kind: "guide", outcome: "asked" });
    expect(says(same)).not.toContain("You did it.");

    let looks = 0;
    const moved = loopRig("guide", {
      answers: {
        observe: () =>
          frameBody({ focused: ++looks > 1 ? textFocus("Search", "AXSearchField") : null }),
      },
      turns: [stream('point 10 20\nsay "Click Search."\n'), stream('done "You did it."\n')],
    });
    moved.typed("show me how to search");
    await vi.waitFor(() => expect(moved.rows).toHaveLength(1));
    expect(moved.rows[0]).toMatchObject({ kind: "guide", outcome: "done" });
    expect(says(moved)).toContain("You did it.");
  });
});

describe("the Persi Hands shortcut (finding 33)", () => {
  const taken = new Set<string>(["Control+Alt+K"]);
  function shortcuts() {
    const live = new Map<string, () => void>();
    const registry = makeGlobalShortcutRegistry(
      {
        register: (accelerator, onPress) => {
          if (taken.has(accelerator)) return false;
          live.set(accelerator, onPress);
          return true;
        },
        unregister: (accelerator) => void live.delete(accelerator),
      },
      "darwin",
    );
    return { registry, live };
  }

  it("refuses a shortcut another feature holds and keeps the old one working", () => {
    const { registry, live } = shortcuts();
    registry.register("quick-ask", "Control+Alt+J", () => undefined);
    const keeper = makeLiveAgentShortcut(
      () => registry,
      () => undefined,
      "darwin",
    );
    expect(keeper.sync({ enabled: true, shortcut: "Control+Alt+H" })).toBe(true);
    expect(keeper.admits({ shortcut: "Control+Alt+J" })).toBe(false);
    expect(keeper.admits({ shortcut: "Control+Alt+L" })).toBe(true);
    // The system refuses this chord: the save is refused, the old chord still works.
    expect(keeper.admits({ shortcut: "Control+Alt+K" })).toBe(false);
    expect(keeper.sync({ enabled: true, shortcut: "Control+Alt+K" })).toBe(false);
    expect(keeper.active()).toBe("Control+Alt+H");
    expect(registry.ownerOf("Control+Alt+H")).toBe("live-agent");
    expect(live.has("Control+Alt+H")).toBe(true);
    expect(keeper.sync({ enabled: true, shortcut: "Control+Alt+L" })).toBe(true);
    expect(live.has("Control+Alt+H")).toBe(false);
    expect(registry.ownerOf("Control+Alt+L")).toBe("live-agent");
  });

  it("holds a new chord from before the save until it ends, and lets it go on failure (L1)", () => {
    const { registry, live } = shortcuts();
    const keeper = makeLiveAgentShortcut(
      () => registry,
      () => undefined,
      "darwin",
    );
    expect(keeper.sync({ enabled: true, shortcut: "Control+Alt+H" })).toBe(true);
    // Taken before the save: another app cannot claim it while the save runs.
    const held = keeper.reserve("Control+Alt+L");
    expect(held.ok).toBe(true);
    expect(registry.ownerOf("Control+Alt+L")).toBe("live-agent");
    expect(registry.probe("quick-ask", "Control+Alt+L").ok).toBe(false);
    held.rollback();
    expect(registry.ownerOf("Control+Alt+L")).toBeUndefined();
    expect(keeper.active()).toBe("Control+Alt+H");
    expect(live.has("Control+Alt+H")).toBe(true);
    // The save held: the reserved chord is the active one and the old one is let go.
    const next = keeper.reserve("Control+Alt+L");
    expect(next.commit({ enabled: true, shortcut: "Control+Alt+L" })).toBe(true);
    expect(keeper.active()).toBe("Control+Alt+L");
    expect(live.has("Control+Alt+H")).toBe(false);
    // A chord the system refuses refuses the save before it runs.
    expect(keeper.reserve("Control+Alt+K").ok).toBe(false);
    // Turning the feature on without naming a chord checks the saved one too.
    expect(shortcutAfter({ enabled: true }, { enabled: false, shortcut: "Control+Alt+K" })).toBe(
      "Control+Alt+K",
    );
    expect(shortcutAfter({ enabled: true }, null)).toBeUndefined();
    expect(shortcutAfter({ enabled: false }, null)).toBeNull();
  });

  it("takes its chord again after the registry lost it (L-02)", () => {
    const { registry, live } = shortcuts();
    const keeper = makeLiveAgentShortcut(
      () => registry,
      () => undefined,
      "darwin",
    );
    expect(keeper.sync({ enabled: true, shortcut: "Control+Alt+H" })).toBe(true);
    // Another app takes the chord while a shortcut recorder holds every app chord.
    registry.setRecordingSuppressed(true);
    taken.add("Control+Alt+H");
    registry.setRecordingSuppressed(false);
    expect(registry.ownerOf("Control+Alt+H")).toBeUndefined();
    taken.delete("Control+Alt+H");
    expect(keeper.sync({ enabled: true, shortcut: "Control+Alt+H" })).toBe(true);
    expect(registry.ownerOf("Control+Alt+H")).toBe("live-agent");
    expect(live.has("Control+Alt+H")).toBe(true);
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
  helper: {
    readonly startError?: "no_permission";
    readonly released?: boolean;
    /** What a `permissions` request answers: new rows, or the helper's refusal. */
    readonly permissionsAfter?: LiveAgentPermissions | "unsupported";
    /** A wedged helper: answers a cancel with this stop event and never replies to it. */
    readonly stopOnCancel?: HelperEvent;
  } = {},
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
          reply(
            helper.startError
              ? { id: request.id, op: "start", error: helper.startError }
              : { id: request.id, op: "start", started: true },
            helper.startError ? undefined : afterStart,
          );
        if (request.op === "permissions" && helper.permissionsAfter !== undefined)
          reply(
            helper.permissionsAfter === "unsupported"
              ? { id: request.id, op: "permissions", error: "unsupported" }
              : { id: request.id, op: "permissions", permissions: helper.permissionsAfter },
          );
        if (request.op === "cancel" && helper.stopOnCancel) {
          const stop = helper.stopOnCancel;
          void cancel.then(() => socket.push(encodeHelperMessage(stop)!));
        } else if (request.op === "cancel")
          void cancel.then(() =>
            reply({
              id: request.id,
              op: "cancel",
              stopped: true,
              released: helper.released ?? true,
            }),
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
    // A test whose helper left a key held keeps control blocked; the next test starts clean.
    liveControlGate.acknowledgeRelease();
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

  it("gives a silent helper long enough to end a 1 s Accessibility action (M-07)", async () => {
    const sessions = await started();
    sessions.stop();
    vi.advanceTimersByTime(1_199);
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
    const guideOnly = { ...granted, accessibility: "missing", inputMonitoring: "granted" } as const;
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

  it("says a team rules hold, not missing setup, when start is refused (finding 34)", async () => {
    server.status.mockImplementationOnce(
      async () =>
        ({
          ok: true,
          value: {
            enabled: true,
            ready: false,
            reason: "rules_hold",
            provider: "openai",
            model: "test-model",
            mode: "act",
            decider: "off",
            recipients: ["OpenAI"],
            spentUsd: 0,
            capUsd: 2,
            session: null,
          },
        }) as never,
    );
    const sessions = new LiveAgentSessions({
      host: mac,
      server: server as never,
      notify,
      record: () => undefined,
    });
    expect(await sessions.start()).toEqual({ ok: false, error: "rules_hold" });
    expect(spawn).not.toHaveBeenCalled();
  });

  it("explains a start the helper refuses for want of its global key watch (finding 32)", async () => {
    wire = helperWire(cancel.promise, undefined, granted, { startError: "no_permission" });
    child.stdio[3] = wire.socket;
    const sessions = new LiveAgentSessions({
      host: mac,
      server: server as never,
      notify,
      record: () => undefined,
    });
    expect(await sessions.start()).toEqual({ ok: true, value: { state: "started" } });
    await vi.waitFor(() => expect(notify).toHaveBeenCalledWith(START_NO_PERMISSION));
    expect(START_NO_PERMISSION).toContain("Input Monitoring");
    expect(START_NO_PERMISSION).toContain("double Esc");
    expect(wire.ops()).not.toContain("observe");
    cancel.resolve();
  });

  it("tells the person when the helper could not release a key (finding 8)", async () => {
    wire = helperWire(cancel.promise, undefined, granted, { released: false });
    child.stdio[3] = wire.socket;
    const sessions = new LiveAgentSessions({
      host: mac,
      server: server as never,
      notify,
      record: () => undefined,
    });
    expect(await sessions.start()).toEqual({ ok: true, value: { state: "started" } });
    await flush();
    power.emit("lock-screen");
    await flush();
    cancel.resolve();
    await vi.waitFor(() => expect(notify).toHaveBeenCalledWith(RELEASE_FAILED));
    child.emit("close", null);
  });

  it("tells the person when the helper stopped without releasing a key (finding 8)", async () => {
    wire = helperWire(cancel.promise, { event: "stop", reason: "escape", released: false });
    child.stdio[3] = wire.socket;
    const sessions = new LiveAgentSessions({
      host: mac,
      server: server as never,
      notify,
      record: () => undefined,
    });
    expect(await sessions.start()).toEqual({ ok: true, value: { state: "started" } });
    await vi.waitFor(() => expect(notify).toHaveBeenCalledWith(RELEASE_FAILED));
    cancel.resolve();
    child.emit("close", null);
  });

  it("keeps control blocked after the helper exits with a key that may be held (H3)", async () => {
    wire = helperWire(cancel.promise, {
      event: "stop",
      reason: "error",
      released: false,
      held: ["key:55", "button:left"],
    });
    child.stdio[3] = wire.socket;
    const sessions = new LiveAgentSessions({
      host: mac,
      server: server as never,
      notify,
      record: () => undefined,
    });
    try {
      expect(await sessions.start()).toEqual({ ok: true, value: { state: "started" } });
      await vi.waitFor(() => expect(notify).toHaveBeenCalledWith(RELEASE_FAILED));
      cancel.resolve();
      child.emit("close", null);
      await vi.waitFor(() => expect(liveControlGate.agentRunning).toBe(false));
      // The record outlives the helper: no remote controller, Live Control or computer action.
      expect(liveControlGate.releasePending).toEqual(["key:55", "button:left"]);
      expect(liveControlGate.reserveController()).toBeNull();
      expect(liveControlGate.begin("controls")).toBe(false);
      await expect(liveControlGate.withAgent(async () => true)).rejects.toThrow(HELD_WARNING);
      // The person's next start here says it again and clears the record; the one after runs.
      const spawned = spawn.mock.calls.length;
      expect(await sessions.start()).toEqual({ ok: false, error: "gate_busy" });
      expect(notify).toHaveBeenCalledWith(HELD_WARNING);
      expect(spawn.mock.calls.length).toBe(spawned);
      expect(liveControlGate.releasePending).toBeNull();
    } finally {
      liveControlGate.acknowledgeRelease();
    }
  });

  it("keeps control blocked when a stop this Mac started ends with a key that may be held (round 3, H3)", async () => {
    wire = helperWire(cancel.promise, undefined, granted, {
      stopOnCancel: { event: "stop", reason: "error", released: false, held: ["key:55"] },
    });
    child.stdio[3] = wire.socket;
    const sessions = new LiveAgentSessions({
      host: mac,
      server: server as never,
      notify,
      record: () => undefined,
    });
    try {
      expect(await sessions.start()).toEqual({ ok: true, value: { state: "started" } });
      await flush();
      // The person locks the screen: this Mac halts the session first, then asks for a cancel.
      power.emit("lock-screen");
      await flush();
      cancel.resolve();
      await vi.waitFor(() => expect(notify).toHaveBeenCalledWith(RELEASE_FAILED));
      child.emit("close", null);
      await vi.waitFor(() => expect(liveControlGate.agentRunning).toBe(false));
      expect(liveControlGate.releasePending).toEqual(["key:55"]);
      expect(liveControlGate.reserveController()).toBeNull();
    } finally {
      liveControlGate.acknowledgeRelease();
    }
  });

  it("stops a running session at once when Persi Hands is turned off in Settings (H-03)", async () => {
    const sessions = await started();
    sessions.configSaved({ ...config, enabled: false });
    await flush();
    expect(server.endSession).toHaveBeenCalledWith(grant.session);
    expect(wire.ops().at(-1)).toBe("cancel");
    cancel.resolve();
  });

  it("stops on any saved settings change, so no ended grant is carried into a mode change (H6)", async () => {
    const sessions = await started();
    // A failed save may have ended the grant too: the next check asks, the panel stays meanwhile.
    sessions.configSaved(null);
    expect(sessions.running).toBe(true);
    server.startSession.mockClear();
    // Spoken replies changed: the server ended the grant, so the session ends with it.
    sessions.configSaved({ ...config, speak: true });
    await flush();
    expect(notify).toHaveBeenCalledWith(SETTINGS_CHANGED);
    expect(server.endSession).toHaveBeenCalledWith(grant.session);
    expect(wire.ops().at(-1)).toBe("cancel");
    expect(server.startSession).not.toHaveBeenCalled();
    cancel.resolve();
  });

  it("ends a grant it was issued but could not keep (M-07)", async () => {
    server.startSession.mockImplementationOnce(
      async () =>
        ({
          ok: true,
          value: { ...grant, session: "session-0009", recipients: ["Other"] },
        }) as const,
    );
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
    const sessions = new LiveAgentSessions({
      host: mac,
      server: server as never,
      notify,
      record: () => undefined,
    });
    expect(await sessions.start()).toEqual({ ok: true, value: { state: "started" } });
    await vi.waitFor(() => expect(server.endSession).toHaveBeenCalledWith("session-0009"));
    cancel.resolve();
  });

  it("never runs a grant for another mode than the one asked for", async () => {
    server.getConfig.mockImplementation(
      async () => ({ ok: true, value: { ...config, mode: "guide" } }) as const,
    );
    try {
      vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
      const sessions = new LiveAgentSessions({
        host: mac,
        server: server as never,
        notify,
        record: () => undefined,
      });
      // The server answers a Guide start with an Act grant: the helper never starts with it.
      expect(await sessions.start()).toEqual({ ok: true, value: { state: "started" } });
      await vi.waitFor(() => expect(server.endSession).toHaveBeenCalledWith(grant.session));
      expect(wire.ops()).not.toContain("start");
    } finally {
      server.getConfig.mockImplementation(async () => ({ ok: true, value: config }) as const);
      cancel.resolve();
    }
  });

  it("says when the helper refuses a permission request instead of looking done (M-06)", async () => {
    const guideOnly = { ...granted, accessibility: "missing", inputMonitoring: "granted" } as const;
    wire = helperWire(cancel.promise, undefined, guideOnly, { permissionsAfter: "unsupported" });
    child.stdio[3] = wire.socket;
    server.getConfig.mockImplementation(
      async () => ({ ok: true, value: { ...config, mode: "guide" } }) as const,
    );
    server.startSession.mockImplementation(
      async (mode?: LiveAgentMode) =>
        ({ ok: true, value: { ...grant, mode: mode ?? "guide" } }) as const,
    );
    try {
      const sessions = await started();
      expect(await sessions.permissionAction("accessibility", "request")).toEqual({
        ok: false,
        error: "bad_request",
      });
    } finally {
      server.getConfig.mockImplementation(async () => ({ ok: true, value: config }) as const);
      server.startSession.mockImplementation(
        async () => ({ ok: true, value: grant as LiveAgentGrant }) as const,
      );
      cancel.resolve();
    }
  });

  it("widens to Act as soon as a permission granted from Settings allows it (M-06)", async () => {
    const guideOnly = { ...granted, accessibility: "missing", inputMonitoring: "granted" } as const;
    wire = helperWire(cancel.promise, undefined, guideOnly, { permissionsAfter: granted });
    child.stdio[3] = wire.socket;
    server.getConfig.mockImplementation(
      async () => ({ ok: true, value: { ...config, mode: "guide" } }) as const,
    );
    server.startSession.mockImplementation(
      async (mode?: LiveAgentMode) =>
        ({ ok: true, value: { ...grant, mode: mode ?? "guide" } }) as const,
    );
    try {
      const sessions = await started();
      wire.socket.push(encodeHelperMessage({ event: "mode", mode: "act" })!);
      await flush();
      expect(server.startSession).toHaveBeenCalledTimes(1);
      const answer = await sessions.permissionAction("accessibility", "request");
      expect(answer).toMatchObject({ ok: true });
      await vi.waitFor(() =>
        expect(server.startSession).toHaveBeenLastCalledWith(
          "act",
          expect.anything(),
          grant.session,
        ),
      );
    } finally {
      server.getConfig.mockImplementation(async () => ({ ok: true, value: config }) as const);
      server.startSession.mockImplementation(
        async () => ({ ok: true, value: grant as LiveAgentGrant }) as const,
      );
      cancel.resolve();
    }
  });

  it("waits for a settings probe to give back the gate instead of refusing a start (M-06)", async () => {
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
    const sessions = new LiveAgentSessions({
      host: mac,
      server: server as never,
      notify,
      record: () => undefined,
    });
    const probe = sessions.permissions();
    await flush();
    expect(wire.ops()).toContain("hello");
    let answer: unknown;
    void sessions.start().then((value) => (answer = value));
    await flush();
    // Before the fix this was an immediate "gate_busy".
    expect(answer).toBeUndefined();
    // The probe's helper lets go and exits; the start then gets the gate.
    const next = helperWire(cancel.promise);
    const stdin = Object.assign(new NodeEvents.EventEmitter(), { end: vi.fn() });
    const second = Object.assign(new NodeEvents.EventEmitter(), {
      pid: 12346,
      kill: vi.fn(),
      exitCode: null,
      signalCode: null,
      stdin,
      stdio: [stdin, null, null, next.socket],
    });
    spawn.mockReturnValue(second);
    cancel.resolve();
    await flush();
    child.emit("close", 0);
    await expect(probe).resolves.toMatchObject({ ok: true });
    await vi.waitFor(() => expect(answer).toEqual({ ok: true, value: { state: "started" } }));
    sessions.stop();
    await flush();
    second.emit("close", 0);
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
