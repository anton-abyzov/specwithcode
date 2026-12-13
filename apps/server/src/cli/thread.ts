/**
 * `specweave-studio thread`: start, message, read, wait on, follow and stop
 * threads from a shell, a script or an agent outside the app.
 *
 * Each verb calls one of the app's own tools (`studio_thread_launch`,
 * `studio_thread_send`, `studio_thread_list`, `studio_thread_read`,
 * `studio_threads_wait`, `studio_thread_interrupt`), so what a thread may be
 * started with and who may change it is decided where agents' calls are.
 *
 * @module thread
 */
import { RuntimeMode } from "@specweave-studio/contracts";
import { HostProcessWorkingDirectory } from "@specweave-studio/shared/hostProcess";
import * as Console from "effect/Console";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as Path from "effect/Path";
import { Argument, Command, Flag } from "effect/cli";

import { type StudioMcpSession, withStudioMcp } from "./studioMcpClient.ts";
import {
  TOOL_EXIT_TIMED_OUT,
  isRecord,
  messageFrom,
  oneLine,
  parseDurationMs,
  printJson,
  resolveProject,
  setExitCode,
  table,
  text,
  threadIdFromRef,
  toolFlags,
  usageError,
  reportToolErrors,
} from "./toolCommand.ts";

const SETTLED_RUN_STATUSES: ReadonlySet<string> = new Set([
  "idle",
  "completed",
  "interrupted",
  "failed",
  "cancelled",
  "rolled_back",
]);
/** A run that ended badly: a waiting command exits 1 on it. */
const FAILED_RUN_STATUSES: ReadonlySet<string> = new Set(["failed", "cancelled", "rolled_back"]);

export interface ThreadStartInput {
  readonly projectId: string;
  readonly message: string | undefined;
  readonly title: string | undefined;
  readonly model: string | undefined;
  readonly provider: string | undefined;
  readonly effort: string | undefined;
  readonly runtimeMode: string | undefined;
  readonly plan: boolean;
  readonly machine: string | undefined;
  readonly worktree: string | undefined;
  readonly base: string | undefined;
  readonly fromOrigin: boolean;
  readonly repository: string | undefined;
  readonly root: boolean;
}

type Built =
  | { readonly ok: true; readonly value: Record<string, unknown> }
  | { readonly ok: false; readonly reason: string };

/** `provider/model`, or a model with `--provider`, as the tool's model selection. */
export const modelSelectionOf = (
  model: string | undefined,
  provider: string | undefined,
): Built => {
  if (model === undefined) return { ok: true, value: provider === undefined ? {} : { provider } };
  const slash = model.indexOf("/");
  const instanceId = provider ?? (slash > 0 ? model.slice(0, slash) : undefined);
  const name = provider === undefined && slash > 0 ? model.slice(slash + 1) : model;
  if (instanceId === undefined || name.length === 0) {
    return {
      ok: false,
      reason: `--model ${model} needs its provider: write it as <provider>/<model>, or add --provider. \`mcp call orchestrator_capabilities\` lists both.`,
    };
  }
  return { ok: true, value: { modelSelection: { instanceId, model: name } } };
};

/** The arguments `thread start` and `worktree create` send to `studio_thread_launch`. */
export const buildThreadLaunchArguments = (input: ThreadStartInput): Built => {
  const model = modelSelectionOf(input.model, input.provider);
  if (!model.ok) return model;
  if (input.root && input.worktree !== undefined) {
    return { ok: false, reason: "--root and --worktree name two different folders; pass one." };
  }
  if (
    input.worktree === undefined &&
    (input.base !== undefined || input.fromOrigin || input.repository !== undefined)
  ) {
    return {
      ok: false,
      reason:
        "--base, --from-origin and --repository describe a new worktree; add --worktree <branch>.",
    };
  }
  const title =
    input.title?.trim() ||
    (input.message === undefined ? "" : oneLine(input.message.split("\n")[0] ?? "", 60)) ||
    input.worktree ||
    "CLI thread";
  return {
    ok: true,
    value: {
      projectId: input.projectId,
      title,
      ...(input.message === undefined ? {} : { message: input.message }),
      ...model.value,
      ...(input.effort === undefined ? {} : { effort: input.effort }),
      ...(input.runtimeMode === undefined ? {} : { runtimeMode: input.runtimeMode }),
      ...(input.plan ? { interactionMode: "plan" } : {}),
      ...(input.machine === undefined ? {} : { machine: input.machine }),
      ...(input.root ? { workspaceStrategy: { type: "root" } } : {}),
      ...(input.worktree === undefined
        ? {}
        : {
            workspaceStrategy: {
              type: "worktree",
              baseRef: input.base ?? "main",
              branch: input.worktree,
              ...(input.fromOrigin ? { startFromOrigin: true } : {}),
              ...(input.repository === undefined ? {} : { repository: input.repository }),
            },
          }),
    },
  };
};

