/**
 * The plan adapter's warm threads, rotation, streamed lines, tiers and model list, against a
 * scripted app-server on an in-memory transport. Nothing here starts Codex or reaches a network.
 */
import { describe, expect, it, vi } from "@effect/vitest";

import { parseCommandLine } from "@specweave-studio/shared/liveAgent/commandLines";
import { voiceCodexTested } from "@specweave-studio/shared/liveAgent/planStatus";

import {
  CodexPlanClient,
  LANE_IDLE_MS,
  MAX_UNUSED_WARMUPS,
  MAX_WARM_FAILURES,
  WARMUP_TEXT,
  codexArgs,
  mcpServerNames,
  codexVersion,
  limitOf,
  planCodexBinary,
  resolvePlanTier,
  testedCodexRelease,
  testedCodexVersion,
  type CodexOpen,
} from "./codexPlan.ts";
import type { PlannerEvent } from "./stream.ts";
import { planModelsOf } from "../LiveAgentPlan.ts";
import { resolveCodexReleaseAsset } from "../../provider/CodexInstallation.ts";

const USER_AGENT =
  "persi_live_agent/0.177.3 (Mac OS 27.2.1; arm64) unknown (persi_live_agent; 1.0.0)";
/** A tested client's `config/read` under the plan's arguments: every strict setting read back. */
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
const MODEL = "gpt-6.1-terra";
const SYSTEM = "fixed system text";

interface Rpc {
  readonly id?: number;
  readonly method?: string;
  readonly params?: Record<string, unknown>;
}

/** A turn the stub started; `script` messages go out at once, or later through `finish`. */
interface StartedTurn {
  readonly thread: string;
  readonly turn: string;
  readonly params: Record<string, unknown>;
  readonly warmup: boolean;
}

type Script = (turn: StartedTurn) => readonly unknown[] | null;

const MODELS = [
  {
    model: MODEL,
    displayName: "GPT-6.1 Terra",
    inputModalities: ["text", "image"],
    supportedReasoningEfforts: [{ reasoningEffort: "low" }, { reasoningEffort: "high" }],
    serviceTiers: [{ id: "priority", name: "Fast", description: "1.5x speed" }],
  },
  {
    model: "gpt-6.3-astra",
    displayName: "GPT-6.3-Astra",
    inputModalities: ["text", "image", "audio"],
    supportedReasoningEfforts: [{ reasoningEffort: "low" }],
    serviceTiers: [],
  },
  {
    model: "gpt-6-luna",
    displayName: "GPT-6-Luna",
    inputModalities: ["text", "image"],
    supportedReasoningEfforts: [{ reasoningEffort: "low" }],
  },
  {
    model: "gpt-text-only",
    inputModalities: ["text"],
    supportedReasoningEfforts: [{ reasoningEffort: "low" }],
  },
  {
    model: "gpt-hidden",
    hidden: true,
    inputModalities: ["text", "image"],
    supportedReasoningEfforts: [{ reasoningEffort: "low" }],
  },
];

/** Set as the limits value to make `account/rateLimits/read` answer an error. */
const READ_FAILS = Symbol("read fails");

function appServer(
  options: {
    readonly warmup?: Script;
    readonly screen?: Script;
    readonly models?: readonly unknown[];
    /** Hold `thread/start` replies until `releaseThreads`. */
    readonly holdThreads?: boolean;
    /** The `account/read` reply; a test may change it between checks. */
    readonly account?: { value: unknown };
    /** The `account/rateLimits/read` reply; a test may change it between reads. */
    readonly limits?: { value: unknown };
  } = {},
) {
  const seen: Rpc[] = [];
  const turns: StartedTurn[] = [];
  /** Waiters for the next request of a method. */
  const waiters: { method: string; resolve: (rpc: Rpc) => void }[] = [];
  const heldThreads: (() => void)[] = [];
  let threads = 0;
  let turnCount = 0;
  let processes = 0;
  let emit: (message: unknown) => void = () => undefined;
  let closed: () => void = () => undefined;
  const models = { data: options.models ?? MODELS };
  const open: CodexOpen = ({ line, closed: onClosed }) => {
    processes += 1;
    let alive = true;
    emit = (message) => {
      if (alive) line(JSON.stringify(message));
    };
    closed = () => {
      if (!alive) return;
      alive = false;
      onClosed();
    };
    return {
      close: () => closed(),
      write: (text) => {
        const rpc = JSON.parse(text) as Rpc;
        seen.push(rpc);
        for (const waiter of waiters.filter((each) => each.method === rpc.method)) {
          waiters.splice(waiters.indexOf(waiter), 1);
          waiter.resolve(rpc);
        }
        if (rpc.id === undefined) return;
        if (rpc.method === "thread/start") {
          threads += 1;
          const reply = {
            id: rpc.id,
            result: {
              model: rpc.params!.model,
              modelProvider: "openai",
              thread: { id: `th-${threads}` },
            },
          };
          if (options.holdThreads) heldThreads.push(() => emit(reply));
          else emit(reply);
          return;
        }
        if (rpc.method === "turn/start") {
          turnCount += 1;
          const input = rpc.params!.input as { type: string; text?: string }[];
          const started: StartedTurn = {
            thread: rpc.params!.threadId as string,
            turn: `tu-${turnCount}`,
            params: rpc.params!,
            warmup: input.length === 1 && input[0]!.text === WARMUP_TEXT,
          };
          turns.push(started);
          emit({
            id: rpc.id,
            result: { turn: { id: started.turn, status: "inProgress", items: [] } },
          });
          const script = started.warmup
            ? (options.warmup ?? answer("done"))
            : (options.screen ?? answer("click 1 2\n"));
          for (const message of script(started) ?? []) emit(message);
          return;
        }
        if (rpc.method === "account/rateLimits/read" && options.limits?.value === READ_FAILS) {
          emit({ id: rpc.id, error: { code: -32603, message: "unavailable" } });
          return;
        }
        const results: Record<string, unknown> = {
          initialize: { userAgent: USER_AGENT },
          "config/read": { config: STRICT_CONFIG },
          "account/read": options.account?.value ?? { account: { type: "chatgpt" } },
          "model/list": models,
          "account/rateLimits/read": options.limits?.value ?? {
            rateLimits: { primary: { usedPercent: 40 } },
          },
        };
        emit({ id: rpc.id, result: results[rpc.method!] ?? {} });
      },
    };
  };
  return {
    open,
    seen,
    turns,
    processes: () => processes,
    /** Sends messages as the app-server, for a turn the script held. */
    send: (messages: readonly unknown[]) => {
      for (const message of messages) emit(message);
    },
    releaseThreads: () => {
      for (const release of heldThreads.splice(0)) release();
    },
    crash: () => closed(),
    /** Resolves when the client sends the next request of this method. */
    next: (method: string) => new Promise<Rpc>((resolve) => waiters.push({ method, resolve })),
    methods: (method: string) => seen.filter((rpc) => rpc.method === method),
    unsubscribed: () =>
      seen.filter((rpc) => rpc.method === "thread/unsubscribe").map((rpc) => rpc.params!.threadId),
  };
}

