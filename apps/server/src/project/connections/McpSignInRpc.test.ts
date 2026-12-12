import { expect, it } from "@effect/vitest";
import {
  AuthFilesystemReadScope,
  AuthFilesystemWriteScope,
  AuthSettingsWriteScope,
  WS_METHODS,
  WsMcpSignInRpcGroup,
  type AuthEnvironmentScope,
  type McpSignInFlowState,
} from "@specweave-studio/contracts";
import { parseTeamRulesText } from "@specweave-studio/shared/teamRules";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as RpcTest from "effect/rpc/RpcTest";

import * as Authorization from "../../auth/RpcAuthorization.ts";
import { requiredScopeForRpcMethod } from "../../auth/RpcAuthorization.ts";
import { rpcInstrumentationLayer } from "../../observability/RpcInstrumentation.ts";
import * as ProjectStore from "../../orchestration-v2/ProjectStore.ts";
import { TeamRules, teamRulesOf } from "../../teamRules/TeamRules.ts";
import { McpSignInRefused } from "./McpSignInFlow.ts";
import * as McpSignInRpc from "./McpSignInRpc.ts";

const METHODS = [
  WS_METHODS.clearCopilotSignInFailure,
  WS_METHODS.mcpSignInCheck,
  WS_METHODS.mcpSignInStart,
  WS_METHODS.mcpSignInStatus,
  WS_METHODS.mcpSignInSubmit,
  WS_METHODS.mcpSignInCancel,
  // Listing the account's connectors contacts every server Claude Code has there.
  WS_METHODS.mcpAccountConnectors,
] as const;

const IDLE: McpSignInFlowState = {
  flowId: null,
  phase: "idle",
  tool: null,
  name: null,
  link: null,
  failure: null,
  message: null,
  expiresAt: null,
};

/** Tools that record each call instead of running a CLI. */
const fakeTools = (status: McpSignInFlowState = IDLE, unreadable = false) => {
  const calls: Array<string> = [];
  const layer = Layer.succeed(McpSignInRpc.McpSignInTools, {
    copilotFailures: async () => {
      if (unreadable) throw new SyntaxError("Malformed Copilot state");
      return [
        { homeId: "first", name: "hf", reason: "Cancelled", failedAt: 12 },
        { homeId: "second", name: "hf", reason: "Expired", failedAt: 13 },
      ];
    },
    clearCopilotFailure: async (name, id) => {
      calls.push("clear " + name + " " + id);
    },
    accountConnectors: async (fresh) => {
      calls.push(`connectors ${fresh ? "fresh" : "reused"}`);
      return { status: "read" as const, checkedAt: 1, connectors: [] };
    },
    check: async (servers, cwd) => {
      calls.push(`check ${servers.map((s) => `${s.tool}:${s.name}`).join(",")} in ${cwd}`);
      return servers.map((s) => ({ ...s, state: "needs-sign-in" as const }));
    },
    flow: {
      start: (tool, name, cwd) => {
        calls.push(`start ${tool}:${name} in ${cwd}`);
        return { ...IDLE, flowId: "f1", phase: "starting", tool, name };
      },
      status: () => status,
      submit: () => {
        calls.push("submit");
        throw new McpSignInRefused("Paste the whole address from the browser's address bar.");
      },
      cancel: () => IDLE,
    },
  });
  return { calls, layer };
};

const projects = Layer.succeed(ProjectStore.ProjectStoreV2, {
  get: (projectId: string) =>
    Effect.succeed(projectId === "p1" ? Option.some({ workspaceRoot: "/work/p1" }) : Option.none()),
} as never);

const clientFor = (
  scopes: ReadonlyArray<AuthEnvironmentScope>,
  tools: Layer.Layer<McpSignInRpc.McpSignInTools>,
  owner = true,
) =>
  RpcTest.makeClient(WsMcpSignInRpcGroup).pipe(
    Effect.provide(
      Layer.mergeAll(
        McpSignInRpc.layerHandlers,
        Authorization.layer(
          scopes,
          owner ? undefined : { kind: "device", id: "paired" },
          undefined,
          undefined,
          owner,
        ),
      ).pipe(Layer.provide(rpcInstrumentationLayer), Layer.provide(tools), Layer.provide(projects)),
    ),
  );

