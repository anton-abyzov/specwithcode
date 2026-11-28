// @effect-diagnostics nodeBuiltinImport:off - the tools' CLIs run as child processes of this server.
/**
 * `mcpSignIn.*` (1557): Claude Code's and Codex's own sign-in to a remote MCP
 * server on this machine. The check asks each tool; the sign-in runs the tool's
 * login. One sign-in per server process, shared by every window. Each tool
 * runs with this server's own environment, the one the Integrations matrix
 * reads the tools' config files with, so the status describes the entries the
 * matrix shows.
 */
import * as NodeChildProcess from "node:child_process";
import * as NodeOS from "node:os";

import {
  McpSignInError,
  WS_METHODS,
  WsMcpSignInRpcGroup,
  type McpSignInTool,
  type ProjectId,
} from "@specweave-studio/contracts";
import { HostProcessEnvironment, HostProcessPlatform } from "@specweave-studio/shared/hostProcess";
import { resolveSpawnCommand } from "@specweave-studio/shared/shell";
import { teamRulesConnectionRefusal } from "@specweave-studio/shared/teamRules";
import * as Clock from "effect/Clock";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";

import { RpcInstrumentation } from "../../observability/RpcInstrumentation.ts";
import * as ProjectStore from "../../orchestration-v2/ProjectStore.ts";
import * as ServerSettings from "../../serverSettings.ts";
import { currentTeamRules } from "../../teamRules/TeamRules.ts";
import * as PtyAdapter from "../../terminal/PtyAdapter.ts";
import { makeMcpSignInFlow, McpSignInRefused, type McpSignInFlow } from "./McpSignInFlow.ts";
import { checkMcpSignIn, type McpToolRun } from "./McpSignInStatus.ts";

const RUN_TIMEOUT_MS = 30_000;
const OUTPUT_LIMIT = 1_048_576;

/** The tools' own variables; colour and update notices only get in the way of reading them. */
const toolEnvironment = (env: NodeJS.ProcessEnv, platform: NodeJS.Platform): NodeJS.ProcessEnv => {
  const next: NodeJS.ProcessEnv = { ...env, NO_COLOR: "1" };
  // Nothing opens a browser on this machine: the person opens the link where they are.
  next.BROWSER = platform === "win32" ? "cmd /c rem" : "true";
  return next;
};

function execTool(
  command: string,
  args: ReadonlyArray<string>,
  shell: boolean,
  cwd: string,
  env: NodeJS.ProcessEnv,
): Promise<McpToolRun> {
  return new Promise((resolve) => {
    NodeChildProcess.execFile(
      command,
      [...args],
      { cwd, env, shell, timeout: RUN_TIMEOUT_MS, maxBuffer: OUTPUT_LIMIT, windowsHide: true },
      (error, stdout, stderr) => {
        const code = (error as { code?: unknown } | null)?.code;
        resolve({
          exitCode: error ? (typeof code === "number" ? code : null) : 0,
          stdout: String(stdout),
          stderr: String(stderr),
          ...(code === "ENOENT" ? { missing: true } : {}),
        });
      },
    );
  });
}

let shared: McpSignInFlow | undefined;
/** The folder the running sign-in uses, so Claude Code finds a project's own entry. */
let sharedCwd: string = NodeOS.homedir();

const failure = (reason: string) => new McpSignInError({ reason });

export const layerRpcHandlers = WsMcpSignInRpcGroup.middleware(RpcInstrumentation).toLayer(
  Effect.gen(function* () {
    const pty = yield* PtyAdapter.PtyAdapter;
    const settings = yield* ServerSettings.ServerSettingsService;
    const projects = yield* ProjectStore.ProjectStoreV2;
    const env = yield* HostProcessEnvironment;
    const platform = yield* HostProcessPlatform;
    const toolEnv = () => toolEnvironment(env, platform);
    const context = yield* Effect.context<never>();
    const runEffect = Effect.runPromiseWith(context);

    const binary = (tool: McpSignInTool) =>
      settings.getSettings.pipe(
        Effect.map((current) =>
          tool === "codex"
            ? current.providers.codex.binaryPath || "codex"
            : current.providers.claudeAgent.binaryPath || "claude",
        ),
        Effect.orElseSucceed(() => tool),
      );
    const resolve = (tool: McpSignInTool, args: ReadonlyArray<string>) =>
      Effect.flatMap(binary(tool), (command) =>
        resolveSpawnCommand(command, args, { env: toolEnv() }),
      );
    const run = (cwd: string) => (tool: McpSignInTool, args: ReadonlyArray<string>) =>
      runEffect(resolve(tool, args)).then((spawn) =>
        execTool(spawn.command, spawn.args, spawn.shell, cwd, toolEnv()),
      );
    const folder = (projectId: ProjectId | undefined) =>
      projectId === undefined
        ? Effect.succeed(NodeOS.homedir())
        : projects.get(projectId).pipe(
            Effect.map((project) =>
              Option.isSome(project) ? project.value.workspaceRoot : NodeOS.homedir(),
            ),
            Effect.orElseSucceed(() => NodeOS.homedir()),
          );

    const flow = (shared ??= makeMcpSignInFlow({
      spawn: async (tool, args) => {
        const spawn = await runEffect(resolve(tool, args));
        const base = toolEnv();
        return runEffect(
          pty.spawn({
            shell: spawn.command,
            args: [...spawn.args],
            cwd: sharedCwd,
            // Wide enough that the authorize link is never wrapped.
            cols: 400,
            rows: 40,
            env: { ...base, TERM: base.TERM || "xterm-256color" },
          }),
        );
      },
      check: async (tool, name) => {
        const [entry] = await checkMcpSignIn({ run: run(sharedCwd) }, [{ tool, name }]);
        return entry?.state ?? "unknown";
      },
    }));

    const refusedName = (name: string) =>
      currentTeamRules.pipe(
        Effect.map((rules) => teamRulesConnectionRefusal(rules, [name])?.message ?? null),
      );
    const refusal = (cause: unknown) =>
      failure(
        cause instanceof McpSignInRefused
          ? cause.message
          : "This machine could not run the sign-in.",
      );

    return {
      [WS_METHODS.mcpSignInCheck]: (input) =>
        Effect.gen(function* () {
          const cwd = yield* folder(input.projectId);
          const entries = yield* Effect.promise(() =>
            checkMcpSignIn({ run: run(cwd) }, input.servers),
          );
          return { checkedAt: yield* Clock.currentTimeMillis, entries };
        }),
      [WS_METHODS.mcpSignInStart]: (input) =>
        Effect.gen(function* () {
          const refused = yield* refusedName(input.name);
          if (refused !== null) return yield* failure(refused);
          sharedCwd = yield* folder(input.projectId);
          return yield* Effect.try({
            try: () => flow.start(input.tool, input.name),
            catch: refusal,
          });
        }),
      [WS_METHODS.mcpSignInStatus]: () => Effect.sync(() => flow.status()),
      [WS_METHODS.mcpSignInSubmit]: (input) =>
        Effect.try({ try: () => flow.submit(input.flowId, input.redirectUrl), catch: refusal }),
      [WS_METHODS.mcpSignInCancel]: (input) => Effect.sync(() => flow.cancel(input.flowId)),
    };
  }),
);
