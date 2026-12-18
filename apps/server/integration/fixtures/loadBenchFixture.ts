// Deterministic data for the load benchmark (apps/web/tests/load-bench/run.mjs).
// One workspace with many small threads, plus one big thread: several user turns,
// thousands of turn items and a few large tool outputs. Every id and timestamp is
// derived from the scale, so two seeds of the same scale are byte-identical.
import {
  EventId,
  MessageId,
  NodeId,
  ProjectId,
  ProviderDriverKind,
  ProviderInstanceId,
  RunId,
  ThreadId,
  TurnItemId,
  type OrchestrationV2DomainEvent,
} from "@specweave-studio/contracts";
import * as DateTime from "effect/DateTime";
import { diagnosticOutput } from "./transferBudget.ts";

export interface LoadBenchScale {
  readonly name: string;
  /** Projects; the first one holds the big thread. */
  readonly projects: number;
  /** Small threads per project, besides the big thread. */
  readonly threadsPerProject: number;
  /** User turns in the big thread. */
  readonly bigThreadTurns: number;
  /** Tool items per big-thread turn. */
  readonly itemsPerTurn: number;
  /** Every Nth item in a big-thread turn carries a large output. */
  readonly largeOutputEvery: number;
  readonly largeOutputBytes: number;
  readonly smallOutputBytes: number;
  /** Set only by "heavy": the shape of a long-lived owner database (see HEAVY_SHAPE). */
  readonly heavy?: HeavyShape;
}

/**
 * A scaled-down copy of a long-lived database: thousands of threads across several
 * projects, one 30,000-item thread, several 5,000-10,000-item threads, tool payloads
 * sized like real ones (dynamic tools about 15 KB, commands about 5.5 KB on average)
 * and the streaming churn a provider leaves behind: every tool item and answer is
 * written as superseded snapshots before its final version.
 */
export interface HeavyShape {
  /** Small threads, spread round-robin over the projects so the newest span all of them. */
  readonly smallThreads: number;
  readonly smallThreadTurns: number;
  readonly smallThreadItems: number;
  /** Item counts of the other long threads, newest last; one per project after the first. */
  readonly longThreads: ReadonlyArray<number>;
  /** Superseded snapshots written before each tool item's and answer's final version. */
  readonly churn: number;
  readonly coordinatorTurns: number;
  readonly coordinatorItemsPerTurn: number;
  /**
   * Set only by "owner": unsettled threads on their own branch and worktree, so the
   * pull request discovery loop looks each one up every minute.
   */
  readonly pullRequestThreads?: number;
  /** Of those, how many worktrees lost their git metadata (deleted worktrees). */
  readonly deadWorktrees?: number;
}

export const LOAD_BENCH_SCALES: Readonly<Record<string, LoadBenchScale>> = {
  // About 3,000 items and 8 MB of tool output in the big thread, 400 threads in the shell.
  default: {
    name: "default",
    projects: 4,
    threadsPerProject: 100,
    bigThreadTurns: 6,
    itemsPerTurn: 500,
    largeOutputEvery: 125,
    largeOutputBytes: 300_000,
    smallOutputBytes: 1_500,
  },
  // An oversized profile, held out from tuning: about 3,200 threads in the shell and
  // a 12-turn big thread of 7,200 items. Only the final check of a hill-climb runs it.
  large: {
    name: "large",
    projects: 8,
    threadsPerProject: 400,
    bigThreadTurns: 12,
    itemsPerTurn: 600,
    largeOutputEvery: 150,
    largeOutputBytes: 300_000,
    smallOutputBytes: 1_500,
  },
  // Shaped like a 17 GB owner database (945k items over 5,901 threads, a 31k-item
  // thread, 14.7 KB dynamic-tool and 5.5 KB command payloads, rewritten while
  // streaming), scaled to about 2,000 threads and 2-3 GB so it seeds in minutes.
  heavy: {
    name: "heavy",
    projects: 6,
    threadsPerProject: 0,
    bigThreadTurns: 100,
    itemsPerTurn: 300,
    largeOutputEvery: 0,
    largeOutputBytes: 0,
    smallOutputBytes: 0,
    heavy: {
      smallThreads: 1_980,
      smallThreadTurns: 2,
      smallThreadItems: 10,
      longThreads: [5_000, 6_000, 7_000, 8_000, 10_000],
      churn: 2,
      coordinatorTurns: 4,
      coordinatorItemsPerTurn: 200,
    },
  },
  // The owner's live database as the background workers see it: about 4,700 active
  // threads, so a full shell read costs what it costs there, and 150 threads on their
  // own branches and worktrees (25 of them deleted) for the pull request loop. The
  // long threads are left out: the owner phase measures background work, not big
  // timelines, and they would double the seed time.
  owner: {
    name: "owner",
    projects: 6,
    threadsPerProject: 0,
    bigThreadTurns: 2,
    itemsPerTurn: 100,
    largeOutputEvery: 0,
    largeOutputBytes: 0,
    smallOutputBytes: 0,
    heavy: {
      smallThreads: 4_690,
      smallThreadTurns: 4,
      smallThreadItems: 5,
      longThreads: [],
      churn: 2,
      coordinatorTurns: 4,
      coordinatorItemsPerTurn: 200,
      pullRequestThreads: 150,
      deadWorktrees: 25,
    },
  },
  // Cheap enough for a shared CI runner.
  small: {
    name: "small",
    projects: 2,
    threadsPerProject: 40,
    bigThreadTurns: 3,
    itemsPerTurn: 200,
    largeOutputEvery: 100,
    largeOutputBytes: 200_000,
    smallOutputBytes: 1_000,
  },
};

