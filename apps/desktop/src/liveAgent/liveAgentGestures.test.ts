// @effect-diagnostics nodeBuiltinImport:off -- The pipe rig uses a Node duplex socket.
// @effect-diagnostics globalTimers:off -- The fake clock runs short loop waits on the next tick.
/**
 * Drag, draw, handwriting, screen writing and window places through the desktop loop, with a fake
 * helper and a scripted planner (t83 contract, lanes D1 and S). No screen, pointer or helper runs.
 */
import * as NodeStream from "node:stream";

import { handwriteCommands } from "@specweave-studio/shared/liveAgent/handwriting";
import {
  LIVE_AGENT_PROTOCOL_VERSION,
  encodeHelperMessage,
  type AgentCommand,
  type HelperReplyOp,
  type LiveAgentCapability,
  type LiveAgentGrant,
  type LiveAgentMode,
  type LiveAgentStreamChunk,
  type LiveAgentTurnRequest,
  type ObserveFrame,
} from "@specweave-studio/shared/liveAgent/protocol";
import {
  dragPlan,
  drawPlan,
  gestureReplyMs,
  stopRelease,
} from "@specweave-studio/shared/liveAgent/strokes";
import { describe, expect, it, vi } from "vite-plus/test";

import {
  drawingApps,
  heldButtonsText,
  isDrawingRequest,
  resolvePlace,
} from "./liveAgentGestures.ts";
import { LiveAgentLoop, type TimingRow } from "./liveAgentLoop.ts";
import { LiveAgentPipe, replyTimeoutMs, type HelperRequestBody } from "./LiveAgentPipe.ts";
import type { TurnResult } from "./LiveAgentServer.ts";

const flush = () => new Promise<void>((resolve) => setImmediate(resolve));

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

/** A synthetic Mac: no real person's apps. */
const INDEX = [
  { bundleId: "com.google.Chrome", names: ["Google Chrome"], running: true },
  { bundleId: "com.tinyspeck.slackmacgap", names: ["Slack"], running: true },
  { bundleId: "com.sublimetext.4", names: ["Sublime Text"], running: true },
  { bundleId: "com.apple.Terminal", names: ["Terminal"], running: true },
  { bundleId: "com.apple.freeform", names: ["Freeform"], running: false },
  { bundleId: "org.krita", names: ["krita"], running: false },
  { bundleId: "com.example.katana", names: ["Katana"], running: false },
];

const GESTURES: LiveAgentCapability[] = [
  "apps",
  "waitTarget",
  "drag",
  "draw",
  "inkText",
  "inkPath",
  "inkStay",
  "place",
  "hitTest",
  "windowFrame",
];

const WINDOW = { id: 4, title: "Board", frame: { x: 0, y: 40, w: 1280, h: 760 } };

const look = (over: Partial<ObserveFrame> = {}) => ({
  obs: "obs-1",
  controlsComplete: true,
  frame: { jpeg: "AAAA", width: 1280, height: 800 },
  t: 10,
  cursor: { x: 100, y: 200 },
  app: { name: "Google Chrome", bundleId: "com.google.Chrome", pid: 7 },
  window: WINDOW,
  focused: null,
  elements: [{ n: 1, role: "AXGroup", name: "Canvas", x: 40, y: 80, w: 1200, h: 680 }],
  ...over,
});

type Answer = (body: HelperRequestBody) => object | Promise<object>;