export const buildThreadSendArguments = (input: {
  readonly thread: string;
  readonly message: string;
  readonly mode: string | undefined;
  readonly machine: string | undefined;
}): Record<string, unknown> => ({
  threadId: threadIdFromRef(input.thread),
  message: input.message,
  ...(input.mode === undefined ? {} : { mode: input.mode }),
  ...(input.machine === undefined ? {} : { machine: input.machine }),
});

const role = (item: Record<string, unknown>): string => {
  const type = text(item.type);
  if (type === "user_message") return "user";
  if (type === "assistant_message") return "assistant";
  return type.replaceAll("_", " ");
};

/** One timeline item as transcript text; null for an item with nothing to show. */
export const formatTimelineItem = (item: unknown): string | null => {
  if (!isRecord(item)) return null;
  const body = text(item.text).trim();
  const title = text(item.title).trim();
  const type = text(item.type);
  if (type === "user_message" || type === "assistant_message") {
    return body.length === 0
      ? null
      : `${role(item)}:\n${body}${item.textTruncated === true ? " …" : ""}\n`;
  }
  const summary = oneLine(title.length > 0 ? title : body, 160);
  return summary.length === 0 ? null : `· ${role(item)}: ${summary}`;
};

export const formatThreadList = (result: unknown): string => {
  const threads = isRecord(result) && Array.isArray(result.threads) ? result.threads : [];
  if (threads.length === 0) return "No threads match.";
  const rows = threads
    .filter(isRecord)
    .map((thread) => [
      text(thread.threadId),
      text(thread.status),
      text(thread.model),
      text(thread.updatedAt).slice(0, 16).replace("T", " "),
      oneLine(text(thread.title), 70),
    ]);
  const total = isRecord(result) && typeof result.total === "number" ? result.total : rows.length;
  const more =
    isRecord(result) && typeof result.nextCursor === "number"
      ? `\n${rows.length} of ${total} shown; next page: --cursor ${result.nextCursor}`
      : "";
  return `${table(["THREAD", "STATUS", "MODEL", "UPDATED (UTC)", "TITLE"], rows)}${more}`;
};

export const formatThreadHeader = (thread: unknown): string => {
  if (!isRecord(thread)) return "";
  const where = text(thread.worktreePath);
  return [
    `${text(thread.title)} (${text(thread.threadId)})`,
    `status ${text(thread.status)} · ${text(thread.model)} · ${text(thread.runtimeMode)}${
      text(thread.branch).length > 0 ? ` · branch ${text(thread.branch)}` : ""
    }`,
    ...(where.length > 0 ? [`folder ${where}`] : []),
    "",
  ].join("\n");
};

const optional = <A>(value: Option.Option<A>): A | undefined => Option.getOrUndefined(value);

const timeoutMsOf = (value: Option.Option<string>, fallbackMs: number) =>
  Effect.gen(function* () {
    if (Option.isNone(value)) return fallbackMs;
    const parsed = parseDurationMs(value.value);
    return parsed === null
      ? yield* usageError("--timeout takes a number and a unit: 90s, 10m or 2h.")
      : parsed;
  });

const timeoutFlag = Flag.String("timeout").pipe(
  Flag.withDescription(
    "Stop waiting after this long, as 90s, 10m or 2h (default 10m, at most 1h per call). Exits 2; the thread keeps running.",
  ),
  Flag.optional,
);

const machineFlag = Flag.String("machine").pipe(
  Flag.withDescription("Another machine in your fleet, by its id or label. Default: this one."),
  Flag.optional,
);

const threadArgument = Argument.String("thread").pipe(
  Argument.withDescription("A thread id, or the studio://thread link a command printed."),
);