export const LOAD_BENCH_BIG_THREAD_ID = ThreadId.make("load-bench-big-thread");
export const LOAD_BENCH_BIG_THREAD_TITLE = "Load bench big thread";
const provider = ProviderDriverKind.make("codex");
const providerInstanceId = ProviderInstanceId.make(provider);
const modelSelection = { instanceId: providerInstanceId, model: "gpt-5.4" };
const epoch = 1_780_272_000_000; // 2026-06-01T00:00:00Z
const at = (seconds: number) => DateTime.makeUnsafe(epoch + seconds * 1000);

export const loadBenchProjectId = (index: number) => ProjectId.make(`load-bench-project-${index}`);
export const loadBenchProjectTitle = (index: number) => `load-bench-${index + 1}`;

export function threadCreated(input: {
  readonly threadId: ThreadId;
  readonly projectId: ProjectId;
  readonly title: string;
  readonly seconds: number;
  readonly settled: boolean;
  readonly branch?: string | null;
  readonly worktreePath?: string | null;
}): OrchestrationV2DomainEvent {
  const createdAt = at(input.seconds);
  return {
    id: EventId.make(`created:${input.threadId}`),
    type: "thread.created",
    threadId: input.threadId,
    occurredAt: createdAt,
    payload: {
      id: input.threadId,
      projectId: input.projectId,
      title: input.title,
      providerInstanceId,
      modelSelection,
      runtimeMode: "full-access",
      interactionMode: "default",
      branch: input.branch ?? null,
      worktreePath: input.worktreePath ?? null,
      activeProviderThreadId: null,
      lineage: { parentThreadId: null, relationshipToParent: null, rootThreadId: input.threadId },
      forkedFrom: null,
      createdBy: "user",
      creationSource: "web",
      createdAt,
      updatedAt: createdAt,
      archivedAt: null,
      settledOverride: null,
      settledAt: input.settled ? createdAt : null,
      lastVisitedAt: null,
      deletedAt: null,
    },
  };
}