const DEFAULTS: Record<HelperReplyOp, Answer> = {
  hello: () => ({ version: LIVE_AGENT_PROTOCOL_VERSION, capabilities: [], permissions: {} }),
  permissions: () => ({ permissions: {} }),
  start: () => ({ started: true }),
  observe: () => look(),
  act: () => ({ outcome: "done", t: 20 }),
  waitChange: () => ({ changed: true, atTarget: true, t: 30 }),
  fly: () => ({ landed: true }),
  ink: () => ({ drawn: true, t: 25 }),
  confirm: () => ({ answer: "approve" }),
  handoff: () => ({ answer: "cancel", text: "" }),
  say: () => ({ spoken: true, t: 26 }),
  cancel: () => ({ stopped: true, released: true }),
  apps: () => ({ generation: 1, apps: INDEX }),
  folders: () => ({ folders: [], complete: true }),
  facts: () => ({ error: "unsupported" }),
  hitTest: () => ({ error: "unsupported" }),
  listen: () => ({ error: "unsupported" }),
  windowTargets: () => ({ error: "unsupported" }),
  selectWindow: () => ({ error: "unsupported" }),
  showInput: () => ({ shown: true }),
  recordable: () => ({ error: "unsupported" }),
  textWindow: () => ({ error: "unsupported" }),
  heard: () => ({ error: "unsupported" }),
  speechKey: () => ({ error: "unsupported" }),
  voicePlay: () => ({ error: "unsupported" }),
  voiceStop: () => ({ error: "unsupported" }),
  labels: () => ({ error: "unsupported" }),
};

type Script = (onChunk: (chunk: LiveAgentStreamChunk) => void) => Promise<TurnResult>;
const reply =
  (...lines: string[]): Script =>
  async (onChunk) => {
    onChunk({ t: "text", v: lines.map((line) => `${line}\n`).join("") });
    return { ok: true, end: { reason: "stop" } };
  };

function rig(
  options: {
    mode?: LiveAgentMode;
    capabilities?: readonly LiveAgentCapability[];
    answers?: Partial<Record<HelperReplyOp, Answer>>;
    turns?: Script[];
  } = {},
) {
  const sent: HelperRequestBody[] = [];
  const rows: TimingRow[] = [];
  const turnRequests: LiveAgentTurnRequest[] = [];
  const scripts = [...(options.turns ?? [])];
  const clock = { now: 1_000 };
  const server = {
    turn: vi.fn(
      async (
        request: LiveAgentTurnRequest,
        _signal: AbortSignal,
        onChunk: (chunk: LiveAgentStreamChunk) => void,
      ) => {
        turnRequests.push(request);
        return (scripts.shift() ?? reply("done"))(onChunk);
      },
    ),
    decide: vi.fn(async () => null),
    handoff: vi.fn(async () => ({ ok: false }) as const),
    handoffStatus: vi.fn(async () => ({ ok: false }) as const),
  };
  const loop = new LiveAgentLoop(
    {
      helper: {
        request: (body) => {
          sent.push(body);
          const answer = options.answers?.[body.op] ?? DEFAULTS[body.op];
          return Promise.resolve(answer(body)).then(
            (value) => ({ id: sent.length, op: body.op, ...value }) as never,
          );
        },
        notify: () => true,
      },
      server,
      capabilities: options.capabilities ?? GESTURES,
      grants: { grant, check: async () => true },
      speak: false,
      confirmSeconds: 8,
      now: () => clock.now,
      // Short waits run at once on the fake clock; the request's own deadlines never fire here.
      after: (ms, run) => {
        if (ms > 5_000) return () => undefined;
        const timer = setTimeout(() => {
          clock.now += ms;
          run();
        }, 0);
        return () => clearTimeout(timer);
      },
      record: (row) => {
        if (row.scope !== "act") rows.push(row);
      },
      lost: vi.fn(),
      modeChanged: vi.fn(),
      requestId: () => "request-0001",
    },
    options.mode ?? "act",
  );
  const acts = () =>
    sent.flatMap((body) => (body.op === "act" ? [body.command] : [])) as AgentCommand[];
  const says = () => sent.flatMap((body) => (body.op === "say" ? [body.text] : []));
  const ops = () => sent.map((body) => body.op);
  const typed = (text: string) => loop.handle({ event: "typed", text });
  const done = () => vi.waitFor(() => expect(rows).toHaveLength(1));
  return { loop, sent, rows, turnRequests, server, acts, says, ops, typed, done };
}