/**
 * What names a thread to the tools after a launch or a send: the address in
 * the result's link when it has one, since that also reaches a thread on
 * another machine, else the id.
 */
export const threadRefOf = (result: unknown, fallback: string): string => {
  const link = isRecord(result) ? text(result.threadLink) : "";
  const ref = threadIdFromRef(link);
  return ref.startsWith("studio://thread/") ? ref : fallback;
};

const UNFINISHED_ITEM_STATUSES: ReadonlySet<string> = new Set(["running", "pending", "waiting"]);

/**
 * The position to follow a thread from so that only what comes next is
 * printed: its newest finished item, or -1 when it has none. An item still
 * streaming stays ahead of that position, so it is printed once it finishes.
 */
const newestPosition = (
  session: StudioMcpSession,
  input: { readonly threadId: string; readonly machine: string | undefined; readonly view: string },
) =>
  session
    .callTool("studio_thread_read", {
      threadId: input.threadId,
      ...(input.machine === undefined ? {} : { machine: input.machine }),
      view: input.view,
      limit: 50,
      acknowledgeResult: false,
    })
    .pipe(
      Effect.map((newest) => {
        const items = (isRecord(newest) && Array.isArray(newest.items) ? newest.items : []).filter(
          (item): item is Record<string, unknown> & { position: number } =>
            isRecord(item) && typeof item.position === "number",
        );
        const firstUnfinished = items.find((item) =>
          UNFINISHED_ITEM_STATUSES.has(text(item.status)),
        );
        if (firstUnfinished !== undefined) return firstUnfinished.position - 1;
        return items.reduce((newestSoFar, item) => Math.max(newestSoFar, item.position), -1);
      }),
    );

const JSON_WITH_FOLLOW =
  "--follow prints the thread as text. For JSON use --wait, or `thread show --json` afterwards.";

/**
 * Prints what a thread says as it arrives, until its run settles or the
 * budget passes. Only finished items are printed, so no line is ever
 * rewritten; an item still streaming is printed once it completes.
 */
const followThread = (
  session: StudioMcpSession,
  input: {
    readonly threadId: string;
    readonly machine: string | undefined;
    readonly timeoutMs: number;
    readonly activity: boolean;
    /** Print only items after this position; -1 prints the whole thread. */
    readonly afterPosition: number;
  },
) =>
  Effect.gen(function* () {
    const target = {
      threadId: input.threadId,
      ...(input.machine === undefined ? {} : { machine: input.machine }),
    };
    const view = input.activity ? "activity" : "messages";
    const started = yield* Effect.clockWith((clock) => clock.currentTimeMillis);
    let position = input.afterPosition;
    const drain = Effect.gen(function* () {
      for (let page = 0; page < 200; page += 1) {
        const result = yield* session.callTool("studio_thread_read", {
          ...target,
          view,
          afterPosition: position,
          limit: 50,
          acknowledgeResult: false,
        });
        const items = isRecord(result) && Array.isArray(result.items) ? result.items : [];
        let stalled = false;
        for (const item of items) {
          if (!isRecord(item) || typeof item.position !== "number") continue;
          const status = text(item.status);
          if (UNFINISHED_ITEM_STATUSES.has(status)) {
            stalled = true;
            break;
          }
          position = item.position;
          const line = formatTimelineItem(item);
          if (line !== null) yield* Console.log(line);
        }
        if (stalled || !(isRecord(result) && result.hasMore === true) || items.length === 0) return;
      }
    });
    while (true) {
      const waited = yield* session.callTool("studio_thread_wait", { ...target, timeoutMs: 2_000 });
      yield* drain;
      const status = isRecord(waited) ? text(waited.status) : "";
      if (isRecord(waited) && waited.timedOut !== true && SETTLED_RUN_STATUSES.has(status)) {
        return { status, timedOut: false };
      }
      const now = yield* Effect.clockWith((clock) => clock.currentTimeMillis);
      if (now - started >= input.timeoutMs) return { status, timedOut: true };
    }
  });

const finishWaiting = (outcome: { readonly status: string; readonly timedOut: boolean }) =>
  outcome.timedOut
    ? Console.error(`Still ${outcome.status || "running"}; stopped waiting.`).pipe(
        Effect.andThen(setExitCode(TOOL_EXIT_TIMED_OUT)),
      )
    : FAILED_RUN_STATUSES.has(outcome.status)
      ? Console.error(`The run ended ${outcome.status}.`).pipe(Effect.andThen(setExitCode(1)))
      : Effect.void;

