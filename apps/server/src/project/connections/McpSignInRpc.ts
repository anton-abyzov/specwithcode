// @effect-diagnostics nodeBuiltinImport:off - the tools' CLIs run as child processes of this server.
/**
 * `mcpSignIn.*` (1557): Claude Code's and Codex's own sign-in to a remote MCP
 * server on this machine. The check asks each tool; the sign-in runs the tool's
 * login. One sign-in per server process, shared by every window.
 *
 * Each tool runs with this server's own environment: the one the Integrations
 * matrix reads the tools' config files with, and the one the default Codex and
 * Claude Code instances run with. A provider instance with its own home folder
 * keeps its own MCP entries and sign-ins, which neither the matrix nor this
 * check shows.
 */
import { runtimeRootOf } from "../ProjectRuntimeRoot.ts";
import * as NodeChildProcess from "node:child_process";
import { ServerConfig } from "../../config.ts";
import {
  copilotHome,
  readCopilotFailures,
  updateCopilotFailures,
} from "../../provider/acp/CopilotMcpSignInGuard.ts";
import * as NodeOS from "node:os";

import {
  McpSignInError,
  WS_METHODS,
  WsMcpSignInRpcGroup,
  type McpSignInEntry,
  type McpSignInTool,
  type ProjectId,
} from "@specweave-studio/contracts";
import { HostProcessEnvironment, HostProcessPlatform } from "@specweave-studio/shared/hostProcess";
import { resolveSpawnCommand } from "@specweave-studio/shared/shell";
import { teamRulesConnectionRefusal } from "@specweave-studio/shared/teamRules";
import * as Clock from "effect/Clock";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";

import { RpcInstrumentation } from "../../observability/RpcInstrumentation.ts";
import * as ProjectStore from "../../orchestration-v2/ProjectStore.ts";
import * as ServerSettings from "../../serverSettings.ts";
import { currentTeamRules } from "../../teamRules/TeamRules.ts";
import * as PtyAdapter from "../../terminal/PtyAdapter.ts";
import {
  makeAccountConnectorsReader,
  type AccountConnectorsReader,
} from "./ClaudeAccountConnectors.ts";
import { makeMcpSignInFlow, McpSignInRefused, type McpSignInFlow } from "./McpSignInFlow.ts";
import { checkMcpSignIn, type McpToolRun } from "./McpSignInStatus.ts";

const RUN_TIMEOUT_MS = 30_000;
const OUTPUT_LIMIT = 1_048_576;

/** What the handlers need from this machine: asking the tools, and the one sign-in flow. */
export class McpSignInTools extends Context.Service<
  McpSignInTools,
  {
    readonly check: (
      servers: ReadonlyArray<{ readonly tool: McpSignInTool; readonly name: string }>,
      cwd: string,
    ) => Promise<McpSignInEntry[]>;
    readonly copilotFailures: () => ReturnType<typeof readCopilotFailures>;
    readonly clearCopilotFailure: (name: string) => Promise<void>;
    readonly flow: McpSignInFlow;
    /** The claude.ai connectors Claude Code has on this machine. */
    readonly accountConnectors: AccountConnectorsReader["read"];
  }
>()("specweave-studio/project/connections/McpSignInRpc/McpSignInTools") {}

/** Colour off; nothing opens a browser here: the person opens the link where they are. */
const toolEnvironment = (env: NodeJS.ProcessEnv, platform: NodeJS.Platform): NodeJS.ProcessEnv => ({
  ...env,
  NO_COLOR: "1",
  BROWSER: platform === "win32" ? "cmd /c rem" : "true",
});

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

/**
 * What a PTY can start. A PTY runs one program with no shell, so an npm shim is
 * swapped for the executable it starts; a `.cmd` or `.bat` that still needs
 * cmd.exe is refused, because cmd.exe-escaped arguments would arrive literally.
 */
export function ptyCommand(
  tool: McpSignInTool,
  resolved: {
    readonly command: string;
    readonly args: ReadonlyArray<string>;
    readonly shell: boolean;
  },
): { readonly command: string; readonly args: ReadonlyArray<string> } {
  if (resolved.shell)
    throw new McpSignInRefused(
      `${tool === "codex" ? "Codex" : "Claude Code"} on this machine starts through a script the sign-in cannot run. Run its "mcp login" command in a terminal there.`,
    );
  return { command: resolved.command, args: resolved.args };
}

/**
 * One sign-in per server process. ws.ts builds these handlers for each
 * connection, so a flow held by the layer would give every window its own and
 * the second window could not see the first one's card. The same holds for
 * `gh auth login` in sourceControl/gitHubSignInRpc.ts. What the first build
 * captures (the PTY adapter, server settings, this process's environment) is
 * the same for every connection.
 */
let sharedFlow: McpSignInFlow | undefined;
/** One reader per server process, for the same reason: its minute of reuse is shared. */
let sharedConnectors: AccountConnectorsReader | undefined;