describe("handwrite and draw", () => {
  it("runs handwrite as the draw acts the grammar made, and keeps one history line", async () => {
    const r = rig({
      turns: [reply('handwrite 200 200 600 200 "HELLO"'), reply("done")],
    });
    r.typed("write hello on the board by hand");
    await r.done();
    const expected = handwriteCommands(
      "HELLO",
      { x: 200, y: 200, w: 600, h: 200 },
      {
        slant: 8,
        speed: 700,
      },
    );
    expect(r.acts()).toEqual(expected);
    expect(expected.every((c) => c.source === "handwrite" && c.chars === 5)).toBe(true);
    // The pointer flies to the first stroke before it goes down.
    const fly = r.sent.find((body) => body.op === "fly");
    expect(fly).toMatchObject({
      x: expected[0]!.strokes[0]![0]!.x,
      y: expected[0]!.strokes[0]![0]!.y,
    });
    // The next turn reads the handwrite line, never thousands of stroke points.
    const history = r.turnRequests[1]!.history.map((h) => h.line);
    expect(history).toEqual(["handwrite 200 200 600 200 [5 characters]"]);
    expect(r.turnRequests[1]!.feedback).toContain("Compare the drawing");
    expect(r.rows[0]).toMatchObject({ outcome: "done", tried: ["draw"] });
  });

  it("splits a long handwriting into parts and names each in the history", async () => {
    // Over 64 strokes: two draw commands.
    const text = "HELLO WORLD THIS IS A LONG LINE OF TEXT TO WRITE BY HAND 0123456789 ABCDEFGHIJ";
    const r = rig({ turns: [reply(`handwrite 20 100 1240 600 "${text}"`), reply("done")] });
    r.typed("write the pangram by hand");
    await r.done();
    const parts = handwriteCommands(text, { x: 20, y: 100, w: 1240, h: 600 }, { slant: 8 });
    expect(parts.length).toBeGreaterThan(1);
    expect(r.acts()).toEqual(parts);
    const history = r.turnRequests[1]!.history.map((h) => h.line);
    expect(history).toHaveLength(parts.length);
    expect(history[1]).toBe(
      `handwrite 20 100 1240 600 [${text.length} characters] (part 2 of ${parts.length})`,
    );
  });

  it("finishes a drawing in one turn when the planner writes done, and offers one correction when it omits done", async () => {
    const oneTurn = rig({
      turns: [reply('draw "M100 100 L300 100 L300 300 Z"', "done")],
    });
    oneTurn.typed("draw a triangle");
    await oneTurn.done();
    expect(oneTurn.server.turn).toHaveBeenCalledTimes(1);
    expect(oneTurn.rows[0]).toMatchObject({ outcome: "done" });

    const r = rig({
      turns: [
        reply('draw "M100 100 L300 100 L300 300 Z"'),
        reply('draw "M300 300 L100 300"'),
        reply("done"),
      ],
    });
    r.typed("draw a square");
    await r.done();
    expect(r.server.turn).toHaveBeenCalledTimes(3);
    expect(r.turnRequests[1]!.feedback).toContain("correct it once");
    expect(r.turnRequests[2]!.feedback).toContain("The drawing was checked once");
    // The change wait looks at the drawing's own box.
    const wait = r.sent.find((body) => body.op === "waitChange");
    expect(wait).toMatchObject({ region: { x: 100, y: 100, w: 201, h: 201 } });
    expect(r.rows[0]).toMatchObject({ outcome: "done" });
  });

  it("refuses a draw on a helper without the capability before anything posts", async () => {
    const r = rig({
      capabilities: ["apps", "waitTarget"],
      turns: [reply('draw "M100 100 L300 100"'), reply('say "I cannot draw here."', "done")],
    });
    r.typed("draw a line");
    await r.done();
    expect(r.acts()).toEqual([]);
    expect(r.turnRequests[0]!.gestures).toBeUndefined();
    expect(r.turnRequests[1]!.history[0]).toMatchObject({
      outcome: "rejected",
      reason: "this Mac cannot draw yet",
    });
  });

  it.each([
    [
      "a terminal",
      { app: { name: "Terminal", bundleId: "com.apple.Terminal", pid: 9 } },
      "never draws in a terminal",
    ],
    [
      "a messaging app",
      { app: { name: "Messages", bundleId: "com.apple.MobileSMS", pid: 9 } },
      "never draws in a messaging app",
    ],
    [
      "outside the window",
      { window: { ...WINDOW, frame: { x: 0, y: 400, w: 1280, h: 400 } } },
      "draws only inside the front window",
    ],
  ])("denies drawing in %s", async (_name, over, reason) => {
    const r = rig({
      answers: { observe: () => look(over) },
      turns: [reply('draw "M100 100 L300 100"')],
    });
    r.typed("draw a line");
    await vi.waitFor(() => expect(r.server.turn).toHaveBeenCalledTimes(2));
    expect(r.acts()).toEqual([]);
    expect(r.turnRequests[1]!.history[0]).toMatchObject({ outcome: "denied", reason });
    r.loop.close();
  });

  it("hands a signature to the person in one line", async () => {
    const r = rig({
      answers: {
        observe: () =>
          look({
            elements: [
              { n: 1, role: "AXGroup", name: "Draw your signature", x: 40, y: 80, w: 1200, h: 680 },
            ],
          }),
      },
      turns: [reply('handwrite 200 200 600 200 "JANE"')],
    });
    r.typed("sign it for me by hand");
    await r.done();
    expect(r.acts()).toEqual([]);
    expect(r.says()).toEqual(["This one is yours. A signature has to come from you."]);
    expect(r.server.turn).toHaveBeenCalledTimes(1);
    expect(r.rows[0]).toMatchObject({ outcome: "refused" });
  });

  it("previews handwriting once in a dry run and never runs it in Guide", async () => {
    const dry = rig({
      mode: "dry-run",
      turns: [reply('handwrite 20 100 1240 600 "THE QUICK BROWN FOX JUMPS OVER THE LAZY DOG"')],
    });
    dry.typed("write it by hand");
    await dry.done();
    expect(
      dry.sent
        .filter((body) => body.op === "act")
        .every((body) => body.op === "act" && body.dryRun),
    ).toBe(true);
    expect(dry.says().at(-1)).toBe("I would write 43 characters by hand.");
    const guide = rig({
      mode: "guide",
      turns: [reply('handwrite 200 200 600 200 "HI"'), reply("done")],
    });
    guide.typed("write hi by hand");
    await vi.waitFor(() => expect(guide.server.turn).toHaveBeenCalled());
    await flush();
    expect(guide.acts()).toEqual([]);
    guide.loop.close();
  });

  it("tells the planner which extra lines run here and which drawing apps are installed", async () => {
    const r = rig({ turns: [reply('say "Opening Krita."', "done")] });
    r.typed("draw a cat");
    await r.done();
    expect(r.turnRequests[0]!.gestures).toEqual([
      "drag",
      "draw",
      "inkText",
      "inkPath",
      "inkStay",
      "place",
    ]);
    // Freeform is the prompt's own fallback; it is not listed as an installed choice.
    expect(r.turnRequests[0]!.drawingApps).toEqual(["krita"]);
    const plain = rig({ turns: [reply("done")] });
    plain.typed("scroll the page a bit");
    await plain.done();
    expect(plain.turnRequests[0]?.drawingApps).toBeUndefined();
  });
});

