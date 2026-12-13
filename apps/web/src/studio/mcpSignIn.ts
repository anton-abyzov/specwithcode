import { useAtomValue } from "@effect/atom-react";
import { createEnvironmentRpcCommand } from "@specweave-studio/client-runtime/state/runtime";
import { MCP_SIGN_IN_RPC_METHODS, type EnvironmentId } from "@specweave-studio/contracts";

import { connectionAtomRuntime } from "../connection/runtime";
import { serverEnvironment } from "../state/server";

/** The machine's Persi answers mcpSignIn.*; older ones keep "Sign-in is not checked". */
export function useMcpSignInSupported(environmentId: EnvironmentId): boolean {
  return (
    useAtomValue(serverEnvironment.configValueAtom(environmentId))?.environment?.capabilities
      ?.mcpSignIn === true
  );
}

/** The machine's Persi can list the claude.ai connectors Claude Code has there. */
export function useMcpAccountConnectorsSupported(environmentId: EnvironmentId): boolean {
  return (
    useAtomValue(serverEnvironment.configValueAtom(environmentId))?.environment?.capabilities
      ?.mcpAccountConnectors === true
  );
}

/** An AI tool's MCP sign-in runs on that tool's machine; these check, start, feed and stop it. */
export const mcpSignIn = {
  clearCopilotFailure: createEnvironmentRpcCommand(connectionAtomRuntime, {
    label: "mcp-sign-in:clear-copilot",
    tag: MCP_SIGN_IN_RPC_METHODS.clearCopilotSignInFailure,
  }),
  check: createEnvironmentRpcCommand(connectionAtomRuntime, {
    label: "mcp-sign-in:check",
    tag: MCP_SIGN_IN_RPC_METHODS.mcpSignInCheck,
  }),
  start: createEnvironmentRpcCommand(connectionAtomRuntime, {
    label: "mcp-sign-in:start",
    tag: MCP_SIGN_IN_RPC_METHODS.mcpSignInStart,
  }),
  status: createEnvironmentRpcCommand(connectionAtomRuntime, {
    label: "mcp-sign-in:status",
    tag: MCP_SIGN_IN_RPC_METHODS.mcpSignInStatus,
  }),
  submit: createEnvironmentRpcCommand(connectionAtomRuntime, {
    label: "mcp-sign-in:submit",
    tag: MCP_SIGN_IN_RPC_METHODS.mcpSignInSubmit,
  }),
  cancel: createEnvironmentRpcCommand(connectionAtomRuntime, {
    label: "mcp-sign-in:cancel",
    tag: MCP_SIGN_IN_RPC_METHODS.mcpSignInCancel,
  }),
  accountConnectors: createEnvironmentRpcCommand(connectionAtomRuntime, {
    label: "mcp-sign-in:account-connectors",
    tag: MCP_SIGN_IN_RPC_METHODS.mcpAccountConnectors,
  }),
};