function turnItem(input: {
  readonly threadId: ThreadId;
  readonly runId: RunId;
  readonly nodeId: NodeId;
  readonly turn: number;
  readonly index: number;
  readonly seconds: number;
  readonly outputBytes: number;
  readonly large: boolean;
}): OrchestrationV2DomainEvent {
  const now = at(input.seconds);
  const base = {
    id: TurnItemId.make(`item:${input.threadId}:${input.turn}:${input.index}`),
    threadId: input.threadId,
    runId: input.runId,
    nodeId: input.nodeId,
    providerThreadId: null,
    providerTurnId: null,
    nativeItemRef: null,
    parentItemId: null,
    ordinal: input.index + 1,
    status: "completed" as const,
    startedAt: now,
    completedAt: now,
    updatedAt: now,
  };
  const output = diagnosticOutput({
    provider,
    turnIndex: input.turn,
    toolIndex: input.index,
    targetBytes: input.outputBytes,
  });
  const kind = input.large ? (input.index % 2 === 0 ? "mcp" : "command") : input.index % 5;
  const payload =
    kind === "mcp"
      ? {
          ...base,
          title: "MCP search",
          type: "dynamic_tool" as const,
          toolName: "mcp__bench__search",
          input: { query: `load bench ${input.turn}` },
          output: { text: output },
        }
      : kind === 3
        ? {
            ...base,
            title: "Thinking",
            type: "reasoning" as const,
            text: `Reasoning about step ${input.index}. `.repeat(12),
            streaming: false,
          }
        : kind === 4
          ? {
              ...base,
              title: `Edit src/module-${input.index % 40}.ts`,
              type: "file_change" as const,
              fileName: `src/module-${input.index % 40}.ts`,
              additions: 6,
              deletions: 2,
              diffStr: output.slice(0, 1_200),
            }
          : {
              ...base,
              title: `Inspect source ${input.index}`,
              type: "command_execution" as const,
              input: `rg -n "load-bench" src/module-${input.index % 40}.ts`,
              output,
              exitCode: 0,
            };
  return {
    id: EventId.make(`item:${input.threadId}:${input.turn}:${input.index}`),
    type: "turn-item.updated",
    threadId: input.threadId,
    runId: input.runId,
    nodeId: input.nodeId,
    driver: provider,
    providerInstanceId,
    occurredAt: now,
    payload,
  } as OrchestrationV2DomainEvent;
}

/** One finished user turn: run, user message, tool items, assistant answer. */
export function turnEvents(input: {
  readonly threadId: ThreadId;
  readonly turn: number;
  readonly seconds: number;
  readonly items: number;
  readonly smallOutputBytes: number;
  readonly largeOutputEvery: number;
  readonly largeOutputBytes: number;
}): ReadonlyArray<OrchestrationV2DomainEvent> {
  const key = `${input.threadId}:${input.turn}`;
  const now = at(input.seconds);
  const runId = RunId.make(`run:${key}`);
  const nodeId = NodeId.make(`node:${key}`);
  const userMessageId = MessageId.make(`user:${key}`);
  const run = {
    id: runId,
    threadId: input.threadId,
    ordinal: input.turn + 1,
    providerInstanceId,
    modelSelection,
    providerThreadId: null,
    userMessageId,
    rootNodeId: nodeId,
    activeAttemptId: null,
    status: "running" as const,
    requestedAt: now,
    startedAt: now,
    completedAt: null,
    checkpointId: null,
    contextHandoffId: null,
  };
  const common = {
    threadId: input.threadId,
    runId,
    nodeId,
    driver: provider,
    providerInstanceId,
    occurredAt: now,
  } as const;
  const message = (role: "user" | "assistant", text: string): OrchestrationV2DomainEvent => ({
    ...common,
    id: EventId.make(`${role}:${key}`),
    type: "message.updated",
    payload: {
      id: MessageId.make(`${role}:${key}`),
      threadId: input.threadId,
      runId,
      nodeId,
      role,
      text,
      attachments: [],
      streaming: false,
      createdAt: now,
      updatedAt: now,
      createdBy: role === "user" ? "user" : "agent",
      creationSource: "web",
    },
  });
  // Providers record each message twice: as a message and as a timeline item.
  const messageItem = (
    role: "user" | "assistant",
    text: string,
    ordinal: number,
  ): OrchestrationV2DomainEvent => {
    const base = {
      id: TurnItemId.make(`${role}-item:${key}`),
      threadId: input.threadId,
      runId,
      nodeId,
      providerThreadId: null,
      providerTurnId: null,
      nativeItemRef: null,
      parentItemId: null,
      ordinal,
      status: "completed" as const,
      title: null,
      startedAt: now,
      completedAt: now,
      updatedAt: now,
      messageId: MessageId.make(`${role}:${key}`),
      text,
    };
    return {
      ...common,
      id: EventId.make(`${role}-item:${key}`),
      type: "turn-item.updated",
      payload:
        role === "user"
          ? {
              ...base,
              type: "user_message",
              inputIntent: "turn_start",
              attachments: [],
              createdBy: "user",
              creationSource: "web",
            }
          : { ...base, type: "assistant_message", streaming: false },
    };
  };
  const request = `Load bench request ${input.turn + 1}: audit the modules and fix what fails.`;
  const answer =
    `Finished load bench turn ${input.turn + 1}. ` +
    "Every module was inspected and the failing checks were fixed. ".repeat(20);
  const events: OrchestrationV2DomainEvent[] = [
    { ...common, id: EventId.make(`run:${key}`), type: "run.created", payload: run },
    message("user", request),
    messageItem("user", request, 0),
  ];
  for (let index = 0; index < input.items; index++) {
    const large = input.largeOutputEvery > 0 && (index + 1) % input.largeOutputEvery === 0;
    events.push(
      turnItem({
        threadId: input.threadId,
        runId,
        nodeId,
        turn: input.turn,
        index,
        seconds: input.seconds,
        outputBytes: large ? input.largeOutputBytes : input.smallOutputBytes,
        large,
      }),
    );
  }
  events.push(message("assistant", answer), messageItem("assistant", answer, input.items + 1), {
    ...common,
    id: EventId.make(`complete:${key}`),
    type: "run.updated",
    payload: { ...run, status: "completed", completedAt: now },
  });
  return events;
}