describe("drag", () => {
  it("drags inside the window with no hit test and no expect", async () => {
    const r = rig({ turns: [reply("drag 100 120 900 120"), reply("done")] });
    r.typed("move the card to done");
    await r.done();
    expect(r.ops()).not.toContain("hitTest");
    expect(r.acts()).toEqual([
      {
        verb: "drag",
        x1: 100,
        y1: 120,
        x2: 900,
        y2: 120,
        via: [],
        button: "left",
        holdMs: 120,
        ms: null,
        mods: [],
      },
    ]);
    // The pointer flies to the drag's start.
    expect(r.sent.find((body) => body.op === "fly")).toMatchObject({ x: 100, y: 120 });
  });

  it("reads a drop outside the window first and sends what it must still show", async () => {
    const r = rig({
      answers: {
        observe: () => look({ window: { ...WINDOW, frame: { x: 0, y: 40, w: 640, h: 760 } } }),
        hitTest: () => ({
          bundleId: "com.apple.Notes",
          role: "AXTextArea",
          name: "Note body",
          inWindow: false,
        }),
      },
      turns: [reply("drag 100 120 900 120"), reply("done")],
    });
    r.typed("drag the picture into my note");
    await r.done();
    const hit = r.sent.find((body) => body.op === "hitTest");
    expect(hit).toEqual({ op: "hitTest", obs: "obs-1", x: 900, y: 120 });
    // Another app at the drop: the person approves first, then the act carries `expect`.
    expect(r.ops().indexOf("confirm")).toBeGreaterThan(r.ops().indexOf("hitTest"));
    expect(r.acts()[0]).toMatchObject({
      verb: "drag",
      expect: { bundleId: "com.apple.Notes", role: "AXTextArea", name: "Note body" },
    });
  });

  it.each([
    [
      "a terminal",
      { bundleId: "com.apple.Terminal", role: "AXTextArea", name: "shell", inWindow: false },
      "never drops into a terminal",
    ],
    [
      "the address bar",
      {
        bundleId: "com.google.Chrome",
        role: "AXTextField",
        name: "Address and search bar",
        inWindow: false,
      },
      "never drops onto the address bar or tabs",
    ],
  ])("denies a drop onto %s", async (_name, hit, reason) => {
    const r = rig({
      answers: {
        observe: () => look({ window: { ...WINDOW, frame: { x: 0, y: 40, w: 640, h: 760 } } }),
        hitTest: () => hit,
      },
      turns: [reply("drag 100 120 900 120")],
    });
    r.typed("drag it over there");
    await vi.waitFor(() => expect(r.server.turn).toHaveBeenCalledTimes(2));
    expect(r.acts()).toEqual([]);
    expect(r.turnRequests[1]!.history[0]).toMatchObject({ outcome: "denied", reason });
    r.loop.close();
  });

  it("refuses a drop outside the window when this Mac cannot check it", async () => {
    const r = rig({
      capabilities: ["apps", "drag", "windowFrame"],
      answers: {
        observe: () => look({ window: { ...WINDOW, frame: { x: 0, y: 40, w: 640, h: 760 } } }),
      },
      turns: [reply("drag 100 120 900 120")],
    });
    r.typed("drag it over there");
    await vi.waitFor(() => expect(r.server.turn).toHaveBeenCalledTimes(2));
    expect(r.acts()).toEqual([]);
    expect(r.turnRequests[1]!.feedback).toContain("cannot check a drop outside the front window");
    r.loop.close();
  });

  it("asks before a file goes to the Trash, and stops when the person declines", async () => {
    const r = rig({
      answers: {
        observe: () =>
          look({
            app: { name: "Finder", bundleId: "com.apple.finder", pid: 3 },
            window: { id: 2, title: "Documents", frame: { x: 0, y: 0, w: 1280, h: 700 } },
            elements: [{ n: 1, role: "AXImage", name: "report.pdf", x: 80, y: 80, w: 60, h: 60 }],
          }),
        hitTest: () => ({
          bundleId: "com.apple.dock",
          role: "AXDockItem",
          name: "Trash",
          inWindow: false,
        }),
        confirm: () => ({ answer: "cancel" }),
      },
      turns: [reply("drag 100 100 1200 780")],
    });
    r.typed("throw report.pdf away");
    await r.done();
    const confirm = r.sent.find((body) => body.op === "confirm");
    expect((confirm as { text: string }).text).toMatch(/^Move “report\.pdf” to the Trash/);
    expect(r.acts()).toEqual([]);
    expect(r.rows[0]).toMatchObject({ outcome: "stopped" });
  });

  it.each(["I'm not a robot", "Slide to verify"])(
    "hands a human check (%s) to the person and posts nothing",
    async (name) => {
      const r = rig({
        answers: {
          observe: () =>
            look({ elements: [{ n: 1, role: "AXSlider", name, x: 80, y: 100, w: 400, h: 40 }] }),
        },
        turns: [reply("drag 100 120 460 120")],
      });
      r.typed("get past the check");
      await r.done();
      expect(r.acts()).toEqual([]);
      expect(r.says()).toEqual(["This one is yours. It checks that a person is here."]);
      expect(r.rows[0]).toMatchObject({ outcome: "refused" });
    },
  );

  it("treats a helper's human check refusal the same way", async () => {
    const r = rig({
      answers: { act: () => ({ outcome: "refused", reason: "human_check", t: 20 }) },
      turns: [reply("drag 100 120 460 120")],
    });
    r.typed("move the slider");
    await r.done();
    expect(r.says()).toEqual(["This one is yours. It checks that a person is here."]);
    expect(r.server.turn).toHaveBeenCalledTimes(1);
  });

  it("asks before a role change, as for any click", async () => {
    const r = rig({
      answers: {
        observe: () =>
          look({
            elements: [
              { n: 1, role: "AXButton", name: "Make admin", x: 80, y: 100, w: 120, h: 30 },
            ],
          }),
        confirm: () => ({ answer: "cancel" }),
      },
      turns: [reply("press #1")],
    });
    r.typed("make Sam an admin");
    await r.done();
    expect(r.ops()).toContain("confirm");
    expect(r.acts()).toEqual([]);
  });
});