/** One answer item with these deltas, then a completed turn. */
function answer(...deltas: string[]): Script {
  return ({ thread, turn }) => [
    started(thread, turn, "a1", "final_answer"),
    ...deltas.map((delta) => delta_(thread, turn, "a1", delta)),
    completedItem(thread, turn, "a1", "final_answer"),
    turnDone(thread, turn),
  ];
}

const started = (thread: string, turn: string, id: string, phase: string | null) => ({
  method: "item/started",
  params: { threadId: thread, turnId: turn, item: { type: "agentMessage", id, phase, text: "" } },
});
const delta_ = (thread: string, turn: string, itemId: string, delta: string) => ({
  method: "item/agentMessage/delta",
  params: { threadId: thread, turnId: turn, itemId, delta },
});
const completedItem = (thread: string, turn: string, id: string, phase: string | null) => ({
  method: "item/completed",
  params: { threadId: thread, turnId: turn, item: { type: "agentMessage", id, phase, text: "" } },
});
const turnDone = (thread: string, turn: string, status = "completed", error?: unknown) => ({
  method: "turn/completed",
  params: {
    threadId: thread,
    turn: { id: turn, status, ...(error === undefined ? {} : { error }) },
  },
});

const call = (overrides: Partial<{ context: string; jpeg: string; signal: AbortSignal }> = {}) => ({
  model: MODEL,
  system: SYSTEM,
  context: overrides.context ?? "request: open the first mail",
  jpeg: overrides.jpeg ?? "AAAA",
  maxOutputTokens: 600,
  signal: overrides.signal ?? new AbortController().signal,
});

const LINES = { width: 1280, height: 800, elements: [1, 2, 3], grid: false };

async function collect(events: AsyncIterable<PlannerEvent>): Promise<PlannerEvent[]> {
  const out: PlannerEvent[] = [];
  for await (const event of events) out.push(event);
  return out;
}

const texts = (events: readonly PlannerEvent[]) =>
  events.flatMap((event) => (event.type === "text" ? [event.text] : []));

async function opened(stub: ReturnType<typeof appServer>, session = "hands-session-1") {
  const client = new CodexPlanClient(stub.open, "/Users/example/plan");
  await client.openSession(session, MODEL, SYSTEM);
  await client.warmSettled(session);
  return client;
}