export interface LoadBenchThreadPlan {
  readonly projectIndex: number;
  readonly created: OrchestrationV2DomainEvent;
  readonly turns: ReadonlyArray<ReadonlyArray<OrchestrationV2DomainEvent>>;
}

/** Threads in write order: small threads first, the big thread last so it is newest. */
export function* loadBenchThreads(
  scale: LoadBenchScale,
  navigation = false,
): Generator<LoadBenchThreadPlan> {
  let seconds = 0;
  for (let project = 0; project < scale.projects; project++) {
    if (navigation) {
      const projectId = loadBenchProjectId(project);
      const threadId = ThreadId.make(`project-coordinator:${projectId}`);
      const turns = scale.bigThreadTurns + project + 1;
      yield {
        projectIndex: project,
        created: threadCreated({
          threadId,
          projectId,
          title: "Coordinator",
          seconds,
          settled: false,
        }),
        turns: Array.from({ length: turns }, (_, turn) =>
          turnEvents({
            ...scale,
            threadId,
            turn,
            seconds: seconds + (turn + 1) * 60,
            items: scale.itemsPerTurn,
          }),
        ),
      };
      seconds += turns * 60;
    }
    for (let index = 0; index < scale.threadsPerProject; index++) {
      seconds += 60;
      const threadId = ThreadId.make(`load-bench-thread-${project}-${index}`);
      yield {
        projectIndex: project,
        created: threadCreated({
          threadId,
          projectId: loadBenchProjectId(project),
          title: `Bench thread ${project + 1}.${index + 1}`,
          seconds,
          // Most of a real sidebar is settled history.
          settled: index % 5 !== 0,
        }),
        turns: [
          turnEvents({
            threadId,
            turn: 0,
            seconds: seconds + 1,
            items: 2,
            smallOutputBytes: 400,
            largeOutputEvery: 0,
            largeOutputBytes: 0,
          }),
        ],
      };
    }
  }
  seconds += 60;
  yield {
    projectIndex: 0,
    created: threadCreated({
      threadId: LOAD_BENCH_BIG_THREAD_ID,
      projectId: loadBenchProjectId(0),
      title: LOAD_BENCH_BIG_THREAD_TITLE,
      seconds,
      settled: false,
    }),
    turns: Array.from({ length: scale.bigThreadTurns }, (_, turn) =>
      turnEvents({
        threadId: LOAD_BENCH_BIG_THREAD_ID,
        turn,
        seconds: seconds + (turn + 1) * 60,
        items: scale.itemsPerTurn,
        smallOutputBytes: scale.smallOutputBytes,
        largeOutputEvery: scale.largeOutputEvery,
        largeOutputBytes: scale.largeOutputBytes,
      }),
    ),
  };
}

// ---------------------------------------------------------------------------
// Heavy scale: realistic payload sizes and streaming churn.

function mix32(value: number): number {
  let mixed = value | 0;
  mixed ^= mixed >>> 16;
  mixed = Math.imul(mixed, 0x7feb352d);
  mixed ^= mixed >>> 15;
  mixed = Math.imul(mixed, 0x846ca68b);
  mixed ^= mixed >>> 16;
  return mixed >>> 0;
}

// Averages match the measured owner profile: dynamic tools 14.7 KB, commands 5.5 KB.
const DYNAMIC_TOOL_BYTES = [2_000, 6_000, 9_000, 14_000, 20_000, 37_000] as const;
const COMMAND_BYTES = [1_000, 3_000, 5_000, 7_000, 11_500] as const;
/** One tool item in N carries a multi-megabyte result (the sink caps what it keeps). */
const HUGE_OUTPUT_EVERY = 5_000;
const HUGE_OUTPUT_BYTES = 2_000_000;