const waitThreads = (
  session: StudioMcpSession,
  input: {
    readonly threads: ReadonlyArray<string>;
    readonly any: boolean;
    readonly timeoutMs: number;
  },
) =>
  session.callTool("studio_threads_wait", {
    threads: input.threads,
    mode: input.any ? "any" : "all",
    timeoutMs: input.timeoutMs,
  });

/**
 * Prints a `studio_threads_wait` result and sets the exit code from it. With
 * `--json`, `printed` is what goes out: the wait result, or a launch or send
 * result that carries it.
 */
const printWaited = (result: unknown, json: boolean, printed: unknown = result) =>
  Effect.gen(function* () {
    if (json) yield* printJson(printed);
    const entries =
      isRecord(result) && Array.isArray(result.threads) ? result.threads.filter(isRecord) : [];
    if (!json) {
      for (const entry of entries) {
        const error = isRecord(entry.error) ? ` (${text(entry.error.message)})` : "";
        yield* Console.log(
          `${text(entry.threadId, text(entry.ref))}  ${text(entry.status, entry.done === true ? "done" : "waiting")}${error}`,
        );
        const reply = text(entry.lastReply).trim();
        if (reply.length > 0) yield* Console.log(`${reply}\n`);
      }
    }
    if (isRecord(result) && result.timedOut === true) {
      if (!json) yield* Console.error("Timed out; the threads keep running.");
      return yield* setExitCode(TOOL_EXIT_TIMED_OUT);
    }
    if (
      entries.some(
        (entry) => entry.error !== undefined || FAILED_RUN_STATUSES.has(text(entry.status)),
      )
    ) {
      yield* setExitCode(1);
    }
  });