describe("release on stop, takeover, error and exit", () => {
  it("cancels a drag in flight on a takeover and posts nothing after it", async () => {
    const answered = Promise.withResolvers<object>();
    const r = rig({
      answers: { act: () => answered.promise },
      turns: [reply("drag 100 120 900 120", "click 50 50")],
    });
    r.typed("move the card");
    await vi.waitFor(() => expect(r.acts()).toHaveLength(1));
    r.loop.handle({ event: "takeover" });
    await flush();
    expect(r.ops()).toContain("cancel");
    // The helper lets go where the contract says: Esc, then up at the drag's start.
    const plan = dragPlan(r.acts()[0] as Extract<AgentCommand, { verb: "drag" }>);
    expect(stopRelease("drag", plan, 10)).toEqual({ escape: true, x: 100, y: 120 });
    answered.resolve({ outcome: "unknown_effect", reason: "released_mid_drag", t: 40 });
    await flush();
    await flush();
    expect(r.acts()).toHaveLength(1);
    r.loop.close();
  });

  it("says a gesture stopped part way and ends the request without another act", async () => {
    const r = rig({
      answers: { act: () => ({ outcome: "unknown_effect", reason: "released_mid_drag", t: 40 }) },
      turns: [reply('draw "M100 100 L600 100"', "click 50 50")],
    });
    r.typed("draw a line");
    await r.done();
    expect(r.acts()).toHaveLength(1);
    expect(r.says()).toEqual([
      "I stopped part way and let go of the mouse button. Check the screen.",
    ]);
    expect(r.rows[0]).toMatchObject({ outcome: "unverified" });
    // A stopped stroke ends where it was, never at the live pointer.
    const command = r.acts()[0] as Extract<AgentCommand, { verb: "draw" }>;
    const plan = drawPlan(command.strokes, command.speed);
    const at = plan.events.findIndex((event) => event.kind === "drag") + 5;
    expect(stopRelease("draw", plan, at + 1)).toMatchObject({
      escape: false,
      x: plan.events[at]!.x,
    });
  });

  it("names the mouse button when the helper goes away during a drag", async () => {
    const socket = new NodeStream.Duplex({ read() {}, write: (_c, _e, done) => done() });
    const closes: { actOpen: boolean; buttons: readonly string[] }[] = [];
    const pipe = new LiveAgentPipe(socket, {
      onEvent: () => undefined,
      onClose: (_reason, info) => closes.push(info),
    });
    const drag: AgentCommand = {
      verb: "drag",
      x1: 1,
      y1: 2,
      x2: 300,
      y2: 400,
      via: [],
      button: "right",
      holdMs: 120,
      ms: null,
      mods: [],
    };
    const act = pipe
      .request({ op: "act", obs: "o1", command: drag, dryRun: false })
      .catch(() => "closed");
    expect(pipe.heldButtons).toEqual(["right"]);
    socket.emit("end");
    await act;
    expect(closes).toEqual([{ actOpen: true, buttons: ["right"] }]);
    expect(heldButtonsText(["right"])).toBe(
      "Persi Jarvis stopped, but the right mouse button it pressed may still be held. Click it once to let go.",
    );
    expect(heldButtonsText([])).toBeNull();
  });

  it("a clean answer gives the button back", async () => {
    const socket = new NodeStream.Duplex({ read() {}, write: (_c, _e, done) => done() });
    const pipe = new LiveAgentPipe(socket, { onEvent: () => undefined, onClose: () => undefined });
    const draw: AgentCommand = {
      verb: "draw",
      strokes: [
        [
          { x: 1, y: 1 },
          { x: 40, y: 1 },
        ],
      ],
      speed: 700,
      source: "path",
    };
    const act = pipe.request({ op: "act", obs: "o1", command: draw, dryRun: false });
    expect(pipe.heldButtons).toEqual(["left"]);
    socket.push(encodeHelperMessage({ id: 1, op: "act", outcome: "done", t: 5 })!);
    await act;
    expect(pipe.heldButtons).toEqual([]);
    pipe.close();
  });

  it("gives drags and draws their planned time plus 2 s, and place 3 s a window", () => {
    const long: AgentCommand = {
      verb: "drag",
      x1: 0,
      y1: 0,
      x2: 1200,
      y2: 0,
      via: [],
      button: "left",
      holdMs: 3000,
      ms: 10_000,
      mods: [],
    };
    expect(replyTimeoutMs({ op: "act", obs: "o", command: long, dryRun: false })).toBe(
      gestureReplyMs(long as Extract<AgentCommand, { verb: "drag" }>),
    );
    expect(gestureReplyMs(long as Extract<AgentCommand, { verb: "drag" }>)).toBeGreaterThan(10_000);
    // A short gesture never gets less than any other act.
    const short: AgentCommand = {
      verb: "draw",
      strokes: [
        [
          { x: 1, y: 1 },
          { x: 40, y: 1 },
        ],
      ],
      speed: 700,
      source: "path",
    };
    expect(replyTimeoutMs({ op: "act", obs: "o", command: short, dryRun: false })).toBe(10_000);
    const four = {
      verb: "place" as const,
      targets: (["top-left", "top-right", "bottom-left", "bottom-right"] as const).map(
        (slot, i) => ({
          bundleId: `com.example.app${i}`,
          title: null,
          slot,
          display: "same" as const,
        }),
      ),
    };
    expect(replyTimeoutMs({ op: "act", obs: "o", command: four, dryRun: false })).toBe(12_000);
    expect(replyTimeoutMs({ op: "hitTest", obs: "o", x: 1, y: 1 })).toBe(2_000);
  });
});