// Generated text is reused across items of the same size: SQLite stores it
// uncompressed either way, and generating gigabytes line by line would dominate seeding.
const outputCache = new Map<string, string>();
function heavyOutput(bytes: number, variant: number): string {
  const key = `${bytes}:${variant % 16}`;
  let text = outputCache.get(key);
  if (text === undefined) {
    text = diagnosticOutput({
      provider,
      turnIndex: variant % 16,
      toolIndex: bytes,
      targetBytes: bytes,
    });
    outputCache.set(key, text);
  }
  return text;
}

type HeavyKind = "dynamic_tool" | "command_execution" | "reasoning" | "file_change";

function heavyKind(hash: number): HeavyKind {
  const bucket = hash % 20;
  if (bucket < 5) return "dynamic_tool";
  if (bucket < 13 || bucket >= 18) return "command_execution";
  if (bucket < 16) return "reasoning";
  return "file_change";
}

/**
 * One tool item as `churn` superseded running snapshots plus its final version,
 * the way a provider streams a tool call into the event log.
 */
export function heavyToolItemEvents(input: {
  readonly threadId: ThreadId;
  readonly runId: RunId;
  readonly nodeId: NodeId;
  readonly key: string;
  readonly index: number;
  readonly ordinal: number;
  readonly churn: number;
  readonly startedAt: DateTime.Utc;
  readonly completedAt: DateTime.Utc;
  /** Ids of streamed events must not collide across runs of the stream driver. */
  readonly eventIdPrefix?: string;
  /** Only the first `snapshots` versions (streaming in progress); default all. */
  readonly snapshots?: number;
}): ReadonlyArray<OrchestrationV2DomainEvent> {
  const hash = mix32(input.index * 7919 + input.key.length * 131 + input.ordinal);
  const kind = heavyKind(hash);
  const huge = mix32(hash) % HUGE_OUTPUT_EVERY === 0;
  const fullBytes = huge
    ? HUGE_OUTPUT_BYTES
    : kind === "dynamic_tool"
      ? DYNAMIC_TOOL_BYTES[hash % DYNAMIC_TOOL_BYTES.length]!
      : kind === "command_execution"
        ? COMMAND_BYTES[hash % COMMAND_BYTES.length]!
        : 0;
  const output = fullBytes > 0 ? heavyOutput(fullBytes, hash) : "";
  const itemId = TurnItemId.make(`item:${input.key}:${input.index}`);
  const versions = input.churn + 1;
  const events: OrchestrationV2DomainEvent[] = [];
  const last = Math.min(versions, input.snapshots ?? versions);
  for (let version = 1; version <= last; version++) {
    const final = version === versions;
    const share = version / versions;
    const text = output.slice(0, Math.floor(output.length * share));
    const base = {
      id: itemId,
      threadId: input.threadId,
      runId: input.runId,
      nodeId: input.nodeId,
      providerThreadId: null,
      providerTurnId: null,
      nativeItemRef: null,
      parentItemId: null,
      ordinal: input.ordinal,
      status: final ? ("completed" as const) : ("running" as const),
      startedAt: input.startedAt,
      completedAt: final ? input.completedAt : null,
      updatedAt: final ? input.completedAt : input.startedAt,
    };
    const payload =
      kind === "dynamic_tool"
        ? {
            ...base,
            title: "MCP search",
            type: "dynamic_tool" as const,
            toolName: "mcp__bench__search",
            input: { query: `heavy bench ${input.key} ${input.index}` },
            ...(final || text.length > 0 ? { output: { text } } : {}),
          }
        : kind === "command_execution"
          ? {
              ...base,
              title: `Inspect source ${input.index}`,
              type: "command_execution" as const,
              input: `rg -n "heavy-bench" src/module-${input.index % 40}.ts`,
              output: text,
              ...(final ? { exitCode: 0 } : {}),
            }
          : kind === "reasoning"
            ? {
                ...base,
                title: "Thinking",
                type: "reasoning" as const,
                text: `Reasoning about step ${input.index}. `.repeat(Math.ceil(12 * share)),
                streaming: !final,
              }
            : {
                ...base,
                title: `Edit src/module-${input.index % 40}.ts`,
                type: "file_change" as const,
                fileName: `src/module-${input.index % 40}.ts`,
                additions: 6,
                deletions: 2,
                diffStr: heavyOutput(1_200, hash).slice(0, Math.floor(1_200 * share)),
              };
    events.push({
      id: EventId.make(
        `${input.eventIdPrefix ?? "item"}:${input.key}:${input.index}${final ? "" : `:v${version}`}`,
      ),
      type: "turn-item.updated",
      threadId: input.threadId,
      runId: input.runId,
      nodeId: input.nodeId,
      driver: provider,
      providerInstanceId,
      occurredAt: final ? input.completedAt : input.startedAt,
      payload,
    } as OrchestrationV2DomainEvent);
  }
  return events;
}