const startCommand = Command.make("start", {
  ...toolFlags,
  project: Flag.String("project").pipe(
    Flag.withDescription(
      "The project: its id, title or folder. Default: the project that holds the current directory.",
    ),
    Flag.optional,
  ),
  message: Flag.String("message").pipe(
    Flag.withAlias("m"),
    Flag.withDescription(
      "The first task. `-` reads it from standard input. Without it the thread starts idle.",
    ),
    Flag.optional,
  ),
  title: Flag.String("title").pipe(
    Flag.withDescription("The thread's name. Default: the first line of the message."),
    Flag.optional,
  ),
  model: Flag.String("model").pipe(
    Flag.withDescription(
      "The model, as <provider>/<model> (for example claudeAgent/claude-opus-5-5). Default: the project's model.",
    ),
    Flag.optional,
  ),
  provider: Flag.String("provider").pipe(
    Flag.withDescription("A provider id; alone it starts that provider's everyday model."),
    Flag.optional,
  ),
  effort: Flag.String("effort").pipe(
    Flag.withDescription("Reasoning effort: low, medium, high, xhigh or max."),
    Flag.optional,
  ),
  mode: Flag.Literals("mode", RuntimeMode.literals).pipe(
    Flag.withDescription("Permission mode for the thread. Default: the project's."),
    Flag.optional,
  ),
  plan: Flag.Boolean("plan").pipe(
    Flag.withDescription("Start in plan mode: the agent plans and waits before changing files."),
    Flag.withDefault(false),
  ),
  machine: machineFlag,
  worktree: Flag.String("worktree").pipe(
    Flag.withDescription(
      "Run in a new worktree on this new branch. The project's Use worktrees setting must be on.",
    ),
    Flag.optional,
  ),
  base: Flag.String("base").pipe(
    Flag.withDescription("The branch the worktree starts from. Default: main."),
    Flag.optional,
  ),
  fromOrigin: Flag.Boolean("from-origin").pipe(
    Flag.withDescription("Fetch origin and start the worktree from the remote branch."),
    Flag.withDefault(false),
  ),
  repository: Flag.String("repository").pipe(
    Flag.withDescription(
      "For a project folder that holds several repositories: the one to make the worktree of, by its path.",
    ),
    Flag.optional,
  ),
  root: Flag.Boolean("root").pipe(
    Flag.withDescription("Run in the project folder even when Use worktrees is on."),
    Flag.withDefault(false),
  ),
  wait: Flag.Boolean("wait").pipe(
    Flag.withDescription("Wait for the first run to settle, then print the reply."),
    Flag.withDefault(false),
  ),
  follow: Flag.Boolean("follow").pipe(
    Flag.withDescription("Print the thread's messages as they arrive until the run settles."),
    Flag.withDefault(false),
  ),
  timeout: timeoutFlag,
}).pipe(
  Command.withDescription(
    "Start a thread in a project, with a model and optionally its own worktree. Prints the thread id.",
  ),
  Command.withHandler(
    Effect.fn("cli.thread.start")(function* (flags) {
      const message = yield* messageFrom(optional(flags.message));
      const timeoutMs = yield* timeoutMsOf(flags.timeout, 10 * 60_000);
      if (flags.json && flags.follow) return yield* usageError(JSON_WITH_FOLLOW);
      const cwd = yield* HostProcessWorkingDirectory;
      const path = yield* Path.Path;
      return yield* withStudioMcp(flags, (session) =>
        Effect.gen(function* () {
          const project = yield* resolveProject(session, optional(flags.project), {
            cwd,
            resolve: (value) => path.resolve(cwd, value),
          });
          const built = buildThreadLaunchArguments({
            projectId: project.id,
            message,
            title: optional(flags.title),
            model: optional(flags.model),
            provider: optional(flags.provider),
            effort: optional(flags.effort),
            runtimeMode: optional(flags.mode),
            plan: flags.plan,
            machine: optional(flags.machine),
            worktree: optional(flags.worktree),
            base: optional(flags.base),
            fromOrigin: flags.fromOrigin,
            repository: optional(flags.repository),
            root: flags.root,
          });
          if (!built.ok) return yield* usageError(built.reason);
          const launched = yield* session.callTool("studio_thread_launch", built.value);
          const threadId = isRecord(launched) ? text(launched.threadId) : "";
          const ref = threadRefOf(launched, threadId);
          if (flags.json) {
            // Nothing to wait for: the launch result is the whole answer.
            if (!flags.wait || threadId.length === 0 || message === undefined) {
              yield* printJson(launched);
              if (threadId.length === 0) yield* setExitCode(1);
              return;
            }
          } else if (isRecord(launched)) {
            if (threadId.length === 0) {
              yield* Console.error(text(launched.message, "No thread was started."));
              return yield* setExitCode(1);
            }
            const selection = isRecord(launched.modelSelection) ? launched.modelSelection : {};
            yield* Console.log(
              `Started thread ${threadId} in ${project.title}${
                text(selection.model).length > 0 ? ` on ${text(selection.model)}` : ""
              }.`,
            );
            for (const note of [
              launched.warning,
              launched.workspaceNotice,
              launched.machineNotice,
            ]) {
              if (typeof note === "string" && note.length > 0) yield* Console.error(note);
            }
          }
          if (threadId.length === 0 || message === undefined) return;
          const machine = optional(flags.machine);
          if (flags.follow) {
            return yield* finishWaiting(
              yield* followThread(session, {
                threadId: ref,
                machine,
                timeoutMs,
                activity: false,
                afterPosition: -1,
              }),
            );
          }
          if (flags.wait) {
            const waited = yield* waitThreads(session, {
              threads: [ref],
              any: false,
              timeoutMs,
            });
            return yield* printWaited(waited, flags.json, {
              ...(isRecord(launched) ? launched : {}),
              waited,
            });
          }
        }),
      );
    }, reportToolErrors),
  ),
);

const sendFlags = {
  ...toolFlags,
  thread: threadArgument,
  message: Argument.String("message").pipe(
    Argument.withDescription("The message. `-` reads it from standard input."),
  ),
  machine: machineFlag,
  wait: Flag.Boolean("wait").pipe(
    Flag.withDescription("Wait for the run this message starts to settle, then print the reply."),
    Flag.withDefault(false),
  ),
  follow: Flag.Boolean("follow").pipe(
    Flag.withDescription("Print the thread's messages as they arrive until the run settles."),
    Flag.withDefault(false),
  ),
  timeout: timeoutFlag,
} as const;