describe("window places", () => {
  it("runs the place lines of one turn as one act with the bundle ids this Mac found", async () => {
    const r = rig({
      turns: [
        reply('place "Chrome" top-left', 'place "Slack" bottom-left', 'place "Sublime" right'),
        reply("done"),
      ],
    });
    r.typed("arrange my windows");
    await r.done();
    expect(r.acts()).toEqual([
      {
        verb: "place",
        targets: [
          { bundleId: "com.google.Chrome", title: null, slot: "top-left", display: "same" },
          {
            bundleId: "com.tinyspeck.slackmacgap",
            title: null,
            slot: "bottom-left",
            display: "same",
          },
          { bundleId: "com.sublimetext.4", title: null, slot: "right", display: "same" },
        ],
      },
    ]);
    expect(r.turnRequests[1]!.history.map((h) => h.line)).toEqual([
      'place "Chrome" top-left; place "Slack" bottom-left; place "Sublime" right',
    ]);
  });

  it.each([
    ['place "Katana" left', "Katana is not running. Open it first."],
    [
      'place "Chrome" left\nplace "Slack" left-two-thirds',
      "Those places do not fit: two windows would overlap.",
    ],
    ['place "Terminal" left', "A step was refused: cannot place these windows."],
  ])("moves nothing for %s", async (lines, said) => {
    const r = rig({ turns: [reply(...lines.split("\n")), reply('say "ok"', "done")] });
    r.typed("place them");
    await r.done();
    expect(r.acts()).toEqual([]);
    expect(r.turnRequests[1]!.feedback).toContain(said);
  });

  it("places a spoken window with no model call", async () => {
    const r = rig();
    r.typed("put Chrome on the left third");
    await r.done();
    expect(r.server.turn).not.toHaveBeenCalled();
    expect(r.acts()).toEqual([
      {
        verb: "place",
        targets: [
          { bundleId: "com.google.Chrome", title: null, slot: "left-third", display: "same" },
        ],
      },
    ]);
    expect(r.rows[0]).toMatchObject({ outcome: "done", tried: ["place"] });
  });

  it("finishes a spoken place when the person answers which open app", async () => {
    const apps = () => ({
      generation: 1,
      apps: [
        ...INDEX,
        { bundleId: "com.example.sketchpad", names: ["Sketch Pad"], running: true },
        { bundleId: "com.example.sketchpro", names: ["Sketch Pro"], running: true },
      ],
    });
    for (const answer of ["the second one", "Sketch Pro"]) {
      const r = rig({ answers: { apps } });
      r.typed("put Sketch on the left third");
      await r.done();
      expect(r.acts()).toEqual([]);
      expect(r.says()[0]).toContain("Say which one.");
      r.typed(answer);
      await vi.waitFor(() => expect(r.rows).toHaveLength(2));
      expect(r.server.turn, answer).not.toHaveBeenCalled();
      expect(r.acts(), answer).toEqual([
        {
          verb: "place",
          targets: [
            {
              bundleId: "com.example.sketchpro",
              title: null,
              slot: "left-third",
              display: "same",
            },
          ],
        },
      ]);
      expect(r.rows.map((row) => row.outcome)).toEqual(["asked", "done"]);
    }
    // "Open X" after the question opens X: it never moves a window.
    const r = rig({ answers: { apps } });
    r.typed("put Sketch on the left third");
    await r.done();
    r.typed("open Sketch Pro");
    await vi.waitFor(() => expect(r.rows).toHaveLength(2));
    expect(r.acts().map((c) => c.verb)).toEqual(["open"]);
  });

  it("says a spoken place cannot run on a helper without place", async () => {
    const r = rig({ capabilities: ["apps"] });
    r.typed("put Chrome on the left third");
    await r.done();
    expect(r.acts()).toEqual([]);
    expect(r.says()).toEqual(["This Mac cannot place windows yet."]);
    expect(r.server.turn).not.toHaveBeenCalled();
  });

  it("ends the turn after a window moves to another display", async () => {
    const r = rig({ turns: [reply('place "Chrome" fill on other', "click 50 50"), reply("done")] });
    r.typed("chrome goes over there, then click");
    await r.done();
    expect(r.acts().map((c) => c.verb)).toEqual(["place"]);
    expect(r.server.turn).toHaveBeenCalledTimes(2);
  });
});