describe("warm threads", () => {
  it("warms one thread when the session opens, with no screen, request or personal data", async () => {
    const stub = appServer();
    const client = await opened(stub);
    expect(client.warmReady("hands-session-1")).toBe(true);
    expect(stub.turns).toHaveLength(1);
    const warm = stub.turns[0]!;
    expect(warm.warmup).toBe(true);
    // Only the fixed text: no image, no context, on the standard tier, model and effort named.
    expect(warm.params).toMatchObject({
      model: MODEL,
      effort: "low",
      serviceTierForTurn: "default",
      input: [{ type: "text", text: WARMUP_TEXT, text_elements: [] }],
    });
    expect(WARMUP_TEXT).not.toMatch(/@|\/Users\/|request:/);
    // No word of it, nor the reply it asks for, parses as a line the desktop would act on.
    for (const word of [WARMUP_TEXT, ...WARMUP_TEXT.split(/[\s:.]+/)].filter(Boolean))
      expect(["note", "prose", "reject"]).toContain(
        parseCommandLine(word, LINES, { grid: false, elements: LINES.elements }).kind,
      );
    // The thread is the same isolated kind every screen turn gets.
    expect(stub.methods("thread/start")[0]!.params).toMatchObject({
      ephemeral: true,
      sandbox: "read-only",
      approvalPolicy: "untrusted",
      baseInstructions: SYSTEM,
      config: { thread_unload_delay_secs: 0, model_reasoning_effort: "low" },
    });
    expect(client.stats).toMatchObject({ warmupsStarted: 1, warmupsReady: 1 });
    // Speech starting again finds it ready: nothing is repeated.
    expect(client.prepare("hands-session-1")).toBe("ready");
    expect(client.prepare("hands-session-1")).toBe("ready");
    expect(stub.turns).toHaveLength(1);
    // A session that is not open warms nothing.
    expect(client.prepare("hands-other-2")).toBe("off");
    expect(stub.turns).toHaveLength(1);
  });

  it("uses each warm thread for one request only, so nothing leaks into a later request", async () => {
    const stub = appServer();
    const client = await opened(stub);
    const first = await collect(
      client.run(call({ context: "request: FIRST-REQUEST", jpeg: "FIRSTJPEG" }), {
        session: "hands-session-1",
      }),
    );
    expect(first.at(-1)).toEqual({ type: "end", reason: "stop" });
    await client.warmSettled("hands-session-1");
    const second = await collect(
      client.run(call({ context: "request: SECOND-REQUEST", jpeg: "SECONDJPEG" }), {
        session: "hands-session-1",
      }),
    );
    expect(second.at(-1)).toEqual({ type: "end", reason: "stop" });
    const screens = stub.turns.filter((turn) => !turn.warmup);
    expect(screens).toHaveLength(2);
    // Both requests ran on warm threads, two different ones, and each thread saw one request.
    expect(client.stats).toMatchObject({ warmTurns: 2, freshTurns: 0 });
    expect(screens[0]!.thread).not.toBe(screens[1]!.thread);
    for (const screen of screens) {
      const onThread = stub.turns.filter((turn) => turn.thread === screen.thread);
      // The warm-up first, then this one request, then nothing.
      expect(onThread.map((turn) => turn.warmup)).toEqual([true, false]);
      expect(stub.unsubscribed()).toContain(screen.thread);
    }
    // The second request carries none of the first one.
    const body = JSON.stringify(screens[1]!.params);
    expect(body).not.toContain("FIRST-REQUEST");
    expect(body).not.toContain("FIRSTJPEG");
    // Every turn names its model, effort and tier.
    for (const screen of screens)
      expect(screen.params).toMatchObject({
        model: MODEL,
        effort: "low",
        serviceTierForTurn: "default",
      });
    // One handshake for the whole session.
    expect(stub.methods("initialize")).toHaveLength(1);
  });

  it("warms a spare while a request runs, and a request with none ready starts a new thread", async () => {
    const stub = appServer({ warmup: () => null });
    const client = new CodexPlanClient(stub.open, "/Users/example/plan");
    const turnSent = stub.next("turn/start");
    await client.openSession("hands-session-1", MODEL, SYSTEM);
    await turnSent;
    // The warm-up is still running: the request does not wait for it.
    expect(client.warmReady("hands-session-1")).toBe(false);
    const events = await collect(client.run(call(), { session: "hands-session-1" }));
    expect(events.at(-1)).toEqual({ type: "end", reason: "stop" });
    expect(client.stats).toMatchObject({ freshTurns: 1, warmTurns: 0, warmupsStarted: 1 });
    // The fresh thread was not the warming one, and only one warm-up ran.
    const screen = stub.turns.find((turn) => !turn.warmup)!;
    const warm = stub.turns.find((turn) => turn.warmup)!;
    expect(screen.thread).not.toBe(warm.thread);
    // The warm-up finishes: that thread waits for the next request.
    stub.send(answer("done")(warm)!);
    await client.warmSettled("hands-session-1");
    expect(client.warmReady("hands-session-1")).toBe(true);
  });

  it("keeps warm-ups within the cap ahead of requests", async () => {
    const stub = appServer();
    const client = await opened(stub);
    for (let index = 0; index < 3; index++) {
      await collect(client.run(call(), { session: "hands-session-1" }));
      await client.warmSettled("hands-session-1");
    }
    // One warm-up per request plus the one ready now.
    expect(client.stats.warmupsStarted).toBe(4);
    expect(client.stats.warmupsStarted).toBeLessThanOrEqual(3 + MAX_UNUSED_WARMUPS);
    expect(client.prepare("hands-session-1")).toBe("ready");
    expect(client.stats.warmupsStarted).toBe(4);
  });

  it("a text-only or another session's call never takes the warm thread", async () => {
    const stub = appServer();
    const client = await opened(stub);
    const { jpeg: _jpeg, ...textOnly } = call();
    await collect(client.run(textOnly, { session: "hands-session-1" }));
    await collect(client.run(call(), { session: "hands-other-2" }));
    await collect(client.run(call()));
    expect(client.stats).toMatchObject({ warmTurns: 0, freshTurns: 3 });
    expect(client.warmReady("hands-session-1")).toBe(true);
  });
});