const runSend = (flags: Command.Command.Config.Infer<typeof sendFlags>, mode: string | undefined) =>
  Effect.gen(function* () {
    const message = yield* messageFrom(flags.message);
    if (message === undefined) return yield* usageError("The message is empty.");
    const timeoutMs = yield* timeoutMsOf(flags.timeout, 10 * 60_000);
    const machine = optional(flags.machine);
    if (flags.json && flags.follow) return yield* usageError(JSON_WITH_FOLLOW);
    return yield* withStudioMcp(flags, (session) =>
      Effect.gen(function* () {
        // Read before sending, so a reply that lands at once is still printed.
        const before = flags.follow
          ? yield* newestPosition(session, {
              threadId: threadIdFromRef(flags.thread),
              machine,
              view: "messages",
            })
          : -1;
        const sent = yield* session.callTool(
          "studio_thread_send",
          buildThreadSendArguments({ thread: flags.thread, message, mode, machine }),
        );
        const threadId = isRecord(sent) ? text(sent.threadId, threadIdFromRef(flags.thread)) : "";
        const ref = threadRefOf(sent, threadIdFromRef(flags.thread));
        const held = isRecord(sent) && sent.queueHeld === true;
        if (flags.json && (!flags.wait || held)) {
          yield* printJson(sent);
          if (held) yield* setExitCode(1);
          return;
        }
        if (!flags.json && isRecord(sent)) {
          yield* Console.log(
            held
              ? `Queued in ${threadId}, but its queue is held: the message waits until the queue is resumed.`
              : `Message ${text(sent.delivery, "sent")} in ${threadId}.`,
          );
          if (typeof sent.notice === "string" && sent.notice.length > 0)
            yield* Console.error(sent.notice);
        }
        if (held) return yield* setExitCode(1);
        if (flags.follow) {
          return yield* finishWaiting(
            yield* followThread(session, {
              threadId: ref,
              machine,
              timeoutMs,
              activity: false,
              afterPosition: before,
            }),
          );
        }
        if (flags.wait) {
          const waited = yield* waitThreads(session, {
            threads: [ref],
            any: false,
            timeoutMs,
          });
          return yield* printWaited(waited, flags.json, {
            ...(isRecord(sent) ? sent : {}),
            waited,
          });
        }
      }),
    );
  });

const sendCommand = Command.make("send", {
  ...sendFlags,
  mode: Flag.Literals("mode", ["auto", "queue", "steer", "restart"]).pipe(
    Flag.withDescription(
      "auto (default) starts an idle thread or steers a running one; queue waits for the current turn; steer joins it; restart interrupts it and starts over with this message.",
    ),
    Flag.optional,
  ),
}).pipe(
  Command.withDescription(
    "Send a message to a thread. Prints whether it started, queued or steered.",
  ),
  Command.withHandler(
    Effect.fn("cli.thread.send")(function* (flags) {
      return yield* runSend(flags, optional(flags.mode));
    }, reportToolErrors),
  ),
);

const steerCommand = Command.make("steer", sendFlags).pipe(
  Command.withDescription("Steer a running thread: the message joins its current turn."),
  Command.withHandler(
    Effect.fn("cli.thread.steer")(function* (flags) {
      return yield* runSend(flags, "steer");
    }, reportToolErrors),
  ),
);

