import {
  ClaudeSettings,
  type ModelSelection,
  ProviderInstanceId,
} from "@specweave-studio/contracts";
import * as Schema from "effect/Schema";
import { describe, expect, it } from "vite-plus/test";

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
  it("are switched off when the session has an explicit tool list", () => {
    const options = optionsFor({
      type: "readOnly",
      access: { type: "fullAccess" },
      networkAccess: false,
    });
    expect(options.tools).toEqual([...ClaudeAdapterV2.CLAUDE_READ_ONLY_ALLOWED_TOOLS]);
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
});