describe("cancelling and ending", () => {
  it("a session that ends during its warm-up interrupts the turn and keeps no thread", async () => {
    const stub = appServer({ warmup: () => null });
    const client = new CodexPlanClient(stub.open, "/Users/example/plan");
    const turnSent = stub.next("turn/start");
    await client.openSession("hands-session-1", MODEL, SYSTEM);
    await turnSent;
    const warm = stub.turns[0]!;
    client.closeSession("hands-session-1");
    await client.warmSettled("hands-session-1");
    expect(stub.methods("turn/interrupt").map((rpc) => rpc.params)).toEqual([
      { threadId: warm.thread, turnId: warm.turn },
    ]);
    expect(stub.unsubscribed()).toContain(warm.thread);
    // A late completion makes nothing ready and starts no new warm-up.
    stub.send(answer("done")(warm)!);
    expect(client.warmReady("hands-session-1")).toBe(false);
    expect(client.prepare("hands-session-1")).toBe("off");
    expect(client.stats).toMatchObject({ warmupsStarted: 1, warmupsReady: 0, warmupsFailed: 0 });
  });

  it("a thread that starts after the session ended is let go and never warmed", async () => {
    const stub = appServer({ holdThreads: true });
    const client = new CodexPlanClient(stub.open, "/Users/example/plan");
    const threadAsked = stub.next("thread/start");
    await client.openSession("hands-session-1", MODEL, SYSTEM);
    await threadAsked;
    client.closeSession("hands-session-1");
    await client.warmSettled("hands-session-1");
    stub.releaseThreads();
    expect(stub.unsubscribed()).toEqual(["th-1"]);
    expect(stub.turns).toHaveLength(0);
  });

  it("ending the session lets go of the warm thread it holds", async () => {
    const stub = appServer();
    const client = await opened(stub);
    client.closeSession("hands-session-1");
    expect(stub.unsubscribed()).toEqual(["th-1"]);
    // A request after the end does not find it.
    await collect(client.run(call(), { session: "hands-session-1" }));
    expect(client.stats.warmTurns).toBe(0);
  });

  it("a cancelled request on a warm thread is interrupted and its thread let go", async () => {
    const stub = appServer({ screen: () => null });
    const client = await opened(stub);
    const controller = new AbortController();
    const run = client.run(call({ signal: controller.signal }), { session: "hands-session-1" });
    const first = await run.next();
    expect(first.value).toEqual({ type: "headers" });
    controller.abort();
    expect((await run.next()).done).toBe(true);
    const screen = stub.turns.find((turn) => !turn.warmup)!;
    expect(stub.methods("turn/interrupt").map((rpc) => rpc.params)).toContainEqual({
      threadId: screen.thread,
      turnId: screen.turn,
    });
    expect(stub.unsubscribed()).toContain(screen.thread);
  });

  it("a warm thread dies with its process, and the next speech start warms a new one", async () => {
    const stub = appServer();
    const client = await opened(stub);
    stub.crash();
    expect(client.warmReady("hands-session-1")).toBe(false);
    expect(client.prepare("hands-session-1")).toBe("warming");
    await client.warmSettled("hands-session-1");
    expect(client.warmReady("hands-session-1")).toBe(true);
    expect(stub.processes()).toBe(2);
  });

  it("a warm-up that tries a tool is refused and dropped, and warming stops after repeated failures", async () => {
    const tool: Script = ({ thread, turn }) => [
      {
        method: "item/started",
        params: { threadId: thread, turnId: turn, item: { type: "commandExecution", id: "x" } },
      },
    ];
    const stub = appServer({ warmup: tool });
    const client = await opened(stub);
    expect(client.warmReady("hands-session-1")).toBe(false);
    expect(stub.methods("turn/interrupt")).toHaveLength(1);
    expect(stub.unsubscribed()).toEqual(["th-1"]);
    for (let index = 1; index < MAX_WARM_FAILURES; index++) {
      expect(client.prepare("hands-session-1")).toBe("warming");
      await client.warmSettled("hands-session-1");
    }
    expect(client.stats.warmupsFailed).toBe(MAX_WARM_FAILURES);
    expect(client.prepare("hands-session-1")).toBe("off");
    expect(client.stats.warmupsStarted).toBe(MAX_WARM_FAILURES);
  });

  it("a warm-up that meets the plan limit marks it reached and stops warming", async () => {
    const limited: Script = ({ thread, turn }) => [
      turnDone(thread, turn, "failed", { message: "limit", codexErrorInfo: "usageLimitExceeded" }),
    ];
    const stub = appServer({ warmup: limited });
    const client = await opened(stub);
    expect(client.lastLimit()?.reached).toBe(true);
    expect(client.prepare("hands-session-1")).toBe("off");
    expect(client.stats.warmupsStarted).toBe(1);
  });

  it("a spent plan with bought credits left warms nothing and runs no step", async () => {
    const limits = {
      value: {
        rateLimits: {
          primary: { usedPercent: 100 },
          ordinaryUsageAllowed: false,
          credits: { hasCredits: true, balance: "40" },
        },
      } as unknown,
    };
    const stub = appServer({ limits });
    const client = await opened(stub);
    expect(client.lastLimit()?.reached).toBe(true);
    expect(client.prepare("hands-session-1")).toBe("off");
    const events = await collect(client.run(call(), { session: "hands-session-1", lines: LINES }));
    expect(events.at(-1)).toMatchObject({ type: "end", reason: "error" });
    expect(stub.turns).toHaveLength(0);
    expect(client.stats.warmupsStarted).toBe(0);
    // Once the plan resets, the next step reads the limit again and runs, and warming resumes.
    limits.value = { rateLimits: { primary: { usedPercent: 10 } } };
    const after = await collect(client.run(call(), { session: "hands-session-1", lines: LINES }));
    expect(after.at(-1)).toMatchObject({ type: "end", reason: "stop" });
    expect(stub.turns.filter((turn) => !turn.warmup)).toHaveLength(1);
    expect(client.prepare("hands-session-1")).not.toBe("off");
    await client.warmSettled("hands-session-1");
    expect(client.warmReady("hands-session-1")).toBe(true);
  });
});

describe("rate-limit buckets", () => {
  it("an Ultrafast step on a spent plan sends nothing, like any other tier", async () => {
    const limits = { value: { rateLimits: { primary: { usedPercent: 100 } } } as unknown };
    const stub = appServer({ limits });
    const client = await opened(stub);
    const events = await collect(
      client.run(call(), { session: "hands-session-1", lines: LINES, tier: "ultrafast" }),
    );
    expect(events.at(-1)).toMatchObject({ type: "end", reason: "error" });
    expect(stub.turns).toHaveLength(0);
  });

  it("ignores a snapshot for another bucket, read or pushed", async () => {
    const other = { limitId: "codex_other", primary: { usedPercent: 100 } };
    expect(limitOf({ rateLimits: other })).toBeNull();
    expect(limitOf({ rateLimits: { ...other, limitId: "codex" } })?.reached).toBe(true);
    expect(limitOf({ rateLimits: { primary: { usedPercent: 100 } } })?.reached).toBe(true);
    // The Codex bucket still wins over a summary that names another bucket.
    expect(
      limitOf({
        rateLimits: other,
        rateLimitsByLimitId: { codex: { primary: { usedPercent: 20 } } },
      })?.reached,
    ).toBe(false);
    const stub = appServer();
    const client = await opened(stub);
    expect(client.lastLimit()?.reached).toBe(false);
    stub.send([{ method: "account/rateLimits/updated", params: { rateLimits: other } }]);
    expect(client.lastLimit()?.reached).toBe(false);
    stub.send([
      {
        method: "account/rateLimits/updated",
        params: { rateLimits: { ...other, limitId: "codex" } },
      },
    ]);
    expect(client.lastLimit()?.reached).toBe(true);
  });
});