it("starts a PTY on a real executable and refuses a script that needs cmd.exe", () => {
  expect(
    McpSignInRpc.ptyCommand("codex", {
      command: "C:\\npm\\node_modules\\codex\\codex.exe",
      args: ["mcp", "login", "hf"],
      shell: false,
    }),
  ).toEqual({ command: "C:\\npm\\node_modules\\codex\\codex.exe", args: ["mcp", "login", "hf"] });
  expect(() =>
    McpSignInRpc.ptyCommand("claude", {
      command: '"C:\\npm\\claude.cmd"',
      args: ["mcp", "login", "hf"],
      shell: true,
    }),
  ).toThrow(/terminal/);
});

it("needs the settings write scope for every method, as gh sign-in does", () => {
  for (const method of METHODS)
    expect(requiredScopeForRpcMethod(method), method).toBe(AuthSettingsWriteScope);
});

it.effect("refuses every method without the settings scope and never runs a tool", () =>
  Effect.gen(function* () {
    const tools = fakeTools();
    const client = yield* clientFor(
      [AuthFilesystemReadScope, AuthFilesystemWriteScope],
      tools.layer,
    );
    const refused = [
      yield* client[WS_METHODS.clearCopilotSignInFailure]({ name: "hf", homeId: "second" }).pipe(
        Effect.flip,
      ),
      yield* client[WS_METHODS.mcpSignInCheck]({ servers: [{ tool: "codex", name: "hf" }] }).pipe(
        Effect.flip,
      ),
      yield* client[WS_METHODS.mcpSignInStart]({ tool: "codex", name: "hf" }).pipe(Effect.flip),
      yield* client[WS_METHODS.mcpSignInSubmit]({ flowId: "f1", redirectUrl: "x" }).pipe(
        Effect.flip,
      ),
      yield* client[WS_METHODS.mcpAccountConnectors]({ fresh: true }).pipe(Effect.flip),
      yield* client[WS_METHODS.mcpSignInStatus]({}).pipe(Effect.flip),
      yield* client[WS_METHODS.mcpSignInCancel]({ flowId: "f1" }).pipe(Effect.flip),
    ];
    for (const error of refused)
      expect(error).toMatchObject({
        _tag: "EnvironmentAuthorizationError",
        requiredPermission: AuthSettingsWriteScope,
      });
    expect(tools.calls).toEqual([]);
  }).pipe(Effect.scoped),
);

it.effect("lists the account's connectors with the settings scope, fresh only when asked", () =>
  Effect.gen(function* () {
    const tools = fakeTools();
    const client = yield* clientFor([AuthSettingsWriteScope], tools.layer);
    expect(yield* client[WS_METHODS.mcpAccountConnectors]({})).toEqual({
      status: "read",
      checkedAt: 1,
      connectors: [],
    });
    yield* client[WS_METHODS.mcpAccountConnectors]({ fresh: true });
    expect(tools.calls).toEqual(["connectors reused", "connectors fresh"]);
  }).pipe(Effect.scoped),
);

