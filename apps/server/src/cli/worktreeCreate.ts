/**
 * `specweave-studio worktree create` and `worktree list`.
 *
 * The app owns every worktree it makes: its cleanup and its "who uses this
 * folder" answers go by the thread bound to it. So `create` starts a thread
 * bound to a new worktree (`studio_thread_launch` with a worktree strategy),
 * idle unless a first message is given, and prints the folder. A worktree made
 * with plain `git worktree add` would have no owner the app knows.
 *
 * @module worktreeCreate
 */
import { HostProcessWorkingDirectory } from "@specweave-studio/shared/hostProcess";
import * as Console from "effect/Console";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as Path from "effect/Path";
import { Argument, Command, Flag } from "effect/cli";

import { withStudioMcp } from "./studioMcpClient.ts";
import { buildThreadLaunchArguments } from "./thread.ts";
import {
  isRecord,
  messageFrom,
  printJson,
  resolveProject,
  setExitCode,
  table,
  text,
  localThreadIdFromRef,
  TOOL_EXIT_TIMED_OUT,
  toolFlags,
  usageError,
  reportToolErrors,
} from "./toolCommand.ts";

/** How long `create` waits for the app to prepare the folder before printing what it has. */
const PREPARATION_BUDGET_MS = 60_000;
const PREPARATION_POLL_MS = 500;

export const formatRefList = (result: unknown): string => {
  const refs = isRecord(result) && Array.isArray(result.refs) ? result.refs.filter(isRecord) : [];
  if (refs.length === 0) return "No branches match.";
  return table(
    ["BRANCH", "CURRENT", "FOLDER"],
    refs.map((ref) => [
      text(ref.name),
      ref.current === true ? "yes" : "",
      text(ref.worktreePath, "-"),
    ]),
  );
};

const optional = <A>(value: Option.Option<A>): A | undefined => Option.getOrUndefined(value);