describe("a plan limit that cannot be read", () => {
  it("refuses the warm-up and the step on a new process, so a spent plan never runs on credits", async () => {
    const stub = appServer({ limits: { value: READ_FAILS } });
    const client = await opened(stub);
    expect(client.lastLimit()).toBeNull();
    expect(client.warmReady("hands-session-1")).toBe(false);
    const events = await collect(client.run(call(), { session: "hands-session-1", lines: LINES }));
    expect(events.at(-1)).toMatchObject({ type: "end", reason: "error" });
    expect(stub.methods("thread/start")).toHaveLength(0);
    expect(stub.turns).toHaveLength(0);
    // A reading the client does not understand is no reading either.
    const odd = appServer({ limits: { value: { quota: "fine" } } });
    const oddClient = await opened(odd);
    await collect(oddClient.run(call(), { session: "hands-session-1", lines: LINES }));
    expect(odd.turns).toHaveLength(0);
  });

  it("a recheck during a failed read keeps a reached limit and never says ready", async () => {
    const limits = { value: { rateLimits: { primary: { usedPercent: 100 } } } as unknown };
    const stub = appServer({ limits });
    const client = new CodexPlanClient(stub.open, "/Users/example/plan");
    expect((await client.check(MODEL, false, new AbortController().signal)).state).toBe(
      "limit_reached",
    );
    limits.value = READ_FAILS;
    const recheck = await client.check(MODEL, false, new AbortController().signal);
    expect(recheck.state).toBe("limit_reached");
    expect(client.lastLimit()?.reached).toBe(true);
    // Recheck starts a new process; the reached limit survives it while the read fails.
    const fresh0 = await client.check(MODEL, true, new AbortController().signal);
    expect(fresh0.state).toBe("limit_reached");
    expect(stub.processes()).toBe(2);
    expect(client.lastLimit()?.reached).toBe(true);
    const events = await collect(client.run(call()));
    expect(events.at(-1)).toMatchObject({ type: "end", reason: "error" });
    expect(stub.turns).toHaveLength(0);
    // With no limit known, a failed read is a failed check, not a ready plan.
    const fresh = new CodexPlanClient(
      appServer({ limits: { value: READ_FAILS } }).open,
      "/Users/example/plan",
    );
    expect((await fresh.check(MODEL, false, new AbortController().signal)).state).toBe(
      "check_failed",
    );
  });
});

describe("streamed lines", () => {
  it("releases complete say and ink lines while the answer streams, and holds input", async () => {
    let send: (messages: readonly unknown[]) => void = () => undefined;
    const pending: StartedTurn[] = [];
    const stub = appServer({ screen: (turn) => (pending.push(turn), null) });
    send = stub.send;
    const client = await opened(stub);
    const run = client.run(call(), { session: "hands-session-1", lines: LINES });
    expect((await run.next()).value).toEqual({ type: "headers" });
    const { thread, turn } = pending[0]!;
    send([
      started(thread, turn, "a1", "final_answer"),
      delta_(thread, turn, "a1", 'say "Opening it"\nclick 10 20\nty'),
    ]);
    // Speech leaves before the item completes; the click and everything after it wait.
    expect((await run.next()).value).toEqual({ type: "text", text: 'say "Opening it"\n' });
    send([
      delta_(thread, turn, "a1", 'pe "hello"\n'),
      completedItem(thread, turn, "a1", "final_answer"),
      turnDone(thread, turn),
    ]);
    const rest = await collect({ [Symbol.asyncIterator]: () => run });
    expect(rest).toEqual([
      { type: "text", text: 'click 10 20\ntype "hello"\n' },
      { type: "end", reason: "stop" },
    ]);
  });

  it("a command or done never leaves before the completion, so commentary cannot have run it", async () => {
    for (const first of ["click 10 20\n", "press cmd+t\n", "done\n"]) {
      const stub = appServer({
        screen: ({ thread, turn }) => [
          started(thread, turn, "a1", "final_answer"),
          delta_(thread, turn, "a1", first),
          completedItem(thread, turn, "a1", "commentary"),
          turnDone(thread, turn),
        ],
      });
      const client = await opened(stub);
      const events = await collect(
        client.run(call(), { session: "hands-session-1", lines: LINES }),
      );
      // The item started as an answer and completed as commentary: the desktop got nothing.
      expect(texts(events)).toEqual([]);
      expect(events.at(-1)).toEqual({
        type: "end",
        reason: "refused",
        code: "provider_bad_output",
      });
    }
  });

  it("a line that does not parse holds the rest until the completion", async () => {
    const stub = appServer({
      screen: answer("I will open it.\n", "click 10 20\n"),
    });
    const client = await opened(stub);
    const events = await collect(client.run(call(), { session: "hands-session-1", lines: LINES }));
    expect(texts(events)).toEqual(["I will open it.\n", "click 10 20\n"]);
  });

  it("a tool attempt after a released line stops everything after it", async () => {
    const stub = appServer({
      screen: ({ thread, turn }) => [
        started(thread, turn, "a1", "final_answer"),
        delta_(thread, turn, "a1", 'say "Opening it"\n'),
        {
          method: "item/started",
          params: { threadId: thread, turnId: turn, item: { type: "commandExecution", id: "x" } },
        },
        delta_(thread, turn, "a1", "click 30 40\n"),
        completedItem(thread, turn, "a1", "final_answer"),
        turnDone(thread, turn),
      ],
    });
    const client = await opened(stub);
    const events = await collect(client.run(call(), { session: "hands-session-1", lines: LINES }));
    // Only speech left early; the click after the tool attempt never did.
    expect(events).toEqual([
      { type: "headers" },
      { type: "text", text: 'say "Opening it"\n' },
      { type: "end", reason: "refused", code: "provider_bad_output" },
    ]);
  });

  it("released lines whose item completes as commentary refuse the turn", async () => {
    const stub = appServer({
      screen: ({ thread, turn }) => [
        started(thread, turn, "a1", "final_answer"),
        delta_(thread, turn, "a1", 'say "Opening it"\n'),
        completedItem(thread, turn, "a1", null),
        turnDone(thread, turn),
      ],
    });
    const client = await opened(stub);
    const events = await collect(client.run(call(), { session: "hands-session-1", lines: LINES }));
    expect(events.at(-1)).toEqual({ type: "end", reason: "refused", code: "provider_bad_output" });
  });

  it("an item that did not start as an answer, or a call without a frame, streams nothing early", async () => {
    const pending: StartedTurn[] = [];
    const stub = appServer({ screen: (turn) => (pending.push(turn), null) });
    const client = await opened(stub);
    const run = client.run(call(), { session: "hands-session-1" });
    await run.next();
    const { thread, turn } = pending[0]!;
    stub.send([
      started(thread, turn, "a1", "final_answer"),
      delta_(thread, turn, "a1", "click 10 20\n"),
      completedItem(thread, turn, "a1", "final_answer"),
      turnDone(thread, turn),
    ]);
    expect(texts(await collect({ [Symbol.asyncIterator]: () => run }))).toEqual(["click 10 20\n"]);
    const unphased = appServer({
      screen: ({ thread: t, turn: u }) => [
        started(t, u, "a1", null),
        delta_(t, u, "a1", "click 10 20\n"),
        completedItem(t, u, "a1", "final_answer"),
        turnDone(t, u),
      ],
    });
    const other = await opened(unphased);
    const events = await collect(other.run(call(), { session: "hands-session-1", lines: LINES }));
    expect(texts(events)).toEqual(["click 10 20\n"]);
  });
});