const listCommand = Command.make("list", {
  ...toolFlags,
  project: Flag.String("project").pipe(
    Flag.withDescription(
      "The project: its id, title or folder. Default: the project that holds the current directory.",
    ),
    Flag.optional,
  ),
  status: Flag.String("status").pipe(
    Flag.withDescription(
      "Only these statuses, comma-separated: idle, running, waiting, completed, failed.",
    ),
    Flag.optional,
  ),
  title: Flag.String("title").pipe(
    Flag.withDescription("Only threads whose title contains this text."),
    Flag.optional,
  ),
  open: Flag.Boolean("open").pipe(
    Flag.withDescription("Only threads that are not settled."),
    Flag.withDefault(false),
  ),
  subagents: Flag.Boolean("subagents").pipe(
    Flag.withDescription("Include sub-threads that other threads started."),
    Flag.withDefault(false),
  ),
  archived: Flag.Boolean("archived").pipe(
    Flag.withDescription("Include archived threads."),
    Flag.withDefault(false),
  ),
  machine: machineFlag,
  limit: Flag.Int("limit").pipe(
    Flag.withDescription("How many to list, 1 to 100 (default 30)."),
    Flag.withDefault(30),
  ),
  cursor: Flag.Int("cursor").pipe(
    Flag.withDescription("The next page, from a previous list."),
    Flag.optional,
  ),
}).pipe(
  Command.withDescription("List a project's threads with their status and model."),
  Command.withHandler(
    Effect.fn("cli.thread.list")(function* (flags) {
      const cwd = yield* HostProcessWorkingDirectory;
      const path = yield* Path.Path;
      return yield* withStudioMcp(flags, (session) =>
        Effect.gen(function* () {
          const project = yield* resolveProject(session, optional(flags.project), {
            cwd,
            resolve: (value) => path.resolve(cwd, value),
          });
          const statuses = Option.match(flags.status, {
            onNone: () => undefined,
            onSome: (value) =>
              value
                .split(",")
                .map((status) => status.trim())
                .filter((status) => status.length > 0),
          });
          const result = yield* session.callTool("studio_thread_list", {
            projectId: project.id,
            limit: Math.min(100, Math.max(1, flags.limit)),
            ...(statuses === undefined || statuses.length === 0 ? {} : { statuses }),
            ...Option.match(flags.title, {
              onNone: () => ({}),
              onSome: (titleContains) => ({ titleContains }),
            }),
            ...(flags.open ? { settled: false } : {}),
            ...(flags.subagents ? { includeSubagents: true } : {}),
            ...(flags.archived ? { includeArchived: true } : {}),
            ...Option.match(flags.machine, {
              onNone: () => ({}),
              onSome: (machine) => ({ machine }),
            }),
            ...Option.match(flags.cursor, { onNone: () => ({}), onSome: (cursor) => ({ cursor }) }),
          });
          return yield* flags.json ? printJson(result) : Console.log(formatThreadList(result));
        }),
      );
    }, reportToolErrors),
  ),
);

const showCommand = Command.make("show", {
  ...toolFlags,
  thread: threadArgument,
  activity: Flag.Boolean("activity").pipe(
    Flag.withDescription("Show tool calls and other activity too, not only messages."),
    Flag.withDefault(false),
  ),
  limit: Flag.Int("limit").pipe(
    Flag.withDescription("How many items, newest last, 1 to 100 (default 20)."),
    Flag.withDefault(20),
  ),
  before: Flag.Int("before").pipe(
    Flag.withDescription("Read back: the items before this position (a result's earlierPosition)."),
    Flag.optional,
  ),
  after: Flag.Int("after").pipe(
    Flag.withDescription("Read forward from after this position; -1 starts at the oldest item."),
    Flag.optional,
  ),
  maxChars: Flag.Int("max-chars").pipe(
    Flag.withDescription("The most text to print per item (default 4000, at most 50000)."),
    Flag.withDefault(4_000),
  ),
  machine: machineFlag,
}).pipe(
  Command.withDescription("Read a thread: its status, model, folder and latest messages."),
  Command.withHandler(
    Effect.fn("cli.thread.show")(function* (flags) {
      return yield* withStudioMcp(flags, (session) =>
        Effect.gen(function* () {
          const result = yield* session.callTool("studio_thread_read", {
            threadId: threadIdFromRef(flags.thread),
            view: flags.activity ? "activity" : "messages",
            limit: Math.min(100, Math.max(1, flags.limit)),
            maxCharsPerItem: Math.min(50_000, Math.max(1, flags.maxChars)),
            // Reading from a script must not mark a delegated result as seen.
            acknowledgeResult: false,
            ...Option.match(flags.before, {
              onNone: () => ({}),
              onSome: (beforePosition) => ({ beforePosition }),
            }),
            ...Option.match(flags.after, {
              onNone: () => ({}),
              onSome: (afterPosition) => ({ afterPosition }),
            }),
            ...Option.match(flags.machine, {
              onNone: () => ({}),
              onSome: (machine) => ({ machine }),
            }),
          });
          if (flags.json) return yield* printJson(result);
          if (!isRecord(result)) return;
          yield* Console.log(formatThreadHeader(result.thread));
          const items = Array.isArray(result.items) ? result.items : [];
          for (const item of items) {
            const line = formatTimelineItem(item);
            if (line !== null) yield* Console.log(line);
          }
          if (typeof result.earlierPosition === "number") {
            yield* Console.log(`Earlier messages: --before ${result.earlierPosition}`);
          }
        }),
      );
    }, reportToolErrors),
  ),
);