/** The run that wraps a turn, running or completed. */
export function heavyRun(input: {
  readonly threadId: ThreadId;
  readonly key: string;
  readonly ordinal: number;
  readonly at: DateTime.Utc;
  readonly completedAt: DateTime.Utc | null;
}) {
  const runId = RunId.make(`run:${input.key}`);
  return {
    id: runId,
    threadId: input.threadId,
    ordinal: input.ordinal,
    providerInstanceId,
    modelSelection,
    providerThreadId: null,
    userMessageId: MessageId.make(`user:${input.key}`),
    rootNodeId: NodeId.make(`node:${input.key}`),
    activeAttemptId: null,
    status: input.completedAt === null ? ("running" as const) : ("completed" as const),
    requestedAt: input.at,
    startedAt: input.at,
    completedAt: input.completedAt,
    checkpointId: null,
    contextHandoffId: null,
  };
}

/** A message and its timeline item, optionally as a streaming snapshot. */
export function heavyMessageEvents(input: {
  readonly threadId: ThreadId;
  readonly runId: RunId;
  readonly nodeId: NodeId;
  readonly messageKey: string;
  readonly role: "user" | "assistant";
  readonly text: string;
  readonly ordinal: number;
  readonly streaming: boolean;
  readonly at: DateTime.Utc;
  readonly eventId: string;
}): ReadonlyArray<OrchestrationV2DomainEvent> {
  const common = {
    threadId: input.threadId,
    runId: input.runId,
    nodeId: input.nodeId,
    driver: provider,
    providerInstanceId,
    occurredAt: input.at,
  } as const;
  const messageId = MessageId.make(`${input.role}:${input.messageKey}`);
  const itemBase = {
    id: TurnItemId.make(`${input.role}-item:${input.messageKey}`),
    threadId: input.threadId,
    runId: input.runId,
    nodeId: input.nodeId,
    providerThreadId: null,
    providerTurnId: null,
    nativeItemRef: null,
    parentItemId: null,
    ordinal: input.ordinal,
    status: input.streaming ? ("running" as const) : ("completed" as const),
    title: null,
    startedAt: input.at,
    completedAt: input.streaming ? null : input.at,
    updatedAt: input.at,
    messageId,
    text: input.text,
  };
  return [
    {
      ...common,
      id: EventId.make(`${input.eventId}:message`),
      type: "message.updated",
      payload: {
        id: messageId,
        threadId: input.threadId,
        runId: input.runId,
        nodeId: input.nodeId,
        role: input.role,
        text: input.text,
        attachments: [],
        streaming: input.streaming,
        createdAt: input.at,
        updatedAt: input.at,
        createdBy: input.role === "user" ? "user" : "agent",
        creationSource: "web",
      },
    },
    {
      ...common,
      id: EventId.make(`${input.eventId}:item`),
      type: "turn-item.updated",
      payload:
        input.role === "user"
          ? {
              ...itemBase,
              type: "user_message",
              inputIntent: "turn_start",
              attachments: [],
              createdBy: "user",
              creationSource: "web",
            }
          : { ...itemBase, type: "assistant_message", streaming: input.streaming },
    },
  ] as ReadonlyArray<OrchestrationV2DomainEvent>;
}

const HEAVY_ANSWER_BODY = "Every module was inspected and the failing checks were fixed. ".repeat(
  20,
);