describe("tiers and models", () => {
  it("Faster asks for the priority tier on models that offer it, and says Standard otherwise", async () => {
    const stub = appServer();
    const client = await opened(stub);
    await collect(client.run(call(), { session: "hands-session-1", tier: "faster" }));
    expect(stub.turns.find((turn) => !turn.warmup)!.params.serviceTierForTurn).toBe("priority");
    expect(client.turnFacts(MODEL, "faster")).toEqual({
      model: MODEL,
      effort: "low",
      tier: "faster",
    });
    // Warm-ups stay on the standard tier whatever is chosen.
    expect(
      stub.turns.filter((turn) => turn.warmup).map((turn) => turn.params.serviceTierForTurn),
    ).toEqual(["default", "default"]);
    await collect(client.run({ ...call(), model: "gpt-6.3-astra" }, { tier: "faster" }));
    expect(stub.turns.at(-1)!.params).toMatchObject({
      model: "gpt-6.3-astra",
      serviceTierForTurn: "default",
    });
    expect(client.turnFacts("gpt-6.3-astra", "faster")).toEqual({
      model: "gpt-6.3-astra",
      effort: "low",
      tier: "standard",
    });
  });

  it("Ultrafast asks for ultrafast where listed, steps down to priority, then default", async () => {
    const sol = {
      model: "gpt-6.2-sol",
      displayName: "GPT-6.2 Sol",
      inputModalities: ["text", "image"],
      supportedReasoningEfforts: [{ reasoningEffort: "low" }],
      serviceTiers: [
        { id: "priority", name: "Fast" },
        { id: "ultrafast", name: "Ultrafast" },
      ],
    };
    const stub = appServer({ models: [...MODELS, sol] });
    const client = await opened(stub);
    await collect(client.run({ ...call(), model: "gpt-6.2-sol" }, { tier: "ultrafast" }));
    expect(stub.turns.at(-1)!.params).toMatchObject({
      model: "gpt-6.2-sol",
      serviceTierForTurn: "ultrafast",
    });
    expect(client.turnFacts("gpt-6.2-sol", "ultrafast")?.tier).toBe("ultrafast");
    // Terra lists only priority: Ultrafast runs at Faster and the header says so.
    await collect(client.run(call(), { session: "hands-session-1", tier: "ultrafast" }));
    expect(
      stub.turns.find((turn) => !turn.warmup && turn.params.model === MODEL)!.params,
    ).toMatchObject({ serviceTierForTurn: "priority" });
    expect(client.turnFacts(MODEL, "ultrafast")?.tier).toBe("faster");
    // Astra lists no faster tier: Ultrafast runs at Standard.
    await collect(client.run({ ...call(), model: "gpt-6.3-astra" }, { tier: "ultrafast" }));
    expect(stub.turns.at(-1)!.params).toMatchObject({
      model: "gpt-6.3-astra",
      serviceTierForTurn: "default",
    });
    expect(client.turnFacts("gpt-6.3-astra", "ultrafast")?.tier).toBe("standard");
    // Warm-ups stay on the standard tier.
    expect(
      new Set(
        stub.turns.filter((turn) => turn.warmup).map((turn) => turn.params.serviceTierForTurn),
      ),
    ).toEqual(new Set(["default"]));
    // Faster never reaches for ultrafast, even where it is listed.
    expect(resolvePlanTier("faster", { priority: true, ultrafast: true })).toEqual({
      wire: "priority",
      ran: "faster",
    });
    expect(resolvePlanTier(undefined, { priority: true, ultrafast: true })).toEqual({
      wire: "default",
      ran: "standard",
    });
  });

  it("lists only the image models the plan offers, without models that failed testing", async () => {
    const stub = appServer();
    const client = new CodexPlanClient(stub.open, "/Users/example/plan");
    const checked = await client.check(MODEL, false, new AbortController().signal);
    expect(checked.state).toBe("ready");
    const listed = planModelsOf(checked.models);
    expect(listed).toEqual([
      {
        id: MODEL,
        label: "GPT-6.1 Terra",
        result: "recommended",
        note: "Right on every test screen, and the fastest.",
        faster: true,
        ultrafast: false,
      },
      {
        id: "gpt-6.3-astra",
        label: "GPT-6.3-Astra",
        result: "tested",
        note: "Right on every test screen, but slower.",
        faster: false,
        ultrafast: false,
      },
    ]);
    // Luna planned wrongly in testing: it is never used, even when named.
    const luna = await collect(client.run({ ...call(), model: "gpt-6-luna" }));
    expect(luna.at(-1)).toEqual({ type: "end", reason: "error", code: "not_configured" });
  });

  it("a chosen model that disappears is reported, and its turn sends no screen", async () => {
    const models = [...MODELS];
    const stub = appServer({ models });
    const client = new CodexPlanClient(stub.open, "/Users/example/plan");
    expect((await client.check(MODEL, false, new AbortController().signal)).state).toBe("ready");
    models.splice(0, 1);
    const gone = await client.check(MODEL, false, new AbortController().signal);
    expect(gone.state).toBe("no_model");
    expect(gone.models.map((model) => model.id)).toEqual(["gpt-6.3-astra"]);
    expect(client.modelMissing(MODEL)).toBe(true);
    const turns = stub.turns.length;
    const events = await collect(client.run(call()));
    expect(events.at(-1)).toEqual({ type: "end", reason: "error", code: "not_configured" });
    expect(stub.turns.length).toBe(turns);
    // A session on it warms nothing.
    await client.openSession("hands-session-1", MODEL, SYSTEM);
    expect(client.prepare("hands-session-1")).toBe("warming");
    await client.warmSettled("hands-session-1");
    expect(client.warmReady("hands-session-1")).toBe(false);
    expect(stub.turns.length).toBe(turns);
  });

  it("a recheck while a warm thread waits still sees a sign-out or an API key", async () => {
    for (const [reply, state] of [
      [{ account: { type: "apiKey" } }, "api_key"],
      [{ account: null }, "signed_out"],
    ] as const) {
      const account = { value: undefined as unknown };
      const stub = appServer({ account });
      const client = await opened(stub);
      expect(client.warmReady("hands-session-1")).toBe(true);
      account.value = reply;
      const checked = await client.check(MODEL, true, new AbortController().signal);
      expect(checked.state).toBe(state);
      // The warm thread and the process it lived in are gone; no turn goes to the old process.
      expect(client.warmReady("hands-session-1")).toBe(false);
      expect(stub.unsubscribed()).toContain("th-1");
      const events = await collect(client.run(call(), { session: "hands-session-1" }));
      expect(events.at(-1)).toMatchObject({ type: "end", reason: "error", code: "provider_auth" });
      expect(stub.turns.filter((turn) => !turn.warmup)).toHaveLength(0);
    }
  });

  it("a recheck keeps the process while a warm thread waits", async () => {
    const stub = appServer();
    const client = await opened(stub);
    await client.check(MODEL, true, new AbortController().signal);
    expect(stub.processes()).toBe(1);
    expect(client.warmReady("hands-session-1")).toBe(true);
  });
});

