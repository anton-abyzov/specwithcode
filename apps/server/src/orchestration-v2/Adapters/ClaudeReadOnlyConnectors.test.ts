import {
  ClaudeSettings,
  EnvironmentId,
  type ModelSelection,
  ProviderInstanceId,
  ThreadId,
} from "@specweave-studio/contracts";
import * as Schema from "effect/Schema";
import { describe, expect, it } from "vite-plus/test";

import * as McpProviderSession from "../../mcp/McpProviderSession.ts";
import { ProviderAdapterV2RuntimePolicy } from "../ProviderAdapter.ts";
import * as ClaudeAdapterV2 from "./ClaudeAdapterV2.ts";

const SETTINGS = Schema.decodeSync(ClaudeSettings)({});
const MODEL_SELECTION = {
  instanceId: ProviderInstanceId.make(ClaudeAdapterV2.CLAUDE_PROVIDER),
  model: "claude-sonnet-4-6",
} satisfies ModelSelection;

function optionsFor(sandboxPolicy: Record<string, unknown>) {
  const queryPolicy = ClaudeAdapterV2.claudeRuntimeQueryPolicyForRuntimePolicy(
    ProviderAdapterV2RuntimePolicy.make({
      interactionMode: "default",
      cwd: "/workspace",
      runtimeMode: "full-access",
      approvalPolicy: "never",
      sandboxPolicy,
    } as never),
  );
  return ClaudeAdapterV2.makeClaudeQueryOptions({
    modelSelection: MODEL_SELECTION,
    nativeThreadId: "read-only-connectors",
    resume: false,
    cwd: "/workspace",
    settings: SETTINGS,
    permissionMode: queryPolicy.permissionMode,
    ...(queryPolicy.tools === undefined ? {} : { tools: queryPolicy.tools }),
    // A credential an MCP config names must not turn the connectors back on.
    mcpEnvironment: { ENABLE_CLAUDEAI_MCP_SERVERS: "true" },
  });
}