export const worktreeCreateCommand = Command.make("create", {
  ...toolFlags,
  project: Flag.String("project").pipe(
    Flag.withDescription(
      "The project: its id, title or folder. Default: the project that holds the current directory.",
    ),
    Flag.optional,
  ),
  branch: Flag.String("branch").pipe(
    Flag.withDescription("The new branch; it also names the worktree folder."),
  ),
  base: Flag.String("base").pipe(
    Flag.withDescription("The branch to start from. Default: main."),
    Flag.optional,
  ),
  fromOrigin: Flag.Boolean("from-origin").pipe(
    Flag.withDescription("Fetch origin and start from the remote branch."),
    Flag.withDefault(false),
  ),
  repository: Flag.String("repository").pipe(
    Flag.withDescription(
      "For a project folder that holds several repositories: the one to make the worktree of, by its path.",
    ),
    Flag.optional,
  ),
  title: Flag.String("title").pipe(
    Flag.withDescription("The owning thread's name. Default: the branch."),
    Flag.optional,
  ),
  message: Flag.String("message").pipe(
    Flag.withAlias("m"),
    Flag.withDescription("A first task for the owning thread. Without it the thread stays idle."),
    Flag.optional,
  ),
  model: Flag.String("model").pipe(
    Flag.withDescription(
      "The owning thread's model, as <provider>/<model>. Default: the project's model; needed when the project has none.",
    ),
    Flag.optional,
  ),
}).pipe(
  Command.withDescription(
    "Create a worktree the app owns: a new branch in its own folder, bound to a new thread. Prints the thread and the folder. The project's Use worktrees setting must be on.",
  ),
  Command.withHandler(
    Effect.fn("cli.worktree.create")(function* (flags) {
      const message = yield* messageFrom(optional(flags.message));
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
            provider: undefined,
            effort: undefined,
            runtimeMode: undefined,
            plan: false,
            machine: undefined,
            worktree: flags.branch,
            base: optional(flags.base),
            fromOrigin: flags.fromOrigin,
            repository: optional(flags.repository),
            root: false,
          });
          if (!built.ok) return yield* usageError(built.reason);
          const launched = yield* session.callTool("studio_thread_launch", built.value);
          const threadId = isRecord(launched) ? text(launched.threadId) : "";
          if (threadId.length === 0) {
            yield* flags.json
              ? printJson(launched)
              : Console.error(
                  isRecord(launched)
                    ? text(launched.message, "No worktree was made.")
                    : "No worktree was made.",
                );
            return yield* setExitCode(1);
          }
          // Preparation runs after the launch answers; the folder is known once it ends.
          // A workspace notice means the thread started in the project folder: no
          // worktree is coming, so there is nothing to wait for.
          const notice = isRecord(launched) ? text(launched.workspaceNotice) : "";
          const started = yield* Effect.clockWith((clock) => clock.currentTimeMillis);
          let thread: Record<string, unknown> = {};
          while (notice.length === 0) {
            const read = yield* session.callTool("studio_thread_read", {
              threadId,
              limit: 1,
              acknowledgeResult: false,
            });
            thread = isRecord(read) && isRecord(read.thread) ? read.thread : {};
            if (text(thread.worktreePath).length > 0) break;
            const now = yield* Effect.clockWith((clock) => clock.currentTimeMillis);
            if (now - started >= PREPARATION_BUDGET_MS) break;
            yield* Effect.sleep(PREPARATION_POLL_MS);
          }
          const worktreePath = text(thread.worktreePath);
          if (flags.json) {
            yield* printJson({
              threadId,
              worktreePath: worktreePath.length > 0 ? worktreePath : null,
              branch: text(thread.branch, flags.branch),
              projectId: project.id,
              ...(notice.length > 0 ? { workspaceNotice: notice } : {}),
            });
          } else {
            yield* Console.log(
              worktreePath.length > 0
                ? `Worktree ${worktreePath} on ${text(thread.branch, flags.branch)}, owned by thread ${threadId}.`
                : `Thread ${threadId} was started, but it has no worktree${notice.length > 0 ? "" : " yet; `thread show` reports its folder"}.`,
            );
            if (notice.length > 0) yield* Console.error(notice);
          }
          // No folder and no notice: preparation outlasted the budget and is still going.
          if (worktreePath.length === 0)
            yield* setExitCode(notice.length > 0 ? 1 : TOOL_EXIT_TIMED_OUT);
        }),
      );
    }, reportToolErrors),
  ),
);

export const worktreeListCommand = Command.make("list", {
  ...toolFlags,
  thread: Argument.String("thread").pipe(
    Argument.withDescription(
      "A thread id; its repository's branches and their folders are listed.",
    ),
  ),
  query: Flag.String("query").pipe(
    Flag.withDescription("Only branches whose name contains this text."),
    Flag.optional,
  ),
  limit: Flag.Int("limit").pipe(
    Flag.withDescription("How many to list, 1 to 200 (default 50)."),
    Flag.withDefault(50),
  ),
}).pipe(
  Command.withDescription(
    "List a thread's repository branches and the worktree folder each is checked out in.",
  ),
  Command.withHandler(
    Effect.fn("cli.worktree.list")(function* (flags) {
      const threadId = localThreadIdFromRef(flags.thread);
      if (threadId === null)
        return yield* usageError(
          "That thread is on another machine. `worktree list` reads this machine's threads; run it there.",
        );
      return yield* withStudioMcp(flags, (session) =>
        Effect.gen(function* () {
          const result = yield* session.callTool("studio_worktree_list", {
            threadId,
            refKind: "local",
            limit: Math.min(200, Math.max(1, flags.limit)),
            ...Option.match(flags.query, { onNone: () => ({}), onSome: (query) => ({ query }) }),
          });
          return yield* flags.json ? printJson(result) : Console.log(formatRefList(result));
        }),
      );
    }, reportToolErrors),
  ),
);