describe("pure parts", () => {
  it("knows a drawing request from other words", () => {
    for (const text of ["draw a cat", "paint something", "sketch a house", "write hello by hand"])
      expect(isDrawingRequest(text), text).toBe(true);
    for (const text of ["open the drawer", "write an email", "withdraw money"])
      expect(isDrawingRequest(text), text).toBe(false);
  });

  it("lists running drawing apps first and leaves out the fallbacks", () => {
    expect(
      drawingApps([
        { bundleId: "com.apple.freeform", names: ["Freeform"], running: true },
        { bundleId: "org.krita", names: ["krita"], running: false },
        { bundleId: "com.example.paintpad", names: ["PaintPad Paint"], running: true },
        { bundleId: "com.apple.Safari", names: ["Safari"], running: true },
      ]),
    ).toEqual(["PaintPad Paint", "krita"]);
  });

  it("asks which one when two running apps fit a place name", () => {
    const plan = resolvePlace(
      [{ app: "Code", title: null, slot: "left", display: "same" }],
      [
        { bundleId: "com.microsoft.VSCode", names: ["Code"], running: true },
        { bundleId: "com.example.code", names: ["Code"], running: true },
      ],
      { name: "Safari", bundleId: "com.apple.Safari" },
    );
    expect(plan).toMatchObject({ kind: "refuse", reason: "layout_ambiguous" });
  });
});