describe("session lifetime", () => {
  it("an open that runs after the session ended warms nothing", async () => {
    const stub = appServer();
    const client = new CodexPlanClient(stub.open, "/Users/example/plan");
    client.closeSession("hands-session-1");
    await client.openSession("hands-session-1", MODEL, SYSTEM);
    expect(client.prepare("hands-session-1")).toBe("off");
    expect(stub.turns).toHaveLength(0);
  });

  it("an idle session drops its threads but warms again on the next speech start", async () => {
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
    try {
      const stub = appServer();
      const client = await opened(stub);
      vi.advanceTimersByTime(LANE_IDLE_MS + 1);
      expect(client.warmReady("hands-session-1")).toBe(false);
      expect(stub.unsubscribed()).toEqual(["th-1"]);
      expect(client.prepare("hands-session-1")).toBe("warming");
      await client.warmSettled("hands-session-1");
      expect(client.warmReady("hands-session-1")).toBe(true);
    } finally {
      vi.useRealTimers();
    }
  });

  it("turn facts never start a process of their own", async () => {
    const stub = appServer();
    const client = new CodexPlanClient(stub.open, "/Users/example/plan");
    const facts = await client.prepareModel(MODEL, "faster", new AbortController().signal);
    expect(facts).toBeNull();
    expect(stub.processes()).toBe(0);
  });
});

describe("a cancel before the screen goes", () => {
  it("gives the warm thread back unused, and one that got the screen is never reused", async () => {
    const stub = appServer({
      screen: (turn) => (turn.thread === "th-1" ? null : answer("click 1 2\n")(turn)),
    });
    const client = await opened(stub);
    const early = new AbortController();
    early.abort();
    await collect(client.run(call({ signal: early.signal }), { session: "hands-session-1" }));
    // Nothing reached the thread: it still waits, and no screen turn was sent.
    expect(client.warmReady("hands-session-1")).toBe(true);
    expect(stub.turns.filter((turn) => !turn.warmup)).toHaveLength(0);
    expect(stub.unsubscribed()).toEqual([]);
    const late = new AbortController();
    const run = client.run(call({ signal: late.signal }), { session: "hands-session-1" });
    await run.next();
    late.abort();
    await run.next();
    const screen = stub.turns.find((turn) => !turn.warmup)!;
    expect(screen.thread).toBe("th-1");
    expect(stub.unsubscribed()).toContain("th-1");
    await client.warmSettled("hands-session-1");
    // The next request gets the spare, never the thread that saw the screen.
    await collect(client.run(call(), { session: "hands-session-1" }));
    const screens = stub.turns.filter((turn) => !turn.warmup).map((turn) => turn.thread);
    expect(screens).toHaveLength(2);
    expect(screens[1]).not.toBe("th-1");
  });
});

