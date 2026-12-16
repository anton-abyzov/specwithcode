// @effect-diagnostics nodeBuiltinImport:off -- The helper's fd 3 is a Node duplex socket.
import * as NodeEvents from "node:events";
import * as NodeFSP from "node:fs/promises";
import * as NodeOS from "node:os";
import * as NodePath from "node:path";
import * as NodeStream from "node:stream";

import { LIVE_AGENT_MAX_RECORD_BYTES } from "@specweave-studio/shared/liveAgent/limits";
import {
  LIVE_AGENT_CONSENT_VERSION,
  LIVE_AGENT_PROTOCOL_VERSION,
  encodeHelperMessage,
  parseHelperRequest,
  type HelperEvent,
  type HelperReply,
  type HelperReplyOp,
  type HelperRequest,
  type LiveAgentConfig,
  type LiveAgentConfigPatch,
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
const {
  GUIDE_WAIT_MS,
  HANDOFF_POLL_MS,
  LiveAgentLoop,
  NO_FRAME_RETRY_MS,
  UNSURE_TEXT,
  PERSI_CHOSEN_TEXT,
  WITHHELD_TEXT,
} = await import("./liveAgentLoop.ts");
const { makeLiveAgentSettingsBridge } = await import("./liveAgentSettingsBridge.ts");
const { makeLiveAgentShortcut, shortcutAfter } = await import("./liveAgentShortcut.ts");
const { makeGlobalShortcutRegistry } = await import("../quickEntry/GlobalShortcutRegistry.ts");
const { askHeldRelease } = await import("../window/heldInputWarning.ts");
const {
  LiveAgentSessions,
  installedMacApp,
  RELEASE_FAILED,
  SETTINGS_CHANGED,
  START_NO_PERMISSION,
} = await import("./LiveAgentSession.ts");
type HelperRequestBody = import("./LiveAgentPipe.ts").HelperRequestBody;
type LoopGrants = import("./liveAgentLoop.ts").LoopGrants;
type LoopServer = import("./liveAgentLoop.ts").LoopServer;
type TimingRow = import("./liveAgentLoop.ts").TimingRow;
type TurnResult = import("./LiveAgentServer.ts").TurnResult;

const flush = () => new Promise<void>((resolve) => setImmediate(resolve));

/** Test cleanup only: the record a test left is acknowledged as the prompt would. */
const clearHeld = () => {
  const shown = liveControlGate.heldWarning();
  if (shown) liveControlGate.acknowledgeHeldWarning(shown);
};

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
  controlsComplete: true,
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

  it("lets no start path lift the held-input record, only its acknowledgement (round 3 review, H3)", async () => {
    const { openCallDisplay, openLiveControl } = await import("../window/LiveControl.ts");
    expect(liveControlGate.begin("agent")).toBe(true);
    liveControlGate.end(["key:55"]);
    const shown = liveControlGate.heldWarning()!;
    const host = {
      platform: "darwin",
      isPackaged: true,
      resourcesPath: "/R",
      rootDir: "/d",
    } as const;
    try {
      // A project call, Live Control, a remote controller and computer use all read and refuse.
      const closed = vi.fn();
      await openCallDisplay(host, {
        signal: new AbortController().signal,
        attach: () => undefined,
        closed,
      });
      expect(closed).toHaveBeenCalledOnce();
      const told = vi.fn();
      await openLiveControl(host, told);
      await openLiveControl(host, told);
      expect(told).toHaveBeenCalledWith(HELD_WARNING);
      expect(liveControlGate.reserveController()).toBeNull();
      await expect(liveControlGate.withAgent(async () => true)).rejects.toThrow(HELD_WARNING);
      expect(liveControlGate.begin("display")).toBe(false);
      await flush();
      expect(liveControlGate.heldWarning()).toBe(shown);
      expect(spawn).not.toHaveBeenCalled();
      // Only the shown record lifts it: an equal-looking copy does not.
      expect(liveControlGate.acknowledgeHeldWarning({ held: ["key:55"] })).toBe(false);
      expect(liveControlGate.heldWarning()).toBe(shown);
    } finally {
      clearHeld();
    }
    expect(liveControlGate.releasePending).toBeNull();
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

  const keyAct = {
    op: "act",
    obs: "o1",
    command: { verb: "press", keys: ["cmd", "a"] },
    dryRun: false,
  } as const;

  it.each(["stopped", "unknown_effect", "done"] as const)(
    "retains input ownership after an early %s until cancellation drains",
    async (outcome) => {
      const r = pipeRig();
      const act = r.pipe.request(keyAct);
      const cancel = r.pipe.request({ op: "cancel", generation: 2 }).catch(() => "closed");
      r.socket.push(encodeHelperMessage({ id: 1, op: "act", outcome, t: 20 })!);
      await act;
      expect(r.pipe.actOpen).toBe(true);
      r.socket.emit("end");
      await cancel;
      expect(r.actOpen).toEqual([true]);
    },
  );

  it("applies a release only to input sent before that cancellation", async () => {
    const r = pipeRig();
    const first = r.pipe.request(keyAct);
    const cancel = r.pipe.request({ op: "cancel", generation: 2 });
    const next = r.pipe.request(keyAct);
    r.socket.push(encodeHelperMessage({ id: 1, op: "act", outcome: "stopped", t: 20 })!);
    r.socket.push(encodeHelperMessage({ id: 2, op: "cancel", stopped: true, released: true })!);
    await Promise.all([first, cancel]);
    expect(r.pipe.actOpen).toBe(true);
    r.socket.push(encodeHelperMessage({ id: 3, op: "act", outcome: "done", t: 30 })!);
    await next;
    expect(r.pipe.actOpen).toBe(false);
    const dry = r.pipe.request({ ...keyAct, dryRun: true }).catch(() => "closed");
    const idle = r.pipe.request({ op: "cancel", generation: 3 }).catch(() => "closed");
    r.socket.emit("end");
    await Promise.all([dry, idle]);
    expect(r.actOpen).toEqual([false]);
  });

  it("does not accept another act after the helper's terminal release", async () => {
    const r = pipeRig();
    r.socket.push(encodeHelperMessage({ event: "stop", reason: "escape", released: true })!);
    await flush();
    await expect(r.pipe.request(keyAct)).rejects.toBeInstanceOf(PipeClosedError);
    expect(r.written).toHaveLength(0);
    r.pipe.close();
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
  act: (body) => ({
    outcome: "done",
    t: 20,
    ...(body.op === "act" && body.command.verb === "focusElement" ? { focusedTarget: true } : {}),
  }),
  waitChange: () => ({ changed: true, atTarget: true, t: 30 }),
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
    installedApp?: (name: string) => Promise<boolean>;
  } = {},
) {
  const clock = { now: 1_000 };
  const sent: HelperRequestBody[] = [];
  const states: LiveAgentState[] = [];
  const labels: string[] = [];
  const rows: TimingRow[] = [];
  /** One row per real act (M4), kept apart from the request rows most checks count. */
  const actRows: TimingRow[] = [];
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
          if (body.label) labels.push(body.label);
          return true;
        },
      },
      server,
      ...(options.installedApp ? { installedApp: options.installedApp } : {}),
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
      record: (row) => (row.scope === "act" ? actRows : rows).push(row),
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
    labels,
    rows,
    actRows,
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
  it.each([true, false])(
    "waits for release before observing for a replacement command (released %s)",
    async (released) => {
      const pending = Promise.withResolvers<object>();
      const drain = Promise.withResolvers<object>();
      let starts = 0;
      const r = loopRig("act", {
        answers: {
          act: () => (++starts === 1 ? pending.promise : { outcome: "done", t: 20 }),
          cancel: () => drain.promise,
        },
      });
      r.typed("scroll down");
      await flush();
      expect(starts).toBe(1);
      const before = r.count("observe");
      r.typed("scroll up");
      pending.resolve({ outcome: "unknown_effect", t: 17 });
      await flush();
      expect(r.count("cancel")).toBe(1);
      expect(r.count("observe")).toBe(before);
      drain.resolve({ stopped: true, released });
      await flush();
      expect(starts).toBe(released ? 2 : 1);
      expect(r.turnRequests).toHaveLength(0);
      r.loop.close();
    },
  );

  it("passes a rejected OpenAI key through as its own word", async () => {
    const answer = (status: number, body: unknown) =>
      new LiveAgentServer({
        place: async () => ({ httpBaseUrl: new URL("http://127.0.0.1:3773"), proof: "test-proof" }),
        token: async () => "test-token",
        fetch: async () =>
          new Response(JSON.stringify(body), {
            status,
            headers: { "content-type": "application/json" },
          }),
      }).visionModels(1);
    expect(await answer(409, { error: "key_rejected" })).toEqual({
      ok: false,
      error: "key_rejected",
    });
    // Anything outside the fixed words still reads as unavailable.
    expect(await answer(409, { error: "Incorrect API key provided" })).toEqual({
      ok: false,
      error: "unavailable",
    });
  });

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
        return `${parsed.hostname}${parsed.pathname}${parsed.search}`;
      }),
    ).toEqual(
      Array(4).fill(
        `127.0.0.1/api/desktop/live-agent/status?session=${grant.session}&mode=${grant.mode}`,
      ),
    );
    expect(r.ops()).toEqual(["observe", "fly", "act", "waitChange"]);
    expect(r.sent[2]).toMatchObject({ op: "act", obs: "obs-1", dryRun: false });
    expect(r.rows[0]).toMatchObject({ kind: "instant", outcome: "done", verbs: ["scroll"] });
  });

  it("continues a planned scroll locally eight seconds later on the same screen", async () => {
    const r = loopRig("act", {
      answers: { observe: () => frameBody({ window: { id: 21, title: "Results" } }) },
      turns: [stream("scroll 100 200 0 300\ndone\n")],
    });
    r.typed("scroll down through these search results");
    await vi.waitFor(() => expect(r.rows).toHaveLength(1));
    r.advance(8000);
    const words = { utterance: 1, revision: 1, text: "Okay, okay, a bit more." };
    r.loop.handle({ event: "partial", ...words });
    r.advance(400);
    await flush();
    expect(r.count("act")).toBe(1);
    r.loop.handle({ event: "final", ...words });
    await vi.waitFor(() => expect(r.rows).toHaveLength(2));
    expect(r.server.turn).toHaveBeenCalledTimes(1);
    expect(r.sent.findLast((s) => s.op === "act")).toMatchObject({
      command: { verb: "scroll", dy: 150 },
    });
  });

  it("asks locally for stale, missing, unproven and cross-window repeats", async () => {
    for (const scenario of ["expired", "unknown", "moved", "unproven", "missing"]) {
      let windowId = 1;
      const r = loopRig("act", {
        answers: {
          observe: () =>
            frameBody({
              window: scenario === "unknown" ? null : { id: windowId, title: "Results" },
            }),
          waitChange: () => ({ changed: scenario !== "unproven", t: 30 }),
        },
        turns: [stream("scroll 1 2 0 300\ndone\n")],
      });
      const previous = scenario === "missing" ? 0 : 1;
      if (previous) {
        r.typed("scroll down");
        await vi.waitFor(() => expect(r.rows).toHaveLength(1));
      }
      if (scenario === "moved") windowId++;
      if (scenario === "expired") r.advance(16_000);
      r.typed("again");
      await vi.waitFor(() => expect(r.rows).toHaveLength(previous + 1));
      expect(r.rows.at(-1)?.outcome, scenario).toBe("asked");
      expect(r.count("act"), scenario).toBe(previous);
      expect(r.server.turn, scenario).not.toHaveBeenCalled();
    }
  });

  it("honors a direct final even when the partial had terminal punctuation", async () => {
    const r = loopRig("act", { turns: [stream("press #2\ndone\n")] });
    r.loop.handle({ event: "partial", utterance: 1, revision: 1, text: "click the Search!" });
    r.advance(400);
    await flush();
    expect(r.sent).toHaveLength(0);
    r.loop.handle({ event: "final", utterance: 1, revision: 2, text: "click the Search" });
    await vi.waitFor(() => expect(r.rows).toHaveLength(1));
    expect(r.sent.filter((s) => s.op === "act")).toMatchObject([
      { command: { verb: "pressElement", n: 1 } },
    ]);
    expect(r.server.turn).not.toHaveBeenCalled();
  });

  it("recognizes user apps, mixed case and Finder without matching other system agents", async () => {
    const home = await NodeFSP.mkdtemp(NodePath.join(NodeOS.tmpdir(), "hands-apps-"));
    try {
      const apps = NodePath.join(home, "Applications");
      const core = NodePath.join(home, "CoreServices");
      const find = (name: string) => installedMacApp(name, home, [], core);
      for (const [dir, name] of [
        [apps, "Paper"],
        [core, "Finder"],
        [core, "Dock"],
      ] as const) {
        const contents = NodePath.join(dir, name + ".app", "Contents");
        await NodeFSP.mkdir(contents, { recursive: true });
        await NodeFSP.writeFile(NodePath.join(contents, "Info.plist"), "");
      }
      await NodeFSP.mkdir(NodePath.join(apps, "Incomplete.app"));
      // Directory links may be installed applications too.
      await NodeFSP.symlink(
        NodePath.join(apps, "Paper.app"),
        NodePath.join(apps, "Sketch.app"),
        "junction",
      );
      for (const name of ["paper", "PAPER.app", "Sketch", "finder"])
        expect(await find(name)).toBe(true);
      for (const name of ["Dock", "Incomplete", "Pap", "dark mode", "../CoreServices/Dock"]) {
        expect(await find(name)).toBe(false);
      }
      const r = loopRig("act", { installedApp: find });
      r.typed("Switch to Finder");
      await vi.waitFor(() => expect(r.rows).toHaveLength(1));
      expect(r.sent.find((s) => s.op === "act")).toMatchObject({
        command: { verb: "open", name: "Finder" },
      });
      expect(r.server.turn).not.toHaveBeenCalled();
    } finally {
      await NodeFSP.rm(home, { recursive: true, force: true });
    }
  });

  it("only treats a switch as an app request after local resolution", async () => {
    const installedApp = async (name: string) => name === "Notes";
    const r = loopRig("act", { installedApp });
    r.typed("Bring up Notes");
    await vi.waitFor(() => expect(r.rows).toHaveLength(1));
    expect(r.sent.find((s) => s.op === "act")).toMatchObject({
      command: { verb: "open", name: "Notes" },
    });
    expect(r.server.turn).not.toHaveBeenCalled();
    for (const mode of ["guide", "act"] as const) {
      const other = loopRig(mode, { installedApp, turns: [stream('done "OK"\n')] });
      other.typed("Switch to dark mode");
      await vi.waitFor(() => expect(other.turnRequests).toHaveLength(1));
      expect(other.count("act")).toBe(0);
    }
  });
  it("explains a stale window without replaying the layout", async () => {
    const r = loopRig("act", { answers: { act: () => ({ outcome: "stale_target", t: 30 }) } });
    r.typed("Snap left");
    await vi.waitFor(() => expect(r.rows).toHaveLength(1));
    expect(r.sent.find((s) => s.op === "say")).toMatchObject({
      text: expect.stringContaining("window changed"),
    });
    expect(r.count("act")).toBe(1);
    expect(r.server.turn).not.toHaveBeenCalled();
  });

  it("waits for the final pair and uses verified frame readback instead of pixels", async () => {
    const r = loopRig("act");
    for (const [revision, text] of [
      "Put Safari and Notes",
      "Put Safari and Notes side by side",
    ].entries()) {
      r.loop.handle({ event: "partial", utterance: 1, revision: revision + 1, text });
      r.advance(400);
      await flush();
      expect(r.sent).toHaveLength(0);
    }
    r.loop.handle({
      event: "final",
      utterance: 1,
      revision: 3,
      text: "Put Safari and Notes side by side",
    });
    await vi.waitFor(() => expect(r.rows).toHaveLength(1));
    expect(r.sent.filter((s) => s.op === "act")).toMatchObject([
      { command: { verb: "arrange", layout: "pair", apps: ["Safari", "Notes"] }, dryRun: false },
    ]);
    expect(r.rows[0]?.outcome).toBe("done");
    expect(r.count("waitChange")).toBe(0);
    expect(r.server.turn).not.toHaveBeenCalled();
  });
  it("keeps layout out of Guide and only describes it in Dry run", async () => {
    for (const mode of ["guide", "dry-run"] as const) {
      const r = loopRig(mode);
      r.typed("Put this window on the right");
      await vi.waitFor(() => expect(r.rows).toHaveLength(1));
      expect(r.rows[0]?.outcome).toBe(mode === "guide" ? "refused" : "simulated");
      expect(r.sent.some((s) => s.op === "act" && !s.dryRun)).toBe(false);
      expect(r.server.turn).not.toHaveBeenCalled();
    }
  });
  it("never repeats an unverified partial split", async () => {
    const r = loopRig("act", {
      answers: { act: () => ({ outcome: "unknown_effect", t: 30, reason: "layout_unverified" }) },
    });
    r.typed("Split Safari and Notes 50/50");
    await vi.waitFor(() => expect(r.rows).toHaveLength(1));
    expect(r.count("act")).toBe(1);
    expect(r.rows[0]?.outcome).toBe("unverified");
    expect(r.server.turn).not.toHaveBeenCalled();
  });
  it("points to a unique control without pressing it or calling a model", async () => {
    for (const mode of ["act", "guide"] as const) {
      const r = loopRig(mode);
      r.typed("Find the Search button");
      await vi.waitFor(() => expect(r.rows).toHaveLength(1));
      expect(r.count("ink")).toBe(1);
      expect(r.rows[0]?.outcome).toBe("done");
      expect(r.count("act")).toBe(0);
      expect(r.server.turn).not.toHaveBeenCalled();
    }
  });
  it("never claims a named control was shown when the overlay refused the pointer", async () => {
    for (const mode of ["act", "guide"] as const) {
      const r = loopRig(mode, { answers: { ink: () => ({ drawn: false, t: 25 }) } });
      r.typed("Find the Search button");
      await vi.waitFor(() => expect(r.rows).toHaveLength(1));
      expect(r.rows[0]?.outcome).toBe("unverified");
      expect(r.count("say")).toBe(1);
      expect(r.count("act")).toBe(0);
      expect(r.server.turn).not.toHaveBeenCalled();
    }
  });

  it("waits for final speech, then activates a unique named control locally exactly once", async () => {
    const r = loopRig("act");
    const phrase = { utterance: 1, revision: 1, text: "Click the Search button." };
    r.loop.handle({ event: "partial", ...phrase });
    r.advance(400);
    await flush();
    expect(r.sent).toHaveLength(0);
    r.loop.handle({ event: "final", ...phrase });
    r.loop.handle({ event: "final", ...phrase });
    await vi.waitFor(() => expect(r.rows).toHaveLength(1));
    expect(r.sent.filter((s) => s.op === "act")).toMatchObject([
      { command: { verb: "pressElement", n: 1 }, dryRun: false },
    ]);
    expect(r.count("confirm")).toBe(0);
    expect(r.server.turn).not.toHaveBeenCalled();
    expect(r.server.decide).not.toHaveBeenCalled();
  });

  it("never infers uniqueness from a truncated or unverified control list", async () => {
    for (const count of [1, 150]) {
      const elements = Array.from({ length: count }, (_, index) => ({
        ...frameBody().elements[0]!,
        n: index + 1,
        name: index ? "Other" : "Edit",
      }));
      const r = loopRig("act", {
        answers: { observe: () => frameBody({ elements, controlsComplete: false }) },
        turns: [stream("done\n")],
      });
      r.typed("click Edit");
      await vi.waitFor(() => expect(r.rows).toHaveLength(1));
      // Nothing is pressed by name; the planner looks instead of handing it back to the person.
      expect(r.server.turn).toHaveBeenCalledTimes(1);
      expect(r.sent.filter((x) => x.op === "say")).toEqual([]);
      expect(r.count("act")).toBe(0);
    }
  });
  it("falls through to vision for a descriptive target absent from a partial control list", async () => {
    const r = loopRig("act", {
      answers: { observe: () => frameBody({ controlsComplete: false }) },
      turns: [stream("click 600 600\ndone\n")],
    });
    r.typed("click the blue gear icon");
    await vi.waitFor(() => expect(r.rows).toHaveLength(1));
    expect(r.turnRequests).toHaveLength(1);
    expect(r.count("act")).toBe(1);
  });

  it("never guesses between duplicate control names or treats a name as approval", async () => {
    const control = frameBody().elements[0]!;
    const r = loopRig("act", {
      answers: {
        observe: () =>
          frameBody({
            elements: [control, { ...control, n: 2 }, { ...control, n: 3, name: "Send", x: 30 }],
          }),
        confirm: () => ({ answer: "cancel" }),
      },
      turns: [stream("done\n")],
    });
    r.typed("click Search");
    await vi.waitFor(() => expect(r.rows).toHaveLength(1));
    // Two controls of one name: the planner looks, nothing is pressed by name.
    expect(r.server.turn).toHaveBeenCalledTimes(1);
    expect(r.count("act")).toBe(0);
    r.typed("click Send");
    await vi.waitFor(() => expect(r.rows).toHaveLength(2));
    expect(r.count("confirm")).toBe(1);
    expect(r.count("act")).toBe(0);
    expect(r.server.turn).toHaveBeenCalledTimes(1);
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

  it("discards the view before Finish, even when the final words are unchanged", async () => {
    const r = loopRig("act", {
      turns: [stream("point 10 20\nclick 10 20\n"), stream("scroll 100 200 0 300\ndone\n")],
    });
    const text = "find the email from Anna";
    r.loop.handle({ event: "partial", utterance: 1, revision: 1, text });
    r.advance(360);
    await vi.waitFor(() => expect(r.count("ink")).toBe(1));
    r.loop.handle({ event: "finishDictation", utterance: 1 });
    await flush();
    expect(r.count("act")).toBe(0);
    expect(r.rows).toHaveLength(0);
    r.loop.handle({ event: "final", utterance: 1, revision: 2, text });
    await vi.waitFor(() => expect(r.rows).toHaveLength(1));
    expect(r.turnRequests.map((request) => request.speculative)).toEqual([true, false]);
    expect(r.sent.filter((s) => s.op === "act")).toMatchObject([{ command: { verb: "scroll" } }]);
    expect(r.rows[0]?.outcome).toBe("done");
  });

  it("lets the planner look when focus is on another display, and never types there", async () => {
    const answers = {
      observe: () =>
        frameBody({ focusOnOtherDisplay: true, elements: [], window: null, focused: null }),
    };
    for (const text of ["scroll down", "press command q", "find the email from Anna"]) {
      const r = loopRig("act", { answers, turns: [stream("press cmd+q\n")] });
      r.typed(text);
      await vi.waitFor(() => expect(r.rows).toHaveLength(1));
      // Never "click the window you want": the planner gets the screen this display shows.
      expect(r.sent.filter((body) => body.op === "say").map((body) => body.text)).not.toContain(
        expect.stringContaining("this display"),
      );
      expect(r.server.turn, text).toHaveBeenCalled();
      // Keys would land in a window this screenshot does not show: refused, nothing posted.
      expect(r.count("act") + r.count("confirm")).toBe(0);
      expect(r.turnRequests[1]?.feedback).toContain("another display");
    }
    const launch = loopRig("act", { answers });
    launch.typed("open Safari");
    await vi.waitFor(() => expect(launch.count("act")).toBe(1));
    expect(launch.server.turn).not.toHaveBeenCalled();
  });
  it("requires physical approval for a local quit chord even with no model", async () => {
    const r = loopRig("act", { answers: { confirm: () => ({ answer: "cancel" }) } });
    r.typed("press command q");
    await vi.waitFor(() => expect(r.rows).toHaveLength(1));
    expect(r.count("confirm")).toBe(1);
    expect(r.count("act")).toBe(0);
    expect(r.server.turn).not.toHaveBeenCalled();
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
    // Initial view, anonymous click focus check, then the post-effect look.
    expect(r.count("observe")).toBe(3);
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
        waitChange: () => {
          box.clock!.now += 15;
          return { changed: true, t: 515 };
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
    const box: { r: ReturnType<typeof loopRig> | null } = { r: null };
    // Ready until the pointer flew: a hold that lands during the flight stops the act.
    const status = vi.fn(async () => ({
      ok: true as const,
      value: { ready: box.r!.count("fly") === 0, session: grant.session } as LiveAgentStatus,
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
    box.r = r;
    r.typed("click the first result");
    await vi.waitFor(() => expect(r.rows).toHaveLength(1));
    expect(r.count("fly")).toBe(1);
    expect(r.count("act")).toBe(0);
    expect(r.lost).toHaveBeenCalledTimes(1);
    expect(r.rows[0]).toMatchObject({ outcome: "stopped" });
  });

  it("asks the service before every capture and every act, with no cached answer (round 3 review, H5)", async () => {
    const answers: boolean[] = [];
    let ready = true;
    const status = vi.fn(async (_signal?: AbortSignal, _about?: unknown) => {
      answers.push(ready);
      return { ok: true as const, value: { ready, session: grant.session } as LiveAgentStatus };
    });
    const keeper = new GrantKeeper(
      { status },
      () => 1_000,
      () => 0,
    );
    keeper.set(grant);
    // A grant set a moment ago is still asked about: a hold one second after a good answer
    // stops the very next capture.
    expect(await keeper.check()).toBe(true);
    ready = false;
    expect(await keeper.check()).toBe(false);
    expect(answers).toEqual([true, false]);
    // Each read asks about this session in this mode, so the service runs its full check.
    expect(status).toHaveBeenCalledWith(undefined, { session: grant.session, mode: grant.mode });
    // A status call that fails is not an answer: the grant is lost, never assumed fine.
    const failing = new GrantKeeper(
      { status: vi.fn(async () => Promise.reject(new Error("down"))) },
      () => 1_000,
      () => 0,
    );
    failing.set(grant);
    expect(await failing.check()).toBe(false);

    // In the loop: the first look and the act each asked; the hold after the look stops the act
    // before the extra focus read, the flight and the act.
    const calls: string[] = [];
    let open = true;
    const r = loopRig("act", {
      grants: () => ({
        get grant() {
          return grant;
        },
        check: async () => {
          calls.push("check");
          const answer = open;
          open = false;
          return answer;
        },
      }),
      turns: [stream("click 10 20\n")],
    });
    r.typed("click the first result");
    await vi.waitFor(() => expect(r.rows).toHaveLength(1));
    expect(r.count("observe")).toBe(1);
    expect(r.count("fly") + r.count("act")).toBe(0);
    expect(calls.length).toBe(2);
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
    let focusedButton = false;
    const r = loopRig("act", {
      answers: {
        act: () => {
          focusedButton = true;
          return { outcome: "done", focusedTarget: true, t: 20 };
        },
        observe: () =>
          frameBody({
            focused: focusedButton
              ? { role: "AXButton", name: "", isTextField: false, isSecure: false }
              : {
                  role: "AXTextField",
                  name: "Address and search bar",
                  isTextField: true,
                  isSecure: false,
                },
            // An unnamed button: Return on it could press anything, so it asks.
            elements: [{ n: 5, role: "AXButton", name: "", x: 600, y: 600, w: 80, h: 30 }],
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

  it.each([
    ["click 315 120", null],
    ["press #2", null],
    ["click 315 120", textFocus("Search", "AXSearchField")],
    ["press #2", textFocus("Search", "AXSearchField")],
  ] as const)(
    "keeps an anonymous %s in a web composer behind confirmation after %j",
    async (line, initial) => {
      for (const next of ["Message", null, "", "Search"]) {
        let n = 0;
        const r = loopRig("act", {
          answers: {
            observe: () =>
              frameBody({
                window: { id: 1, title: "Web chat" },
                focused:
                  ++n === 1
                    ? initial
                    : next !== null
                      ? textFocus(next, next === "Search" ? "AXSearchField" : "AXTextArea")
                      : null,
                elements: [
                  { n: 1, name: "Message", role: "AXTextArea", x: 100, y: 100, w: 180, h: 60 },
                  { n: 2, name: "", role: "AXButton", x: 300, y: 100, w: 50, h: 50 },
                ],
              }),
          },
          turns: [stream("click 110 110\n" + line + "\ndone\n")],
        });
        r.typed("select the draft and click the arrow");
        await vi.waitFor(() => expect(r.rows).toHaveLength(1));
        expect(confirmedVerbs(r)).toEqual([
          "click",
          ...(next === "Search" ? [] : ["confirm"]),
          line.startsWith("press") ? "pressElement" : "click",
        ]);
      }
    },
  );

  it("keeps a composer in view across an intervening click on the canvas", async () => {
    let n = 0;
    const r = loopRig("act", {
      answers: {
        observe: () =>
          frameBody({
            focused: ++n === 1 ? textFocus("Search", "AXSearchField") : null,
            elements: [
              { n: 1, name: "Message", role: "AXTextArea", x: 100, y: 100, w: 180, h: 60 },
              { n: 2, name: "", role: "AXButton", x: 300, y: 100, w: 50, h: 50 },
            ],
          }),
      },
      turns: [stream("click 110 110\nclick 600 300\npress #2\ndone\n")],
    });
    r.typed("select the draft and click the arrow");
    await vi.waitFor(() => expect(r.rows).toHaveLength(1));
    expect(confirmedVerbs(r).slice(-2)).toEqual(["confirm", "pressElement"]);
  });

  it("asks again before submitting a code even on a new request", async () => {
    const r = loopRig("act", {
      answers: { observe: () => frameBody({ focused: textFocus("Two-factor code") }) },
    });
    r.typed("type 123456");
    await vi.waitFor(() => expect(r.rows).toHaveLength(1));
    r.typed("press return");
    await vi.waitFor(() => expect(r.rows).toHaveLength(2));
    expect(confirmedVerbs(r)).toEqual(["confirm", "type", "confirm", "press"]);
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

  it("counts a Guide click during speech on the original step and on repeat", async () => {
    const r = loopRig("guide", {
      answers: {
        ink: () => ({ drawn: true, t: 40 }),
        say: () => ({ spoken: true, t: 55 }),
        waitChange: (body) =>
          body.op === "waitChange" && body.after < 48
            ? { changed: true, clickedTarget: true, atTarget: true, t: 48 }
            : { changed: false, t: 60 },
      },
      turns: [stream('point 10 20\nsay "Click here."\n'), stream("done\n"), stream("done\n")],
    });
    r.typed("show me how to search");
    await vi.waitFor(() => expect(r.rows).toHaveLength(1));
    r.typed("Repeat.");
    await vi.waitFor(() => expect(r.rows).toHaveLength(2));
    expect(r.sent.filter((body) => body.op === "waitChange")).toMatchObject([
      { after: 40 },
      { after: 40 },
    ]);
    expect(r.rows.map((row) => row.outcome)).toEqual(["done", "done"]);
  });

  it.each([
    ["spoken only", "", false],
    ["failed mark", "point 10 20\n", false],
    ["cleared mark", "point 10 20\nclear\n", true],
  ] as const)("starts a Guide wait after speech with no mark (%s)", async (_, lines, drawn) => {
    const r = loopRig("guide", {
      answers: {
        ink: () => ({ drawn, t: 40 }),
        say: () => ({ spoken: true, t: 55 }),
        waitChange: () => ({ changed: false, t: 60 }),
      },
      turns: [stream(lines + 'say "Click the search field."\n')],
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
    // The request names a deletion, so a score may ask about any step of it.
    r.typed("delete the old newsletters");
    await vi.waitFor(() => expect(r.rows).toHaveLength(1));
    expect(r.sent.find((body) => body.op === "confirm")).toMatchObject({
      text: "Press \u201cArchive\u201d in Safari",
      action: { verb: "pressElement", n: 4 },
    });
    // The pill was up 9 s on an 8 s countdown: expired, so nothing posted.
    expect(r.count("act")).toBe(0);
    expect(r.rows[0]).toMatchObject({ outcome: "stopped" });
  });

  it("counts a high score on a named browser control, but a silent check adds no pill", async () => {
    const run = (score: number | null) =>
      rig("act", {
        grants: () => ({ grant: { ...grant, decider: "planner" }, check: async () => true }),
        server: (base) => ({
          ...base,
          decide: vi.fn(async (request) =>
            score === null ? null : { command: request.command, score },
          ),
        }),
        answers: {
          observe: () =>
            frameBody({
              elements: [{ n: 4, role: "AXButton", name: "Supprimer", x: 0, y: 0, w: 9, h: 9 }],
            }),
          confirm: () => ({ answer: "cancel" }),
        },
        turns: [stream("press #4\n"), stream("done\n")],
      });
    const risky = run(1);
    risky.typed("tidy up this list");
    await vi.waitFor(() => expect(risky.rows).toHaveLength(1));
    expect(risky.sent.find((body) => body.op === "confirm")).toMatchObject({
      action: { verb: "pressElement", n: 4 },
    });
    expect(risky.count("act")).toBe(0);
    const silent = run(null);
    silent.typed("tidy up this list");
    await vi.waitFor(() => expect(silent.rows).toHaveLength(1));
    expect(silent.count("confirm")).toBe(0);
    expect(silent.count("act")).toBe(1);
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
    // The request names a deletion, so a score may ask about any step of it.
    r.typed("delete the old newsletters");
    await vi.waitFor(() => expect(r.rows).toHaveLength(1));
    expect(r.server.decide).toHaveBeenCalledTimes(1);
    expect(r.sent.find((body) => body.op === "confirm")).toMatchObject({
      action: { verb: "pressElement", n: 4 },
    });
    expect(r.count("act")).toBe(0);
  });

  it("never lets a low score, or a missing one, stop a routine step", async () => {
    // A high score does count here: see "counts a high score on a named browser control".
    for (const score of [0.3, null]) {
      const r = rig("act", {
        grants: () => ({ grant: { ...grant, decider: "planner" }, check: async () => true }),
        server: (base) => ({
          ...base,
          decide: vi.fn(async (request) =>
            score === null ? null : { command: request.command, score },
          ),
        }),
        answers: {
          observe: () =>
            frameBody({
              elements: [{ n: 4, role: "AXButton", name: "Archive", x: 0, y: 0, w: 9, h: 9 }],
            }),
        },
        turns: [stream("press #4\n"), stream("done\n")],
      });
      r.typed("tidy my inbox");
      await vi.waitFor(() => expect(r.rows).toHaveLength(1));
      // A named control of no kept kind, in a browser, for a request that names none.
      expect(r.count("confirm")).toBe(0);
      expect(r.count("act")).toBe(1);
    }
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

  it("asks risk checks one at a time, so the service's single check lane never refuses one (H7)", async () => {
    let inFlight = 0;
    let most = 0;
    const decide = vi.fn(async (request: { command: string }) => {
      most = Math.max(most, ++inFlight);
      // Stays in flight for a few turns of the queue, long enough for a second call to overlap.
      for (let tick = 0; tick < 20; tick++) await Promise.resolve();
      inFlight--;
      return { command: request.command, score: 0.1 };
    });
    const r = loopRig("act", {
      grants: () => ({ grant: { ...grant, decider: "planner" }, check: async () => true }),
      server: (base) => ({ ...base, decide }),
      answers: {
        observe: () =>
          frameBody({
            elements: [
              { n: 4, role: "AXButton", name: "Archive", x: 0, y: 0, w: 9, h: 9 },
              { n: 5, role: "AXButton", name: "Flag", x: 20, y: 0, w: 9, h: 9 },
            ],
          }),
      },
      turns: [stream("press #4\npress #5\ndone\n")],
    });
    r.typed("archive and flag it");
    await vi.waitFor(() => expect(r.rows).toHaveLength(1));
    expect(decide).toHaveBeenCalledTimes(2);
    expect(most).toBe(1);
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

  it.each(["cmd+f", "cmd+l"])("binds typing to the field observed after %s", async (chord) => {
    let observations = 0;
    const r = loopRig("act", {
      answers: {
        observe: () =>
          frameBody({
            obs: `o${++observations}`,
            focused: observations <= 2 ? textFocus("Editor", "AXTextArea") : textFocus("Search"),
          }),
      },
      turns: [stream(`press ${chord}\ntype "apples"\n`)],
    });
    r.typed("find apples in this document");
    await vi.waitFor(() => expect(r.rows).toHaveLength(1));
    const acts = r.sent.filter((body) => body.op === "act");
    expect(acts).toMatchObject([
      { obs: "o2", command: { verb: "press" } },
      { obs: "o3", command: { verb: "type", text: "apples" } },
    ]);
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
    // The click uses the planned frame. obs-2 checks the unnamed click's composer context.
    expect(actObs(r)).toEqual(["obs-1", "obs-3", "obs-4"]);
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
    const checks: string[] = [];
    let allowed = true;
    const box: { r: ReturnType<typeof loopRig> | null } = { r: null };
    const r = loopRig("act", {
      grants: () => ({
        grant,
        check: async () => {
          checks.push(box.r!.ops().at(-1) ?? "start");
          return allowed;
        },
      }),
    });
    box.r = r;
    r.typed("scroll down");
    await vi.waitFor(() => expect(r.rows).toHaveLength(1));
    // The instant act asked before its look and again right after the flight, before the act.
    expect(checks[0]).toBe("start");
    expect(checks.slice(-2)).toEqual(["fly", "act"]);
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
    const check = keeper.check(undefined);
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

  it("never follows a refused or failed step with a success statement in the same request (round 3 review, H10)", async () => {
    const refusedThen = (turns: TurnScript[], refuse = (n: number) => n === 1) => {
      let acts = 0;
      return loopRig("act", {
        answers: {
          act: () =>
            refuse(++acts)
              ? { outcome: "refused", reason: "person_input", t: 20 }
              : { outcome: "done", t: 20 },
        },
        turns,
      });
    };
    // A refused click, then a turn that only says "Done!": nothing but the doubt is said.
    const spoken = refusedThen([stream("click 610 615\n"), stream('say "Done!"\n')]);
    spoken.typed("search for it");
    await vi.waitFor(() => expect(spoken.rows).toHaveLength(1));
    expect(says(spoken)).toEqual([UNSURE_TEXT]);
    expect(spoken.rows[0]).toMatchObject({ outcome: "unverified" });

    // Refused Search in one window, then Search in another window posts and changes the
    // screen: still not a success, whatever the target is called.
    let looks = 0;
    const otherWindow = loopRig("act", {
      answers: {
        observe: () => frameBody({ window: { id: ++looks > 1 ? 2 : 1, title: "W" } }),
        act: (() => {
          let acts = 0;
          return () =>
            ++acts === 1
              ? { outcome: "refused", reason: "person_input", t: 20 }
              : { outcome: "done", t: 20 };
        })(),
      },
      turns: [stream("click 610 615\n"), stream("click 612 618\n"), stream('done "Searched."\n')],
    });
    otherWindow.typed("search for it");
    await vi.waitFor(() => expect(otherWindow.rows).toHaveLength(1));
    expect(otherWindow.rows[0]).toMatchObject({ outcome: "unverified" });
    expect(says(otherWindow)).not.toContain("Searched.");

    // A refused scroll, then a different scroll that posts and changes the screen.
    const scrolls = refusedThen([
      stream("scroll 100 200 0 300\n"),
      stream("scroll 300 400 0 -300\n"),
      stream('done "Scrolled."\n'),
    ]);
    scrolls.typed("scroll the list");
    await vi.waitFor(() => expect(scrolls.rows).toHaveLength(1));
    expect(scrolls.rows[0]).toMatchObject({ outcome: "unverified" });
    expect(says(scrolls)).not.toContain("Scrolled.");

    // Even the very same click retried and seen to change the screen ends unverified: the
    // ledger keeps the refusal for the whole request.
    const same = refusedThen([
      stream("click 610 615\n"),
      stream("click 610 615\n"),
      stream('done "Searched."\n'),
    ]);
    same.typed("search for it");
    await vi.waitFor(() => expect(same.rows).toHaveLength(1));
    expect(same.rows[0]).toMatchObject({ outcome: "unverified" });
    expect(says(same)).toEqual([UNSURE_TEXT]);

    // A clean request still says its words once the change is seen.
    const clean = loopRig("act", {
      turns: [stream('click 610 615\nsay "Clicked it."\n'), stream('done "Searched."\n')],
    });
    clean.typed("search for it");
    await vi.waitFor(() => expect(clean.rows).toHaveLength(1));
    expect(clean.rows[0]).toMatchObject({ outcome: "done" });
    expect(says(clean)).toEqual(["Clicked it.", "Searched."]);
  });

  it("moves a lesson on only on evidence at the shown step's target (round 3 review, M2)", async () => {
    // Pixels changed but every fact and the pointer stayed: the step is shown again.
    const same = loopRig("guide", {
      turns: [stream('point 10 20\nsay "Click Search."\n'), stream('done "You did it."\n')],
    });
    same.typed("show me how to search");
    await vi.waitFor(() => expect(same.rows).toHaveLength(1));
    expect(same.rows[0]).toMatchObject({ kind: "guide", outcome: "asked" });
    expect(says(same)).not.toContain("You did it.");
    expect(says(same)).toContain("That doesn't look like this step yet. Here it is again.");
    expect(same.count("ink")).toBe(2);
    expect(same.turnRequests).toHaveLength(1);

    // The person was asked for Search, but focus moved to Notes: not the step, never a next one.
    let looks = 0;
    const wrong = loopRig("guide", {
      answers: {
        observe: () =>
          frameBody({ focused: ++looks > 1 ? textFocus("Notes", "AXTextArea") : null }),
      },
      turns: [stream('point #1 "Search"\nsay "Click Search."\n'), stream('done "You did it."\n')],
    });
    wrong.typed("show me how to search");
    await vi.waitFor(() => expect(wrong.rows).toHaveLength(1));
    expect(wrong.rows[0]).toMatchObject({ kind: "guide", outcome: "asked" });
    expect(says(wrong)).not.toContain("You did it.");
    expect(wrong.turnRequests).toHaveLength(1);

    // Focus on the element the step named: done.
    looks = 0;
    const focused = loopRig("guide", {
      answers: {
        observe: () =>
          frameBody({ focused: ++looks > 1 ? { ...textFocus("Search"), role: "AXButton" } : null }),
      },
      turns: [stream('point #1 "Search"\nsay "Click Search."\n'), stream('done "You did it."\n')],
    });
    focused.typed("show me how to search");
    await vi.waitFor(() => expect(focused.rows).toHaveLength(1));
    expect(focused.rows[0]).toMatchObject({ kind: "guide", outcome: "done" });
    expect(says(focused)).toContain("You did it.");

    // Without Accessibility: no elements, no focus, no window, only pixels and the pointer at
    // the mark. The person did the step, and gets the credit.
    looks = 0;
    const imageOnly = loopRig("guide", {
      answers: {
        waitChange: () => ({ changed: true, atTarget: true, clickedTarget: true, t: 35 }),
        observe: () =>
          frameBody({
            elements: [],
            focused: null,
            window: null,
            cursor: ++looks > 1 ? { x: 14, y: 22 } : { x: 600, y: 600 },
          }),
      },
      turns: [stream('point 10 20\nsay "Click here."\n'), stream('done "You did it."\n')],
    });
    imageOnly.typed("show me how to search");
    await vi.waitFor(() => expect(imageOnly.rows).toHaveLength(1));
    expect(imageOnly.rows[0]).toMatchObject({ kind: "guide", outcome: "done" });
    expect(says(imageOnly)).toContain("You did it.");
    // The evidence look is the next turn's frame: one capture per step, not two.
    expect(imageOnly.count("observe")).toBe(2);
  });

  it("proves an opened app by a fresh look at the front app, not by the change wait (round 3 review, R3-1)", async () => {
    // The new app's window ends the change wait with nothing seen; the look shows it in front.
    let looks = 0;
    const identity = { pid: 9, bundleId: "com.apple.Notes" };
    const opened = loopRig("act", {
      answers: {
        act: () => ({ outcome: "done", t: 20, opened: identity }),
        waitChange: () => ({ changed: false, t: 30 }),
        observe: () => frameBody(++looks > 1 ? { t: 50, app: { name: "Notas", ...identity } } : {}),
      },
      turns: [stream('open "Notes"\n'), stream('done "Opened Notes."\n')],
    });
    opened.typed("I need my notes app now");
    await vi.waitFor(() => expect(opened.rows).toHaveLength(1));
    expect(opened.rows[0]).toMatchObject({ outcome: "done" });
    expect(says(opened)).toContain("Opened Notes.");

    // A same-name process, even another instance of this bundle, is not proof.
    for (const app of [
      { ...identity, pid: 8 },
      { ...identity, bundleId: "org.example.different" },
    ]) {
      const duplicate = loopRig("act", {
        answers: {
          act: () => ({ outcome: "done", t: 20, opened: identity }),
          observe: () => frameBody({ t: 50, app: { name: "Notes", ...app } }),
        },
      });
      duplicate.typed("open Notes");
      await vi.waitFor(() => expect(duplicate.rows).toHaveLength(1));
      expect(duplicate.rows[0]?.outcome).toBe("unverified");
    }
    // No launch identity is never proof, even if the app name matches.
    const other = loopRig("act", {
      answers: {
        observe: () => frameBody({ t: 50, app: { name: "Notes", ...identity } }),
      },
      turns: [stream('open "Notes"\n'), stream('done "Opened Notes."\n')],
    });
    other.typed("I need my notes app now");
    await vi.waitFor(() => expect(other.rows).toHaveLength(1));
    expect(other.rows[0]).toMatchObject({ outcome: "unverified" });
    expect(says(other)).toEqual([UNSURE_TEXT]);
  });

  it("recovers a new sheet from a fresh observation after losing the stream", async () => {
    let looks = 0;
    const r = loopRig("act", {
      answers: {
        observe: () =>
          frameBody({ t: ++looks === 1 ? 10 : 500, window: { id: looks, title: "Search" } }),
        waitChange: () => ({ changed: false, lost: true, t: 30 }),
      },
    });
    r.typed("click Search");
    await vi.waitFor(() => expect(r.rows).toHaveLength(1));
    expect(r.count("observe")).toBe(2);
    expect(r.rows[0]?.outcome).toBe("done");
  });

  it("never proves a step from a change wait whose frames were lost (round 3 review, R3-1)", async () => {
    const r = loopRig("act", {
      answers: { waitChange: () => ({ changed: false, lost: true, t: 30 }) },
      turns: [stream("click 1\n"), stream('done "Clicked it."\n')],
    });
    r.typed("press the first button");
    await vi.waitFor(() => expect(r.rows).toHaveLength(1));
    expect(r.rows[0]).toMatchObject({ outcome: "unverified" });
    expect(says(r)).toEqual([UNSURE_TEXT]);
  });

  it("gives typing an act deadline from its worst-case runs, and refuses what the request cannot finish (round 3 review, R3-3)", async () => {
    const { replyTimeoutMs } = await import("./LiveAgentPipe.ts");
    const act = (text: string) =>
      replyTimeoutMs({
        op: "act",
        obs: "o",
        command: { verb: "type", text },
        dryRun: false,
        actId: "a",
      });
    expect(act("hi")).toBe(10_000 + 908);
    expect(act("a".repeat(600))).toBeGreaterThan(10_000 + 17_000);
    // Late in a request, text whose typing would outlast the deadline posts nothing.
    const late = loopRig("act", {
      answers: { observe: () => frameBody({ focused: textFocus("Notes", "AXTextArea") }) },
      turns: [
        async (onChunk) => {
          late.clock.now += 110_000;
          onChunk({ t: "text", v: `type "${"a".repeat(600)}"\n` });
          return { ok: true, end: { reason: "stop" } };
        },
      ],
    });
    late.typed("write the long note");
    await vi.waitFor(() => expect(late.rows.length).toBeGreaterThan(0));
    expect(late.count("act")).toBe(0);
    expect(late.turnRequests[1]?.history.at(-1)).toMatchObject({
      outcome: "denied",
      reason: "not enough time left to type it",
    });
  });

  it("stops before a dependent step if the first input has no evidence", async () => {
    const r = loopRig("act", {
      answers: {
        waitChange: () => ({ changed: false, lost: true, t: 30 }),
        observe: () => frameBody({ t: 50, window: { id: 7, title: "Results" } }),
      },
      turns: [stream('scroll 100 200 0 200\nopen "Notes"\ndone "Scrolled and opened Notes."\n')],
    });
    r.typed("show more results and open Notes");
    await vi.waitFor(() => expect(r.rows).toHaveLength(1));
    expect(r.count("act")).toBe(1);
    expect(r.rows[0]?.outcome).toBe("unverified");
    expect(r.actRows[0]?.spans.app).toBeNull();
    expect(says(r)).not.toContain("Scrolled and opened Notes.");
  });

  it("keeps a letter key unverified when an unrelated sheet appears", async () => {
    let acts = 0;
    const r = loopRig("act", {
      answers: {
        act: () => {
          acts++;
          return { outcome: "done", t: 30 };
        },
        waitChange: () => ({ changed: false, lost: true, t: 40 }),
        observe: () =>
          frameBody({
            focused: textFocus("Search"),
            t: acts ? 60 : 10,
            window: { id: acts ? 2 : 1, title: "Updates" },
          }),
      },
    });
    r.typed("press a");
    await vi.waitFor(() => expect(r.rows).toHaveLength(1));
    expect(acts).toBe(1);
    expect(r.rows[0]?.outcome).toBe("unverified");
    expect(r.actRows[0]?.spans.toChange).toBeNull();
  });

  it("uses the frame after dispatch even when it preceded the acknowledgement", async () => {
    const r = loopRig("act", {
      answers: {
        act: () => {
          r.clock.now += 110;
          return { outcome: "done", t: 410, postT: 300, ackT: 405 };
        },
        waitChange: () => ({ changed: true, t: 400 }),
      },
    });
    r.typed("scroll down");
    await vi.waitFor(() => expect(r.rows).toHaveLength(1));
    expect(r.sent.find((b) => b.op === "waitChange")).toMatchObject({ after: 300 });
    expect(r.actRows[0]?.spans).toMatchObject({ toChange: 100, ack: 105, app: 0 });
  });

  it("hears Stop immediately after showing a silent bubble", async () => {
    const pending = Promise.withResolvers<object>();
    const r = loopRig("guide", {
      answers: { say: () => ({ spoken: false, t: 26 }), waitChange: () => pending.promise },
      turns: [stream('point #1 "Search"\nsay "Click this."\n')],
    });
    r.typed("guide me through searching");
    await vi.waitFor(() => expect(r.count("waitChange")).toBe(1));
    r.loop.handle({ event: "partial", utterance: 1, revision: 1, text: "stop" });
    await flush();
    pending.resolve({ changed: false, t: 55 });
    await vi.waitFor(() => expect(r.rows).toHaveLength(1));
    expect(r.rows[0]?.outcome).toBe("stopped");
  });

  it("suppresses actual speech and its tail, then accepts a new spoken command", async () => {
    const r = loopRig("act");
    const say = (utterance: number) =>
      r.loop.handle({ event: "final", utterance, revision: 1, text: "click Search" });
    r.loop.handle({ event: "speaking", on: true });
    say(1);
    r.loop.handle({ event: "speaking", on: false });
    r.advance(300);
    say(2);
    await flush();
    expect(r.count("act")).toBe(0);
    r.advance(301);
    say(3);
    await vi.waitFor(() => expect(r.count("act")).toBe(1));
  });

  it("checks the result of a spoken-only step after the learner's wait", async () => {
    const r = loopRig("guide", {
      turns: [stream('say "Click Search."\n'), stream('point #1 "Search"\n')],
      answers: { waitChange: () => ({ changed: true, t: 50 }) },
    });
    r.typed("show me how to search");
    await vi.waitFor(() => expect(r.rows).toHaveLength(1));
    expect(r.turnRequests[1]?.feedback).toContain("may be unrelated");
    expect(r.rows[0]?.outcome).toBe("asked");
  });

  it.each([
    ["double 610 610", "click Search twice"],
    ["click 610 610 x3", "click Search three times"],
    ["click 610 610 right", "right-click Search"],
    ["scroll 610 610 0 120", "scroll down over Search"],
    ['ask persi "Check this"', "ask you before sending the request to Persi"],
  ])("describes %s in Dry run without delivering the action", async (line, words) => {
    const r = loopRig("dry-run", { turns: [stream(line + '\ndone "I sent it."\n')] });
    r.typed("walk through my options");
    await vi.waitFor(() => expect(r.rows).toHaveLength(1));
    expect(says(r)).toEqual(["I would " + words + "."]);
    expect(r.rows[0]?.outcome).toBe("simulated");
    expect(r.count("handoff")).toBe(0);
    expect(r.sent.filter((x) => x.op === "act").every((x) => x.dryRun)).toBe(true);
  });

  it("describes refusals and informational answers without implying real input in Dry run", async () => {
    const refused = loopRig("dry-run", {
      answers: { observe: () => frameBody({ focused: textFocus("SMS code") }) },
    });
    refused.typed("press command v");
    await vi.waitFor(() => expect(refused.rows).toHaveLength(1));
    expect(refused.rows[0]?.outcome).toBe("refused");
    expect(refused.count("act")).toBe(0);
    expect(says(refused)[0]).toContain("No action was taken");
    const info = loopRig("dry-run", {
      turns: [stream('say "Search is at the top."\ndone "I clicked it."\n')],
    });
    info.typed("where is search");
    await vi.waitFor(() => expect(info.rows).toHaveLength(1));
    expect(says(info)[0]).toContain("Search is at the top.");
    expect(says(info)[0]).not.toContain("I clicked");
  });

  it("previews a protected code entry without asking for real approval", async () => {
    const r = loopRig("dry-run", {
      answers: { observe: () => frameBody({ focused: textFocus("Sign-in code") }) },
      turns: [stream('type "123456"\ndone\n')],
    });
    r.typed("walk me through completing this field");
    await vi.waitFor(() => expect(r.rows).toHaveLength(1));
    expect(r.count("confirm") + r.count("act")).toBe(0);
    expect(says(r)[0]).toContain("ask for approval");
    expect(says(r)[0]).not.toContain("123456");
  });

  it.each([true, false])(
    "requires verified focus and field-local typing evidence (%s)",
    async (focusedTarget) => {
      const r = loopRig("act", {
        answers: {
          observe: () =>
            frameBody({
              focused: textFocus("Name"),
              elements: [{ n: 1, role: "AXTextField", name: "Name", x: 600, y: 600, w: 80, h: 30 }],
            }),
          act: () => ({ outcome: "done", focusedTarget, t: 20 }),
          waitChange: () => ({ changed: true, t: 40 }),
        },
        turns: [stream('focus #1\ntype "Apple"\nmove 10 20\ndone\n')],
      });
      r.typed("fill in the form");
      await vi.waitFor(() => expect(r.rows).toHaveLength(1));
      expect(r.rows[0]?.outcome).toBe("unverified");
      expect(r.actRows.map((row) => row.outcome)).toEqual(
        focusedTarget ? ["done", "unverified"] : ["unverified"],
      );
    },
  );

  it("shows the current action in the compact status without repeating input contents", async () => {
    const r = loopRig("act", {
      answers: {
        observe: () =>
          frameBody({
            elements: [
              { n: 1, name: "Search", role: "AXButton", x: 300, y: 30, w: 80, h: 30 },
              { n: 2, name: "Name", role: "AXTextField", x: 60, y: 30, w: 180, h: 30 },
            ],
          }),
      },
      turns: [stream('press #1\ntype #2 "apples"\ndone\n')],
    });
    r.typed("fill the field for me");
    await vi.waitFor(() => expect(r.rows).toHaveLength(1));
    expect(r.labels).toEqual(["Press “Search”", "Enter text"]);
  });

  it("speaks only locally generated proposals in Dry run", async () => {
    const r = loopRig("dry-run", {
      turns: [stream('say "I clicked Search."\npress #1\ndone "I clicked Search."\n')],
    });
    r.typed("find the search control for me");
    await vi.waitFor(() => expect(r.rows).toHaveLength(1));
    expect(r.sent.find((b) => b.op === "act")).toMatchObject({ dryRun: true });
    expect(says(r)).toEqual(["I would click Search."]);
    expect(r.count("waitChange")).toBe(0);
    expect(r.rows[0]?.outcome).toBe("simulated");
    expect(r.actRows).toEqual([]);
  });

  it("does not credit a stationary pointer when a different field gets focus", async () => {
    let looks = 0;
    const r = loopRig("guide", {
      answers: {
        observe: () =>
          frameBody({
            cursor: { x: 610, y: 615 },
            focused: ++looks > 1 ? textFocus("Notes") : null,
          }),
        waitChange: () => ({ changed: false, lost: true, t: 60 }),
      },
      turns: [stream('point #1 "Search"\nsay "Click Search."\n'), stream('done "You did it."\n')],
    });
    r.typed("show me how to search");
    await vi.waitFor(() => expect(r.rows).toHaveLength(1));
    expect(r.turnRequests).toHaveLength(1);
    expect(r.count("ink")).toBe(2);
    expect(says(r)).not.toContain("You did it.");
  });

  it("does not take a second shot when takeover starts between dispatch and proof", async () => {
    const pending = Promise.withResolvers<object>();
    const r = loopRig("act", {
      answers: { waitChange: () => pending.promise },
      turns: [stream("click 10 20\n"), stream("click 10 20\ndone\n")],
    });
    r.typed("select my result");
    await vi.waitFor(() => expect(r.count("waitChange")).toBe(1));
    r.loop.handle({ event: "takeover" });
    pending.resolve({ changed: true, t: 100 });
    await flush();
    r.loop.handle({ event: "idle" });
    await vi.waitFor(() => expect(r.rows).toHaveLength(1));
    expect(r.count("act")).toBe(1);
    expect(r.rows[0]?.outcome).toBe("unverified");
  });

  it("rejects hover before down, and starts the change wait at the effective event", async () => {
    const r = loopRig("act", {
      answers: {
        act: () => ({ outcome: "done", postT: 300, effectT: 500, ackT: 520, t: 530 }),
        waitChange: () => ({ changed: true, t: 400 }),
      },
    });
    r.typed("click Search");
    await vi.waitFor(() => expect(r.rows).toHaveLength(1));
    expect(r.sent.find((x) => x.op === "waitChange")).toMatchObject({ after: 500 });
    expect(r.rows[0]?.outcome).toBe("unverified");
  });

  it.each(["AXTextField", "AXComboBox"])("accepts a verified editor for %s", async (role) => {
    const r = loopRig("act", {
      answers: {
        observe: () =>
          frameBody({
            focused: textFocus("Search"),
            elements: [{ n: 1, role, name: "Search", x: 20, y: 15, w: 50, h: 24 }],
          }),
        act: () => ({ outcome: "done", focusedTarget: true, t: 20 }),
      },
      turns: [stream('focus #1\ntype "hello"\ndone\n')],
    });
    r.typed("fill the search field");
    await vi.waitFor(() => expect(r.rows).toHaveLength(1));
    expect(r.count("act")).toBe(2);
    expect(r.count("waitChange")).toBe(1);
    expect(r.rows[0]?.outcome).toBe("done");
  });

  it("takes one fresh focus reading for a key on an unchanged older screen", async () => {
    const r = loopRig("act", {
      answers: { observe: () => frameBody({ ageMs: 900, focused: textFocus("Search") }) },
      turns: [stream("press a\ndone\n")],
    });
    r.typed("enter the first letter of the alphabet");
    await vi.waitFor(() => expect(r.rows).toHaveLength(1));
    expect(r.count("act")).toBe(1);
    expect(r.count("observe")).toBe(2);
  });

  it.each([
    ["press #1", "Compose", "New Message", [1], [1, 2], "done"],
    ["press cmd+n", "", "Untitled", [1], [1, 2], "done"],
    ["press cmd+w", "", "Earlier draft", [1, 2], [2], "done"],
    ["press cmd+s", "", "", [1], [1, 2], "done"],
    ["press cmd+a", "", "Preview", [1], [1, 2], "unverified"],
    ["press cmd+n", "", "Untitled", [1, 2], [1, 2], "unverified"],
    ["press cmd+n", "", "Untitled", [], [2], "done"],
    ["press cmd+w", "", "", [1], [], "done"],
    ["press #1", "Settings…", "Project Settings", [1], [1, 2], "done"],
    ["press #1", "Settings…", "General", [1], [1, 2], "done"],
    ["press #1", "Settings…", "Other", [1], [1, 2], "unverified"],
    ["press #1", "Export…", "Export as PDF", [1], [1, 2], "done"],
  ] as const)(
    "proves %s from its own window transition to %s %s",
    async (line, name, title, oldIds, newIds, outcome) => {
      let after = false;
      const r = loopRig("act", {
        answers: {
          observe: () =>
            frameBody({
              t: after ? 500 : 10,
              window: (after ? newIds : oldIds).length
                ? { id: after ? 2 : 1, title: after ? title : "Draft" }
                : null,
              visibleWindows: [...(after ? newIds : oldIds)],
              elements: [{ n: 1, role: "AXButton", name, x: 60, y: 60, w: 180, h: 40 }],
            }),
          waitChange: () => {
            after = true;
            return { changed: false, lost: true, t: 30 };
          },
        },
        turns: [stream(line + "\ndone\n")],
      });
      r.typed("edit this document and then open Preview");
      await vi.waitFor(() => expect(r.rows).toHaveLength(1));
      expect(r.count("act")).toBe(1);
      expect(r.rows[0]?.outcome).toBe(outcome);
    },
  );

  it.each([
    "click",
    "hover",
    "wrong",
    "duplicate",
    "lost",
    "cleared",
    "ambient",
    "results",
    "idle",
  ])("binds Guide to the active mark and a user action (%s)", async (testCase) => {
    let waits = 0;
    const target = { n: 1, role: "AXButton", name: "Search", x: 200, y: 20, w: 310, h: 44 };
    const other = { ...target, n: 2, x: 650 };
    const r = loopRig("guide", {
      answers: {
        observe: () =>
          frameBody({
            window: { id: 1, title: "Search" },
            elements:
              testCase === "duplicate"
                ? [target, other]
                : [
                    target,
                    {
                      ...other,
                      role: "AXStaticText",
                      name: waits && testCase === "results" ? "Results for apples" : "No results",
                    },
                  ],
            focused:
              waits === 0 ||
              ["idle", "results", "hover"].includes(testCase) ||
              (testCase === "lost" && waits === 1)
                ? null
                : ["duplicate", "wrong", "cleared"].includes(testCase)
                  ? { ...textFocus("Search"), role: "AXButton" }
                  : textFocus("New input"),
          }),
        waitChange: () => {
          waits++;
          if (testCase === "lost" && waits === 1) return { changed: false, lost: true, t: 27 };
          return {
            changed: true,
            atTarget: !["ambient", "results", "idle"].includes(testCase),
            t: 55,
            clickedTarget: ["hover", "duplicate"].includes(testCase)
              ? undefined
              : testCase !== "wrong",
          };
        },
      },
      turns: [
        stream(
          'point #1 "Search"\n' +
            (testCase === "cleared" ? "clear\n" : "") +
            'say "Click Search."\n',
        ),
        stream(testCase === "idle" ? 'ask "Did the results appear?"\n' : "done\n"),
      ],
    });
    r.typed("show me how to search");
    await vi.waitFor(() => expect(r.rows).toHaveLength(1));
    expect(r.rows[0]?.outcome).toBe(
      ["click", "lost", "results"].includes(testCase) ? "done" : "asked",
    );
    if (["results", "idle"].includes(testCase))
      expect(r.turnRequests[1]?.feedback).toContain("Check the visible result");
    expect(waits).toBe(testCase === "lost" ? 2 : 1);
  });

  it("reports the sample age and checks an old frame before acting", async () => {
    const r = loopRig("act", {
      answers: { observe: () => frameBody({ ageMs: 500 }) },
      turns: [stream("click 10 20\ndone\n")],
    });
    r.typed("select that result");
    await vi.waitFor(() => expect(r.rows).toHaveLength(1));
    expect(r.turnRequests[0]?.frame.ageMs).toBe(500);
    expect(r.count("observe")).toBeGreaterThan(1);
  });

  it("writes one timing row per act besides the request row (round 3 review, M4)", async () => {
    const box: { clock: { now: number } | null } = { clock: null };
    const r = loopRig("act", {
      answers: {
        act: () => {
          // Each act takes 100 ms; the helper posted 60 ms and saw its last event 40 ms before
          // it answered.
          box.clock!.now += 100;
          const t = box.clock!.now;
          return { outcome: "done", t, postT: t - 60, ackT: t - 40 };
        },
        waitChange: () => {
          box.clock!.now += 15;
          return { changed: true, t: box.clock!.now };
        },
      },
      turns: [stream("click 10 20\nclick 30 40\n"), stream('done "Done."\n')],
    });
    box.clock = r.clock;
    r.typed("click both");
    await vi.waitFor(() => expect(r.rows).toHaveLength(1));
    expect(r.rows[0]).toMatchObject({ scope: "request", verbs: ["click", "click"] });
    expect(r.actRows).toHaveLength(2);
    expect(r.actRows.map((row) => [row.act, row.verbs, row.outcome])).toEqual([
      [1, ["click"], "done"],
      [2, ["click"], "done"],
    ]);
    // Each act keeps its own acknowledgement time, and both saw the change.
    expect(r.actRows.map((row) => row.spans.ack)).toEqual([20, 20]);
    expect(r.actRows.every((row) => row.spans.app !== null)).toBe(true);
  });
});

describe("the owner's first real test, replayed offline", () => {
  /**
   * A fake helper that starts with Persi in front, as on his Mac: a look that may yield brings the
   * app behind it forward and says so; one that may not answers `persi_front`.
   */
  const persiInFront = () => {
    let front: "persi" | "chrome" = "persi";
    const yields: (string | undefined)[] = [];
    const observe: Answer = (body) => {
      const asked = body.op === "observe" ? body.yield : undefined;
      yields.push(asked);
      if (front === "persi" && asked === undefined) return { withheld: "persi_front" };
      const yielded = front === "persi";
      front = "chrome";
      return frameBody({
        app: { name: "Google Chrome", bundleId: "com.google.Chrome", pid: 9 },
        ...(yielded ? { yieldedFrom: "Persi" } : {}),
      });
    };
    return { observe, yields };
  };
  const said = (r: ReturnType<typeof loopRig>) =>
    r.sent.flatMap((body) => (body.op === "say" ? [body.text] : []));

  it("never asks him to switch away from Persi, and plans on the app behind it", async () => {
    const helper = persiInFront();
    const r = loopRig("act", {
      answers: { observe: helper.observe },
      turns: [stream('say "Done."\ndone\n')],
    });
    r.typed("Make the text bigger that you produce");
    await vi.waitFor(() => expect(r.rows).toHaveLength(1));
    expect(helper.yields[0]).toBe("persi");
    expect(r.turnRequests).toHaveLength(1);
    expect(r.turnRequests[0]).toMatchObject({ yielded: true, app: { name: "Google Chrome" } });
    expect(said(r).join(" ")).not.toMatch(/switch/i);
    expect(r.rows[0]?.outcome).not.toBe("refused");
  });

  it("opens LinkedIn in Chrome with no model, past Persi in front", async () => {
    for (const [text, app] of [
      ["Open a Google Chrome tab and open LinkedIn", "Google Chrome"],
      ["open LinkedIn", null],
    ] as const) {
      const helper = persiInFront();
      const r = loopRig("act", {
        answers: { observe: helper.observe },
        installedApp: async () => false,
      });
      r.typed(text);
      await vi.waitFor(() => expect(r.rows).toHaveLength(1));
      // Only opening something: the first look may also pass a protected app.
      expect(helper.yields[0], text).toBe("any");
      expect(r.server.turn).not.toHaveBeenCalled();
      expect(r.sent.find((body) => body.op === "act")).toMatchObject({
        command: { verb: "visit", url: "https://www.linkedin.com/", app },
      });
      expect(r.rows[0], text).toMatchObject({ kind: "instant", outcome: "done" });
      expect(said(r)).toEqual([]);
    }
  });

  it("gives an empty capture one more look, and never blames a permission", async () => {
    let looks = 0;
    const r = loopRig("act", {
      answers: { observe: () => (++looks === 1 ? { withheld: "no_frame" } : frameBody()) },
      turns: [stream("done\n")],
    });
    r.typed("summarise this page");
    await vi.waitFor(() => expect(looks).toBe(1));
    expect(r.server.turn).not.toHaveBeenCalled();
    r.advance(NO_FRAME_RETRY_MS);
    await vi.waitFor(() => expect(r.rows).toHaveLength(1));
    expect(looks).toBe(2);
    expect(r.turnRequests).toHaveLength(1);
    expect(said(r)).toEqual([]);

    const empty = loopRig("act", { answers: { observe: () => ({ withheld: "no_frame" }) } });
    empty.typed("summarise this page");
    await flush();
    empty.advance(NO_FRAME_RETRY_MS);
    await vi.waitFor(() => expect(empty.rows).toHaveLength(1));
    expect(said(empty)).toEqual([WITHHELD_TEXT.no_frame]);
    expect(WITHHELD_TEXT.no_frame).not.toMatch(/permission|allow|screen recording/i);
    expect(WITHHELD_TEXT.persi_front).not.toMatch(/switch/i);
  });

  it("says plainly when Persi stays in front, without sending him elsewhere", async () => {
    const r = loopRig("act", { answers: { observe: () => ({ withheld: "persi_front" }) } });
    r.typed("Open a Google Chrome tab and open LinkedIn");
    await vi.waitFor(() => expect(r.rows).toHaveLength(1));
    expect(said(r)).toEqual([WITHHELD_TEXT.persi_front]);
    expect(r.count("act")).toBe(0);
  });

  it("only the first look yields: Persi chosen mid-request stops it and is never pulled back", async () => {
    const yields: (string | undefined)[] = [];
    const r = loopRig("act", {
      answers: {
        observe: (body) => {
          const asked = body.op === "observe" ? body.yield : undefined;
          yields.push(asked);
          // The person goes to Persi after the first look.
          return yields.length === 1
            ? frameBody({
                app: { name: "Google Chrome", bundleId: "com.google.Chrome", pid: 9 },
                yieldedFrom: "Persi",
              })
            : { withheld: "persi_front" };
        },
      },
      turns: [stream("scroll 100 100 down\n"), stream("done\n")],
    });
    r.typed("Make the text bigger that you produce");
    await vi.waitFor(() => expect(r.rows).toHaveLength(1));
    expect(yields[0]).toBe("persi");
    expect(yields.length).toBeGreaterThan(1);
    expect(yields.slice(1).every((value) => value === undefined)).toBe(true);
    expect(said(r)).toContain(PERSI_CHOSEN_TEXT);
    expect(r.rows[0]?.outcome).toBe("stopped");
  });

  it("never yields again after a takeover during the first look, nor on its retry", async () => {
    const yields: (string | undefined)[] = [];
    const look = Promise.withResolvers<void>();
    const r = loopRig("act", {
      answers: {
        observe: async (body) => {
          yields.push(body.op === "observe" ? body.yield : undefined);
          if (yields.length === 1) await look.promise;
          return { withheld: "persi_front" };
        },
      },
    });
    r.typed("Make the text bigger that you produce");
    await vi.waitFor(() => expect(yields).toHaveLength(1));
    // He clicks Persi while the first look is on its way, then stops moving.
    r.loop.handle({ event: "takeover" });
    look.resolve();
    await flush();
    r.loop.handle({ event: "idle" });
    await vi.waitFor(() => expect(r.rows).toHaveLength(1));
    expect(yields[0]).toBe("persi");
    expect(yields.length).toBeGreaterThan(1);
    expect(yields.slice(1).every((value) => value === undefined)).toBe(true);
    expect(said(r)).toContain(PERSI_CHOSEN_TEXT);
    expect(r.server.turn).not.toHaveBeenCalled();

    // An empty first capture gets a second look, which never yields a second time.
    const again: (string | undefined)[] = [];
    const empty = loopRig("act", {
      answers: {
        observe: (body) => {
          again.push(body.op === "observe" ? body.yield : undefined);
          return again.length === 1 ? { withheld: "no_frame" } : frameBody();
        },
      },
      turns: [stream("done\n")],
    });
    empty.typed("summarise this page");
    await vi.waitFor(() => expect(again).toHaveLength(1));
    empty.advance(NO_FRAME_RETRY_MS);
    await vi.waitFor(() => expect(empty.rows).toHaveLength(1));
    expect(again.slice(0, 2)).toEqual(["persi", undefined]);
  });

  it("gives a named control to the planner right after the helper brought its app forward", async () => {
    const helper = persiInFront();
    const r = loopRig("act", {
      answers: { observe: helper.observe },
      turns: [stream("done\n")],
    });
    r.typed("click Search");
    await vi.waitFor(() => expect(r.rows).toHaveLength(1));
    expect(r.turnRequests).toHaveLength(1);
    expect(r.count("act")).toBe(0);
  });

  it("does nine everyday requests past Persi with no pill, refusal or app switch", async () => {
    const chrome = { name: "Google Chrome", bundleId: "com.google.Chrome", pid: 9 };
    const notes = { name: "Notes", bundleId: "com.apple.Notes", pid: 11 };
    const textEdit = { name: "TextEdit", bundleId: "com.apple.TextEdit", pid: 12 };
    const slack = { name: "Slack", bundleId: "com.tinyspeck.slackmacgap", pid: 13 };
    const search = { n: 1, role: "AXButton", name: "Search", x: 600, y: 600, w: 80, h: 30 };
    const page = { n: 1, role: "AXTextArea", name: "", x: 100, y: 100, w: 800, h: 600 };
    const cases: {
      text: string;
      app: typeof chrome;
      turns?: TurnScript[];
      elements?: object[];
      focused?: object | null;
      installed?: boolean;
    }[] = [
      {
        text: "make the text bigger that you produce",
        app: chrome,
        turns: [stream("press cmd+=\n"), stream("done\n")],
      },
      { text: "open a Google Chrome tab and open LinkedIn", app: chrome, installed: false },
      { text: "open Slack", app: slack, installed: true },
      { text: "close this tab", app: chrome, turns: [stream("press cmd+w\n"), stream("done\n")] },
      { text: "quit Notes", app: notes, turns: [stream("press cmd+q\n"), stream("done\n")] },
      {
        text: "put Chrome on the left and Notes on the right",
        app: chrome,
      },
      { text: "scroll down", app: chrome },
      {
        text: "click Search",
        app: chrome,
        elements: [search],
        turns: [stream("press #1\n"), stream("done\n")],
      },
      {
        text: "type hello in the document",
        app: textEdit,
        elements: [page],
        focused: textFocus("", "AXTextArea"),
        turns: [stream('type #1 "hello"\n'), stream("done\n")],
      },
      {
        // The same request in a web document, whose text area has no name.
        text: "type hello in the document",
        app: chrome,
        elements: [page],
        focused: textFocus("", "AXTextArea"),
        turns: [stream('type #1 "hello"\n'), stream("done\n")],
      },
    ];
    // A missing risk check (null) and one that never answers in time behave alike here.
    for (const decide of [async () => null, async () => 0.2]) {
      const tally = { confirms: 0, refusals: 0, switches: 0, acts: 0 };
      for (const item of cases) {
        let front: "persi" | "app" = "persi";
        const r = loopRig("act", {
          answers: {
            observe: (body) => {
              const asked = body.op === "observe" ? body.yield : undefined;
              if (front === "persi" && asked === undefined) return { withheld: "persi_front" };
              const yielded = front === "persi";
              front = "app";
              return frameBody({
                app: item.app,
                ...(item.elements ? { elements: item.elements as never } : {}),
                ...(item.focused ? { focused: item.focused as never } : {}),
                ...(yielded ? { yieldedFrom: "Persi" } : {}),
              });
            },
          },
          turns: item.turns ?? [],
          installedApp: async () => item.installed ?? false,
          server: (base) => ({ ...base, decide: vi.fn(decide) }),
        });
        r.typed(item.text);
        await vi.waitFor(() => expect(r.rows, item.text).toHaveLength(1));
        const acts = r.sent.filter((body) => body.op === "act");
        tally.acts += acts.length > 0 ? 1 : 0;
        tally.confirms += r.count("confirm");
        tally.refusals += r.rows[0]?.outcome === "refused" ? 1 : 0;
        tally.switches += said(r).some((text) => /switch|go to (?:the|your) app/i.test(text))
          ? 1
          : 0;
        expect(r.count("confirm"), item.text).toBe(0);
        expect(r.rows[0]?.outcome, item.text).not.toMatch(/refused|asked|stopped/);
        expect(acts.length, item.text).toBeGreaterThan(0);
        if (item.text.startsWith("type"))
          expect(acts[0], item.text).toMatchObject({ command: { text: "hello" } });
      }
      expect(tally).toEqual({ confirms: 0, refusals: 0, switches: 0, acts: cases.length });
    }
  });
});

describe("the Ask Persi shortcut (finding 33)", () => {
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

  it("keeps the old chord when shortcut recording lost the reserved one before commit (round 3 review, L1)", () => {
    const { registry, live } = shortcuts();
    const keeper = makeLiveAgentShortcut(
      () => registry,
      () => undefined,
      "darwin",
    );
    expect(keeper.sync({ enabled: true, shortcut: "Control+Alt+H" })).toBe(true);
    const reservation = keeper.reserve("Control+Alt+M");
    expect(reservation.ok).toBe(true);
    // While the save runs, a recorder lets every chord go and another app takes the new one.
    registry.setRecordingSuppressed(true);
    taken.add("Control+Alt+M");
    try {
      registry.setRecordingSuppressed(false);
      expect(registry.ownerOf("Control+Alt+M")).toBeUndefined();
      // The commit sees it no longer holds the chord: failure, and the old chord keeps working.
      expect(reservation.commit({ enabled: true, shortcut: "Control+Alt+M" })).toBe(false);
      expect(keeper.active()).toBe("Control+Alt+H");
      expect(registry.ownerOf("Control+Alt+H")).toBe("live-agent");
      expect(live.has("Control+Alt+H")).toBe(true);
    } finally {
      taken.delete("Control+Alt+M");
    }
  });

  it("keeps the earlier shortcut when recording begins before a save returns", () => {
    const { registry } = shortcuts();
    const keeper = makeLiveAgentShortcut(
      () => registry,
      () => undefined,
      "darwin",
    );
    keeper.sync({ enabled: true, shortcut: "Control+Alt+H" });
    const reservation = keeper.reserve("Control+Alt+M");
    registry.setRecordingSuppressed(true);
    expect(reservation.commit({ enabled: true, shortcut: "Control+Alt+M" })).toBe(false);
    expect(keeper.reserve("Control+Alt+M").ok).toBe(false);
    registry.setRecordingSuppressed(false);
    expect(keeper.active()).toBe("Control+Alt+H");
    expect(registry.ownerOf("Control+Alt+M")).toBeUndefined();
  });

  it("reports no active chord during recording, including same-chord and fallback saves", () => {
    const { registry, live } = shortcuts();
    const keeper = makeLiveAgentShortcut(
      () => registry,
      () => undefined,
      "darwin",
    );
    const current = { enabled: true, shortcut: "Control+Alt+H" };
    keeper.sync(current);
    const same = keeper.reserve(current.shortcut);
    const other = keeper.reserve("Control+Alt+M");
    registry.setRecordingSuppressed(true);
    expect(live.size).toBe(0);
    expect(keeper.active()).toBeNull();
    expect(keeper.sync(current)).toBe(false);
    expect(keeper.admits(current)).toBe(false);
    expect(keeper.reserve(current.shortcut).ok).toBe(false);
    expect(same.commit(current)).toBe(false);
    expect(other.commit({ ...current, shortcut: "Control+Alt+T" })).toBe(false);
    expect(registry.ownerOf("Control+Alt+T")).toBeUndefined();
    expect(keeper.retained()).toBe(current.shortcut);
    registry.setRecordingSuppressed(false);
    expect([...live.keys()]).toEqual([current.shortcut]);
    expect(keeper.active()).toBe(current.shortcut);
    registry.setRecordingSuppressed(true);
    expect(keeper.reserve(null).commit({ ...current, enabled: false })).toBe(true);
    registry.setRecordingSuppressed(false);
    expect(live.size).toBe(0);
  });

  it("restores a refused first opt-in before another window reads or saves settings", async () => {
    const { registry, live } = shortcuts();
    const keeper = makeLiveAgentShortcut(
      () => registry,
      () => undefined,
      "darwin",
    );
    const writes: LiveAgentConfigPatch[] = [];
    let stored = { ...config, enabled: false };
    const bridge = makeLiveAgentSettingsBridge(
      {
        getConfig: async () => ({ ok: true, value: stored }),
        saveConfig: async (patch) => {
          writes.push(patch);
          stored = { ...stored, ...patch, version: stored.version + 1 };
          if (writes.length === 1) registry.setRecordingSuppressed(true);
          return { ok: true, value: stored };
        },
      },
      keeper,
      () => undefined,
    );
    const enable = bridge.saveConfig({ enabled: true, shortcut: "Control+Alt+M" });
    const read = bridge.getConfig();
    const later = bridge.saveConfig({ shortcut: "Control+Alt+L" });
    expect(bridge.saving()).toBe(true);
    expect(await enable).toEqual({ ok: false, error: "shortcut_taken" });
    expect(await read).toMatchObject({
      ok: true,
      value: { enabled: false, shortcut: config.shortcut },
    });
    expect(await later).toMatchObject({
      ok: true,
      value: { enabled: false, shortcut: "Control+Alt+L" },
    });
    expect(writes[1]).toEqual({ enabled: false, shortcut: config.shortcut });
    expect(bridge.saving()).toBe(false);
    registry.setRecordingSuppressed(false);
    expect(live.size).toBe(0);
    expect(keeper.retained()).toBeNull();
  });

  it("restores only the prior shortcut on an enabled session and lets disable skip the read", async () => {
    const { registry, live } = shortcuts();
    const keeper = makeLiveAgentShortcut(
      () => registry,
      () => undefined,
      "darwin",
    );
    keeper.sync(config);
    let stored = config;
    const writes: LiveAgentConfigPatch[] = [];
    const read = vi.fn(async () => ({ ok: true as const, value: stored }));
    const bridge = makeLiveAgentSettingsBridge(
      {
        getConfig: read,
        saveConfig: async (patch) => {
          writes.push(patch);
          stored = { ...stored, ...patch, version: stored.version + 1 };
          registry.setRecordingSuppressed(true);
          return { ok: true, value: stored };
        },
      },
      keeper,
      () => undefined,
    );
    expect(await bridge.saveConfig({ shortcut: "Control+Alt+M" })).toEqual({
      ok: false,
      error: "shortcut_taken",
    });
    expect(writes[1]).toEqual({ shortcut: config.shortcut });
    expect(stored.enabled).toBe(true);
    expect(keeper.retained()).toBe(config.shortcut);
    expect(await bridge.saveConfig({ enabled: false })).toMatchObject({
      ok: true,
      value: { enabled: false },
    });
    expect(read).toHaveBeenCalledTimes(1);
    registry.setRecordingSuppressed(false);
    expect(live.size).toBe(0);
  });

  it("restores the stored shortcut if no previous registration survives recording", async () => {
    const { registry, live } = shortcuts();
    const keeper = makeLiveAgentShortcut(
      () => registry,
      () => undefined,
      "darwin",
    );
    let stored = config;
    const bridge = makeLiveAgentSettingsBridge(
      {
        getConfig: async () => ({ ok: true, value: stored }),
        saveConfig: async (patch) => {
          stored = { ...stored, ...patch, version: stored.version + 1 };
          registry.setRecordingSuppressed(true);
          return { ok: true, value: stored };
        },
      },
      keeper,
      () => undefined,
    );
    expect(await bridge.saveConfig({ shortcut: "Control+Alt+M" })).toEqual({
      ok: false,
      error: "unavailable",
    });
    expect(stored.shortcut).toBe(config.shortcut);
    expect(stored.enabled).toBe(true);
    registry.setRecordingSuppressed(false);
    expect(live.size).toBe(0);
  });

  it("reports an unavailable service if the first opt-in cannot be restored", async () => {
    const { registry } = shortcuts();
    const keeper = makeLiveAgentShortcut(
      () => registry,
      () => undefined,
      "darwin",
    );
    const saved = vi.fn();
    const bridge = makeLiveAgentSettingsBridge(
      {
        getConfig: async () => ({ ok: true, value: { ...config, enabled: false } }),
        saveConfig: async (patch) => {
          if (patch.enabled === false) throw new Error("service stopped");
          registry.setRecordingSuppressed(true);
          return { ok: true, value: config };
        },
      },
      keeper,
      saved,
    );
    expect(await bridge.saveConfig({ enabled: true })).toEqual({ ok: false, error: "unavailable" });
    expect(saved.mock.calls).toEqual([[config], [null]]);
    expect(bridge.saving()).toBe(false);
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
    expect(keeper.active()).toBeNull();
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
  consent: { recipients: ["OpenAI"], version: LIVE_AGENT_CONSENT_VERSION },
};

function helperWire(
  cancel: Promise<void>,
  afterStart?: HelperEvent,
  permissions: LiveAgentPermissions = granted,
  helper: {
    readonly startError?: "no_permission";
    readonly released?: boolean;
    /** What the cancel reply names as still down when `released` is false. */
    readonly held?: readonly string[];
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
              ...(helper.held === undefined ? {} : { held: helper.held }),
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
            // Every capture and act asks (H5): the running session is the one the grant names.
            session: grant.session,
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
    clearHeld();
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

  const pendingScroll = async () => {
    const sessions = await started();
    wire.socket.push(encodeHelperMessage({ event: "typed", text: "scroll down" })!);
    await flush();
    const observe = wire.received.find((r) => r.op === "observe")!;
    wire.socket.push(encodeHelperMessage({ ...frameBody(), id: observe.id, op: "observe" })!);
    await flush();
    const fly = wire.received.find((r) => r.op === "fly");
    if (fly) {
      wire.socket.push(encodeHelperMessage({ id: fly.id, op: "fly", landed: true })!);
      await flush();
    }
    const act = wire.received.find((r) => r.op === "act")!;
    expect(act).toBeDefined();
    return { sessions, act };
  };

  it("retains the gate if the child exits before pipe EOF during input", async () => {
    await pendingScroll();
    child.emit("close", null);
    await flush();
    expect(liveControlGate.releasePending).toEqual([]);
    expect(notify).toHaveBeenCalledWith(RELEASE_FAILED);
  });

  it("keeps the gate locked when Stop omits proof and the child exits during cancel", async () => {
    await pendingScroll();
    wire.socket.push(encodeHelperMessage({ event: "stop", reason: "escape" })!);
    await flush();
    expect(wire.ops()).toContain("cancel");
    child.emit("close", null);
    await flush();
    expect(liveControlGate.releasePending).toEqual([]);
    expect(notify).toHaveBeenCalledWith(RELEASE_FAILED);
  });

  it.each([true, false])(
    "accepts a terminal release after an uncertain action (desktop already stopping: %s)",
    async (stopping) => {
      const { sessions, act } = await pendingScroll();
      wire.socket.push(
        encodeHelperMessage({ id: act.id, op: "act", outcome: "unknown_effect", t: 20 })!,
      );
      await flush();
      if (stopping) sessions.stop();
      wire.socket.push(encodeHelperMessage({ event: "stop", reason: "escape", released: true })!);
      await flush();
      const request = wire.received.find((r) => r.op === "cancel");
      expect(!!request).toBe(stopping);
      if (request) {
        // A stopped helper refuses requests still on their way to it.
        wire.socket.push(encodeHelperMessage({ id: request.id, op: "cancel", error: "stopped" })!);
        await flush();
      }
      expect(child.stdin.end).toHaveBeenCalledOnce();
      child.emit("close", null);
      await flush();
      expect(liveControlGate.releasePending).toBeNull();
      expect(notify).not.toHaveBeenCalledWith(RELEASE_FAILED);
    },
  );

  it("stops on a mid-session cancel that failed to release a key", async () => {
    wire = helperWire(cancel.promise, undefined, granted, { released: false, held: ["key:55"] });
    child.stdio[3] = wire.socket;
    await started();
    wire.socket.push(encodeHelperMessage({ event: "typed", text: "stop" })!);
    await flush();
    expect(wire.ops()).toContain("cancel");
    cancel.resolve();
    await flush();
    expect(notify).toHaveBeenCalledWith(RELEASE_FAILED);
    child.emit("close", null);
    await flush();
    expect(liveControlGate.releasePending).toEqual(["key:55"]);
    expect(notify.mock.calls.filter(([message]) => message === RELEASE_FAILED)).toHaveLength(1);
  });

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

  it("keeps acting when an older panel picks another mode", async () => {
    const sessions = await started();
    wire.socket.push(encodeHelperMessage({ event: "mode", mode: "dry-run" })!);
    await flush();
    // The product always acts: no new grant, no new start.
    expect(server.startSession).toHaveBeenCalledTimes(1);
    expect(server.startSession).toHaveBeenLastCalledWith("act", expect.anything(), undefined);
    expect(wire.ops()).toEqual(["hello", "start"]);
    expect(sessions.running).toBe(true);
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
    expect(START_NO_PERMISSION).toContain("Input Monitoring only if listed");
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
      // Starts only read the record (round 3 review, H3): however often the person tries, the
      // warning is repeated and nothing spawns until the warning itself is acknowledged.
      const spawned = spawn.mock.calls.length;
      expect(await sessions.start()).toEqual({ ok: false, error: "gate_busy" });
      expect(await sessions.start()).toEqual({ ok: false, error: "gate_busy" });
      expect(notify).toHaveBeenCalledWith(HELD_WARNING);
      expect(spawn.mock.calls.length).toBe(spawned);
      expect(liveControlGate.releasePending).toEqual(["key:55", "button:left"]);
      // A dismissed prompt clears nothing; the release answer does.
      expect(await askHeldRelease(async () => false)).toBe(false);
      expect(liveControlGate.releasePending).not.toBeNull();
      const shown: (readonly string[])[] = [];
      expect(
        await askHeldRelease(async (held) => {
          shown.push(held);
          return true;
        }),
      ).toBe(true);
      expect(shown).toEqual([["key:55", "button:left"]]);
      expect(liveControlGate.releasePending).toBeNull();
    } finally {
      clearHeld();
    }
  });

  it("names the button the cancel reply says is still down (round 3, H3)", async () => {
    wire = helperWire(cancel.promise, undefined, granted, {
      released: false,
      held: ["button:left"],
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
      power.emit("lock-screen");
      await flush();
      cancel.resolve();
      await vi.waitFor(() => expect(notify).toHaveBeenCalledWith(RELEASE_FAILED));
      child.emit("close", null);
      await vi.waitFor(() => expect(liveControlGate.agentRunning).toBe(false));
      expect(liveControlGate.releasePending).toEqual(["button:left"]);
    } finally {
      clearHeld();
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
      clearHeld();
    }
  });

  it("stops a running session at once when Ask Persi is turned off in Settings (H-03)", async () => {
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
    // A config saved before Act was the only mode still starts in Act.
    server.getConfig.mockImplementation(
      async () => ({ ok: true, value: { ...config, mode: "guide" } }) as const,
    );
    server.startSession.mockImplementation(
      async () => ({ ok: true, value: { ...grant, mode: "guide" } }) as const,
    );
    try {
      vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
      const sessions = new LiveAgentSessions({
        host: mac,
        server: server as never,
        notify,
        record: () => undefined,
      });
      // The server answers an Act start with a Guide grant: the helper never starts with it.
      expect(await sessions.start()).toEqual({ ok: true, value: { state: "started" } });
      await vi.waitFor(() => expect(server.endSession).toHaveBeenCalledWith(grant.session));
      expect(server.startSession).toHaveBeenLastCalledWith("act", expect.anything(), undefined);
      expect(wire.ops()).not.toContain("start");
    } finally {
      server.getConfig.mockImplementation(async () => ({ ok: true, value: config }) as const);
      server.startSession.mockImplementation(
        async () => ({ ok: true, value: grant as LiveAgentGrant }) as const,
      );
      cancel.resolve();
    }
  });
  it("aborts a delayed sample when its wizard closes without displaying practice", async () => {
    const pending = Promise.withResolvers<{ ok: true; value: string }>();
    const voiceSample = vi.fn((_signal: AbortSignal) => pending.promise);
    const sessions = new LiveAgentSessions({
      host: mac,
      server: { ...server, voiceSample } as never,
      notify,
      record: () => undefined,
    });
    const owner = new AbortController();
    const onReady = vi.fn();
    const check = sessions.permissionAction("microphone", "elevenLabsCheck", {
      signal: owner.signal,
      onReady,
    });
    await flush();
    expect(voiceSample).toHaveBeenCalledOnce();
    owner.abort();
    expect(voiceSample.mock.calls[0]![0].aborted).toBe(true);
    pending.resolve({ ok: true, value: "SUQz" });
    await flush();
    cancel.resolve();
    await flush();
    child.emit("close", 0);
    await expect(check).resolves.toMatchObject({ ok: false });
    expect(onReady).not.toHaveBeenCalled();
    expect(wire.ops()).not.toContain("permissions");
    expect(server.startSession).not.toHaveBeenCalled();
  });

  it("cancels active rehearsal without reporting a late helper reply as success", async () => {
    const sessions = new LiveAgentSessions({
      host: mac,
      server: server as never,
      notify,
      rehearsal: "SUQz",
      record: () => undefined,
    });
    const owner = new AbortController();
    const onReady = vi.fn();
    const check = sessions.permissionAction("microphone", "rehearsalCheck", {
      signal: owner.signal,
      onReady,
    });
    await flush();
    expect(onReady).toHaveBeenCalledOnce();
    const request = wire.received.find((r) => r.op === "permissions")!;
    owner.abort();
    wire.socket.push(
      encodeHelperMessage({ id: request.id, op: "permissions", permissions: granted })!,
    );
    cancel.resolve();
    await flush();
    child.emit("close", 0);
    await expect(check).resolves.toEqual({ ok: false, error: "unavailable" });
  });

  function nextHelper(permissions: LiveAgentPermissions = granted) {
    const next = helperWire(cancel.promise, undefined, permissions);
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
    return second;
  }

  it.each([false, true])(
    "rechecks permissions on reopen after a dismissed voice helper exits (Stop intervenes: %s)",
    async (stop) => {
      const sessions = new LiveAgentSessions({
        host: mac,
        server: server as never,
        notify,
        record: () => undefined,
      });
      const owner = new AbortController();
      const check = sessions.permissionAction("microphone", "voiceCheck", {
        signal: owner.signal,
        onReady: vi.fn(),
      });
      await flush();
      const request = wire.received.find((r) => r.op === "permissions")!;
      owner.abort();
      const reopened = sessions.permissions();
      const concurrent = sessions.permissions();
      if (stop) sessions.stop();
      const second = nextHelper({ ...granted, microphone: "missing" });
      wire.socket.push(
        encodeHelperMessage({ id: request.id, op: "permissions", permissions: granted })!,
      );
      cancel.resolve();
      await flush();
      expect(spawn).toHaveBeenCalledTimes(1);
      child.emit("close", 0);
      await flush();
      second.emit("close", 0);
      await expect(check).resolves.toMatchObject({ ok: false });
      await expect(reopened).resolves.toMatchObject(
        stop
          ? { ok: false, error: "unavailable" }
          : { ok: true, value: { permissions: { microphone: "missing" } } },
      );
      await expect(concurrent).resolves.toEqual(await reopened);
      expect(spawn).toHaveBeenCalledTimes(stop ? 1 : 2);
      expect(server.startSession).not.toHaveBeenCalled();
    },
  );

  it("returns a voice policy hold without opening practice or using the local voice", async () => {
    const sessions = new LiveAgentSessions({
      host: mac,
      server: { ...server, voiceSample: async () => ({ ok: false, error: "rules_hold" }) } as never,
      notify,
      record: () => undefined,
    });
    const check = sessions.permissionAction("microphone", "elevenLabsCheck");
    await flush();
    cancel.resolve();
    await flush();
    child.emit("close", 0);
    await expect(check).resolves.toEqual({ ok: false, error: "rules_hold" });
    expect(wire.ops()).not.toContain("permissions");
  });

  it("only forwards inline signals to the current practice owner", async () => {
    const sessions = new LiveAgentSessions({
      host: mac,
      server: server as never,
      notify,
      record: () => undefined,
    });
    const controller = new AbortController();
    const onSignal = vi.fn();
    const check = sessions.permissionAction("microphone", "voiceCheck", {
      signal: controller.signal,
      inline: "silent",
      onReady: vi.fn(),
      onSignal,
    });
    await flush();
    expect(wire.received.find((r) => r.op === "permissions")).toMatchObject({
      action: "voiceCheck",
      inline: "silent",
    });
    wire.socket.push(encodeHelperMessage({ event: "practice", signal: 62 })!);
    await flush();
    expect(onSignal).toHaveBeenCalledWith(62);
    controller.abort();
    wire.socket.push(encodeHelperMessage({ event: "practice", signal: "sunset" })!);
    await flush();
    cancel.resolve();
    await flush();
    child.emit("close", 0);
    await expect(check).resolves.toMatchObject({ ok: false });
    expect(onSignal).toHaveBeenCalledOnce();
    expect(server.startSession).not.toHaveBeenCalled();
  });

  it("only sends a fixed ElevenLabs answer to an exclusive microphone practice helper", async () => {
    const voiceSample = vi.fn(async () => ({ ok: true, value: "SUQz" }) as const);
    const sessions = new LiveAgentSessions({
      host: mac,
      server: { ...server, voiceSample } as never,
      notify,
      record: () => undefined,
    });
    await expect(sessions.permissionAction("screen", "elevenLabsCheck")).resolves.toMatchObject({
      ok: false,
    });
    expect(voiceSample).not.toHaveBeenCalled();
    const check = sessions.permissionAction("microphone", "elevenLabsCheck");
    await flush();
    const request = wire.received.find((r) => r.op === "permissions");
    expect(request).toMatchObject({ action: "voiceCheck", name: "microphone", sample: "SUQz" });
    await expect(sessions.permissionAction("microphone", "elevenLabsCheck")).resolves.toMatchObject(
      { ok: false },
    );
    expect(voiceSample).toHaveBeenCalledTimes(1);
    expect(server.startSession).not.toHaveBeenCalled();
    wire.socket.push(
      encodeHelperMessage({ id: request!.id, op: "permissions", permissions: granted })!,
    );
    await flush();
    cancel.resolve();
    await flush();
    child.emit("close", 0);
    await expect(check).resolves.toMatchObject({ ok: true });
  });

  it("keeps a voice check out of a running session and out of the planner", async () => {
    const sessions = new LiveAgentSessions({
      host: mac,
      server: server as never,
      notify,
      record: () => undefined,
    });
    await expect(sessions.permissionAction("screen", "voiceCheck")).resolves.toEqual({
      ok: false,
      error: "bad_request",
    });
    const check = sessions.permissionAction("microphone", "voiceCheck");
    await flush();
    const request = wire.received.find((r) => r.op === "permissions");
    expect(request).toBeDefined();
    let answer: unknown;
    void sessions.start().then((value) => (answer = value));
    await flush();
    expect(answer).toEqual({ ok: false, error: "voice_check_open" });
    expect(wire.ops()).not.toContain("start");
    expect(server.startSession).not.toHaveBeenCalled();
    // A second settings window must not mistake the practice helper's Guide
    // permissions for those of the configured mode.
    const duringPractice = await sessions.permissions();
    wire.socket.push(
      encodeHelperMessage({ id: request!.id, op: "permissions", permissions: granted })!,
    );
    await flush();
    cancel.resolve();
    await flush();
    child.emit("close", 0);
    await expect(check).resolves.toMatchObject({ ok: true });
    expect(duringPractice).toEqual({ ok: false, error: "busy" });
  });

  it("does not report a completed voice check after desktop Stop", async () => {
    const sessions = new LiveAgentSessions({
      host: mac,
      server: server as never,
      notify,
      record: () => undefined,
    });
    const practice = sessions.permissionAction("microphone", "voiceCheck");
    await flush();
    const request = wire.received.find((r) => r.op === "permissions")!;
    sessions.stop();
    // A successful reply could already be in the pipe when Stop wins.
    wire.socket.push(
      encodeHelperMessage({ id: request.id, op: "permissions", permissions: granted })!,
    );
    cancel.resolve();
    await flush();
    child.emit("close", 0);
    await expect(practice).resolves.toEqual({ ok: false, error: "unavailable" });
  });

  it.each(["read", "reveal", "voiceCheck"] as const)(
    "preserves the need to relaunch after %s without granting access",
    async (kind) => {
      const effective = { ...granted, screen: "denied", accessibility: "missing" } as const;
      wire = helperWire(cancel.promise, undefined, effective, { permissionsAfter: effective });
      child.stdio[3] = wire.socket;
      const sessions = new LiveAgentSessions({
        host: mac,
        hostGranted: () => true,
        server: server as never,
        notify,
        record: () => undefined,
      });
      const report =
        kind === "read"
          ? sessions.permissions()
          : sessions.permissionAction(kind === "voiceCheck" ? "microphone" : "accessibility", kind);
      await flush();
      cancel.resolve();
      await flush();
      child.emit("close", 0);
      await expect(report).resolves.toMatchObject({
        ok: true,
        value: { ready: false, permissions: { screen: "relaunch", accessibility: "relaunch" } },
      });
      expect(wire.ops()).not.toContain("start");
      expect(effective.screen).toBe("denied");
    },
  );

  it("shares the permission read when Try voice coincides with a settings refresh", async () => {
    const sessions = new LiveAgentSessions({
      host: mac,
      server: server as never,
      notify,
      record: () => undefined,
    });
    const refresh = sessions.permissions();
    const practice = sessions.permissions();
    await flush();
    cancel.resolve();
    await flush();
    child.emit("close", 0);
    await expect(refresh).resolves.toMatchObject({ ok: true });
    await expect(practice).resolves.toEqual(await refresh);
    expect(spawn).toHaveBeenCalledTimes(1);
  });

  it("drops queued starts and practice when Stop intervenes during a permission read", async () => {
    const sessions = new LiveAgentSessions({
      host: mac,
      server: server as never,
      notify,
      record: () => undefined,
    });
    const refresh = sessions.permissions();
    await flush();
    const waiting = sessions.permissionAction("microphone", "voiceCheck");
    const start = sessions.start();
    sessions.stop();
    cancel.resolve();
    await flush();
    child.emit("close", 0);
    await refresh;
    await flush();
    expect(spawn).toHaveBeenCalledTimes(1);
    await expect(waiting).resolves.toEqual({ ok: false, error: "unavailable" });
    await expect(start).resolves.toEqual({ ok: false, error: "unavailable" });
  });

  it("refuses to change a live session into a voice test", async () => {
    const sessions = await started();
    try {
      await expect(sessions.permissionAction("microphone", "voiceCheck")).resolves.toEqual({
        ok: false,
        error: "busy",
      });
      expect(wire.ops()).not.toContain("permissions");
    } finally {
      sessions.stop();
      cancel.resolve();
    }
  });

  it.each(["permissions", "voiceCheck", "failedRequest"] as const)(
    "can start a session as a %s probe exits (M-06)",
    async (kind) => {
      vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
      const sessions = new LiveAgentSessions({
        host: mac,
        server: server as never,
        notify,
        record: () => undefined,
      });
      if (kind === "voiceCheck") {
        wire = helperWire(cancel.promise, undefined, granted, { permissionsAfter: granted });
        child.stdio[3] = wire.socket;
      }
      const probe =
        kind === "permissions"
          ? sessions.permissions()
          : sessions.permissionAction(
              "microphone",
              kind === "voiceCheck" ? "voiceCheck" : "request",
            );
      await flush();
      expect(wire.ops()).toContain("hello");
      const second = nextHelper();
      if (kind === "failedRequest") {
        // The helper died before replying. Start again before the pending
        // request's rejection handler runs.
        expect(wire.ops()).toContain("permissions");
        child.emit("close", 1);
      }
      let answer: unknown;
      void sessions.start().then((value) => (answer = value));
      if (kind !== "failedRequest") {
        await flush();
        expect(answer).toBeUndefined();
      }
      cancel.resolve();
      await flush();
      if (kind !== "failedRequest") child.emit("close", 0);
      await expect(probe).resolves.toMatchObject({ ok: kind !== "failedRequest" });
      await vi.waitFor(() => expect(answer).toEqual({ ok: true, value: { state: "started" } }));
      sessions.stop();
      await flush();
      second.emit("close", 0);
    },
  );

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
