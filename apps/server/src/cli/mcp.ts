/**
 * `specweave-studio mcp tools` and `mcp call`: every tool the running app
 * offers, from a shell.
 *
 * The typed verbs (`thread`, `routine`, `worktree create`) cover the common
 * work. `mcp call` reaches the rest with the same sign-in and the same
 * refusals: a tool that acts on the calling thread (preview, desktop and
 * device control) answers an outside caller with its own refusal, printed as
 * it is.
 *
 * @module mcp
 */
import * as Console from "effect/Console";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import { Argument, Command, Flag } from "effect/cli";

import { withStudioMcp } from "./studioMcpClient.ts";
import {
  oneLine,
  parseToolArguments,
  printJson,
  readStdin,
  table,
  toolFlags,
  usageError,
  reportToolErrors,
} from "./toolCommand.ts";

const toolsCommand = Command.make("tools", {
  ...toolFlags,
  filter: Flag.String("filter").pipe(
    Flag.withDescription("Only tools whose name contains this text."),
    Flag.optional,
  ),
}).pipe(
  Command.withDescription(
    "List the tools the running app offers this caller. --json adds each tool's full description and argument schema.",
  ),
  Command.withHandler(
    Effect.fn("cli.mcp.tools")(function* (flags) {
      return yield* withStudioMcp(flags, (session) =>
        Effect.gen(function* () {
          const needle = Option.getOrUndefined(flags.filter)?.toLowerCase();
          const tools = (yield* session.listTools).filter(
            (tool) => needle === undefined || tool.name.toLowerCase().includes(needle),
          );
          if (flags.json) return yield* printJson({ tools });
          return yield* Console.log(
            tools.length === 0
              ? "No tools match."
              : table(
                  ["TOOL", "KIND", "WHAT IT DOES"],
                  tools.map((tool) => [
                    tool.name,
                    tool.readOnly ? "read" : "change",
                    oneLine(tool.description, 90),
                  ]),
                ),
          );
        }),
      );
    }, reportToolErrors),
  ),
);

const callCommand = Command.make("call", {
  ...toolFlags,
  tool: Argument.String("tool").pipe(
    Argument.withDescription("The tool's name, from `mcp tools`."),
  ),
  pairs: Argument.String("key=value").pipe(
    Argument.withDescription(
      "Arguments as key=value. Numbers, true, false, null and JSON are read as such; key:=text keeps text as it is.",
    ),
    Argument.variadic,
  ),
  args: Flag.String("args").pipe(
    Flag.withDescription(
      "Arguments as one JSON object. `-` reads it from standard input. key=value pairs win.",
    ),
    Flag.optional,
  ),
}).pipe(
  Command.withDescription(
    "Call one tool and print its result as JSON. A refusal prints its message and code and exits 1.",
  ),
  Command.withHandler(
    Effect.fn("cli.mcp.call")(function* (flags) {
      const raw = Option.getOrUndefined(flags.args);
      const argsJson = raw === "-" ? yield* readStdin : raw;
      const parsed = parseToolArguments(flags.pairs.map(String), argsJson);
      if (!parsed.ok) return yield* usageError(parsed.reason);
      return yield* withStudioMcp(flags, (session) =>
        session.callTool(flags.tool, parsed.value).pipe(Effect.flatMap(printJson)),
      );
    }, reportToolErrors),
  ),
);

export const mcpCommand = Command.make("mcp").pipe(
  Command.withDescription("List and call the running app's tools directly."),
  Command.withSubcommands([toolsCommand, callCommand]),
);