/** One finished turn with churn, in the order a provider streams it. */
export function heavyTurnEvents(input: {
  readonly threadId: ThreadId;
  readonly turn: number;
  readonly seconds: number;
  readonly items: number;
  readonly churn: number;
}): ReadonlyArray<OrchestrationV2DomainEvent> {
  const key = `${input.threadId}:${input.turn}`;
  const startedAt = at(input.seconds);
  const completedAt = at(input.seconds + 30);
  const run = heavyRun({
    threadId: input.threadId,
    key,
    ordinal: input.turn + 1,
    at: startedAt,
    completedAt: null,
  });
  const common = {
    threadId: input.threadId,
    runId: run.id,
    nodeId: run.rootNodeId,
    driver: provider,
    providerInstanceId,
    occurredAt: startedAt,
  } as const;
  const events: OrchestrationV2DomainEvent[] = [
    { ...common, id: EventId.make(`run:${key}`), type: "run.created", payload: run },
    ...heavyMessageEvents({
      threadId: input.threadId,
      runId: run.id,
      nodeId: run.rootNodeId,
      messageKey: key,
      role: "user",
      text: `Load bench request ${input.turn + 1}: audit the modules and fix what fails.`,
      ordinal: 0,
      streaming: false,
      at: startedAt,
      eventId: `user:${key}`,
    }),
  ];
  for (let index = 0; index < input.items; index++)
    events.push(
      ...heavyToolItemEvents({
        threadId: input.threadId,
        runId: run.id,
        nodeId: run.rootNodeId,
        key,
        index,
        ordinal: index + 1,
        churn: input.churn,
        startedAt,
        completedAt,
      }),
    );
  // The answer streams too: superseded snapshots, then the final text.
  const answer = `Finished load bench turn ${input.turn + 1}. ${HEAVY_ANSWER_BODY}`;
  for (let version = 1; version <= input.churn + 1; version++) {
    const final = version === input.churn + 1;
    events.push(
      ...heavyMessageEvents({
        threadId: input.threadId,
        runId: run.id,
        nodeId: run.rootNodeId,
        messageKey: key,
        role: "assistant",
        text: answer.slice(0, Math.floor((answer.length * version) / (input.churn + 1))),
        ordinal: input.items + 1,
        streaming: !final,
        at: final ? completedAt : startedAt,
        eventId: `assistant:${key}${final ? "" : `:v${version}`}`,
      }),
    );
  }
  events.push({
    ...common,
    occurredAt: completedAt,
    id: EventId.make(`complete:${key}`),
    type: "run.updated",
    payload: { ...run, status: "completed", completedAt },
  });
  return events;
}

export interface HeavyThreadRef {
  readonly id: ThreadId;
  readonly title: string;
  readonly projectIndex: number;
  readonly items: number;
  readonly turns: number;
}

const heavySmallThreadRef = (
  shape: HeavyShape,
  projects: number,
  index: number,
): HeavyThreadRef => {
  const project = index % projects;
  const local = Math.floor(index / projects);
  return {
    id: ThreadId.make(`load-bench-thread-${project}-${local}`),
    title: `Bench thread ${project + 1}.${local + 1}`,
    projectIndex: project,
    items: shape.smallThreadTurns * (shape.smallThreadItems + 2),
    turns: shape.smallThreadTurns,
  };
};

const heavyLongThreadRef = (count: number, index: number, projects: number): HeavyThreadRef => ({
  id: ThreadId.make(`load-bench-long-thread-${index + 1}`),
  title: `Long bench thread ${index + 1}`,
  projectIndex: (index % (projects - 1)) + 1,
  items: count,
  turns: Math.ceil(count / 300),
});

/**
 * Threads the benchmark navigates, newest first: the most recent small threads
 * (they head the sidebar), the long threads, and the coordinator turn counts.
 */
export function heavyNavigationPlan(scale: LoadBenchScale, recent = 80) {
  const shape = scale.heavy!;
  const recentThreads: HeavyThreadRef[] = [];
  for (let index = shape.smallThreads - 1; index >= 0 && recentThreads.length < recent; index--)
    recentThreads.push(heavySmallThreadRef(shape, scale.projects, index));
  return {
    recentThreads,
    longThreads: shape.longThreads.map((count, index) =>
      heavyLongThreadRef(count, index, scale.projects),
    ),
    coordinatorTurns: Array.from(
      { length: scale.projects },
      (_, project) => shape.coordinatorTurns + project,
    ),
  };
}

export interface PullRequestThreadRef {
  /** Index among the small threads (heavySmallThreadRef). */
  readonly index: number;
  readonly id: ThreadId;
  readonly projectIndex: number;
  readonly branch: string;
  /** Its worktree's git metadata is removed after seeding: lookups find no repository. */
  readonly dead: boolean;
}

