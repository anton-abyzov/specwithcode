// @effect-diagnostics nodeBuiltinImport:off -- The helper's fd 3 is a Node duplex socket.
import { answerWindow, visibleTutorialCard } from "./liveAgentWindows.ts";
import { windowRequest } from "@specweave-studio/shared/liveAgent/instantCommands";
import { parallelRequest, pendingWatch, watchPhotoBooth } from "./liveRequests.ts";
import * as NodeEvents from "node:events";
import * as NodeFSP from "node:fs/promises";
import * as NodeOS from "node:os";
import * as NodePath from "node:path";
import * as NodeStream from "node:stream";

import { parseCommandLine } from "@specweave-studio/shared/liveAgent/commandLines";
import {
  LIVE_AGENT_MAX_COMMAND_LINE,
  LIVE_AGENT_MAX_RECORD_BYTES,
} from "@specweave-studio/shared/liveAgent/limits";
import { deniedText, notDoneText, refusalCode } from "@specweave-studio/shared/liveAgent/progress";
import {
  LIVE_AGENT_CONSENT_VERSION,
  LIVE_AGENT_SHARE_SCREEN,
  LIVE_AGENT_FOLLOW_UP_TTL_MS,
  LIVE_AGENT_PROTOCOL_VERSION,
  encodeHelperMessage,
  parseHelperRequest,
  riskConfirmFor,
  type HelperEvent,
  type HelperReply,
  type HelperReplyOp,
  type HelperRequest,
  type LiveAgentCapability,
  type LiveAgentConfig,
  type LiveAgentConfigPatch,
  type LiveAgentGrant,
  type LiveAgentMode,
  type LiveAgentPermissions,
  type LiveAgentShare,
  type LiveAgentState,
  type LiveAgentStatus,
  type LiveAgentStreamChunk,
  type LiveAgentTurnRequest,
  type ObserveFrame,
} from "@specweave-studio/shared/liveAgent/protocol";
import { afterEach, beforeEach, describe, expect, it, vi } from "vite-plus/test";

import { rig as screenShareRig } from "../screenShare/screenShareSession.testkit.ts";
import { HELD_WARNING, liveControlGate } from "../window/liveControlGate.ts";
import type { StartResult } from "./LiveAgentSession.ts";

const spawn = vi.fn();
const execFile = vi.fn();
const app = new NodeEvents.EventEmitter();
const power = Object.assign(new NodeEvents.EventEmitter(), {
  getSystemIdleState: vi.fn(() => "active"),
});
vi.mock("electron", () => ({ app, powerMonitor: power }));
vi.mock("node:child_process", () => ({ spawn, execFile }));
vi.mock("../electron/DesktopOffscreen.ts", () => ({ isDesktopOffscreenTest: () => false }));

const { shareableApps } = await import("./liveAgentApps.ts");
const { LiveAgentPipe, PipeClosedError } = await import("./LiveAgentPipe.ts");
const { GrantKeeper, LiveAgentServer } = await import("./LiveAgentServer.ts");
const {
  GUIDE_WAIT_MS,
  ENDING_FALLBACK,
  endingText,
  HANDOFF_POLL_MS,
  LiveAgentLoop,
  MOMENTARY_RETRY_MS,
  NO_FRAME_RETRY_MS,
  NOTHING_DONE_FEEDBACK,
  NOTHING_DONE_TEXT,
  OPEN_PEEK_MS,
  SCROLL_END_TEXT,
  UNSURE_TEXT,
  CONFIRM_SPEECH_TEXT,
  CONFIRM_TIMEOUT_TEXT,
  CAPPED_TEXT,
  PERSI_CHOSEN_TEXT,
  WITHHELD_TEXT,
  finalRefusalText,
  heldInputText,
  yieldedWindowText,
  SPEECH_NOTE_MS,
  speechFallbackText,
} = await import("./liveAgentLoop.ts");
const { makeLiveAgentNote, makeProjectCalls } = await import("./liveAgentIpc.ts");
const { LIVE_AGENT_NOTICE_CHANNEL } = await import("../ipc/channels.ts");
const { makeLiveAgentSettingsBridge } = await import("./liveAgentSettingsBridge.ts");
const { localSpeechModelFolder } = await import("./localSpeechModel.ts");
const { makeLiveAgentActivation, makeLiveAgentShortcut, shortcutAfter } =
  await import("./liveAgentShortcut.ts");
const { makeGlobalShortcutRegistry } = await import("../quickEntry/GlobalShortcutRegistry.ts");
const { askHeldRelease } = await import("../window/heldInputWarning.ts");
const {
  LiveAgentSessions,
  installedMacApp,
  RELEASE_FAILED,
  SETTINGS_CHANGED,
  START_NO_PERMISSION,
  CHECKLIST_MAX_MS,
  SPEECH_KEY_REFRESH_MS,
  SPEECH_KEY_RETRY_MS,
  SPEECH_KEY_WAIT_MS,
  SPEECH_KEY_FORCED_EVERY_MS,
  speechUnavailableText,
} = await import("./LiveAgentSession.ts");
const { RecentTargets, targetOf: followUpTarget } = await import("./liveAgentFollowUp.ts");
const {
  VoiceRelay,
  VOICE_FINAL_WAIT_MS,
  VOICE_LINE_WAIT_MS,
  VOICE_OPEN_WAIT_MS,
  VOICE_SLOW_TEXT,
  voiceFallbackText,
  isLateWords,
} = await import("./liveAgentVoice.ts");
const { LIVE_VOICE_HELPER_TEXT, PLAN_VOICE_HELPER_TEXT } = await import("./LiveAgentSession.ts");
type HelperRequestBody = import("./LiveAgentPipe.ts").HelperRequestBody;
type LoopGrants = import("./liveAgentLoop.ts").LoopGrants;
type LoopServer = import("./liveAgentLoop.ts").LoopServer;
type TimingRow = import("./liveAgentLoop.ts").TimingRow;
type LoopDeps = import("./liveAgentLoop.ts").LoopDeps;
type TurnResult = import("./LiveAgentServer.ts").TurnResult;

const flush = () => new Promise<void>((resolve) => setImmediate(resolve));

/** Test cleanup only: the record a test left is acknowledged as the prompt would. */
const clearHeld = () => {
  const shown = liveControlGate.heldWarning();
  if (shown) liveControlGate.acknowledgeHeldWarning(shown);
};

const grant: LiveAgentGrant = {
  share: { kind: "screen" },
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

const safariShare = {
  kind: "app",
  name: "Safari",
  path: "/Applications/Safari.app",
  bundleId: "com.apple.Safari",
} as const;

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

const helloReply = (
  id: number,
  permissions: LiveAgentPermissions = granted,
  capabilities: readonly LiveAgentCapability[] = ["capture"],
): HelperReply => ({
  id,
  op: "hello",
  version: LIVE_AGENT_PROTOCOL_VERSION,
  capabilities,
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

  it("sends GPT-Live reply audio at once while a spoken line is still open (1953)", async () => {
    const r = pipeRig();
    let said = false;
    const say = r.pipe.request({ op: "say", text: "Opening it.", speak: true }).then(() => {
      said = true;
    });
    const play = r.pipe.request({ op: "voicePlay", seq: 1, pcm: "AAAAAAAAAAA=" });
    expect(r.written.map((line) => JSON.parse(line).op)).toEqual(["say", "voicePlay"]);
    r.socket.push(encodeHelperMessage({ id: 2, op: "voicePlay", ok: true })!);
    await expect(play).resolves.toMatchObject({ ok: true });
    expect(said).toBe(false);
    r.socket.push(encodeHelperMessage({ id: 1, op: "say", spoken: true, t: 5 })!);
    await say;
  });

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
    vi.advanceTimersByTime(7_999);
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
  // Capability-gated ops (contract t80): this rig's helper does not offer them.
  apps: () => ({ error: "unsupported" }),
  folders: () => ({ error: "unsupported" }),
  facts: () => ({ error: "unsupported" }),
  hitTest: () => ({ error: "unsupported" }),
  listen: () => ({ error: "unsupported" }),
  windowTargets: () => ({ error: "unsupported" }),
  selectWindow: () => ({ error: "unsupported" }),
  showInput: () => ({ shown: true }),
  recordable: (body) => ({ on: body.op === "recordable" && body.on }),
  textWindow: (body) => ({ visible: body.op === "textWindow" && body.visible }),
  heard: (body) => ({ visible: body.op === "heard" && body.visible }),
  speechKey: () => ({ error: "unsupported" }),
  // Capability `liveVoice`: a helper that has it queues reply audio and stops it at once.
  voicePlay: () => ({ ok: true }),
  voiceStop: () => ({ ok: true }),
  labels: () => ({ error: "unsupported" }),
};

function loopRig(
  mode: LiveAgentMode,
  options: {
    answers?: Partial<Record<HelperReplyOp, Answer>>;
    turns?: TurnScript[];
    grants?: (clock: { now: number }) => LoopGrants;
    openSettings?: () => Promise<void>;
    appControl?: LoopDeps["appControl"];
    modelChanged?: (message: string) => void;
    server?: (base: LoopServer) => LoopServer;
    installedApp?: (name: string) => Promise<boolean>;
    capabilities?: readonly LiveAgentCapability[];
    /** Wall-clock ms from the rig's clock; real time when left out. */
    wallClock?: (now: number) => number;
    followUp?: InstanceType<typeof RecentTargets>;
    files?: LoopDeps["files"];
  } = {},
) {
  const clock = { now: 1_000 };
  const sent: HelperRequestBody[] = [];
  /** Every line said, with what it reports: a GPT-Live voice may reword only a `result`. */
  const spoken: { text: string; kind: string | undefined }[] = [];
  const states: LiveAgentState[] = [];
  const labels: string[] = [];
  /** Every state sent to the pill with its label and when, so a label can be read per state. */
  const shown: { state: LiveAgentState; label?: string; at: number }[] = [];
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
        request: (body, say) => {
          sent.push(body);
          if (body.op === "say") spoken.push({ text: body.text, kind: say?.kind });
          const answer = options.answers?.[body.op] ?? defaults[body.op];
          return Promise.resolve(answer(body)).then(
            (value) => ({ id: sent.length, op: body.op, ...value }) as never,
          );
        },
        notify: (body) => {
          states.push(body.state);
          if (body.label) labels.push(body.label);
          shown.push({
            state: body.state,
            ...(body.label ? { label: body.label } : {}),
            at: clock.now,
          });
          return true;
        },
      },
      server,
      ...(options.modelChanged ? { modelChanged: options.modelChanged } : {}),
      ...(options.openSettings ? { openSettings: options.openSettings } : {}),
      ...(options.appControl ? { appControl: options.appControl } : {}),
      ...(options.installedApp ? { installedApp: options.installedApp } : {}),
      ...(options.capabilities ? { capabilities: options.capabilities } : {}),
      ...(options.followUp ? { followUp: options.followUp } : {}),
      ...(options.files ? { files: options.files } : {}),
      grants: options.grants?.(clock) ?? { grant, check: async () => true },
      speak: false,
      confirmSeconds: 8,
      now: () => clock.now,
      ...(options.wallClock ? { wallClock: () => options.wallClock!(clock.now) } : {}),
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
    spoken,
    states,
    labels,
    shown,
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

describe("local Jarvis requests", () => {
  it.each([
    "Change the speed to 2x",
    "Switch the model to Claude in Cursor",
    "Use gpt-4o in this dropdown",
  ])("leaves external screen commands to the planner: %s", async (text) => {
    const planChoose = vi.fn();
    const r = loopRig("act", {
      server: (base) => ({ ...base, planChoose }),
      turns: [stream('say "Which control?"\ndone\n')],
    });
    r.typed(text);
    await vi.waitFor(() => expect(r.turnRequests.length).toBeGreaterThan(0));
    expect(planChoose).not.toHaveBeenCalled();
  });

  it("opens only the dedicated local settings on final speech, without a screen or planner", async () => {
    const openSettings = vi.fn(async () => {});
    const r = loopRig("act", { openSettings });
    const words = { utterance: 1, revision: 1, text: "Jarvis, open your settings" };
    r.loop.handle({ event: "partial", ...words });
    r.advance(500);
    await flush();
    expect(openSettings).not.toHaveBeenCalled();
    r.loop.handle({ event: "final", ...words });
    await vi.waitFor(() => expect(r.rows).toHaveLength(1));
    expect(openSettings).toHaveBeenCalledOnce();
    r.typed("What's your name?");
    await vi.waitFor(() => expect(r.rows).toHaveLength(2));
    expect(r.sent.at(-1)).toMatchObject({ op: "say", text: "I'm Persi Jarvis." });
    expect(r.count("observe")).toBe(0);
    expect(r.turnRequests).toHaveLength(0);
  });

  it("binds desktop requests to one window, cancels on in-page navigation and expires unanswered calls", async () => {
    vi.useFakeTimers();
    try {
      const contents = Object.assign(new NodeEvents.EventEmitter(), {
        getURL: () => "https://example.invalid/projects/a",
        send: vi.fn(),
        isDestroyed: () => false,
      });
      const owner = {
        isFocused: () => true,
        isVisible: () => true,
        isDestroyed: () => false,
        isMinimized: () => false,
        webContents: contents,
      } as unknown as import("electron").BrowserWindow;
      const bridge = makeProjectCalls(async () => [owner]);
      const authorize = vi.fn(async () => true);
      const signal = new AbortController().signal;
      const first = bridge.projectRequest("Where am I?", signal, authorize, "a");
      await Promise.resolve();
      expect(await bridge.reply({ id: "a", project: "Notes" }, { ...owner } as typeof owner)).toBe(
        false,
      );
      expect(authorize).not.toHaveBeenCalled();
      expect(await bridge.reply({ id: "a", project: "Notes" }, owner)).toBe(true);
      contents.emit("did-navigate-in-page", {}, "https://example.invalid/frame", false);
      contents.emit(
        "did-navigate-in-page",
        {},
        "https://example.invalid/projects/a?thread=next",
        true,
      );
      expect(await bridge.reply({ id: "a", project: "Notes" }, owner)).toBe(true);
      contents.emit("did-navigate-in-page", {}, "https://example.invalid/projects/b", true);
      expect(await first).toContain("Focus one");
      expect(await bridge.reply({ id: "a", project: "Notes" }, owner)).toBe(false);
      const second = bridge.projectRequest("Where am I?", signal, authorize, "b");
      await vi.advanceTimersByTimeAsync(4000);
      expect(await second).toContain("Focus one");
      expect(contents.listenerCount("did-navigate-in-page")).toBe(0);
    } finally {
      vi.useRealTimers();
    }
  });
  it("dismisses an outstanding review when the project window leaves", async () => {
    const pending = Promise.withResolvers<{ answer: "cancel"; text: string }>();
    const left = Promise.withResolvers<string>();
    const r = loopRig("act", {
      appControl: {
        projectRequest: async (_text, _signal, authorize) => {
          void authorize("Notes");
          return left.promise;
        },
      },
      answers: { handoff: () => pending.promise },
    });
    r.typed("Ask project Notes: run tests");
    await vi.waitFor(() => expect(r.count("handoff")).toBe(1));
    left.resolve("Project changed.");
    await vi.waitFor(() => expect(r.count("cancel")).toBeGreaterThan(0));
    pending.resolve({ answer: "cancel", text: "" });
    await flush();
    expect(r.spoken).toHaveLength(0);
  });
  it("parks project speech until final, requires physical review and speaks the exact answer", async () => {
    const text = "Reply to thread Launch: check tests";
    const route = vi.fn(
      async (_text: string, _signal: AbortSignal, authorize: (name: string) => Promise<boolean>) =>
        (await authorize("Notes")) && (await authorize("")) ? "Tests passed." : "Stopped.",
    );
    const r = loopRig("act", {
      appControl: { projectRequest: route },
      answers: { handoff: () => ({ answer: "send", text }) },
    });
    const words = { utterance: 1, revision: 1, text };
    r.loop.handle({ event: "partial", ...words });
    r.advance(500);
    await flush();
    expect(route).not.toHaveBeenCalled();
    r.loop.handle({ event: "final", ...words });
    await vi.waitFor(() => expect(r.rows).toHaveLength(1));
    expect(r.count("handoff")).toBe(1);
    expect(r.spoken.at(-1)).toMatchObject({ kind: "exact", text: "Tests passed." });
    expect(r.turnRequests).toHaveLength(0);
  });
  it("does not authorize a changed handoff or a grant revoked during review", async () => {
    const text = "Reply to thread Launch: check tests";
    for (const edited of [true, false]) {
      let valid = true;
      const accepted = vi.fn();
      const r = loopRig("act", {
        grants: () => ({ grant, check: async () => valid }),
        appControl: {
          projectRequest: async (_text, _signal, authorize) => {
            if (await authorize("Notes")) accepted();
            return "Stopped.";
          },
        },
        answers: {
          handoff: () => {
            valid = edited;
            return { answer: "send", text: edited ? "Different words" : text };
          },
        },
      });
      r.typed(text);
      await vi.waitFor(() => expect(r.rows).toHaveLength(1));
      expect(r.count("handoff")).toBe(1);
      expect(accepted).not.toHaveBeenCalled();
    }
  });
  it("denies project work in Guide and cancels a late answer on Stop", async () => {
    const route = vi.fn(async () => "Wrong destination");
    const guide = loopRig("guide", { appControl: { projectRequest: route } });
    guide.typed("Ask project Notes: check tests");
    await vi.waitFor(() => expect(guide.rows).toHaveLength(1));
    expect(route).not.toHaveBeenCalled();
    const delayed = Promise.withResolvers<string>();
    const read = vi.fn((_text: string, _signal: AbortSignal) => delayed.promise);
    const r = loopRig("act", { appControl: { projectRequest: read } });
    r.typed("Where am I?");
    await vi.waitFor(() => expect(read).toHaveBeenCalledOnce());
    r.loop.close();
    expect(read.mock.calls[0]![1].aborted).toBe(true);
    delayed.resolve("Late");
    await flush();
    expect(r.spoken).toHaveLength(0);
  });

  it("1964: answers window and font help via exact speech without planner calls, and persists font size on make it bigger", async () => {
    let fontSize = 16;
    const setFontSizeInterface = vi.fn(
      async (
        intent:
          | { kind: "font_change"; action: "bigger" | "smaller" | "reset" }
          | { kind: "font_set"; size: number },
      ) => {
        const previous = fontSize;
        const next =
          intent.kind === "font_set"
            ? intent.size
            : intent.action === "reset"
              ? 16
              : intent.action === "bigger"
                ? Math.min(20, fontSize + 1)
                : Math.max(12, fontSize - 1);
        fontSize = next;
        return {
          transition:
            next === previous
              ? ({ status: "unchanged", current: previous } as const)
              : ({
                  status: "changed",
                  previous,
                  next,
                  reason: intent.kind === "font_set" ? "set" : intent.action,
                } as const),
          effectiveSize: next,
        };
      },
    );
    const openAppearanceSettings = vi.fn(async () => {});
    const zoomWindow = vi.fn(async () => ({ zoomLevel: 0.5, zoomPercent: 120 }));
    const r = loopRig("act", {
      appControl: {
        appVersion: "1.3.11",
        readWindowContext: async () => ({
          windowTitle: "Persi — Notes App",
          focused: true,
          fontSizeInterface: fontSize,
        }),
        setFontSizeInterface,
        openAppearanceSettings,
        zoomWindow,
      },
    });

    // 1. Speculative partial speech for local assistant intent never starts a planner call.
    r.loop.handle({ event: "partial", utterance: 1, revision: 1, text: "what is this window?" });
    r.advance(500);
    await flush();
    expect(r.turnRequests).toHaveLength(0);

    // Final: "what is this window?"
    r.loop.handle({ event: "final", utterance: 1, revision: 1, text: "what is this window?" });
    await vi.waitFor(() => expect(r.rows).toHaveLength(1));
    expect(r.spoken.at(-1)).toMatchObject({ kind: "exact" });
    expect(r.spoken.at(-1)?.text).toContain("Persi v1.3.11");
    expect(r.spoken.at(-1)?.text).toContain("16px");
    expect(r.turnRequests).toHaveLength(0);

    // 2. "how do I make the font bigger?" (read-only, exact path, no mutation)
    r.typed("how do I make the font bigger?");
    await vi.waitFor(() => expect(r.rows).toHaveLength(2));
    expect(r.spoken.at(-1)).toMatchObject({ kind: "exact" });
    expect(r.spoken.at(-1)?.text).toContain("Settings > App > Appearance > Typography");
    expect(r.spoken.at(-1)?.text).toContain("View > Zoom In");
    expect(setFontSizeInterface).not.toHaveBeenCalled();

    // 3. "make it bigger" persists 16px -> 17px and speaks exact confirmation
    r.typed("make it bigger");
    await vi.waitFor(() => expect(r.rows).toHaveLength(3));
    expect(setFontSizeInterface).toHaveBeenCalledTimes(1);
    expect(fontSize).toBe(17);
    expect(r.spoken.at(-1)).toMatchObject({ kind: "exact" });
    expect(r.spoken.at(-1)?.text).toContain("16px to 17px");

    // 4. "zoom in" uses verified zoomWindow percent
    r.typed("zoom in");
    await vi.waitFor(() => expect(r.rows).toHaveLength(4));
    expect(zoomWindow).toHaveBeenCalledExactlyOnceWith("in");
    expect(r.spoken.at(-1)).toMatchObject({ kind: "exact" });
    expect(r.spoken.at(-1)?.text).toContain("120%");

    // 5. "open appearance settings" navigates cleanly
    r.typed("open appearance settings");
    await vi.waitFor(() => expect(r.rows).toHaveLength(5));
    expect(openAppearanceSettings).toHaveBeenCalledOnce();
    expect(r.turnRequests).toHaveLength(0);
  });

  it("1964: enforces Guide/Dry mode gates and gates bare make it bigger when Persi is unfocused", async () => {
    const setFontSizeInterface = vi.fn(async () => ({
      transition: { status: "changed" as const, previous: 16, next: 17, reason: "bigger" as const },
      effectiveSize: 17,
    }));
    const openAppearanceSettings = vi.fn(async () => {});
    const zoomWindow = vi.fn(async () => ({ zoomLevel: 0.5, zoomPercent: 120 }));

    // Bare "make it bigger" with no recent font question does not hijack desktop window resizing or mutate Persi font size.
    const noFontTopic = loopRig("act", {
      appControl: {
        readWindowContext: async () => ({ focused: false, fontSizeInterface: 16 }),
        setFontSizeInterface,
        openAppearanceSettings,
        zoomWindow,
      },
    });
    noFontTopic.typed("make it bigger");
    await flush();
    expect(setFontSizeInterface).not.toHaveBeenCalled();

    // Guide mode allows read-only help + navigation, refuses font/zoom mutations.
    const guide = loopRig("guide", {
      grants: () => ({ grant: { ...grant, mode: "guide" }, check: async () => true }),
      appControl: {
        readWindowContext: async () => ({ focused: true, fontSizeInterface: 16 }),
        setFontSizeInterface,
        openAppearanceSettings,
        zoomWindow,
      },
    });
    guide.typed("open appearance settings");
    await vi.waitFor(() => expect(guide.rows).toHaveLength(1));
    expect(openAppearanceSettings).toHaveBeenCalledOnce();
    guide.typed("make it bigger");
    await vi.waitFor(() => expect(guide.rows).toHaveLength(2));
    guide.typed("zoom in");
    await vi.waitFor(() => expect(guide.rows).toHaveLength(3));
    expect(setFontSizeInterface).not.toHaveBeenCalled();
    expect(zoomWindow).not.toHaveBeenCalled();

    // Dry mode refuses both navigation and mutation.
    const dry = loopRig("dry-run", {
      grants: () => ({ grant: { ...grant, mode: "dry-run" }, check: async () => true }),
      appControl: {
        readWindowContext: async () => ({ focused: true, fontSizeInterface: 16 }),
        setFontSizeInterface,
        openAppearanceSettings,
        zoomWindow,
      },
    });
    openAppearanceSettings.mockClear();
    dry.typed("open appearance settings");
    await vi.waitFor(() => expect(dry.rows).toHaveLength(1));
    dry.typed("make the font bigger");
    await vi.waitFor(() => expect(dry.rows).toHaveLength(2));
    expect(openAppearanceSettings).not.toHaveBeenCalled();
    expect(setFontSizeInterface).not.toHaveBeenCalled();
  });

  it("1964: answers 'what is this window?' without yielding focus or refusing on persi_front / denied_app", async () => {
    for (const withheld of ["persi_front", "denied_app"] as const) {
      const r = loopRig("act", {
        answers: {
          observe: () => ({ withheld }),
        },
        appControl: {
          appVersion: "1.3.11",
          readWindowContext: async () => ({
            windowTitle: "Persi",
            focused: false,
            fontSizeInterface: 16,
          }),
        },
      });
      r.typed("what is this window?");
      await vi.waitFor(() => expect(r.rows).toHaveLength(1));
      expect(r.rows[0]?.outcome).toBe("done");
      expect(r.spoken.at(-1)).toMatchObject({ kind: "exact" });
      expect(r.spoken.at(-1)?.text).toContain("Persi v1.3.11");
      expect(r.spoken.at(-1)?.text).toContain("16px");
      const observeCalls = r.sent.filter((req) => req.op === "observe");
      expect(observeCalls.length).toBeGreaterThanOrEqual(1);
      for (const req of observeCalls) {
        expect("yield" in req ? req.yield : undefined).toBeUndefined();
      }
      expect(r.turnRequests).toHaveLength(0);
    }
  });

  it("opens local settings in Guide without checking or changing a plan", async () => {
    const openSettings = vi.fn(async () => {});
    const planStatus = vi.fn();
    const planChoose = vi.fn();
    const r = loopRig("guide", {
      openSettings,
      grants: () => ({
        grant: { ...grant, mode: "guide", provider: "codex-plan" },
        check: async () => true,
      }),
      server: (base) => ({ ...base, planStatus, planChoose }),
    });
    r.typed("Open your settings");
    await vi.waitFor(() => expect(r.rows).toHaveLength(1));
    expect(openSettings).toHaveBeenCalledOnce();
    r.typed("Use the fastest model");
    await vi.waitFor(() => expect(r.rows).toHaveLength(2));
    expect(planStatus).not.toHaveBeenCalled();
    expect(planChoose).not.toHaveBeenCalled();
  });

  it.each([false, true])(
    "reads back the effective model even if a new utterance overtakes the save (%s)",
    async (overtaken) => {
      const model = "gpt-6.3-astra";
      const fastest = "gpt-6.1-terra";
      const status = {
        state: "ready",
        sentence: "Ready",
        next: "Ready",
        action: "none",
        model,
        effort: "low",
        version: "0.177.3",
        resetsAtMs: null,
        checkedAtMs: 1,
        tier: "ultrafast",
        models: [model, fastest].map((id) => ({
          id,
          label: id,
          result: "tested",
          note: "Tested",
          faster: true,
          ultrafast: false,
        })),
      };
      const saving = Promise.withResolvers<unknown>();
      const planChoose = vi.fn(() => saving.promise);
      const modelChanged = vi.fn();
      const r = loopRig("act", {
        modelChanged,
        grants: () => ({
          grant: { ...grant, provider: "codex-plan", model },
          check: async () => true,
        }),
        server: (base) => ({
          ...base,
          planStatus: async () => ({ ok: true, value: status }),
          planChoose,
        }),
      });
      for (const text of [
        "Can you use the fastest model?",
        "Speak faster",
        "Set model speed to ultrafast",
      ]) {
        const count = r.rows.length;
        r.typed(text);
        await vi.waitFor(() => expect(r.rows).toHaveLength(count + 1));
      }
      expect(planChoose).not.toHaveBeenCalled();
      const words = { utterance: 2, revision: 1, text: "Use the fastest model." };
      r.loop.handle({ event: "partial", ...words });
      r.advance(500);
      await flush();
      expect(planChoose).not.toHaveBeenCalled();
      r.loop.handle({ event: "final", ...words });
      await vi.waitFor(() =>
        expect(planChoose).toHaveBeenCalledExactlyOnceWith({ model: fastest }),
      );
      if (overtaken) r.typed("Who are you?");
      saving.resolve({ ok: true, value: { ...status, model: fastest } });
      await vi.waitFor(() =>
        expect(modelChanged).toHaveBeenCalledExactlyOnceWith(
          expect.stringContaining("terra at Faster"),
        ),
      );
      if (!overtaken)
        expect(r.sent.at(-1)).toMatchObject({
          op: "say",
          text: expect.stringContaining("terra at Faster"),
        });
      expect(r.turnRequests).toHaveLength(0);
    },
  );

  it("saves an explicit supported tier only while the request still owns its grant", async () => {
    const model = "gpt-6.1-terra";
    const status = {
      state: "ready",
      sentence: "Ready",
      next: "Ready",
      action: "none",
      model,
      effort: "low",
      version: "0.177.3",
      resetsAtMs: null,
      checkedAtMs: 1,
      tier: "standard",
      models: [
        {
          id: model,
          label: "Terra",
          result: "tested",
          note: "Tested",
          faster: true,
          ultrafast: false,
        },
      ],
    };
    const held = Promise.withResolvers<unknown>();
    const planStatus = vi
      .fn()
      .mockReturnValueOnce(held.promise)
      .mockResolvedValue({ ok: true, value: status });
    const planChoose = vi.fn(async () => ({ ok: true, value: { ...status, tier: "faster" } }));
    const r = loopRig("act", {
      grants: () => ({
        grant: { ...grant, provider: "codex-plan", model },
        check: async () => true,
      }),
      server: (base) => ({ ...base, planStatus, planChoose }),
    });
    r.typed("Set model speed to faster");
    await vi.waitFor(() => expect(planStatus).toHaveBeenCalledOnce());
    r.typed("Who are you?");
    held.resolve({ ok: true, value: status });
    await vi.waitFor(() => expect(r.rows).toHaveLength(2));
    expect(planChoose).not.toHaveBeenCalled();
    r.typed("Switch to faster");
    await vi.waitFor(() => expect(r.rows).toHaveLength(3));
    expect(planChoose).toHaveBeenCalledExactlyOnceWith({ tier: "faster" });
    expect(r.sent.at(-1)).toMatchObject({ op: "say", text: "Terra at Faster." });
  });

  it.each([0, -80, 80])(
    "requires real page movement after rejected scrolls (offset %i)",
    async (offset) => {
      let acts = 0;
      const r = loopRig("act", {
        answers: {
          observe: () =>
            frameBody({
              obs: "obs-" + acts,
              t: acts === 3 ? 40 : 10,
              window: { id: 7, title: "Page", frame: { x: 0, y: 0, w: 900, h: 700 } },
              elements: [1, 2].map((n) => ({
                n,
                name: "Row " + n,
                role: "AXLink",
                x: 150,
                y: 200 + n * 80 + (acts === 3 ? offset + n - 1 : 0),
                w: 100,
                h: 20,
              })),
            }),
          act: () =>
            ++acts < 3
              ? { outcome: "stale_target", reason: "outside_window", t: 15 }
              : { outcome: "done", t: 20 },
        },
        turns: [
          stream("scroll 1000 300 0 300\n"),
          stream("scroll 1100 300 0 300\n"),
          stream('press pagedown\ndone "Done."\n'),
        ],
      });
      r.typed("scroll the page down");
      await vi.waitFor(() => expect(r.rows).toHaveLength(1));
      expect(acts).toBe(3);
      expect(r.rows[0]?.outcome).toBe(offset < 0 ? "done" : "unverified");
      expect(r.count("say")).toBe(offset < 0 ? 0 : 1);
    },
  );
});

describe("the turn loop", () => {
  it.each(["typed", "voice"])(
    "boosts an active request by %s without restarting it",
    async (source) => {
      const look = Promise.withResolvers<ReturnType<typeof frameBody>>();
      const r = loopRig("act", {
        answers: { observe: () => look.promise },
        turns: [stream('say "OK"\ndone\n')],
      });
      r.typed("describe the current document");
      await flush();
      if (source === "typed") r.typed("Do it faster!");
      else {
        r.loop.handle({ event: "partial", utterance: 1, revision: 1, text: "swarm it" });
        r.advance(360);
        r.loop.handle({ event: "final", utterance: 1, revision: 2, text: "swarm it" });
      }
      look.resolve(frameBody());
      await flush();
      expect(r.turnRequests).toMatchObject([
        { task: "describe the current document", boost: true },
      ]);
      expect(r.count("act")).toBe(0);
      r.typed("describe another document");
      await flush();
      expect(r.turnRequests.at(-1)?.task).toBe("describe another document");
      expect(r.turnRequests.at(-1)?.boost).toBeUndefined();
      r.loop.close();
    },
  );

  it("does not replay a task on a bare speed cue when idle", async () => {
    const r = loopRig("act");
    r.typed("speed it up");
    await flush();
    expect(r.turnRequests).toHaveLength(0);
    expect(r.count("act")).toBe(0);
    expect(r.count("say")).toBe(1);
    r.loop.close();
  });

  it.each([
    ["codex-plan", 2],
    ["openai", 0],
  ] as const)("warms a plan thread when speech starts (%s)", async (provider, calls) => {
    const planWarm = vi.fn(async () => ({ ok: true, value: { warm: "warming" } }));
    const r = loopRig("act", {
      grants: () => ({ grant: { ...grant, provider }, check: async () => true }),
      server: (base) => ({ ...base, planWarm }),
    });
    r.loop.handle({ event: "partial", utterance: 1, revision: 1, text: "scroll" });
    r.loop.handle({ event: "partial", utterance: 1, revision: 2, text: "scroll down" });
    r.loop.handle({ event: "partial", utterance: 2, revision: 1, text: "open" });
    await flush();
    expect(planWarm).toHaveBeenCalledTimes(calls);
    if (calls) expect(planWarm).toHaveBeenCalledWith(grant.session);
    r.typed("scroll up");
    await flush();
    expect(planWarm).toHaveBeenCalledTimes(calls);
    r.loop.close();
  });

  it.each([
    ["provider_auth", /Anthropic API key/],
    ["provider_billing", /Anthropic API balance/],
    ["provider_rate_limited", /Anthropic is limiting/],
  ] as const)(
    "keeps a Claude failure on its own route without a retry (%s)",
    async (code, next) => {
      const planStatus = vi.fn();
      const r = loopRig("act", {
        grants: () => ({ grant: { ...grant, provider: "anthropic" }, check: async () => true }),
        server: (base) => ({ ...base, planStatus }),
        turns: [async () => ({ ok: true, end: { reason: "error", code } })],
      });
      r.typed("show me what matters here");
      r.advance(400);
      await vi.waitFor(() => expect(r.rows).toHaveLength(1));
      expect(r.sent.flatMap((body) => (body.op === "say" ? [body.text] : [])).at(-1)).toMatch(next);
      expect(r.count("act")).toBe(0);
      expect(planStatus).not.toHaveBeenCalled();
      expect(r.turnRequests).toHaveLength(1);
      r.loop.close();
    },
  );

  it.each([
    [
      "limit_reached",
      1_797_910_401_000,
      /allowance, shared by ChatGPT and Codex, is reached until December 2[12] at .+ OpenAI key/,
    ],
    ["ready", null, /OpenAI is limiting steps on your ChatGPT plan/],
  ] as const)(
    "names the true reason when a plan turn is refused, never a lost answer or a paid key (t103, %s)",
    async (state, resetsAtMs, said) => {
      const planStatus = vi.fn(async () => ({
        ok: true,
        value: {
          state,
          sentence: "s",
          next: "n",
          action: state === "ready" ? "none" : "wait",
          model: "gpt-6.1-terra",
          effort: "low",
          version: "0.177.3",
          resetsAtMs,
          checkedAtMs: 1,
          tier: "standard",
          models: [],
        },
      }));
      const r = loopRig("act", {
        grants: () => ({ grant: { ...grant, provider: "codex-plan" }, check: async () => true }),
        server: (base) => ({ ...base, planStatus }),
        turns: [
          async () => ({ ok: true, end: { reason: "error", code: "provider_rate_limited" } }),
        ],
      });
      r.typed("show me what matters here");
      r.advance(400);
      await vi.waitFor(() => expect(r.rows).toHaveLength(1));
      const spoken = r.sent.flatMap((body) => (body.op === "say" ? [body.text] : []));
      expect(spoken.at(-1)).toMatch(said);
      expect(spoken.join(" ")).not.toMatch(/lost the model's answer/);
      // Only the plan check was read again; no other planner was asked.
      expect(planStatus).toHaveBeenCalledWith(false);
      expect(r.turnRequests).toHaveLength(1);
      r.loop.close();
    },
  );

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

  it("keeps the plan header of a turn whose stream fails (1884 review)", async () => {
    const plan = { model: "gpt-6.1-terra", effort: "low", tier: "faster", asked: "ultrafast" };
    const server = new LiveAgentServer({
      place: async () => ({ httpBaseUrl: new URL("http://127.0.0.1:3773"), proof: "test-proof" }),
      token: async () => "test-token",
      fetch: async () =>
        new Response(`${JSON.stringify({ t: "text", v: "click 10 20" })}\n`, {
          status: 200,
          headers: {
            "content-type": "application/x-ndjson",
            "x-persi-plan-turn": JSON.stringify(plan),
          },
        }),
    });
    const result = await server.turn({} as never, new AbortController().signal, () => undefined);
    expect(result).toEqual({ ok: false, error: "no_end", plan });
  });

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

  it("passes the plan's saved-speed mark through to the setup window, and reads it as saved when absent", async () => {
    const reading = {
      state: "ready",
      sentence: "s",
      next: "n",
      action: "none",
      model: "gpt-6.1-terra",
      effort: "low",
      version: "0.177.3",
      resetsAtMs: null,
      checkedAtMs: 1,
      tier: "standard",
      models: [],
    };
    const plan = (body: unknown) =>
      new LiveAgentServer({
        place: async () => ({ httpBaseUrl: new URL("http://127.0.0.1:3773"), proof: "test-proof" }),
        token: async () => "test-token",
        fetch: async () =>
          new Response(JSON.stringify(body), {
            status: 200,
            headers: { "content-type": "application/json" },
          }),
      }).planStatus(false);
    // A speed never saved stays unsaved across the hop, so a first setup can suggest Faster.
    const fresh = await plan({ ...reading, tierSaved: false });
    expect(fresh.ok && fresh.value.tierSaved).toBe(false);
    // An older service sends no mark: counted as saved, so nothing is preselected over it.
    const older = await plan(reading);
    expect(older.ok && older.value.tierSaved).toBe(true);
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
      await vi.waitFor(() => expect(other.rows).toHaveLength(1));
      // In Act a plan that did nothing for a request to act gets one corrective turn.
      expect(other.turnRequests).toHaveLength(mode === "act" ? 2 : 1);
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
  it("resizes the front window in VS Code with no model and says what it found", async () => {
    // VS Code is a terminal host whose focus is often unknown: no key, only the window step.
    const code = () =>
      frameBody({ app: { name: "Code", bundleId: "com.microsoft.VSCode", pid: 9 } });
    for (const [text, reason, said, outcome] of [
      ["Maximize VS Code", undefined, undefined, "done"],
      ["maximize", "already_full", "It is already full screen.", "done"],
      [
        "maximize",
        "already_filled",
        "This app has no full screen, and the window already fills the screen.",
        "done",
      ],
      [
        "full screen",
        "filled_instead",
        "This app has no full screen, so I filled the screen.",
        "done",
      ],
      [
        "make it bigger",
        "at_largest",
        "Full screen, or fill the screen and keep the menu bar?",
        "refused",
      ],
      ["fill the screen", "not_resizable", "The Code window cannot change size.", "refused"],
    ] as const) {
      const r = loopRig("act", {
        answers: {
          observe: code,
          act: () =>
            outcome === "done"
              ? { outcome, t: 30, ...(reason ? { reason } : {}) }
              : { outcome, t: 30, reason: reason! },
        },
      });
      r.typed(text);
      await vi.waitFor(() => expect(r.rows).toHaveLength(1));
      expect(
        r.sent.filter((s) => s.op === "act"),
        text,
      ).toHaveLength(1);
      expect(
        r.sent.find((s) => s.op === "act"),
        text,
      ).toMatchObject({ command: { verb: "window" } });
      expect(r.rows[0]?.outcome, text).toBe(outcome);
      const says = r.sent.filter((s) => s.op === "say").map((s) => (s as { text: string }).text);
      expect(says, text).toEqual(said ? [said] : []);
      expect(r.server.turn, text).not.toHaveBeenCalled();
    }
  });
  it("lets the planner resize the window instead of clicking its buttons", async () => {
    const r = loopRig("act", {
      answers: {
        observe: () =>
          frameBody({ app: { name: "Code", bundleId: "com.microsoft.VSCode", pid: 9 } }),
      },
      turns: [stream("window full\ndone\n")],
    });
    r.typed("maximize Visual Studio Code");
    await vi.waitFor(() => expect(r.rows).toHaveLength(1));
    expect(r.sent.filter((s) => s.op === "act")).toMatchObject([
      { command: { verb: "window", action: "full" }, dryRun: false },
    ]);
    expect(r.rows[0]?.outcome).toBe("done");
  });
  it("puts the window back, and takes undo that as the window only right after a window step", async () => {
    const r = loopRig("act");
    r.typed("make it bigger");
    await vi.waitFor(() => expect(r.rows).toHaveLength(1));
    r.typed("put it back");
    await vi.waitFor(() => expect(r.rows).toHaveLength(2));
    expect(r.sent.filter((s) => s.op === "act").map((s) => s.op === "act" && s.command)).toEqual([
      { verb: "window", action: "bigger" },
      { verb: "window", action: "restore" },
    ]);
    // Any later real step that is not a window step ends that: "undo that" goes to the planner.
    const typed = loopRig("act", { turns: [stream("done\n"), stream("done\n")] });
    typed.typed("make it bigger");
    await vi.waitFor(() => expect(typed.rows).toHaveLength(1));
    typed.typed("type hello world");
    await vi.waitFor(() => expect(typed.rows).toHaveLength(2));
    const asked = typed.turnRequests.length;
    typed.typed("undo that");
    await vi.waitFor(() => expect(typed.rows).toHaveLength(3));
    expect(
      typed.sent.filter((s) => s.op === "act").map((s) => s.op === "act" && s.command.verb),
    ).toEqual(["window", "type"]);
    expect(typed.turnRequests.length).toBeGreaterThan(asked);
    // t93: "put it back" with nothing to put back (t91: after a clicked tab, with the resize
    // refused) asks only the helper, which says so. Nothing is planned or pressed.
    const later = loopRig("act", {
      answers: { act: () => ({ outcome: "refused", t: 30, reason: "nothing_to_restore" }) },
      turns: [stream("done\n"), stream("done\n")],
    });
    later.typed("put it back");
    await vi.waitFor(() => expect(later.rows).toHaveLength(1));
    expect(
      later.sent.filter((s) => s.op === "act").map((s) => s.op === "act" && s.command),
    ).toEqual([{ verb: "window", action: "restore" }]);
    expect(later.server.turn).not.toHaveBeenCalled();
    expect(
      later.sent.filter((m) => m.op === "say").map((m) => (m as { text: string }).text),
    ).toEqual(["I haven't resized the Safari window, so there is nothing to put back."]);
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
      // Nothing is pressed by name; the planner looks instead of handing it back to the person,
      // and a plan that did nothing gets one corrective turn.
      expect(r.server.turn).toHaveBeenCalledTimes(2);
      expect(r.sent.filter((x) => x.op === "say")).toMatchObject([{ text: NOTHING_DONE_TEXT }]);
      expect(r.count("act")).toBe(0);
    }
  });

  it("says what blocks an action that did not happen in Persi's words, never GPT-Live's", async () => {
    const r = loopRig("act", {
      answers: { observe: () => frameBody({ controlsComplete: false }) },
      turns: [stream('say "The Edit button is greyed out."\ndone\n')],
    });
    r.typed("click Edit");
    await vi.waitFor(() => expect(r.rows).toHaveLength(1));
    // A said line is the answer: no corrective turn, and nothing was pressed.
    expect(r.server.turn).toHaveBeenCalledTimes(1);
    expect(r.count("act")).toBe(0);
    expect(r.rows[0]).toMatchObject({ outcome: "asked" });
    expect(r.spoken).toEqual([{ text: "The Edit button is greyed out.", kind: "exact" }]);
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
    // Two controls of one name: the planner looks, nothing is pressed by name. Its plan did
    // nothing, so it gets one corrective turn.
    expect(r.server.turn).toHaveBeenCalledTimes(2);
    expect(r.count("act")).toBe(0);
    r.typed("click Send");
    await vi.waitFor(() => expect(r.rows).toHaveLength(2));
    expect(r.count("confirm")).toBe(1);
    expect(r.count("act")).toBe(0);
    expect(r.server.turn).toHaveBeenCalledTimes(2);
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

  it("leaves an open approval card alone when speech arrives, except for a stop phrase", async () => {
    const confirm = Promise.withResolvers<object>();
    const r = loopRig("act", {
      answers: { confirm: () => confirm.promise },
      turns: [stream("press return\nclick 10 20\n"), stream("done\n")],
    });
    r.typed("send the reply to Anna");
    await vi.waitFor(() => expect(r.count("confirm")).toBe(1));
    await flush();
    r.loop.handle({ event: "partial", utterance: 1, revision: 1, text: "yes" });
    r.loop.handle({ event: "final", utterance: 1, revision: 2, text: "yes do it" });
    await flush();
    expect(r.count("cancel")).toBe(0);
    expect(r.server.turn).toHaveBeenCalledTimes(1);
    expect(r.shown).toContainEqual(
      expect.objectContaining({
        state: "waiting",
        label: CONFIRM_SPEECH_TEXT,
      }),
    );
    // A second utterance started while the card was open never overtakes after Approve.
    r.loop.handle({ event: "partial", utterance: 2, revision: 1, text: "okay yes" });
    confirm.resolve({ answer: "approve" });
    r.loop.handle({ event: "final", utterance: 2, revision: 2, text: "okay yes" });
    await vi.waitFor(() => expect(r.rows).toHaveLength(1));
    expect(r.count("cancel")).toBe(0);
    const effects = r.sent.filter((body) => body.op === "act" || body.op === "fly");
    expect(effects.map((body) => (body.op === "act" ? body.command.verb : "fly"))).toEqual([
      "press",
      "fly",
      "click",
    ]);
  });

  it("cancels an open approval card on a spoken stop phrase and ignores a late approve", async () => {
    const confirm = Promise.withResolvers<object>();
    const r = loopRig("act", {
      answers: { confirm: () => confirm.promise },
      turns: [stream("press return\n"), stream("done\n")],
    });
    r.typed("send the reply to Anna");
    await vi.waitFor(() => expect(r.count("confirm")).toBe(1));
    r.loop.handle({ event: "final", utterance: 1, revision: 1, text: "stop" });
    await vi.waitFor(() => expect(r.rows).toHaveLength(1));
    expect(r.count("cancel")).toBe(1);
    expect(r.rows[0]?.outcome).toBe("stopped");
    confirm.resolve({ answer: "approve" });
    await flush();
    expect(r.count("act")).toBe(0);
  });

  it("sends no act and speaks timeout text when an approval card times out", async () => {
    const r = loopRig("act", {
      answers: { confirm: () => ({ answer: "timeout" }) },
      turns: [stream("press return\n"), stream("done\n")],
    });
    r.typed("send the reply to Anna");
    await vi.waitFor(() => expect(r.rows).toHaveLength(1));
    expect(r.count("act")).toBe(0);
    expect(r.sent).toContainEqual(
      expect.objectContaining({ op: "say", text: CONFIRM_TIMEOUT_TEXT }),
    );
  });

  it("still lets typed input overtake an open approval card", async () => {
    const confirm = Promise.withResolvers<object>();
    const r = loopRig("act", {
      answers: { confirm: () => confirm.promise },
      turns: [stream("press return\n"), stream("done\n")],
    });
    r.typed("send the reply to Anna");
    await vi.waitFor(() => expect(r.count("confirm")).toBe(1));
    r.typed("check my notes");
    await vi.waitFor(() => expect(r.count("cancel")).toBe(1));
    confirm.resolve({ answer: "cancel" });
    await vi.waitFor(() => expect(r.rows.length).toBeGreaterThanOrEqual(2));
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

  it.each([true, false])(
    "waits for the release before resuming after a takeover (released %s)",
    async (released) => {
      const pending = Promise.withResolvers<object>();
      const drain = Promise.withResolvers<object>();
      const r = loopRig("act", {
        answers: { act: () => pending.promise, cancel: () => drain.promise },
        turns: [stream("click 10 20\n"), stream("done\n")],
      });
      r.typed("show me the first result");
      await vi.waitFor(() => expect(r.count("act")).toBe(1));
      r.loop.handle({ event: "takeover" });
      await flush();
      expect(r.count("cancel")).toBe(1);
      const looks = r.count("observe");
      r.loop.handle({ event: "idle" });
      await flush();
      // Nothing looks or plans while the helper may still hold the click.
      expect(r.count("observe")).toBe(looks);
      expect(r.turnRequests).toHaveLength(1);
      drain.resolve({ stopped: true, released });
      pending.resolve({ outcome: "cancelled", t: 17 });
      if (released) {
        await vi.waitFor(() => expect(r.count("observe")).toBeGreaterThan(looks));
      } else {
        await vi.waitFor(() => expect(r.rows).toHaveLength(1));
        expect(r.rows[0]?.outcome).toBe("unverified");
        expect(r.count("observe")).toBe(looks);
        expect(r.turnRequests).toHaveLength(1);
      }
      r.loop.close();
    },
  );

  it("never retries an unknown effect and ends at once with the doubt (H10)", async () => {
    const r = loopRig("act", {
      answers: { act: () => ({ outcome: "unknown_effect", reason: "ack_timeout", t: 20 }) },
      turns: [stream("click 10 20\nclick 30 40\n"), stream('say "It opened."\ndone\n')],
    });
    r.typed("show me the first result");
    await vi.waitFor(() => expect(r.rows).toHaveLength(1));
    expect(r.count("act")).toBe(1);
    // Initial view and the anonymous click focus check. Before 1884 a look-only turn followed,
    // whose words could never be spoken: 2 planner turns and 3 looks for the same ending.
    expect(r.count("observe")).toBe(2);
    expect(r.server.turn).toHaveBeenCalledTimes(1);
    expect(r.sent.flatMap((body) => (body.op === "say" ? [body.text] : []))).toEqual([UNSURE_TEXT]);
    // The log names the helper path beside the code: the tap never saw the last event.
    expect(r.rows[0]).toMatchObject({
      outcome: "unverified",
      turns: 1,
      refusals: ["unknown_effect"],
      refusalDetails: ["ack_timeout"],
    });
  });

  it.each(["focus_changed", "cancelled", "focus_unverified", "typing_deadline", "target_changed"])(
    "logs an unknown effect as unknown_effect whatever its helper path (%s)",
    async (reason) => {
      const r = loopRig("act", {
        answers: { act: () => ({ outcome: "unknown_effect", reason, t: 20 }) },
        turns: [stream("click 10 20\n"), stream("done\n")],
      });
      r.typed("show me the first result");
      await vi.waitFor(() => expect(r.rows).toHaveLength(1));
      expect(r.count("act")).toBe(1);
      expect(r.rows[0]).toMatchObject({
        outcome: "unverified",
        refusals: ["unknown_effect"],
        refusalDetails: [reason],
      });
    },
  );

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

  it("writes one timing entry per planner turn: look, plan, check, model and tier (1884)", async () => {
    const r = loopRig("act", {
      grants: () => ({ grant: { ...grant, decider: "planner" }, check: async () => true }),
      server: (base) => ({
        ...base,
        decide: async (request: { command: string }) => {
          r.clock.now += 300;
          return { command: request.command, score: 0 };
        },
      }),
      answers: {
        observe: () => {
          r.clock.now += 40;
          return frameBody({});
        },
      },
      turns: [
        async (onChunk) => {
          r.clock.now += 700;
          onChunk({ t: "timing", headersMs: 120, firstTokenMs: 650 });
          onChunk({ t: "text", v: "click 10 20\n" });
          return {
            ok: true,
            end: { reason: "stop" },
            plan: { model: "gpt-6.1-terra", effort: "low", tier: "faster", asked: "ultrafast" },
          };
        },
        stream('done "Opened it."\n'),
      ],
    });
    r.typed("show me the first result");
    await vi.waitFor(() => expect(r.rows.length).toBeGreaterThan(0));
    const turns = r.rows[0]?.turnsMs;
    expect(turns).toHaveLength(2);
    // Ultrafast was asked for and Faster ran: the step-down is in the log, stage by stage.
    expect(turns?.[0]?.plan).toBeGreaterThanOrEqual(700);
    expect(turns?.[0]).toEqual({
      grant: 0,
      look: 40,
      plan: turns?.[0]?.plan,
      firstText: 700,
      service: { headers: 120, firstToken: 650 },
      checks: [300],
      model: "gpt-6.1-terra",
      effort: "low",
      asked: "ultrafast",
      tier: "faster",
      end: "stop",
    });
    expect(turns?.[1]).toMatchObject({ look: 40, end: "stop" });
    expect(turns?.[1]).not.toHaveProperty("model");

    // A step that ends the request while the stream still runs leaves no plan time, never a 0.
    const cut = loopRig("act", {
      answers: { act: () => ({ outcome: "stopped", t: 20 }) },
      turns: [
        async (onChunk, signal) => {
          onChunk({ t: "text", v: "click 10 20\n" });
          await new Promise((resolve) => signal.addEventListener("abort", resolve));
          return { ok: false, error: "aborted" };
        },
      ],
    });
    cut.typed("show me the first result");
    await vi.waitFor(() => expect(cut.rows).toHaveLength(1));
    expect(cut.rows[0]?.outcome).toBe("stopped");
    expect(cut.rows[0]?.turnsMs).toHaveLength(1);
    expect(cut.rows[0]?.turnsMs?.[0]).not.toHaveProperty("plan");
    expect(cut.rows[0]?.turnsMs?.[0]).not.toHaveProperty("end");
  });

  it("keeps the model and tier in the timing entry of a turn whose stream failed (1884 review)", async () => {
    const r = loopRig("act", {
      turns: [
        async (onChunk) => {
          onChunk({ t: "text", v: "click 10 20\n" });
          return {
            ok: false,
            error: "no_end",
            plan: { model: "gpt-6.1-terra", effort: "low", tier: "faster" },
          };
        },
      ],
    });
    r.typed("show me the first result");
    await vi.waitFor(() => expect(r.rows).toHaveLength(1));
    expect(r.rows[0]?.turnsMs?.[0]).toMatchObject({
      model: "gpt-6.1-terra",
      effort: "low",
      tier: "faster",
      end: "no_end",
    });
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

  it("presses a counted key as one local step with no model (t98)", async () => {
    const r = loopRig("act", { capabilities: ["focusFrame"] });
    r.typed("press tab 3 times");
    await vi.waitFor(() => expect(r.rows).toHaveLength(1));
    expect(r.sent[0]).toMatchObject({ op: "observe", elements: "focus", yield: "persi" });
    expect(r.sent.filter((m) => m.op === "observe" && m.elements === false)).toHaveLength(3);
    expect(r.server.turn).not.toHaveBeenCalled();
    expect(r.sent.filter((body) => body.op === "act").map((body) => body.command)).toEqual([
      { verb: "press", keys: ["tab"] },
      { verb: "press", keys: ["tab"] },
      { verb: "press", keys: ["tab"] },
    ]);
    expect(r.rows[0]).toMatchObject({ kind: "instant", outcome: "done" });
  });

  it("keeps the original focus pin and refuses a changed field before instant typing", async () => {
    const r = loopRig("act", {
      capabilities: ["focusFrame", "facts"],
      answers: {
        observe: (body) =>
          frameBody({
            elements: [],
            focused: textFocus(
              body.op === "observe" && body.elements === "focus" ? "Search" : "Message",
            ),
          }),
      },
    });
    r.typed("type apples");
    await flush();
    expect(r.sent.filter((m) => m.op === "observe").map((m) => m.elements)).toEqual([
      "focus",
      false,
    ]);
    expect(r.count("act")).toBe(0);
    expect(r.count("say")).toBe(1);
    expect(r.server.turn).not.toHaveBeenCalled();
  });

  it("does not call an instant scroll done when nothing on screen moved", async () => {
    const r = loopRig("act", {
      capabilities: ["focusFrame"],
      answers: { waitChange: () => ({ changed: false, t: 30 }) },
    });
    r.typed("scroll down");
    await vi.waitFor(() => expect(r.rows).toHaveLength(1));
    expect(r.sent[0]).toMatchObject({ op: "observe", elements: true, yield: "persi" });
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

  it("ends five scrolls at the bottom with no refusal, and skips the scrolls past it (t98)", async () => {
    let waits = 0;
    const r = rig("act", {
      answers: { waitChange: () => ({ changed: ++waits <= 3, t: 30 }) },
      // Each at its own point, so they are not joined into one scroll.
      turns: [
        stream(
          `${[200, 210, 220, 230, 240].map((y) => `scroll 100 ${y} 0 300\n`).join("")}done "Scrolled down."\n`,
        ),
      ],
    });
    r.typed("scroll down in the chat 5 times");
    await vi.waitFor(() => expect(r.rows).toHaveLength(1));
    expect(r.count("act")).toBe(4);
    expect(r.turnRequests).toHaveLength(1);
    expect(r.rows[0]).toMatchObject({ outcome: "done" });
    expect(says(r).join(" ")).toContain(SCROLL_END_TEXT);
    expect(says(r).join(" ")).not.toContain("not sure");
    // "Nothing more to scroll" reports less than asked: GPT-Live never rewords it.
    expect(r.spoken.find((line) => line.text === SCROLL_END_TEXT)?.kind).toBe("exact");
    expect(r.spoken.find((line) => line.text === "Scrolled down.")?.kind).toBe("result");
  });

  it("joins scrolls in a row at one point into one scroll with one proof (t98)", async () => {
    const r = rig("act", {
      turns: [
        stream(
          `${"scroll 100 200 0 300\n".repeat(5)}scroll 100 200 0 -300\nscroll 100 200 300 0\ndone\n`,
        ),
      ],
    });
    r.typed("scroll down in the chat 5 times");
    await vi.waitFor(() => expect(r.rows).toHaveLength(1));
    expect(r.sent.filter((body) => body.op === "act").map((body) => body.command)).toEqual([
      { verb: "scroll", x: 100, y: 200, dx: 0, dy: 1500 },
      { verb: "scroll", x: 100, y: 200, dx: 0, dy: -300 },
      { verb: "scroll", x: 100, y: 200, dx: 300, dy: 0 },
    ]);
    expect(r.count("waitChange")).toBe(3);
    expect(r.rows[0]).toMatchObject({ outcome: "done" });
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
    // Two points, so the scrolls are not joined into one (t98).
    const r = rig("act", { turns: [stream("scroll 100 200 0 300\nscroll 100 210 0 300\ndone\n")] });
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

  it("asks at the grant's check threshold and runs just below it", async () => {
    const cases = (["openai-decisions", "planner"] as const).flatMap((decider) => [
      [decider, riskConfirmFor(decider), true] as const,
      [decider, riskConfirmFor(decider) - 0.01, false] as const,
    ]);
    for (const [decider, score, asks] of cases) {
      const r = rig("act", {
        grants: () => ({ grant: { ...grant, decider }, check: async () => true }),
        server: (base) => ({
          ...base,
          decide: vi.fn(async (request) => ({ command: request.command, score })),
        }),
        answers: {
          observe: () =>
            frameBody({
              elements: [{ n: 4, role: "AXButton", name: "Archive", x: 0, y: 0, w: 9, h: 9 }],
            }),
          confirm: () => ({ answer: "deny" }),
        },
        turns: [stream("press #4\n")],
      });
      r.typed("delete the old newsletters");
      await vi.waitFor(() => expect(r.rows).toHaveLength(1));
      expect(
        r.sent.some((body) => body.op === "confirm"),
        `${decider} ${score}`,
      ).toBe(asks);
      expect(r.count("act"), `${decider} ${score}`).toBe(asks ? 0 : 1);
    }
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

  it("counts a high score on a named browser control, and a silent check asks too (AC-16)", async () => {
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
    // A check that did not answer grants nothing: the named control the score counts for asks.
    const silent = run(null);
    silent.typed("tidy up this list");
    await vi.waitFor(() => expect(silent.rows).toHaveLength(1));
    expect(silent.count("confirm")).toBe(1);
    expect(silent.count("act")).toBe(0);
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
    // A second plan of one utterance waits twice as long for the words to settle.
    r.advance(720);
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

  it("reads a key pressed after typed text as typing, so a split shell command is refused", async () => {
    const r = rig("act", {
      answers: { observe: () => frameBody({ focused: textFocus("Command") }) },
      turns: [stream('type "rm -rf"\npress space\npress /\n'), stream("done\n")],
    });
    r.typed("clean up the build folder in this web console");
    await vi.waitFor(() => expect(r.rows).toHaveLength(1));
    const acts = r.sent.flatMap((body) => (body.op === "act" ? [body.command.verb] : []));
    expect(acts).toEqual(["type", "press"]);
    expect(r.turnRequests[1]?.feedback).toContain("typed text");
  });

  it("never lets a low score stop a routine step", async () => {
    // A high score, or a missing one, does count here: see "counts a high score on a named
    // browser control".
    const r = rig("act", {
      grants: () => ({ grant: { ...grant, decider: "planner" }, check: async () => true }),
      server: (base) => ({
        ...base,
        decide: vi.fn(async (request) => ({ command: request.command, score: 0.3 })),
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
    // t93: the only step never ran, so the ending says it was not done and why, not a doubt.
    expect(refused.rows[0]).toMatchObject({ outcome: "refused" });
    expect(says(refused)).toEqual([notDoneText("person_input")]);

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
    expect(says(spoken)).toEqual([notDoneText("person_input")]);
    expect(spoken.rows[0]).toMatchObject({ outcome: "refused" });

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
      // t93: the open looks again for a few seconds before it gives up.
      for (let i = 0; i < 40 && duplicate.rows.length === 0; i++) {
        await flush();
        duplicate.advance(OPEN_PEEK_MS);
      }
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
      turns: [stream("click 10 20\n"), stream('done "Clicked it."\n')],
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

  it.each([
    ["bound", { changed: true, by: "element", atTarget: true, t: 30 }],
    ["unbound", { changed: true, by: "element", t: 30 }],
    ["lost", { changed: false, lost: true, t: 30 }],
  ] as const)("requires a bound comparison for an element write (%s)", async (kind, reply) => {
    const r = loopRig("act", {
      capabilities: ["waitTarget"],
      answers: {
        observe: () =>
          frameBody({
            focused: textFocus("Name"),
            elements: [{ n: 2, name: "Name", role: "AXTextField", x: 60, y: 30, w: 180, h: 30 }],
          }),
        waitChange: () => reply,
      },
      turns: [stream('type #2 "apples"\ndone\n')],
    });
    r.typed("fill the name field");
    await vi.waitFor(() => expect(r.rows).toHaveLength(1));
    expect(r.sent.find((body) => body.op === "waitChange")).toMatchObject({
      obs: "obs-1",
      element: 2,
    });
    expect(r.rows[0]?.outcome).toBe(kind === "bound" ? "done" : "unverified");
  });

  it("reads focus again before typing into an element after a click cleared it", async () => {
    const code = { name: "Code", bundleId: "com.microsoft.VSCode", pid: 9 };
    const r = loopRig("act", {
      answers: {
        observe: () =>
          frameBody({
            app: code,
            focused: textFocus("Editor", "AXTextArea"),
            elements: [
              { n: 1, name: "Explorer", role: "AXButton", x: 300, y: 30, w: 80, h: 30 },
              { n: 2, name: "Search files", role: "AXTextField", x: 60, y: 30, w: 180, h: 30 },
            ],
          }),
      },
      turns: [stream('press #1\ntype #2 "apples"\n'), stream("done\n")],
    });
    r.typed("find apples in the files");
    await vi.waitFor(() => expect(r.rows).toHaveLength(1));
    // Judged on the focus read just now, not on the unknown focus the click left behind.
    const acts = r.sent.flatMap((body) => (body.op === "act" ? [body.command.verb] : []));
    expect(acts).toEqual(["pressElement", "typeElement"]);
  });

  it("reads a stale frame again before a later step of the same turn", async () => {
    let acted = 0;
    const r = loopRig("act", {
      answers: {
        observe: () =>
          frameBody({
            app: { name: "Safari", bundleId: "com.apple.Safari", pid: acted > 0 ? 8 : 7 },
          }),
        act: () => {
          acted++;
          // The first step took a while: what the second was planned on is old now.
          r.clock.now += 1_000;
          return { outcome: "done", t: 20 };
        },
      },
      turns: [stream("press #1\npress #1\n"), stream("done\n")],
    });
    r.typed("press search twice");
    await vi.waitFor(() => expect(r.rows).toHaveLength(1));
    expect(acted).toBe(1);
  });

  it("still opens a page after a step that changed the front window", async () => {
    let acted = 0;
    const r = loopRig("act", {
      answers: {
        observe: () =>
          frameBody({
            app: { name: "Safari", bundleId: "com.apple.Safari", pid: acted > 0 ? 8 : 7 },
          }),
        act: () => {
          acted++;
          r.clock.now += 1_000;
          return { outcome: "done", t: 20 };
        },
      },
      turns: [stream('press cmd+n\nvisit "https://example.com"\n'), stream("done\n")],
    });
    r.typed("set up a fresh browser window for the demo page");
    await vi.waitFor(() => expect(r.rows).toHaveLength(1));
    // Opening a page puts nothing into the front window, so a new window is no reason to stop.
    const acts = r.sent.flatMap((body) => (body.op === "act" ? [body.command.verb] : []));
    expect(acts).toEqual(["press", "visit"]);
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

describe("sharing only one app", () => {
  const grants = () => ({
    grant: { ...grant, decider: "planner" as const, share: safariShare },
    check: async () => true,
  });
  const says = (r: ReturnType<typeof loopRig>) =>
    r.sent.flatMap((body) => (body.op === "say" ? [body.text] : []));

  it("treats a bad app list as empty before resolving any icons", async () => {
    const icon = vi.fn(async () => null);
    const { kind: _kind, ...app } = safariShare;
    const read = (apps: unknown[]) =>
      shareableApps(
        async () => "helper",
        icon,
        async () => JSON.stringify({ apps }),
      );
    expect(await read([app, { ...app, path: "/tmp/../Notes.app" }])).toEqual([]);
    expect(await read([app, { ...app, bundleId: "com.apple.keychainaccess" }])).toEqual([]);
    expect(await read(Array(31).fill(app))).toEqual([]);
    expect(
      await shareableApps(
        async () => "helper",
        icon,
        async () => {
          throw new Error("timeout");
        },
      ),
    ).toEqual([]);
    expect(icon).not.toHaveBeenCalled();
    expect(await read([app, app])).toEqual([{ ...app, icon: null }]);
    expect(icon).toHaveBeenCalledTimes(1);
  });

  it("sends no picture, text or checks from another app, including when the helper withholds a look", async () => {
    for (const [reply, line] of [
      [{ withheld: "shared_app_away" }, "I can't see Safari right now."],
      [{ withheld: "other_app" }, "I'm only using Safari."],
      [
        frameBody({ app: { name: "Notes", bundleId: "com.apple.Notes", pid: 28 } }),
        "I'm only using Safari.",
      ],
    ] as const) {
      const r = loopRig("act", { grants, answers: { observe: () => reply } });
      r.typed("explain the colors on this page");
      await vi.waitFor(() => expect(r.rows).toHaveLength(1));
      expect(says(r)).toContain(line);
      expect(r.turnRequests).toEqual([]);
      expect(r.server.decide).not.toHaveBeenCalled();
      expect(r.count("act")).toBe(0);
    }
  });

  it("does not look up installed apps, folders or files and blocks cross-app plans before checking them", async () => {
    for (const task of ["open Notes", "open notes.txt", "make this look better"]) {
      const installedApp = vi.fn(async () => true);
      const r = loopRig("act", {
        grants,
        installedApp,
        capabilities: ["apps", "files", "folders", "openContext"],
        turns: [stream("press cmd+tab\ndone\n")],
      });
      r.typed(task);
      await vi.waitFor(() => expect(r.rows).toHaveLength(1));
      expect(says(r)).toContain("I'm only using Safari.");
      expect(r.turnRequests.length).toBe(task.startsWith("open") ? 0 : 1);
      expect(installedApp).not.toHaveBeenCalled();
      expect(r.ops()).not.toContain("apps");
      expect(r.ops()).not.toContain("folders");
      expect(r.count("act")).toBe(0);
      expect(r.server.decide).not.toHaveBeenCalled();
      expect(JSON.stringify([r.turnRequests, r.rows])).not.toContain(safariShare.path);
    }
  });

  it("drops an in-flight observation if a re-grant changed the share before it returned", async () => {
    const live: LoopGrants & { grant: LiveAgentGrant } = grants();
    const r = loopRig("act", {
      grants: () => live,
      answers: {
        observe: () => {
          live.grant = grant;
          return frameBody();
        },
      },
    });
    r.typed("explain what I am looking at");
    await vi.waitFor(() => expect(r.rows).toHaveLength(1));
    expect(r.turnRequests).toEqual([]);
    expect(r.server.decide).not.toHaveBeenCalled();
    expect(r.count("act")).toBe(0);
  });

  // The first look, the check before the keys, and the look after a pointer move.
  it.each([
    ["the check before the keys", "press cmd+c\ndone\n", 1],
    ["the look after a pointer move", "move 10 20\ndone\n", 1],
    ["the first look", "done\n", 0],
  ] as const)(
    "ends cleanly outside the shared app when a protected app is in front at %s",
    async (_, plan, at) => {
      const safari = frameBody({ app: { name: "Safari", bundleId: "com.apple.Safari", pid: 7 } });
      let looks = 0;
      const r = loopRig("act", {
        grants,
        turns: [stream(plan)],
        answers: {
          observe: () => (looks++ < at ? safari : { withheld: "denied_app" }),
          facts: () => ({ withheld: "denied_app" }),
        },
      });
      r.typed("copy this");
      await vi.waitFor(() => expect(r.rows).toHaveLength(1));
      expect(says(r)).toContain("I'm only using Safari.");
      expect(says(r).join(" ")).not.toContain("protected");
      expect(says(r).join(" ")).not.toContain("could not be checked");
      expect(r.rows[0]?.outcome).toBe("refused");
      expect(JSON.stringify(r.rows)).not.toContain("denied_app");
      r.loop.close();
    },
  );

  it("says the same for a protected app as for any other app when asked to change a window", async () => {
    const run = async (withheld: "denied_app" | "other_app") => {
      const r = loopRig("act", {
        grants,
        capabilities: ["focusFrame", "windowTargets", "showInput"],
        answers: { windowTargets: () => ({ withheld }) },
      });
      r.typed("Make it bigger");
      await vi.waitFor(() => expect(r.rows).toHaveLength(1));
      r.loop.close();
      return { says: says(r), labels: r.labels, rows: JSON.stringify(r.rows) };
    };
    const denied = await run("denied_app");
    expect(denied).toEqual(await run("other_app"));
    expect(denied.says).toEqual(["I'm only using Safari."]);
    expect(denied.rows).not.toContain("denied_app");
  });

  it("ends a request on the native app boundary and never re-plans after refusal", async () => {
    const r = loopRig("act", {
      grants,
      answers: { act: () => ({ outcome: "refused", reason: "other_app", t: 30 }) },
    });
    r.typed("next tab");
    await vi.waitFor(() => expect(r.rows).toHaveLength(1));
    expect(says(r)).toEqual(["I'm only using Safari."]);
    expect(r.count("act")).toBe(1);
    expect(r.turnRequests).toEqual([]);
    expect(r.rows[0]?.outcome).toBe("refused");
  });
});

describe("pauses, memory and plans that do nothing", () => {
  const says = (r: ReturnType<typeof loopRig>) =>
    r.sent.flatMap((body) => (body.op === "say" ? [body.text] : []));
  /** A turn that writes `text` only once `gate` opens, as a planner still thinking. */
  const gated =
    (gate: Promise<void>, text: string): TurnScript =>
    async (onChunk, signal) => {
      await gate;
      if (signal.aborted) return { ok: true, end: { reason: "cancelled" } };
      onChunk({ t: "text", v: text });
      return { ok: true, end: { reason: "stop" } };
    };
  const final = (r: ReturnType<typeof loopRig>, utterance: number, text: string) =>
    r.loop.handle({ event: "final", utterance, revision: 9, text });
  const partial = (r: ReturnType<typeof loopRig>, utterance: number, text: string) =>
    r.loop.handle({ event: "partial", utterance, revision: 1, text });

  it("finishes a sentence split by a pause instead of answering half of it", async () => {
    const thinking = Promise.withResolvers<void>();
    const r = loopRig("act", {
      turns: [
        gated(thinking.promise, 'say "I can\'t identify the application."\ndone\n'),
        stream("click 600 600\ndone\n"),
      ],
    });
    final(r, 1, "type hello into the");
    await vi.waitFor(() => expect(r.turnRequests).toHaveLength(1));
    r.advance(900);
    partial(r, 2, "search");
    final(r, 2, "search field");
    thinking.resolve();
    await vi.waitFor(() => expect(r.rows).toHaveLength(1));
    // One request, with the joined words, and nothing said about the fragment.
    expect(r.turnRequests).toHaveLength(2);
    expect(r.turnRequests[1]).toMatchObject({
      task: "type hello into the search field",
      transcripts: ["type hello into the", "search field"],
    });
    expect(says(r).join(" ")).not.toMatch(/identify/);
    expect(r.rows[0]).toMatchObject({ outcome: "done", verbs: ["click"], joined: 1 });
  });

  it("holds the fragment's first step while new speech is open, and goes on when it is dropped", async () => {
    // A one-word partial, and one long enough to start a plan on partial speech.
    for (const words of ["um", "left of it"]) {
      const r = loopRig("act", { turns: [stream("click 600 600\ndone\n")] });
      final(r, 1, "click the button to the");
      partial(r, 2, words);
      await vi.waitFor(() => expect(r.turnRequests).toHaveLength(1));
      r.advance(1_000);
      await flush();
      await flush();
      expect(r.count("act"), words).toBe(0);
      expect(r.server.turn, words).toHaveBeenCalledTimes(1);
      // The new speech came to nothing: the held step runs on the request it was planned for.
      final(r, 2, "");
      await vi.waitFor(() => expect(r.rows).toHaveLength(1));
      expect(r.count("act"), words).toBe(1);
      expect(r.server.turn, words).toHaveBeenCalledTimes(1);
      expect(r.rows[0], words).toMatchObject({ outcome: "done", verbs: ["click"] });
    }
  });

  it("joins only speech that finishes the sentence, never a complete request or a refusal", async () => {
    // A complete question answers at once, and the next words are a request of their own.
    const r = loopRig("act", {
      turns: [stream('say "Google Chrome."\ndone\n'), stream("done\n")],
    });
    final(r, 1, "which application is this");
    partial(r, 2, "open");
    await vi.waitFor(() => expect(r.rows).toHaveLength(1));
    // t98: the app's name is answered on this Mac, from a look without elements.
    expect(says(r)).toEqual(["Safari is in front."]);
    // "close this window", a pause, then "don't": never one request that waives the pill.
    const held = Promise.withResolvers<void>();
    const close = loopRig("act", {
      answers: {
        observe: () =>
          frameBody({ app: { name: "TextEdit", bundleId: "com.apple.TextEdit", pid: 12 } }),
      },
      turns: [gated(held.promise, "press cmd+w\n"), stream("done\n")],
    });
    final(close, 1, "close this window");
    await vi.waitFor(() => expect(close.turnRequests).toHaveLength(1));
    close.advance(800);
    partial(close, 2, "don't");
    final(close, 2, "don't");
    held.resolve();
    await vi.waitFor(() => expect(close.turnRequests).toHaveLength(2));
    expect(close.turnRequests[1]?.task).toBe("don't");
  });

  it("never joins a request that already acted, and never repeats its step", async () => {
    const settle = Promise.withResolvers<object>();
    const r = loopRig("act", {
      answers: { waitChange: () => settle.promise },
      turns: [stream("click 600 600\ndone\n"), stream("done\n")],
    });
    final(r, 1, "click the button over");
    await vi.waitFor(() => expect(r.count("act")).toBe(1));
    r.advance(500);
    final(r, 2, "there");
    settle.resolve({ changed: true, atTarget: true, t: 30 });
    await vi.waitFor(() => expect(r.rows).toHaveLength(2));
    // Its click ran with no answer yet: never "stopped", which would tell the next plan it did not.
    expect(r.rows[0]).toMatchObject({ outcome: "unverified", verbs: ["click"] });
    expect(r.turnRequests[1]).toMatchObject({ task: "there", transcripts: ["there"] });
    expect(r.count("act")).toBe(1);
  });

  it("replaces on a correction or a late start, and stops at once on a stop word", async () => {
    for (const [second, gap] of [
      ["actually type bye there", 500],
      ["press the blue one", 2_500],
    ] as const) {
      const thinking = Promise.withResolvers<void>();
      const r = loopRig("act", {
        turns: [gated(thinking.promise, "done\n"), stream("click 600 600\ndone\n")],
      });
      final(r, 1, "click the button over");
      await vi.waitFor(() => expect(r.turnRequests).toHaveLength(1));
      r.advance(gap);
      partial(r, 2, second);
      final(r, 2, second);
      thinking.resolve();
      await vi.waitFor(() => expect(r.turnRequests).toHaveLength(2));
      expect(r.turnRequests[1]?.task, second).toBe(second);
      await vi.waitFor(() => expect(r.rows).toHaveLength(2));
      expect(r.rows[0]?.outcome, second).toBe("stopped");
    }
    const r = loopRig("act", { turns: [stream("click 600 600\ndone\n")] });
    final(r, 1, "click the button over");
    partial(r, 2, "and the");
    await vi.waitFor(() => expect(r.turnRequests).toHaveLength(1));
    partial(r, 2, "stop");
    await vi.waitFor(() => expect(r.rows).toHaveLength(1));
    expect(r.rows[0]?.outcome).toBe("stopped");
    expect(r.count("act")).toBe(0);
  });

  it("tells the planner what earlier requests asked, did and said, in memory only", async () => {
    const r = loopRig("act", {
      turns: [stream("click 600 600\ndone\n"), stream('say "Here."\ndone\n'), stream("done\n")],
    });
    r.typed("click the second result");
    await vi.waitFor(() => expect(r.rows).toHaveLength(1));
    r.typed("what is on this page?");
    await vi.waitFor(() => expect(r.rows).toHaveLength(2));
    r.typed("x".repeat(400));
    await vi.waitFor(() => expect(r.turnRequests).toHaveLength(3));
    expect(r.turnRequests[0]?.recent).toBeUndefined();
    expect(r.turnRequests[1]?.recent).toEqual([
      { request: "click the second result", outcome: "done (click)" },
    ]);
    expect(r.turnRequests[2]?.recent).toEqual([
      { request: "click the second result", outcome: "done (click)" },
      { request: "what is on this page?", outcome: "done (no action, talked)", said: "Here." },
    ]);
    for (let i = 0; i < 4; i++) {
      r.typed(`what is item ${i}?\nsecond line`);
      await vi.waitFor(() => expect(r.rows).toHaveLength(4 + i));
    }
    r.typed("one more question?");
    await vi.waitFor(() => expect(r.turnRequests).toHaveLength(8));
    const recent = r.turnRequests[7]!.recent!;
    expect(recent).toHaveLength(4);
    expect(recent.every((item) => item.request.length <= 300 && !/\n/.test(item.request))).toBe(
      true,
    );
  });

  it("gives a plan that did nothing for an action one corrective turn, and never claims done", async () => {
    const r = loopRig("act", {
      turns: [stream("point #1\ndone\n"), stream("click 600 600\ndone\n")],
    });
    r.typed("click the settings button");
    await vi.waitFor(() => expect(r.rows).toHaveLength(1));
    expect(r.turnRequests[1]?.feedback).toBe(NOTHING_DONE_FEEDBACK);
    expect(r.rows[0]).toMatchObject({ outcome: "done", verbs: ["click"], corrected: true });

    // A said reason is the answer: no second turn pushes the model to act on a guess.
    const blocked = loopRig("act", {
      turns: [stream('say "I don\'t see a report here."\ndone\n'), stream("click 600 600\n")],
    });
    blocked.typed("click the report link");
    await vi.waitFor(() => expect(blocked.rows).toHaveLength(1));
    expect(blocked.server.turn).toHaveBeenCalledTimes(1);
    expect(blocked.rows[0]).toMatchObject({ outcome: "asked", noAction: "talked" });
    expect(says(blocked)).toEqual(["I don't see a report here."]);

    const twice = loopRig("act", {
      turns: [
        stream('say "Done."\ndone\n'),
        stream('say "Chrome is not open on this display."\ndone\n'),
        stream("done\n"),
      ],
    });
    twice.typed("turn on dark mode");
    await vi.waitFor(() => expect(twice.rows).toHaveLength(1));
    expect(twice.server.turn).toHaveBeenCalledTimes(2);
    expect(twice.rows[0]).toMatchObject({ outcome: "asked", noAction: "talked", corrected: true });
    expect(says(twice)).toEqual(["Chrome is not open on this display."]);

    // A question, a request to show, or a question back to the person needs no correction.
    for (const [text, script, outcome] of [
      ["what is on this page?", 'say "A list of flights."\ndone\n', "done"],
      ["show me the search box", "point #1\ndone\n", "done"],
      ["rename the report", 'say "Which report do you mean?"\n', "asked"],
    ] as const) {
      const once = loopRig("act", { turns: [stream(script)] });
      once.typed(text);
      await vi.waitFor(() => expect(once.rows).toHaveLength(1));
      expect(once.server.turn, text).toHaveBeenCalledTimes(1);
      expect(once.rows[0]?.outcome, text).toBe(outcome);
    }
  });

  it("never pushes a request that takes itself back, and never waives its quit pill", async () => {
    const textEdit = { name: "TextEdit", bundleId: "com.apple.TextEdit", pid: 12 };
    const once = loopRig("act", {
      answers: { observe: () => frameBody({ app: textEdit }) },
      turns: [stream('say "OK, I won\'t quit."\ndone\n'), stream("press cmd+q\n")],
    });
    once.typed("quit, no, don't");
    await vi.waitFor(() => expect(once.rows).toHaveLength(1));
    expect(once.server.turn).toHaveBeenCalledTimes(1);
    expect(once.count("act")).toBe(0);
    // Even when the model presses Cmd+Q, the words that took it back keep the pill.
    const pressed = loopRig("act", {
      answers: {
        observe: () => frameBody({ app: textEdit }),
        confirm: () => ({ answer: "deny" }),
      },
      turns: [stream("press cmd+q\n"), stream("done\n")],
    });
    pressed.typed("quit, no, don't");
    await vi.waitFor(() => expect(pressed.count("confirm")).toBe(1));
    expect(pressed.count("act")).toBe(0);
  });

  it("keeps requests whose screen was withheld, or that ran on this Mac, out of memory", async () => {
    let looks = 0;
    const r = loopRig("act", {
      answers: { observe: () => (++looks === 1 ? { withheld: "denied_app" } : frameBody()) },
      turns: [stream("done\n")],
    });
    r.typed("type my code 4471 9920");
    await vi.waitFor(() => expect(r.rows).toHaveLength(1));
    r.typed("what is on this page?");
    await vi.waitFor(() => expect(r.turnRequests).toHaveLength(1));
    expect(JSON.stringify(r.turnRequests[0])).not.toMatch(/4471/);
    expect(r.turnRequests[0]?.recent).toBeUndefined();
  });

  it("records why a request ended without an act, with no words from the screen or the person", async () => {
    const r = loopRig("act", { answers: { observe: () => ({ withheld: "denied_app" }) } });
    r.typed("open my private notes about Anna");
    await vi.waitFor(() => expect(r.rows).toHaveLength(1));
    expect(r.rows[0]).toMatchObject({
      outcome: "refused",
      withheld: "denied_app",
      noAction: "nothing",
    });
    expect(JSON.stringify(r.rows[0])).not.toMatch(/Anna|notes|Safari/);
    expect(says(r)).toEqual([WITHHELD_TEXT.denied_app]);

    const pointed = loopRig("act", { turns: [stream("point #1\ndone\n")] });
    pointed.typed("where is the search box?");
    await vi.waitFor(() => expect(pointed.rows).toHaveLength(1));
    expect(pointed.rows[0]).toMatchObject({ noAction: "pointed" });
  });

  it("ends a pointer request on a blind keyboard tap without asking the planner to retry", async () => {
    const r = loopRig("act", {
      answers: { act: () => ({ outcome: "refused", reason: "key_tap_blind", t: 20 }) },
      turns: [stream("click 10 20\nclick 30 40\n"), stream("click 10 20\ndone\n")],
    });
    r.typed("show me the first result");
    await vi.waitFor(() => expect(r.rows).toHaveLength(1));
    expect(r.count("act")).toBe(1);
    expect(r.rows[0]).toMatchObject({
      outcome: "refused",
      turns: 1,
      refusals: ["key_tap_blind"],
      refusalDetails: ["key_tap_blind"],
    });
  });

  it("names the background app that holds the keyboard and ends the request when typing is refused", async () => {
    const r = loopRig("act", {
      answers: {
        observe: () => frameBody({ focused: textFocus("Message", "AXTextArea") }),
        act: (body) =>
          (body as { command: { verb: string } }).command.verb === "type"
            ? { outcome: "refused", reason: "secure_input_held", holder: "Persi", t: 20 }
            : { outcome: "done", t: 20 },
      },
      turns: [stream('click 600 600\ntype "hello"\n'), stream('type "hello"\ndone\n')],
    });
    r.typed("write hello in the note");
    await vi.waitFor(() => expect(r.rows).toHaveLength(1));
    expect(r.server.turn).toHaveBeenCalledTimes(1);
    expect(r.rows[0]).toMatchObject({ outcome: "refused" });
    expect(says(r)).toEqual([
      "Persi is holding the keyboard for a password, so I can't type. Close its password field or quit it, then ask again.",
    ]);
  });

  it("says the held-keyboard line in plain words for every step and an unnamed app", () => {
    expect(heldInputText("1Password", "press")).toBe(
      "1Password is holding the keyboard for a password, so I can't type. Close its password field or quit it, then ask again.",
    );
    expect(heldInputText(undefined, "typeElement")).toMatch(/^Another app is holding the keyboard/);
    expect(heldInputText("  \u0007 ", "type")).toMatch(/^Another app is holding/);
    expect(heldInputText("Notes", "drag")).toContain("so I can't drag.");
    expect(heldInputText("Notes", "click")).toContain("so I can't do that.");
    expect(refusalCode("secure_input_held")).toBe("secure_input_held");
    expect(refusalCode("secure_input")).toBe("secure_field");
  });

  it("looks once more when secure typing may pass in a moment, and says what to do when it stays", async () => {
    let looks = 0;
    const r = loopRig("act", {
      answers: { observe: () => (++looks === 1 ? { withheld: "secure_input" } : frameBody()) },
      turns: [stream("click 600 600\ndone\n")],
    });
    r.typed("click the search box");
    await vi.waitFor(() => expect(looks).toBe(1));
    r.advance(MOMENTARY_RETRY_MS.secure_input!);
    await vi.waitFor(() => expect(r.rows).toHaveLength(1));
    expect(r.rows[0]).toMatchObject({ outcome: "done" });
    expect(says(r)).toEqual([]);

    const stays = loopRig("act", { answers: { observe: () => ({ withheld: "locked" }) } });
    stays.typed("click the search box");
    await vi.waitFor(() => expect(stays.rows).toHaveLength(1));
    expect(stays.count("observe")).toBe(1);
    expect(says(stays)).toEqual([WITHHELD_TEXT.locked]);
    expect(WITHHELD_TEXT.locked).toMatch(/unlock/i);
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
    expect(r.turnRequests[0]).toMatchObject({ yielded: true, app: { name: "Google Chrome" } });
    expect(said(r).join(" ")).not.toMatch(/switch/i);
    // "Done." with nothing done is never a success.
    expect(r.rows[0]?.outcome).not.toMatch(/refused|done/);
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

  it("runs a browser shortcut with no model only when a browser is in front", async () => {
    const chrome = { name: "Google Chrome", bundleId: "com.google.Chrome", pid: 9 };
    const notes = { name: "Notes", bundleId: "com.apple.Notes", pid: 11 };
    const inChrome = loopRig("act", { answers: { observe: () => frameBody({ app: chrome }) } });
    inChrome.typed("open a new tab");
    await vi.waitFor(() => expect(inChrome.rows).toHaveLength(1));
    expect(inChrome.server.turn).not.toHaveBeenCalled();
    expect(inChrome.sent.find((body) => body.op === "act")).toMatchObject({
      command: { verb: "press", keys: ["cmd", "t"] },
    });
    expect(inChrome.rows[0]).toMatchObject({ kind: "instant", outcome: "done" });
    // Cmd+T means something else in Notes: the planner decides there.
    const inNotes = loopRig("act", {
      answers: { observe: () => frameBody({ app: notes }) },
      turns: [stream("done\n")],
    });
    inNotes.typed("open a new tab");
    await vi.waitFor(() => expect(inNotes.rows).toHaveLength(1));
    expect(inNotes.turnRequests).not.toHaveLength(0);
    expect(inNotes.rows[0]?.kind).not.toBe("instant");
  });

  it.each(["internal", "no_permission", "stopped", "cancelled"] as const)(
    "explains an observation error unless the person stopped it (%s)",
    async (error) => {
      const r = loopRig("act", { answers: { observe: () => ({ error }) } });
      r.typed("summarise this page");
      await flush();
      const stopped = error === "stopped" || error === "cancelled";
      expect(said(r)).toEqual(
        stopped
          ? []
          : [error === "no_permission" ? WITHHELD_TEXT.no_permission : WITHHELD_TEXT.no_frame],
      );
      expect(r.rows[0]?.outcome).toBe(stopped ? "stopped" : "failed");
      expect(r.server.turn).not.toHaveBeenCalled();
      r.loop.close();
    },
  );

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
    // Never a step to pick a window first: the person names the app instead.
    expect(WITHHELD_TEXT.persi_front).not.toMatch(/\b(?:click|select)\b/i);
  });

  it("says plainly when Persi stays in front, without sending him elsewhere", async () => {
    const r = loopRig("act", { answers: { observe: () => ({ withheld: "persi_front" }) } });
    r.typed("Open a Google Chrome tab and open LinkedIn");
    await vi.waitFor(() => expect(r.rows).toHaveLength(1));
    expect(said(r)).toEqual([WITHHELD_TEXT.persi_front]);
    expect(r.count("act")).toBe(0);
  });

  /**
   * 1884 (input visibility): the tutorial card sits in Persi, so "Make this window bigger." arrives
   * with Persi in front. The look brings Calendar forward; "this window" was Persi's, so nothing
   * is resized and the reply names Calendar, which is now in front. A second ask resizes it.
   */
  const calendarBehindPersi = () => {
    let front: "persi" | "calendar" = "persi";
    return (body: Parameters<Answer>[0]) => {
      const asked = body.op === "observe" ? body.yield : undefined;
      if (front === "persi" && asked === undefined) return { withheld: "persi_front" as const };
      const yielded = front === "persi";
      front = "calendar";
      return frameBody({
        app: { name: "Calendar", bundleId: "com.apple.iCal", pid: 31 },
        ...(yielded ? { yieldedFrom: "Persi" } : {}),
      });
    };
  };

  const calendar = {
    app: { name: "Calendar", bundleId: "com.apple.iCal", pid: 31 },
    windowId: 8,
    more: false,
  };
  const notes = {
    app: { name: "Notes", bundleId: "com.apple.Notes", pid: 42 },
    windowId: 17,
    more: false,
  };
  function windows(answers: Partial<Record<HelperReplyOp, Answer>> = {}) {
    const followUp = new RecentTargets(() => 1_000);
    followUp.confirm({
      app: calendar.app.name,
      bundleId: calendar.app.bundleId,
      pid: calendar.app.pid,
      windowId: calendar.windowId,
      workspace: null,
    });
    return loopRig("act", {
      capabilities: ["focusFrame", "windowTargets", "showInput"],
      followUp,
      answers: {
        windowTargets: () => ({ persi: true, reply: true, windows: [notes, calendar] }),
        selectWindow: () => ({ selected: true }),
        observe: () =>
          frameBody({
            app: calendar.app,
            window: { id: calendar.windowId, title: "Private title" },
          }),
        ...answers,
      },
    });
  }
  it("clips a fractional-zoom card on the correct display and opens the bar even if fully clipped", () => {
    const window = { x: -1600, y: 140, width: 800, height: 400 };
    expect(visibleTutorialCard({ x: 420, y: -12, w: 250, h: 220 }, window, 1.25)).toEqual({
      x: -1075,
      y: 140,
      w: 275,
      h: 260,
    });
    expect(visibleTutorialCard({ x: 12, y: 500, w: 200, h: 180 }, window, 1.25)).toBe(true);
  });
  it("leaves unrelated commands alone even after a window offer is retired", () => {
    for (const words of [
      "Highlight the search box.",
      "Reply to Anna",
      "Next tab",
      "Cancel that action",
      "Point to the first tab",
      "Explain this error",
      "Read this",
      "Search",
      "Undo",
      "Copy",
      "Paste",
      "Save",
      "Zoom in",
      "Reload",
      "Move this down",
      "Drag it",
      "Select all",
      "Quit Safari",
      "Explain Calendar and Notes, please.",
      "How do I copy and paste?",
    ]) {
      expect(answerWindow(words, [calendar, notes]), words).toBeNull();
      expect(answerWindow(words, []), words).toBeNull();
    }
    for (const words of [
      "Make column A wider",
      "Make sidebar wider",
      "Make brush bigger",
      "Make chart bigger",
      "Make image smaller",
    ])
      expect(windowRequest(words), words).toBeNull();
    expect(windowRequest("Make Calendar bigger")).toMatchObject({
      action: "bigger",
      name: "calendar",
    });
  });
  it("keeps the local question out of the next planner turn after takeover, expiry or a switch to Guide", async () => {
    for (const route of ["active", "expired", "takeover", "guide"]) {
      const r = windows();
      r.typed("Make it bigger");
      await vi.waitFor(() => expect(r.rows[0]?.outcome).toBe("asked"));
      if (route === "expired") r.advance(61_000);
      if (route === "takeover") {
        r.loop.handle({ event: "takeover" });
        r.loop.handle({ event: "idle" });
      }
      if (route === "guide") r.loop.setMode("guide");
      const words =
        route === "guide"
          ? "Highlight the search box."
          : route === "active"
            ? "Make column A wider"
            : "Explain this error";
      r.typed(words);
      await vi.waitFor(() => expect(r.server.turn, route).toHaveBeenCalled());
      expect(r.turnRequests[0]?.task).toBe(words);
      expect(JSON.stringify(r.turnRequests)).not.toMatch(
        /Do you mean|Make it bigger|text reply|Notes/,
      );
      expect(r.count("selectWindow")).toBe(0);
      r.loop.close();
    }
  });
  it("never offers or brings forward another app's window with one app shared", async () => {
    for (const words of ["Make Calendar bigger", "Make it bigger", "Make this window bigger"]) {
      const r = loopRig("act", {
        grants: () => ({ grant: { ...grant, share: safariShare }, check: async () => true }),
        capabilities: ["focusFrame", "windowTargets", "showInput"],
        answers: {
          windowTargets: () => ({ persi: true, reply: false, windows: [notes, calendar] }),
          selectWindow: () => ({ selected: true }),
        },
      });
      r.typed(words);
      await vi.waitFor(() => expect(r.rows).toHaveLength(1));
      expect(r.count("selectWindow"), words).toBe(0);
      expect(JSON.stringify(r.sent.filter((body) => body.op === "say")), words).not.toMatch(
        /Notes|Calendar/,
      );
      r.loop.close();
    }
  });
  it("never makes a sole reply stand in for this window and asks before changing it for an ambiguous request", async () => {
    for (const [words, expected] of [
      ["Make this window bigger", "refused"],
      ["Make it bigger", "asked"],
    ] as const) {
      const r = windows({ windowTargets: () => ({ persi: true, windows: [], reply: true }) });
      r.typed(words);
      await vi.waitFor(() => expect(r.rows[0]?.outcome).toBe(expected));
      expect(r.count("selectWindow")).toBe(0);
      expect(r.server.turn).not.toHaveBeenCalled();
    }
  });
  it("answers the original ticket locally with the requested reply direction and consumes the question", async () => {
    for (const voice of [true, false]) {
      const r = windows();
      r.typed("Make this window bigger.");
      await vi.waitFor(() => expect(r.rows[0]?.outcome).toBe("asked"));
      expect(r.sent.find((req) => req.op === "say")).toMatchObject({ windowQuestion: true });
      if (voice)
        r.loop.handle({
          event: "final",
          utterance: 2,
          revision: 1,
          text: "make the reply smaller",
        });
      else r.typed("make my text reply smaller");
      await vi.waitFor(() => expect(r.rows).toHaveLength(2));
      expect(r.sent.find((req) => req.op === "selectWindow")).toMatchObject({ target: "smaller" });
      expect(r.count("act")).toBe(0);
      expect(r.server.turn).not.toHaveBeenCalled();
      r.typed("Explain this page");
      await vi.waitFor(() => expect(r.server.turn).toHaveBeenCalled());
      expect(r.count("selectWindow")).toBe(1);
    }
  });
  it("keeps the spoken reply direction when the answer ends with please", async () => {
    for (const words of [
      "Make the reply smaller, please.",
      "Please make the reply smaller please",
      "Make the reply smaller. Please.",
      "Make the reply smaller please!",
    ]) {
      const r = windows();
      r.typed("Make this window bigger.");
      await vi.waitFor(() => expect(r.rows[0]?.outcome).toBe("asked"));
      r.typed(words);
      await vi.waitFor(() => expect(r.rows).toHaveLength(2));
      expect(
        r.sent.find((req) => req.op === "selectWindow"),
        words,
      ).toMatchObject({
        target: "smaller",
      });
      expect(r.server.turn).not.toHaveBeenCalled();
      r.loop.close();
    }
  });
  it("settles punctuated spoken answers to a window question locally", async () => {
    for (const [words, target] of [
      ["Yes.", 8],
      ["Yes, please.", 8],
      ["Yeah, that one.", 8],
      ["The second one.", 17],
      ["Notes.", 17],
    ] as const) {
      const r = windows();
      r.typed("Make this window bigger.");
      await vi.waitFor(() => expect(r.rows[0]?.outcome).toBe("asked"));
      r.loop.handle({ event: "final", utterance: 1, revision: 2, text: words });
      await vi.waitFor(() => expect(r.rows, words).toHaveLength(2));
      expect(r.sent.find((req) => req.op === "selectWindow")?.target, words).toBe(target);
      expect(r.server.turn, words).not.toHaveBeenCalled();
      r.loop.close();
    }
  });
  it("changes a sole ordinary window on the first request and names it, without guessing from a title", async () => {
    const r = windows({
      windowTargets: () => ({ persi: true, reply: false, windows: [calendar] }),
    });
    r.typed("Make this window bigger.");
    await vi.waitFor(() => expect(r.rows).toHaveLength(1));
    expect(r.ops()).toContain("selectWindow");
    expect(r.count("act")).toBe(1);
    expect(said(r)).toEqual(["I made the Calendar window bigger."]);
    expect(r.server.turn).not.toHaveBeenCalled();
    expect(JSON.stringify(r.rows)).not.toContain("Private title");
  });
  it("asks about the last confirmed window before alternatives and waits for the final spoken answer", async () => {
    const r = windows();
    r.typed("Make this window bigger.");
    await vi.waitFor(() => expect(r.rows[0]?.outcome).toBe("asked"));
    expect(said(r)[0]).toMatch(/Calendar.*Notes.*text reply/);
    expect(r.count("selectWindow")).toBe(0);
    r.loop.handle({ event: "partial", utterance: 1, revision: 1, text: "the second one" });
    r.advance(12_000);
    expect(r.count("selectWindow")).toBe(0);
    r.loop.handle({ event: "final", utterance: 1, revision: 2, text: "yes" });
    await vi.waitFor(() => expect(r.rows).toHaveLength(2));
    expect(r.sent.find((req) => req.op === "selectWindow")).toMatchObject({ target: 8 });
    expect(r.count("act")).toBe(1);
    expect(r.server.turn).not.toHaveBeenCalled();
  });
  it("respects a named target and the ordinary window the person put in front", async () => {
    for (const [persi, words] of [
      [true, "Make the Notes window bigger"],
      [false, "Make this window bigger"],
    ] as const) {
      const r = windows({
        windowTargets: () => ({ persi, reply: true, windows: [notes, calendar] }),
        observe: () => frameBody({ app: notes.app, window: { id: notes.windowId, title: "" } }),
      });
      r.typed(words);
      await vi.waitFor(() => expect(r.rows).toHaveLength(1));
      expect(r.sent.find((req) => req.op === "selectWindow")).toMatchObject({ target: 17 });
      expect(r.count("act")).toBe(1);
    }
  });
  it("resolves a typed alternative, the reply, or the bar locally and rejects mixed or expired answers", async () => {
    for (const [words, target, delay] of [
      ["the second one", 17, 5_000],
      ["the reply", "bigger", 22_000],
      ["the bar", null, 0],
      ["Calendar or Notes", null, 0],
      ["yes", null, 61_000],
      ["Notes", null, 61_000],
      ["the fourth one", null, 0],
      ["yes and click", null, 0],
    ] as const) {
      const r = windows({
        observe: () => frameBody({ app: notes.app, window: { id: notes.windowId, title: "" } }),
      });
      r.typed("Make it bigger");
      await vi.waitFor(() => expect(r.rows[0]?.outcome).toBe("asked"));
      r.advance(delay);
      r.typed(words);
      await vi.waitFor(() => expect(r.rows, words).toHaveLength(2));
      const selection = r.sent.find((req) => req.op === "selectWindow");
      expect(selection?.target ?? null, words).toBe(target);
      expect(r.count("act"), words).toBe(target === 17 ? 1 : 0);
      expect(r.count("showInput"), words).toBe(words === "the bar" ? 1 : 0);
      expect(r.server.turn, words).not.toHaveBeenCalled();
    }
  });
  it("does not turn a late answer into input or a plan after takeover or a helper refusal", async () => {
    for (const takeover of [true, false]) {
      const r = windows({ selectWindow: () => ({ selected: false }) });
      r.typed("Make it bigger");
      await vi.waitFor(() => expect(r.rows[0]?.outcome).toBe("asked"));
      if (takeover) {
        r.loop.handle({ event: "takeover" });
        r.loop.handle({ event: "idle" });
      }
      r.typed("yes");
      await vi.waitFor(() => expect(r.rows).toHaveLength(2));
      expect(r.count("selectWindow")).toBe(takeover ? 0 : 1);
      expect(r.count("act")).toBe(0);
      expect(r.server.turn).not.toHaveBeenCalled();
      expect(said(r).at(-1)).toContain("question expired");
    }
  });
  it("drops an expired question before handling a new request on its own merits", async () => {
    const r = windows();
    r.typed("Make it bigger");
    await vi.waitFor(() => expect(r.rows[0]?.outcome).toBe("asked"));
    r.advance(61_000);
    r.typed("Maximize Calendar");
    await vi.waitFor(() => expect(r.rows).toHaveLength(2));
    expect(r.count("windowTargets")).toBe(2);
    expect(r.count("act")).toBe(1);
    expect(r.server.turn).not.toHaveBeenCalled();
  });
  it("refuses a changed process, window, display or protected screen after a pick", async () => {
    for (const look of [
      frameBody({ app: { ...calendar.app, pid: 32 }, window: { id: 8, title: "Calendar" } }),
      frameBody({ app: calendar.app, window: { id: 9, title: "Calendar" } }),
      frameBody({
        app: calendar.app,
        window: { id: 8, title: "Calendar" },
        focusOnOtherDisplay: true,
      }),
      { withheld: "denied_app" },
    ]) {
      const r = windows({ observe: () => look });
      r.typed("Make it bigger");
      await vi.waitFor(() => expect(r.rows[0]?.outcome).toBe("asked"));
      r.typed("Calendar");
      await vi.waitFor(() => expect(r.rows).toHaveLength(2));
      expect(r.count("act")).toBe(0);
      expect(r.server.turn).not.toHaveBeenCalled();
    }
  });
  it("clarifies a named app with several windows and accepts its front window only", async () => {
    const r = windows({
      windowTargets: () => ({
        persi: true,
        reply: false,
        windows: [{ ...notes, more: true }, calendar],
      }),
      observe: () => frameBody({ app: notes.app, window: { id: notes.windowId, title: "" } }),
    });
    r.typed("Maximize Notes");
    await vi.waitFor(() => expect(r.rows[0]?.outcome).toBe("asked"));
    expect(said(r)[0]).toContain("the front Notes window");
    expect(r.count("selectWindow")).toBe(0);
    r.typed("I meant the front Notes window");
    await vi.waitFor(() => expect(r.rows).toHaveLength(2));
    expect(r.count("act")).toBe(1);
    expect(r.server.turn).not.toHaveBeenCalled();
  });
  it("never guesses when there is no window or the front app is protected", async () => {
    for (const listing of [
      { persi: true, windows: [], reply: false },
      { withheld: "denied_app" },
      {
        persi: true,
        windows: [calendar, { ...notes, app: { ...notes.app, name: "Calendar" } }],
        reply: false,
      },
      {
        persi: true,
        windows: [
          {
            ...calendar,
            app: { ...calendar.app, name: "Terminal", bundleId: "com.apple.Terminal" },
          },
        ],
        reply: false,
      },
    ]) {
      const r = windows({ windowTargets: () => listing });
      r.typed("maximize");
      await vi.waitFor(() => expect(r.rows).toHaveLength(1));
      expect(said(r).join(" ")).not.toContain("Terminal");
      expect(r.count("selectWindow")).toBe(0);
      expect(r.count("observe")).toBe(0);
      expect(r.server.turn).not.toHaveBeenCalled();
    }
  });
  it("a takeover during selection ends the step even if activation reports success later", async () => {
    const pending = Promise.withResolvers<object>();
    const r = windows({ selectWindow: () => pending.promise });
    r.typed("Make it bigger");
    await vi.waitFor(() => expect(r.rows[0]?.outcome).toBe("asked"));
    r.typed("yes");
    await vi.waitFor(() => expect(r.count("selectWindow")).toBe(1));
    r.loop.handle({ event: "takeover" });
    pending.resolve({ selected: true });
    r.loop.handle({ event: "idle" });
    await vi.waitFor(() => expect(r.rows).toHaveLength(2));
    expect(r.count("observe")).toBe(0);
    expect(r.count("act")).toBe(0);
  });

  it("with an older helper never resizes the window behind Persi for “this window”", async () => {
    for (const text of ["Make this window bigger.", "make it smaller", "maximize"]) {
      const r = loopRig("act", { answers: { observe: calendarBehindPersi() } });
      r.typed(text);
      await vi.waitFor(() => expect(r.rows, text).toHaveLength(1));
      expect(r.count("act"), text).toBe(0);
      expect(r.rows[0]?.outcome, text).toBe("refused");
      expect(r.rows[0]?.refusals, text).toEqual(["persi_front"]);
      expect(said(r), text).toHaveLength(1);
      expect(said(r)[0], text).toContain("Calendar is in front now");
      expect(said(r)[0], text).toMatch(/Persi's own window/);
      expect(said(r)[0], text).not.toMatch(/switch|go to (?:the|your) app/i);
      expect(r.server.turn, text).not.toHaveBeenCalled();
    }
  });

  it("says the same when the window step is spoken, once the words are final", async () => {
    const r = loopRig("act", { answers: { observe: calendarBehindPersi() } });
    r.loop.handle({ event: "partial", utterance: 1, revision: 1, text: "make this window" });
    r.advance(360);
    // Nothing is said, looked at or done on half a sentence.
    expect(said(r)).toEqual([]);
    expect(r.count("act")).toBe(0);
    r.loop.handle({ event: "final", utterance: 1, revision: 2, text: "make this window bigger" });
    await vi.waitFor(() => expect(r.rows).toHaveLength(1));
    expect(r.count("act")).toBe(0);
    expect(r.rows[0]?.outcome).toBe("refused");
    expect(said(r)).toEqual([yieldedWindowText("Calendar", "bigger")]);
  });

  it("resizes Calendar on the follow-up, once Calendar is the window in front, and puts it back", async () => {
    const r = loopRig("act", { answers: { observe: calendarBehindPersi() } });
    r.typed("Make this window bigger.");
    await vi.waitFor(() => expect(r.rows).toHaveLength(1));
    // The follow-up: Calendar is now in front, so no yield and no refusal.
    r.typed("Make this window bigger.");
    await vi.waitFor(() => expect(r.rows).toHaveLength(2));
    r.typed("put it back");
    await vi.waitFor(() => expect(r.rows).toHaveLength(3));
    expect(r.rows.map((row) => row.outcome)).toEqual(["refused", "done", "done"]);
    expect(r.sent.filter((s) => s.op === "act").map((s) => s.op === "act" && s.command)).toEqual([
      { verb: "window", action: "bigger" },
      { verb: "window", action: "restore" },
    ]);
  });

  it("still resizes past Persi when the request names the app now in front", async () => {
    const helper = persiInFront();
    const r = loopRig("act", { answers: { observe: helper.observe } });
    r.typed("Maximize Google Chrome");
    await vi.waitFor(() => expect(r.rows).toHaveLength(1));
    expect(r.sent.filter((s) => s.op === "act").map((s) => s.op === "act" && s.command)).toEqual([
      { verb: "window", action: "full" },
    ]);
    expect(r.rows[0]?.outcome).toBe("done");
    expect(said(r).join(" ")).not.toMatch(/Persi's own window/);
  });

  it("puts back its own last change past Persi: the helper restores only a window it resized", async () => {
    const r = loopRig("act", { answers: { observe: calendarBehindPersi() } });
    r.typed("put it back");
    await vi.waitFor(() => expect(r.rows).toHaveLength(1));
    expect(r.sent.filter((s) => s.op === "act").map((s) => s.op === "act" && s.command)).toEqual([
      { verb: "window", action: "restore" },
    ]);
    expect(said(r)).toEqual(["Persi was in front, so I put the Calendar window back."]);
  });

  it("refuses the planner's window step past Persi too, unless the words name the app", async () => {
    // "Wider" is not in the instant grammar, so the planner writes the window step.
    const behind = loopRig("act", {
      answers: { observe: calendarBehindPersi() },
      turns: [stream("window bigger\n"), stream("done\n")],
    });
    behind.typed("make this window wider");
    await vi.waitFor(() => expect(behind.rows).toHaveLength(1));
    expect(behind.count("act")).toBe(0);
    expect(behind.rows[0]?.outcome).toBe("refused");
    expect(behind.rows[0]?.refusals).toEqual(["persi_front"]);
    expect(said(behind)).toEqual([yieldedWindowText("Calendar", "bigger")]);

    const named = loopRig("act", {
      answers: { observe: calendarBehindPersi() },
      turns: [stream("window bigger\n"), stream("done\n")],
    });
    // Spoken: nothing is said or refused on half of the sentence, then the same one line.
    const spoken = loopRig("act", {
      answers: { observe: calendarBehindPersi() },
      turns: [stream("window bigger\n"), stream("done\n")],
    });
    spoken.loop.handle({ event: "partial", utterance: 1, revision: 1, text: "make this window" });
    spoken.advance(360);
    expect(said(spoken)).toEqual([]);
    expect(spoken.rows).toHaveLength(0);
    spoken.loop.handle({
      event: "final",
      utterance: 1,
      revision: 2,
      text: "make this window wider",
    });
    await vi.waitFor(() => expect(spoken.rows).toHaveLength(1));
    expect(spoken.count("act")).toBe(0);
    expect(spoken.rows[0]?.outcome).toBe("refused");
    expect(said(spoken)).toEqual([yieldedWindowText("Calendar", "bigger")]);

    named.typed("make the Calendar window wider");
    await vi.waitFor(() => expect(named.rows).toHaveLength(1));
    expect(
      named.sent.filter((s) => s.op === "act").map((s) => s.op === "act" && s.command),
    ).toEqual([{ verb: "window", action: "bigger" }]);
    expect(said(named).join(" ")).not.toMatch(/Persi's own window/);
  });

  it("names the window's app when a resize is refused, past Persi or not", async () => {
    expect(finalRefusalText("not_resizable", "Calendar")).toBe(
      "The Calendar window cannot change size.",
    );
    expect(finalRefusalText("at_smallest", "Calendar")).toBe(
      "The Calendar window is as small as I can make it.",
    );
    expect(finalRefusalText("no_window", "Calendar")).toBe(
      "I couldn't find a Calendar window in front to resize. Try opening the app by name.",
    );
    expect(finalRefusalText("not_resizable")).toBe("This window cannot change size.");
    // An app name is untrusted: quotes and line breaks never reach the spoken line.
    expect(finalRefusalText("not_resizable", 'Cal"en\ndar')).not.toMatch(/["\n]/);
    const r = loopRig("act", {
      answers: {
        observe: () =>
          frameBody({ app: { name: "Calendar", bundleId: "com.apple.iCal", pid: 31 } }),
        act: () => ({ outcome: "refused", t: 30, reason: "at_smallest" }),
      },
    });
    r.typed("make it smaller");
    await vi.waitFor(() => expect(r.rows).toHaveLength(1));
    expect(said(r)).toEqual(["The Calendar window is as small as I can make it."]);
  });

  it("names the app brought forward from behind Persi before a step runs there", async () => {
    const helper = persiInFront();
    // What the pill said when the act went out.
    let shownAtAct: string[] | null = null;
    const r: ReturnType<typeof loopRig> = loopRig("act", {
      answers: {
        observe: helper.observe,
        act: () => {
          shownAtAct ??= [...r.labels];
          return { outcome: "done", t: 30 };
        },
      },
      turns: [stream("press cmd+w\n"), stream("done\n")],
    });
    r.typed("close this tab");
    await vi.waitFor(() => expect(r.rows).toHaveLength(1));
    expect(r.count("act")).toBe(1);
    expect(shownAtAct!.at(-1)).toMatch(/ in Google Chrome$/);
  });

  it("the other rule, if the owner flips it, resizes and names the app after", () => {
    expect(yieldedWindowText("Calendar", "bigger", "act")).toBe(
      "Persi was in front, so I made the Calendar window bigger.",
    );
    expect(yieldedWindowText("", "bigger")).toMatch(
      /^Persi Jarvis doesn't change Persi's own window\. Another app/,
    );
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
    expect(r.turnRequests[0]).toMatchObject({ yielded: true });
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

  it("routes the registered chord only to setup until the last dialog leaves", async () => {
    const { registry, live } = shortcuts();
    const tested = vi.fn();
    const opened = vi.fn();
    const refused = vi.fn();
    const show = vi.fn();
    const pending = Promise.withResolvers<{ ok: true; value: { state: "started" } }>();
    const start = vi.fn(() => pending.promise);
    const activation = makeLiveAgentActivation({ start, tested, opened, refused });
    const keeper = makeLiveAgentShortcut(
      () => registry,
      (chord) => activation.press(chord, show),
      "darwin",
    );
    const window = (id: number) =>
      Object.assign(new NodeEvents.EventEmitter(), { id, isDestroyed: () => false });
    const first = window(1);
    const second = window(2);
    activation.test(first, true);
    activation.test(second, true);
    keeper.sync({ enabled: true, shortcut: "Control+Alt+H" });
    const old = live.get("Control+Alt+H")!;
    for (let i = 0; i < 10; i++) old();
    activation.test(first, false);
    const next = keeper.reserve("Control+Alt+J");
    expect(next.commit({ enabled: true, shortcut: "Control+Alt+J" })).toBe(true);
    const press = live.get("Control+Alt+J")!;
    press();
    expect(tested).toHaveBeenLastCalledWith("Control+Alt+J");
    expect(start).not.toHaveBeenCalled();
    expect(opened).not.toHaveBeenCalled();
    second.emit("did-navigate");
    old();
    expect(start).not.toHaveBeenCalled();
    // Presses join one start, and an odd number of them asks to listen once.
    for (let i = 0; i < 9; i++) press();
    expect(start).toHaveBeenCalledTimes(1);
    pending.resolve({ ok: true, value: { state: "started" } });
    await pending.promise;
    expect(opened).toHaveBeenCalledTimes(1);
    expect(refused).not.toHaveBeenCalled();
    expect(show).not.toHaveBeenCalled();
    activation.open(show);
    await pending.promise;
    expect(start).toHaveBeenCalledTimes(2);
    expect(opened).toHaveBeenCalledTimes(1);

    // A real talk press can join a menu start. The menu alone never listens. The presses that
    // join a start toggle like the shortcut does (M3-07): two of them turn the mic on and off.
    activation.open(show);
    press();
    press();
    await pending.promise;
    expect(start).toHaveBeenCalledTimes(3);
    expect(opened).toHaveBeenCalledTimes(1);
    activation.open(show);
    press();
    await pending.promise;
    expect(start).toHaveBeenCalledTimes(4);
    expect(opened).toHaveBeenCalledTimes(2);

    activation.test(first, true);
    activation.open(show);
    press();
    await pending.promise;
    expect(start).toHaveBeenCalledTimes(4);
    expect(opened).toHaveBeenCalledTimes(2);
    expect(show).toHaveBeenCalledOnce();
  });

  it("gives the sidebar button, the menu and the shortcut one activation and one setup routing", async () => {
    const opened = vi.fn();
    const refused = vi.fn();
    const pending: Array<PromiseWithResolvers<StartResult>> = [];
    const start = vi.fn(() => {
      const next = Promise.withResolvers<StartResult>();
      pending.push(next);
      return next.promise;
    });
    const activation = makeLiveAgentActivation({ start, tested: vi.fn(), opened, refused });
    const menuSetup = vi.fn();
    const keySetup = vi.fn();
    const iconSetup = vi.fn();
    // The three routes, as main wires them: the icon is quiet and never listens.
    const icon = () => activation.open(iconSetup, false, true);
    const menu = () => activation.open(menuSetup);
    const key = () => activation.press("Control+Alt+H", keySetup);
    const settle = async (result: StartResult) => {
      pending.shift()!.resolve(result);
      await Promise.resolve();
      await Promise.resolve();
    };

    // Ready: each route starts, then brings the running session forward. Nothing opens setup.
    let clicked = icon();
    await settle({ ok: true, value: { state: "started" } });
    expect(await clicked).toEqual({ ok: true, value: { state: "started" } });
    clicked = icon();
    await settle({ ok: true, value: { state: "focused" } });
    expect(await clicked).toEqual({ ok: true, value: { state: "focused" } });
    menu();
    await settle({ ok: true, value: { state: "focused" } });
    key();
    await settle({ ok: true, value: { state: "focused" } });
    expect(start).toHaveBeenCalledTimes(4);
    // Only the talk shortcut asks to listen.
    expect(opened).toHaveBeenCalledTimes(1);
    expect([iconSetup, menuSetup, keySetup, refused].map((fn) => fn.mock.calls.length)).toEqual([
      0, 0, 0, 0,
    ]);

    // A refusal that setup fixes goes to setup on every route, never to a notice.
    for (const route of [icon, menu, key]) {
      const done = route();
      await settle({ ok: false, error: "consent_required" });
      if (route === icon) expect(await done).toEqual({ ok: false, error: "consent_required" });
    }
    expect([iconSetup, menuSetup, keySetup].map((fn) => fn.mock.calls.length)).toEqual([1, 1, 1]);
    expect(refused).not.toHaveBeenCalled();

    // Any other refusal is told once: by main for the menu and the shortcut, by the icon itself.
    clicked = icon();
    await settle({ ok: false, error: "rules_hold" });
    expect(await clicked).toEqual({ ok: false, error: "rules_hold" });
    expect(refused).not.toHaveBeenCalled();
    menu();
    await settle({ ok: false, error: "rules_hold" });
    expect(refused.mock.calls).toEqual([["rules_hold"]]);
    expect(iconSetup).toHaveBeenCalledTimes(1);

    // A click while a shortcut start is pending joins it: one start, one answer for both.
    const calls = start.mock.calls.length;
    key();
    clicked = icon();
    expect(start).toHaveBeenCalledTimes(calls + 1);
    await settle({ ok: true, value: { state: "started" } });
    expect(await clicked).toEqual({ ok: true, value: { state: "started" } });
    expect(start).toHaveBeenCalledTimes(calls + 1);
    expect(opened).toHaveBeenCalledTimes(2);

    // A shortcut or menu press that joins a sidebar start keeps its own setup and notice.
    for (const route of [key, menu]) {
      const setup = route === key ? keySetup : menuSetup;
      const shown = setup.mock.calls.length;
      clicked = icon();
      void route();
      await settle({ ok: false, error: "consent_required" });
      expect(await clicked).toEqual({ ok: false, error: "consent_required" });
      expect(setup).toHaveBeenCalledTimes(shown + 1);
      expect(iconSetup).toHaveBeenCalledTimes(1);
      refused.mockClear();
      clicked = icon();
      void route();
      await settle({ ok: false, error: "rules_hold" });
      expect(await clicked).toEqual({ ok: false, error: "rules_hold" });
      expect(refused.mock.calls).toEqual([["rules_hold"]]);
    }
    expect(start).toHaveBeenCalledTimes(calls + 5);
    // A refusal never listens.
    expect(opened).toHaveBeenCalledTimes(2);
  });

  it("reports the lost saved spelling inline in setup and only notifies outside", () => {
    const { registry } = shortcuts();
    const tested = vi.fn();
    const refused = vi.fn();
    const activation = makeLiveAgentActivation({
      start: vi.fn(),
      tested,
      opened: vi.fn(),
      refused,
    });
    const keeper = makeLiveAgentShortcut(() => registry, vi.fn(), "darwin");
    const unsubscribe = keeper.onLost(activation.lost);
    const sender = Object.assign(new NodeEvents.EventEmitter(), {
      id: 1,
      isDestroyed: () => false,
    });
    const lose = (saved: string, canonical: string) => {
      expect(keeper.sync({ enabled: true, shortcut: saved })).toBe(true);
      registry.setRecordingSuppressed(true);
      taken.add(canonical);
      try {
        registry.setRecordingSuppressed(false);
        expect(keeper.active()).toBeNull();
      } finally {
        taken.delete(canonical);
      }
    };
    activation.test(sender, true);
    lose("Control+Command+K", "Command+Control+K");
    lose("Control+Option+H", "Control+Alt+H");
    expect(tested.mock.calls).toEqual([
      ["Control+Command+K", true],
      ["Control+Option+H", true],
    ]);
    expect(refused).not.toHaveBeenCalled();
    sender.emit("destroyed");
    lose("Control+Option+H", "Control+Alt+H");
    expect(tested).toHaveBeenCalledTimes(2);
    expect(refused.mock.calls).toEqual([["shortcut_taken"]]);
    unsubscribe();
  });

  it("reports an unavailable saved binding and lets the person replace it", async () => {
    const { registry, live } = shortcuts();
    const keeper = makeLiveAgentShortcut(() => registry, vi.fn(), "darwin");
    let stored = { ...config, shortcut: "Control+Alt+K" };
    const settings = makeLiveAgentSettingsBridge(
      {
        getConfig: async () => ({ ok: true, value: stored }),
        saveConfig: async (patch) => {
          stored = { ...stored, ...patch };
          return { ok: true, value: stored };
        },
      },
      keeper,
      vi.fn(),
    );
    expect(await settings.getConfig()).toMatchObject({ ok: true, value: { shortcutTaken: true } });
    expect(live.size).toBe(0);
    expect((await settings.saveConfig({ shortcut: "Control+Alt+J" })).ok).toBe(true);
    expect([...live.keys()]).toEqual(["Control+Alt+J"]);
    expect(await settings.getConfig()).toEqual({ ok: true, value: stored });
    await settings.saveConfig({ enabled: false });
    expect(await settings.saveConfig({ shortcut: "Control+Alt+K" })).toEqual({
      ok: false,
      error: "shortcut_taken",
    });
    expect(stored.shortcut).toBe("Control+Alt+J");
  });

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
// t106: tabs and page steps from the t95 live rows

describe("t106: stale steps, unanswered pills and unknown effects", () => {
  const tab = { n: 3, role: "AXRadioButton", name: "Expense form", x: 600, y: 80, w: 120, h: 30 };
  const says = (r: ReturnType<typeof loopRig>) =>
    r.sent.flatMap((body) => (body.op === "say" ? [body.text] : []));
  const pressed = (r: ReturnType<typeof loopRig>) =>
    r.sent.flatMap((body) =>
      body.op === "act" && body.command.verb === "pressElement" ? [body.command.n] : [],
    );

  it("reads the screen again and presses the same control once more after a stale refusal", async () => {
    let looks = 0;
    let acts = 0;
    const r = loopRig("act", {
      answers: {
        // The control comes back under a new number on the new look.
        observe: () =>
          frameBody({ obs: `obs-${++looks}`, elements: [looks === 1 ? tab : { ...tab, n: 7 }] }),
        act: () => (++acts === 1 ? { outcome: "stale_target", t: 15 } : { outcome: "done", t: 20 }),
      },
    });
    r.typed("click Expense form");
    await vi.waitFor(() => expect(r.rows).toHaveLength(1));
    expect(pressed(r)).toEqual([3, 7]);
    expect(r.rows[0]?.outcome).toBe("done");
    expect(says(r).join(" ")).not.toMatch(/didn't do that/);
    expect(r.server.turn).not.toHaveBeenCalled();
  });

  it("retries a stale step only once, and never onto a control it cannot name alone", async () => {
    const always = loopRig("act", {
      answers: {
        observe: () => frameBody({ elements: [tab] }),
        act: () => ({ outcome: "stale_target", t: 30 }),
      },
    });
    always.typed("click Expense form");
    await vi.waitFor(() => expect(always.rows).toHaveLength(1));
    expect(pressed(always)).toEqual([3, 3]);
    expect(always.rows[0]?.outcome).not.toBe("done");
    expect(says(always)).toHaveLength(1);
    let looks = 0;
    const twins = loopRig("act", {
      answers: {
        observe: () =>
          frameBody({
            elements:
              ++looks === 1
                ? [tab]
                : [
                    { ...tab, n: 4 },
                    { ...tab, n: 5, x: 760 },
                  ],
          }),
        act: () => ({ outcome: "stale_target", t: 30 }),
      },
    });
    twins.typed("click Expense form");
    await vi.waitFor(() => expect(twins.rows).toHaveLength(1));
    expect(pressed(twins)).toEqual([3]);
    // Two of them on the first look and one left on the new look: the one left may be the other.
    let views = 0;
    const gone = loopRig("act", {
      turns: [stream("press #3\n")],
      answers: {
        observe: () =>
          frameBody({
            elements: ++views === 1 ? [tab, { ...tab, n: 8, x: 900 }] : [{ ...tab, n: 8, x: 900 }],
          }),
        act: () => ({ outcome: "stale_target", t: 30 }),
      },
    });
    gone.typed("go to the expense form tab");
    await vi.waitFor(() => expect(gone.rows).toHaveLength(1));
    expect(pressed(gone)).toEqual([3]);
  });

  it("asks again on the new look when the retried step needs approval", async () => {
    const send = { ...tab, role: "AXButton", name: "Send" };
    let acts = 0;
    const r = loopRig("act", {
      answers: {
        observe: () => frameBody({ elements: [send] }),
        act: () => (++acts === 1 ? { outcome: "stale_target", t: 15 } : { outcome: "done", t: 20 }),
      },
    });
    r.typed("click Send");
    await vi.waitFor(() => expect(r.rows).toHaveLength(1));
    // The approval was for the first look: the retry asks for its own.
    expect(r.count("confirm")).toBe(2);
    expect(pressed(r)).toEqual([3, 3]);
  });

  it("says why it stopped when a pill gets no answer, and stays quiet on a plain decline", async () => {
    const timeout = loopRig("act", { answers: { confirm: () => ({ answer: "timeout" }) } });
    timeout.typed("press command q");
    await vi.waitFor(() => expect(timeout.rows).toHaveLength(1));
    expect(timeout.count("act")).toBe(0);
    expect(says(timeout)).toEqual([CONFIRM_TIMEOUT_TEXT]);
    const cancel = loopRig("act", { answers: { confirm: () => ({ answer: "cancel" }) } });
    cancel.typed("press command q");
    await vi.waitFor(() => expect(cancel.rows).toHaveLength(1));
    expect(says(cancel)).toEqual([]);
  });

  it("ends the t95 named-tab request without claiming nothing changed after an unknown key", async () => {
    // t95 go_to_named_tab: stale, then a key whose effect is unknown, and the request ends there
    // unverified. The stale press is read again and tried once more.
    const r = loopRig("act", {
      answers: {
        observe: () => frameBody({ elements: [tab] }),
        act: (body) =>
          body.op === "act" && body.command.verb === "press"
            ? { outcome: "unknown_effect", t: 30 }
            : { outcome: "stale_target", reason: "element_changed", t: 15 },
      },
      turns: [
        stream("press #3\n"),
        stream("press cmd+4\n"),
        stream("press #3\n"),
        stream("done\n"),
      ],
    });
    r.typed("go to the Expense report tab");
    await vi.waitFor(() => expect(r.rows).toHaveLength(1));
    expect(pressed(r)).toEqual([3, 3]);
    expect(says(r)).toEqual([UNSURE_TEXT]);
    expect(r.rows[0]).toMatchObject({
      ended: "unverified",
      turns: 2,
      // The helper's stale rule is logged beside its code; no reason at all is `none`.
      refusals: ["stale_target", "stale_target", "unknown_effect"],
      refusalDetails: ["element_changed", "element_changed", "none"],
    });
  });

  const scrolls = (r: ReturnType<typeof loopRig>) =>
    r.sent.flatMap((body) =>
      body.op === "act" && body.command.verb === "scroll" ? [body.obs] : [],
    );

  const page = { id: 21, title: "Results", frame: { x: 0, y: 40, w: 1280, h: 760 } };

  it("scrolls once more on a new look after a stale refusal (t95 run 2 scroll_down_2)", async () => {
    let looks = 0;
    let acts = 0;
    const r = loopRig("act", {
      answers: {
        observe: () => frameBody({ obs: `obs-${++looks}`, window: page }),
        act: () => (++acts === 1 ? { outcome: "stale_target", t: 15 } : { outcome: "done", t: 20 }),
      },
    });
    r.typed("scroll down");
    await vi.waitFor(() => expect(r.rows).toHaveLength(1));
    // The same scroll, bound to the new look, so the helper checks the point again there.
    expect(scrolls(r)).toEqual(["obs-1", "obs-2"]);
    expect(r.rows[0]).toMatchObject({ kind: "instant", outcome: "done" });
    expect(says(r).join(" ")).not.toMatch(/didn't do that/);
  });

  it("retries a stale scroll only once, and never in another window", async () => {
    const always = loopRig("act", {
      answers: {
        observe: () => frameBody({ window: page }),
        act: () => ({ outcome: "stale_target", t: 30 }),
      },
    });
    always.typed("scroll down");
    await vi.waitFor(() => expect(always.rows).toHaveLength(1));
    expect(scrolls(always)).toHaveLength(2);
    expect(always.rows[0]?.outcome).not.toBe("done");
    expect(says(always)).toHaveLength(1);
    let looks = 0;
    const moved = loopRig("act", {
      answers: {
        observe: () => frameBody({ window: { id: ++looks === 1 ? 21 : 22, title: "Results" } }),
        act: () => ({ outcome: "stale_target", t: 30 }),
      },
    });
    moved.typed("scroll down");
    await vi.waitFor(() => expect(moved.rows).toHaveLength(1));
    expect(scrolls(moved)).toHaveLength(1);
  });

  it("only retries a stale scroll inside the same unchanged window", async () => {
    const side = { ...page, frame: { ...page.frame, x: 900, w: 300 } };
    const windows = [
      [side, side],
      [page, { ...page, title: "Another tab" }],
      [null, null],
      [
        { id: 21, title: "Results" },
        { id: 21, title: "Results" },
      ],
      [page, { ...page, frame: { ...page.frame, x: 200 } }],
      [page, { ...page, frame: { ...page.frame, h: 500 } }],
    ] as const;
    for (const [first, second] of windows) {
      let looks = 0;
      const r = loopRig("act", {
        answers: {
          observe: () => frameBody({ window: ++looks === 1 ? first : second }),
          act: () => ({ outcome: "stale_target", t: 30 }),
        },
      });
      r.typed("scroll down");
      await vi.waitFor(() => expect(r.rows).toHaveLength(1));
      expect(scrolls(r)).toHaveLength(1);
    }
  });

  it("does not retry a scroll when a different control covers the point", async () => {
    let looks = 0;
    const r = loopRig("act", {
      answers: {
        observe: () =>
          frameBody({
            window: page,
            elements: [
              {
                n: 1,
                role: "AXScrollArea",
                name: ++looks === 1 ? "Results" : "Preview",
                x: 0,
                y: 40,
                w: 1280,
                h: 760,
              },
            ],
          }),
        act: () => ({ outcome: "stale_target", t: 30 }),
      },
    });
    r.typed("scroll down");
    await vi.waitFor(() => expect(r.rows).toHaveLength(1));
    expect(scrolls(r)).toHaveLength(1);
  });

  const canvas = { id: 9, title: "Canvas", frame: { x: 0, y: 0, w: 1280, h: 800 } };

  it("scores a retried model step on the new look, and asks when the check is silent (H1)", async () => {
    const supprimer = { ...tab, n: 4, role: "AXButton", name: "Supprimer" };
    // The first look scores the step harmless; the retry's own score decides on the new look.
    for (const later of [1, null] as const) {
      let acts = 0;
      let asked = 0;
      const decide = vi.fn(async (request: { command: string }) => {
        const score = ++asked === 1 ? 0 : later;
        return score === null ? null : { command: request.command, score };
      });
      const r = loopRig("act", {
        grants: () => ({ grant: { ...grant, decider: "planner" }, check: async () => true }),
        server: (base) => ({ ...base, decide }),
        answers: {
          observe: () => frameBody({ elements: [supprimer] }),
          act: () =>
            ++acts === 1 ? { outcome: "stale_target", t: 15 } : { outcome: "done", t: 20 },
          confirm: () => ({ answer: "cancel" }),
        },
        turns: [stream("press #4\n"), stream("done\n")],
      });
      r.typed("tidy up this list");
      await vi.waitFor(() => expect(r.rows).toHaveLength(1));
      expect(decide, String(later)).toHaveBeenCalledTimes(2);
      expect(r.count("confirm"), String(later)).toBe(1);
      expect(pressed(r), String(later)).toEqual([4]);
    }
  });

  it("scores a model's handwriting by its words before any stroke, and asks on a high score", async () => {
    for (const score of [0.9, null] as const) {
      const decide = vi.fn(async (request: { command: string }) =>
        score === null ? null : { command: request.command, score },
      );
      const r = loopRig("act", {
        grants: () => ({ grant: { ...grant, decider: "planner" }, check: async () => true }),
        server: (base) => ({ ...base, decide }),
        capabilities: ["draw"],
        answers: {
          observe: () => frameBody({ elements: [], window: canvas }),
          confirm: () => ({ answer: "cancel" }),
        },
        turns: [stream('handwrite 300 300 400 80 "hello there"\n'), stream("done\n")],
      });
      r.typed("write hello there on the canvas");
      await vi.waitFor(() => expect(r.rows).toHaveLength(1));
      expect(decide, String(score)).toHaveBeenCalledTimes(1);
      expect(decide.mock.calls[0]?.[0].command).toBe(
        'draw handwriting "hello there" inside 300 300 400 80',
      );
      expect(r.count("confirm"), String(score)).toBe(1);
      expect(r.count("act"), String(score)).toBe(0);
    }
  });

  it("never sends the check a drawing line past its limit, and still asks when it is silent", async () => {
    const curves = Array.from(
      { length: 12 },
      (_, i) => `C ${100 + i * 20} 100 ${110 + i * 20} 700 ${120 + i * 20} 400`,
    ).join(" ");
    const written = `draw "M100 400 ${curves}"`;
    const parsed = parseCommandLine(written, { width: 1280, height: 800 });
    // The guard: the curve flattens to a canonical line past the check's 4,096 characters.
    expect(parsed.kind === "command" && parsed.canonical.length).toBeGreaterThan(
      LIVE_AGENT_MAX_COMMAND_LINE,
    );
    const commands: string[] = [];
    const decide = vi.fn(async (request: { command: string }) => {
      commands.push(request.command);
      return null;
    });
    const r = loopRig("act", {
      grants: () => ({ grant: { ...grant, decider: "planner" }, check: async () => true }),
      server: (base) => ({ ...base, decide }),
      capabilities: ["draw"],
      answers: {
        observe: () => frameBody({ elements: [], window: canvas }),
        confirm: () => ({ answer: "cancel" }),
      },
      turns: [stream(`${written}\n`), stream("done\n")],
    });
    r.typed("draw a wave on the canvas");
    await vi.waitFor(() => expect(r.rows).toHaveLength(1));
    expect(commands).toHaveLength(1);
    expect(commands[0]).toMatch(/^draw path of 1 strokes and \d+ points inside \d+ \d+ \d+ \d+ /);
    expect(commands[0]!.length).toBeLessThanOrEqual(LIVE_AGENT_MAX_COMMAND_LINE);
    // A silent check grants nothing: the drawing asks, and nothing is drawn unasked.
    expect(r.count("confirm")).toBe(1);
    expect(r.count("act")).toBe(0);
  });

  it("never says a tab key failed when its effect is only unknown", async () => {
    const r = loopRig("act", { answers: { act: () => ({ outcome: "unknown_effect", t: 30 }) } });
    r.typed("next tab");
    await vi.waitFor(() => expect(r.rows).toHaveLength(1));
    expect(says(r)).toEqual([UNSURE_TEXT]);
    expect(r.rows[0]?.outcome).toBe("unverified");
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
  share: { kind: "screen" },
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
  consent: {
    recipients: ["OpenAI"],
    version: LIVE_AGENT_CONSENT_VERSION,
    share: LIVE_AGENT_SHARE_SCREEN,
  },
};

function helperWire(
  cancel: Promise<void>,
  afterStart?: HelperEvent,
  permissions: LiveAgentPermissions = granted,
  helper: {
    readonly startError?: "no_permission" | "internal" | "stopped";
    readonly released?: boolean;
    /** What the cancel reply names as still down when `released` is false. */
    readonly held?: readonly string[];
    /** What a `permissions` request answers: new rows, or the helper's refusal. */
    readonly permissionsAfter?: LiveAgentPermissions | "unsupported";
    /** A wedged helper: answers a cancel with this stop event and never replies to it. */
    readonly stopOnCancel?: HelperEvent;
    /** What `hello` offers beyond capture and recordable. */
    readonly capabilities?: readonly LiveAgentCapability[];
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
        if (request.op === "hello")
          reply(
            helloReply(request.id, permissions, [
              "capture",
              "recordable",
              "listen",
              ...(helper.capabilities ?? []),
            ]),
          );
        if (request.op === "listen") reply({ id: request.id, op: "listen", listening: request.on });
        if (request.op === "recordable")
          reply({ id: request.id, op: "recordable", on: request.on });
        if (request.op === "textWindow")
          reply({ id: request.id, op: "textWindow", visible: request.visible });
        if (request.op === "heard")
          reply({ id: request.id, op: "heard", visible: request.visible });
        if (request.op === "speechKey") reply({ id: request.id, op: "speechKey", ok: true });
        if (request.op === "voicePlay") reply({ id: request.id, op: "voicePlay", ok: true });
        if (request.op === "voiceStop") reply({ id: request.id, op: "voiceStop", ok: true });
        if (request.op === "say") reply({ id: request.id, op: "say", spoken: false, t: 1 });
        if (request.op === "showInput") reply({ id: request.id, op: "showInput", shown: true });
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

  it("starts the helper with the pinned app, then stops when whole screen is selected", async () => {
    server.getConfig.mockResolvedValueOnce({
      ok: true,
      value: { ...config, share: safariShare, consent: { ...config.consent!, share: safariShare } },
    });
    server.startSession.mockResolvedValueOnce({
      ok: true,
      value: { ...grant, share: safariShare },
    });
    const sessions = await started();
    expect(wire.received[1]).toMatchObject({ op: "start", share: safariShare });
    sessions.configSaved({ ...config, version: 2 });
    await flush();
    expect(notify).toHaveBeenCalledWith(SETTINGS_CHANGED);
    expect(wire.ops().at(-1)).toBe("cancel");
    cancel.resolve();
  });

  const mail = {
    ...safariShare,
    name: "Mail",
    bundleId: "com.apple.mail",
    path: "/Applications/Mail.app",
  } as const;
  it.each([
    ["one app", "the whole screen", safariShare, LIVE_AGENT_SHARE_SCREEN],
    ["another app", "Safari", mail, safariShare],
    ["the whole screen", "Safari", LIVE_AGENT_SHARE_SCREEN, safariShare],
  ] as const)("never starts %s on an agreement given for %s", async (_, __, share, agreed) => {
    const saved = server.getConfig.getMockImplementation()!;
    server.getConfig.mockImplementation(
      async () =>
        ({
          ok: true,
          value: { ...config, share, consent: { ...config.consent!, share: agreed } },
        }) as const,
    );
    try {
      server.startSession.mockResolvedValueOnce({ ok: true, value: { ...grant, share } });
      const sessions = new LiveAgentSessions({
        host: mac,
        server: server as never,
        notify,
        record: () => undefined,
      });
      await sessions.start();
      await flush();
      expect(wire.ops()).not.toContain("start");
      expect(server.endSession).toHaveBeenCalledWith(grant.session);
      expect(notify).toHaveBeenCalledWith("Confirm who receives the screen in Settings first.");
    } finally {
      server.getConfig.mockImplementation(saved);
      cancel.resolve();
    }
  });

  it("does not start from an outdated review even if the saved recipients still match", async () => {
    const sessions = new LiveAgentSessions({
      host: mac,
      server: server as never,
      notify,
      record: () => undefined,
    });
    expect(await sessions.startForPanel(true, false, config.version - 1)).toEqual({
      ok: false,
      error: "unavailable",
    });
    expect(spawn).not.toHaveBeenCalled();
    expect(notify).toHaveBeenCalledWith(SETTINGS_CHANGED);
  });

  it("never turns the mic on for a shortcut's start under settings the setup page did not show", async () => {
    const sessions = new LiveAgentSessions({
      host: mac,
      server: server as never,
      notify,
      record: () => undefined,
    });
    const shortcut = sessions.start();
    expect(await sessions.startForPanel(true, false, config.version - 1)).toEqual({
      ok: false,
      error: "unavailable",
    });
    expect((await shortcut).ok).toBe(true);
    expect(wire.ops()).not.toContain("listen");
    cancel.resolve();
  });

  it("does not start the helper if the grant widens an app to the screen", async () => {
    server.getConfig.mockResolvedValueOnce({ ok: true, value: { ...config, share: safariShare } });
    const sessions = new LiveAgentSessions({
      host: mac,
      server: server as never,
      notify,
      record: () => undefined,
    });
    await sessions.start();
    await flush();
    expect(wire.ops()).not.toContain("start");
    expect(server.endSession).toHaveBeenCalledWith(grant.session);
    expect(notify).toHaveBeenCalledWith(SETTINGS_CHANGED);
    cancel.resolve();
  });

  it("shares one start across repeated presses before the helper connects", async () => {
    const sessions = new LiveAgentSessions({
      host: mac,
      server: server as never,
      notify,
      record: () => undefined,
    });
    const starts = Array.from({ length: 12 }, () => sessions.start());
    expect(sessions.focus()).toBe(false);
    for (const result of await Promise.all(starts))
      expect(result).toEqual({ ok: true, value: { state: "started" } });
    expect(spawn).toHaveBeenCalledTimes(1);
    expect(await sessions.start()).toEqual({ ok: true, value: { state: "focused" } });
    expect(notify).not.toHaveBeenCalled();
    cancel.resolve();
  });

  it("does not join a cancelled start or spawn its helper after stop", async () => {
    const sessions = new LiveAgentSessions({
      host: mac,
      server: server as never,
      notify,
      record: () => undefined,
    });
    const first = sessions.start();
    sessions.stop();
    const next = sessions.start();
    expect(await first).toEqual({ ok: false, error: "unavailable" });
    expect(await next).toEqual({ ok: true, value: { state: "started" } });
    expect(spawn).toHaveBeenCalledTimes(1);
    cancel.resolve();
  });

  it("keeps the active owner and identifies it for a start and a setup probe", async () => {
    const sessions = new LiveAgentSessions({
      host: mac,
      server: server as never,
      notify,
      record: () => undefined,
    });
    const blocked = async (error: string) => {
      expect(await sessions.start()).toEqual({ ok: false, error });
      expect(await sessions.permissions()).toEqual({ ok: false, error });
      expect(spawn).not.toHaveBeenCalled();
      expect(notify).not.toHaveBeenCalled();
    };
    for (const kind of ["controls", "display"] as const) {
      expect(liveControlGate.begin(kind)).toBe(true);
      try {
        await blocked(kind === "controls" ? "live_control_on" : "project_call_on");
        expect(liveControlGate.active).toBe(true);
      } finally {
        liveControlGate.end();
      }
    }
    await liveControlGate.withAgent(() => blocked("computer_action_on"));
  });

  it.each(["ready", "stop", "internal", "stopped", "changed"] as const)(
    "does not show a first-turn coach before a real panel (%s)",
    async (result) => {
      const cancelStart = result === "stop";
      if (result === "internal" || result === "stopped") {
        wire = helperWire(cancel.promise, undefined, granted, { startError: result });
        child.stdio[3] = wire.socket;
      }
      const pending = Promise.withResolvers<Awaited<ReturnType<typeof server.startSession>>>();
      server.startSession.mockReturnValueOnce(pending.promise);
      const sessions = new LiveAgentSessions({
        host: mac,
        server: server as never,
        notify,
        record: () => undefined,
      });
      const answered = vi.fn();
      const started = sessions.startForPanel(true).then((outcome) => {
        answered();
        return outcome;
      });
      await flush();
      expect(answered).not.toHaveBeenCalled();
      expect(wire.ops()).toEqual(["hello"]);
      if (cancelStart) sessions.stop();
      pending.resolve({
        ok: true,
        value: { ...grant, configVersion: result === "changed" ? 2 : 1 },
      });
      expect(await started).toEqual(
        result === "ready"
          ? { ok: true, value: { state: "started" } }
          : { ok: false, error: "unavailable" },
      );
      await flush();
      expect(wire.ops().includes("listen")).toBe(result === "ready");
      expect(notify).toHaveBeenCalledTimes(result === "internal" || result === "changed" ? 1 : 0);
      if (result !== "ready") expect(server.endSession).toHaveBeenCalledWith(grant.session);
      sessions.stop();
      cancel.resolve();
    },
  );

  it.each(["ready", "stop"] as const)(
    "answers the sidebar button once its panel is up, without listening (%s)",
    async (result) => {
      const pending = Promise.withResolvers<Awaited<ReturnType<typeof server.startSession>>>();
      server.startSession.mockReturnValueOnce(pending.promise);
      const sessions = new LiveAgentSessions({
        host: mac,
        server: server as never,
        notify,
        record: () => undefined,
      });
      // As the activate channel does: the shared start answers after hello, then the panel.
      expect(await sessions.start()).toEqual({ ok: true, value: { state: "started" } });
      const up = vi.fn();
      const panel = sessions.panelError().then((value) => {
        up();
        return value;
      });
      await flush();
      expect(up).not.toHaveBeenCalled();
      if (result === "stop") sessions.stop();
      pending.resolve({ ok: true, value: grant });
      expect(await panel).toBe(result === "ready" ? null : "unavailable");
      // A second press brings the same panel forward, never a second session.
      if (result === "ready") {
        expect(await sessions.start()).toEqual({ ok: true, value: { state: "focused" } });
        expect(await sessions.panelError()).toBeNull();
      }
      await flush();
      expect(wire.ops()).not.toContain("listen");
      sessions.stop();
      cancel.resolve();
    },
  );

  it.each(["panel", "start"] as const)(
    "tells a Claude refusal that closed the session before its caller asked (%s)",
    async (via) => {
      server.getConfig.mockResolvedValueOnce({
        ok: true,
        value: { ...config, provider: "anthropic" },
      } as const);
      server.startSession.mockResolvedValueOnce({ ok: false, error: "provider_billing" } as never);
      const sessions = new LiveAgentSessions({
        host: mac,
        server: server as never,
        notify,
        record: () => undefined,
      });
      const closed = async () => {
        await flush();
        child.emit("close", 0);
        await flush();
      };
      if (via === "start") {
        // The refusal and the helper's exit both land before the setup start reads the session.
        const start = sessions.start.bind(sessions);
        sessions.start = async () => {
          const result = await start();
          await closed();
          return result;
        };
        expect(await sessions.startForPanel(true)).toEqual({
          ok: false,
          error: "provider_billing",
        });
      } else {
        expect(await sessions.start()).toEqual({ ok: true, value: { state: "started" } });
        await closed();
        expect(await sessions.panelError()).toBe("provider_billing");
      }
      // After Stop the refusal answers nothing.
      sessions.stop();
      expect(await sessions.panelError()).toBe("unavailable");
      expect(notify).toHaveBeenCalledTimes(1);
      expect(notify.mock.calls[0]?.[0]).toMatch(/Anthropic API balance/);
      expect(wire.ops()).not.toContain("start");
      expect(wire.ops()).not.toContain("listen");
      cancel.resolve();
    },
  );

  it.each(["refusal", "expired", "timeout"] as const)(
    "explains a permission check %s only once",
    async (result) => {
      vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout", "performance"] });
      const missing = { ...granted, screen: "missing" as const };
      wire = helperWire(
        cancel.promise,
        undefined,
        missing,
        result === "timeout"
          ? {}
          : {
              permissionsAfter: result === "expired" ? missing : "unsupported",
            },
      );
      child.stdio[3] = wire.socket;
      const sessions = new LiveAgentSessions({
        host: mac,
        server: server as never,
        notify,
        record: () => undefined,
      });
      const started = sessions.startForPanel();
      await flush();
      await vi.advanceTimersByTimeAsync(CHECKLIST_MAX_MS);
      expect(await started).toMatchObject({ ok: false });
      expect(notify).toHaveBeenCalledTimes(1);
      expect(notify.mock.calls[0]?.[0]).toMatch(
        result === "timeout" ? /didn't respond/ : /permission/i,
      );
      expect(wire.ops()).not.toContain("start");
      cancel.resolve();
    },
  );

  it.each([true, false])(
    "Show the bar gives the text field the keyboard and leaves the microphone alone (helper can: %s)",
    async (can) => {
      wire = helperWire(cancel.promise, undefined, granted, {
        capabilities: can ? ["showInput"] : [],
      });
      child.stdio[3] = wire.socket;
      const sessions = new LiveAgentSessions({
        host: mac,
        server: server as never,
        notify,
        record: () => undefined,
      });
      // The coach shows after a start, so the session already runs when the button is pressed.
      expect(await sessions.startForPanel()).toEqual({ ok: true, value: { state: "started" } });
      expect(await sessions.startForPanel(undefined, true)).toEqual({
        ok: true,
        value: { state: "focused", input: can },
      });
      await flush();
      const shows = wire.received.filter((request) => request.op === "showInput");
      expect(shows).toEqual(can ? [expect.objectContaining({ hold: true })] : []);
      // Never a listen: a microphone the person left on stays on, and one left off stays off.
      expect(wire.ops()).not.toContain("listen");
      sessions.stop();
      cancel.resolve();
    },
  );

  it("labels only the actual talk shortcut, separately from ordinary microphone requests", async () => {
    wire = helperWire(cancel.promise, undefined, granted, { capabilities: ["talkShortcut"] });
    child.stdio[3] = wire.socket;
    const sessions = new LiveAgentSessions({
      host: mac,
      server: server as never,
      notify,
      record: () => undefined,
    });
    expect((await sessions.startForPanel()).ok).toBe(true);
    await sessions.listen(true);
    await sessions.listen(true, true);
    expect(wire.received.find((r) => r.op === "start")).toMatchObject({
      talkShortcut: "Control+Alt+H",
    });
    expect(wire.received.filter((r) => r.op === "listen").map((r) => r.shortcut)).toEqual([
      undefined,
      true,
    ]);
    sessions.stop();
    cancel.resolve();
  });

  it.each([
    ["held", "Control+Alt+H", "Control+Alt+H"],
    ["taken by another app", null, null],
  ])(
    "names the talk shortcut in start only while this app holds it (%s)",
    async (_, held, sent) => {
      wire = helperWire(cancel.promise, undefined, granted, { capabilities: ["talkShortcut"] });
      child.stdio[3] = wire.socket;
      const sessions = new LiveAgentSessions({
        host: mac,
        server: server as never,
        notify,
        record: () => undefined,
        talkShortcut: () => held,
      });
      expect((await sessions.startForPanel()).ok).toBe(true);
      const start = wire.received.find((r) => r.op === "start") as Record<string, unknown>;
      expect(start.talkShortcut).toBe(sent ?? undefined);
      sessions.stop();
      cancel.resolve();
    },
  );

  it("forgets a queued turn if Stop wins the grant race", async () => {
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
    const pending = Promise.withResolvers<Awaited<ReturnType<typeof server.startSession>>>();
    server.startSession.mockReturnValueOnce(pending.promise);
    const sessions = new LiveAgentSessions({
      host: mac,
      server: server as never,
      notify,
      record: () => undefined,
    });
    await sessions.start();
    await flush();
    await sessions.listen();
    sessions.stop();
    pending.resolve(await server.startSession());
    await flush();
    expect(wire.ops()).not.toContain("listen");
  });

  it.each([
    [1, 1],
    [2, 0],
    [3, 1],
  ])(
    "keeps the parity of %i shortcut presses before the panel attaches",
    async (presses, listens) => {
      vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
      const grant = Promise.withResolvers<Awaited<ReturnType<typeof server.startSession>>>();
      server.startSession.mockReturnValueOnce(grant.promise);
      const sessions = new LiveAgentSessions({
        host: mac,
        server: server as never,
        notify,
        record: () => undefined,
      });
      expect((await sessions.start()).ok).toBe(true);
      for (let i = 0; i < presses; i++) await sessions.listen(true, true);
      grant.resolve(await server.startSession());
      await flush();
      expect(wire.ops().filter((op) => op === "listen")).toHaveLength(listens);
      sessions.stop();
    },
  );

  it("waits for the grant and panel before opening a single turn", async () => {
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
    const grant = Promise.withResolvers<Awaited<ReturnType<typeof server.startSession>>>();
    server.startSession.mockReturnValueOnce(grant.promise);
    const sessions = new LiveAgentSessions({
      host: mac,
      server: server as never,
      notify,
      record: () => undefined,
    });
    expect((await sessions.start()).ok).toBe(true);
    await sessions.listen();
    await sessions.listen();
    expect(wire.ops()).toEqual(["hello"]);
    grant.resolve(await server.startSession());
    await flush();
    expect(wire.ops()).toEqual(["hello", "start", "listen"]);
    sessions.stop();
    expect(await sessions.listen()).toBe(false);
    expect(wire.ops().filter((op) => op === "listen")).toHaveLength(1);
  });

  it.each([
    ["the helper's idle stop", "idle_timeout", 1],
    ["Esc twice", "escape", 0],
    ["the Stop button", "stop_button", 0],
    ["a permission taken away", "permission_revoked", 0],
    ["the screen locking", "lock", 0],
    ["Stop in Persi or a settings change", null, 0],
    ["Stop in Persi after an idle stop", "then stop", 0],
    ["a settings save after an idle stop", "then save", 0],
  ] as const)("keeps follow-ups past %s only when it is a pause", async (_, reason, kept) => {
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
    const followUp = new RecentTargets(() => 0);
    const sessions = new LiveAgentSessions({
      host: mac,
      server: server as never,
      notify,
      record: () => undefined,
      followUp,
    });
    expect(await sessions.start()).toEqual({ ok: true, value: { state: "started" } });
    await flush();
    // A request of this session opened the editor.
    followUp.confirm(
      followUpTarget(
        { name: "Visual Studio Code", bundleId: "com.microsoft.VSCode", pid: 99 },
        null,
      ),
    );
    const idleFirst = reason === "then stop" || reason === "then save";
    if (reason === null) sessions.stop();
    else
      wire.socket.push(
        encodeHelperMessage({
          event: "stop",
          reason: idleFirst ? "idle_timeout" : reason,
          released: true,
        })!,
      );
    await flush();
    child.emit("close", null);
    await flush();
    if (idleFirst) {
      expect(followUp.size).toBe(1);
      expect(sessions.running).toBe(false);
      if (reason === "then stop") sessions.stop();
      else sessions.configSaved(config);
    }
    expect(followUp.size).toBe(kept);
  });

  it.each([
    ["the same settings", 1, 1],
    ["settings or consent changed elsewhere", 2, 0],
  ] as const)(
    "after an idle stop, the next start keeps follow-ups only under %s",
    async (_, version, kept) => {
      vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
      const followUp = new RecentTargets(() => 0);
      const sessions = new LiveAgentSessions({
        host: mac,
        server: server as never,
        notify,
        record: () => undefined,
        followUp,
      });
      expect(await sessions.start()).toEqual({ ok: true, value: { state: "started" } });
      await flush();
      // A request of this session opened the editor.
      followUp.confirm(
        followUpTarget(
          { name: "Visual Studio Code", bundleId: "com.microsoft.VSCode", pid: 99 },
          null,
        ),
      );
      wire.socket.push(
        encodeHelperMessage({ event: "stop", reason: "idle_timeout", released: true })!,
      );
      await flush();
      child.emit("close", null);
      await flush();
      expect(followUp.size).toBe(1);
      // The next start reads the settings again; it stops before the helper, which is enough.
      server.getConfig.mockResolvedValueOnce({ ok: true, value: { ...config, version } } as never);
      server.status.mockResolvedValueOnce({ ok: false, error: "unavailable" } as never);
      expect(await sessions.start()).toEqual({ ok: false, error: "unavailable" });
      expect(followUp.size).toBe(kept);
    },
  );

  it("forgets follow-ups on a settings save while a settings probe holds the helper", async () => {
    const followUp = new RecentTargets(() => 0);
    followUp.confirm(
      followUpTarget(
        { name: "Visual Studio Code", bundleId: "com.microsoft.VSCode", pid: 99 },
        null,
      ),
    );
    const sessions = new LiveAgentSessions({
      host: mac,
      server: server as never,
      notify,
      record: () => undefined,
      followUp,
    });
    const reading = sessions.permissions();
    await flush();
    expect(wire.ops()).toContain("hello");
    sessions.configSaved({ ...config, version: 2 });
    expect(followUp.size).toBe(0);
    cancel.resolve();
    await flush();
    child.emit("close", 0);
    await reading.catch(() => undefined);
  });

  it("asks for a new turn on every press after the mic turned off", async () => {
    const sessions = await started();
    // One-shot turns end in the helper with the mic off; each press must re-arm it.
    for (const press of [1, 2, 3]) {
      expect(await sessions.listen()).toBe(true);
      wire.socket.push(encodeHelperMessage({ event: "mute", on: true })!);
      await flush();
      expect(wire.received.filter((r) => r.op === "listen" && r.on)).toHaveLength(press);
    }
  });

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
    // The helper gets the agent drain to stop its screen capture before SIGKILL.
    const { AGENT_EXIT_DRAIN_MS } = await import("../window/LiveControl.ts");
    vi.advanceTimersByTime(AGENT_EXIT_DRAIN_MS - 1);
    expect(child.kill).toHaveBeenLastCalledWith("SIGTERM");
    vi.advanceTimersByTime(1);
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

  it("prefers a typed request arriving with the start reply over a queued listen", async () => {
    const grant = Promise.withResolvers<Awaited<ReturnType<typeof server.startSession>>>();
    server.startSession.mockReturnValueOnce(grant.promise);
    wire = helperWire(cancel.promise, { event: "typed", text: "scroll down" });
    child.stdio[3] = wire.socket;
    const sessions = new LiveAgentSessions({
      host: mac,
      server: server as never,
      notify,
      record: () => undefined,
    });
    expect(await sessions.start()).toEqual({ ok: true, value: { state: "started" } });
    await sessions.listen();
    grant.resolve(await server.startSession());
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

  it("shows or hides the open overlays in recordings at once and keeps the session running", async () => {
    const sessions = await started();
    // Off by default: the helper keeps its overlays hidden and is never asked.
    expect(wire.ops()).not.toContain("recordable");
    sessions.configSaved({ ...config, showInRecordings: true });
    await flush();
    sessions.configSaved({ ...config, showInRecordings: false });
    await flush();
    const asked = wire.received.filter((request) => request.op === "recordable");
    expect(asked.map((request) => request.op === "recordable" && request.on)).toEqual([
      true,
      false,
    ]);
    expect(sessions.running).toBe(true);
    expect(notify).not.toHaveBeenCalledWith(SETTINGS_CHANGED);
    expect(server.endSession).not.toHaveBeenCalled();
    // The same setting saved with any other change ends the session as before.
    sessions.configSaved({ ...config, showInRecordings: true, speak: true });
    await flush();
    expect(notify).toHaveBeenCalledWith(SETTINGS_CHANGED);
    expect(wire.ops().at(-1)).toBe("cancel");
    cancel.resolve();
  });

  it("hides the person's words in the bubble when Show what Persi Jarvis heard is off, and nothing else changes", async () => {
    wire = helperWire(cancel.promise, undefined, granted, { capabilities: ["heard"] });
    child.stdio[3] = wire.socket;
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
    server.turn.mockImplementation((_request: unknown, signal: AbortSignal, onChunk: never) =>
      stream("say: Hello.")(onChunk, signal),
    );
    const sessions = new LiveAgentSessions({
      host: mac,
      server: server as never,
      notify,
      record: () => undefined,
    });
    expect(await sessions.start()).toEqual({ ok: true, value: { state: "started" } });
    await flush();
    // A config saved before the setting existed shows them.
    const heard = () =>
      wire.received.flatMap((request) => (request.op === "heard" ? [request.visible] : []));
    expect(heard()).toEqual([true]);
    // Off in Settings: applied at once, and the session goes on (display only, same consent).
    sessions.configSaved({ ...config, showHeard: false });
    await flush();
    expect(heard()).toEqual([true, false]);
    expect(sessions.running).toBe(true);
    expect(notify).not.toHaveBeenCalledWith(SETTINGS_CHANGED);
    wire.socket.push(encodeHelperMessage({ event: "typed", text: "summarize this page" })!);
    await flush();
    const observe = wire.received.find((request) => request.op === "observe")!;
    wire.socket.push(encodeHelperMessage({ ...frameBody(), id: observe.id, op: "observe" })!);
    for (let i = 0; i < 6; i++) await flush();
    // The planner still gets the words; the bubble gets the state without them.
    expect(server.turn.mock.calls[0]![0]).toMatchObject({ task: "summarize this page" });
    const states = wire.received.filter((request) => request.op === "state");
    expect(states.some((request) => request.state === "thinking")).toBe(true);
    expect(states.every((request) => request.transcript === undefined)).toBe(true);
    // On again: the words show with the next state.
    sessions.configSaved({ ...config, showHeard: true });
    await flush();
    expect(heard()).toEqual([true, false, true]);
    sessions.stop();
    cancel.resolve();
    server.turn.mockReset();
  });

  it("gives the helper the text window settings, applies changes live and saves the person's toggle", async () => {
    wire = helperWire(cancel.promise, undefined, granted, { capabilities: ["textWindow"] });
    child.stdio[3] = wire.socket;
    const saved: unknown[] = [];
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
    const sessions = new LiveAgentSessions({
      host: mac,
      server: server as never,
      notify,
      record: () => undefined,
      saveDisplay: async (patch) => saved.push(patch),
    });
    expect(await sessions.start()).toEqual({ ok: true, value: { state: "started" } });
    await flush();
    // Before the panel shows: the defaults, hidden, for a config saved before the setting existed.
    expect(wire.ops()).toEqual(["hello", "textWindow", "start"]);
    const texts = () =>
      wire.received.flatMap((request) =>
        request.op === "textWindow"
          ? [
              {
                visible: request.visible,
                font: request.font,
                size: request.size,
                reset: request.reset,
              },
            ]
          : [],
      );
    expect(texts()).toEqual([{ visible: false, font: "system", size: 22, reset: 0 }]);
    // Settings shows it in a big serif: applied at once, and the session goes on.
    sessions.configSaved({ ...config, textWindow: true, textFont: "serif", textSize: 120 });
    await flush();
    expect(texts().at(-1)).toEqual({ visible: true, font: "serif", size: 120, reset: 0 });
    expect(sessions.running).toBe(true);
    expect(notify).not.toHaveBeenCalledWith(SETTINGS_CHANGED);
    // The same settings again send nothing.
    sessions.configSaved({ ...config, textWindow: true, textFont: "serif", textSize: 120 });
    await flush();
    expect(texts()).toHaveLength(2);
    // The person hides it with its close button: saved as a display-only change, never echoed.
    wire.socket.push(encodeHelperMessage({ event: "textWindow", visible: false })!);
    await flush();
    expect(saved).toEqual([{ textWindow: false }]);
    sessions.configSaved({ ...config, textWindow: false, textFont: "serif", textSize: 120 });
    await flush();
    expect(texts()).toHaveLength(2);
    // Reset in Settings raises the counter: the helper puts the window back.
    sessions.configSaved({
      ...config,
      textWindow: false,
      textFont: "system",
      textSize: 22,
      textReset: 1,
    });
    await flush();
    expect(texts().at(-1)).toEqual({ visible: false, font: "system", size: 22, reset: 1 });
    expect(sessions.running).toBe(true);
    sessions.stop();
    cancel.resolve();
  });

  describe("OpenAI speech at session start", () => {
    const SECRET = "ek_test_SYNTHETIC";
    const speechConfig: LiveAgentConfig = {
      ...config,
      speechBackend: "openai-realtime",
      consent: { ...config.consent!, audio: ["OpenAI"] },
    };
    type Secret =
      | {
          readonly ok: true;
          readonly value: { secret: string; expiresAtMs: number; model: string };
        }
      | { readonly ok: false; readonly error: string };
    const speechSecret = vi.fn(async (_signal?: AbortSignal): Promise<Secret> => ({
      ok: true,
      value: { secret: SECRET, expiresAtMs: 1_900_000_000_000, model: "gpt-live-transcribe" },
    }));
    const rows: TimingRow[] = [];
    let timers: { ms: number; run: () => void; live: boolean }[] = [];
    const clock = { now: 0, wall: 1_800_000_000_000 };
    const secretOf = (secret: string): Secret => ({
      ok: true,
      value: { secret, expiresAtMs: 1_900_000_000_000, model: "gpt-live-transcribe" },
    });
    /** A speech secret that arrives only when the test says. */
    const deferredSecret = () => {
      const pending = Promise.withResolvers<Secret>();
      speechSecret.mockImplementationOnce(() => pending.promise);
      return pending;
    };
    const fallbackEvent = (reason: "expired" | "no_key" | "timeout") =>
      encodeHelperMessage({ event: "speechFallback", from: "openai-realtime", reason })!;
    const keyLostEvent = (reason: "expired" | "no_key") =>
      encodeHelperMessage({ event: "speechKeyLost", reason })!;

    const begin = async (
      cloudSpeech: boolean,
      capabilities: readonly LiveAgentCapability[],
      overrides: Record<string, unknown> = {},
      permissions: LiveAgentPermissions = granted,
    ) => {
      wire = helperWire(cancel.promise, undefined, permissions, { capabilities });
      child.stdio[3] = wire.socket;
      timers = [];
      clock.now = 0;
      rows.length = 0;
      speechSecret.mockClear();
      vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
      const sessions = new LiveAgentSessions({
        host: mac,
        server: {
          ...server,
          getConfig: vi.fn(async () => ({ ok: true, value: speechConfig }) as const),
          speechSecret,
          ...overrides,
        } as never,
        notify,
        record: (row) => rows.push(row),
        cloudSpeech,
        now: () => clock.now,
        wallNow: () => clock.wall,
        after: (ms, run) => {
          const timer = { ms, run, live: true };
          timers.push(timer);
          return () => {
            timer.live = false;
          };
        },
      });
      expect(await sessions.start()).toEqual({ ok: true, value: { state: "started" } });
      await flush();
      await flush();
      return sessions;
    };
    const hello = () => wire.received.find((request) => request.op === "hello")!;
    const refresh = () =>
      timers.filter((timer) => timer.live && timer.ms === SPEECH_KEY_REFRESH_MS);
    const SPEECH_WAITS = [SPEECH_KEY_WAIT_MS, SPEECH_KEY_REFRESH_MS, ...SPEECH_KEY_RETRY_MS];
    /** Every speech timer still armed: the start wait, the refresh and each retry. */
    const speechTimers = () =>
      timers.filter((timer) => timer.live && SPEECH_WAITS.includes(timer.ms));
    const fire = async (ms: number) => {
      const timer = timers.find((item) => item.live && item.ms === ms)!;
      expect(timer).toBeDefined();
      timer.live = false;
      timer.run();
      await flush();
      await flush();
    };

    it("sends the backend, then a secret before start, and a new one every 45 minutes until stop", async () => {
      const sessions = await begin(true, ["cloudSpeech"]);
      expect(hello()).toMatchObject({ speechBackend: "openai-realtime" });
      expect(wire.ops()).toEqual(["hello", "speechKey", "start"]);
      expect(speechSecret).toHaveBeenCalledTimes(1);
      expect(wire.received[1]).toMatchObject({ secret: SECRET, model: "gpt-live-transcribe" });
      expect(notify).not.toHaveBeenCalled();
      expect(refresh()).toHaveLength(1);
      refresh()[0]!.live = false;
      timers.find((timer) => timer.ms === SPEECH_KEY_REFRESH_MS)!.run();
      await flush();
      await flush();
      expect(wire.ops().filter((op) => op === "speechKey")).toHaveLength(2);
      expect(refresh()).toHaveLength(1);
      // The session ends: no refresh is left behind.
      sessions.stop();
      expect(refresh()).toHaveLength(0);
      cancel.resolve();

      // The secret crosses the wire once per speechKey request and nowhere else.
      const outside = [
        ...wire.received.filter((request) => request.op !== "speechKey"),
        ...notify.mock.calls,
        ...rows,
      ];
      expect(JSON.stringify(outside)).not.toContain(SECRET);
      expect(JSON.stringify(outside)).not.toContain("SYNTHETIC");
    });

    it("starts on this Mac with one note when the helper cannot use OpenAI speech", async () => {
      const sessions = await begin(true, []);
      expect(hello()).toMatchObject({ speechBackend: "openai-realtime" });
      expect(wire.ops()).toEqual(["hello", "start"]);
      expect(speechSecret).not.toHaveBeenCalled();
      expect(notify.mock.calls).toEqual([[speechUnavailableText("helper")]]);
      expect(sessions.running).toBe(true);
      sessions.stop();
      cancel.resolve();
    });

    it.each([
      [
        "no_speech_key",
        /add an OpenAI API key in Settings\. Using speech recognition on this Mac\./,
      ],
      ["key_rejected", /did not accept the API key\. Using speech recognition on this Mac\./],
      ["speech_unavailable", /not available right now\. Using speech recognition on this Mac\./],
    ] as const)(
      "starts on this Mac with one plain note when no secret comes (%s)",
      async (error, note) => {
        speechSecret.mockResolvedValueOnce({ ok: false, error } as never);
        const sessions = await begin(true, ["cloudSpeech"]);
        expect(wire.ops()).toEqual(["hello", "start"]);
        expect(notify).toHaveBeenCalledTimes(1);
        expect(notify.mock.calls[0]![0]).toMatch(note);
        expect(sessions.running).toBe(true);
        if (error !== "speech_unavailable") {
          expect(speechTimers()).toHaveLength(0);
          wire.socket.push(fallbackEvent("no_key"));
          await flush();
          expect(speechSecret).toHaveBeenCalledTimes(1);
        }
        sessions.stop();
        cancel.resolve();
      },
    );

    it("sends the note for a refused key to an app window as { note } and never waits for it (M3-10)", async () => {
      const appWindow = (focused: boolean, gone = false, listens = true) => {
        const send = vi.fn();
        return {
          send,
          listens,
          isDestroyed: () => gone,
          isFocused: () => focused,
          webContents: { isDestroyed: () => gone, send },
        };
      };
      const banner = vi.fn();
      // The app's windows never answer: the note has nothing to show on, and nothing waits for it.
      notify.mockImplementationOnce(
        makeLiveAgentNote({
          windows: () => new Promise<never>(() => undefined),
          listens: () => true,
          banner,
        }),
      );
      speechSecret.mockResolvedValueOnce({ ok: false, error: "no_speech_key" } as never);
      const sessions = await begin(true, ["cloudSpeech"]);
      // Sent with no wait at all, so sooner than SPEECH_KEY_WAIT_MS.
      expect(wire.ops()).toEqual(["hello", "start"]);
      expect(speechTimers()).toHaveLength(0);
      expect(banner).not.toHaveBeenCalled();
      sessions.stop();
      cancel.resolve();

      const text = speechUnavailableText("no_speech_key");
      const [closed, behind, front] = [appWindow(true, true), appWindow(false), appWindow(true)];
      const listens = (window: { listens: boolean }) => window.listens;
      makeLiveAgentNote({ windows: async () => [closed, behind, front], listens, banner })(text);
      await flush();
      // Not a string: a preload from before this shape passes only strings on, so it drops this.
      expect(front.send.mock.calls).toEqual([[LIVE_AGENT_NOTICE_CHANNEL, { note: text }]]);
      makeLiveAgentNote({ windows: async () => [front], listens, banner })(
        "Terra at Faster.",
        true,
      );
      await flush();
      expect(front.send).toHaveBeenLastCalledWith(LIVE_AGENT_NOTICE_CHANNEL, {
        note: "Terra at Faster.",
        confirmation: true,
      });
      expect(closed.send).not.toHaveBeenCalled();
      expect(behind.send).not.toHaveBeenCalled();
      expect(banner).not.toHaveBeenCalled();
      // The window in front shows no notes (sign-in, pairing, an older page): the first one that
      // does keeps the note, and a notification says it now.
      const signIn = appWindow(true, false, false);
      makeLiveAgentNote({ windows: async () => [closed, signIn, behind], listens, banner })(text);
      await flush();
      expect(signIn.send).not.toHaveBeenCalled();
      expect(behind.send.mock.calls).toEqual([[LIVE_AGENT_NOTICE_CHANNEL, { note: text }]]);
      expect(banner.mock.calls).toEqual([[text]]);
    });

    it("asks for a secret only after the grant", async () => {
      let issued = false;
      const startSession = vi.fn(async () => {
        expect(speechSecret).not.toHaveBeenCalled();
        issued = true;
        return { ok: true, value: grant } as const;
      });
      const sessions = await begin(true, ["cloudSpeech"], { startSession });
      expect(issued).toBe(true);
      expect(speechSecret).toHaveBeenCalledTimes(1);
      expect(wire.ops()).toEqual(["hello", "speechKey", "start"]);
      sessions.stop();
      cancel.resolve();
    });

    it("never asks for a secret when the grant is refused", async () => {
      const refused = vi.fn(async () => ({ ok: false, error: "consent_required" }) as const);
      const sessions = await begin(true, ["cloudSpeech"], { startSession: refused });
      expect(refused).toHaveBeenCalled();
      expect(speechSecret).not.toHaveBeenCalled();
      expect(wire.ops()).not.toContain("speechKey");
      expect(speechTimers()).toHaveLength(0);
      expect(wire.ops()).toEqual(["hello", "cancel"]);
      sessions.stop();
      cancel.resolve();
    });

    it("starts after the short wait when the secret does not come, and sends it when it does", async () => {
      const pending = deferredSecret();
      const sessions = await begin(true, ["cloudSpeech"]);
      expect(wire.ops()).toEqual(["hello"]);
      expect(speechTimers().map((timer) => timer.ms)).toEqual([SPEECH_KEY_WAIT_MS]);
      await fire(SPEECH_KEY_WAIT_MS);
      expect(wire.ops()).toEqual(["hello", "start"]);
      expect(sessions.running).toBe(true);
      expect(notify).not.toHaveBeenCalled();
      pending.resolve(secretOf(SECRET));
      await flush();
      await flush();
      expect(wire.ops()).toEqual(["hello", "start", "speechKey"]);
      expect(speechTimers().map((timer) => timer.ms)).toEqual([SPEECH_KEY_REFRESH_MS]);
      sessions.stop();
      expect(speechTimers()).toHaveLength(0);
      cancel.resolve();
    });

    it("sends nothing and arms nothing when the session stops while the secret is on its way", async () => {
      const pending = deferredSecret();
      const sessions = await begin(true, ["cloudSpeech"]);
      sessions.stop();
      // The start wait ends with the session.
      expect(speechTimers()).toHaveLength(0);
      pending.resolve(secretOf(SECRET));
      await flush();
      await flush();
      expect(wire.ops()).not.toContain("speechKey");
      expect(wire.ops()).not.toContain("start");
      expect(speechTimers()).toHaveLength(0);
      cancel.resolve();
    });

    describe("without Speech Recognition (M3-03)", () => {
      const denied: LiveAgentPermissions = { ...granted, speech: "denied" };
      const listens = () => wire.received.filter((request) => request.op === "listen");
      const states = () => wire.received.filter((request) => request.op === "state");
      const started = async (permissions = denied) => {
        const pending = deferredSecret();
        // helperWire already advertises "listen"; passing it again would duplicate a capability.
        const sessions = await begin(true, ["cloudSpeech"], {}, permissions);
        // Typing is never held longer than any start: the bar comes after the usual short wait.
        expect(speechTimers().map((timer) => timer.ms)).toEqual([SPEECH_KEY_WAIT_MS]);
        await fire(SPEECH_KEY_WAIT_MS);
        expect(wire.ops()).toEqual(["hello", "start"]);
        expect(sessions.running).toBe(true);
        return { sessions, pending };
      };

      it("holds only the listen until the first secret comes, showing progress, then listens", async () => {
        const { sessions, pending } = await started();
        const heard = sessions.listen(true);
        await flush();
        expect(listens()).toHaveLength(0);
        expect(states()).toEqual([
          expect.objectContaining({
            op: "state",
            state: "listening",
            label: "Starting microphone…",
          }),
        ]);
        pending.resolve(secretOf(SECRET));
        expect(await heard).toBe(true);
        expect(wire.ops()).toEqual(["hello", "start", "state", "speechKey", "state", "listen"]);
        expect(states()[1]).toMatchObject({ op: "state", state: "idle" });
        expect(listens()[0]).toMatchObject({ on: true });
        // Once the secret is in, a later press is not held.
        expect(await sessions.listen(true)).toBe(true);
        expect(listens()).toHaveLength(2);
        sessions.stop();
        cancel.resolve();
      });

      it("holds a start-time listen while the bar opens after the 2 s cap, then listens on key", async () => {
        const pending = deferredSecret();
        const sessions = await begin(true, ["cloudSpeech"], {}, denied);
        // Asked to listen before start completes (e.g. Try / talk shortcut at start).
        expect(await sessions.listen(true, true)).toBe(true);
        expect(speechTimers().map((timer) => timer.ms)).toEqual([SPEECH_KEY_WAIT_MS]);
        await fire(SPEECH_KEY_WAIT_MS);
        expect(wire.ops()).toEqual(["hello", "start", "state"]);
        expect(listens()).toHaveLength(0);
        pending.resolve(secretOf(SECRET));
        await flush();
        await flush();
        expect(wire.ops()).toEqual(["hello", "start", "state", "speechKey", "state", "listen"]);
        expect(listens()[0]).toMatchObject({ on: true });
        sessions.stop();
        cancel.resolve();
      });

      it("never listens after a refused secret, clears the hold state, and names the reason", async () => {
        const { sessions, pending } = await started();
        const heard = sessions.listen(true);
        await flush();
        expect(states()).toHaveLength(1);
        pending.resolve({ ok: false, error: "no_speech_key" });
        expect(await heard).toBe(false);
        expect(listens()).toHaveLength(0);
        expect(states()[1]).toMatchObject({ op: "state", state: "idle" });
        expect(notify.mock.calls).toEqual([[speechUnavailableText("no_speech_key", false)]]);
        sessions.stop();
        cancel.resolve();
      });

      it.each(["stop", "second press", "mic off", "takeover", "typed", "mute"] as const)(
        "a %s ends the held listen and nothing listens later",
        async (how) => {
          const { sessions, pending } = await started();
          const heard = sessions.listen(true);
          await flush();
          if (how === "stop") sessions.stop();
          if (how === "second press") expect(await sessions.listen(true)).toBe(false);
          if (how === "mic off") await sessions.listen(false);
          if (how === "takeover") wire.socket.push(encodeHelperMessage({ event: "takeover" })!);
          if (how === "typed")
            wire.socket.push(encodeHelperMessage({ event: "typed", text: "open settings" })!);
          if (how === "mute") wire.socket.push(encodeHelperMessage({ event: "mute", on: true })!);
          await flush();
          expect(await heard).toBe(false);
          if (how === "mute") expect(states()[1]).toMatchObject({ op: "state", state: "idle" });
          pending.resolve(secretOf(SECRET));
          await flush();
          await flush();
          expect(listens().filter((request) => request.on)).toHaveLength(0);
          sessions.stop();
          cancel.resolve();
        },
      );

      it("never listens after a fast first-key refusal before start completes or on a later press", async () => {
        const grantPending = Promise.withResolvers<{ ok: true; value: LiveAgentGrant }>();
        const startSession = vi.fn(() => grantPending.promise);
        speechSecret.mockResolvedValueOnce({ ok: false, error: "no_speech_key" } as never);
        const sessions = await begin(
          true,
          ["cloudSpeech", "speechBackup"],
          { startSession },
          denied,
        );
        // Queue a start-time voice request before start finishes.
        expect(await sessions.listen(true, true)).toBe(true);
        grantPending.resolve({ ok: true, value: grant });
        await flush();
        await flush();
        expect(sessions.running).toBe(true);
        expect(wire.received).toContainEqual(
          expect.objectContaining({ op: "speechKey", unavailable: true }),
        );
        expect(listens()).toHaveLength(0);
        // A later talk-shortcut press after refusal also never fires listen(true).
        expect(await sessions.listen(true, true)).toBe(false);
        expect(listens()).toHaveLength(0);
        // Allowing Speech Recognition later lets the backup hear again.
        wire.socket.push(encodeHelperMessage({ event: "permissions", permissions: granted })!);
        await flush();
        expect(await sessions.listen(true, true)).toBe(true);
        expect(listens()).toHaveLength(1);
        sessions.stop();
        cancel.resolve();
      });

      it("does not fire start-time listen after a fast transient first-key failure", async () => {
        const grantPending = Promise.withResolvers<{ ok: true; value: LiveAgentGrant }>();
        const startSession = vi.fn(() => grantPending.promise);
        speechSecret.mockResolvedValueOnce({ ok: false, error: "unavailable" } as never);
        const sessions = await begin(
          true,
          ["cloudSpeech", "speechBackup"],
          { startSession },
          denied,
        );
        expect(await sessions.listen(true, true)).toBe(true);
        grantPending.resolve({ ok: true, value: grant });
        await flush();
        await flush();
        expect(sessions.running).toBe(true);
        expect(wire.received).toContainEqual(
          expect.objectContaining({ op: "speechKey", unavailable: true }),
        );
        expect(listens()).toHaveLength(0);
        sessions.stop();
        cancel.resolve();
      });

      it("does not hold the listen when Speech Recognition can back OpenAI up", async () => {
        const { sessions, pending } = await started(granted);
        expect(await sessions.listen(true)).toBe(true);
        expect(listens()).toHaveLength(1);
        expect(states()).toHaveLength(0);
        pending.resolve(secretOf(SECRET));
        sessions.stop();
        cancel.resolve();
      });
    });

    it("never gives a new session's helper the secret an ended session asked for", async () => {
      const old = deferredSecret();
      const sessions = await begin(true, ["cloudSpeech"]);
      const first = wire;
      sessions.stop();
      const next = nextSpeechHelper(["cloudSpeech"]);
      const fresh = deferredSecret();
      let answer: unknown;
      void sessions.start().then((value) => (answer = value));
      cancel.resolve();
      await flush();
      child.emit("close", 0);
      await vi.waitFor(() => expect(answer).toEqual({ ok: true, value: { state: "started" } }));
      await flush();
      old.resolve(secretOf("ek_test_SYNTHETIC_OLD"));
      await flush();
      await flush();
      fresh.resolve(secretOf("ek_test_SYNTHETIC_NEW"));
      await vi.waitFor(() => expect(next.wire.ops()).toContain("start"));
      const sent = JSON.stringify([...first.received, ...next.wire.received]);
      expect(sent).not.toContain("ek_test_SYNTHETIC_OLD");
      expect(next.wire.received.find((request) => request.op === "speechKey")).toMatchObject({
        secret: "ek_test_SYNTHETIC_NEW",
      });
      sessions.stop();
      await flush();
      next.child.emit("close", 0);
    });

    it("leaves no refresh armed when the helper closes mid-session", async () => {
      const sessions = await begin(true, ["cloudSpeech"]);
      expect(refresh()).toHaveLength(1);
      child.emit("close", 0);
      await flush();
      expect(sessions.running).toBe(false);
      expect(speechTimers()).toHaveLength(0);
      cancel.resolve();
    });

    it("retries a failed secret at 15 s, 60 s and 5 min, then every 45 minutes, with one note", async () => {
      speechSecret
        .mockResolvedValueOnce({ ok: false, error: "speech_unavailable" } as never)
        .mockResolvedValueOnce({ ok: false, error: "speech_unavailable" } as never)
        .mockResolvedValueOnce({ ok: false, error: "speech_unavailable" } as never)
        .mockResolvedValueOnce({ ok: false, error: "speech_unavailable" } as never);
      const sessions = await begin(true, ["cloudSpeech"]);
      expect(wire.ops()).toEqual(["hello", "start"]);
      const armed = () => speechTimers().map((timer) => timer.ms);
      expect(armed()).toEqual([15_000]);
      await fire(15_000);
      expect(armed()).toEqual([60_000]);
      await fire(60_000);
      expect(armed()).toEqual([300_000]);
      await fire(300_000);
      expect(armed()).toEqual([SPEECH_KEY_REFRESH_MS]);
      expect(wire.ops()).not.toContain("speechKey");
      await fire(SPEECH_KEY_REFRESH_MS);
      expect(speechSecret).toHaveBeenCalledTimes(5);
      expect(wire.ops().filter((op) => op === "speechKey")).toHaveLength(1);
      expect(armed()).toEqual([SPEECH_KEY_REFRESH_MS]);
      // A later failure starts the short retries again.
      speechSecret.mockResolvedValueOnce({ ok: false, error: "speech_unavailable" } as never);
      await fire(SPEECH_KEY_REFRESH_MS);
      expect(armed()).toEqual([15_000]);
      expect(notify).toHaveBeenCalledTimes(1);
      sessions.stop();
      expect(speechTimers()).toHaveLength(0);
      cancel.resolve();
    });

    it("explains a refused renewal once without claiming the current key has expired", async () => {
      const sessions = await begin(true, ["cloudSpeech"]);
      speechSecret.mockResolvedValueOnce({ ok: false, error: "key_rejected" });
      await fire(SPEECH_KEY_REFRESH_MS);
      expect(speechTimers()).toHaveLength(0);
      expect(notify.mock.calls[0]?.[0]).toMatch(/did not accept the API key.*OpenAI speech access/);
      expect(notify.mock.calls[0]?.[0]).not.toContain("Using speech recognition on this Mac");
      clock.now += SPEECH_KEY_FORCED_EVERY_MS;
      wire.socket.push(keyLostEvent("expired"));
      await flush();
      expect(speechSecret).toHaveBeenCalledTimes(2);
      expect(notify).toHaveBeenCalledTimes(1);
      sessions.stop();
      cancel.resolve();
    });

    it("stops both renewal paths when a retry finds the grant revoked", async () => {
      speechSecret
        .mockResolvedValueOnce({ ok: false, error: "timeout" })
        .mockResolvedValueOnce({ ok: false, error: "grant_revoked" });
      const sessions = await begin(true, ["cloudSpeech"]);
      await fire(15_000);
      expect(speechTimers()).toHaveLength(0);
      clock.now += SPEECH_KEY_FORCED_EVERY_MS;
      wire.socket.push(keyLostEvent("expired"));
      await flush();
      expect(speechSecret).toHaveBeenCalledTimes(2);
      expect(wire.ops()).not.toContain("speechKey");
      expect(notify).toHaveBeenCalledTimes(2);
      expect(notify.mock.calls[1]?.[0]).toMatch(
        /Permission for this session ended.*OpenAI speech access/,
      );
      expect(notify.mock.calls[1]?.[0]).not.toContain("renew");
      sessions.stop();
      cancel.resolve();
    });

    it.each([
      [["cloudSpeech", "micStop"] as LiveAgentCapability[], true],
      [["cloudSpeech"] as LiveAgentCapability[], false],
    ])(
      "a later refusal forgets the key and turns a mic that stays on off (%j)",
      async (caps, stops) => {
        speechSecret
          .mockResolvedValueOnce(secretOf(SECRET))
          .mockResolvedValueOnce({ ok: false, error: "budget" });
        const sessions = await begin(true, caps);
        await fire(SPEECH_KEY_REFRESH_MS);
        const offs = wire.received.filter((r) => r.op === "listen");
        expect(offs).toEqual(
          stops
            ? [
                expect.objectContaining({
                  on: false,
                  forgetKey: true,
                  reason:
                    "OpenAI speech stopped. This session reached its spending limit. Turning the mic on again uses this Mac's speech.",
                }),
              ]
            : [],
        );
        if (stops) {
          // Turning the mic back on after a refusal never mints another OpenAI key.
          expect(await sessions.listen(true, true)).toBe(true);
          clock.now += SPEECH_KEY_FORCED_EVERY_MS;
          wire.socket.push(keyLostEvent("no_key"));
          await flush();
          expect(speechSecret).toHaveBeenCalledTimes(2);
        }
        sessions.stop();
        cancel.resolve();
      },
    );

    it("names Settings instead of this Mac's speech on refusal when Speech Recognition is denied", async () => {
      speechSecret
        .mockResolvedValueOnce(secretOf(SECRET))
        .mockResolvedValueOnce({ ok: false, error: "budget" });
      wire = helperWire(
        cancel.promise,
        undefined,
        { ...granted, speech: "denied" },
        { capabilities: ["cloudSpeech", "micStop"] },
      );
      child.stdio[3] = wire.socket;
      timers = [];
      clock.now = 0;
      speechSecret.mockClear();
      vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
      const sessions = new LiveAgentSessions({
        host: mac,
        server: {
          ...server,
          getConfig: vi.fn(async () => ({ ok: true, value: speechConfig }) as const),
          speechSecret,
        } as never,
        notify,
        record: (row) => rows.push(row),
        cloudSpeech: true,
        now: () => clock.now,
        wallNow: () => clock.wall,
        after: (ms, run) => {
          const timer = { ms, run, live: true };
          timers.push(timer);
          return () => {
            timer.live = false;
          };
        },
      });
      expect(await sessions.start()).toEqual({ ok: true, value: { state: "started" } });
      await flush();
      await flush();
      await fire(SPEECH_KEY_REFRESH_MS);
      expect(wire.received.filter((r) => r.op === "listen")).toEqual([
        expect.objectContaining({
          on: false,
          forgetKey: true,
          reason:
            "OpenAI speech stopped. This session reached its spending limit. Voice is off until Settings change.",
        }),
      ]);
      sessions.stop();
      cancel.resolve();
    });

    it("shows a first-mint refusal on the pill and keeps the mic on when Speech Recognition is granted", async () => {
      speechSecret.mockResolvedValueOnce({ ok: false, error: "budget" });
      const sessions = await begin(true, ["cloudSpeech", "micStop"]);
      expect(wire.received).toContainEqual(
        expect.objectContaining({
          op: "state",
          state: "idle",
          label: speechUnavailableText("budget"),
        }),
      );
      expect(wire.received.filter((r) => r.op === "listen")).toEqual([]);
      sessions.stop();
      cancel.resolve();
    });

    it("blocks startup mic and forgets the key on a first-mint refusal when Speech Recognition is denied", async () => {
      speechSecret.mockResolvedValueOnce({ ok: false, error: "budget" });
      wire = helperWire(
        cancel.promise,
        undefined,
        { ...granted, speech: "denied" },
        { capabilities: ["cloudSpeech", "micStop"] },
      );
      child.stdio[3] = wire.socket;
      const sessions = new LiveAgentSessions({
        host: mac,
        server: {
          ...server,
          getConfig: vi.fn(async () => ({ ok: true, value: speechConfig }) as const),
          speechSecret,
        } as never,
        notify,
        record: (row) => rows.push(row),
        cloudSpeech: true,
        now: () => clock.now,
        wallNow: () => clock.wall,
        after: (ms, run) => {
          const timer = { ms, run, live: true };
          timers.push(timer);
          return () => {
            timer.live = false;
          };
        },
      });
      expect(await sessions.start()).toEqual({ ok: true, value: { state: "started" } });
      void sessions.listen(true, true);
      await flush();
      await flush();
      expect(wire.received.filter((r) => r.op === "listen")).toEqual([
        expect.objectContaining({
          on: false,
          forgetKey: true,
          reason:
            "OpenAI speech stopped. This session reached its spending limit. Voice is off until Settings change.",
        }),
      ]);
      sessions.stop();
      cancel.resolve();
    });

    it("pushes a lost or changed talk shortcut to a running helper", async () => {
      let held: string | null = "Control+Alt+H";
      wire = helperWire(cancel.promise, undefined, granted, {
        capabilities: ["talkShortcut"],
      });
      child.stdio[3] = wire.socket;
      const sessions = new LiveAgentSessions({
        host: mac,
        server: server as never,
        notify,
        record: (row) => rows.push(row),
        talkShortcut: () => held,
      });
      expect(await sessions.start()).toEqual({ ok: true, value: { state: "started" } });
      await flush();
      await flush();
      const starts = () => wire.received.filter((r) => r.op === "start");
      expect(starts()).toHaveLength(1);
      expect(starts()[0]).toMatchObject({ talkShortcut: "Control+Alt+H" });
      held = null;
      sessions.syncShortcut();
      await flush();
      expect(starts()).toHaveLength(2);
      expect("talkShortcut" in starts()[1]!).toBe(false);
      // A no-op sync sends nothing extra.
      sessions.syncShortcut();
      await flush();
      expect(starts()).toHaveLength(2);
      // Regaining a shortcut pushes it back.
      held = "Alt+Space";
      sessions.syncShortcut();
      await flush();
      expect(starts()).toHaveLength(3);
      expect(starts()[2]).toMatchObject({ talkShortcut: "Alt+Space" });
      sessions.stop();
      cancel.resolve();
    });

    it.each([
      ["a first refusal", "budget", false],
      ["a transient error", "timeout", true],
    ])("leaves the mic alone on %s", async (_, error, later) => {
      if (later) speechSecret.mockResolvedValueOnce(secretOf(SECRET));
      speechSecret.mockResolvedValueOnce({ ok: false, error });
      const sessions = await begin(true, ["cloudSpeech", "micStop"]);
      if (later) await fire(SPEECH_KEY_REFRESH_MS);
      expect(wire.ops()).not.toContain("listen");
      sessions.stop();
      cancel.resolve();
    });

    it("leaves a mic on this Mac's speech alone when a retry after a first failure is refused", async () => {
      // No secret ever reached the helper: it listened through Apple speech all along.
      speechSecret
        .mockResolvedValueOnce({ ok: false, error: "timeout" })
        .mockResolvedValueOnce({ ok: false, error: "budget" });
      const sessions = await begin(true, ["cloudSpeech", "micStop"]);
      await fire(15_000);
      expect(speechSecret).toHaveBeenCalledTimes(2);
      expect(wire.ops()).not.toContain("listen");
      sessions.stop();
      cancel.resolve();
    });

    it("asks for a new secret when the helper says its secret expired or is missing, at most once a minute", async () => {
      const sessions = await begin(true, ["cloudSpeech"]);
      expect(speechSecret).toHaveBeenCalledTimes(1);
      wire.socket.push(fallbackEvent("timeout"));
      await flush();
      await flush();
      expect(speechSecret).toHaveBeenCalledTimes(1);
      wire.socket.push(fallbackEvent("expired"));
      await flush();
      await flush();
      expect(speechSecret).toHaveBeenCalledTimes(2);
      expect(wire.ops().filter((op) => op === "speechKey")).toHaveLength(2);
      // The refresh it replaced is gone: one timer, not two.
      expect(speechTimers().map((timer) => timer.ms)).toEqual([SPEECH_KEY_REFRESH_MS]);
      clock.now += SPEECH_KEY_FORCED_EVERY_MS - 1;
      wire.socket.push(fallbackEvent("no_key"));
      await flush();
      await flush();
      expect(speechSecret).toHaveBeenCalledTimes(2);
      clock.now += 1;
      wire.socket.push(fallbackEvent("no_key"));
      await flush();
      await flush();
      expect(speechSecret).toHaveBeenCalledTimes(3);
      expect(speechTimers().map((timer) => timer.ms)).toEqual([SPEECH_KEY_REFRESH_MS]);
      sessions.stop();
      expect(speechTimers()).toHaveLength(0);
      cancel.resolve();
    });

    it("renews a short-lived secret at three quarters of its life, never within a minute", async () => {
      const life = (ms: number): Secret => ({
        ok: true,
        value: { secret: SECRET, expiresAtMs: clock.wall + ms, model: "gpt-live-transcribe" },
      });
      speechSecret
        .mockResolvedValueOnce(life(20 * 60_000))
        .mockResolvedValueOnce(life(30_000))
        .mockResolvedValueOnce(life(-5_000));
      const sessions = await begin(true, ["cloudSpeech"]);
      const armed = () => timers.filter((timer) => timer.live).map((timer) => timer.ms);
      expect(armed()).toEqual([15 * 60_000]);
      await fire(15 * 60_000);
      expect(armed()).toEqual([60_000]);
      await fire(60_000);
      expect(armed()).toEqual([60_000]);
      expect(wire.ops().filter((op) => op === "speechKey")).toHaveLength(3);
      sessions.stop();
      cancel.resolve();
    });

    it("asks for a new secret once when the helper says its secret is lost", async () => {
      const sessions = await begin(true, ["cloudSpeech"]);
      expect(speechSecret).toHaveBeenCalledTimes(1);
      const pending = deferredSecret();
      wire.socket.push(keyLostEvent("expired"));
      await flush();
      // More reports while the secret is on its way ask for nothing more.
      wire.socket.push(keyLostEvent("no_key"));
      wire.socket.push(fallbackEvent("expired"));
      await flush();
      expect(speechSecret).toHaveBeenCalledTimes(2);
      pending.resolve(secretOf("ek_test_SYNTHETIC_NEW"));
      await flush();
      await flush();
      expect(speechSecret).toHaveBeenCalledTimes(2);
      expect(wire.received.filter((request) => request.op === "speechKey")).toMatchObject([
        { secret: SECRET },
        { secret: "ek_test_SYNTHETIC_NEW" },
      ]);
      expect(speechTimers().map((timer) => timer.ms)).toEqual([SPEECH_KEY_REFRESH_MS]);
      expect(notify).not.toHaveBeenCalled();
      expect(sessions.running).toBe(true);
      sessions.stop();
      cancel.resolve();
    });

    it("ignores a lost secret when speech runs on this Mac", async () => {
      const sessions = await begin(false, ["cloudSpeech"]);
      expect(hello()).not.toHaveProperty("speechBackend");
      wire.socket.push(keyLostEvent("no_key"));
      await flush();
      await flush();
      expect(speechSecret).not.toHaveBeenCalled();
      expect(wire.ops()).not.toContain("speechKey");
      expect(notify).not.toHaveBeenCalled();
      expect(sessions.running).toBe(true);
      sessions.stop();
      cancel.resolve();
    });

    it("refuses OpenAI speech when the consent on file does not name OpenAI for audio", async () => {
      const getConfig = vi.fn(async () => ({
        ok: true as const,
        value: { ...speechConfig, consent: config.consent },
      }));
      const sessions = await begin(true, ["cloudSpeech"], { getConfig });
      expect(notify.mock.calls).toEqual([
        ["Confirm in Settings that OpenAI receives your voice first."],
      ]);
      expect(speechSecret).not.toHaveBeenCalled();
      expect(wire.ops()).toEqual(["hello", "cancel"]);
      sessions.stop();
      cancel.resolve();
    });

    it("stops when the grant's settings chose another place for speech than the session", async () => {
      const getConfig = vi
        .fn()
        .mockResolvedValueOnce({ ok: true, value: speechConfig })
        .mockResolvedValue({
          ok: true,
          value: { ...speechConfig, version: 2, speechBackend: "apple" },
        });
      const startSession = vi.fn(
        async () => ({ ok: true, value: { ...grant, configVersion: 2 } }) as const,
      );
      const sessions = await begin(true, ["cloudSpeech"], { getConfig, startSession });
      await flush();
      expect(notify.mock.calls).toEqual([[SETTINGS_CHANGED]]);
      expect(wire.ops()).not.toContain("start");
      expect(speechSecret).not.toHaveBeenCalled();
      expect(wire.ops()).toEqual(["hello", "cancel"]);
      sessions.stop();
      cancel.resolve();
    });

    /** The next helper the session opens, with its own wire and capabilities. */
    function nextSpeechHelper(capabilities: readonly LiveAgentCapability[]) {
      const next = helperWire(cancel.promise, undefined, granted, { capabilities });
      const stdin = Object.assign(new NodeEvents.EventEmitter(), { end: vi.fn() });
      const second = Object.assign(new NodeEvents.EventEmitter(), {
        pid: 12347,
        kill: vi.fn(),
        exitCode: null,
        signalCode: null,
        stdin,
        stdio: [stdin, null, null, next.socket],
      });
      spawn.mockReturnValue(second);
      return { wire: next, child: second };
    }

    it("sends nothing new with the flag off, even when OpenAI speech is saved", async () => {
      const sessions = await begin(false, ["cloudSpeech"]);
      expect(Object.hasOwn(hello(), "speechBackend")).toBe(false);
      expect(wire.ops()).toEqual(["hello", "start"]);
      expect(speechSecret).not.toHaveBeenCalled();
      expect(refresh()).toHaveLength(0);
      expect(notify).not.toHaveBeenCalled();
      sessions.stop();
      cancel.resolve();
    });

    it("keeps setup and its voice check on this Mac", async () => {
      wire = helperWire(cancel.promise, undefined, granted, {
        capabilities: ["cloudSpeech"],
        permissionsAfter: granted,
      });
      child.stdio[3] = wire.socket;
      speechSecret.mockClear();
      const sessions = new LiveAgentSessions({
        host: mac,
        server: {
          ...server,
          getConfig: vi.fn(async () => ({ ok: true, value: speechConfig }) as const),
          speechSecret,
        } as never,
        notify,
        record: () => undefined,
        cloudSpeech: true,
      });
      const reading = sessions.permissions();
      await flush();
      expect(Object.hasOwn(hello(), "speechBackend")).toBe(false);
      expect(wire.ops()).not.toContain("speechKey");
      expect(speechSecret).not.toHaveBeenCalled();
      cancel.resolve();
      await flush();
      child.emit("close", 0);
      await reading.catch(() => undefined);
    });
  });

  describe("GPT-Live voice at session start (1953)", () => {
    type Chunk = import("@specweave-studio/shared/liveAgent/protocol").LiveAgentVoiceChunk;
    const liveConfig: LiveAgentConfig = {
      ...config,
      speak: true,
      speechBackend: "openai-live",
      consent: {
        ...config.consent!,
        recipients: ["OpenAI", "OpenAI GPT-Live"],
        audio: ["OpenAI GPT-Live"],
      },
    };
    const liveGrant = { ...grant, recipients: ["OpenAI", "OpenAI GPT-Live"] };
    const begin = async (
      liveVoice: boolean | undefined,
      capabilities: readonly LiveAgentCapability[],
      saved: LiveAgentConfig = liveConfig,
    ) => {
      wire = helperWire(cancel.promise, undefined, granted, { capabilities });
      child.stdio[3] = wire.socket;
      vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
      const emit: ((chunk: Chunk) => void)[] = [];
      const voice = vi.fn(
        (_session: string, _signal: AbortSignal, onChunk: (chunk: Chunk) => void) => {
          emit.push(onChunk);
          return new Promise<never>(() => undefined);
        },
      );
      const voiceSend = vi.fn(
        async (_body: unknown) => ({ ok: true, value: { ok: true } }) as const,
      );
      const sessions = new LiveAgentSessions({
        host: mac,
        server: {
          ...server,
          getConfig: vi.fn(async () => ({ ok: true, value: saved }) as const),
          startSession: vi.fn(async () => ({ ok: true, value: liveGrant }) as const),
          voice,
          voiceSend,
        } as never,
        notify,
        record: () => undefined,
        ...(liveVoice === undefined ? {} : { liveVoice }),
      });
      const result = await sessions.start();
      await flush();
      await flush();
      return { sessions, result, voice, voiceSend, emit };
    };
    const hello = () => wire.received.find((request) => request.op === "hello")!;

    it("sends no audio anywhere while the build switch is off or the helper cannot stream", async () => {
      // With the build switch off: the saved choice reads as the recognizer on this Mac.
      const off = await begin(false, ["liveVoice"]);
      expect(hello()).not.toHaveProperty("speechBackend");
      await off.sessions.listen(true);
      wire.socket.push(encodeHelperMessage({ event: "voiceIn", seq: 1, pcm: "AAAAAAAAAAA=" })!);
      await flush();
      expect(off.voice).not.toHaveBeenCalled();
      expect(notify).not.toHaveBeenCalled();
      off.sessions.stop();
      cancel.resolve();
      await flush();
      child.emit("close", 0);

      cancel = Promise.withResolvers<void>();
      const old = await begin(true, []);
      expect(hello()).toMatchObject({ speechBackend: "openai-live" });
      expect(notify.mock.calls).toEqual([[LIVE_VOICE_HELPER_TEXT]]);
      expect(old.sessions.running).toBe(true);
      await old.sessions.listen(true);
      expect(old.voice).not.toHaveBeenCalled();
      old.sessions.stop();
      cancel.resolve();
    });

    it("never starts on a consent that names only OpenAI for audio", async () => {
      const r = await begin(true, ["liveVoice"], {
        ...liveConfig,
        consent: { ...liveConfig.consent!, audio: ["OpenAI"] },
      });
      expect(wire.ops()).not.toContain("start");
      expect(notify).toHaveBeenCalledWith(
        "Confirm in Settings that OpenAI GPT-Live receives your voice first.",
      );
      expect(r.voice).not.toHaveBeenCalled();
      cancel.resolve();
    });

    it("opens on a talk press, relays the helper, speaks a released line once and closes on Stop", async () => {
      const r = await begin(true, ["liveVoice"]);
      expect(r.result).toEqual({ ok: true, value: { state: "started" } });
      expect(hello()).toMatchObject({ speechBackend: "openai-live" });
      await r.sessions.listen(true);
      expect(r.voice).toHaveBeenCalledTimes(1);
      expect(r.voice.mock.calls[0]![0]).toBe(liveGrant.session);
      expect(wire.ops()).toContain("voiceStop");
      r.emit[0]!({ t: "open", voice: "voice-1", model: "gpt-live-1.2" });
      const push = (event: HelperEvent) => wire.socket.push(encodeHelperMessage(event)!);
      push({ event: "voiceIn", seq: 1, pcm: "AAAAAAAAAAA=" });
      push({ event: "partial", utterance: 1, revision: 1, text: "what is to" });
      // This Mac misheard; the turn runs on GPT-Live's words.
      push({ event: "final", utterance: 1, revision: 2, text: "what is to plus to" });
      await flush();
      r.emit[0]!({ t: "transcript", item: 1, text: "What is 2 + 2?", final: true });
      for (let i = 0; i < 6; i++) await flush();
      const sent = r.voiceSend.mock.calls.map(([body]) => body as { m: string });
      expect(sent[0]).toMatchObject({ m: "audio", seq: 1, voice: "voice-1" });
      // The answer is shown by the helper and spoken by GPT-Live, never by both.
      const say = wire.received.find((request) => request.op === "say");
      expect(say).toMatchObject({ op: "say", text: "2 + 2 is 4.", speak: false });
      expect(sent).toContainEqual(
        expect.objectContaining({ m: "say", item: 1, text: "2 + 2 is 4." }),
      );
      push({ event: "voicePlaying", on: true });
      await flush();
      expect(r.voiceSend.mock.calls.at(-1)![0]).toMatchObject({ m: "mute" });
      r.sessions.stop();
      expect(r.voiceSend.mock.calls.at(-1)![0]).toMatchObject({ m: "close", voice: "voice-1" });
      cancel.resolve();
    });

    it("keeps a held final when the helper mutes right after it", async () => {
      const r = await begin(true, ["liveVoice"]);
      await r.sessions.listen(true);
      r.emit[0]!({ t: "open", voice: "voice-1", model: "gpt-live-1.2" });
      const push = (event: HelperEvent) => wire.socket.push(encodeHelperMessage(event)!);
      push({ event: "partial", utterance: 1, revision: 1, text: "what is to" });
      // A single press: the helper sends its final, then mutes at once.
      push({ event: "final", utterance: 1, revision: 2, text: "what is to plus to" });
      push({ event: "mute", on: true });
      await flush();
      r.emit[0]!({ t: "transcript", item: 1, text: "What is 2 + 2?", final: true });
      for (let i = 0; i < 6; i++) await flush();
      expect(wire.received.find((request) => request.op === "say")).toMatchObject({
        op: "say",
        text: "2 + 2 is 4.",
      });
      r.sessions.stop();
      cancel.resolve();
    });

    it("never gives GPT-Live a line that reports a failure: this Mac speaks Persi's words", async () => {
      const r = await begin(true, ["liveVoice"]);
      server.turn.mockResolvedValueOnce({ ok: false, error: "unreachable" });
      await r.sessions.listen(true);
      r.emit[0]!({ t: "open", voice: "voice-1", model: "gpt-live-1.2" });
      const push = (event: HelperEvent) => wire.socket.push(encodeHelperMessage(event)!);
      push({ event: "partial", utterance: 1, revision: 1, text: "summarize this page" });
      push({ event: "final", utterance: 1, revision: 2, text: "summarize this page" });
      await flush();
      r.emit[0]!({ t: "transcript", item: 1, text: "Summarize this page.", final: true });
      for (let i = 0; i < 6; i++) await flush();
      const observe = wire.received.find((request) => request.op === "observe")!;
      wire.socket.push(encodeHelperMessage({ ...frameBody(), id: observe.id, op: "observe" })!);
      for (let i = 0; i < 12; i++) await flush();
      expect(server.turn).toHaveBeenCalledTimes(1);
      const says = wire.received.filter((request) => request.op === "say");
      expect(says).toHaveLength(1);
      expect(says[0]).toMatchObject({
        op: "say",
        speak: true,
        text: "Persi Jarvis lost the model's answer. Try again.",
      });
      expect(r.voiceSend.mock.calls.map(([body]) => (body as { m: string }).m)).not.toContain(
        "say",
      );
      r.sessions.stop();
      cancel.resolve();
    });

    it("speaks an exact line on this Mac only after GPT-Live said the line before it", async () => {
      const r = await begin(true, ["liveVoice"]);
      server.turn.mockResolvedValueOnce({ ok: false, error: "unreachable" });
      await r.sessions.listen(true);
      r.emit[0]!({ t: "open", voice: "voice-1", model: "gpt-live-1.2" });
      const push = (event: HelperEvent) => wire.socket.push(encodeHelperMessage(event)!);
      push({ event: "partial", utterance: 1, revision: 1, text: "what is to" });
      push({ event: "final", utterance: 1, revision: 2, text: "what is to plus to" });
      await flush();
      r.emit[0]!({ t: "transcript", item: 1, text: "What is 2 + 2?", final: true });
      for (let i = 0; i < 6; i++) await flush();
      // GPT-Live took the answer and is still saying it when a typed request fails.
      push({ event: "typed", text: "summarize this page" });
      for (let i = 0; i < 6; i++) await flush();
      const observe = wire.received.find((request) => request.op === "observe")!;
      wire.socket.push(encodeHelperMessage({ ...frameBody(), id: observe.id, op: "observe" })!);
      for (let i = 0; i < 12; i++) await flush();
      const says = () =>
        wire.received.flatMap((request) =>
          request.op === "say" ? [{ text: request.text, speak: request.speak }] : [],
        );
      const failure = "Persi Jarvis lost the model's answer. Try again.";
      // The failure shows at once and waits for this Mac's voice: the two never overlap.
      expect(says()).toEqual([
        { text: "2 + 2 is 4.", speak: false },
        { text: failure, speak: false },
      ]);
      const sent = r.voiceSend.mock.calls.map(([body]) => body as { m: string; line?: number });
      expect(sent.filter((body) => body.m === "say")).toHaveLength(1);
      // GPT-Live said its line: only now does this Mac speak the failure, in Persi's words.
      r.emit[0]!({ t: "line", line: sent.find((body) => body.m === "say")!.line!, spoken: true });
      for (let i = 0; i < 6; i++) await flush();
      expect(says()).toEqual([
        { text: "2 + 2 is 4.", speak: false },
        { text: failure, speak: false },
        { text: failure, speak: true },
      ]);
      r.sessions.stop();
      cancel.resolve();
    });

    it("speaks a released line on this Mac when the server did not take it", async () => {
      const r = await begin(true, ["liveVoice"]);
      await r.sessions.listen(true);
      r.emit[0]!({ t: "open", voice: "voice-1", model: "gpt-live-1.2" });
      // The server drops the line (a newer utterance made it stale).
      r.voiceSend.mockImplementation(async (body: unknown) =>
        (body as { m: string }).m === "say"
          ? ({ ok: false, error: "not_found" } as never)
          : ({ ok: true, value: { ok: true } } as const),
      );
      const push = (event: HelperEvent) => wire.socket.push(encodeHelperMessage(event)!);
      push({ event: "partial", utterance: 1, revision: 1, text: "what is to" });
      push({ event: "final", utterance: 1, revision: 2, text: "what is to plus to" });
      await flush();
      r.emit[0]!({ t: "transcript", item: 1, text: "What is 2 + 2?", final: true });
      for (let i = 0; i < 6; i++) await flush();
      expect(r.voiceSend.mock.calls.map(([body]) => body)).toContainEqual(
        expect.objectContaining({ m: "say", text: "2 + 2 is 4." }),
      );
      const say = wire.received.find((request) => request.op === "say");
      expect(say).toMatchObject({ op: "say", text: "2 + 2 is 4.", speak: true });
      r.sessions.stop();
      cancel.resolve();
    });

    it("speaks the exact line on this Mac when GPT-Live did not say it", async () => {
      const r = await begin(true, ["liveVoice"]);
      await r.sessions.listen(true);
      r.emit[0]!({ t: "open", voice: "voice-1", model: "gpt-live-1.2" });
      const push = (event: HelperEvent) => wire.socket.push(encodeHelperMessage(event)!);
      push({ event: "partial", utterance: 1, revision: 1, text: "what is to" });
      push({ event: "final", utterance: 1, revision: 2, text: "what is to plus to" });
      await flush();
      r.emit[0]!({ t: "transcript", item: 1, text: "What is 2 + 2?", final: true });
      for (let i = 0; i < 6; i++) await flush();
      const says = () => wire.received.filter((request) => request.op === "say");
      // Taken: the bubble shows it, and nobody speaks it yet.
      expect(says()).toEqual([expect.objectContaining({ text: "2 + 2 is 4.", speak: false })]);
      const line = (
        r.voiceSend.mock.calls.map(([body]) => body) as Array<{ m: string; line?: number }>
      ).find((body) => body.m === "say") as { line: number };
      // GPT-Live reworded it: the guard gives it back, and this Mac says the exact words.
      r.emit[0]!({ t: "line", line: line.line, spoken: false });
      for (let i = 0; i < 6; i++) await flush();
      expect(says()).toEqual([
        expect.objectContaining({ text: "2 + 2 is 4.", speak: false }),
        expect.objectContaining({ text: "2 + 2 is 4.", speak: true }),
      ]);
      r.sessions.stop();
      cancel.resolve();
    });

    it("drops a line meant for this Mac's voice when a talk press or Stop comes before it", async () => {
      for (const then of ["talk", "stop"] as const) {
        const r = await begin(true, ["liveVoice"]);
        await r.sessions.listen(true);
        r.emit[0]!({ t: "open", voice: "voice-1", model: "gpt-live-1.2" });
        const push = (event: HelperEvent) => wire.socket.push(encodeHelperMessage(event)!);
        push({ event: "partial", utterance: 1, revision: 1, text: "what is to" });
        push({ event: "final", utterance: 1, revision: 2, text: "what is to plus to" });
        await flush();
        r.emit[0]!({ t: "transcript", item: 1, text: "What is 2 + 2?", final: true });
        for (let i = 0; i < 6; i++) await flush();
        const line = (
          r.voiceSend.mock.calls.map(([body]) => body) as Array<{ m: string; line?: number }>
        ).find((body) => body.m === "say") as { line: number };
        // The verdict gives the line to this Mac, and the person acts before it is spoken.
        r.emit[0]!({ t: "line", line: line.line, spoken: false });
        if (then === "talk") void r.sessions.listen(true);
        else r.sessions.stop();
        for (let i = 0; i < 6; i++) await flush();
        const spoken = wire.received.filter((request) => request.op === "say" && request.speak);
        expect(spoken, then).toEqual([]);
        r.sessions.stop();
        cancel.resolve();
        await flush();
        child.emit("close", 0);
        cancel = Promise.withResolvers<void>();
      }
    });
  });

  describe("ChatGPT voice at session start (1953, route B)", () => {
    type Chunk = import("@specweave-studio/shared/liveAgent/voiceSession").LiveAgentPlanVoiceChunk;
    type Handlers = import("./LiveAgentVoiceWindow.ts").VoiceWindowHandlers;
    const SDP = "v=0\r\no=- 1 2 IN IP4 127.0.0.1\r\ns=-\r\n";
    const planConfig: LiveAgentConfig = {
      ...config,
      speak: true,
      speechBackend: "chatgpt-voice",
      consent: { ...config.consent!, audio: ["OpenAI ChatGPT voice"] },
    };
    const begin = async (
      planVoice: boolean | undefined,
      capabilities: readonly LiveAgentCapability[],
      saved: LiveAgentConfig = planConfig,
    ) => {
      wire = helperWire(cancel.promise, undefined, granted, { capabilities });
      child.stdio[3] = wire.socket;
      vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
      const emit: ((chunk: Chunk) => void)[] = [];
      const planVoiceStream = vi.fn(
        (_session: string, _sdp: string, _signal: AbortSignal, onChunk: (chunk: Chunk) => void) => {
          emit.push(onChunk);
          return new Promise<never>(() => undefined);
        },
      );
      const planVoiceSend = vi.fn(
        async (_body: unknown) => ({ ok: true, value: { ok: true } }) as const,
      );
      const windows: {
        handlers: Handlers;
        answer: ReturnType<typeof vi.fn>;
        pcm: ReturnType<typeof vi.fn>;
        line: ReturnType<typeof vi.fn>;
        playing: ReturnType<typeof vi.fn>;
        close: ReturnType<typeof vi.fn>;
      }[] = [];
      const voiceWindow = vi.fn((handlers: Handlers) => {
        const made = {
          handlers,
          offer: vi.fn(async () => SDP),
          answer: vi.fn(),
          pcm: vi.fn(),
          line: vi.fn(),
          interrupt: vi.fn(),
          playing: vi.fn(),
          close: vi.fn(),
          closed: false,
        };
        windows.push(made);
        return made;
      });
      const sessions = new LiveAgentSessions({
        host: mac,
        server: {
          ...server,
          getConfig: vi.fn(async () => ({ ok: true, value: saved }) as const),
          planVoice: planVoiceStream,
          planVoiceSend,
        } as never,
        notify,
        record: () => undefined,
        voiceWindow,
        ...(planVoice === undefined ? {} : { planVoice }),
      });
      const result = await sessions.start();
      await flush();
      await flush();
      return { sessions, result, planVoiceStream, planVoiceSend, emit, windows, voiceWindow };
    };
    const hello = () => wire.received.find((request) => request.op === "hello")!;

    it("opens no window and sends no audio while the build switch is off", async () => {
      const off = await begin(false, ["liveVoice"]);
      expect(hello()).not.toHaveProperty("speechBackend");
      await off.sessions.listen(true);
      wire.socket.push(encodeHelperMessage({ event: "voiceIn", seq: 1, pcm: "AAAAAAAAAAA=" })!);
      await flush();
      expect(off.voiceWindow).not.toHaveBeenCalled();
      expect(off.planVoiceStream).not.toHaveBeenCalled();
      off.sessions.stop();
      cancel.resolve();
    });

    it("never starts on a consent that names only GPT-Live for audio", async () => {
      const r = await begin(true, ["liveVoice"], {
        ...planConfig,
        consent: { ...planConfig.consent!, audio: ["OpenAI GPT-Live"] },
      });
      expect(wire.ops()).not.toContain("start");
      expect(notify).toHaveBeenCalledWith(
        "Confirm in Settings that OpenAI ChatGPT voice receives your voice first.",
      );
      expect(r.voiceWindow).not.toHaveBeenCalled();
      cancel.resolve();
    });

    it("uses this Mac with a note when the helper cannot stream audio", async () => {
      const r = await begin(true, []);
      expect(notify.mock.calls).toEqual([[PLAN_VOICE_HELPER_TEXT]]);
      await r.sessions.listen(true);
      expect(r.voiceWindow).not.toHaveBeenCalled();
      r.sessions.stop();
      cancel.resolve();
    });

    it("runs a turn on its words, speaks the released line on this Mac, and closes on Stop", async () => {
      const r = await begin(true, ["liveVoice"]);
      expect(r.result).toEqual({ ok: true, value: { state: "started" } });
      // The helper streams and plays audio as in its GPT-Live mode; only the desktop knows more.
      expect(hello()).toMatchObject({ speechBackend: "openai-live" });
      await r.sessions.listen(true);
      for (let i = 0; i < 4; i++) await flush();
      expect(r.voiceWindow).toHaveBeenCalledTimes(1);
      expect(r.planVoiceStream.mock.calls[0]!.slice(0, 2)).toEqual([grant.session, SDP]);
      r.emit[0]!({ t: "answer", voice: "voice-1", sdp: SDP });
      r.windows[0]!.handlers.connected();
      expect(r.windows[0]!.answer).toHaveBeenCalledWith(SDP);
      const push = (event: HelperEvent) => wire.socket.push(encodeHelperMessage(event)!);
      push({ event: "voiceIn", seq: 1, pcm: "AAAAAAAAAAA=" });
      push({ event: "partial", utterance: 1, revision: 1, text: "what is to" });
      // This Mac misheard; the turn runs on ChatGPT voice's words.
      push({ event: "final", utterance: 1, revision: 2, text: "what is to plus to" });
      await flush();
      expect(r.windows[0]!.pcm).toHaveBeenCalled();
      r.emit[0]!({
        t: "transcript",
        utterance: 1,
        revision: 1,
        text: "What is 2 + 2?",
        final: true,
      });
      for (let i = 0; i < 6; i++) await flush();
      const sent = r.planVoiceSend.mock.calls.map(([body]) => body as { m: string });
      expect(sent.slice(0, 2)).toEqual([
        expect.objectContaining({ m: "utterance", utterance: 1, open: true }),
        expect.objectContaining({ m: "utterance", utterance: 1, open: false }),
      ]);
      // ChatGPT voice only listens: the voice on this Mac says the answer, and no line goes up.
      const say = wire.received.find((request) => request.op === "say");
      expect(say).toMatchObject({ op: "say", text: "2 + 2 is 4.", speak: true });
      expect(sent.filter((body) => body.m === "say")).toEqual([]);
      push({ event: "voicePlaying", on: true });
      await flush();
      expect(r.windows[0]!.playing).toHaveBeenCalledWith(true);
      r.sessions.stop();
      expect(r.planVoiceSend.mock.calls.at(-1)![0]).toMatchObject({ m: "close", voice: "voice-1" });
      expect(r.windows[0]!.close).toHaveBeenCalled();
      cancel.resolve();
    });
  });

  describe("the local speech model at session start", () => {
    const localConfig: LiveAgentConfig = { ...config, speechBackend: "parakeet-v3" };
    let home: string;
    let clock = 0;
    beforeEach(async () => {
      home = await NodeFSP.mkdtemp(NodePath.join(NodeOS.tmpdir(), "jarvis-local-speech-"));
    });
    afterEach(async () => {
      await NodeFSP.rm(home, { recursive: true, force: true });
    });

    const begin = async (
      localSpeech: boolean,
      afterStart?: HelperEvent,
      permissions: LiveAgentPermissions = granted,
    ) => {
      wire = helperWire(cancel.promise, afterStart, permissions);
      child.stdio[3] = wire.socket;
      vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
      const sessions = new LiveAgentSessions({
        host: mac,
        server: {
          ...server,
          getConfig: vi.fn(async () => ({ ok: true, value: localConfig }) as const),
        } as never,
        notify,
        record: () => undefined,
        localSpeech,
        speechModelFolder: () => localSpeechModelFolder(home),
        now: () => clock,
      });
      expect(await sessions.start()).toEqual({ ok: true, value: { state: "started" } });
      await flush();
      await flush();
      return sessions;
    };
    const hello = () => wire.received.find((request) => request.op === "hello")!;

    it("names the backend and the model folder only while the local model may run", async () => {
      let sessions = await begin(true);
      expect(hello()).toMatchObject({
        speechBackend: "parakeet-v3",
        speechModel: NodePath.join(home, "voice", "parakeet-tdt-0.6b-v3-int8"),
      });
      sessions.stop();
      cancel.resolve();
      await flush();
      child.emit("close", 0);
      await flush();

      cancel = Promise.withResolvers<void>();
      sessions = await begin(false);
      expect(Object.hasOwn(hello(), "speechBackend")).toBe(false);
      expect(Object.hasOwn(hello(), "speechModel")).toBe(false);
      sessions.stop();
      cancel.resolve();
    });

    it("never asks OpenAI for anything and survives a settings refresh that keeps the local model", async () => {
      // The real helper always offers cloudSpeech, and OpenAI speech is on in this build.
      wire = helperWire(
        cancel.promise,
        { event: "speechFallback", from: "parakeet-v3", reason: "model_missing" },
        granted,
        { capabilities: ["cloudSpeech", "localSpeech"] },
      );
      child.stdio[3] = wire.socket;
      vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
      const speechSecret = vi.fn();
      const getConfig = vi
        .fn()
        .mockResolvedValueOnce({ ok: true, value: localConfig })
        .mockResolvedValue({ ok: true, value: { ...localConfig, version: 2 } });
      const sessions = new LiveAgentSessions({
        host: mac,
        server: {
          ...server,
          getConfig,
          startSession: vi.fn(async () => ({ ok: true, value: { ...grant, configVersion: 2 } })),
          speechSecret,
        } as never,
        notify,
        record: () => undefined,
        cloudSpeech: true,
        localSpeech: true,
        speechModelFolder: () => localSpeechModelFolder(home),
        now: () => clock,
      });
      expect(await sessions.start()).toEqual({ ok: true, value: { state: "started" } });
      await flush();
      await flush();
      expect(getConfig).toHaveBeenCalledTimes(2);
      expect(hello()).toMatchObject({ speechBackend: "parakeet-v3" });
      expect(wire.ops()).toContain("start");
      expect(wire.ops()).not.toContain("speechKey");
      expect(speechSecret).not.toHaveBeenCalled();
      expect(notify).not.toHaveBeenCalled();
      expect(sessions.running).toBe(true);
      sessions.stop();
      cancel.resolve();
    });

    it("lets setup and its voice check hear through the local model, never OpenAI", async () => {
      wire = helperWire(cancel.promise, undefined, granted, {
        capabilities: ["cloudSpeech", "localSpeech"],
      });
      child.stdio[3] = wire.socket;
      const speechSecret = vi.fn();
      const sessions = new LiveAgentSessions({
        host: mac,
        server: {
          ...server,
          getConfig: vi.fn(async () => ({ ok: true, value: localConfig }) as const),
          speechSecret,
        } as never,
        notify,
        record: () => undefined,
        cloudSpeech: true,
        localSpeech: true,
        speechModelFolder: () => localSpeechModelFolder(home),
      });
      const reading = sessions.permissions();
      await flush();
      expect(hello()).toMatchObject({
        speechBackend: "parakeet-v3",
        speechModel: localSpeechModelFolder(home),
      });
      expect(wire.ops()).not.toContain("speechKey");
      expect(speechSecret).not.toHaveBeenCalled();
      cancel.resolve();
      await flush();
      child.emit("close", 0);
      await reading.catch(() => undefined);
    });

    it("marks a model that failed to load, says so once, and keeps listening on this Mac", async () => {
      const folder = localSpeechModelFolder(home);
      await NodeFSP.mkdir(folder, { recursive: true });
      const failed = {
        event: "speechFallback",
        from: "parakeet-v3",
        reason: "model_failed",
      } as const;
      const sessions = await begin(true, failed);
      await vi.waitFor(() => NodeFSP.access(NodePath.join(folder, "load-failed")));
      // A later report of the same failure adds no second note.
      // The note rides on the next state the pill shows, here an utterance with no words.
      const silent = (utterance: number) =>
        wire.socket.push(
          encodeHelperMessage({
            event: "final",
            utterance,
            revision: 1,
            text: "",
            speech: "apple",
          })!,
        );
      silent(1);
      // Long after the first note left the pill: the local model's note still is not repeated.
      clock += 30 * SPEECH_NOTE_MS;
      wire.socket.push(encodeHelperMessage(failed)!);
      silent(2);
      await flush();
      await flush();
      const labels = wire.received.flatMap((request) =>
        request.op === "state" && request.label ? [request.label] : [],
      );
      expect(labels.filter((label) => label === speechFallbackText("model_failed"))).toHaveLength(
        1,
      );
      expect(speechFallbackText("model_failed")).toMatch(/Using speech recognition on this Mac\.$/);
      expect(sessions.running).toBe(true);
      sessions.stop();
      cancel.resolve();
    });

    it("asks for Speech Recognition when the recognizer on this Mac may not take over", async () => {
      const missing = {
        event: "speechFallback",
        from: "parakeet-v3",
        reason: "model_missing",
      } as const;
      const sessions = await begin(true, missing, { ...granted, speech: "missing" });
      wire.socket.push(
        encodeHelperMessage({
          event: "final",
          utterance: 1,
          revision: 1,
          text: "",
          speech: "apple",
        })!,
      );
      await flush();
      await flush();
      const labels = wire.received.flatMap((request) =>
        request.op === "state" && request.label ? [request.label] : [],
      );
      expect(labels).toContain(
        "The local speech model is not downloaded. Allow Speech Recognition or type.",
      );
      expect(labels.some((label) => label.includes("Using speech recognition"))).toBe(false);
      expect(sessions.running).toBe(true);
      sessions.stop();
      cancel.resolve();
    });
  });

  it("never sends the text window to a settings probe, so a probe cannot reset its frame", async () => {
    wire = helperWire(cancel.promise, undefined, granted, {
      capabilities: ["textWindow"],
      permissionsAfter: granted,
    });
    child.stdio[3] = wire.socket;
    server.getConfig.mockImplementation(
      async () => ({ ok: true, value: { ...config, textWindow: true, textReset: 3 } }) as const,
    );
    try {
      const sessions = new LiveAgentSessions({
        host: mac,
        server: server as never,
        notify,
        record: () => undefined,
      });
      const reading = sessions.permissions();
      await flush();
      expect(wire.ops()).toContain("hello");
      sessions.configSaved({ ...config, textWindow: true, textReset: 4 });
      await flush();
      expect(wire.ops()).not.toContain("textWindow");
      cancel.resolve();
      await flush();
      child.emit("close", 0);
      await reading.catch(() => undefined);
    } finally {
      server.getConfig.mockImplementation(async () => ({ ok: true, value: config }) as const);
    }
  });

  it("asks a new helper to show its overlays before anything appears when the setting is on", async () => {
    server.getConfig.mockImplementation(
      async () => ({ ok: true, value: { ...config, showInRecordings: true } }) as const,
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
      expect(wire.ops()).toEqual(["hello", "recordable", "start"]);
      sessions.stop();
    } finally {
      server.getConfig.mockImplementation(async () => ({ ok: true, value: config }) as const);
      cancel.resolve();
    }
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

  it("starts again once a stopping session's helper exits, instead of gate_busy", async () => {
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
    const sessions = new LiveAgentSessions({
      host: mac,
      server: server as never,
      notify,
      record: () => undefined,
    });
    expect(await sessions.start()).toEqual({ ok: true, value: { state: "started" } });
    await flush();
    const second = nextHelper();
    sessions.stop();
    let answer: unknown;
    void sessions.start().then((value) => (answer = value));
    await flush();
    // The stopping helper still holds the gate: the start waits for it, never refuses.
    expect(answer).toBeUndefined();
    cancel.resolve();
    await flush();
    child.emit("close", 0);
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

// -----------------------------------------------------------------------------------------------
// Opening apps and projects by name, the progress rule and the speed fixes (contract t80, lane D)

describe("opening by name and the progress rule (t80)", () => {
  /** A synthetic index shaped like a developer's Mac; no real person's apps or projects. */
  const INDEX = [
    { bundleId: "com.apple.Safari", names: ["Safari"], running: true },
    { bundleId: "com.apple.finder", names: ["Finder"], running: true },
    { bundleId: "com.microsoft.VSCode", names: ["Visual Studio Code", "Code"], running: false },
    {
      bundleId: "com.microsoft.VSCodeInsiders",
      names: ["Visual Studio Code - Insiders"],
      running: false,
    },
    { bundleId: "com.google.Chrome", names: ["Google Chrome"], running: false },
    { bundleId: "us.zoom.xos", names: ["zoom.us"], running: false },
    { bundleId: "com.tinyspeck.slackmacgap", names: ["Slack"], running: false },
    { bundleId: "com.todesktop.230313mzl4w4u92", names: ["Cursor"], running: false },
    { bundleId: "com.apple.Terminal", names: ["Terminal"], running: false },
  ];
  const ALL: LiveAgentCapability[] = ["apps", "folders", "facts", "waitTarget"];
  const PROJECTS = [
    { name: "Billing", path: "/Users/someone/code/billing" },
    { name: "Website", path: "/Users/someone/code/website" },
  ];

  /** A helper with the index: after an open, the next look shows the opened app in front. */
  function openRig(
    options: Parameters<typeof loopRig>[1] & {
      projects?: readonly { name: string; path: string }[];
      folders?: readonly { name: string; path: string }[];
    } = {},
  ) {
    let opened: { pid: number; bundleId: string; name: string } | null = null;
    const look = (body: HelperRequestBody) =>
      options.answers?.observe
        ? (options.answers.observe(body) as ReturnType<typeof frameBody>)
        : opened
          ? frameBody({ t: 40, app: opened, obs: "obs-2" })
          : frameBody({ app: { name: "Safari", bundleId: "com.apple.Safari", pid: 7 } });
    const r = loopRig("act", {
      capabilities: ALL,
      ...options,
      answers: {
        apps: () => ({ generation: 1, apps: INDEX }),
        folders: () => ({ folders: options.folders ?? [], complete: true }),
        // The facts of the same screen an observe would show, with no frame and no elements.
        facts: (body) => {
          const { frame: _frame, elements: _elements, controlsComplete: _c, ...facts } = look(body);
          return facts;
        },
        observe: look,
        act: (body) => {
          if (body.op !== "act") return { outcome: "done", t: 20 };
          const command = body.command;
          const bundleId =
            command.verb === "open"
              ? command.name
              : command.verb === "openFolder"
                ? (command.app ?? "com.apple.finder")
                : command.verb === "openFile"
                  ? command.app
                  : null;
          if (bundleId) {
            const entry = INDEX.find((app) => app.bundleId === bundleId);
            opened = { pid: 99, bundleId, name: entry?.names[0] ?? bundleId };
            return { outcome: "done", t: 20, opened: { pid: 99, bundleId } };
          }
          return { outcome: "done", t: 20 };
        },
        ...options.answers,
      },
      server: (base) => {
        const withProjects = {
          ...base,
          projects: vi.fn(async () => ({
            ok: true as const,
            value: { projects: options.projects ?? PROJECTS },
          })),
        };
        return options.server ? options.server(withProjects) : withProjects;
      },
    });
    const acts = () =>
      r.sent.flatMap((body) => (body.op === "act" ? [body.command] : [])) as AgentCommandOf[];
    const says = () => r.sent.flatMap((body) => (body.op === "say" ? [body.text] : []));
    return { ...r, acts, says };
  }
  type AgentCommandOf = Extract<HelperRequestBody, { op: "act" }>["command"];

  const quickOpen = [...ALL, "openContext"] as const;
  const calendar = {
    bundleId: "com.apple.iCal",
    names: ["Calendar"],
    running: false,
    place: "system",
  };
  const calendarApps = () => ({
    generation: 1,
    apps: [
      calendar,
      { bundleId: "com.parallels.winapp.calendar", names: ["Calendar"], running: true },
    ],
  });

  it.each(["typed", "spoken"])(
    "proves a %s Calendar launch without a capture or change wait",
    async (input) => {
      for (const fast of [false, true]) {
        const r = openRig({
          capabilities: fast ? quickOpen : ALL,
          answers: { apps: calendarApps },
        });
        if (input === "typed") r.typed("Open Calendar");
        else r.loop.handle({ event: "final", utterance: 1, revision: 1, text: "Open Calendar" });
        await flush();
        expect(r.acts()).toEqual([{ verb: "open", name: calendar.bundleId }]);
        expect(r.rows[0]?.outcome).toBe("done");
        expect(r.server.turn).not.toHaveBeenCalled();
        expect(r.rows[0]?.source).toBe(input === "typed" ? "typed" : "voice");
        expect(r.rows[0]?.hadAppIndex).toBe(false);
        expect(r.rows[0]?.dispatchMs).toMatchObject({
          indexStart: 0,
          indexReady: 0,
          actSent: 0,
          actReply: 0,
          verified: 0,
        });
        expect(r.rows[0]?.dispatchMs?.modelStart).toBeUndefined();
        expect(r.rows[0]?.dispatchMs?.observeStart).toBe(fast ? undefined : 0);
        expect(JSON.stringify(r.rows)).not.toMatch(/Calendar|iCal|Parallels/i);
        expect(r.count("observe")).toBe(fast ? 0 : 2);
        expect(r.count("waitChange")).toBe(fast ? 0 : 1);
        if (fast)
          expect(r.sent.filter((body) => body.op === "facts")).toEqual([
            { op: "facts", openBundle: calendar.bundleId },
            { op: "facts", frontOnly: true },
          ]);
        r.loop.close();
      }
    },
  );

  it.each(["wrong-pid", "wrong-app", "stale", "missing", "different-launch"] as const)(
    "does not count a %s identity as launch proof or open twice",
    async (kind) => {
      const r = openRig({
        capabilities: quickOpen,
        answers: {
          apps: calendarApps,
          act: () => ({
            outcome: "done",
            t: 20,
            ...(kind === "missing"
              ? {}
              : {
                  opened: {
                    pid: 99,
                    bundleId: kind === "different-launch" ? "org.Other" : calendar.bundleId,
                  },
                }),
          }),
          facts: () => ({
            obs: "o1",
            t: kind === "stale" ? 20 : 30,
            app: {
              name: "Calendar",
              bundleId:
                kind === "wrong-app" || kind === "different-launch"
                  ? "org.Other"
                  : calendar.bundleId,
              pid: kind === "wrong-pid" ? 5 : 99,
            },
            cursor: null,
            window: null,
            focused: null,
          }),
        },
      });
      r.typed("Open Calendar");
      await flush();
      r.advance(7000);
      await flush();
      expect(r.acts()).toHaveLength(1);
      expect(r.rows[0]?.outcome).toBe("unverified");
      expect(r.count("observe")).toBe(0);
      r.loop.close();
    },
  );

  it.each([
    "revoked",
    "stop",
    "takeover",
    "secure_input",
    "locked",
    "denied_app",
    "no_permission",
  ] as const)("blocks local dispatch on %s even after finding the app", async (cause) => {
    const look = Promise.withResolvers<object>();
    let valid = true;
    const r = openRig({
      capabilities: quickOpen,
      grants: () => ({ grant, check: async () => valid }),
      answers: { apps: calendarApps, facts: () => look.promise },
    });
    r.typed("Open Calendar");
    await flush();
    expect(r.count("facts")).toBe(1);
    if (cause === "stop") r.loop.close();
    if (cause === "takeover") r.loop.handle({ event: "takeover" });
    if (cause === "revoked") valid = false;
    look.resolve(
      ["stop", "takeover", "revoked"].includes(cause)
        ? {
            obs: "o1",
            t: 10,
            app: { name: "", bundleId: "", pid: 0 },
            cursor: null,
            window: null,
            focused: null,
          }
        : { withheld: cause },
    );
    await flush();
    expect(r.acts()).toEqual([]);
    expect(r.server.turn).not.toHaveBeenCalled();
    expect(r.count("observe")).toBe(0);
    r.loop.close();
  });

  it.each([
    ["Open Calendar", OPEN_PEEK_MS],
    ["Quickly open Calendar", 100],
  ] as const)("verifies a cold launch at the requested pace: %s", async (instruction, interval) => {
    const apps = Promise.withResolvers<object>();
    let reads = 0;
    const r = openRig({
      capabilities: quickOpen,
      answers: {
        apps: () => apps.promise,
        facts: (body) => {
          if (body.op === "facts" && body.frontOnly && reads++ === 0)
            return { withheld: "persi_front" };
          return {
            obs: "o1",
            t: 30,
            app: { pid: 99, bundleId: calendar.bundleId, name: "" },
            window: null,
            cursor: null,
            focused: null,
          };
        },
      },
    });
    r.typed(instruction);
    await flush();
    r.advance(140);
    apps.resolve(calendarApps());
    await flush();
    expect(r.acts()).toHaveLength(1);
    expect(r.rows).toHaveLength(0);
    r.advance(interval - 1);
    await flush();
    expect(r.rows).toHaveLength(0);
    r.advance(1);
    await flush();
    expect(r.rows[0]?.dispatchMs).toMatchObject({
      indexReady: 140,
      actSent: 140,
      verified: 140 + interval,
    });
    expect(r.rows[0]?.outcome).toBe("done");
    expect(r.acts()).toHaveLength(1);
    r.typed("Open Calendar");
    await flush();
    expect(r.rows[1]?.hadAppIndex).toBe(true);
    r.loop.close();
  });

  it("answers a tie or refusal before capture and never uses the launch shortcut for generic names", async () => {
    for (const app of ["TestApp", "Terminal"]) {
      const r = openRig({
        capabilities: quickOpen,
        answers: {
          apps: () => ({
            generation: 1,
            apps: [
              ...INDEX,
              ...["first", "second"].map((id) => ({
                bundleId: "org." + id,
                names: ["TestApp"],
                running: false,
              })),
            ],
          }),
        },
      });
      r.typed("Open " + app);
      await flush();
      expect(r.says()).toHaveLength(1);
      expect(r.count("observe") + r.count("facts") + r.count("act")).toBe(0);
      expect(r.server.turn).not.toHaveBeenCalled();
      r.loop.close();
    }
    const generic = openRig({ capabilities: quickOpen });
    generic.typed("Open the browser");
    await flush();
    expect(generic.ops()[0]).toBe("observe");
    generic.loop.close();
  });

  it("does not let a cancelled lookup reach launch preparation", async () => {
    const apps = Promise.withResolvers<object>();
    const r = openRig({ capabilities: quickOpen, answers: { apps: () => apps.promise } });
    r.typed("Open Calendar");
    await flush();
    r.loop.handle({ event: "takeover" });
    apps.resolve(calendarApps());
    await flush();
    expect(r.count("facts") + r.count("act")).toBe(0);
    r.loop.close();
  });

  it("overlaps app lookup with the granted look and never acts on a withheld look", async () => {
    const look = Promise.withResolvers<object>();
    const r = openRig({ answers: { observe: () => look.promise } });
    r.typed("Open Zoom");
    await flush();
    expect(r.ops()).toEqual(["observe", "apps"]);
    expect(r.acts()).toEqual([]);
    look.resolve({ withheld: "denied_app" });
    await vi.waitFor(() => expect(r.rows).toHaveLength(1));
    expect(r.acts()).toEqual([]);
    r.loop.close();

    const revoked = openRig({ grants: () => ({ grant, check: async () => false }) });
    revoked.typed("Open Zoom");
    await flush();
    expect(revoked.count("apps")).toBe(0);
    expect(revoked.acts()).toEqual([]);
    revoked.loop.close();
  });

  it.each(["typed", "voice"])(
    "opens Mac Calendar directly despite a running Windows shortcut (%s)",
    async (input) => {
      const apps = [
        { bundleId: "com.parallels.winapp.calendar", names: ["Calendar"], running: true },
        { bundleId: "com.apple.iCal", names: ["Calendar"], running: false, place: "system" },
      ];
      const r = openRig({ answers: { apps: () => ({ generation: 1, apps }) } });
      if (input === "typed") r.typed("Open Calendar");
      else r.loop.handle({ event: "final", utterance: 1, revision: 1, text: "Open calendar" });
      await vi.waitFor(() => expect(r.rows).toHaveLength(1));
      expect(r.acts()).toEqual([{ verb: "open", name: "com.apple.iCal" }]);
      expect(r.rows[0]).toMatchObject({ outcome: "done", ended: "done" });
      expect(r.server.turn).not.toHaveBeenCalled();
      r.loop.close();
    },
  );

  it("keeps unanswered choices visible with speech off, without dispatching anything", async () => {
    const apps = ["one", "two"].map((id) => ({
      bundleId: "org." + id,
      names: ["TestApp"],
      running: false,
    }));
    const r = openRig({ answers: { apps: () => ({ generation: 1, apps }) } });
    r.typed("Open TestApp");
    await vi.waitFor(() => expect(r.rows).toHaveLength(1));
    expect(r.labels.at(-1)).toContain("first or second");
    expect(r.acts()).toEqual([]);
    expect(r.server.turn).not.toHaveBeenCalled();
    r.typed("second");
    await vi.waitFor(() => expect(r.rows).toHaveLength(2));
    expect(r.acts()).toEqual([{ verb: "open", name: "org.two" }]);
    r.loop.close();
  });

  it("provides a visible fallback for each outcome when nothing was said", () => {
    for (const outcome of Object.keys(ENDING_FALLBACK) as (keyof typeof ENDING_FALLBACK)[]) {
      expect(endingText(outcome, [" "]).trim()).not.toBe("");
    }
    expect(endingText("asked", ["Which one?", " "])).toBe("Which one?");
  });

  it("proves an open whose app comes to the front only after the first look (t93)", async () => {
    // A cold launch: the first looks after the open still show the old app in front.
    let peeks = 0;
    let launched = false;
    const r = openRig({
      answers: {
        observe: () => {
          if (launched) peeks++;
          return launched && peeks > 3
            ? frameBody({
                t: 40,
                app: { name: "Zoom", bundleId: "us.zoom.xos", pid: 99 },
                obs: "obs-2",
              })
            : frameBody({ app: { name: "Safari", bundleId: "com.apple.Safari", pid: 7 } });
        },
        act: () => {
          launched = true;
          return { outcome: "done", t: 20, opened: { pid: 99, bundleId: "us.zoom.xos" } };
        },
      },
    });
    r.typed("open Zoom");
    for (let i = 0; i < 40 && r.rows.length === 0; i++) {
      await flush();
      r.advance(OPEN_PEEK_MS);
    }
    expect(r.rows[0]).toMatchObject({ outcome: "done", ended: "done" });
    expect(peeks).toBeGreaterThan(3);
  });

  it.each([
    ["open VS Code", "com.microsoft.VSCode"],
    ["Open VSCode", "com.microsoft.VSCode"],
    ["open visual studio code", "com.microsoft.VSCode"],
    ["launch Code", "com.microsoft.VSCode"],
    ["can you open VS Code please", "com.microsoft.VSCode"],
    ["Hey Persi, open VS Code.", "com.microsoft.VSCode"],
    ["switch to VS Code", "com.microsoft.VSCode"],
    ["bring up the VS Code app", "com.microsoft.VSCode"],
    ["pull up vs code now", "com.microsoft.VSCode"],
    ["open Chrome", "com.google.Chrome"],
    ["open google chrome", "com.google.Chrome"],
    ["fire up chrome thanks", "com.google.Chrome"],
    ["open Zoom", "us.zoom.xos"],
    ["open zoom.us", "us.zoom.xos"],
    ["start Zoom", "us.zoom.xos"],
    ["open slak", "com.tinyspeck.slackmacgap"],
    ["open Slack", "com.tinyspeck.slackmacgap"],
    ["go to Cursor", "com.todesktop.230313mzl4w4u92"],
    ["open Finder", "com.apple.finder"],
  ])("opens %s first try, by bundle id, with no model call", async (text, bundleId) => {
    const r = openRig();
    r.typed(text);
    await vi.waitFor(() => expect(r.rows).toHaveLength(1));
    expect(r.acts()).toEqual([{ verb: "open", name: bundleId }]);
    expect(r.server.turn).not.toHaveBeenCalled();
    // Fix 10: the first look skipped the element walk and could look past Persi.
    expect(r.sent[0]).toMatchObject({ op: "observe", elements: false, yield: "any" });
    expect(r.rows[0]).toMatchObject({
      outcome: "done",
      ended: "done",
      resolved: { kind: "app" },
      verbs: ["open"],
      tried: ["open"],
    });
    // The log never holds a name.
    expect(JSON.stringify(r.rows[0])).not.toMatch(/code|chrome|zoom|slack|cursor|finder/i);
  });

  it("asks once about a tie and opens the answer: the second one, or a name", async () => {
    for (const [answer, bundleId] of [
      ["the second one", "com.microsoft.VSCodeInsiders"],
      ["VS Code", "com.microsoft.VSCode"],
      ["number 1", "com.microsoft.VSCode"],
      ["the last one", "com.microsoft.VSCodeInsiders"],
    ] as const) {
      const r = openRig();
      r.typed("open visual studio");
      await vi.waitFor(() => expect(r.rows).toHaveLength(1));
      expect(r.says()).toEqual([
        "I found Visual Studio Code and Visual Studio Code - Insiders. Which one?",
      ]);
      // A question between two found apps may be reworded; "not found" never is.
      expect(r.spoken.map((line) => line.kind)).toEqual(["result"]);
      expect(r.rows[0]).toMatchObject({
        outcome: "asked",
        ended: "ambiguous",
        resolved: { kind: "choose" },
      });
      expect(r.acts()).toHaveLength(0);
      r.typed(answer);
      await vi.waitFor(() => expect(r.rows).toHaveLength(2));
      expect(r.acts(), answer).toEqual([{ verb: "open", name: bundleId }]);
      expect(r.server.turn).not.toHaveBeenCalled();
    }
  });

  it("answers a spoken question on the final words, never with a plan on partial speech", async () => {
    const r = openRig();
    r.typed("open visual studio");
    await vi.waitFor(() => expect(r.rows).toHaveLength(1));
    const words = { utterance: 1, revision: 1, text: "the second one please" };
    r.loop.handle({ event: "partial", ...words });
    r.advance(800);
    await flush();
    expect(r.server.turn).not.toHaveBeenCalled();
    r.loop.handle({ event: "final", ...words, revision: 2 });
    await vi.waitFor(() => expect(r.rows).toHaveLength(2));
    expect(r.acts()).toEqual([{ verb: "open", name: "com.microsoft.VSCodeInsiders" }]);
    expect(r.server.turn).not.toHaveBeenCalled();
  });

  it("forgets the question after a minute or after one other request", async () => {
    const r = openRig({ turns: [stream('say "Which second one?"\ndone\n')] });
    r.typed("open visual studio");
    await vi.waitFor(() => expect(r.rows).toHaveLength(1));
    r.advance(61_000);
    r.typed("the second one");
    await vi.waitFor(() => expect(r.rows).toHaveLength(2));
    expect(r.acts()).toHaveLength(0);
    expect(r.server.turn).toHaveBeenCalledTimes(1);
  });

  it("says plainly when an app is not on this Mac, and never guesses or opens Spotlight", async () => {
    const r = openRig();
    r.typed("open Photoshop");
    await vi.waitFor(() => expect(r.rows).toHaveLength(1));
    expect(r.says()).toEqual(["I couldn't find an app called Photoshop on this Mac."]);
    expect(r.spoken.map((line) => line.kind)).toEqual(["exact"]);
    expect(r.acts()).toHaveLength(0);
    expect(r.server.turn).not.toHaveBeenCalled();
    expect(r.rows[0]).toMatchObject({ outcome: "asked", ended: "not_found" });
  });

  it("still opens a site, scrolls and switches tabs with the index", async () => {
    const site = openRig();
    site.typed("open LinkedIn");
    await vi.waitFor(() => expect(site.rows).toHaveLength(1));
    expect(site.acts()).toMatchObject([{ verb: "visit" }]);
    const scroll = openRig();
    scroll.typed("go to the top");
    await vi.waitFor(() => expect(scroll.rows).toHaveLength(1));
    expect(scroll.acts()).toMatchObject([{ verb: "scroll" }]);
    // A scroll is judged against the elements: the light look was followed by a full one.
    expect(scroll.sent.filter((body) => body.op === "observe")[1]).toMatchObject({
      elements: true,
    });
    expect(scroll.server.turn).not.toHaveBeenCalled();
  });

  /** A protected app in front: the helper looks past it only for a request that just opens. */
  const behindVault = () => {
    let past = false;
    return (body: HelperRequestBody) => {
      const any = body.op === "observe" && body.yield === "any";
      past ||= any;
      if (!past) return { withheld: "denied_app" };
      return frameBody(any ? { yieldedFrom: "1Password" } : {});
    };
  };

  it.each(["open Lincoln page", "open LinkedIn profile", "open linked in profile"])(
    "sends %s to the planner like any request: one full look, never past a protected app",
    async (text) => {
      const projects = [...PROJECTS, { name: "Linked", path: "/Users/someone/code/linked" }];
      // Without the app index the words alone decide, with the quick open as without it.
      const noIndex = { apps: () => ({ error: "unsupported" }) };
      for (const [capabilities, index] of [
        [ALL, {}],
        [quickOpen, {}],
        [quickOpen, noIndex],
      ] as const) {
        const vault = openRig({
          capabilities,
          projects,
          answers: { observe: behindVault(), ...index },
        });
        vault.typed(text);
        await vi.waitFor(() => expect(vault.rows).toHaveLength(1));
        expect(vault.sent.filter((body) => body.op === "observe")).toEqual([
          { op: "observe", elements: true, yield: "persi" },
        ]);
        expect(vault.rows[0]).toMatchObject({ outcome: "refused", withheld: "denied_app" });
        expect(vault.server.turn).not.toHaveBeenCalled();
        expect(vault.acts()).toEqual([]);

        const r = openRig({
          capabilities,
          projects,
          answers: { ...index },
          turns: [stream("done\n")],
        });
        r.typed(text);
        await vi.waitFor(() => expect(r.rows).toHaveLength(1));
        expect(r.sent.find((body) => body.op === "observe")).toEqual({
          op: "observe",
          elements: true,
          yield: "persi",
        });
        expect(r.turnRequests[0]?.app).toEqual({ name: "Safari" });
        expect(r.acts()).toEqual([]);
      }
    },
  );

  it("opens an installed app whose name holds a web word, not a site it resembles", async () => {
    const apps = () => ({
      generation: 1,
      apps: [
        ...INDEX,
        { bundleId: "com.apple.iWork.Pages", names: ["Pages"], running: false },
        { bundleId: "com.linkedin.LinkedIn", names: ["LinkedIn"], running: false },
        { bundleId: "com.example.pagesmanager", names: ["Facebook Pages Manager"], running: false },
        { bundleId: "com.github.GitHubClient", names: ["GitHub Desktop"], running: false },
      ],
    });
    for (const [text, command] of [
      ["open Pages", { verb: "open", name: "com.apple.iWork.Pages" }],
      ["open Apple Pages", { verb: "open", name: "com.apple.iWork.Pages" }],
      ["open LinkedIn", { verb: "open", name: "com.linkedin.LinkedIn" }],
      ["open Facebook Pages", { verb: "open", name: "com.example.pagesmanager" }],
      ["open GitHub Pages", { verb: "visit", url: "https://github.com/" }],
    ] as const) {
      const r = openRig({ capabilities: quickOpen, answers: { apps } });
      r.typed(text);
      await vi.waitFor(() => expect(r.rows).toHaveLength(1));
      expect(r.acts(), text).toMatchObject([command]);
      expect(r.server.turn).not.toHaveBeenCalled();
    }
  });

  it("keeps a window the first look brought forward unseen after a second look", async () => {
    let looks = 0;
    const r = openRig({
      answers: {
        observe: () => frameBody(++looks === 1 ? { yieldedFrom: "Persi" } : {}),
      },
      turns: [stream("done\n")],
    });
    r.typed("open Zoom in Chrome");
    await vi.waitFor(() => expect(r.rows).toHaveLength(1));
    expect(r.turnRequests[0]?.yielded).toBe(true);
  });

  it("opens one of Persi's projects in the editor named, by the path Persi chose", async () => {
    for (const text of [
      "open the billing project in VS Code",
      "open billing in VS Code",
      "open VS Code and open the billing project",
      "can you open my billing repo in visual studio code",
    ]) {
      const r = openRig();
      r.typed(text);
      await vi.waitFor(() => expect(r.rows).toHaveLength(1));
      expect(r.acts(), text).toEqual([
        { verb: "openFolder", path: "/Users/someone/code/billing", app: "com.microsoft.VSCode" },
      ]);
      expect(r.server.turn).not.toHaveBeenCalled();
      expect(r.rows[0]).toMatchObject({ outcome: "done", resolved: { kind: "folder" } });
      // Projects matched first: the helper's folder search was never asked.
      expect(r.count("folders")).toBe(0);
    }
  });

  it("looks for a folder on disk only when no project matches, and opens it in Finder", async () => {
    const r = openRig({
      folders: [{ name: "Invoices", path: "/Users/someone/Documents/Invoices" }],
    });
    r.typed("open the invoices folder");
    await vi.waitFor(() => expect(r.rows).toHaveLength(1));
    expect(r.sent.find((body) => body.op === "folders")).toMatchObject({ query: "invoices" });
    expect(r.acts()).toEqual([
      { verb: "openFolder", path: "/Users/someone/Documents/Invoices", app: null },
    ]);
    const none = openRig();
    none.typed("open the payroll project");
    await vi.waitFor(() => expect(none.rows).toHaveLength(1));
    expect(none.says()).toEqual([
      "I couldn't find a project or folder called payroll on this Mac.",
    ]);
    expect(none.acts()).toHaveLength(0);
  });

  it("never opens a folder in a terminal", async () => {
    const r = openRig();
    r.typed("open the billing project in Terminal");
    await vi.waitFor(() => expect(r.rows).toHaveLength(1));
    expect(r.acts()).toHaveLength(0);
    expect(r.rows[0]).toMatchObject({ outcome: "refused" });
  });

  it("resolves the planner's open lines by name before the gate", async () => {
    const r = openRig({
      turns: [stream('open "VS Code"\n'), stream('open folder "website"\n'), stream("done\n")],
    });
    r.typed("get my website code up so I can work on it");
    await vi.waitFor(() => expect(r.rows).toHaveLength(1));
    expect(r.acts()).toEqual([
      { verb: "open", name: "com.microsoft.VSCode" },
      // The editor in front (VS Code, opened by the first turn) opens the folder.
      { verb: "openFolder", path: "/Users/someone/code/website", app: "com.microsoft.VSCode" },
    ]);
    // The planner saw names, never a path or a bundle id it did not write.
    const history = JSON.stringify(r.turnRequests.map((turn) => turn.history));
    expect(history).not.toContain("/Users/");
    expect(history).toContain('open folder \\"website\\"');
  });

  it("stops when a turn meets the same refusal again, says why, and never 'ran out of steps'", async () => {
    const same = () => stream("press cmd+p\n");
    const r = openRig({
      answers: {
        observe: () =>
          frameBody({
            app: { name: "Code", bundleId: "com.microsoft.VSCode", pid: 9 },
            focused: null,
          }),
      },
      turns: Array.from({ length: 12 }, same),
    });
    r.typed("find the settings file in the editor");
    await vi.waitFor(() => expect(r.rows).toHaveLength(1));
    // The same refusal on the second turn ends the request: 2 planner turns, 3 before 1884.
    expect(r.turnRequests).toHaveLength(2);
    expect(r.acts()).toHaveLength(0);
    const said = r.says().join(" ");
    expect(said).not.toMatch(/ran out of steps/i);
    expect(said).toContain("Nothing changed yet.");
    expect(said).toContain("terminal");
    expect(r.rows[0]).toMatchObject({
      outcome: "budget",
      ended: "stalled",
      tried: ["press", "press"],
      refusals: ["terminal_focus_unknown", "terminal_focus_unknown"],
    });
    expect(r.turnRequests.map((turn) => turn.of)).toEqual([12, 12]);
  });

  describe("one repeat stops only the same refusal on the same target (1884 review)", () => {
    const clickAt = (body: HelperRequestBody) =>
      body.op === "act" && body.command.verb === "click" ? body.command.x : null;

    it("stops at the second turn when the same click meets the same stale target", async () => {
      const r = openRig({
        answers: { act: () => ({ outcome: "stale_target", reason: "unlisted_control", t: 15 }) },
        turns: Array.from({ length: 12 }, () => stream("click 10 20\n")),
      });
      r.typed("click the first result");
      await vi.waitFor(() => expect(r.rows).toHaveLength(1));
      expect(r.turnRequests).toHaveLength(2);
      expect(r.rows[0]).toMatchObject({ ended: "stalled" });
    });

    it("gives a third turn when the person's input refused both turns", async () => {
      // Two warm turns can both land inside the helper's 1.5 s quiet window after a pointer move.
      const r = openRig({
        answers: { act: () => ({ outcome: "refused", reason: "person_input", t: 15 }) },
        turns: Array.from({ length: 12 }, () => stream("click 10 20\n")),
      });
      r.typed("click the first result");
      await vi.waitFor(() => expect(r.rows).toHaveLength(1));
      expect(r.turnRequests.length).toBeGreaterThanOrEqual(3);
      expect(r.rows[0]?.refusals?.slice(0, 2)).toEqual(["person_input", "person_input"]);
    });

    it("gives a third turn after a turn that did something new and then met a stale target", async () => {
      const r = openRig({
        answers: {
          act: (body) =>
            clickAt(body) === null
              ? { outcome: "done", t: 15 }
              : { outcome: "stale_target", reason: "element_changed", t: 15 },
        },
        turns: [
          stream("scroll 10 10 0 100\nclick 10 20\n"),
          ...Array.from({ length: 11 }, () => stream("click 10 20\n")),
        ],
      });
      r.typed("scroll down and click the first result");
      await vi.waitFor(() => expect(r.rows).toHaveLength(1));
      expect(r.turnRequests).toHaveLength(3);
      expect(r.rows[0]).toMatchObject({ ended: "stalled" });
    });

    it("gives a third turn when each turn's refusal is on another target or another reason", async () => {
      const stale = openRig({
        answers: {
          act: (body) => ({
            outcome: "stale_target",
            reason: clickAt(body) === 500 ? "unlisted_control" : "no_hit",
            t: 15,
          }),
        },
        turns: [
          stream("click 500 300\n"),
          stream("click 620 340\n"),
          ...Array.from({ length: 10 }, () => stream("click 700 380\n")),
        ],
      });
      stale.typed("click the first result");
      await vi.waitFor(() => expect(stale.rows).toHaveLength(1));
      expect(stale.turnRequests.length).toBeGreaterThanOrEqual(3);

      // Two helper refusals with no code of their own share the bucket `other`: never one repeat.
      let n = 0;
      const other = openRig({
        answers: {
          act: () => ({
            outcome: "refused",
            reason: ++n === 1 ? "repeat_act" : "paste_control",
            t: 15,
          }),
        },
        turns: Array.from({ length: 12 }, () => stream("click 10 20\n")),
      });
      other.typed("click the first result");
      await vi.waitFor(() => expect(other.rows).toHaveLength(1));
      expect(other.turnRequests.length).toBeGreaterThanOrEqual(3);
      expect(other.rows[0]?.refusals?.slice(0, 2)).toEqual(["other", "other"]);
    });
  });

  it("keeps going while turns make progress, up to the hard limit", async () => {
    let n = 0;
    const r = openRig({
      answers: { observe: () => frameBody({ window: { id: ++n, title: "Step" } }) },
      turns: Array.from({ length: 14 }, (_, i) => stream(`scroll 10 10 0 ${i + 1}\n`)),
    });
    r.typed("keep scrolling through every page of this report slowly");
    await vi.waitFor(() => expect(r.rows).toHaveLength(1), { timeout: 5_000 });
    expect(r.turnRequests).toHaveLength(12);
    expect(r.rows[0]).toMatchObject({ outcome: "budget", ended: "turn_limit" });
    expect(r.says().join(" ")).toContain("I scrolled, but the rest isn't done.");
  });

  it("passes the helper's own refusal reason and the nearest names to the planner", async () => {
    const r = openRig({
      capabilities: ["apps"],
      answers: {
        act: () => ({ outcome: "refused", t: 20, reason: "app_not_found" }),
      },
      turns: [stream('open "com.microsoft.VSCode"\n'), stream('say "No."\ndone\n')],
    });
    r.typed("work on the code for a bit");
    await vi.waitFor(() => expect(r.rows).toHaveLength(1));
    expect(r.turnRequests[1]?.feedback).toContain("A step was refused: app_not_found.");
    expect(r.turnRequests[1]?.feedback).toContain('"Visual Studio Code"');
    expect(r.turnRequests[1]?.feedback).not.toContain("The helper refused a step.");
    expect(r.rows[0]?.refusals).toEqual(["app_not_found"]);
  });

  it("stops reading a reply at its first rejected line; earlier lines still run (fix 7)", async () => {
    let signal: AbortSignal | null = null;
    const r = openRig({
      turns: [
        async (onChunk, aborted) => {
          signal = aborted;
          onChunk({ t: "text", v: "scroll 10 10 0 100\nclick banana\nclick 10 20\n" });
          // Nothing after the rejected line is read; the stream was told to stop.
          expect(aborted.aborted).toBe(true);
          return { ok: false, error: "aborted" };
        },
        stream('say "Scrolled."\ndone\n'),
      ],
    });
    r.typed("scroll and then click the first link");
    await vi.waitFor(() => expect(r.rows).toHaveLength(1));
    expect(signal).not.toBeNull();
    expect(r.acts()).toMatchObject([{ verb: "scroll" }]);
    expect(r.turnRequests[1]?.feedback).toContain("A line was rejected");
    expect(r.rows[0]?.tried).toEqual(["scroll"]);
    expect(r.rows[0]?.refusals).toEqual(["rejected_line"]);
  });

  it("says the rule when every step was refused before it ran, never a doubt (t80 replay)", async () => {
    const r = openRig({ turns: [stream('open "Terminal"\n'), stream("done\n")] });
    r.typed("open a terminal and list the files");
    r.advance(400);
    await vi.waitFor(() => expect(r.rows).toHaveLength(1));
    expect(r.rows[0]).toMatchObject({ outcome: "refused", ended: "refused" });
    const said = r.sent.flatMap((body) => (body.op === "say" ? [body.text] : []));
    expect(said).not.toContain(UNSURE_TEXT);
    // One line for a protected app on every path (t80 review).
    expect(said.at(-1)).toBe("That app is protected, so I don't open or use it.");
    expect(r.sent.filter((body) => body.op === "act")).toEqual([]);
  });

  it("says one ending when a step ends the request while the model still writes (t80 replay)", async () => {
    // The field never reports focus, so the next key step ends the request with the doubt. That
    // also closes the stream, which is not a lost answer.
    const r = openRig({
      answers: {
        observe: () =>
          frameBody({
            elements: [{ n: 1, role: "AXTextField", name: "Find", x: 100, y: 100, w: 300, h: 30 }],
          }),
        act: () => ({ outcome: "done", t: 20 }),
      },
      turns: [
        async (onChunk, signal) => {
          onChunk({ t: "text", v: "focus #1\npress return\n" });
          await new Promise<void>((resolve) => signal.addEventListener("abort", () => resolve()));
          return { ok: false, error: "aborted" };
        },
      ],
    });
    r.typed("search in the find field");
    r.advance(400);
    await vi.waitFor(() => expect(r.rows).toHaveLength(1));
    for (let i = 0; i < 5; i++) await flush();
    const said = r.sent.flatMap((body) => (body.op === "say" ? [body.text] : []));
    expect(said).toHaveLength(1);
    expect(said[0]).not.toMatch(/lost the model's answer/);
  });

  it("asks what to open when speech stopped after the verb, with no model (t80 replay)", async () => {
    const r = openRig({ turns: [] });
    r.typed("Open the");
    await vi.waitFor(() => expect(r.rows).toHaveLength(1));
    expect(r.sent.flatMap((body) => (body.op === "say" ? [body.text] : []))).toEqual([
      "What should I open?",
    ]);
    expect(r.rows[0]).toMatchObject({ outcome: "asked", turns: 0 });
  });

  it("answers the time and arithmetic at once, with no screenshot and no model (t98)", async () => {
    const r = loopRig("act");
    r.typed("what time is it");
    await vi.waitFor(() => expect(r.rows).toHaveLength(1));
    r.typed("what's 1284 times 37");
    await vi.waitFor(() => expect(r.rows).toHaveLength(2));
    const said = r.sent.flatMap((body) => (body.op === "say" ? [body.text] : []));
    expect(said[0]).toMatch(/^It's \d{1,2}:\d{2}\s?[AP]M\.$/);
    expect(said[1]).toBe("1284 times 37 is 47,508.");
    expect(r.count("observe")).toBe(0);
    expect(r.turnRequests).toHaveLength(0);
    expect(r.rows[0]).toMatchObject({ outcome: "done", turns: 0, noAction: "talked" });
    r.loop.close();
  });

  const said = (r: ReturnType<typeof loopRig>) =>
    r.sent.flatMap((body) => (body.op === "say" ? [body.text] : []));

  it.each(["stable", "quiet"])(
    "keeps a %s mic check local through the final (M3-12)",
    async (trigger) => {
      const r = loopRig("act");
      const partial = { utterance: 1, revision: 1, text: "Can you hear me" };
      r.loop.handle({ event: "partial", ...partial });
      if (trigger === "stable") r.advance(360);
      else r.loop.handle({ event: "quiet", utterance: 1, revision: 1 });
      await flush();
      expect(r.count("observe")).toBe(0);
      expect(r.turnRequests).toHaveLength(0);
      r.loop.handle({
        event: "final",
        utterance: 1,
        revision: 2,
        text: trigger === "stable" ? partial.text : "Can you hear me.",
      });
      await vi.waitFor(() => expect(r.rows).toHaveLength(1));
      expect(said(r)).toEqual(["Yes, I can hear you."]);
      expect(r.count("observe")).toBe(0);
      expect(r.turnRequests).toHaveLength(0);
      r.loop.close();
    },
  );

  it("answers a mic check at once, with no screenshot and no model (M3-12)", async () => {
    const r = loopRig("act");
    r.loop.handle({ event: "final", utterance: 1, revision: 1, text: "Can you hear me?" });
    await vi.waitFor(() => expect(r.rows).toHaveLength(1));
    r.typed("can you hear me");
    await vi.waitFor(() => expect(r.rows).toHaveLength(2));
    // Typed words prove nothing about the microphone, so the typed answer does not claim it.
    expect(said(r)).toEqual(["Yes, I can hear you.", "Yes, I'm here."]);
    expect(r.count("observe")).toBe(0);
    expect(r.turnRequests).toHaveLength(0);
    expect(r.rows[0]).toMatchObject({ outcome: "done", turns: 0, noAction: "talked" });
    // A typed question about the microphone is not answered from here: nothing was heard.
    r.typed("is the mic working");
    await vi.waitFor(() => expect(r.rows).toHaveLength(3));
    expect(r.turnRequests).toHaveLength(1);
    r.loop.close();
  });

  it("says a talk-only answer once, and still says what a step did (M3-12)", async () => {
    const talk = loopRig("act", { turns: [stream('say "Yes."\ndone "Confirmed mic"\n')] });
    talk.typed("is this the settings page");
    await vi.waitFor(() => expect(talk.rows).toHaveLength(1));
    expect(said(talk)).toEqual(["Yes."]);
    expect(talk.rows[0]).toMatchObject({ outcome: "done" });
    talk.typed("what else is on the page");
    await vi.waitFor(() => expect(talk.rows).toHaveLength(2));
    expect(talk.turnRequests[1]?.recent?.[0]?.said).toContain("Confirmed mic");
    // An opening phrase can be followed by the answer in the same sentence.
    const mixed = loopRig("act", {
      turns: [stream(`say "Let's see, there are four files."\ndone "There are four files."\n`)],
    });
    mixed.typed("how many files does this folder have");
    await vi.waitFor(() => expect(mixed.rows).toHaveLength(1));
    expect(said(mixed)).toEqual(["Let's see, there are four files."]);
    mixed.loop.close();
    // A filler line is no answer: the summary after it is the answer and is spoken.
    for (const line of [
      "OK.",
      "Let me check.",
      "Let me check that.",
      "Let's see.",
      "I'll check.",
      "Wait a second.",
      "Sure thing.",
      "On it.",
    ]) {
      const filler = loopRig("act", {
        turns: [stream(`say "${line}"\ndone "It has four files."\n`)],
      });
      filler.typed("how many files does this folder have");
      await vi.waitFor(() => expect(filler.rows).toHaveLength(1));
      expect(said(filler), line).toEqual([line, "It has four files."]);
      filler.loop.close();
    }
    // A turn that ran a step keeps its summary.
    const acted = loopRig("act", {
      turns: [stream("press #1\n"), stream('say "Here you go."\ndone "Pressed Search"\n')],
    });
    acted.typed("tidy up this page");
    await vi.waitFor(() => expect(acted.rows).toHaveLength(1));
    expect(acted.count("act")).toBe(1);
    expect(said(acted)).toEqual(["Here you go.", "Pressed Search"]);
    for (const r of [talk, acted]) r.loop.close();
  });

  describe("approval is a click on this Mac, never a spoken word (M3-12)", () => {
    const send = { n: 2, role: "AXButton", name: "Send", x: 700, y: 600, w: 80, h: 30 };
    const mail = () => frameBody({ elements: [...frameBody().elements, send] });
    const acts = (r: ReturnType<typeof loopRig>) =>
      r.sent.flatMap((body) => (body.op === "act" ? [body.command.verb] : []));

    it("shows the card once for a Send the planner asked about in words", async () => {
      const r = loopRig("act", {
        capabilities: ["confirmNote"],
        answers: { observe: mail },
        turns: [stream('say "Should I send it?"\npress #2\n'), stream("done\n")],
      });
      r.typed("send the reply to Anna");
      await vi.waitFor(() => expect(r.rows).toHaveLength(1));
      const cards = r.sent.filter((body) => body.op === "confirm");
      expect(cards).toHaveLength(1);
      expect(cards[0]).toMatchObject({
        text: "Press \u201cSend\u201d in Safari",
        note: "This sends it now.",
        action: { verb: "pressElement", n: 2 },
      });
      // The card came before the step, and the step ran only on the helper's "approve".
      expect(r.ops().indexOf("confirm")).toBeLessThan(r.ops().indexOf("act"));
      expect(acts(r)).toEqual(["pressElement"]);
      r.loop.close();
    });

    it("sends no note to a helper that cannot show one", async () => {
      const r = loopRig("act", {
        answers: { observe: mail, confirm: () => ({ answer: "cancel" }) },
        turns: [stream("press #2\n")],
      });
      r.typed("send the reply to Anna");
      await vi.waitFor(() => expect(r.rows).toHaveLength(1));
      expect(r.sent.find((body) => body.op === "confirm")).not.toHaveProperty("note");
      r.loop.close();
    });

    it.each(["yes", "approve", "yes, send it"])(
      "never takes a spoken %j as the answer to an open card",
      async (words) => {
        const cards: PromiseWithResolvers<object>[] = [];
        const r = loopRig("act", {
          answers: {
            observe: mail,
            confirm: () => {
              const card = Promise.withResolvers<object>();
              cards.push(card);
              return card.promise;
            },
          },
          turns: [stream("press #2\n"), stream("press #2\n")],
        });
        r.typed("send the reply to Anna");
        await vi.waitFor(() => expect(cards).toHaveLength(1));
        r.loop.handle({ event: "partial", utterance: 1, revision: 1, text: words });
        r.advance(360);
        r.loop.handle({ event: "final", utterance: 1, revision: 2, text: words });
        // Overtaking cancels the helper synchronously. A late approval of that stale card
        // cannot approve the replacement. If speech was ignored the original stays live.
        const overtaken = r.count("cancel") > 0;
        if (overtaken) {
          await vi.waitFor(() => expect(cards).toHaveLength(2));
          expect(r.rows[0]).toMatchObject({ ended: "overtaken", outcome: "stopped" });
        } else {
          expect(r.rows).toHaveLength(0);
        }
        expect(acts(r)).toEqual([]);
        cards[0]!.resolve({ answer: overtaken ? "approve" : "cancel" });
        if (overtaken) cards[1]!.resolve({ answer: "cancel" });
        const count = overtaken ? 2 : 1;
        await vi.waitFor(() => expect(r.rows).toHaveLength(count));
        expect(r.turnRequests).toHaveLength(count);
        expect(r.count("confirm")).toBe(count);
        expect(acts(r)).toEqual([]);
        expect(r.rows.every((row) => row.outcome === "stopped")).toBe(true);
        r.loop.close();
      },
    );

    it.each(["cancel", "timeout"])(
      "ends stopped with nothing sent when the card answers %s",
      async (answer) => {
        const r = loopRig("act", {
          answers: { observe: mail, confirm: () => ({ answer }) },
          turns: [stream("press #2\n")],
        });
        r.typed("send the reply to Anna");
        await vi.waitFor(() => expect(r.rows).toHaveLength(1));
        expect(r.rows[0]).toMatchObject({ outcome: "stopped" });
        expect(r.count("confirm")).toBe(1);
        expect(acts(r)).toEqual([]);
        r.loop.close();
      },
    );

    it("still shows the card when a spoken yes answers a question in words", async () => {
      const r = loopRig("act", {
        answers: { observe: mail, confirm: () => ({ answer: "cancel" }) },
        turns: [stream('say "Should I send it to Anna?"\n'), stream("press #2\n")],
      });
      r.typed("send the reply to Anna");
      await vi.waitFor(() => expect(r.rows).toHaveLength(1));
      expect(r.rows[0]).toMatchObject({ outcome: "asked" });
      expect(r.count("confirm")).toBe(0);
      r.loop.handle({ event: "final", utterance: 1, revision: 1, text: "yes" });
      await vi.waitFor(() => expect(r.rows).toHaveLength(2));
      // The yes answered the question. The Send itself still waits for a click on Approve.
      expect(r.count("confirm")).toBe(1);
      expect(acts(r)).toEqual([]);
      expect(r.rows[1]).toMatchObject({ outcome: "stopped" });
      r.loop.close();
    });
  });

  it("runs a typed correction that opens with a stop word, and only stops on stop words (t98)", async () => {
    const r = loopRig("act", { turns: [stream('say "Playing d4."', "done")] });
    r.typed("wait, not that one");
    await flush();
    expect(r.rows).toHaveLength(0);
    // t101: words after a stop that are not a correction shape never reach the planner.
    r.typed("stop, that is my bank");
    r.typed("wait, don't close that tab");
    await flush();
    expect(r.turnRequests).toHaveLength(0);
    r.typed("no, d4 instead");
    await vi.waitFor(() => expect(r.rows).toHaveLength(1));
    expect(r.turnRequests.length).toBeGreaterThan(0);
    expect(new Set(r.turnRequests.map((t) => t.task))).toEqual(new Set(["no, d4 instead"]));
    r.loop.close();
  });

  it("stops a running request on a typed stop with more words and plans nothing new (t101)", async () => {
    const r = loopRig("act", { turns: [() => new Promise<never>(() => {})] });
    r.typed("close the second tab");
    await vi.waitFor(() => expect(r.turnRequests).toHaveLength(1));
    r.typed("stop, that is my bank");
    await vi.waitFor(() => expect(r.rows).toHaveLength(1));
    await flush();
    expect(r.rows[0]).toMatchObject({ outcome: "stopped" });
    expect(r.turnRequests).toHaveLength(1);
    r.loop.close();
  });

  it("names the app in front from one look without elements (t98)", async () => {
    const r = loopRig("act");
    r.typed("what app is in front");
    await vi.waitFor(() => expect(r.rows).toHaveLength(1));
    const looks = r.sent.filter((body) => body.op === "observe");
    expect(looks).toHaveLength(1);
    expect(looks[0]).toMatchObject({ elements: false });
    const said = r.sent.flatMap((body) => (body.op === "say" ? [body.text] : []));
    expect(said).toHaveLength(1);
    expect(said[0]).toMatch(/ is in front\.$/);
    expect(r.turnRequests).toHaveLength(0);
    r.loop.close();
  });

  it("rechecks with facts only, binds typed keys to a framed look, and aims the change wait (fixes 8, 1)", async () => {
    const elements = [
      { n: 1, role: "AXButton", name: "Search", x: 600, y: 600, w: 80, h: 30 },
      { n: 2, role: "AXButton", name: "", x: 700, y: 600, w: 30, h: 30 },
    ];
    const r = openRig({
      answers: {
        observe: (body) =>
          frameBody({
            focused: textFocus("Search", "AXSearchField"),
            obs: body.op === "observe" && body.elements === false ? "obs-keys" : "obs-1",
            elements,
          }),
        // A facts read has no frame: the helper never binds an act to it (t80 replay finding).
        facts: () => {
          const {
            frame: _f,
            elements: _e,
            controlsComplete: _c,
            ...facts
          } = frameBody({
            focused: textFocus("Search", "AXSearchField"),
            obs: "obs-facts",
          });
          return facts;
        },
      },
      turns: [stream('type "apples"\npress #2\npress #1\ndone\n')],
    });
    r.typed("search for apples");
    r.advance(400);
    await vi.waitFor(() => expect(r.rows).toHaveLength(1));
    // The unnamed control is checked with a facts read only.
    expect(r.count("facts")).toBeGreaterThan(0);
    const acts = r.sent.flatMap((body) => (body.op === "act" ? [body] : []));
    expect(acts.map((act) => act.command.verb)).toEqual(["type", "pressElement", "pressElement"]);
    expect(acts.every((act) => act.obs !== "obs-facts")).toBe(true);
    expect(acts[0]).toMatchObject({ obs: "obs-keys" });
    const waits = r.sent.filter((body) => body.op === "waitChange");
    expect(waits.at(-1)).toMatchObject({ obs: "obs-1", element: 1 });
  });

  it("flies while the risk check answers, and posts only after the landing (fix 2)", async () => {
    const order: string[] = [];
    const decided = Promise.withResolvers<unknown>();
    const landed = Promise.withResolvers<object>();
    const r = openRig({
      grants: () => ({ grant: { ...grant, decider: "planner" }, check: async () => true }),
      server: (base) => ({
        ...base,
        decide: vi.fn(async () => {
          order.push("decide");
          return decided.promise;
        }),
      }),
      answers: {
        fly: () => {
          order.push("fly");
          return landed.promise;
        },
        act: () => {
          order.push("act");
          return { outcome: "done", t: 20 };
        },
      },
      turns: [stream("press #1\ndone\n")],
    });
    r.typed("finish what I started on this page");
    await vi.waitFor(() => expect([...order].sort()).toEqual(["decide", "fly"]));
    decided.resolve({ command: "press #1", score: 0.05 });
    await flush();
    // The check answered, but the act waits for the pointer to land.
    expect(order).not.toContain("act");
    landed.resolve({ landed: true });
    await vi.waitFor(() => expect(order).toEqual(["decide", "fly", "act"]));
  });

  it("starts the plan at the first quiet and logs a silent microphone (fixes 4, 11)", async () => {
    const r = openRig({ turns: [stream('say "Here."\ndone\n')] });
    r.loop.handle({ event: "partial", utterance: 1, revision: 1, text: "what is on this page" });
    expect(r.server.turn).not.toHaveBeenCalled();
    r.loop.handle({ event: "quiet", utterance: 1, revision: 1 });
    await flush();
    await vi.waitFor(() => expect(r.server.turn).toHaveBeenCalledTimes(1));
    expect(r.turnRequests[0]?.speculative).toBe(true);
    r.loop.handle({ event: "mic", state: "silent" });
    r.loop.handle({ event: "final", utterance: 1, revision: 2, text: "what is on this page" });
    await vi.waitFor(() => expect(r.rows).toHaveLength(1));
    expect(r.rows[0]).toMatchObject({ micSilent: true });
    expect(r.rows[0]?.outcome).not.toBe("stopped");
  });

  // ---------------------------------------------------------------------------------------------
  // t80 review

  it("gives the question to a plan on partial speech, and answers it on the final (t80 review)", async () => {
    const r = openRig({ turns: [stream("click 10 10\ndone\n")] });
    r.typed("open visual studio");
    await vi.waitFor(() => expect(r.rows).toHaveLength(1));
    // Words the answer rule does not accept start a plan; the final then answers the question.
    r.loop.handle({ event: "partial", utterance: 1, revision: 1, text: "the second one there" });
    r.loop.handle({ event: "quiet", utterance: 1, revision: 1 });
    await vi.waitFor(() => expect(r.server.turn).toHaveBeenCalledTimes(1));
    r.loop.handle({ event: "final", utterance: 1, revision: 2, text: "the second one" });
    await vi.waitFor(() => expect(r.rows).toHaveLength(2));
    expect(r.acts()).toEqual([{ verb: "open", name: "com.microsoft.VSCodeInsiders" }]);
    expect(r.server.turn).toHaveBeenCalledTimes(1);
  });

  it("clears the question for any other request, typed or spoken (t80 review)", async () => {
    const r = openRig({ turns: [stream('say "Here."\ndone\n'), stream('say "Which?"\ndone\n')] });
    r.typed("open visual studio");
    await vi.waitFor(() => expect(r.rows).toHaveLength(1));
    r.typed("what is on this page");
    await vi.waitFor(() => expect(r.rows).toHaveLength(2));
    r.typed("the second one");
    await vi.waitFor(() => expect(r.rows).toHaveLength(3));
    expect(r.acts()).toHaveLength(0);
    expect(r.server.turn).toHaveBeenCalledTimes(2);
  });

  it("never sends an answer to the planner when it cannot be settled (t80 review)", async () => {
    const r = openRig({ turns: [stream("click 10 10\ndone\n")] });
    r.typed("open visual studio and Blorptastic");
    await vi.waitFor(() => expect(r.rows).toHaveLength(1));
    expect(r.says()[0]).toMatch(/Which one\?$/);
    r.typed("the second one");
    await vi.waitFor(() => expect(r.rows).toHaveLength(2));
    expect(r.server.turn).not.toHaveBeenCalled();
    expect(r.acts()).toHaveLength(0);
    expect(r.says().at(-1)).toBe("I couldn't finish that open. Try the name again.");
    expect(r.rows[1]).toMatchObject({ outcome: "asked" });
  });

  it("ignores a quiet for words that changed since (t80 review)", async () => {
    const r = openRig({ turns: [stream('say "Here."\ndone\n')] });
    r.loop.handle({ event: "partial", utterance: 1, revision: 1, text: "what is on this page" });
    r.loop.handle({
      event: "partial",
      utterance: 1,
      revision: 2,
      text: "what is on this page now",
    });
    r.loop.handle({ event: "quiet", utterance: 1, revision: 1 });
    await flush();
    expect(r.server.turn).not.toHaveBeenCalled();
    r.loop.handle({ event: "quiet", utterance: 1, revision: 2 });
    await vi.waitFor(() => expect(r.server.turn).toHaveBeenCalledTimes(1));
  });

  it("never runs words cut off at the speech cap alone, and joins the next words (t80 review)", async () => {
    const alone = openRig({ turns: [stream('type "and then the next part"\ndone\n')] });
    alone.loop.handle({
      event: "final",
      utterance: 1,
      revision: 3,
      text: "type a long note that says we met on Monday and agreed",
      end: "cap",
    });
    alone.advance(3_000);
    await vi.waitFor(() => expect(alone.rows).toHaveLength(1));
    expect(alone.server.turn).not.toHaveBeenCalled();
    expect(alone.acts()).toHaveLength(0);
    expect(alone.says()).toEqual([CAPPED_TEXT]);
    expect(alone.rows[0]).toMatchObject({ outcome: "asked" });

    const joined = openRig({ turns: [stream('say "Noted."\ndone\n')] });
    joined.loop.handle({
      event: "final",
      utterance: 1,
      revision: 3,
      text: "write down that we met on Monday and agreed",
      end: "cap",
    });
    joined.loop.handle({ event: "partial", utterance: 2, revision: 1, text: "to ship" });
    joined.loop.handle({ event: "final", utterance: 2, revision: 2, text: "to ship on Friday" });
    await vi.waitFor(() => expect(joined.rows).toHaveLength(1));
    expect(joined.turnRequests[0]).toMatchObject({
      task: "write down that we met on Monday and agreed to ship on Friday",
    });
    expect(joined.says()).not.toContain(CAPPED_TEXT);
  });

  it("re-flies after a pill instead of trusting the landing before it (t80 review)", async () => {
    let flights = 0;
    const r = openRig({
      grants: () => ({ grant: { ...grant, decider: "planner" }, check: async () => true }),
      server: (base) => ({
        ...base,
        decide: vi.fn(async () => ({ command: "press #1", score: 0.95 })),
      }),
      answers: {
        fly: () => {
          flights++;
          return { landed: true };
        },
        confirm: () => ({ answer: "approve" }),
        act: () => ({ outcome: "done", t: 20 }),
      },
      turns: [stream("press #1\ndone\n")],
    });
    r.typed("finish what I started on this page");
    await vi.waitFor(() => expect(r.count("act")).toBe(1));
    const ops = r.sent
      .map((body) => body.op)
      .filter((op) => ["fly", "confirm", "act"].includes(op));
    expect(ops).toEqual(["fly", "confirm", "fly", "act"]);
    expect(flights).toBe(2);
  });

  it("says when an app is missing and its site opened instead (t80 review)", async () => {
    const r = openRig();
    r.typed("open Figma");
    await vi.waitFor(() => expect(r.rows).toHaveLength(1));
    expect(r.acts()).toMatchObject([{ verb: "visit" }]);
    expect(r.says()).toEqual(["Figma isn't on this Mac, so I opened it in the browser."]);
    const site = openRig();
    site.typed("open LinkedIn");
    await vi.waitFor(() => expect(site.rows).toHaveLength(1));
    expect(site.says()).toEqual([]);
  });

  it("stalls when the planner repeats the same proven step on the same screen (t80 review)", async () => {
    const r = openRig({
      answers: {
        observe: () =>
          frameBody({
            focused: textFocus("Search", "AXSearchField"),
            elements: [
              { n: 1, role: "AXSearchField", name: "Search", x: 100, y: 100, w: 300, h: 30 },
            ],
          }),
      },
      turns: Array.from({ length: 12 }, () => stream("scroll 10 10 0 5\n")),
    });
    r.typed("keep scrolling this page for me slowly please");
    await vi.waitFor(() => expect(r.rows).toHaveLength(1), { timeout: 5_000 });
    expect(r.turnRequests.length).toBeLessThanOrEqual(3);
    expect(r.rows[0]).toMatchObject({ outcome: "budget", ended: "stalled" });
  });

  it("never ends silently after a step when the planner stops short (t80 replay)", async () => {
    const r = openRig({ turns: [stream('open "VS Code"\n'), stream("wait 200\n")] });
    r.typed("get VS Code ready and then run the full test suite for me");
    await vi.waitFor(() => {
      r.advance(400);
      expect(r.rows).toHaveLength(1);
    });
    expect(r.acts()).toEqual([{ verb: "open", name: "com.microsoft.VSCode" }]);
    expect(r.says()).toEqual(["I opened the app, but the rest isn't done. Tell me the next step."]);
    expect(r.rows[0]).toMatchObject({ outcome: "asked" });
  });

  describe("a file of the project in front", () => {
    const B = "/Users/someone/code/billing";
    /** VS Code in front, already running: the act's `opened` (pid 99) is this same app. */
    const editor = (title: string) => {
      let t = 30;
      return () =>
        frameBody({
          t: (t += 10),
          app: { name: "Code", bundleId: "com.microsoft.VSCode", pid: 99 },
          window: { id: 3, title },
        });
    };
    /** A fake disk: only these paths exist, all plain files. Nothing real is read. */
    const files = (paths: readonly string[]) => ({
      home: "/Users/someone",
      reader: {
        kind: async (path: string) => (paths.includes(path) ? ("file" as const) : null),
        read: async () => null,
      },
    });
    const fileRig = (paths: readonly string[], options: Parameters<typeof openRig>[0] = {}) =>
      openRig({
        capabilities: [...ALL, "files"],
        files: files(paths),
        answers: { observe: editor("main.py — Billing") },
        ...options,
      });
    /** Nothing ran, typed, pressed or visited, and no model heard the request. */
    const onlyOpened = (r: ReturnType<typeof openRig>) => {
      expect(r.acts().every((command) => command.verb === "openFile")).toBe(true);
      expect(r.server.turn).not.toHaveBeenCalled();
      expect(r.server.decide).not.toHaveBeenCalled();
    };

    it("opens the named file in the editor in front, never the site of that name", async () => {
      const r = fileRig([`${B}/main.py`]);
      r.typed("open main.py");
      await vi.waitFor(() => expect(r.rows).toHaveLength(1));
      expect(r.acts()).toEqual([
        { verb: "openFile", path: `${B}/main.py`, app: "com.microsoft.VSCode" },
      ]);
      onlyOpened(r);
      expect(r.rows[0]).toMatchObject({ outcome: "done", resolved: { kind: "file" } });
    });

    it("settles a spoken file request on this Mac after partial words", async () => {
      const r = fileRig([`${B}/main.py`]);
      const words = { utterance: 1, text: "open main.py" };
      r.loop.handle({ event: "partial", ...words, revision: 1 });
      r.advance(400);
      await flush();
      r.loop.handle({ event: "final", ...words, revision: 2 });
      await vi.waitFor(() => {
        r.advance(100);
        expect(r.rows).toHaveLength(1);
      });
      expect(r.acts()).toEqual([
        { verb: "openFile", path: `${B}/main.py`, app: "com.microsoft.VSCode" },
      ]);
      onlyOpened(r);
      expect(r.rows[0]).toMatchObject({ source: "voice", outcome: "done" });
    });

    it("asks about a tie and opens the answer; says plainly what it cannot find", async () => {
      const r = fileRig([`${B}/main.py`, `${B}/app.py`]);
      r.typed("open the main file");
      await vi.waitFor(() => expect(r.rows).toHaveLength(1));
      expect(r.says()).toEqual(["I found main.py and app.py. Which one?"]);
      expect(r.spoken.map((line) => line.kind)).toEqual(["result"]);
      expect(r.acts()).toEqual([]);
      r.typed("the second one");
      await vi.waitFor(() => expect(r.rows).toHaveLength(2));
      expect(r.acts()).toEqual([
        { verb: "openFile", path: `${B}/app.py`, app: "com.microsoft.VSCode" },
      ]);
      onlyOpened(r);

      const missing = fileRig([`${B}/app.py`]);
      missing.typed("open index.ts");
      await vi.waitFor(() => expect(missing.rows).toHaveLength(1));
      expect(missing.says()).toEqual(["I didn't find index.ts in Billing."]);
      expect(missing.spoken.map((line) => line.kind)).toEqual(["exact"]);
      expect(missing.acts()).toEqual([]);
      onlyOpened(missing);
    });

    it("opens nothing with two projects, no project, or a helper that cannot", async () => {
      for (const [options, said] of [
        [
          { answers: { observe: editor("Billing — Website") } },
          "I can't tell if this window is Billing or Website, so I didn't open anything.",
        ],
        [{ answers: { observe: editor("Welcome") } }, "I can't tell which project is in front."],
        [{ answers: { observe: () => frameBody() } }, "I can't tell which project is in front."],
        [{ capabilities: ALL }, "This Mac can't open files by name yet."],
      ] as const) {
        const r = fileRig([`${B}/main.py`], options);
        r.typed("open main.py");
        await vi.waitFor(() => expect(r.rows).toHaveLength(1));
        expect(r.says()).toEqual([said]);
        expect(r.acts()).toEqual([]);
        onlyOpened(r);
      }
    });

    it("never visits a file name with an editor in front, even when the file is elsewhere", async () => {
      const r = fileRig([]);
      r.typed("open server.py");
      await vi.waitFor(() => expect(r.rows).toHaveLength(1));
      expect(r.says()).toEqual(["I didn't find server.py in Billing."]);
      expect(r.acts()).toEqual([]);
      onlyOpened(r);
    });

    it("looks past Persi only, and asks for the document only with the files capability", async () => {
      const firstLook = async (text: string, capabilities?: readonly LiveAgentCapability[]) => {
        const r = fileRig([`${B}/main.py`], capabilities ? { capabilities } : {});
        r.typed(text);
        await vi.waitFor(() => expect(r.sent.some((body) => body.op === "observe")).toBe(true));
        return r.sent.find((body) => body.op === "observe");
      };
      // "Show me docs.rs" may be a page the planner finds: it never looked past a protected app.
      expect(await firstLook("show me docs.rs")).toMatchObject({ yield: "persi", document: true });
      expect(await firstLook("open main.py")).toMatchObject({ yield: "persi", document: true });
      expect(await firstLook("open docs.rs")).toMatchObject({ yield: "persi", document: true });
      // An older helper never gets a key it would refuse; no other look asks for the document.
      expect(await firstLook("open main.py", ALL)).not.toHaveProperty("document");
      expect(await firstLook("scroll down")).not.toHaveProperty("document");
    });

    /** The usual index and Vivaldi, a browser the site grammar does not visit by itself. */
    const withVivaldi = () => ({
      generation: 1,
      apps: [...INDEX, { bundleId: "com.vivaldi.Vivaldi", names: ["Vivaldi"], running: true }],
    });
    /** 1Password in front and VS Code behind it: "persi" is refused, "any" brings VS Code forward. */
    const behindProtected = (
      paths: readonly string[],
      locked: () => boolean = () => true,
      capabilities?: readonly LiveAgentCapability[],
    ) => {
      const front = editor("main.py — Billing");
      return fileRig(paths, {
        ...(capabilities ? { capabilities } : {}),
        answers: {
          apps: withVivaldi,
          observe: (body) =>
            !locked()
              ? front()
              : body.op === "observe" && body.yield === "any"
                ? { ...front(), yieldedFrom: "1Password" }
                : body.op === "observe" && body.yield === undefined
                  ? front()
                  : { withheld: "denied_app" },
        },
      });
    };

    it("never pulls a hidden editor from behind a protected app for a file", async () => {
      for (const text of [
        "open main.py",
        "open the main file",
        "open app.py in Cursor",
        "open utils.py in Cursor",
      ]) {
        const r = behindProtected([`${B}/main.py`, `${B}/app.py`, `${B}/utils.py`]);
        r.typed(text);
        await vi.waitFor(() => expect(r.rows).toHaveLength(1));
        expect(r.says(), text).toEqual([WITHHELD_TEXT.denied_app]);
        expect(r.acts(), text).toEqual([]);
        expect(r.rows[0], text).toMatchObject({ outcome: "refused", withheld: "denied_app" });
        expect(
          r.sent.some((body) => body.op === "observe" && body.yield === "any"),
          text,
        ).toBe(false);
        onlyOpened(r);
      }
    });

    it("never answers a tie in an editor brought from behind a protected app", async () => {
      let locked = false;
      const r = behindProtected([`${B}/main.py`, `${B}/app.py`], () => locked);
      r.typed("open the main file");
      await vi.waitFor(() => expect(r.rows).toHaveLength(1));
      expect(r.says()).toEqual(["I found main.py and app.py. Which one?"]);
      locked = true;
      r.typed("the second one");
      await vi.waitFor(() => expect(r.rows).toHaveLength(2));
      expect(r.says().at(-1)).toBe(WITHHELD_TEXT.denied_app);
      expect(r.acts()).toEqual([]);
      expect(r.rows[1]).toMatchObject({ outcome: "refused" });
      onlyOpened(r);
    });

    it("opens a site, never a file, when a site-like name looks past a protected app", async () => {
      const r = behindProtected([`${B}/docs.rs`]);
      r.typed("open docs.rs");
      await vi.waitFor(() => expect(r.rows).toHaveLength(1));
      expect(r.acts()).toEqual([{ verb: "visit", url: "https://docs.rs/", app: null }]);
      expect(r.server.turn).not.toHaveBeenCalled();
    });

    it("never plans or opens in a window brought from behind a protected app (invariant table)", async () => {
      // Every request the file grammar or its look touches, with 1Password in front and VS Code
      // behind it. Only words that settle on this Mac as a site visit look past 1Password; all
      // else is refused as the look there is, before any planner turn or open.
      const table: readonly (readonly [text: string, visit: string | null])[] = [
        ["open main.py", null],
        ["open main dot py", null],
        ["open the main file", null],
        ["open the entry file of this project", null],
        ["show me main.py", null],
        ["jump to main.py", null],
        ["open app.py in Cursor", null],
        ["open utils.py in Cursor", null],
        ["open main.py in my code editor", null],
        ["open the main file in my code editor", null],
        // A generic editor, and two editors installed: still an editor, never a site.
        ["open utils.py in the editor", null],
        ["open utils.py in the code editor", null],
        ["open utils.py in my code editor", null],
        ["open utils dot py in the editor", null],
        ["open utils.py in Code", null],
        // A browser the site grammar does not visit by itself is the planner's: refused here.
        ["open docs.rs in Vivaldi", null],
        ["open docs.rs in the browser", null],
        ["show me docs.rs", null],
        ["open docs.rs in my browser", null],
        // Any other app the words name, known or not.
        ["open utils.py in Slack", null],
        ["open docs.rs in Terminal", null],
        ["open docs.rs in Finder", null],
        ["open docs.rs in Foobar", null],
        // A second step is the planner's, which never looks past a protected app.
        ["open main.py in Cursor and run it", null],
        ["open the main file in Cursor and save", null],
        ["open docs.rs in Chrome and search", null],
        // Settled on this Mac as a site visit: the one look past 1Password a site always had.
        ["open docs.rs", "https://docs.rs/"],
        ["open docs.rs in Chrome", "https://docs.rs/"],
      ];
      for (const [text, visit] of table) {
        const r = behindProtected([`${B}/main.py`, `${B}/utils.py`, `${B}/docs.rs`]);
        r.typed(text);
        await vi.waitFor(() => expect(r.rows).toHaveLength(1));
        const pulled = r.sent.some((body) => body.op === "observe" && body.yield === "any");
        // The invariant: a look that brought an app forward is never followed by a planner turn
        // or by anything opened but a site or an app.
        if (pulled) {
          expect(r.server.turn, text).not.toHaveBeenCalled();
          expect(
            r.acts().every((command) => command.verb === "visit" || command.verb === "open"),
            text,
          ).toBe(true);
        }
        expect(
          r.acts().some((command) => command.verb === "openFile" || command.verb === "openFolder"),
          text,
        ).toBe(false);
        if (visit) {
          expect(r.acts(), text).toMatchObject([{ verb: "visit", url: visit }]);
          expect(r.server.turn, text).not.toHaveBeenCalled();
        } else {
          expect(pulled, text).toBe(false);
          expect(r.says(), text).toEqual([WITHHELD_TEXT.denied_app]);
          expect(r.acts(), text).toEqual([]);
          expect(r.server.turn, text).not.toHaveBeenCalled();
          expect(r.rows[0], text).toMatchObject({ outcome: "refused", withheld: "denied_app" });
        }
      }
    });

    it("refuses launch words that are no site visit behind a protected app, with one look", async () => {
      // The launch grammar takes these; the site grammar does not. With 1Password in front each
      // is refused at the first look, with or without the helper's app index.
      const phrases = [
        "open up utils.py",
        "open the utils.py",
        "open my utils.py",
        "open our utils.py",
        "open up docs.rs",
        "open the docs.rs",
        "open my docs.rs",
        "open foo-.py",
        "switch to utils.py",
        "switch to docs.rs",
        "bring up foo-.py",
        "bring up the docs.rs",
      ];
      for (const capabilities of [
        [...ALL, "files", "openContext"],
        [...ALL, "files"],
      ] as const) {
        for (const text of phrases) {
          const label = `${text} (${capabilities.includes("openContext") ? "with" : "without"} openContext)`;
          const r = behindProtected(
            [`${B}/utils.py`, `${B}/docs.rs`, `${B}/foo-.py`],
            () => true,
            capabilities,
          );
          r.typed(text);
          await vi.waitFor(() => expect(r.rows).toHaveLength(1));
          expect(r.says(), label).toEqual([WITHHELD_TEXT.denied_app]);
          expect(r.rows[0], label).toMatchObject({ outcome: "refused", withheld: "denied_app" });
          const looks = r.sent.filter((body) => body.op === "observe");
          expect(
            looks.some((body) => body.yield === "any"),
            label,
          ).toBe(false);
          expect(looks, label).toHaveLength(1);
          expect(r.server.turn, label).not.toHaveBeenCalled();
          expect(r.acts(), label).toEqual([]);
        }
      }
    });

    it("opens the named release page without changing the destination of a plain GitHub request", async () => {
      for (const [text, url] of [
        [
          "Open Persi releases on GitHub in a new tab.",
          "https://github.com/anton-abyzov/persi/releases",
        ],
        [
          "Open github.com/anton-abyzov/persi/releases in a new tab.",
          "https://github.com/anton-abyzov/persi/releases",
        ],
        ["Open github.com in a new tab.", "https://github.com/"],
      ] as const) {
        const r = fileRig([]);
        r.typed(text);
        await vi.waitFor(() => expect(r.rows).toHaveLength(1));
        expect(r.acts(), text).toMatchObject([{ verb: "visit", url }]);
        expect(r.server.turn).not.toHaveBeenCalled();
      }
    });

    it("visits a site in a new tab with an editor in front, never an app called a new tab", async () => {
      for (const text of [
        "open docs.rs in a new tab",
        "open docs.rs in a tab",
        "open docs.rs in a new Chrome tab",
      ]) {
        const r = fileRig([`${B}/docs.rs`]);
        r.typed(text);
        await vi.waitFor(() => expect(r.rows).toHaveLength(1));
        expect(r.acts(), text).toMatchObject([{ verb: "visit", url: "https://docs.rs/" }]);
        expect(
          r.says().some((line) => /couldn't find an app/i.test(line)),
          text,
        ).toBe(false);
        expect(r.server.turn, text).not.toHaveBeenCalled();
      }
    });

    it("opens a file in an editor with a five-word name on this Mac", async () => {
      const r = fileRig([`${B}/main.py`]);
      r.typed("open main.py in Visual Studio Code - Insiders");
      // Settled on this Mac: the file opens in Insiders, the editor the words name.
      await vi.waitFor(() => expect(r.acts()).toHaveLength(1));
      expect(r.server.turn).not.toHaveBeenCalled();
      expect(r.acts()).toEqual([
        { verb: "openFile", path: `${B}/main.py`, app: "com.microsoft.VSCodeInsiders" },
      ]);
    });

    it("refuses a spoken file request behind a protected app as a typed one", async () => {
      for (const text of ["open utils.py in the editor", "open docs.rs in Vivaldi"]) {
        const r = behindProtected([`${B}/utils.py`, `${B}/docs.rs`]);
        r.loop.handle({ event: "final", utterance: 1, revision: 1, text });
        await vi.waitFor(() => {
          r.advance(100);
          expect(r.rows).toHaveLength(1);
        });
        expect(
          r.sent.some((body) => body.op === "observe" && body.yield === "any"),
          text,
        ).toBe(false);
        expect(r.says(), text).toEqual([WITHHELD_TEXT.denied_app]);
        expect(r.acts(), text).toEqual([]);
        expect(r.server.turn, text).not.toHaveBeenCalled();
      }
    });

    it("takes the editor or a code editor of two as an editor, never a site", async () => {
      const safari = () =>
        frameBody({ app: { name: "Safari", bundleId: "com.apple.Safari", pid: 7 } });
      for (const text of ["open utils.py in the editor", "open utils.py in my code editor"]) {
        const r = fileRig([`${B}/utils.py`], { answers: { observe: safari } });
        r.typed(text);
        await vi.waitFor(() => expect(r.rows).toHaveLength(1));
        expect(r.says(), text).toEqual(["I can't tell which project is in front."]);
        onlyOpened(r);
        expect(r.acts(), text).toEqual([]);
      }
      for (const text of ["open utils.py in the editor", "open main.py in my code editor"]) {
        const r = fileRig([`${B}/utils.py`, `${B}/main.py`]);
        r.typed(text);
        await vi.waitFor(() => expect(r.rows).toHaveLength(1));
        expect(r.acts(), text).toEqual([
          {
            verb: "openFile",
            path: `${B}/${text.includes("utils") ? "utils" : "main"}.py`,
            app: "com.microsoft.VSCode",
          },
        ]);
        onlyOpened(r);
      }
    });

    it("leaves a second step after the app to the planner, as before files", async () => {
      for (const text of [
        "open main.py in Cursor and run it",
        "open the main file in Cursor and save",
        "open docs.rs in Chrome and search",
      ]) {
        const r = fileRig([`${B}/main.py`, `${B}/docs.rs`]);
        r.typed(text);
        await vi.waitFor(() => expect(r.rows).toHaveLength(1));
        expect(
          r.acts().some((command) => command.verb === "openFile"),
          text,
        ).toBe(false);
        expect(
          r.says().some((line) => /couldn't find an app|which project/i.test(line)),
          text,
        ).toBe(false);
        expect(r.server.turn, text).toHaveBeenCalled();
      }
    });

    it("passes a site that names a browser on, never to the editor in front", async () => {
      for (const [text, visit] of [
        ["open docs.rs in Chrome", true],
        ["open docs.rs in Vivaldi", false],
        ["open docs.rs in the browser", false],
      ] as const) {
        const r = fileRig([`${B}/docs.rs`], {
          answers: {
            apps: () => ({
              generation: 1,
              apps: [
                ...INDEX,
                { bundleId: "com.vivaldi.Vivaldi", names: ["Vivaldi"], running: true },
              ],
            }),
            observe: editor("main.py — Billing"),
          },
        });
        r.typed(text);
        await vi.waitFor(() => expect(r.rows).toHaveLength(1));
        expect(
          r.acts().some((command) => command.verb === "openFile"),
          text,
        ).toBe(false);
        // Chrome is in the site grammar; a browser it does not list is the planner's.
        if (visit)
          expect(r.acts(), text).toEqual([
            { verb: "visit", url: "https://docs.rs/", app: "Google Chrome" },
          ]);
        else expect(r.server.turn, text).toHaveBeenCalled();
      }
    });

    it("still looks past Persi's own window for a file", async () => {
      const front = editor("main.py — Billing");
      const r = fileRig([`${B}/main.py`], {
        answers: {
          observe: (body) =>
            body.op === "observe" && body.yield !== undefined
              ? { ...front(), yieldedFrom: "Persi" }
              : front(),
        },
      });
      r.typed("open main.py");
      await vi.waitFor(() => expect(r.rows).toHaveLength(1));
      expect(r.acts()).toEqual([
        { verb: "openFile", path: `${B}/main.py`, app: "com.microsoft.VSCode" },
      ]);
      onlyOpened(r);
    });

    it("settles spoken file requests on this Mac after pauses in growing words", async () => {
      for (const [text, app] of [
        ["open the entry file of this project", "com.microsoft.VSCode"],
        ["open the main file in Cursor", "com.todesktop.230313mzl4w4u92"],
        ["show me main.py", "com.microsoft.VSCode"],
        ["jump to main.py", "com.microsoft.VSCode"],
      ] as const) {
        // After the act, the editor it opened in is in front.
        let t = 30;
        let rig: ReturnType<typeof fileRig> | null = null;
        const r = (rig = fileRig([`${B}/main.py`], {
          answers: {
            observe: () =>
              frameBody({
                t: (t += 10),
                app: rig?.sent.some((body) => body.op === "act")
                  ? {
                      name: app === "com.microsoft.VSCode" ? "Code" : "Cursor",
                      bundleId: app,
                      pid: 99,
                    }
                  : { name: "Code", bundleId: "com.microsoft.VSCode", pid: 99 },
                window: { id: 3, title: "main.py — Billing" },
              }),
          },
        }));
        const words = text.split(" ");
        for (let n = 1; n <= words.length; n++) {
          r.loop.handle({
            event: "partial",
            utterance: 1,
            text: words.slice(0, n).join(" "),
            revision: n,
          });
          r.advance(400);
          await flush();
        }
        r.loop.handle({ event: "final", utterance: 1, text, revision: words.length + 1 });
        await vi.waitFor(() => {
          r.advance(100);
          expect(r.rows).toHaveLength(1);
        });
        expect(r.acts(), text).toEqual([{ verb: "openFile", path: `${B}/main.py`, app }]);
        onlyOpened(r);
        expect(r.rows[0], text).toMatchObject({ source: "voice", outcome: "done" });
      }
    });

    it("says why the helper refused a file and ends refused", async () => {
      for (const reason of [
        "file_not_found",
        "not_file",
        "no_editor",
        "terminal",
        "denied_app",
      ] as const) {
        const r = fileRig([`${B}/main.py`], {
          answers: {
            observe: editor("main.py — Billing"),
            act: () => ({ outcome: "refused", t: 20, reason }),
          },
        });
        r.typed("open main.py");
        await vi.waitFor(() => expect(r.rows).toHaveLength(1));
        expect(r.says(), reason).toEqual([
          reason === "denied_app" ? deniedText() : notDoneText(reason),
        ]);
        expect(r.rows[0], reason).toMatchObject({ outcome: "refused" });
        onlyOpened(r);
      }
    });

    it("keeps a site that ends like a file a site when no editor is in front", async () => {
      const r = fileRig([], { answers: { observe: () => frameBody() } });
      r.typed("open docs.rs");
      await vi.waitFor(() => expect(r.rows).toHaveLength(1));
      expect(r.acts()).toEqual([{ verb: "visit", url: "https://docs.rs/", app: null }]);
    });
  });

  it("keeps today's exact-name lookup for a helper without the index", async () => {
    const r = loopRig("act", { installedApp: async (name) => name === "Notes" });
    r.typed("open Notes");
    await vi.waitFor(() => expect(r.rows).toHaveLength(1));
    expect(r.sent.find((body) => body.op === "act")).toMatchObject({
      command: { verb: "open", name: "Notes" },
    });
    expect(r.count("apps")).toBe(0);
  });

  describe("follow-ups after an open", () => {
    const VSCODE = { name: "Visual Studio Code", bundleId: "com.microsoft.VSCode", pid: 99 };
    const SLACK = { name: "Slack", bundleId: "com.tinyspeck.slackmacgap", pid: 98 };
    const SAFARI = { name: "Safari", bundleId: "com.apple.Safari", pid: 7 };
    const PYTHON = { id: 11, title: "main.py \u2014 Python Test \u2014 Visual Studio Code" };
    const OTHER = { id: 12, title: "notes.md \u2014 Other Project \u2014 Visual Studio Code" };
    type Screen = { app: typeof VSCODE; window: { id: number; title: string } | null };

    /** A Mac whose front window follows each open; `screen` is what the person has in front. */
    function followRig(
      options: {
        proveOpen?: boolean;
        apps?: readonly (typeof INDEX)[number][];
        capabilities?: readonly LiveAgentCapability[];
      } = {},
    ) {
      let now = () => 0;
      const record = new RecentTargets(() => now());
      let t = 40;
      const state: {
        screen: Screen;
        persiFront?: boolean;
        /** The window the editor shows when it comes forward. */
        editorWindow?: Screen["window"];
        /** Same-owner windows on this display, when the helper says. */
        visibleWindows?: readonly number[];
        /** The front app's focused window is on another display. */
        otherDisplay?: boolean;
        /** A protected app is in front: only a look that may yield past it brings `screen` forward. */
        protectedFront?: string;
      } = {
        screen: { app: SAFARI, window: { id: 5, title: "Start Page" } },
      };
      const observes: HelperRequestBody[] = [];
      // With Persi's panel in front, a look that may yield brings the app used last forward.
      const look = (body?: HelperRequestBody) => {
        if (body?.op === "observe") observes.push(body);
        return frameBody({
          t: ++t,
          obs: `obs-${t}`,
          app: state.screen.app,
          window: state.screen.window,
          ...(state.visibleWindows ? { visibleWindows: state.visibleWindows } : {}),
          ...(state.otherDisplay ? { focusOnOtherDisplay: true } : {}),
          ...(state.persiFront && body?.op === "observe" && body.yield
            ? { yieldedFrom: "Persi" }
            : {}),
        });
      };
      const r = openRig({
        capabilities: options.capabilities ?? quickOpen,
        followUp: record,
        answers: {
          ...(options.apps ? { apps: () => ({ generation: 1, apps: options.apps }) } : {}),
          observe: (body) => {
            const past = state.protectedFront;
            if (past === undefined || body.op !== "observe") return look(body);
            if (body.yield !== "any") return { withheld: "denied_app" };
            delete state.protectedFront;
            return { ...look(body), yieldedFrom: past };
          },
          facts: () => {
            const { frame: _f, elements: _e, controlsComplete: _c, ...facts } = look();
            return facts;
          },
          act: (body) => {
            if (body.op !== "act" || body.command.verb !== "open")
              return { outcome: "done", t: 20 };
            const app =
              body.command.name === VSCODE.bundleId
                ? VSCODE
                : body.command.name === SAFARI.bundleId
                  ? SAFARI
                  : SLACK;
            state.screen = {
              app,
              window:
                app === VSCODE
                  ? state.editorWindow === undefined
                    ? PYTHON
                    : state.editorWindow
                  : app === SAFARI
                    ? { id: 5, title: "Start Page" }
                    : null,
            };
            return {
              outcome: "done",
              t: 20,
              ...(options.proveOpen === false
                ? {}
                : { opened: { pid: app.pid, bundleId: app.bundleId } }),
            };
          },
        },
        turns: [stream('say "Opening Chapter 3."\ndone\n')],
      });
      now = () => r.clock.now;
      const openEditor = async () => {
        r.typed("Open Visual Studio Code");
        await flush();
        r.advance(7_000);
        await vi.waitFor(() => expect(r.rows).toHaveLength(1));
      };
      return { ...r, record, state, observes, openEditor };
    }

    it.each(["no quick open", "a takeover"])(
      "continues a follow-up with %s, from a look with the controls",
      async (kind) => {
        const r = followRig(kind === "no quick open" ? { capabilities: ALL } : {});
        await r.openEditor();
        expect(r.record.latest()?.target).toMatchObject({ workspace: "Python Test" });
        r.observes.splice(0);
        r.typed("Open Chapter 3");
        if (kind === "a takeover") {
          // The person takes the mouse before the first look; the request resumes when idle.
          r.loop.handle({ event: "takeover" });
          await flush();
          r.loop.handle({ event: "idle" });
        }
        await vi.waitFor(() => expect(r.turnRequests).toHaveLength(1));
        expect(r.turnRequests[0]).toMatchObject({
          task: "Open Chapter 3",
          followUp: { app: "Visual Studio Code", workspace: "Python Test", source: "focus" },
        });
        expect(r.says().join(" ")).not.toMatch(/couldn't find/);
        // The look the follow-up acts on has the controls and never looks past a protected app.
        const acted = r.observes.at(-1);
        expect(acted).toMatchObject({ op: "observe", elements: true });
        expect(r.observes.some((body) => body.op === "observe" && body.yield === "any")).toBe(
          kind === "no quick open",
        );
        expect(acted?.op === "observe" ? acted.yield : undefined).not.toBe("any");
        r.loop.close();
      },
    );

    it("never runs in the editor when it has no window on this display", async () => {
      const r = followRig();
      // A cold launch proved the editor before its window showed: app only.
      r.record.confirm(followUpTarget(VSCODE, null));
      r.typed("Open Chapter 3");
      await vi.waitFor(() => expect(r.says()).toEqual(["In Safari or in Visual Studio Code?"]));
      // The editor comes forward with no window here: its windows are on another display.
      r.state.editorWindow = null;
      r.state.visibleWindows = [];
      r.typed("Visual Studio Code");
      await vi.waitFor(() =>
        expect(r.says().at(-1)).toBe(
          "Which Visual Studio Code window? Bring it to the front, then say it again.",
        ),
      );
      expect(r.turnRequests).toHaveLength(0);
      r.loop.close();
    });

    it("never runs in an editor window whose focus is on another display", async () => {
      const r = followRig();
      await r.openEditor();
      // The person's editor is in front, but its focused window is on the other display.
      r.state.otherDisplay = true;
      r.typed("Open Chapter 3");
      await vi.waitFor(() =>
        expect(r.says().at(-1)).toBe(
          "Bring the Python Test window to the front, then say it again.",
        ),
      );
      expect(r.turnRequests).toHaveLength(0);
      // The editor brought back after a question shows its window on the other display too.
      r.state.otherDisplay = false;
      r.state.screen = { app: SAFARI, window: { id: 5, title: "Start Page" } };
      r.typed("Open Chapter 3");
      await vi.waitFor(() => expect(r.says().at(-1)).toBe("In Safari or in Python Test?"));
      r.state.otherDisplay = true;
      r.typed("Python Test");
      await vi.waitFor(() => expect(r.says()).toHaveLength(3));
      expect(r.says().at(-1)).toBe("Bring the Python Test window to the front, then say it again.");
      expect(r.turnRequests).toHaveLength(0);
      r.loop.close();
    });

    it("never follows up on a window the first look brought from behind Persi without the quick open", async () => {
      const r = followRig({ capabilities: ALL });
      await r.openEditor();
      // The helper brings the editor window that opened forward from behind Persi's panel. That
      // look may also look past a protected app, so it never leads to a follow-up.
      r.state.screen = { app: VSCODE, window: PYTHON };
      r.state.persiFront = true;
      r.typed("Open Chapter 3");
      await vi.waitFor(() => expect(r.says()).toHaveLength(1));
      expect(r.says()[0]).toMatch(/couldn't find/);
      expect(r.turnRequests).toHaveLength(0);
      r.loop.close();
    });

    it("dates a recent window from when it opened, not from the question", async () => {
      const r = followRig();
      await r.openEditor();
      r.advance(60_000);
      r.state.screen = { app: SAFARI, window: { id: 5, title: "Start Page" } };
      r.typed("Open Chapter 3");
      await vi.waitFor(() => expect(r.says()).toEqual(["In Safari or in Python Test?"]));
      r.advance(30_000);
      r.typed("Python Test");
      await vi.waitFor(() => expect(r.turnRequests).toHaveLength(1));
      expect(r.turnRequests[0]?.followUp?.agoS).toBeGreaterThanOrEqual(85);
      r.loop.close();
    });

    it.each([
      ["the quick open", quickOpen],
      ["no quick open", ALL],
    ] as const)(
      "never follows up past a protected app in front, with %s",
      async (_, capabilities) => {
        const r = followRig({ capabilities });
        await r.openEditor();
        // The editor window that opened is behind the protected app the person is in.
        r.state.protectedFront = "1Password";
        r.typed("Open Chapter 3");
        await vi.waitFor(() => expect(r.says()).toHaveLength(1));
        expect(r.turnRequests).toHaveLength(0);
        expect(r.acts()).toHaveLength(1);
        r.loop.close();
      },
    );

    it.each([true, false])(
      "never offers or uses a terminal in front (the person's pick: %s)",
      async (chosen) => {
        const r = followRig();
        await r.openEditor();
        r.state.screen = {
          app: { name: "Terminal", bundleId: "com.apple.Terminal", pid: 9 },
          window: { id: 8, title: "zsh" },
        };
        r.state.persiFront = !chosen;
        r.typed("Open Chapter 3");
        await vi.waitFor(() => expect(r.says()).toHaveLength(1));
        expect(r.says()[0]).not.toMatch(/Terminal|Python Test/);
        expect(r.turnRequests).toHaveLength(0);
        expect(r.acts()).toHaveLength(1);
        r.loop.close();
      },
    );

    it("tells the planner the window is the person's when it brings back the one they named", async () => {
      const r = followRig();
      await r.openEditor();
      r.state.screen = { app: SAFARI, window: { id: 5, title: "Start Page" } };
      r.typed("Open Chapter 3");
      await vi.waitFor(() => expect(r.says()).toEqual(["In Safari or in Python Test?"]));
      // The person went back to the editor, then named the window that was in front.
      r.state.screen = { app: VSCODE, window: PYTHON };
      r.typed("Safari");
      await vi.waitFor(() => expect(r.turnRequests).toHaveLength(1));
      expect(r.acts().at(-1)).toEqual({ verb: "open", name: SAFARI.bundleId });
      expect(r.turnRequests[0]).toMatchObject({
        app: { name: "Safari" },
        followUp: { app: "Safari", source: "focus" },
      });
      r.loop.close();
    });

    it.each(["typed", "voice"])(
      "continues a %s follow-up in the editor that opened, across a microphone stop",
      async (source) => {
        const r = followRig();
        await r.openEditor();
        expect(r.acts()).toEqual([{ verb: "open", name: VSCODE.bundleId }]);
        expect(r.record.latest()?.target).toMatchObject({ windowId: 11, workspace: "Python Test" });
        r.loop.handle({ event: "mute", on: true });
        r.loop.handle({ event: "mute", on: false });
        if (source === "typed") r.typed("Open Chapter 3");
        else r.loop.handle({ event: "final", utterance: 1, revision: 1, text: "Open Chapter 3" });
        await vi.waitFor(() => expect(r.turnRequests).toHaveLength(1));
        expect(r.turnRequests[0]).toMatchObject({
          task: "Open Chapter 3",
          followUp: { app: "Visual Studio Code", workspace: "Python Test", source: "focus" },
        });
        expect(r.says().join(" ")).not.toMatch(/couldn't find/);
        // Nothing of the record reaches the log.
        expect(JSON.stringify([r.rows, r.actRows])).not.toMatch(/Python Test|Chapter|VSCode/);
        r.loop.close();
      },
    );

    it.each(["typed", "voice"])(
      "asks when another window came forward, then runs only in the one picked (%s answer)",
      async (source) => {
        const r = followRig();
        await r.openEditor();
        r.state.screen = { app: SAFARI, window: { id: 5, title: "Start Page" } };
        r.typed("Open Chapter 3");
        await vi.waitFor(() => expect(r.says()).toEqual(["In Safari or in Python Test?"]));
        expect(r.turnRequests).toHaveLength(0);
        expect(r.acts()).toHaveLength(1);
        const answer = "in Visual Studio Code";
        if (source === "typed") r.typed(answer);
        else {
          // The answer is settled on its final words; no plan on partial speech acts in Safari.
          r.loop.handle({ event: "partial", utterance: 1, revision: 1, text: answer });
          r.advance(400);
          await flush();
          expect(r.turnRequests).toHaveLength(0);
          r.loop.handle({ event: "final", utterance: 1, revision: 2, text: answer });
        }
        await vi.waitFor(() => expect(r.turnRequests).toHaveLength(1));
        // The editor came back by bundle id, through the gate, before the planner saw it.
        expect(r.acts()).toEqual([
          { verb: "open", name: VSCODE.bundleId },
          { verb: "open", name: VSCODE.bundleId },
        ]);
        expect(r.turnRequests[0]).toMatchObject({
          task: "Open Chapter 3",
          app: { name: "Visual Studio Code" },
          followUp: { workspace: "Python Test", source: "recent" },
        });
        r.loop.close();
      },
    );

    it("never acts in another workspace of the same editor", async () => {
      const r = followRig();
      await r.openEditor();
      r.state.screen = { app: VSCODE, window: OTHER };
      r.typed("Open Chapter 3");
      await vi.waitFor(() => expect(r.says()).toEqual(["In Other Project or in Python Test?"]));
      r.typed("Python Test");
      await vi.waitFor(() =>
        expect(r.says().at(-1)).toBe(
          "Bring the Python Test window to the front, then say it again.",
        ),
      );
      expect(r.acts()).toHaveLength(1);
      expect(r.turnRequests).toHaveLength(0);
      r.loop.close();
    });

    it("never reads a known app that is not installed as a follow-up", async () => {
      const r = followRig();
      await r.openEditor();
      r.typed("Open Photoshop");
      await vi.waitFor(() => expect(r.rows).toHaveLength(2));
      expect(r.turnRequests).toHaveLength(0);
      expect(r.acts()).toHaveLength(1);
      r.loop.close();
    });

    it("takes a new request after the question as new, not as the answer", async () => {
      const r = followRig();
      await r.openEditor();
      r.state.screen = { app: SAFARI, window: { id: 5, title: "Start Page" } };
      r.typed("Open Chapter 3");
      await vi.waitFor(() => expect(r.says()).toEqual(["In Safari or in Python Test?"]));
      r.typed("Open Notes in Safari");
      await vi.waitFor(() => expect(r.rows).toHaveLength(3));
      // "Open Chapter 3" never ran: no plan for it, and nothing opened for it.
      expect(r.turnRequests.map((turn) => turn.task)).not.toContain("Open Chapter 3");
      expect(r.turnRequests.some((turn) => turn.followUp !== undefined)).toBe(false);
      // The question and its answer leave no window or request names in the log.
      expect(JSON.stringify([r.rows, r.actRows])).not.toMatch(/Python Test|Chapter|Safari|Notes/);
      r.loop.close();
    });

    it("never runs in an editor window it cannot tell apart from the kept one", async () => {
      const r = followRig();
      // A cold launch proved the editor before its window showed: app only.
      r.record.confirm(followUpTarget(VSCODE, null));
      r.typed("Open Chapter 3");
      await vi.waitFor(() => expect(r.says()).toEqual(["In Safari or in Visual Studio Code?"]));
      r.typed("Visual Studio Code");
      // The editor comes forward, but nothing says its window is the kept one.
      await vi.waitFor(() =>
        expect(r.says().at(-1)).toBe(
          "Which Visual Studio Code window? Bring it to the front, then say it again.",
        ),
      );
      expect(r.acts()).toEqual([{ verb: "open", name: VSCODE.bundleId }]);
      expect(r.turnRequests).toHaveLength(0);
      r.loop.close();
    });

    it("never refreshes a kept target with a follow-up that did not succeed", async () => {
      const r = followRig();
      await r.openEditor();
      r.advance(5 * 60_000);
      // The plan says a line and does nothing: the request does not end as done.
      r.typed("Open Chapter 3");
      await vi.waitFor(() => expect(r.rows).toHaveLength(2));
      expect(r.rows[1]?.outcome).not.toBe("done");
      expect(r.record.size).toBe(2);
      // Only the open counts, so the target ages from the open, not from the failed follow-up.
      r.clock.now += 5 * 60_000 + 1;
      expect(r.record.latest()).toBeNull();
      r.loop.close();
    });

    it("lets a named app win over the follow-up", async () => {
      const r = followRig();
      await r.openEditor();
      r.state.screen = { app: SAFARI, window: { id: 5, title: "Start Page" } };
      r.typed("Open Slack");
      await vi.waitFor(() => expect(r.rows).toHaveLength(2));
      expect(r.acts().at(-1)).toEqual({ verb: "open", name: SLACK.bundleId });
      expect(r.says()).toEqual([]);
      r.loop.close();
    });

    it("remembers the editor Anton's words open on a loose name match", async () => {
      const r = followRig({
        apps: INDEX.filter((app) => app.bundleId !== "com.microsoft.VSCodeInsiders"),
      });
      r.typed("Open Visual Studio");
      await vi.waitFor(() => expect(r.rows).toHaveLength(1));
      expect(r.acts()).toEqual([{ verb: "open", name: VSCODE.bundleId }]);
      expect(r.record.latest()?.target).toMatchObject({ windowId: 11, workspace: "Python Test" });
      r.loop.close();
    });

    it.each([
      ["the editor", VSCODE, PYTHON, null],
      ["another app", SAFARI, { id: 5, title: "Start Page" }, "In Safari or in Python Test?"],
    ] as const)("typed in Persi's panel with %s used last", async (_, app, window, question) => {
      const r = followRig();
      await r.openEditor();
      r.state.screen = { app, window };
      r.state.persiFront = true;
      r.typed("Open Chapter 3");
      if (question === null) {
        await vi.waitFor(() => expect(r.turnRequests).toHaveLength(1));
        expect(r.turnRequests[0]).toMatchObject({
          yielded: true,
          followUp: { workspace: "Python Test", source: "recent" },
        });
      } else {
        // The app used last counts as the person's: nothing is switched without an answer.
        await vi.waitFor(() => expect(r.says()).toEqual([question]));
        expect(r.turnRequests).toHaveLength(0);
        expect(r.acts()).toHaveLength(1);
      }
      r.loop.close();
    });

    it.each(["failed", "expired", "forgotten"] as const)(
      "keeps no target after an open that %s",
      async (kind) => {
        const r = followRig({ proveOpen: kind !== "failed" });
        await r.openEditor();
        expect(r.rows[0]?.outcome).toBe(kind === "failed" ? "unverified" : "done");
        if (kind === "expired") r.advance(LIVE_AGENT_FOLLOW_UP_TTL_MS + 1);
        if (kind === "forgotten") {
          r.typed("Start over");
          await vi.waitFor(() => expect(r.rows).toHaveLength(2));
        }
        r.state.screen = { app: SAFARI, window: { id: 5, title: "Start Page" } };
        r.typed("Open Chapter 3");
        await vi.waitFor(() =>
          expect(r.says().at(-1)).toBe("I couldn't find an app called Chapter 3 on this Mac."),
        );
        expect(r.turnRequests).toHaveLength(0);
        r.loop.close();
      },
    );
  });
});

describe("concurrent requests and sampled Guide", () => {
  it.each(["typed", "voice"])(
    "starts Chess while the reviewed presentation is still working (%s)",
    async (source) => {
      const pill = Promise.withResolvers<object>();
      const r = loopRig("act", {
        answers: { handoff: () => pill.promise },
        turns: [stream('say "Which side?"\ndone\n')],
        server: (base) => ({
          ...base,
          handoff: vi.fn(async () => ({ ok: true, value: { state: "working" } }) as const),
        }),
      });
      const text = "Swarm it, play chess while you create a slide about gravity";
      if (source === "typed") r.typed(text);
      else r.loop.handle({ event: "final", utterance: 1, revision: 2, text });
      await flush();
      expect(r.sent.find((x) => x.op === "handoff")).toMatchObject({
        text: "create a slide about gravity",
      });
      expect(r.turnRequests).toHaveLength(0);
      pill.resolve({ answer: "send", text: "Draft a slide about gravity as a file" });
      await flush();
      expect(r.server.handoff).toHaveBeenCalledWith(
        expect.objectContaining({ text: "Draft a slide about gravity as a file" }),
      );
      expect(r.turnRequests[0]).toMatchObject({
        task: "play chess",
        transcripts: ["play chess"],
        boost: true,
      });
      expect(r.server.handoffStatus).not.toHaveBeenCalled();
    },
  );
  it.each(["cancel", "takeover"])("does not launch either half after %s", async (action) => {
    const pill = Promise.withResolvers<object>();
    const r = loopRig("act", { answers: { handoff: () => pill.promise } });
    r.typed("Prepare a presentation while you play chess");
    await flush();
    expect(r.count("handoff")).toBe(1);
    if (action === "takeover") r.loop.handle({ event: "takeover" });
    pill.resolve({
      answer: action === "cancel" ? "cancel" : "send",
      text: "create a presentation",
    });
    await flush();
    expect(r.server.handoff).not.toHaveBeenCalled();
    expect(r.turnRequests).toHaveLength(0);
  });
  const planGrants = () => ({
    grant: { ...grant, mode: "guide" as const, provider: "codex-plan" as const },
    check: async () => true,
  });
  it("does not start repeated paid calls", async () => {
    const r = loopRig("guide");
    r.typed("Watch Photo Booth");
    await flush();
    expect(r.count("observe")).toBe(0);
    expect(r.turnRequests).toHaveLength(0);
  });
  const booth = (n: number) =>
    frameBody({
      app: { name: "Photo Booth", bundleId: "com.apple.PhotoBooth", pid: 8 },
      window: { id: 31, title: "Preview" },
      t: 10 + n,
      frame: { width: 1280, height: 800, jpeg: n < 3 ? "AAAA" : "BBBB" },
    });
  it.each([1, 2])(
    "stops before sending off-display sample %i even if pixels match",
    async (offDisplay) => {
      let samples = 0;
      const r = loopRig("guide", {
        grants: planGrants,
        answers: {
          observe: () => ({ ...booth(1), focusOnOtherDisplay: ++samples === offDisplay }),
        },
        turns: [stream("done\n")],
      });
      r.typed("Hey Persi, watch Photo Booth");
      await flush();
      r.advance(1000);
      await flush();
      expect(r.sent.filter((body) => body.op === "observe").map((body) => body.yield)).toEqual(
        offDisplay === 1 ? ["persi"] : ["persi", undefined],
      );
      expect(r.turnRequests).toHaveLength(offDisplay - 1);
      expect(r.rows[0]?.outcome).toBe("asked");
    },
  );
  it("handles wake words without adding them to a reviewed message", () => {
    expect(parallelRequest("Hey Jarvis, please play chess while you draft a report")).toEqual({
      foreground: "play chess",
      background: "draft a report",
    });
    expect(pendingWatch("Hey Persi, monitor")).toBe(true);
    expect(watchPhotoBooth("Hey Jarvis, please watch Photo Boost")).toBe(true);
  });
  it.each(["dont start", "dont", "start?"])(
    "does not dispatch ambiguous speech ending in %s",
    (tail) => {
      expect(parallelRequest("Play chess while you draft a report and " + tail)).toBeNull();
      const words = "Watch Photo Booth and " + tail;
      expect(watchPhotoBooth(words)).toBe(false);
      expect(pendingWatch(words)).toBe(false);
    },
  );
  it("skips duplicate screens, filters actions and stops before sending another app", async () => {
    let n = 0;
    const r = loopRig("guide", {
      grants: planGrants,
      answers: { observe: () => (++n < 4 ? booth(n) : frameBody()) },
      turns: [
        stream('say "Move left."\nclick 10 20\ndone\n'),
        stream('ask persi "Send it"\nsay "Move left."\ndone\n'),
      ],
    });
    r.typed("Watch Photo Boost and guide me");
    await flush();
    expect(r.turnRequests).toHaveLength(1);
    for (const count of [1, 2, 2]) {
      r.advance(1000);
      await flush();
      expect(r.turnRequests).toHaveLength(count);
    }
    expect(r.turnRequests.map((t) => t.frame.jpeg)).toEqual(["AAAA", "BBBB"]);
    expect(r.count("act") + r.count("handoff")).toBe(0);
    expect(r.sent.filter((x) => x.op === "say" && x.text === "Move left.")).toHaveLength(1);
    expect(r.rows[0]?.outcome).toBe("asked");
  });
  it("never sends a mismatched first screen", async () => {
    const r = loopRig("guide", { grants: planGrants });
    r.typed("Monitor Photo Booth");
    await flush();
    expect(r.turnRequests).toHaveLength(0);
    expect(r.rows[0]?.outcome).toBe("asked");
  });

  it("does not collect another frame after closing", async () => {
    const r = loopRig("guide", {
      grants: planGrants,
      answers: { observe: () => booth(1) },
      turns: [stream("done\n")],
    });
    r.typed("Watch Photo Booth");
    await flush();
    r.loop.close();
    r.advance(1000);
    await flush();
    expect(r.count("observe")).toBe(1);
    expect(r.turnRequests).toHaveLength(1);
  });
  it("accepts a trailing concurrency cue and stops on a failed submission", async () => {
    const r = loopRig("act", {
      answers: { handoff: () => ({ answer: "send", text: "create slides" }) },
    });
    r.typed("Play chess and create slides simultaneously.");
    await flush();
    expect(r.server.handoff).toHaveBeenCalledTimes(1);
    expect(r.turnRequests).toHaveLength(0);
  });
});

describe("OpenAI speech in the turn loop", () => {
  const spoken = (r: ReturnType<typeof loopRig>) =>
    r.sent.flatMap((body) => (body.op === "say" ? [body.text] : []));
  const fallback = { event: "speechFallback", from: "openai-realtime", reason: "timeout" } as const;

  it("asks this Mac's service for a speech secret with the owner proof, no body, and reads only the fixed shape", async () => {
    const calls: { url: string; init: RequestInit | undefined }[] = [];
    const answer = (status: number, body: unknown) =>
      new LiveAgentServer({
        place: async () => ({ httpBaseUrl: new URL("http://127.0.0.1:3773"), proof: "test-proof" }),
        token: async () => "test-token",
        fetch: async (url, init) => {
          calls.push({ url: String(url), init });
          return new Response(JSON.stringify(body), {
            status,
            headers: { "content-type": "application/json" },
          });
        },
      }).speechSecret();
    const value = {
      secret: "ek_test_SYNTHETIC",
      expiresAtMs: 1_900_000_000_000,
      model: "gpt-live-transcribe",
    };
    expect(await answer(200, value)).toEqual({ ok: true, value });
    expect(calls[0]!.url).toBe("http://127.0.0.1:3773/api/desktop/live-agent/speech-secret");
    expect(calls[0]!.init).toMatchObject({
      method: "POST",
      redirect: "error",
      credentials: "omit",
    });
    expect(calls[0]!.init?.body).toBeUndefined();
    expect(calls[0]!.init?.headers).toMatchObject({ authorization: "Bearer test-token" });
    expect(await answer(409, { error: "no_speech_key" })).toEqual({
      ok: false,
      error: "no_speech_key",
    });
    expect(await answer(200, { ...value, secret: "has space" })).toEqual({
      ok: false,
      error: "unavailable",
    });
    expect(await answer(200, { ...value, extra: 1 })).toEqual({ ok: false, error: "unavailable" });
  });

  it("runs exactly the same request for a final with the new optional keys as for one without", async () => {
    const run = async (extra: object) => {
      const r = loopRig("act", { turns: [stream("press #1\ndone\n")] });
      r.loop.handle({
        event: "final",
        utterance: 1,
        revision: 1,
        text: "show me what matters here",
        turnStartMsAgo: 1_500,
        firstSoundMsAgo: 1_200,
        audioEndMsAgo: 300,
        ...extra,
      });
      r.advance(400);
      await vi.waitFor(() => expect(r.rows).toHaveLength(1));
      r.loop.close();
      return r;
    };
    const plain = await run({});
    const cloud = await run({
      firstSentMsAgo: 1_100,
      firstPartialMsAgo: 900,
      speech: "openai-realtime",
    });
    // Act ids are random per act; everything else on the wire is the same.
    const wire = (r: ReturnType<typeof loopRig>) =>
      r.sent.map((body) => ("actId" in body ? { ...body, actId: "act" } : body));
    expect(cloud.sent.some((body) => body.op === "act")).toBe(true);
    expect(wire(cloud)).toEqual(wire(plain));
    expect(cloud.turnRequests).toEqual(plain.turnRequests);
    expect(cloud.states).toEqual(plain.states);
    expect(cloud.labels).toEqual(plain.labels);
    const [row] = cloud.rows;
    // Numbers and the backend id only: offsets from the start of the turn, never words.
    expect(row?.speech).toBe("openai-realtime");
    expect(row?.voiceMs).toEqual({ ...plain.rows[0]!.voiceMs, firstSent: 400, firstPartial: 600 });
    expect(plain.rows[0]).not.toHaveProperty("speech");
    expect(plain.rows[0]!.voiceMs).not.toHaveProperty("firstSent");
    expect(row?.speechMs).toEqual({ firstSentToFinal: 1_100, firstPartialToFinal: 900 });
    expect(plain.rows[0]).not.toHaveProperty("speechMs");
    const { speech: _speech, speechMs: _speechMs, voiceMs: _voice, ...rest } = row!;
    const { voiceMs: _plainVoice, ...plainRest } = plain.rows[0]!;
    expect(rest).toEqual(plainRest);
    expect(JSON.stringify(cloud.rows)).not.toContain("matters");
  });

  it("shows the note on every fallen-back request, never aloud, with its own text for a missing key", async () => {
    const r = loopRig("act", { turns: [stream("done\n"), stream("done\n"), stream("done\n")] });
    const note = speechFallbackText("timeout");
    const final = (utterance: number, text: string) =>
      r.loop.handle({ event: "final", utterance, revision: 1, text, speech: "apple" });
    r.loop.handle(fallback);
    final(1, "show me what matters here");
    expect(r.labels[0]).toBe(note);
    r.advance(400);
    await vi.waitFor(() => expect(r.rows).toHaveLength(1));
    // The request ran as usual.
    expect(r.turnRequests).toHaveLength(1);
    // A few seconds later another request falls back: it says so too.
    r.advance(5_000);
    const before = r.shown.length;
    r.loop.handle(fallback);
    final(2, "show me the next thing");
    expect(r.shown[before]?.label).toBe(note);
    r.advance(400);
    await vi.waitFor(() => expect(r.rows).toHaveLength(2));
    r.advance(5_000);
    const third = r.shown.length;
    r.loop.handle({ ...fallback, reason: "no_key" });
    final(3, "show me one more thing");
    expect(r.shown[third]?.label).toBe(speechFallbackText("no_key"));
    r.advance(400);
    await vi.waitFor(() => expect(r.rows).toHaveLength(3));
    expect(speechFallbackText("no_key")).toBe(
      "OpenAI speech has no key. This request used speech recognition on this Mac.",
    );
    expect(speechFallbackText("expired")).toBe(note);
    // M3-03: without Speech Recognition the Mac did not hear it either, and the note never says so.
    expect(speechFallbackText("no_key", false)).toBe(
      "OpenAI speech has no key, and Speech Recognition is off. Nothing was run. Allow it or type.",
    );
    expect(speechFallbackText("timeout", false)).not.toMatch(/on this Mac/);
    expect(speechFallbackText("lost", false)).toBe(
      "OpenAI speech did not answer, and Speech Recognition is off. Nothing was run. Say it again.",
    );
    expect(speechFallbackText("lost")).toBe(
      "OpenAI speech did not answer. Nothing was run. Say it again.",
    );
    expect(speechUnavailableText("no_speech_key", false)).toBe(
      "To use OpenAI speech, add an OpenAI API key in Settings. Speech Recognition is off, so voice is off. Allow it or type.",
    );
    for (const text of spoken(r)) expect(text).not.toMatch(/OpenAI speech/);
    r.loop.close();
  });

  it("keeps the note on the pill for a few seconds after the request starts", async () => {
    const r = loopRig("act", { turns: [stream("done\n"), stream("done\n")] });
    const note = speechFallbackText("timeout");
    r.loop.handle(fallback);
    r.loop.handle({ event: "final", utterance: 1, revision: 1, text: "show me what matters" });
    r.advance(400);
    await vi.waitFor(() => expect(r.rows).toHaveLength(1));
    const from = r.shown[0]!.at;
    const inside = r.shown.filter((item) => item.at < from + SPEECH_NOTE_MS);
    // The request's own unlabeled states inside the window still carry the note.
    expect(inside.length).toBeGreaterThanOrEqual(2);
    for (const item of inside) expect(item.label).toBe(note);
    // After the window the note is gone.
    r.advance(SPEECH_NOTE_MS);
    const after = r.shown.length;
    r.typed("show me the next thing");
    r.advance(400);
    await vi.waitFor(() => expect(r.rows).toHaveLength(2));
    expect(r.shown.slice(after).length).toBeGreaterThan(0);
    for (const item of r.shown.slice(after)) expect(item.label).not.toBe(note);
    r.loop.close();
  });

  it("records the cloud speech moments and backend for a final without a turn start", async () => {
    const r = loopRig("act", { turns: [stream("done\n")] });
    r.loop.handle({
      event: "final",
      utterance: 1,
      revision: 1,
      text: "show me what matters here",
      firstSentMsAgo: 1_100,
      firstPartialMsAgo: 900,
      speech: "openai-realtime",
    });
    r.advance(400);
    await vi.waitFor(() => expect(r.rows).toHaveLength(1));
    const [row] = r.rows;
    expect(row?.speech).toBe("openai-realtime");
    expect(row?.speechMs).toEqual({ firstSentToFinal: 1_100, firstPartialToFinal: 900 });
    expect(row).not.toHaveProperty("voiceMs");
    expect(JSON.stringify(r.rows)).not.toContain("matters");
    r.loop.close();
  });

  it("still shows the note when the final starts no request", async () => {
    const r = loopRig("act");
    r.loop.handle({ event: "speaking", on: true });
    r.loop.handle(fallback);
    // Persi is speaking: the final is retired and runs nothing.
    r.loop.handle({ event: "final", utterance: 1, revision: 1, text: "show me what matters" });
    await flush();
    expect(r.turnRequests).toHaveLength(0);
    expect(r.labels).toEqual([speechFallbackText("timeout")]);
    expect(spoken(r)).toEqual([]);
    r.loop.close();
  });
});

describe("running tests in VS Code (1939)", () => {
  // Labels as the helper lists them for a scratch Python project in VS Code 1.151.0. Marks and
  // flags are indexes into TEST_LABEL_MARKS and TEST_LABEL_FLAGS.
  const [EDITOR, TABS, CRUMBS, RESULTS, TESTING_TAB, TESTING_VIEW] = [0, 1, 2, 3, 4, 5];
  const [ACTIVE, DIRTY, ROW, PASSED, FAILED] = [0, 1, 2, 3, 4];
  const QUEUED = 7;
  const item = (mark: number, role: string, name: string, flags: number[] = []) => ({
    mark,
    role,
    name,
    flags,
  });
  const PLACE = "TestAdd \u2039 test_calc.py \u2039 scratch-tests";
  const FAILURE = "test_calc.TestAdd.test_adds_two_numbers failed: <class 'AssertionError'> 5 != 6";
  const vscode = { name: "Code", bundleId: "com.microsoft.VSCode", pid: 4242 };
  const window = { id: 9, title: "test_calc.py \u2014 scratch-tests" };
  const editorFocus = {
    role: "AXTextArea",
    name: "The editor is not accessible at this time.",
    isTextField: true,
    isSecure: false,
  };
  const terminalFocus = {
    role: "AXTextField",
    name: "Terminal 1, zsh",
    isTextField: true,
    isSecure: false,
  };
  /** The editor of test_calc.py, and the activity bar's Testing icon unless `testing` is "". */
  const editor = (tab: number[] = [ACTIVE], testing = "Testing") => [
    ...(testing ? [item(TESTING_TAB, "AXGroup", testing)] : []),
    item(TABS, "AXRadioButton", "test_calc.py", tab),
    item(CRUMBS, "AXGroup", "/tmp/scratch-tests/test_calc.py"),
    item(CRUMBS, "AXGroup", "TestAdd (class)"),
    item(CRUMBS, "AXGroup", "test_adds_two_numbers (method)"),
    item(EDITOR, "AXTextArea", editorFocus.name),
  ];
  const testingView = (count: string) => [
    item(TESTING_VIEW, "AXStaticText", count),
    item(TESTING_VIEW, "AXRow", "scratch-tests", [ROW]),
  ];
  const run = (at: string, rows: ReturnType<typeof item>[], older = 0) => [
    item(RESULTS, "AXGroup", `Test run at 12/18/2026, ${at}`, [ROW]),
    item(RESULTS, "AXRow", "Running Tests for Workspace(s): /tmp/scratch-tests", [ROW]),
    ...rows,
    ...(older > 0 ? [item(RESULTS, "AXRow", `${older} older result`, [ROW])] : []),
  ];
  const passRow = [
    item(RESULTS, "AXRow", "test_adds_two_numbers", [ROW]),
    item(RESULTS, "AXGroup", "", [PASSED]),
    item(RESULTS, "AXStaticText", "test_adds_two_numbers"),
    item(RESULTS, "AXStaticText", PLACE),
  ];
  const failRow = [
    item(RESULTS, "AXRow", FAILURE, [ROW]),
    item(RESULTS, "AXGroup", "", [FAILED]),
    item(RESULTS, "AXStaticText", "test_adds_two_numbers"),
    item(RESULTS, "AXStaticText", `${FAILURE} @ ${PLACE}`),
  ];
  /** A row of Test Results for one test, by its state icon. */
  const testRow = (name: string, state: number, message = "") => [
    item(RESULTS, "AXRow", message || name, [ROW]),
    item(RESULTS, "AXGroup", "", [state]),
    item(RESULTS, "AXStaticText", name),
    item(RESULTS, "AXStaticText", message ? `${message} @ ${PLACE}` : PLACE),
  ];
  const labels = (
    items: ReturnType<typeof item>[],
    over: {
      focused?: typeof editorFocus;
      focusMark?: number;
      windowId?: number;
      complete?: boolean;
    } = {},
  ) => ({
    t: 1,
    app: vscode,
    window: { ...window, id: over.windowId ?? window.id },
    windows: 1,
    document: "file:///tmp/scratch-tests/test_calc.py",
    edited: false,
    focused: over.focused ?? editorFocus,
    focusMark: over.focusMark ?? EDITOR,
    ready: true,
    complete: over.complete ?? true,
    items,
  });
  const IDLE = labels([...editor(), ...testingView("1/1")]);
  /** The run is going: Test Results was hidden before the keys, so this is the first sign of it. */
  const RUNNING = labels([
    ...editor([ACTIVE], "Testing - Tests are running"),
    ...testingView("1/1"),
  ]);
  const PASS = labels([...editor(), ...testingView("1/1"), ...run("1:38:51 AM", passRow)]);
  const FAIL = labels([...editor(), ...testingView("0/1"), ...run("1:39:32 AM", failRow, 1)]);
  const vscodeFrame = (focused: typeof editorFocus | null = editorFocus) =>
    frameBody({
      app: vscode,
      window,
      focused,
      elements: [
        { n: 1, role: "AXRadioButton", name: "test_calc.py", x: 300, y: 40, w: 120, h: 30 },
        { n: 2, role: "AXRadioButton", name: "Testing", x: 10, y: 300, w: 40, h: 40 },
      ],
    });

  /** A rig whose helper offers labels and chords; `labels` answers in turn, the last one stays. */
  function testsRig(
    script: object[],
    answers: Partial<Record<HelperReplyOp, Answer>> = {},
    // By default the wall clock is the rig's, near 1970: no run label is ever too old by it.
    wallClock: (now: number) => number = (now) => now,
  ) {
    const queue = [...script];
    return loopRig("act", {
      capabilities: ["labels", "chords", "focusFrame"],
      wallClock,
      answers: {
        observe: () => vscodeFrame(),
        labels: (body) =>
          body.op === "labels" && "end" in body
            ? { ended: true }
            : queue.length > 1
              ? queue.shift()!
              : queue[0]!,
        ...answers,
      },
    });
  }
  /** Lets the routine read the window `ms` long, one poll at a time. */
  async function wait(r: ReturnType<typeof loopRig>, ms: number) {
    for (let spent = 0; spent <= ms; spent += 400) {
      await flush();
      r.advance(400);
    }
    await flush();
  }
  const said = (r: ReturnType<typeof loopRig>) =>
    r.sent.flatMap((body) => (body.op === "say" ? [body.text] : []));
  const acts = (r: ReturnType<typeof loopRig>) =>
    r.sent.flatMap((body) => (body.op === "act" ? [body.command] : []));
  const ended = (r: ReturnType<typeof loopRig>) =>
    r.sent.filter((body) => body.op === "labels" && "end" in body).length;

  it("runs the test at the cursor with VS Code's chord and says it passed", async () => {
    // The first read, the read right before the keys, then the run.
    const r = testsRig([IDLE, IDLE, RUNNING, PASS]);
    r.typed("run the test");
    await wait(r, 1_600);
    // The helper looks for the pending label in the status bar only.
    expect(acts(r)).toEqual([
      {
        verb: "press",
        keys: ["cmd", ";"],
        then: {
          keys: ["c"],
          pending: "Waiting for second key of chord",
          within: "workbench.parts.statusbar",
        },
      },
    ]);
    expect(said(r)).toEqual(["test_adds_two_numbers passed."]);
    expect(r.spoken).toEqual([{ text: "test_adds_two_numbers passed.", kind: "result" }]);
    expect(r.rows.map((row) => row.outcome)).toEqual(["done"]);
    expect(r.labels).toContain("Run the test at the cursor");
    expect(r.server.turn).not.toHaveBeenCalled();
    expect(r.server.decide).not.toHaveBeenCalled();
    expect(ended(r)).toBe(1);
    // Every read leaves out the test tree, the terminal output, the tab and editor toolbars, the
    // chat and the status bar.
    const reads = r.sent.filter((body) => body.op === "labels" && !("end" in body));
    expect(reads.length).toBeGreaterThan(1);
    for (const body of reads)
      expect(body).toMatchObject({
        skips: [
          "test-explorer-tree",
          "xterm",
          "tab-actions",
          "editor-actions",
          "workbench.panel.chat",
          "workbench.parts.statusbar",
        ],
      });
    r.loop.close();
  });

  it("runs tests with one app shared only when that app is VS Code", async () => {
    const vscodeShare = {
      kind: "app",
      name: "Visual Studio Code",
      path: "/Applications/Visual Studio Code.app",
      bundleId: "com.microsoft.VSCode",
    } as const;
    const pinned = (share: LiveAgentShare, observe: Answer) => {
      const queue = [IDLE, IDLE, RUNNING, PASS];
      return loopRig("act", {
        grants: () => ({ grant: { ...grant, share }, check: async () => true }),
        capabilities: ["labels", "chords", "focusFrame"],
        wallClock: (now) => now,
        answers: {
          observe,
          labels: (body) =>
            body.op === "labels" && "end" in body
              ? { ended: true }
              : queue.length > 1
                ? queue.shift()!
                : queue[0]!,
        },
      });
    };
    const shared = pinned(vscodeShare, () => vscodeFrame());
    shared.typed("run the test");
    await wait(shared, 1_600);
    expect(acts(shared)).toHaveLength(1);
    expect(said(shared)).toEqual(["test_adds_two_numbers passed."]);
    shared.loop.close();
    // Safari is the one shared app and VS Code is in front: no read, no keys, no planner.
    const other = pinned(safariShare, () => vscodeFrame());
    other.typed("run the test");
    await vi.waitFor(() => expect(other.rows).toHaveLength(1));
    expect(said(other)).toContain("I'm only using Safari.");
    expect(acts(other)).toEqual([]);
    expect(other.sent.filter((body) => body.op === "labels")).toEqual([]);
    expect(other.server.turn).not.toHaveBeenCalled();
    other.loop.close();
    // Safari is shared and in front: test words are no app to launch, so the planner gets them.
    const safari = pinned(safariShare, () =>
      frameBody({ app: { name: "Safari", bundleId: "com.apple.Safari", pid: 7 } }),
    );
    safari.typed("launch the tests");
    await vi.waitFor(() => expect(safari.rows).toHaveLength(1));
    expect(said(safari)).not.toContain("I'm only using Safari.");
    expect(safari.turnRequests[0]?.task).toBe("launch the tests");
    expect(safari.sent.filter((body) => body.op === "labels" && !("end" in body))).toEqual([]);
    safari.loop.close();
  });

  it("runs the test while a question about two windows is open, and asks nothing about windows", async () => {
    const queue = [IDLE, IDLE, RUNNING, PASS];
    const notes = {
      app: { name: "Notes", bundleId: "com.apple.Notes", pid: 42 },
      windowId: 17,
      more: false,
    };
    const code = { app: vscode, windowId: window.id, more: false };
    const r = loopRig("act", {
      capabilities: ["labels", "chords", "focusFrame", "windowTargets", "showInput"],
      wallClock: (now) => now,
      answers: {
        observe: () => vscodeFrame(),
        windowTargets: () => ({ persi: true, reply: true, windows: [code, notes] }),
        selectWindow: () => ({ selected: true }),
        labels: (body) =>
          body.op === "labels" && "end" in body
            ? { ended: true }
            : queue.length > 1
              ? queue.shift()!
              : queue[0]!,
      },
    });
    r.typed("Make it bigger");
    await vi.waitFor(() => expect(r.rows[0]?.outcome).toBe("asked"));
    r.typed("run the test");
    await wait(r, 1_600);
    expect(r.count("selectWindow")).toBe(0);
    expect(said(r)).toContain("test_adds_two_numbers passed.");
    expect(r.rows.map((row) => row.outcome)).toEqual(["asked", "done"]);
    expect(r.server.turn).not.toHaveBeenCalled();
    r.loop.close();
  });

  it("never reports a run that was on screen before the keys", async () => {
    // The old passing run stays: nothing new ever shows, and the screen never changes.
    const r = testsRig([PASS]);
    r.typed("run this test");
    await wait(r, 120_000);
    expect(r.count("act")).toBe(1);
    expect(said(r).join(" ")).not.toMatch(/passed/);
    expect(said(r)).toEqual([
      "I started the run but saw no new result, so I can't say how it went. Check Test Results in VS Code.",
    ]);
    expect(r.rows.map((row) => row.outcome)).toEqual(["unverified"]);
    expect(ended(r)).toBe(1);
    r.loop.close();
  });

  it("says which test failed and why, and the request is still done", async () => {
    const r = testsRig([PASS, PASS, FAIL]);
    r.typed("rerun the test");
    await wait(r, 1_200);
    expect(said(r)).toEqual(["test_adds_two_numbers failed: AssertionError: 5 != 6."]);
    expect(r.rows.map((row) => row.outcome)).toEqual(["done"]);
    r.loop.close();
  });

  it("runs nothing while a file has unsaved changes", async () => {
    const r = testsRig([labels([...editor([ACTIVE, DIRTY]), ...testingView("1/1")])]);
    r.typed("run the tests in this file");
    await wait(r, 400);
    expect(r.count("act")).toBe(0);
    expect(said(r)).toEqual([
      "test_calc.py has unsaved changes, and VS Code saves before it runs tests. Save it, then ask again.",
    ]);
    expect(r.rows.map((row) => row.outcome)).toEqual(["refused"]);
    expect(ended(r)).toBe(1);
    r.loop.close();
  });

  it("leaves the request to the planner when VS Code is not in front", async () => {
    const r = testsRig([IDLE], { observe: () => frameBody() });
    r.typed("run all tests");
    await vi.waitFor(() => expect(r.rows).toHaveLength(1));
    expect(r.count("labels")).toBe(0);
    expect(r.turnRequests[0]?.task).toBe("run all tests");
    const looks = r.sent.flatMap((body) => (body.op === "observe" ? [body.elements] : []));
    // The routine's light look, then the planner's full one.
    expect(looks.slice(0, 2)).toEqual(["focus", true]);
    r.loop.close();
  });

  it("asks which tests to run and takes the short answer with no model", async () => {
    const r = testsRig([IDLE, IDLE, IDLE, RUNNING, PASS]);
    r.typed("run the tests");
    await wait(r, 0);
    expect(said(r)).toEqual(["The tests in this file, or all tests?"]);
    expect(r.count("act")).toBe(0);
    r.typed("this file");
    await wait(r, 1_600);
    expect(acts(r)).toMatchObject([{ verb: "press", keys: ["cmd", ";"], then: { keys: ["f"] } }]);
    expect(said(r).at(-1)).toBe("test_adds_two_numbers passed.");
    expect(r.rows.map((row) => row.outcome)).toEqual(["asked", "done"]);
    expect(r.server.turn).not.toHaveBeenCalled();
    r.loop.close();
  });

  it("says the shortcut did not respond when VS Code never showed the chord", async () => {
    const r = testsRig([IDLE], {
      act: () => ({ outcome: "unknown_effect", reason: "chord_not_pending", t: 20 }),
    });
    r.typed("run the test");
    await wait(r, 400);
    expect(said(r)).toEqual([
      "VS Code's test shortcut didn't respond, so I sent nothing more. If VS Code still says it is waiting for a second key, press Escape there.",
    ]);
    expect(r.rows.map((row) => row.outcome)).toEqual(["unverified"]);
    // The first read, the read before the keys, and the end.
    expect(r.count("labels")).toBe(3);
    expect(ended(r)).toBe(1);
    r.loop.close();
  });

  it("claims nothing when the window changes while the tests run", async () => {
    const r = testsRig([IDLE, IDLE, labels(PASS.items, { windowId: 10 })]);
    r.typed("run the test");
    await wait(r, 800);
    expect(said(r)).toEqual([
      "VS Code's window changed while the tests ran, so I can't say how they went.",
    ]);
    // An outcome that is not `done` is said in Persi's words, never GPT-Live's.
    expect(r.spoken.map((line) => line.kind)).toEqual(["exact"]);
    expect(r.rows.map((row) => row.outcome)).toEqual(["unverified"]);
    r.loop.close();
  });

  it.each([
    [
      "done",
      [
        { verb: "pressElement", n: 2 },
        { verb: "pressElement", n: 1 },
      ],
    ],
    ["refused", [{ verb: "pressElement", n: 2 }]],
  ] as const)(
    "shows the Testing view before the chord and presses nothing after the result (its press %s)",
    async (outcome, before) => {
      const shown = labels([...editor(), ...testingView("1/1")]);
      const r = testsRig(
        [
          labels(editor()),
          // The Testing view is up and has the keyboard; the tab press puts it back.
          ...(outcome === "done"
            ? [
                labels([...editor(), ...testingView("1/1")], {
                  focused: { ...editorFocus, role: "AXOutline" },
                  focusMark: TESTING_VIEW,
                }),
                shown,
              ]
            : []),
          // The read right before the keys.
          shown,
          RUNNING,
          labels([...editor(), ...testingView("1/1"), ...run("1:38:51 AM", passRow)]),
        ],
        {
          act: (body) => ({
            outcome:
              body.op === "act" && body.command.verb === "pressElement" && body.command.n === 2
                ? outcome
                : "done",
            t: 20,
          }),
        },
      );
      r.typed("run the test");
      await wait(r, 2_400);
      expect(said(r)).toEqual(["test_adds_two_numbers passed."]);
      expect(r.rows.map((row) => row.outcome)).toEqual(["done"]);
      // The chord is the last thing sent to VS Code.
      expect(acts(r)).toMatchObject([...before, { verb: "press", then: { keys: ["c"] } }]);
      r.loop.close();
    },
  );

  it("stops even if the original window returns after opening Testing", async () => {
    const r = testsRig([labels(editor()), labels(editor(), { windowId: 10 }), IDLE, RUNNING, PASS]);
    r.typed("run the test");
    await wait(r, 2_400);
    expect(acts(r)).toEqual([{ verb: "pressElement", n: 2 }]);
    expect(r.rows.map((row) => row.outcome)).toEqual(["failed"]);
    expect(ended(r)).toBe(1);
    r.loop.close();
  });

  it("retries workspace discovery once when the Testing view could not be shown first", async () => {
    const notice = item(EDITOR, "AXStaticText", "No tests found in this workspace");
    let looks = 0;
    // The Testing tab is out of reach until the run said no test was found.
    const noTab = frameBody({
      app: vscode,
      window,
      focused: editorFocus,
      elements: [
        { n: 1, role: "AXRadioButton", name: "test_calc.py", x: 300, y: 40, w: 120, h: 30 },
      ],
    });
    const r = testsRig(
      [
        labels(editor()),
        labels(editor()),
        labels([...editor(), notice]),
        labels([...editor(), ...testingView("0/0")], {
          focused: { ...editorFocus, role: "AXWebArea" },
          focusMark: -1,
        }),
        labels([...editor(), ...testingView("0/0")]),
        labels([...editor(), ...testingView("0/0")]),
        labels([...editor(), ...testingView("0/0"), notice]),
      ],
      { observe: () => (++looks <= 3 ? noTab : vscodeFrame()) },
    );
    r.typed("run all tests");
    await wait(r, 2_400);
    expect(acts(r)).toMatchObject([
      { verb: "press", then: { keys: ["a"] } },
      { verb: "pressElement", n: 2 },
      { verb: "pressElement", n: 1 },
      { verb: "press", then: { keys: ["a"] } },
    ]);
    expect(said(r)).toEqual([
      "VS Code found no tests in this workspace. It may need a test extension, or test discovery may be off.",
    ]);
    expect(r.rows.map((row) => [row.outcome, row.ended])).toEqual([["asked", "not_found"]]);
    r.loop.close();
  });

  it("never runs the tests on a yes after the question was turned down", async () => {
    const r = testsRig([labels([item(TABS, "AXRadioButton", "test_calc.py", [ACTIVE])])]);
    r.typed("run the test");
    await wait(r, 0);
    expect(said(r)).toEqual([
      "The cursor isn't inside a test in test_calc.py. Should I run the tests in this file?",
    ]);
    r.typed("no");
    r.typed("ok");
    await wait(r, 800);
    expect(r.count("act")).toBe(0);
    r.loop.close();
  });

  it("ends at once when no test was found with the Testing view already shown", async () => {
    const notice = item(EDITOR, "AXStaticText", "No tests found here");
    const r = testsRig([IDLE, IDLE, labels([...editor(), ...testingView("1/1"), notice])]);
    r.typed("run the test");
    await wait(r, 2_400);
    expect(acts(r)).toMatchObject([{ verb: "press", then: { keys: ["c"] } }]);
    expect(r.rows.map((row) => [row.outcome, row.ended])).toEqual([["asked", "not_found"]]);
    r.loop.close();
  });

  it("runs in VS Code brought forward for a request typed in Persi, and names the workspace", async () => {
    let looks = 0;
    const r = testsRig([IDLE, IDLE, RUNNING, PASS], {
      observe: () => (++looks === 1 ? { ...vscodeFrame(), yieldedFrom: "Persi" } : vscodeFrame()),
    });
    r.typed("run the test");
    await wait(r, 1_600);
    expect(acts(r)).toMatchObject([{ verb: "press", then: { keys: ["c"] } }]);
    expect(said(r)).toEqual(["In scratch-tests: test_adds_two_numbers passed."]);
    expect(r.rows.map((row) => row.outcome)).toEqual(["done"]);
    expect(r.server.turn).not.toHaveBeenCalled();
    r.loop.close();
  });

  it("never takes an old run that shows up in hidden Test Results for this one", async () => {
    // Test Results showed no run before the keys; the old passing run appears, never running.
    const r = testsRig([IDLE, IDLE, PASS]);
    r.typed("run the test");
    await wait(r, 120_000);
    expect(r.count("act")).toBe(1);
    expect(said(r)).toEqual([
      "I started the run but saw no new result, so I can't say how it went. Check Test Results in VS Code.",
    ]);
    expect(r.rows.map((row) => row.outcome)).toEqual(["unverified"]);
    r.loop.close();
  });

  it("runs nothing on a cut read of the window", async () => {
    const r = testsRig([labels([...editor(), ...testingView("1/1")], { complete: false })]);
    r.typed("run the test");
    await wait(r, 400);
    expect(r.count("act")).toBe(0);
    expect(said(r)).toEqual([
      "I can't tell whether files are saved in VS Code, so I didn't run the tests.",
    ]);
    expect(r.rows.map((row) => row.outcome)).toEqual(["refused"]);
    r.loop.close();
  });

  it("takes the totals from the Testing view when Test Results shows only some rows", async () => {
    const r = testsRig([
      IDLE,
      IDLE,
      RUNNING,
      labels([
        ...editor([ACTIVE], "Testing - 2 failed tests"),
        ...testingView("10/12"),
        ...run("1:40:00 AM", [
          ...testRow("test_a", PASSED),
          ...testRow("test_b", PASSED),
          ...testRow("test_c", PASSED),
        ]),
      ]),
    ]);
    r.typed("run the tests in this file");
    await wait(r, 1_600);
    expect(said(r)).toEqual([
      "2 of 12 tests failed in test_calc.py. Open Test Results in VS Code for the details.",
    ]);
    r.loop.close();
  });

  it("stops when VS Code is still waiting for the second key of someone's shortcut", async () => {
    const r = testsRig([IDLE], {
      act: () => ({ outcome: "refused", reason: "chord_pending", t: 20 }),
    });
    r.typed("run the test");
    await wait(r, 400);
    expect(said(r)).toEqual([
      "VS Code is waiting for the second key of a shortcut. Press Escape there, then ask again.",
    ]);
    expect(r.rows.map((row) => row.outcome)).toEqual(["refused"]);
    expect(ended(r)).toBe(1);
    r.loop.close();
  });

  it("says a result only once two reads in a row agree", async () => {
    // One finished row is drawn before the rest of the run is listed.
    const at = "1:41:00 AM";
    const r = testsRig([
      IDLE,
      IDLE,
      RUNNING,
      labels([...editor(), ...run(at, testRow("test_a", PASSED))]),
      labels([
        ...editor(),
        ...run(at, [...testRow("test_a", PASSED), ...testRow("test_b", QUEUED)]),
      ]),
      labels([
        ...editor(),
        ...run(at, [...testRow("test_a", PASSED), ...testRow("test_b", FAILED, FAILURE)]),
      ]),
    ]);
    r.typed("run the tests in this file");
    await wait(r, 2_400);
    expect(said(r)).toEqual([
      "1 test failed in test_calc.py. First: test_b: AssertionError: 5 != 6.",
    ]);
    expect(r.rows.map((row) => row.outcome)).toEqual(["done"]);
    r.loop.close();
  });

  it("reads the window again when the Testing view never showed after its tab was pressed", async () => {
    // The press went in and took the keyboard, but the view never read as shown.
    const r = testsRig([
      labels(editor()),
      labels(editor(), { focused: { ...editorFocus, role: "AXGroup" }, focusMark: -1 }),
    ]);
    r.typed("run the test");
    await wait(r, 8_000);
    expect(acts(r)).toMatchObject([
      { verb: "pressElement", n: 2 },
      { verb: "pressElement", n: 1 },
    ]);
    expect(said(r)).toEqual([
      "I couldn't put the keyboard in the editor. Click in the test file, then ask again.",
    ]);
    expect(r.rows.map((row) => row.outcome)).toEqual(["refused"]);
    r.loop.close();
  });

  it.each([
    ["minutes", 120_000, "I started the run but saw no new result"],
    ["seconds", 2_000, "test_adds_two_numbers failed"],
  ] as const)(
    "judges a new run label by its time, keys sent %s after it",
    async (_, after, start) => {
      // @effect-diagnostics-next-line globalDate:off -- FAIL's run label, in local time.
      const label = new Date(2026, 11, 18, 1, 39, 32).getTime();
      // Only the label moves. The count of older results cannot prove a run.
      const fail = labels([...editor(), ...testingView("0/1"), ...run("1:39:32 AM", failRow)]);
      const r = testsRig([PASS, PASS, fail], {}, () => label + after);
      r.typed("run the test");
      await wait(r, 120_000);
      expect(said(r)).toHaveLength(1);
      expect(said(r)[0]).toMatch(new RegExp(`^${start}`));
      r.loop.close();
    },
  );

  it("puts the keyboard back in the editor through its tab before the chord", async () => {
    let looks = 0;
    const r = testsRig(
      [
        labels([...editor(), ...testingView("1/1")], { focused: terminalFocus, focusMark: -1 }),
        IDLE,
        IDLE,
        RUNNING,
        PASS,
      ],
      {
        // The first two looks see the terminal; after the tab press the editor has the keys.
        observe: () => vscodeFrame(++looks <= 2 ? terminalFocus : editorFocus),
        // Neither press changes what a screenshot shows: the routine reads its own proof.
        waitChange: () => ({ changed: false, t: 30 }),
      },
    );
    r.typed("run the test");
    await wait(r, 1_600);
    expect(acts(r)).toMatchObject([
      { verb: "pressElement", n: 1 },
      { verb: "press", keys: ["cmd", ";"], then: { keys: ["c"] } },
    ]);
    expect(said(r)).toEqual(["test_adds_two_numbers passed."]);
    expect(r.rows.map((row) => row.outcome)).toEqual(["done"]);
    r.loop.close();
  });

  const WINDOW_CHANGED = "The window changed before I could run the tests, so I stopped.";
  const UNSAVED =
    "test_calc.py has unsaved changes, and VS Code saves before it runs tests. Save it, then ask again.";
  const NO_RESULT =
    "I started the run but saw no new result, so I can't say how it went. Check Test Results in VS Code.";
  /** Labels for another file of the same window: helpers.py, in no test. */
  const HELPERS = {
    ...labels([
      item(TESTING_TAB, "AXGroup", "Testing"),
      item(TABS, "AXRadioButton", "helpers.py", [ACTIVE]),
      item(EDITOR, "AXTextArea", editorFocus.name),
      ...testingView("1/1"),
    ]),
    document: "file:///tmp/scratch-tests/helpers.py",
    window: { ...window, title: "helpers.py \u2014 scratch-tests" },
  };
  const NOT_READY = { ...labels([]), window: null, ready: false, focused: null, focusMark: -1 };

  it.each([
    ["another window", { ...vscodeFrame(), window: { ...window, id: 10 } }, IDLE],
    ["another file", vscodeFrame(), HELPERS],
  ] as const)(
    "never takes a yes for a window or file the question was not about: %s",
    async (_, look, now) => {
      let looks = 0;
      const r = testsRig([IDLE, now], { observe: () => (++looks === 1 ? vscodeFrame() : look) });
      r.typed("run the tests");
      await wait(r, 0);
      expect(said(r)).toEqual(["The tests in this file, or all tests?"]);
      r.typed("this file");
      await wait(r, 1_600);
      expect(r.count("act")).toBe(0);
      expect(said(r).at(-1)).toBe(WINDOW_CHANGED);
      expect(r.rows.map((row) => row.outcome)).toEqual(["asked", "asked"]);
      expect(r.server.turn).not.toHaveBeenCalled();
      r.loop.close();
    },
  );

  it("names the workspace when a request typed in Persi stops on an unsaved file", async () => {
    let looks = 0;
    const r = testsRig([labels([...editor([ACTIVE, DIRTY]), ...testingView("1/1")])], {
      observe: () => (++looks === 1 ? { ...vscodeFrame(), yieldedFrom: "Persi" } : vscodeFrame()),
    });
    r.typed("run the test");
    await wait(r, 400);
    expect(r.count("act")).toBe(0);
    expect(said(r)).toEqual([`In scratch-tests: ${UNSAVED}`]);
    expect(r.rows.map((row) => row.outcome)).toEqual(["refused"]);
    r.loop.close();
  });

  it.each([
    ["runs once VS Code shows its window", [NOT_READY, NOT_READY, IDLE, IDLE, RUNNING, PASS]],
    ["gives up after three tries", [NOT_READY, NOT_READY, NOT_READY, IDLE]],
  ] as const)("reads the window again while VS Code is not ready: %s", async (name, script) => {
    const r = testsRig([...script]);
    r.typed("run the test");
    await wait(r, 2_400);
    if (name === "gives up after three tries") {
      expect(r.count("act")).toBe(0);
      expect(said(r)).toEqual(["I can't read the VS Code window, so I didn't run anything."]);
      expect(r.rows.map((row) => row.outcome)).toEqual(["failed"]);
      expect(r.count("labels")).toBe(3 + 1);
    } else {
      expect(acts(r)).toMatchObject([{ verb: "press", then: { keys: ["c"] } }]);
      expect(said(r)).toEqual(["test_adds_two_numbers passed."]);
    }
    r.loop.close();
  });

  it("sends no keys on a yes when another file is in front by the read before the keys", async () => {
    const r = testsRig([IDLE, IDLE, HELPERS]);
    r.typed("run the tests");
    await wait(r, 0);
    expect(said(r)).toEqual(["The tests in this file, or all tests?"]);
    r.typed("this file");
    await wait(r, 1_200);
    expect(r.count("act")).toBe(0);
    expect(said(r).at(-1)).toBe(WINDOW_CHANGED);
    expect(r.rows.map((row) => row.outcome)).toEqual(["asked", "failed"]);
    r.loop.close();
  });

  it("sends no keys when another file is in front by the read before the keys", async () => {
    // helpers.py is saved and has the keyboard, so every other check passes.
    const r = testsRig([IDLE, HELPERS]);
    r.typed("run the tests in this file");
    await wait(r, 1_200);
    expect(r.count("act")).toBe(0);
    expect(said(r)).toEqual([WINDOW_CHANGED]);
    expect(r.rows.map((row) => row.outcome)).toEqual(["failed"]);
    r.loop.close();
  });

  it.each([
    [
      "a result",
      testRow("test_a", PASSED),
      "A result appeared just as time ran out, so I can't confirm it. Check Test Results in VS Code.",
    ],
    ["a run that ended with nothing to read", [], NO_RESULT],
  ] as const)("at the deadline says it could not confirm %s", async (_, rows, text) => {
    // The activity bar is hidden and the Testing view closed, so a result must hold for 2 s. An
    // ended run always must.
    const bare = (items: ReturnType<typeof item>[], at: string, older: number, testing = "") =>
      labels([...editor([ACTIVE], testing), ...run(at, items, older)]);
    const old = bare(passRow, "1:38:51 AM", 0);
    const done = bare([...rows], "1:41:00 AM", 1, rows.length === 0 ? "Testing" : "");
    let sentAt = 0;
    let reads = 0;
    const r = testsRig([old], {
      act: () => {
        sentAt = r.clock.now;
        return { outcome: "done", t: 20 };
      },
      labels: (body) =>
        "end" in body
          ? { ended: true }
          : ++reads <= 2
            ? old
            : r.clock.now < sentAt + 100_000
              ? RUNNING
              : done,
    });
    r.typed("run the tests in this file");
    await wait(r, 120_000);
    expect(said(r)).toEqual([text]);
    expect(r.rows.map((row) => row.outcome)).toEqual(["unverified"]);
    r.loop.close();
  });

  it("takes a no-tests notice from before the keys as the answer after 10 s with no run", async () => {
    // VS Code shows the same notice again and starts no run, so no read ever differs.
    const notice = item(EDITOR, "AXStaticText", "No tests found in this file");
    const r = testsRig([labels([...editor(), ...testingView("1/1"), notice])]);
    r.typed("run the tests in this file");
    await wait(r, 8_800);
    expect(said(r)).toEqual([]);
    await wait(r, 1_600);
    expect(r.count("act")).toBe(1);
    expect(said(r)).toEqual(["VS Code found no tests in test_calc.py."]);
    expect(r.rows.map((row) => [row.outcome, row.ended])).toEqual([["asked", "not_found"]]);
    r.loop.close();
  });

  it("keeps waiting with no notice and no run seen", async () => {
    const r = testsRig([IDLE]);
    r.typed("run the tests in this file");
    await wait(r, 20_000);
    expect(said(r)).toEqual([]);
    expect(r.rows).toHaveLength(0);
    r.loop.close();
  });

  it("never takes an old notice as the answer once a new run shows in Test Results", async () => {
    // No Testing tab and no rows yet: the new run may still be collecting its tests.
    const notice = item(EDITOR, "AXStaticText", "No tests found in this file");
    const before = labels([...editor([ACTIVE], ""), ...testingView("1/1"), notice]);
    const collecting = labels([
      ...editor([ACTIVE], ""),
      ...testingView("1/1"),
      notice,
      ...run("1:41:00 AM", []),
    ]);
    const r = testsRig([before, before, collecting]);
    r.typed("run the tests in this file");
    await wait(r, 12_000);
    expect(said(r)).toEqual([]);
    expect(r.rows).toHaveLength(0);
    r.loop.close();
  });

  it("sends the chord once when a notice from before the keys stays and the view was not shown", async () => {
    const notice = item(EDITOR, "AXStaticText", "No tests found in this file");
    const r = testsRig([labels([...editor(), notice])]);
    r.typed("run the tests in this file");
    await wait(r, 16_000);
    // The Testing tab press, then one chord: no second chord for a notice already there.
    expect(acts(r)).toMatchObject([
      { verb: "pressElement", n: 2 },
      { verb: "press", then: { keys: ["f"] } },
    ]);
    expect(said(r)).toEqual(["VS Code found no tests in test_calc.py."]);
    r.loop.close();
  });

  it("sends no keys when a file became unsaved after the checks", async () => {
    const r = testsRig([IDLE, labels([...editor([ACTIVE, DIRTY]), ...testingView("1/1")])]);
    r.typed("run the test");
    await wait(r, 1_200);
    expect(r.count("act")).toBe(0);
    expect(said(r)).toEqual([UNSAVED]);
    expect(r.rows.map((row) => row.outcome)).toEqual(["refused"]);
    r.loop.close();
  });

  it("sends no keys while tests are already running", async () => {
    const r = testsRig([RUNNING]);
    r.typed("run all tests");
    await wait(r, 400);
    expect(r.count("act")).toBe(0);
    expect(said(r)).toEqual(["Tests are already running in VS Code. Ask again when they finish."]);
    expect(r.rows.map((row) => row.outcome)).toEqual(["refused"]);
    r.loop.close();
  });

  it.each([
    ["still running", true, "The tests are still running. Check Test Results in VS Code."],
    ["over with nothing to read", false, NO_RESULT],
  ] as const)(
    "at the deadline says the tests are still running only when they are: %s",
    async (_, runs, text) => {
      // The run goes on until 4 s before the deadline, then shows nothing.
      const quiet = labels(editor());
      let sentAt = 0;
      let reads = 0;
      const r = testsRig([IDLE], {
        act: () => {
          sentAt = r.clock.now;
          return { outcome: "done", t: 20 };
        },
        labels: (body) =>
          "end" in body
            ? { ended: true }
            : ++reads <= 2
              ? IDLE
              : runs || r.clock.now < sentAt + 96_000
                ? RUNNING
                : quiet,
      });
      r.typed("run the test");
      await wait(r, 120_000);
      expect(said(r)).toEqual([text]);
      expect(r.rows.map((row) => row.outcome)).toEqual(["unverified"]);
      r.loop.close();
    },
  );

  it("reads once more to confirm a result first read at the deadline", async () => {
    let sentAt = 0;
    let reads = 0;
    const r = testsRig([IDLE], {
      act: () => {
        sentAt = r.clock.now;
        return { outcome: "done", t: 20 };
      },
      // The run finishes on the last read before the 100 s deadline.
      labels: (body) =>
        "end" in body
          ? { ended: true }
          : ++reads <= 2
            ? IDLE
            : r.clock.now < sentAt + 100_000
              ? RUNNING
              : PASS,
    });
    r.typed("run the test");
    await wait(r, 120_000);
    expect(said(r)).toEqual(["test_adds_two_numbers passed."]);
    expect(r.rows.map((row) => row.outcome)).toEqual(["done"]);
    r.loop.close();
  });

  it("says the run ended with nothing to read once that holds for 2 s", async () => {
    // A new run label with only the task row, and no count: the runner died.
    const r = testsRig([IDLE, IDLE, RUNNING, labels([...editor(), ...run("1:41:00 AM", [])])]);
    r.typed("run the tests in this file");
    await wait(r, 1_600);
    expect(said(r)).toEqual([]);
    await wait(r, 2_000);
    expect(said(r)).toEqual([
      "The run ended without a result I can read. Check Test Results in VS Code.",
    ]);
    expect(r.rows.map((row) => row.outcome)).toEqual(["unverified"]);
    r.loop.close();
  });

  it("does not turn a cancelled run or a truncated read into a pass", async () => {
    const r = testsRig([PASS, PASS, RUNNING, labels(FAIL.items, { complete: false }), PASS]);
    r.typed("run the test");
    await wait(r, 8_000);
    expect(said(r)).toEqual([NO_RESULT]);
    expect(r.rows.map((row) => row.outcome)).toEqual(["unverified"]);
    r.loop.close();
  });

  it("stops waiting 6 s after the run was seen to stop with no result", async () => {
    const r = testsRig([IDLE, IDLE, RUNNING, labels(editor())]);
    r.typed("run the test");
    await wait(r, 5_600);
    expect(said(r)).toEqual([]);
    await wait(r, 1_200);
    expect(said(r)).toEqual([NO_RESULT]);
    expect(r.rows.map((row) => row.outcome)).toEqual(["unverified"]);
    // Well before the 100 s deadline.
    expect(r.count("labels")).toBeLessThan(25);
    r.loop.close();
  });

  it("holds a result for 2 s when the read shows neither the Testing tab nor the view", async () => {
    // The activity bar is hidden and the Testing view closed: nothing can show a run going.
    const bare = (rows: ReturnType<typeof item>[], at: string, older: number) =>
      labels([...editor([ACTIVE], ""), ...run(at, rows, older)]);
    const one = bare(testRow("test_a", PASSED), "1:41:00 AM", 1);
    const two = bare(
      [...testRow("test_a", PASSED), ...testRow("test_b", FAILED, FAILURE)],
      "1:41:00 AM",
      1,
    );
    const old = bare(passRow, "1:38:51 AM", 0);
    // Two equal reads 400 ms apart, then the rest of the run shows.
    const r = testsRig([old, old, one, one, two]);
    r.typed("run the tests in this file");
    await wait(r, 3_600);
    expect(said(r)).toEqual([
      "1 test failed in test_calc.py. First: test_b: AssertionError: 5 != 6.",
    ]);
    r.loop.close();
  });

  it("leaves the switch to a newer routine that took over", async () => {
    const r = testsRig([IDLE, IDLE, RUNNING]);
    r.typed("run the test");
    await wait(r, 1_200);
    expect(r.count("act")).toBe(1);
    r.typed("run all tests");
    await wait(r, 1_200);
    // The newer request found tests running and stopped; only it put the switch back.
    expect(said(r)).toEqual(["Tests are already running in VS Code. Ask again when they finish."]);
    expect(ended(r)).toBe(1);
    expect(r.sent.at(-1)).toMatchObject({ op: "labels", end: true });
    r.loop.close();
  });

  it("never presses an editor tab named like the Testing tab", async () => {
    // The activity bar is hidden, and a file called "Testing - notes.md" is open.
    const noBar = labels(editor([ACTIVE], ""));
    const r = testsRig([noBar, noBar, RUNNING, PASS], {
      observe: () =>
        frameBody({
          app: vscode,
          window,
          focused: editorFocus,
          elements: [
            { n: 1, role: "AXRadioButton", name: "test_calc.py", x: 300, y: 40, w: 120, h: 30 },
            {
              n: 3,
              role: "AXRadioButton",
              name: "Testing - notes.md",
              x: 420,
              y: 40,
              w: 160,
              h: 30,
            },
          ],
        }),
    });
    r.typed("run the test");
    await wait(r, 1_600);
    expect(acts(r)).toMatchObject([{ verb: "press", then: { keys: ["c"] } }]);
    r.loop.close();
  });

  it("presses the Testing tab by the exact name the labels read", async () => {
    // The Testing view is closed; an editor tab "Testing - notes.md" is open beside the tab.
    const closed = labels(editor());
    const r = testsRig([closed, closed, IDLE, IDLE, RUNNING, PASS], {
      observe: () =>
        frameBody({
          app: vscode,
          window,
          focused: editorFocus,
          elements: [
            { n: 1, role: "AXRadioButton", name: "test_calc.py", x: 300, y: 40, w: 120, h: 30 },
            { n: 2, role: "AXRadioButton", name: "Testing", x: 10, y: 300, w: 40, h: 40 },
            {
              n: 3,
              role: "AXRadioButton",
              name: "Testing - notes.md",
              x: 420,
              y: 40,
              w: 160,
              h: 30,
            },
          ],
        }),
    });
    r.typed("run the test");
    await wait(r, 2_400);
    expect(acts(r)).toMatchObject([
      { verb: "pressElement", n: 2 },
      { verb: "press", then: { keys: ["c"] } },
    ]);
    r.loop.close();
  });

  it("sends nothing when the helper cannot tell whether a shortcut is half-typed", async () => {
    const r = testsRig([IDLE], {
      act: () => ({ outcome: "refused", reason: "chord_unknown", t: 20 }),
    });
    r.typed("run the test");
    await wait(r, 400);
    expect(said(r)).toEqual([
      "I couldn't read VS Code's status bar, so I didn't send the shortcut. Ask again in a moment.",
    ]);
    expect(r.rows.map((row) => row.outcome)).toEqual(["refused"]);
    r.loop.close();
  });
});

describe("words that run tests never open an app (1939)", () => {
  it.each([
    ["act", ["apps", "openContext", "focusFrame"]],
    ["act", ["labels", "chords", "focusFrame"]],
    ["act", []],
    ["dry-run", ["apps", "openContext", "focusFrame"]],
    ["dry-run", []],
  ] as const)("%s with %j: launch the tests", async (mode, capabilities) => {
    const installedApp = vi.fn(async () => true);
    const r = loopRig(mode, { capabilities, installedApp });
    r.typed("launch the tests");
    await vi.waitFor(() => expect(r.rows).toHaveLength(1));
    const opens = r.sent.filter(
      (body) =>
        body.op === "act" && (body.command.verb === "open" || body.command.verb === "visit"),
    );
    expect(opens).toEqual([]);
    expect(installedApp).not.toHaveBeenCalled();
    expect(r.count("apps")).toBe(0);
    expect(r.turnRequests[0]?.task).toBe("launch the tests");
    r.loop.close();
  });
});

describe("GPT-Live voice on the desktop (1953)", () => {
  type Chunk = import("@specweave-studio/shared/liveAgent/protocol").LiveAgentVoiceChunk;
  type Send = import("@specweave-studio/shared/liveAgent/protocol").LiveAgentVoiceSend;
  type Stream = import("./LiveAgentServer.ts").VoiceStreamResult;
  type Final = import("./liveAgentVoice.ts").FinalEvent;
  /** `bytes` of 24 kHz PCM16 silence, as base64. */
  const pcm = (bytes: number) => Buffer.alloc(bytes).toString("base64");
  const final = (utterance: number, text: string): Final => ({
    event: "final",
    utterance,
    revision: 2,
    text,
    audioEndMsAgo: 300,
  });

  const rig = (session: () => string | null = () => grant.session) => {
    const clock = { now: 0 };
    const timers: { at: number; run: () => void; live: boolean }[] = [];
    const streams: {
      session: string;
      signal: AbortSignal;
      emit: (chunk: Chunk) => void;
      end: (result: Stream) => void;
    }[] = [];
    const sent: Send[] = [];
    const sends: PromiseWithResolvers<void>[] = [];
    let hold = false;
    const server = {
      voice: vi.fn(
        (session: string, signal: AbortSignal, onChunk: (chunk: Chunk) => void) =>
          new Promise<Stream>((end) => streams.push({ session, signal, emit: onChunk, end })),
      ),
      voiceSend: vi.fn(async (body: Send) => {
        sent.push(body);
        if (hold) {
          const gate = Promise.withResolvers<void>();
          sends.push(gate);
          await gate.promise;
        }
        return { ok: true, value: { ok: true } } as const;
      }),
    };
    const helper = vi.fn(async (_request: unknown) => ({ ok: true }));
    const fallback = vi.fn();
    const note = vi.fn();
    const delivered: Final[] = [];
    const relay = new VoiceRelay({
      server,
      session,
      helper,
      now: () => clock.now,
      after: (ms, run) => {
        const timer = { at: clock.now + ms, run, live: true };
        timers.push(timer);
        return () => {
          timer.live = false;
        };
      },
      fallback,
      note,
    });
    const advance = async (ms: number) => {
      clock.now += ms;
      for (const timer of timers)
        if (timer.live && timer.at <= clock.now) {
          timer.live = false;
          timer.run();
        }
      await flush();
    };
    const opened = async () => {
      relay.open();
      streams.at(-1)!.emit({ t: "open", voice: "voice-1", model: "gpt-live-1.2" });
      await flush();
    };
    const played = () =>
      helper.mock.calls.filter(([request]) => (request as { op: string }).op === "voicePlay");
    return {
      clock,
      server,
      streams,
      sent,
      sends,
      holdSends: (on: boolean) => {
        hold = on;
      },
      helper,
      fallback,
      note,
      relay,
      advance,
      opened,
      played,
      delivered,
      take: (event: Final) => relay.final(event, (ready) => delivered.push(ready)),
    };
  };

  it("sends microphone audio only while a session is open, in order, one send at a time", async () => {
    const r = rig();
    // Nothing is open: the frame is kept as preroll, nothing leaves.
    r.relay.input(pcm(960));
    await flush();
    expect(r.server.voice).not.toHaveBeenCalled();
    expect(r.sent).toEqual([]);
    r.holdSends(true);
    await r.opened();
    expect(r.server.voice).toHaveBeenCalledWith(
      grant.session,
      expect.any(AbortSignal),
      expect.any(Function),
    );
    expect(r.sent).toHaveLength(1);
    expect(r.sent[0]).toMatchObject({
      session: grant.session,
      voice: "voice-1",
      m: "audio",
      seq: 1,
    });
    // Twelve frames queue behind the send in flight and go up as two chunks within the cap.
    for (let i = 0; i < 12; i++) r.relay.input(pcm(960));
    r.sends.shift()!.resolve();
    await flush();
    expect(r.sent).toHaveLength(2);
    r.holdSends(false);
    r.sends.shift()!.resolve();
    await flush();
    const audio = r.sent.filter((body) => body.m === "audio");
    expect(audio.map((body) => body.m === "audio" && body.seq)).toEqual([1, 2, 3]);
    expect(
      audio.map((body) => body.m === "audio" && Buffer.from(body.pcm, "base64").length),
    ).toEqual([960, 9_600, 1_920]);
  });

  it("starts a turn only from the helper's final, with GPT-Live's settled words", async () => {
    const r = rig();
    await r.opened();
    // GPT-Live heard something the helper never ended: nothing starts, and it is forgotten.
    r.streams[0]!.emit({ t: "transcript", item: 1, text: "open the terminal", final: true });
    r.relay.utteranceOpened();
    expect(r.delivered).toEqual([]);
    r.take(final(1, "open main dot pie"));
    expect(r.delivered).toEqual([]);
    r.streams[0]!.emit({ t: "transcript", item: 2, text: "Open main", final: false });
    r.streams[0]!.emit({
      t: "transcript",
      item: 2,
      text: "Open main dot py in VS Code",
      final: true,
    });
    expect(r.delivered).toEqual([
      expect.objectContaining({
        utterance: 1,
        text: "Open main dot py in VS Code",
        speech: "openai-live",
      }),
    ]);
    expect(r.relay.turnItem).toBe(2);
    // Its released line goes to GPT-Live for that utterance.
    expect(await r.relay.say("Opened main.py in VS Code.").taken).toBe(true);
    await flush();
    expect(r.sent.at(-1)).toEqual({
      session: grant.session,
      voice: "voice-1",
      m: "say",
      item: 2,
      line: 1,
      text: "Opened main.py in VS Code.",
    });
  });

  it("uses the words from this Mac, with a note, when GPT-Live is slow", async () => {
    const r = rig();
    await r.opened();
    r.relay.utteranceOpened();
    r.take(final(1, "scroll down"));
    await r.advance(VOICE_FINAL_WAIT_MS - 1);
    expect(r.delivered).toEqual([]);
    await r.advance(1);
    expect(r.delivered).toEqual([
      expect.objectContaining({ text: "scroll down", audioEndMsAgo: 300 + VOICE_FINAL_WAIT_MS }),
    ]);
    expect(r.delivered[0]!.speech).toBeUndefined();
    expect(r.note).toHaveBeenCalledWith(VOICE_SLOW_TEXT);
    // A reply to words GPT-Live did not hear is spoken on this Mac.
    expect(await r.relay.say("Scrolled.").taken).toBe(false);
  });

  it("plays reply audio in order, and drops it after a talk press until the next line", async () => {
    const r = rig();
    await r.opened();
    r.relay.utteranceOpened();
    r.take(final(1, "what is two plus two"));
    r.streams[0]!.emit({ t: "transcript", item: 1, text: "What is two plus two?", final: true });
    expect(await r.relay.say("Four.").taken).toBe(true);
    r.streams[0]!.emit({ t: "audio", seq: 1, pcm: pcm(4_800) });
    r.streams[0]!.emit({ t: "audio", seq: 2, pcm: pcm(4_800) });
    await flush();
    expect(r.played().map(([request]) => (request as { seq: number }).seq)).toEqual([1, 2]);
    // Half duplex: GPT-Live hears nothing while its reply plays.
    r.relay.playing(true);
    r.relay.playing(false);
    await flush();
    expect(
      r.sent.filter((body) => body.m === "mute" || body.m === "unmute").map((body) => body.m),
    ).toEqual(["mute", "unmute"]);
    // A talk press stops playback, and the rest of that reply is dropped.
    r.relay.interrupt();
    r.streams[0]!.emit({ t: "audio", seq: 3, pcm: pcm(4_800) });
    await flush();
    expect(r.played()).toHaveLength(2);
    expect(r.helper).toHaveBeenCalledWith({ op: "voiceStop" });
    // The next released line plays again; the helper sees its own play order.
    expect(await r.relay.say("Still four.").taken).toBe(true);
    r.streams[0]!.emit({ t: "audio", seq: 4, pcm: pcm(1_200) });
    await flush();
    expect(r.played().map(([request]) => (request as { seq: number }).seq)).toEqual([1, 2, 3]);
    expect(Buffer.from((r.played()[2]![0] as { pcm: string }).pcm, "base64")).toHaveLength(1_200);
  });

  it("gives each released line a verdict, in order, and one voice at a time", async () => {
    const r = rig();
    await r.opened();
    r.relay.utteranceOpened();
    r.take(final(1, "open main dot py"));
    r.streams[0]!.emit({ t: "transcript", item: 1, text: "Open main dot py.", final: true });
    const first = r.relay.say("Checking.");
    const second = r.relay.say("Opened main.py.");
    expect(await first.taken).toBe(true);
    expect(await second.taken).toBe(true);
    expect(
      r.sent.filter((body) => body.m === "say").map((body) => body.m === "say" && body.line),
    ).toEqual([1, 2]);
    r.streams[0]!.emit({ t: "line", line: 1, spoken: true });
    expect(await first.heard).toBe(true);
    // GPT-Live reworded the second line: this Mac says it, and its GPT-Live audio is dropped.
    r.streams[0]!.emit({ t: "line", line: 2, spoken: false });
    expect(await second.heard).toBe(false);
    r.streams[0]!.emit({ t: "audio", seq: 1, pcm: pcm(4_800) });
    await flush();
    expect(r.played()).toHaveLength(0);
    // A later line of the same turn goes straight to this Mac, after the one before it.
    expect(await r.relay.say("It is open.").taken).toBe(false);
  });

  it("settles every waiting line: to this Mac, to nobody, or on its own after the wait", async () => {
    const r = rig();
    const state = (line: { heard: Promise<boolean | null> }) =>
      Promise.race([line.heard, flush().then(() => "waiting" as const)]);
    await r.opened();
    r.relay.utteranceOpened();
    r.take(final(1, "open main dot py"));
    r.streams[0]!.emit({ t: "transcript", item: 1, text: "Open main dot py.", final: true });
    // A verdict that comes before the server's answer to its line is kept for it.
    r.holdSends(true);
    const early = r.relay.say("Checking.");
    await flush();
    r.streams[0]!.emit({ t: "line", line: 1, spoken: true });
    r.holdSends(false);
    r.sends.shift()!.resolve();
    expect(await early.taken).toBe(true);
    expect(await state(early)).toBe(true);
    // A line that falls to this Mac takes the later waiting lines of its turn with it.
    const [a, b, c] = ["Opened main.py.", "Line 3 is selected.", "Done."].map((text) =>
      r.relay.say(text),
    );
    for (const line of [a!, b!, c!]) expect(await line.taken).toBe(true);
    expect(await state(b!)).toBe("waiting");
    r.streams[0]!.emit({ t: "line", line: 2, spoken: false });
    expect([await state(a!), await state(b!), await state(c!)]).toEqual([false, false, false]);

    // New speech: a waiting line goes to nobody, and so does one whose answer comes after it.
    r.relay.utteranceOpened();
    r.take(final(2, "scroll down"));
    r.streams[0]!.emit({ t: "transcript", item: 2, text: "Scroll down.", final: true });
    const waiting = r.relay.say("Scrolled.");
    expect(await waiting.taken).toBe(true);
    r.holdSends(true);
    const answered = r.relay.say("Scrolled again.");
    await flush();
    r.relay.utteranceOpened();
    expect(await state(waiting)).toBeNull();
    r.holdSends(false);
    r.sends.shift()!.resolve();
    expect(await answered.taken).toBe(true);
    expect(await state(answered)).toBeNull();
    expect(answered.passed()).toBe(true);

    // No verdict at all: this Mac speaks it once the wait ran out.
    r.take(final(3, "go to line 3"));
    r.streams[0]!.emit({ t: "transcript", item: 3, text: "Go to line 3.", final: true });
    const silent = r.relay.say("On line 3.");
    expect(await silent.taken).toBe(true);
    expect(silent.passed()).toBe(false);
    await r.advance(VOICE_LINE_WAIT_MS - 1);
    expect(await state(silent)).toBe("waiting");
    await r.advance(1);
    expect(await state(silent)).toBe(false);

    // GPT-Live gives up: a waiting line goes to this Mac.
    r.take(final(4, "go to line 4"));
    r.streams[0]!.emit({ t: "transcript", item: 4, text: "Go to line 4.", final: true });
    const fallen = r.relay.say("On line 4.");
    expect(await fallen.taken).toBe(true);
    r.streams[0]!.emit({ t: "fallback", reason: "budget" });
    expect(await state(fallen)).toBe(false);
  });

  it("keeps the audio of a line GPT-Live said when the next line falls to this Mac", async () => {
    const r = rig();
    await r.opened();
    r.relay.utteranceOpened();
    r.take(final(1, "run the tests"));
    r.streams[0]!.emit({ t: "transcript", item: 1, text: "Run the tests.", final: true });
    const first = r.relay.say("Tests passed.");
    const second = r.relay.say("The build is ready.");
    expect(await first.taken).toBe(true);
    expect(await second.taken).toBe(true);
    // The server sends the end of the first line's audio, then both verdicts, at once.
    for (let seq = 1; seq <= 3; seq++) r.streams[0]!.emit({ t: "audio", seq, pcm: pcm(4_800) });
    r.streams[0]!.emit({ t: "line", line: 1, spoken: true });
    r.streams[0]!.emit({ t: "line", line: 2, spoken: false });
    r.streams[0]!.emit({ t: "audio", seq: 4, pcm: pcm(4_800) });
    for (let i = 0; i < 6; i++) await flush();
    expect(r.played()).toHaveLength(3);
    expect(await first.heard).toBe(true);
    expect(await second.heard).toBe(false);
  });

  it("speaks a taken line on this Mac when the stream ends first, and nothing after Stop", async () => {
    const r = rig();
    await r.opened();
    r.relay.utteranceOpened();
    r.take(final(1, "open main dot py"));
    r.streams[0]!.emit({ t: "transcript", item: 1, text: "Open main dot py.", final: true });
    const taken = r.relay.say("Opened main.py.");
    expect(await taken.taken).toBe(true);
    // The session closes for quiet before GPT-Live said it (no verdict came).
    r.streams[0]!.end({ ok: true, end: "idle" });
    await flush();
    expect(await taken.heard).toBe(false);

    // Reopened: a talk press passes over a waiting line, and so does Stop.
    await r.opened();
    r.relay.utteranceOpened();
    r.take(final(2, "scroll down"));
    r.streams[1]!.emit({ t: "transcript", item: 1, text: "Scroll down.", final: true });
    const pressed = r.relay.say("Scrolled.");
    expect(await pressed.taken).toBe(true);
    r.relay.interrupt();
    expect(await pressed.heard).toBeNull();
    // Its verdict arriving late changes nothing.
    r.streams[1]!.emit({ t: "line", line: 1, spoken: false });
    expect(await pressed.heard).toBeNull();
    const stopped = r.relay.say("Scrolled again.");
    expect(await stopped.taken).toBe(true);
    r.relay.close();
    expect(await stopped.heard).toBeNull();
  });

  it("waits for GPT-Live's words when this Mac heard more, as after a pause mid-sentence", async () => {
    const r = rig();
    await r.opened();
    r.relay.utteranceOpened();
    // GPT-Live settled the words before the pause; this Mac's final has the whole sentence.
    r.streams[0]!.emit({ t: "transcript", item: 1, text: "Set a timer for", final: true });
    r.take(final(1, "set a timer for twenty minutes"));
    expect(r.delivered).toEqual([]);
    // The rest of the sentence comes as the same utterance's corrected final.
    r.streams[0]!.emit({
      t: "transcript",
      item: 1,
      text: "Set a timer for twenty minutes.",
      final: true,
    });
    expect(r.delivered).toEqual([
      expect.objectContaining({ text: "Set a timer for twenty minutes.", speech: "openai-live" }),
    ]);
    // When the rest never comes, the words from this Mac go, never the cut-off ones.
    r.relay.utteranceOpened();
    r.streams[0]!.emit({ t: "transcript", item: 2, text: "Open the", final: true });
    r.take(final(2, "open the downloads folder"));
    await r.advance(VOICE_FINAL_WAIT_MS);
    expect(r.delivered.at(-1)).toMatchObject({ text: "open the downloads folder" });
    expect(r.delivered.at(-1)!.speech).toBeUndefined();
  });

  it("never gives a turn the late words of an earlier utterance", async () => {
    const r = rig();
    await r.opened();
    r.relay.utteranceOpened();
    r.streams[0]!.emit({ t: "transcript", item: 1, text: "Scroll", final: false });
    r.take(final(1, "scroll down"));
    await r.advance(VOICE_FINAL_WAIT_MS);
    expect(r.delivered).toEqual([expect.objectContaining({ utterance: 1, text: "scroll down" })]);
    // The next utterance opens before GPT-Live settles the first one.
    r.relay.utteranceOpened();
    r.streams[0]!.emit({ t: "transcript", item: 1, text: "Scroll down.", final: true });
    r.take(final(2, "open safari"));
    expect(r.delivered).toHaveLength(1);
    r.streams[0]!.emit({ t: "transcript", item: 2, text: "Open Safari.", final: true });
    expect(r.delivered[1]).toEqual(
      expect.objectContaining({ utterance: 2, text: "Open Safari.", speech: "openai-live" }),
    );
    expect(r.relay.turnItem).toBe(2);
  });

  it("drops an earlier turn's words that come only after the next utterance opened", async () => {
    const r = rig();
    await r.opened();
    r.relay.utteranceOpened();
    r.take(final(1, "scroll down"));
    // GPT-Live says nothing about it in time: this Mac's words go.
    await r.advance(VOICE_FINAL_WAIT_MS);
    expect(r.delivered).toEqual([expect.objectContaining({ utterance: 1, text: "scroll down" })]);
    r.relay.utteranceOpened();
    r.take(final(2, "open safari"));
    r.streams[0]!.emit({ t: "transcript", item: 1, text: "Scroll", final: false });
    r.streams[0]!.emit({ t: "transcript", item: 1, text: "Scroll down.", final: true });
    expect(r.delivered).toHaveLength(1);
    r.streams[0]!.emit({ t: "transcript", item: 2, text: "Open Safari.", final: true });
    expect(r.delivered[1]).toEqual(
      expect.objectContaining({ utterance: 2, text: "Open Safari.", speech: "openai-live" }),
    );
    expect(r.relay.turnItem).toBe(2);
  });

  it("takes the next utterance's words when GPT-Live never heard the earlier one", async () => {
    const r = rig();
    await r.opened();
    r.relay.utteranceOpened();
    r.take(final(1, "scroll down"));
    await r.advance(VOICE_FINAL_WAIT_MS);
    r.relay.utteranceOpened();
    r.take(final(2, "open safari"));
    r.streams[0]!.emit({ t: "transcript", item: 1, text: "Open Safari.", final: true });
    expect(r.delivered[1]).toEqual(
      expect.objectContaining({ utterance: 2, text: "Open Safari.", speech: "openai-live" }),
    );
    expect(isLateWords("Scroll down.", "scroll down", "open safari")).toBe(true);
    expect(isLateWords("Open Safari.", "scroll down", "open safari")).toBe(false);
  });

  it("does not let an utterance that never settles hold up a later turn", async () => {
    const r = rig();
    await r.opened();
    r.relay.utteranceOpened();
    r.streams[0]!.emit({ t: "transcript", item: 1, text: "Um", final: false });
    // The helper never ends that one; the next utterance opens.
    r.relay.utteranceOpened();
    r.take(final(2, "close the tab"));
    r.streams[0]!.emit({ t: "transcript", item: 2, text: "Close the tab.", final: true });
    expect(r.delivered).toEqual([
      expect.objectContaining({ utterance: 2, text: "Close the tab.", speech: "openai-live" }),
    ]);
  });

  it("falls back to this Mac for the session on a refusal, and never reopens", async () => {
    const r = rig();
    await r.opened();
    r.relay.utteranceOpened();
    r.take(final(1, "open safari"));
    r.streams[0]!.emit({ t: "fallback", reason: "budget" });
    r.streams[0]!.emit({ t: "end", reason: "fallback" });
    await flush();
    expect(r.delivered).toEqual([expect.objectContaining({ text: "open safari" })]);
    expect(r.helper).toHaveBeenCalledWith({ op: "voiceStop", fallback: true });
    expect(r.fallback).toHaveBeenCalledWith("budget");
    expect(voiceFallbackText("budget")).toMatch(
      /spending limit\. Using speech recognition and the voice on this Mac\.$/,
    );
    const before = r.sent.length;
    r.relay.utteranceOpened();
    r.relay.open();
    r.relay.input(pcm(960));
    r.take(final(2, "scroll down"));
    await flush();
    expect(r.server.voice).toHaveBeenCalledTimes(1);
    expect(r.sent).toHaveLength(before);
    expect(r.delivered.at(-1)).toMatchObject({ utterance: 2, text: "scroll down" });
    expect(await r.relay.say("Scrolled.").taken).toBe(false);
  });

  it("reopens after an idle close, and falls back when no session opens in time", async () => {
    const r = rig();
    await r.opened();
    r.streams[0]!.end({ ok: true, end: "idle" });
    await flush();
    expect(r.relay.state).toBe("closed");
    r.relay.utteranceOpened();
    expect(r.server.voice).toHaveBeenCalledTimes(2);
    await r.advance(VOICE_OPEN_WAIT_MS);
    expect(r.fallback).toHaveBeenCalledWith("unreachable");
    expect(r.streams[1]!.signal.aborted).toBe(true);
  });

  it("reopens on the new grant after a mode change, and stops when the grant ended", async () => {
    let current: string | null = grant.session;
    const r = rig(() => current);
    await r.opened();
    // A mode change issues a new grant; the server ends the old one's voice as revoked.
    current = "hands-next-grant";
    r.relay.input(pcm(960));
    await flush();
    expect(r.sent.at(-1)).toMatchObject({ session: grant.session, m: "audio" });
    r.streams[0]!.end({ ok: true, end: "revoked" });
    await flush();
    expect(r.relay.state).toBe("closed");
    expect(r.fallback).not.toHaveBeenCalled();
    r.relay.utteranceOpened();
    expect(r.streams[1]!.session).toBe("hands-next-grant");
    r.streams[1]!.emit({ t: "open", voice: "voice-2", model: "gpt-live-1.2" });
    r.relay.input(pcm(960));
    await flush();
    expect(r.sent.at(-1)).toMatchObject({ session: "hands-next-grant", voice: "voice-2" });
    // The grant itself ended: nothing reopens.
    r.streams[1]!.end({ ok: true, end: "revoked" });
    await flush();
    expect(r.relay.state).toBe("over");
    r.relay.utteranceOpened();
    expect(r.server.voice).toHaveBeenCalledTimes(2);
  });

  it("closes GPT-Live on Stop before the stream is dropped", async () => {
    const r = rig();
    await r.opened();
    r.relay.close();
    expect(r.sent.at(-1)).toEqual({ session: grant.session, voice: "voice-1", m: "close" });
    await flush();
    expect(r.streams[0]!.signal.aborted).toBe(true);
    expect(r.helper).toHaveBeenCalledWith({ op: "voiceStop" });
    r.relay.input(pcm(960));
    expect(await r.relay.say("Done.").taken).toBe(false);
  });

  it("never runs an earlier command twice when its final went out while GPT-Live was opening", async () => {
    const r = rig();
    // GPT-Live takes longer to open than the final waits: this Mac's words go out first.
    r.relay.utteranceOpened();
    r.relay.input(pcm(960));
    await r.advance(1_500);
    r.take(final(1, "open Safari"));
    await r.advance(VOICE_FINAL_WAIT_MS);
    expect(r.delivered).toEqual([expect.objectContaining({ utterance: 1, text: "open Safari" })]);
    r.streams[0]!.emit({ t: "open", voice: "voice-1", model: "gpt-live-1.2" });
    await flush();
    // The next utterance opens before GPT-Live sent anything for the backlog of the first.
    r.relay.utteranceOpened();
    r.streams[0]!.emit({ t: "transcript", item: 1, text: "Open Safari.", final: false });
    r.streams[0]!.emit({ t: "transcript", item: 1, text: "Open Safari.", final: true });
    r.streams[0]!.emit({ t: "transcript", item: 2, text: "Close it.", final: false });
    r.take(final(2, "close it"));
    r.streams[0]!.emit({ t: "transcript", item: 2, text: "Close it.", final: true });
    await flush();
    expect(r.delivered[1]).toEqual(
      expect.objectContaining({ utterance: 2, text: "Close it.", speech: "openai-live" }),
    );
  });

  it("shows no slow note when the next utterance releases a waiting final", async () => {
    const r = rig();
    await r.opened();
    r.relay.utteranceOpened();
    r.take(final(1, "scroll down"));
    r.relay.utteranceOpened();
    expect(r.delivered).toEqual([expect.objectContaining({ text: "scroll down" })]);
    expect(r.note).not.toHaveBeenCalled();
  });

  it("takes a corrected final for an utterance a waiting turn has not used yet", async () => {
    const r = rig();
    await r.opened();
    r.relay.utteranceOpened();
    r.streams[0]!.emit({ t: "transcript", item: 1, text: "Open main dot py in VS", final: false });
    r.streams[0]!.emit({ t: "transcript", item: 1, text: "Open main dot py in VS", final: true });
    r.streams[0]!.emit({
      t: "transcript",
      item: 1,
      text: "Open main dot py in VS Code",
      final: true,
    });
    r.take(final(1, "open main dot pie in vs code"));
    expect(r.delivered).toEqual([
      expect.objectContaining({ text: "Open main dot py in VS Code", speech: "openai-live" }),
    ]);
  });

  it("answers a released line false when the server did not take it, so this Mac speaks it", async () => {
    const r = rig();
    await r.opened();
    r.relay.utteranceOpened();
    r.take(final(1, "open safari"));
    r.streams[0]!.emit({ t: "transcript", item: 1, text: "Open Safari.", final: true });
    r.server.voiceSend.mockImplementationOnce(async (body: Send) => {
      r.sent.push(body);
      return { ok: false, error: "not_found" } as never;
    });
    expect(await r.relay.say("Opened Safari.").taken).toBe(false);
    // A line still queued when the session ends is spoken on this Mac too.
    r.holdSends(true);
    r.relay.input(pcm(960));
    const queued = r.relay.say("Opened it.");
    r.streams[0]!.end({ ok: true, end: "idle" });
    await flush();
    expect(await queued.taken).toBe(false);
    expect(await queued.heard).toBe(false);
  });

  it("reads a voice stream longer than a turn may be, and only up to its end line", async () => {
    const stream = (body: string) =>
      new LiveAgentServer({
        place: async () => ({ httpBaseUrl: new URL("http://127.0.0.1:3773"), proof: "test-proof" }),
        token: async () => "test-token",
        fetch: async () =>
          new Response(body, { status: 200, headers: { "content-type": "application/x-ndjson" } }),
      });
    const audio = `${JSON.stringify({ t: "audio", seq: 1, pcm: pcm(9_600) })}\n`;
    const open = `${JSON.stringify({ t: "open", voice: "voice-1", model: "gpt-live-1.2" })}\n`;
    const end = `${JSON.stringify({ t: "end", reason: "idle" })}\n`;
    // 120 audio lines are about 1.5 MiB, more than a turn stream may carry.
    const long = open + audio.repeat(120) + end;
    expect(long.length).toBeGreaterThan(1024 * 1024);
    const chunks: Chunk[] = [];
    expect(
      await stream(long).voice(grant.session, new AbortController().signal, (c) => chunks.push(c)),
    ).toEqual({
      ok: true,
      end: "idle",
    });
    expect(chunks).toHaveLength(122);
    const read = (body: string) =>
      stream(body).voice(grant.session, new AbortController().signal, () => undefined);
    expect(await read(open)).toEqual({ ok: false, error: "no_end" });
    expect(await read(open + end + open)).toEqual({ ok: false, error: "malformed" });
  });
});
