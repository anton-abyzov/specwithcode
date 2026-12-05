/**
 * `specweave-studio agent-context`: what an agent can do here, as one
 * document: the tool-backed CLI verbs with the tool each one calls, and every
 * tool the running app offers with its argument schema.
 *
 * The verb list is written by hand so it can say which tool a verb calls;
 * `agentContext.test.ts` runs `--help` on every entry, so a verb that is
 * renamed or removed fails there.
 *
 * @module agentContext
 */
import * as Console from "effect/Console";
import * as Effect from "effect/Effect";
import { Command, Flag } from "effect/cli";

import { type StudioMcpToolInfo, withStudioMcp } from "./studioMcpClient.ts";
import { printJson, reportToolErrors, toolFlags } from "./toolCommand.ts";

export interface AgentContextVerb {
  /** The words after the CLI's name. */
  readonly command: string;
  readonly usage: string;
  readonly summary: string;
  /** The app tools the verb calls; empty when it works without the running app. */
  readonly tools: ReadonlyArray<string>;
}

export const AGENT_CONTEXT_VERBS: ReadonlyArray<AgentContextVerb> = [
  {
    command: "project list",
    usage: "project list [--json]",
    summary: "List projects with their ids and folders.",
    tools: ["studio_project_list"],
  },
  {
    command: "thread start",
    usage:
      'thread start [--project <id|title|folder>] -m "<task>" [--model <provider>/<model>] [--effort <level>] [--worktree <branch> [--base <ref>] [--from-origin] [--repository <path>]] [--wait|--follow] [--json]',
    summary: "Start a thread in a project, optionally in its own worktree.",
    tools: ["studio_project_list", "studio_thread_launch"],
  },
  {
    command: "thread send",
    usage:
      'thread send <thread> "<message>" [--mode auto|queue|steer|restart] [--wait|--follow] [--json]',
    summary: "Send a message to a thread.",
    tools: ["studio_thread_send"],
  },
  {
    command: "thread steer",
    usage: 'thread steer <thread> "<message>" [--json]',
    summary: "Steer a running thread: the message joins its current turn.",
    tools: ["studio_thread_send"],
  },
  {
    command: "thread list",
    usage:
      "thread list [--project <p>] [--status <a,b>] [--title <text>] [--open] [--limit <n>] [--json]",
    summary: "List a project's threads with status and model.",
    tools: ["studio_project_list", "studio_thread_list"],
  },
  {
    command: "thread show",
    usage: "thread show <thread> [--activity] [--limit <n>] [--before <position>] [--json]",
    summary: "Read a thread's status, folder and latest messages.",
    tools: ["studio_thread_read"],
  },
  {
    command: "thread wait",
    usage: "thread wait <thread...> [--any] [--timeout 10m] [--json]",
    summary: "Wait until threads settle. Exit 0 done, 1 failed, 2 timed out.",
    tools: ["studio_threads_wait"],
  },
  {
    command: "thread follow",
    usage: "thread follow <thread> [--activity] [--history] [--timeout 1h]",
    summary: "Print a thread's messages as they arrive until its run settles.",
    tools: ["studio_thread_wait", "studio_thread_read"],
  },
  {
    command: "thread stop",
    usage: "thread stop <thread> [--reason <text>] [--json]",
    summary: "Interrupt a thread's running turn.",
    tools: ["studio_thread_interrupt"],
  },
  {
    command: "worktree create",
    usage:
      "worktree create [--project <p>] --branch <name> [--base <ref>] [--from-origin] [--repository <path>] [--model <provider>/<model>] [--json]",
    summary: "Create an app-owned worktree bound to a new thread.",
    tools: ["studio_project_list", "studio_thread_launch", "studio_thread_read"],
  },
  {
    command: "worktree list",
    usage: "worktree list <thread> [--query <text>] [--json]",
    summary: "List a thread's repository branches and their worktree folders.",
    tools: ["studio_worktree_list"],
  },
  {
    command: "worktree owners",
    usage: "worktree owners [--path <folder>] [--json]",
    summary: "Which threads use which folders; check before removing one.",
    tools: [],
  },
  {
    command: "routine list",
    usage: "routine list [--project <p>] [--json]",
    summary: "List routines with trigger, last run and next run.",
    tools: ["list_scheduled_tasks"],
  },
  {
    command: "routine create",
    usage:
      'routine create [--project <p>] -m "<prompt>" (--every 30m | --at 09:30 [--weekdays mon,fri | --monthly 1] | --once <date-time> | --manual | --webhook) [--check "<command>"] [--json]',
    summary: "Create a routine that runs a prompt on a trigger.",
    tools: ["studio_project_list", "schedule_task"],
  },
  {
    command: "routine update",
    usage: "routine update <routine> [-m <prompt>] [trigger flags] [--enable|--disable] [--json]",
    summary: "Change a routine or turn it on or off.",
    tools: ["list_scheduled_tasks", "update_scheduled_task"],
  },
  {
    command: "routine run",
    usage: "routine run <routine> [--json]",
    summary: "Run a routine now.",
    tools: ["run_scheduled_task_now"],
  },
  {
    command: "routine delete",
    usage: "routine delete <routine> [--json]",
    summary: "Delete a routine.",
    tools: ["list_scheduled_tasks", "delete_scheduled_task"],
  },
  {
    command: "mcp tools",
    usage: "mcp tools [--filter <text>] [--json]",
    summary: "List every tool the running app offers this caller.",
    tools: [],
  },
  {
    command: "mcp call",
    usage: "mcp call <tool> [key=value ...] [--args '<json>']",
    summary: "Call any tool and print its result as JSON.",
    tools: [],
  },
  {
    command: "plan",
    usage: "plan [--file <manifest>] [--json]",
    summary:
      "Show how this machine differs from .specwithcode/workspace.yaml. Changes nothing. Exit 2 when changes are pending.",
    tools: ["list_scheduled_tasks"],
  },
  {
    command: "apply",
    usage: "apply [--file <manifest>] [--json]",
    summary:
      "Make this machine's projects, model tracks, routines, connections and skills match the manifest.",
    tools: [
      "list_scheduled_tasks",
      "schedule_task",
      "update_scheduled_task",
      "delete_scheduled_task",
    ],
  },
  {
    command: "export",
    usage: "export [--out <file>|-] [--all] [--force] [--unchecked]",
    summary: "Write the manifest from this machine as it is now, with no secret values.",
    tools: ["list_scheduled_tasks"],
  },
  {
    command: "db query",
    usage: 'db query "SELECT ..."',
    summary: "Read the live database safely, one JSON line per row.",
    tools: [],
  },
  {
    command: "checks run",
    usage: "checks run -- <command>",
    summary: "Run a full lint, typecheck or test suite under the machine-wide gate.",
    tools: [],
  },
];