const waitCommand = Command.make("wait", {
  ...toolFlags,
  threads: Argument.String("thread").pipe(
    Argument.withDescription("One or more thread ids or studio://thread links, at most 20."),
    Argument.variadic,
  ),
  any: Flag.Boolean("any").pipe(
    Flag.withDescription("Return as soon as one thread settles, not all of them."),
    Flag.withDefault(false),
  ),
  timeout: timeoutFlag,
}).pipe(
  Command.withDescription(
    "Wait until threads settle and print each one's last reply. Exits 0 when done, 1 when a run failed, 2 on timeout.",
  ),
  Command.withHandler(
    Effect.fn("cli.thread.wait")(function* (flags) {
      if (flags.threads.length === 0)
        return yield* usageError("Name at least one thread to wait on.");
      const timeoutMs = yield* timeoutMsOf(flags.timeout, 10 * 60_000);
      return yield* withStudioMcp(flags, (session) =>
        waitThreads(session, {
          threads: flags.threads.map((thread) => threadIdFromRef(String(thread))),
          any: flags.any,
          timeoutMs,
        }).pipe(Effect.flatMap((result) => printWaited(result, flags.json))),
      );
    }, reportToolErrors),
  ),
);

const followCommand = Command.make("follow", {
  ...studioMcpFlagsOnly(),
  thread: threadArgument,
  activity: Flag.Boolean("activity").pipe(
    Flag.withDescription("Print tool calls and other activity too, not only messages."),
    Flag.withDefault(false),
  ),
  history: Flag.Boolean("history").pipe(
    Flag.withDescription("Print the whole thread first, not only what arrives from now."),
    Flag.withDefault(false),
  ),
  machine: machineFlag,
  timeout: timeoutFlag,
}).pipe(
  Command.withDescription(
    "Print a thread's messages as they arrive, until its run settles. Exits 2 when --timeout passes first.",
  ),
  Command.withHandler(
    Effect.fn("cli.thread.follow")(function* (flags) {
      const timeoutMs = yield* timeoutMsOf(flags.timeout, 60 * 60_000);
      const target = {
        threadId: threadIdFromRef(flags.thread),
        machine: optional(flags.machine),
      };
      return yield* withStudioMcp(flags, (session) =>
        Effect.gen(function* () {
          const afterPosition = flags.history
            ? -1
            : yield* newestPosition(session, {
                ...target,
                view: flags.activity ? "activity" : "messages",
              });
          return yield* finishWaiting(
            yield* followThread(session, {
              ...target,
              timeoutMs,
              activity: flags.activity,
              afterPosition,
            }),
          );
        }),
      );
    }, reportToolErrors),
  ),
);

function studioMcpFlagsOnly() {
  const { json: _json, ...rest } = toolFlags;
  return rest;
}

const stopCommand = Command.make("stop", {
  ...toolFlags,
  thread: threadArgument,
  reason: Flag.String("reason").pipe(
    Flag.withDescription("Why, recorded with the interruption."),
    Flag.optional,
  ),
  machine: machineFlag,
}).pipe(
  Command.withDescription("Interrupt a thread's running turn. Its queue is then held."),
  Command.withHandler(
    Effect.fn("cli.thread.stop")(function* (flags) {
      return yield* withStudioMcp(flags, (session) =>
        Effect.gen(function* () {
          const result = yield* session.callTool("studio_thread_interrupt", {
            threadId: threadIdFromRef(flags.thread),
            ...Option.match(flags.reason, { onNone: () => ({}), onSome: (reason) => ({ reason }) }),
            ...Option.match(flags.machine, {
              onNone: () => ({}),
              onSome: (machine) => ({ machine }),
            }),
          });
          return yield* flags.json
            ? printJson(result)
            : Console.log(
                `Thread ${threadIdFromRef(flags.thread)}: ${isRecord(result) ? text(result.status, "interrupted") : "interrupted"}.`,
              );
        }),
      );
    }, reportToolErrors),
  ),
);

export const threadCommand = Command.make("thread").pipe(
  Command.withDescription("Start, message, read, wait on and stop threads in the running app."),
  Command.withSubcommands([
    startCommand,
    sendCommand,
    steerCommand,
    listCommand,
    showCommand,
    waitCommand,
    followCommand,
    stopCommand,
  ]),
);
