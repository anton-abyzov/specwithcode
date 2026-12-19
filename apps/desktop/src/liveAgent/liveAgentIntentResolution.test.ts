/**
 * Typed-request intent resolution regressions for M3-09 (1955-jarvis-m3-test-fixes, T-09 / AC-09):
 * verifies typed text separately from speech recognition, confirming that clearly named Persi
 * GitHub destinations open directly without needless repository clarification while genuinely
 * ambiguous requests, unrelated repositories, local folders named "releases", and sensitive
 * action confirmations keep their existing behavior.
 */
import type {
  AgentCommand,
  HelperReplyOp,
  LiveAgentCapability,
  LiveAgentGrant,
  LiveAgentPermissions,
  LiveAgentStreamChunk,
  LiveAgentTurnRequest,
  ObserveFrame,
} from "@specweave-studio/shared/liveAgent/protocol";
import { describe, expect, it, vi } from "vite-plus/test";

import { LiveAgentLoop, type LoopServer, type TimingRow } from "./liveAgentLoop.ts";
import type { HelperRequestBody } from "./LiveAgentPipe.ts";
import type { TurnResult } from "./LiveAgentServer.ts";

type Answer = (body: HelperRequestBody) => Record<string, unknown>;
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

const grant: LiveAgentGrant = {
  share: { kind: "screen" },
  session: "session-m3-09",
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

const defaultFrame = (over: Partial<ObserveFrame> = {}) => ({
  obs: "obs-1",
  controlsComplete: true,
  frame: { jpeg: "AAAA", width: 1280, height: 800 },
  t: 10,
  cursor: { x: 100, y: 200 },
  app: { name: "Safari", bundleId: "com.apple.Safari", pid: 7 },
  window: null,
  focused: null,
  elements: [{ n: 1, role: "AXButton", name: "Delete release", x: 600, y: 400, w: 120, h: 32 }],
  ...over,
});

const MAC_APPS = [
  { bundleId: "com.apple.Safari", names: ["Safari"], running: true },
  { bundleId: "com.google.Chrome", names: ["Google Chrome", "Chrome"], running: false },
  { bundleId: "com.apple.finder", names: ["Finder"], running: true },
  { bundleId: "dev.persi.desktop", names: ["Persi"], running: true },
];

const LOCAL_PROJECTS = [
  { name: "releases", path: "/Users/someone/code/releases" },
  { name: "persi", path: "/Users/someone/code/persi" },
];

function typedRig(
  options: {
    turns?: TurnScript[];
    answers?: Partial<Record<HelperReplyOp, Answer>>;
    capabilities?: readonly LiveAgentCapability[];
  } = {},
) {
  const clock = { now: 1_000 };
  const sent: HelperRequestBody[] = [];
  const rows: TimingRow[] = [];
  const turnRequests: LiveAgentTurnRequest[] = [];
  const scripts = [...(options.turns ?? [])];

  const defaults: Record<HelperReplyOp, Answer> = {
    hello: () => ({ version: 1, capabilities: options.capabilities ?? ["apps", "folders"] }),
    permissions: () => ({ permissions: granted }),
    start: () => ({ started: true }),
    observe: () => defaultFrame(),
    act: () => ({ outcome: "done", t: 20 }),
    waitChange: () => ({ changed: true, atTarget: true, t: 30 }),
    fly: () => ({ landed: true }),
    ink: () => ({ drawn: true, t: 25 }),
    confirm: () => ({ answer: "cancel" }),
    handoff: () => ({ answer: "cancel", text: "" }),
    say: () => ({ spoken: true, t: 26 }),
    cancel: () => ({ stopped: true, released: true }),
    apps: () => ({ apps: MAC_APPS }),
    folders: () => ({ folders: [] }),
    facts: () => ({ error: "unsupported" }),
    hitTest: () => ({ error: "unsupported" }),
    listen: () => ({ error: "unsupported" }),
    windowTargets: () => ({ error: "unsupported" }),
    selectWindow: () => ({ error: "unsupported" }),
    showInput: () => ({ shown: true }),
    recordable: (body) => ({ on: body.op === "recordable" && body.on }),
    textWindow: (body) => ({ visible: body.op === "textWindow" && body.visible }),
    speechKey: () => ({ error: "unsupported" }),
    labels: () => ({ error: "unsupported" }),
  };

  const server: LoopServer = {
    turn: vi.fn(async (request, signal, onChunk) => {
      turnRequests.push(request);
      return (scripts.shift() ?? stream())(onChunk, signal);
    }),
    decide: vi.fn(async () => null),
    handoff: vi.fn(async () => ({ ok: false }) as const),
    handoffStatus: vi.fn(async () => ({ ok: false }) as const),
    projects: vi.fn(async () => ({ ok: true as const, value: { projects: LOCAL_PROJECTS } })),
  };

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
        notify: () => true,
      },
      server,
      capabilities: options.capabilities ?? ["apps", "folders"],
      grants: { grant, check: async () => true },
      speak: false,
      confirmSeconds: 8,
      now: () => clock.now,
      after: () => () => undefined,
      record: (row) => {
        if (row.scope === "request") rows.push(row);
      },
      lost: vi.fn(),
      modeChanged: vi.fn(),
      requestId: () => "request-m3-09",
    },
    "act",
  );

  const acts = (): AgentCommand[] =>
    sent
      .filter((body): body is Extract<HelperRequestBody, { op: "act" }> => body.op === "act")
      .map((body) => body.command);

  const says = (): string[] =>
    sent
      .filter((body): body is Extract<HelperRequestBody, { op: "say" }> => body.op === "say")
      .map((body) => body.text);

  const confirms = () =>
    sent.filter(
      (body): body is Extract<HelperRequestBody, { op: "confirm" }> => body.op === "confirm",
    );

  const typed = (text: string) => loop.handle({ event: "typed", text });

  return { loop, server, sent, rows, turnRequests, acts, says, confirms, typed };
}