export const AGENT_CONTEXT_NOTES: ReadonlyArray<string> = [
  "Every verb above that names a tool needs SpecWithCode running on this machine, or --url and --token (SPECWITHCODE_MCP_URL, SPECWITHCODE_MCP_TOKEN) for another machine.",
  "Add --json for the tool's own result. Exit codes: 0 done, 1 refused or failed, 2 timed out while waiting.",
  "Tools that act on the calling thread (preview_*, computer_*, device_*) refuse a caller outside a thread.",
  "A thread reference is a thread id or the studio://thread link a command printed.",
];

export const buildAgentContext = (input: {
  readonly cli: string;
  readonly version: string;
  readonly tools: ReadonlyArray<StudioMcpToolInfo> | null;
}) => ({
  cli: input.cli,
  version: input.version,
  verbs: AGENT_CONTEXT_VERBS,
  notes: AGENT_CONTEXT_NOTES,
  /** null when the app could not be reached; the verbs still apply. */
  tools: input.tools,
});

export const makeAgentContextCommand = (input: {
  readonly cli: string;
  readonly version: string;
}) =>
  Command.make("agent-context", {
    ...toolFlags,
    verbsOnly: Flag.Boolean("verbs-only").pipe(
      Flag.withDescription("Leave out the app's tool list; works without the app running."),
      Flag.withDefault(false),
    ),
  }).pipe(
    Command.withDescription(
      "Print what an agent can do from this CLI: the thread, worktree and routine verbs, and every tool the running app offers with its arguments. Use --json.",
    ),
    Command.withHandler(
      Effect.fn("cli.agentContext")(function* (flags) {
        const tools = flags.verbsOnly
          ? null
          : yield* withStudioMcp(flags, (session) => session.listTools).pipe(
              Effect.catchTags({
                StudioMcpError: (error) =>
                  Console.error(`Tools left out: ${error.message}`).pipe(Effect.as(null)),
              }),
            );
        const context = buildAgentContext({ ...input, tools });
        if (flags.json) return yield* printJson(context);
        yield* Console.log(
          context.verbs.map((verb) => `${input.cli} ${verb.usage}\n    ${verb.summary}`).join("\n"),
        );
        yield* Console.log(`\n${context.notes.join("\n")}`);
        if (tools !== null) {
          yield* Console.log(
            `\n${tools.length} tools are offered; \`${input.cli} mcp tools\` lists them and \`${input.cli} agent-context --json\` adds their arguments.`,
          );
        }
      }, reportToolErrors),
    ),
  );