/**
 * The small threads that sit on their own branch and worktree ("owner" scale), spread
 * over the older threads so none of them is among the recent threads the switch loops
 * navigate. Every (count / deadWorktrees)-th of them has a deleted worktree.
 */
export function pullRequestThreadPlan(scale: LoadBenchScale): ReadonlyArray<PullRequestThreadRef> {
  const shape = scale.heavy;
  const count = shape?.pullRequestThreads ?? 0;
  if (shape === undefined || count === 0) return [];
  const stride = Math.max(1, Math.floor((shape.smallThreads - 100) / count));
  const dead = Math.min(shape.deadWorktrees ?? 0, count);
  // Every `period`-th thread has a deleted worktree, the first `dead` of them.
  const period = dead === 0 ? 0 : Math.max(1, Math.floor(count / dead));
  return Array.from({ length: count }, (_, k) => {
    const index = 7 + k * stride;
    const ref = heavySmallThreadRef(shape, scale.projects, index);
    return {
      index,
      id: ref.id,
      projectIndex: ref.projectIndex,
      branch: `bench/pr-${k + 1}`,
      dead: period > 0 && k % period === 0 && k / period < dead,
    };
  });
}

/** Heavy threads in write order; the big thread is written last so it is newest. */
export function* heavyLoadBenchThreads(
  scale: LoadBenchScale,
  navigation = false,
  /** Branch and worktree of a small thread by index ("owner" scale), else none. */
  worktreeOf: (index: number) => { branch: string; worktreePath: string } | undefined = () =>
    undefined,
): Generator<LoadBenchThreadPlan> {
  const shape = scale.heavy!;
  let seconds = 0;
  if (navigation) {
    for (let project = 0; project < scale.projects; project++) {
      const projectId = loadBenchProjectId(project);
      const threadId = ThreadId.make(`project-coordinator:${projectId}`);
      const turns = shape.coordinatorTurns + project;
      yield {
        projectIndex: project,
        created: threadCreated({
          threadId,
          projectId,
          title: "Coordinator",
          seconds,
          settled: false,
        }),
        turns: Array.from({ length: turns }, (_, turn) =>
          heavyTurnEvents({
            threadId,
            turn,
            seconds: seconds + (turn + 1) * 60,
            items: shape.coordinatorItemsPerTurn,
            churn: shape.churn,
          }),
        ),
      };
      seconds += turns * 60;
    }
  }
  for (let index = 0; index < shape.smallThreads; index++) {
    seconds += 60;
    const ref = heavySmallThreadRef(shape, scale.projects, index);
    const worktree = worktreeOf(index);
    yield {
      projectIndex: ref.projectIndex,
      created: threadCreated({
        threadId: ref.id,
        projectId: loadBenchProjectId(ref.projectIndex),
        title: ref.title,
        seconds,
        // Most of a real sidebar is settled history; a thread on its own branch is open work.
        settled: worktree === undefined && index % 5 !== 0,
        ...(worktree === undefined ? {} : worktree),
      }),
      turns: Array.from({ length: shape.smallThreadTurns }, (_, turn) =>
        heavyTurnEvents({
          threadId: ref.id,
          turn,
          seconds: seconds + turn * 10 + 1,
          items: shape.smallThreadItems,
          churn: shape.churn,
        }),
      ),
    };
  }
  const long = [
    ...shape.longThreads.map((count, index) => heavyLongThreadRef(count, index, scale.projects)),
    {
      id: LOAD_BENCH_BIG_THREAD_ID,
      title: LOAD_BENCH_BIG_THREAD_TITLE,
      projectIndex: 0,
      items: scale.bigThreadTurns * scale.itemsPerTurn,
      turns: scale.bigThreadTurns,
    },
  ];
  for (const ref of long) {
    seconds += 60;
    const start = seconds;
    const perTurn = Math.ceil(ref.items / ref.turns);
    yield {
      projectIndex: ref.projectIndex,
      created: threadCreated({
        threadId: ref.id,
        projectId: loadBenchProjectId(ref.projectIndex),
        title: ref.title,
        seconds: start,
        settled: false,
      }),
      turns: Array.from({ length: ref.turns }, (_, turn) =>
        heavyTurnEvents({
          threadId: ref.id,
          turn,
          seconds: start + (turn + 1) * 60,
          items: Math.min(perTurn, ref.items - turn * perTurn),
          churn: shape.churn,
        }),
      ),
    };
    seconds += ref.turns * 60;
  }
}
