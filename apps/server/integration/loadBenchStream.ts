// @effect-diagnostics nodeBuiltinImport:off globalConsole:off globalDate:off globalFetch:off globalTimers:off - A benchmark load driver.
// Streams assistant and tool deltas into running threads of a benchmark server,
// through the server's own event sink (BenchEventWriter behind the harness probe).
// Each thread gets a running turn and one write every 1000/rate ms: answer text
// growing like a throttled provider stream, and every few seconds a tool call whose
// output grows over several snapshots to a multi-kilobyte final version.
// Usage: node loadBenchStream.ts --port <probe port> --threads <id,id,...>
//          [--rate 2.5] [--tag <unique run tag>]
// Runs until SIGTERM or SIGINT, then completes its turns and prints one JSON line:
// {threads, writes, events, failures, seconds, writesPerSecondPerThread, lastError}.
import {
  OrchestrationV2DomainEvent,
  ThreadId,
  type OrchestrationV2DomainEvent as DomainEvent,
} from "@specweave-studio/contracts";
import * as DateTime from "effect/DateTime";
import * as Schema from "effect/Schema";
import { heavyMessageEvents, heavyRun, heavyToolItemEvents } from "./fixtures/loadBenchFixture.ts";

const args = new Map<string, string>();
for (let index = 2; index < process.argv.length; index += 2)
  args.set(process.argv[index]!.replace(/^--/, ""), process.argv[index + 1] ?? "");
const port = Number(args.get("port"));
const threadIds = (args.get("threads") ?? "").split(",").filter(Boolean);
const rate = Number(args.get("rate") ?? "2.5");
const tag = args.get("tag") ?? `stream-${Date.now()}`;
if (!port || threadIds.length === 0 || !(rate > 0)) {
  console.error(
    "Usage: loadBenchStream.ts --port <port> --threads <id,...> [--rate 2.5] [--tag t]",
  );
  process.exit(2);
}

// The JSON form, which BenchEventWriter decodes on the server.
const encode = Schema.encodeSync(Schema.toCodecJson(Schema.Array(OrchestrationV2DomainEvent)));
const stats = { writes: 0, events: 0, failures: 0, lastError: null as string | null };
const now = () => DateTime.makeUnsafe(Date.now());

async function post(events: ReadonlyArray<DomainEvent>): Promise<void> {
  try {
    const response = await fetch(`http://127.0.0.1:${port}/events`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify(encode(events)),
    });
    const body = (await response.json()) as { stored?: number; error?: string };
    if (!response.ok) throw new Error(body.error ?? `HTTP ${response.status}`);
    stats.writes++;
    stats.events += body.stored ?? 0;
  } catch (error) {
    stats.failures++;
    stats.lastError = String((error as Error)?.message ?? error).slice(0, 300);
  }
}

const ANSWER_CHUNK =
  "Checked the module boundaries and reran the focused tests; the remaining failure is in the retry path. ";
/** Answer ticks between tool calls, and tool snapshots before the final version. */
const ANSWER_TICKS = 6;
const TOOL_CHURN = 3;

class StreamingThread {
  private readonly threadId: ThreadId;
  private readonly key: string;
  private readonly run;
  private ordinal = 1;
  private message = 0;
  private text = "";
  private tick = 0;
  private tool: {
    index: number;
    ordinal: number;
    snapshot: number;
    startedAt: DateTime.Utc;
  } | null = null;
  private toolCount = 0;

  constructor(id: string, index: number) {
    this.threadId = ThreadId.make(id);
    this.key = `${tag}:${index}`;
    this.run = heavyRun({
      threadId: this.threadId,
      key: this.key,
      ordinal: 1_000,
      at: now(),
      completedAt: null,
    });
  }

  private common(at: DateTime.Utc) {
    return {
      threadId: this.threadId,
      runId: this.run.id,
      nodeId: this.run.rootNodeId,
      driver: "codex",
      providerInstanceId: this.run.providerInstanceId,
      occurredAt: at,
    } as const;
  }