describe("claude.ai connectors in read-only Claude sessions", () => {
  it("are switched off when the session has an explicit tool list while keeping ToolSearch", () => {
    const options = optionsFor({
      type: "readOnly",
      access: { type: "fullAccess" },
      networkAccess: false,
    });
    expect(options.tools).toEqual([...ClaudeAdapterV2.CLAUDE_READ_ONLY_ALLOWED_TOOLS]);
    expect(options.tools).toContain("ToolSearch");
    expect(options.tools).not.toContain("Bash");
    expect(options.tools).not.toContain("Edit");
    expect(options.tools).not.toContain("Write");
    expect(options.env?.ENABLE_CLAUDEAI_MCP_SERVERS).toBe("false");
  });

  it("are left to Claude Code when the session has the preset tool list", () => {
    const options = optionsFor({ type: "dangerFullAccess" });
    expect(options.tools).toEqual({ type: "preset", preset: "claude_code" });
    expect(options.env?.ENABLE_CLAUDEAI_MCP_SERVERS).toBe("true");
  });

  it("follows the tool list alone", () => {
    expect(ClaudeAdapterV2.claudeAiConnectorEnvironment(["Read"])).toEqual({
      ENABLE_CLAUDEAI_MCP_SERVERS: "false",
    });
    expect(
      ClaudeAdapterV2.claudeAiConnectorEnvironment({ type: "preset", preset: "claude_code" }),
    ).toEqual({});
  });

  it("keeps read-only sessions in dontAsk with only read-only MCP pre-approvals", () => {
    const queryPolicy = ClaudeAdapterV2.claudeRuntimeQueryPolicyForRuntimePolicy(
      ProviderAdapterV2RuntimePolicy.make({
        interactionMode: "default",
        cwd: "/workspace",
        runtimeMode: "approval-required",
        approvalPolicy: "never",
        sandboxPolicy: {
          type: "readOnly",
          access: { type: "fullAccess" },
          networkAccess: false,
        },
      } as never),
    );
    expect(queryPolicy.permissionMode).toBe("dontAsk");
    expect(queryPolicy.tools).toEqual([...ClaudeAdapterV2.CLAUDE_READ_ONLY_ALLOWED_TOOLS]);
    expect(queryPolicy.allowedTools).toEqual([...ClaudeAdapterV2.CLAUDE_READ_ONLY_ALLOWED_TOOLS]);
    expect(ClaudeAdapterV2.CLAUDE_READ_ONLY_STUDIO_MCP_ALLOWED_TOOLS).not.toContain(
      ClaudeAdapterV2.CLAUDE_STUDIO_MCP_TOOL_WILDCARD,
    );
    expect(ClaudeAdapterV2.CLAUDE_READ_ONLY_STUDIO_MCP_ALLOWED_TOOLS).not.toContain(
      "mcp__studio-code__studio_thread_launch",
    );
    expect(ClaudeAdapterV2.CLAUDE_READ_ONLY_STUDIO_MCP_ALLOWED_TOOLS).not.toContain(
      "mcp__studio-code__delegate_task",
    );
  });

  it("merges attached Studio MCP config into read-only query options without widening write access", () => {
    const threadId = ThreadId.make("thread:read-only-mcp-merged");
    McpProviderSession.setMcpProviderSession({
      environmentId: EnvironmentId.make("environment:read-only-mcp-merged"),
      threadId,
      providerSessionId: "mcp-session-read-only-merged",
      providerInstanceId: ProviderInstanceId.make(ClaudeAdapterV2.CLAUDE_PROVIDER),
      endpoint: "http://127.0.0.1:43123/mcp",
      authorizationHeader: "Bearer secret-readonly-token",
      browserToolsAvailable: false,
    });
    try {
      const queryPolicy = ClaudeAdapterV2.claudeRuntimeQueryPolicyForRuntimePolicy(
        ProviderAdapterV2RuntimePolicy.make({
          interactionMode: "default",
          cwd: "/workspace",
          runtimeMode: "approval-required",
          approvalPolicy: "never",
          sandboxPolicy: {
            type: "readOnly",
            access: { type: "fullAccess" },
            networkAccess: false,
          },
        } as never),
      );
      const mcpOverrides = ClaudeAdapterV2.claudeMcpQueryOverrides({
        threadId,
        providerInstanceId: MODEL_SELECTION.instanceId,
        readOnlySandbox: true,
        ...(queryPolicy.allowedTools === undefined
          ? {}
          : { allowedTools: queryPolicy.allowedTools }),
      });
      const options = ClaudeAdapterV2.makeClaudeQueryOptions({
        modelSelection: MODEL_SELECTION,
        nativeThreadId: "read-only-mcp-merged",
        resume: false,
        cwd: "/workspace",
        settings: SETTINGS,
        permissionMode: queryPolicy.permissionMode,
        ...(queryPolicy.tools === undefined ? {} : { tools: queryPolicy.tools }),
        ...(mcpOverrides.allowedTools === undefined
          ? {}
          : { allowedTools: mcpOverrides.allowedTools }),
        ...(mcpOverrides.mcpServers === undefined ? {} : { mcpServers: mcpOverrides.mcpServers }),
        ...(mcpOverrides.mcpEnvironment === undefined
          ? {}
          : { mcpEnvironment: mcpOverrides.mcpEnvironment }),
      });

      expect(options.permissionMode).toBe("dontAsk");
      expect(options.tools).toEqual([...ClaudeAdapterV2.CLAUDE_READ_ONLY_ALLOWED_TOOLS]);
      expect(options.mcpServers).toHaveProperty("studio-code");
      expect(options.allowedTools).toEqual([
        ...ClaudeAdapterV2.CLAUDE_READ_ONLY_ALLOWED_TOOLS,
        ...ClaudeAdapterV2.CLAUDE_READ_ONLY_STUDIO_MCP_ALLOWED_TOOLS,
      ]);
      expect(options.allowedTools).toContain("ToolSearch");
      expect(options.allowedTools).not.toContain(ClaudeAdapterV2.CLAUDE_STUDIO_MCP_TOOL_WILDCARD);
      expect(options.allowedTools).not.toContain("mcp__studio-code__studio_thread_launch");
      expect(options.allowedTools).not.toContain("mcp__studio-code__delegate_task");
      expect(options.env?.ENABLE_CLAUDEAI_MCP_SERVERS).toBe("false");
    } finally {
      McpProviderSession.clearMcpProviderSession(threadId);
    }
  });
});