describe("typed intent resolution for Persi GitHub destinations (M3-09)", () => {
  it("opens Persi's GitHub releases page directly for typed requests without planner clarification", async () => {
    for (const text of [
      "Open GitHub releases page as for Persi",
      "Open GitHub releases page for Persi",
      "Open Persi's GitHub releases page",
      "Open Persi releases page on GitHub",
      "Open releases page for Persi",
      "Open GitHub releases page as for Persi in Chrome",
    ]) {
      const r = typedRig();
      r.typed(text);
      await vi.waitFor(() => expect(r.rows).toHaveLength(1));
      expect(r.rows[0], text).toMatchObject({ source: "typed", outcome: "done" });
      expect(r.acts(), text).toEqual([
        {
          verb: "visit",
          url: "https://github.com/anton-abyzov/persi/releases",
          app: text.endsWith("in Chrome") ? "Google Chrome" : null,
        },
      ]);
      expect(r.server.turn, text).not.toHaveBeenCalled();
      expect(r.says(), text).toEqual([]);
    }
  });

  it("opens Persi's GitHub repository directly when GitHub is named, while keeping app and local folder opens intact", async () => {
    const github = typedRig();
    github.typed("Open Persi on GitHub");
    await vi.waitFor(() => expect(github.rows).toHaveLength(1));
    expect(github.acts()).toEqual([
      { verb: "visit", url: "https://github.com/anton-abyzov/persi", app: null },
    ]);
    expect(github.server.turn).not.toHaveBeenCalled();

    // "Open Persi" stays subject to the app safety rule (refused), never redirected to GitHub.
    const app = typedRig();
    app.typed("Open Persi");
    await vi.waitFor(() => expect(app.rows).toHaveLength(1));
    expect(app.rows[0]).toMatchObject({ outcome: "refused" });
    expect(app.acts()).toEqual([]);
    expect(app.server.turn).not.toHaveBeenCalled();

    const folder = typedRig();
    folder.typed("Open the releases folder");
    await vi.waitFor(() => expect(folder.rows).toHaveLength(1));
    expect(folder.acts()).toEqual([
      { verb: "openFolder", path: "/Users/someone/code/releases", app: null },
    ]);
    expect(folder.server.turn).not.toHaveBeenCalled();

    const localRepo = typedRig();
    localRepo.typed("Open the Persi repo");
    await vi.waitFor(() => expect(localRepo.rows).toHaveLength(1));
    expect(localRepo.acts()).toEqual([
      { verb: "openFolder", path: "/Users/someone/code/persi", app: null },
    ]);
    expect(localRepo.server.turn).not.toHaveBeenCalled();
  });

  it("still sends genuinely ambiguous and unrelated repository requests to the planner", async () => {
    for (const text of [
      "Open GitHub releases page",
      "Open GitHub releases page for React",
      "Open GitHub releases for Percy",
    ]) {
      const r = typedRig({
        turns: [stream('say "Which GitHub repository do you want?"\ndone')],
      });
      r.typed(text);
      await vi.waitFor(() => expect(r.rows).toHaveLength(1));
      expect(r.server.turn, text).toHaveBeenCalledTimes(1);
      expect(r.acts(), text).toEqual([]);
      expect(r.says(), text).toEqual(["Which GitHub repository do you want?"]);
    }
  });

  it("preserves confirmation gates for sensitive typed actions on Persi releases", async () => {
    const r = typedRig({
      turns: [stream("press #1\ndone")],
    });
    r.typed("Open GitHub releases page for Persi and delete the latest release");
    await vi.waitFor(() => expect(r.rows).toHaveLength(1));
    expect(r.server.turn).toHaveBeenCalledTimes(1);
    expect(r.confirms()).toHaveLength(1);
    expect(r.acts()).toEqual([]);
  });
});