  start(): Promise<void> {
    const at = now();
    return post([
      {
        ...this.common(at),
        id: `${this.key}:run`,
        type: "run.created",
        payload: { ...this.run, requestedAt: at, startedAt: at },
      } as unknown as DomainEvent,
      ...heavyMessageEvents({
        threadId: this.threadId,
        runId: this.run.id,
        nodeId: this.run.rootNodeId,
        messageKey: this.key,
        role: "user",
        text: "Keep going: fix the remaining failures and report.",
        ordinal: 0,
        streaming: false,
        at,
        eventId: `${this.key}:user`,
      }),
    ]);
  }

  private answer(final: boolean): ReadonlyArray<DomainEvent> {
    return heavyMessageEvents({
      threadId: this.threadId,
      runId: this.run.id,
      nodeId: this.run.rootNodeId,
      messageKey: `${this.key}:m${this.message}`,
      role: "assistant",
      text: this.text,
      ordinal: this.ordinal,
      streaming: !final,
      at: now(),
      eventId: `${this.key}:m${this.message}:t${this.tick}`,
    });
  }

  step(): Promise<void> {
    this.tick++;
    if (this.tool !== null) {
      const tool = this.tool;
      tool.snapshot++;
      const events = heavyToolItemEvents({
        threadId: this.threadId,
        runId: this.run.id,
        nodeId: this.run.rootNodeId,
        key: this.key,
        index: tool.index,
        ordinal: tool.ordinal,
        churn: TOOL_CHURN,
        startedAt: tool.startedAt,
        completedAt: now(),
        eventIdPrefix: `${this.key}:t${this.tick}`,
        snapshots: tool.snapshot,
      });
      if (tool.snapshot > TOOL_CHURN) this.tool = null;
      return post([events.at(-1)!]);
    }
    if (this.text.length > 0 && this.tick % (ANSWER_TICKS + 1) === 0) {
      // The answer so far is final; a tool call starts on the next ticks.
      const events = this.answer(true);
      this.message++;
      this.text = "";
      this.ordinal++;
      this.tool = {
        index: this.toolCount++,
        ordinal: this.ordinal++,
        snapshot: 0,
        startedAt: now(),
      };
      return post(events);
    }
    this.text += ANSWER_CHUNK;
    return post(this.answer(false));
  }

  finish(): Promise<void> {
    // A fresh tick: event ids carry it, and reusing the last one fails the write.
    this.tick++;
    const at = now();
    const events: DomainEvent[] = [];
    if (this.tool !== null) {
      // Complete the tool call in flight, as a provider does before ending the turn.
      const tool = this.tool;
      this.tool = null;
      events.push(
        heavyToolItemEvents({
          threadId: this.threadId,
          runId: this.run.id,
          nodeId: this.run.rootNodeId,
          key: this.key,
          index: tool.index,
          ordinal: tool.ordinal,
          churn: TOOL_CHURN,
          startedAt: tool.startedAt,
          completedAt: at,
          eventIdPrefix: `${this.key}:t${this.tick}`,
        }).at(-1)!,
      );
    }
    if (this.text.length > 0) events.push(...this.answer(true));
    events.push({
      ...this.common(at),
      id: `${this.key}:complete`,
      type: "run.updated",
      payload: { ...this.run, status: "completed", completedAt: at },
    } as unknown as DomainEvent);
    return post(events);
  }
}

const threads = threadIds.map((id, index) => new StreamingThread(id, index));
const started = performance.now();
await Promise.all(threads.map((thread) => thread.start()));
let stopping = false;
const intervalMs = 1000 / rate;
// Threads tick on staggered phases, as independent providers do.
const loops = threads.map(
  (thread, index) =>
    new Promise<void>((done) => {
      const next = (due: number) => {
        if (stopping) return done();
        setTimeout(
          () => {
            void thread.step().finally(() => next(due + intervalMs));
          },
          Math.max(0, due - performance.now()),
        );
      };
      next(performance.now() + (intervalMs * index) / threads.length);
    }),
);
const stop = async () => {
  if (stopping) return;
  stopping = true;
  await Promise.all(loops);
  await Promise.all(threads.map((thread) => thread.finish()));
  const seconds = (performance.now() - started) / 1000;
  console.log(
    JSON.stringify({
      threads: threads.length,
      ...stats,
      seconds: Math.round(seconds * 10) / 10,
      writesPerSecondPerThread: Math.round((stats.writes / seconds / threads.length) * 100) / 100,
    }),
  );
  process.exit(0);
};
process.on("SIGTERM", () => void stop());
process.on("SIGINT", () => void stop());