it.effect("checks and starts in the project's folder, and in the home folder without one", () =>
  Effect.gen(function* () {
    const tools = fakeTools();
    const client = yield* clientFor([AuthSettingsWriteScope], tools.layer);
    const checked = yield* client[WS_METHODS.mcpSignInCheck]({
      servers: [{ tool: "claude", name: "hf" }],
      projectId: "p1" as never,
    });
    expect(checked.entries).toEqual([{ tool: "claude", name: "hf", state: "needs-sign-in" }]);
    expect(typeof checked.checkedAt).toBe("number");
    const started = yield* client[WS_METHODS.mcpSignInStart]({ tool: "codex", name: "hf" });
    expect(started.phase).toBe("starting");
    expect(tools.calls[0]).toBe("check claude:hf in /work/p1");
    expect(tools.calls[1]).toMatch(/^start codex:hf in \//u);
    expect(tools.calls[1]).not.toContain("/work/p1");
  }).pipe(Effect.scoped),
);

it.effect("reports a refused paste as the flow's reason, not as a crash", () =>
  Effect.gen(function* () {
    const tools = fakeTools();
    const client = yield* clientFor([AuthSettingsWriteScope], tools.layer);
    const error = yield* client[WS_METHODS.mcpSignInSubmit]({
      flowId: "f1",
      redirectUrl: "http://localhost/cb?code=secret&state=s",
    }).pipe(Effect.flip);
    expect(error).toMatchObject({
      _tag: "McpSignInError",
      reason: "Paste the whole address from the browser's address bar.",
    });
    expect(JSON.stringify(error)).not.toContain("secret");
  }).pipe(Effect.scoped),
);

it.effect("refuses to start a sign-in to a server the team rules do not allow", () =>
  Effect.gen(function* () {
    const parsed = parseTeamRulesText(
      '{"version":1,"owner":"Acme","connections":{"allow":["github"]}}',
    );
    if (!parsed.ok) throw new Error(parsed.issues.join());
    const tools = fakeTools();
    const client = yield* clientFor([AuthSettingsWriteScope], tools.layer);
    const error = yield* client[WS_METHODS.mcpSignInStart]({ tool: "codex", name: "hf" }).pipe(
      Effect.flip,
      Effect.provideService(
        TeamRules,
        teamRulesOf({ status: "active", rules: parsed.rules, fingerprint: "3a9f", warnings: [] }),
      ),
    );
    expect(error).toMatchObject({ _tag: "McpSignInError" });
    expect(String((error as { reason?: string }).reason)).toContain("Acme");
    expect(tools.calls).toEqual([]);
  }).pipe(Effect.scoped),
);

it.effect("reads both Copilot homes and clears the selected one without starting a sign-in", () =>
  Effect.gen(function* () {
    const tools = fakeTools();
    const client = yield* clientFor([AuthSettingsWriteScope], tools.layer);
    expect(
      (yield* client[WS_METHODS.mcpSignInStatus]({ includeCopilotFailures: true })).copilotFailures,
    ).toEqual([
      { homeId: "first", name: "hf", reason: "Cancelled", failedAt: 12 },
      { homeId: "second", name: "hf", reason: "Expired", failedAt: 13 },
    ]);
    yield* client[WS_METHODS.clearCopilotSignInFailure]({ name: "hf", homeId: "second" });
    expect(tools.calls).toEqual(["clear hf second"]);
    expect(
      Authorization.refusesOwnerOnlyRpc(WS_METHODS.clearCopilotSignInFailure, {
        kind: "coordinator",
        environmentId: "peer" as never,
      }),
    ).toBe(true);
  }).pipe(Effect.scoped),
);

it.effect("refuses a paired device with settings write permission", () =>
  Effect.gen(function* () {
    const tools = fakeTools();
    const client = yield* clientFor([AuthSettingsWriteScope], tools.layer, false);
    expect(
      (yield* client[WS_METHODS.mcpSignInStatus]({ includeCopilotFailures: true })).canRetryCopilot,
    ).toBe(false);
    const refused = yield* client[WS_METHODS.clearCopilotSignInFailure]({
      name: "hf",
      homeId: "second",
    }).pipe(Effect.flip);
    expect(refused._tag).toBe("EnvironmentAuthorizationError");
    expect(tools.calls).toEqual([]);
  }).pipe(Effect.scoped),
);

it.effect("keeps the active browser link available when Copilot state is unreadable", () =>
  Effect.gen(function* () {
    for (const tool of ["codex", "claude"] as const) {
      const status: McpSignInFlowState = {
        ...IDLE,
        flowId: "f1",
        phase: "waiting",
        tool,
        name: "hf",
        link: "https://example.test/login",
      };
      const tools = fakeTools(status, true);
      const client = yield* clientFor([AuthSettingsWriteScope], tools.layer);
      expect(yield* client[WS_METHODS.mcpSignInStatus]({ includeCopilotFailures: true })).toEqual(
        status,
      );
    }
  }).pipe(Effect.scoped),
);