describe("the Codex binary the plan route runs (t101)", () => {
  it("installs from Settings a version the plan route accepts", () => {
    for (const [platform, arch] of [
      ["darwin", "arm64"],
      ["darwin", "x64"],
    ] as const) {
      const asset = resolveCodexReleaseAsset(platform, arch);
      expect(asset, `${platform}-${arch}`).not.toBeNull();
      expect(testedCodexRelease(asset!.version), asset!.version).toBe(true);
    }
  });

  it("runs Persi's own copy when the codex on PATH is an untested version", () => {
    const brew = { executablePath: "/opt/brew/codex", source: "local", version: "0.180.0" };
    const managed = { executablePath: "/persi/codex", version: "0.177.3" };
    expect(planCodexBinary(brew, managed)).toBe("/persi/codex");
    expect(planCodexBinary(brew, null)).toBe("/opt/brew/codex");
    expect(planCodexBinary(brew, { ...managed, version: "0.172.0" })).toBe("/opt/brew/codex");
    // 0.179.0 passed the rerun tool-call and disk checks: used where it is.
    expect(planCodexBinary({ ...brew, version: "0.179.0" }, managed)).toBe("/opt/brew/codex");
    // Exact releases only: a patch nobody measured is not tested by its line.
    expect(planCodexBinary({ ...brew, version: "0.177.1" }, managed)).toBe("/persi/codex");
  });

  it("picks the copy ChatGPT voice was tested on by its own list", () => {
    const brew = { executablePath: "/opt/brew/codex", source: "local", version: "0.178.0" };
    const managed = { executablePath: "/persi/codex", version: "0.177.3" };
    // 0.178.0 plans, so the planner keeps it, but voice was never tested on it.
    expect(planCodexBinary(brew, managed)).toBe("/opt/brew/codex");
    expect(planCodexBinary(brew, managed, voiceCodexTested)).toBe("/persi/codex");
    expect(planCodexBinary({ ...brew, version: "0.177.3" }, null, voiceCodexTested)).toBe(
      "/opt/brew/codex",
    );
    expect(planCodexBinary(brew, { ...managed, version: "0.177.4" }, voiceCodexTested)).toBe(
      "/opt/brew/codex",
    );
  });
});

describe("the Codex version in the initialize user agent", () => {
  it("reads a release or pre-release, and nothing the plan status could not carry", () => {
    expect(codexVersion(USER_AGENT)).toBe("0.177.3");
    expect(codexVersion("codex_cli_rs/0.180.0-alpha.2 (Mac OS 27.2.1; arm64)")).toBe(
      "0.180.0-alpha.2",
    );
    // The plan status carries a version of at most 100 characters.
    // A bare separator is no pre-release.
    expect(codexVersion("a/0.180.0-")).toBeNull();
    expect(codexVersion("a/0.180.0. (Mac OS)")).toBeNull();
    expect(codexVersion(`a/0.180.0-${"x".repeat(150)}`)).toBeNull();
    expect(codexVersion(`a/0.180.0-${"x".repeat(150)} (Mac OS)`)).toBeNull();
    expect(codexVersion(`a/${"1".repeat(150)}.0.0`)).toBeNull();
    expect(codexVersion(`a/0.177.3 ${"x".repeat(5_000)}`)).toBeNull();
    expect(testedCodexVersion(`a/0.177.3 ${"x".repeat(5_000)}`)).toBe(false);
  });

  it("refuses a long agent unread, and a long run of digits as a version", () => {
    const hostile = `a/1.2.${"3".repeat(50_000)}!`;
    expect(codexVersion(hostile)).toBeNull();
    expect(codexVersion(hostile.slice(0, 1_000))).toBeNull();
  });
});

it("turns each named MCP server off by a bare per-server flag, and nothing it cannot name", () => {
  const base = codexArgs();
  expect(base).toContain("mcp_servers={}");
  expect(base.some((arg) => /^mcp_servers\.[^=]+\.enabled=false$/.test(arg))).toBe(false);
  const off = codexArgs(["higgsfield", "node_repl", "a.b", 'x"y', "c=d"]);
  // On 0.177.3 a quoted key (`mcp_servers."x".enabled`) stopped the process, and `mcp_servers={}`
  // stopped no listed server; only the bare per-server key read back as off.
  expect(off.slice(base.length)).toEqual([
    "-c",
    "mcp_servers.higgsfield.enabled=false",
    "-c",
    "mcp_servers.node_repl.enabled=false",
  ]);
  expect(off.slice(0, base.length)).toEqual(base);
  // Only names are read from config/read, sorted; a name no flag can carry fails the read.
  expect(
    mcpServerNames({ mcp_servers: { node_repl: { env: { TOKEN: "x" } }, higgsfield: {} } }),
  ).toEqual(["higgsfield", "node_repl"]);
  expect(mcpServerNames({ mcp_servers: {} })).toEqual([]);
  expect(mcpServerNames({ mcp_servers: { "a.b": {} } })).toBeNull();
  expect(mcpServerNames({ mcp_servers: null })).toBeNull();
  expect(mcpServerNames({})).toBeNull();
});