/** The tools as this machine runs them, with the provider settings' command paths. */
export const layerTools = Layer.effect(
  McpSignInTools,
  Effect.gen(function* () {
    const pty = yield* PtyAdapter.PtyAdapter;
    const settings = yield* ServerSettings.ServerSettingsService;
    const env = toolEnvironment(yield* HostProcessEnvironment, yield* HostProcessPlatform);
    const runEffect = Effect.runPromiseWith(yield* Effect.context<never>());
    const resolve = (tool: McpSignInTool, args: ReadonlyArray<string>, forPty = false) =>
      settings.getSettings.pipe(
        Effect.map((current) =>
          tool === "codex"
            ? current.providers.codex.binaryPath || "codex"
            : current.providers.claudeAgent.binaryPath || "claude",
        ),
        Effect.orElseSucceed(() => tool),
        Effect.flatMap((command) =>
          resolveSpawnCommand(command, args, { env, ...(forPty ? { bypassNpmShim: true } : {}) }),
        ),
      );
    const check = (
      servers: ReadonlyArray<{ readonly tool: McpSignInTool; readonly name: string }>,
      cwd: string,
    ) =>
      checkMcpSignIn(
        {
          run: (tool, args) =>
            runEffect(resolve(tool, args)).then((spawn) =>
              execTool(spawn.command, spawn.args, spawn.shell, cwd, env),
            ),
        },
        servers,
      );
    const flow = (sharedFlow ??= makeMcpSignInFlow({
      spawn: async (tool, args, cwd) => {
        const spawn = ptyCommand(tool, await runEffect(resolve(tool, args, true)));
        return runEffect(
          pty.spawn({
            shell: spawn.command,
            args: [...spawn.args],
            cwd,
            // Wide enough that the authorize link is never wrapped.
            cols: 400,
            rows: 40,
            env: { ...env, TERM: env.TERM || "xterm-256color" },
          }),
        );
      },
      check: async (tool, name, cwd) => {
        const [entry] = await check([{ tool, name }], cwd);
        return entry?.state ?? "unknown";
      },
    }));
    // Run outside any project, so no project's own servers are contacted.
    const connectors = (sharedConnectors ??= makeAccountConnectorsReader({
      run: (args) =>
        runEffect(resolve("claude", args)).then((spawn) =>
          execTool(spawn.command, spawn.args, spawn.shell, NodeOS.tmpdir(), env),
        ),
    }));
    const { stateDir } = yield* ServerConfig;
    const home = copilotHome(env, process.cwd());
    return McpSignInTools.of({
      check,
      flow,
      accountConnectors: connectors.read,
      copilotFailures: () => readCopilotFailures(stateDir, home),
      clearCopilotFailure: (name) => updateCopilotFailures(stateDir, home, name),
    });
  }),
);

const failure = (reason: string) => new McpSignInError({ reason });
const refusal = (cause: unknown) =>
  failure(
    cause instanceof McpSignInRefused ? cause.message : "This machine could not run the sign-in.",
  );

export const layerHandlers = WsMcpSignInRpcGroup.middleware(RpcInstrumentation).toLayer(
  Effect.gen(function* () {
    const tools = yield* McpSignInTools;
    const projects = yield* ProjectStore.ProjectStoreV2;
    const folder = (projectId: ProjectId | undefined) =>
      projectId === undefined
        ? Effect.succeed(NodeOS.homedir())
        : projects.get(projectId).pipe(
            Effect.flatMap((project) =>
              Option.isNone(project)
                ? Effect.succeed(NodeOS.homedir())
                : // A project with no folder checks from its app-managed folder. When that
                  // cannot be made the check reads as for no project: only sign-ins, no agent.
                  runtimeRootOf({
                    id: project.value.projectId,
                    workspaceRoot: project.value.workspaceRoot,
                  }).pipe(Effect.map((root) => root ?? NodeOS.homedir())),
            ),
            Effect.orElseSucceed(() => NodeOS.homedir()),
          );
    return {
      [WS_METHODS.mcpSignInCheck]: (input) =>
        Effect.gen(function* () {
          const cwd = yield* folder(input.projectId);
          const entries = yield* Effect.promise(() => tools.check(input.servers, cwd));
          return { checkedAt: yield* Clock.currentTimeMillis, entries };
        }),
      [WS_METHODS.mcpSignInStart]: (input) =>
        Effect.gen(function* () {
          const refused = teamRulesConnectionRefusal(yield* currentTeamRules, [input.name]);
          if (refused !== null) return yield* failure(refused.message);
          const cwd = yield* folder(input.projectId);
          return yield* Effect.try({
            try: () => tools.flow.start(input.tool, input.name, cwd),
            catch: refusal,
          });
        }),
      [WS_METHODS.mcpSignInStatus]: (input) =>
        Effect.gen(function* () {
          const status = tools.flow.status();
          if (!input.includeCopilotFailures) return status;
          const rows = yield* Effect.tryPromise({
            try: tools.copilotFailures,
            catch: () => failure("Could not read Copilot sign-in records."),
          });
          return {
            ...status,
            copilotFailures: Object.entries(rows).map(([name, row]) => ({ name, ...row })),
          };
        }),
      [WS_METHODS.clearCopilotSignInFailure]: ({ name }) =>
        Effect.tryPromise({
          try: () => tools.clearCopilotFailure(name),
          catch: () => failure("Could not clear the Copilot sign-in record."),
        }),
      [WS_METHODS.mcpSignInSubmit]: (input) =>
        Effect.try({
          try: () => tools.flow.submit(input.flowId, input.redirectUrl),
          catch: refusal,
        }),
      [WS_METHODS.mcpAccountConnectors]: (input) =>
        Clock.currentTimeMillis.pipe(
          Effect.flatMap((now) =>
            Effect.promise(() => tools.accountConnectors(input.fresh === true, now)),
          ),
        ),
      [WS_METHODS.mcpSignInCancel]: (input) => Effect.sync(() => tools.flow.cancel(input.flowId)),
    };
  }),
);

export const layerRpcHandlers = layerHandlers.pipe(Layer.provide(layerTools));
