import { Rpc } from "effect/rpc";
import * as Schema from "effect/Schema";
import { EnvironmentAuthorizationError } from "./auth.ts";
import { ProjectId } from "./baseSchemas.ts";

/**
 * Each AI tool's own sign-in to a remote (web-address) MCP server, read and
 * started on the machine that runs the tool. The tool keeps its sign-in in its
 * own store; nothing here carries a token, a pasted redirect address or the
 * command's output.
 */
const bounded = (max: number) => Schema.String.check(Schema.isMaxLength(max));

/** A server name as the tool's config names it, safe to pass as one argument. */
export const McpServerName = Schema.String.check(
  Schema.isPattern(/^[A-Za-z0-9_][A-Za-z0-9_.:@-]{0,127}$/u),
);

/** Tools Persi can ask about their sign-in, and start one for. */
export const McpSignInTool = Schema.Literals(["codex", "claude"]);
export type McpSignInTool = typeof McpSignInTool.Type;

export const McpSignInState = Schema.Literals([
  "signed-in",
  "needs-sign-in",
  /** The server answers without a sign-in. */
  "no-sign-in",
  /** The tool sends a key or token header from its config instead of a sign-in. */
  "uses-key",
  "failed",
  /** The tool has no entry by that name, or did not say. */
  "unknown",
]);
export type McpSignInState = typeof McpSignInState.Type;

export const McpSignInEntry = Schema.Struct({
  tool: McpSignInTool,
  name: bounded(128),
  state: McpSignInState,
  /** Safe for display, one short line. */
  detail: Schema.optionalKey(bounded(300)),
});
export type McpSignInEntry = typeof McpSignInEntry.Type;

export const McpSignInCheckInput = Schema.Struct({
  servers: Schema.Array(Schema.Struct({ tool: McpSignInTool, name: McpServerName })).check(
    Schema.isMaxLength(64),
  ),
  /** Claude Code reads a project's own servers when it runs in that folder. */
  projectId: Schema.optionalKey(ProjectId),
});
export type McpSignInCheckInput = typeof McpSignInCheckInput.Type;

export const McpSignInCheckResult = Schema.Struct({
  checkedAt: Schema.Number,
  entries: Schema.Array(McpSignInEntry),
});
export type McpSignInCheckResult = typeof McpSignInCheckResult.Type;

/**
 * A server Claude Code gets from the claude.ai account it is signed in to on
 * that machine. `state` is plain text so a newer machine's state still decodes:
 * `connected`, `needs_sign_in`, `failed` or `unknown`.
 */
export const McpAccountConnector = Schema.Struct({
  name: bounded(128),
  /** Scheme and host only: no credentials, path, query or fragment. */
  address: bounded(500),
  /** Same-process match for a configured server or add preview. */
  endpointId: Schema.optionalKey(bounded(64)),
  state: bounded(40),
});
export type McpAccountConnector = typeof McpAccountConnector.Type;

export const McpAccountConnectorsInput = Schema.Struct({
  /** Run the read again instead of reusing an answer under a minute old. */
  fresh: Schema.optionalKey(Schema.Boolean),
});
export type McpAccountConnectorsInput = typeof McpAccountConnectorsInput.Type;

export const McpAccountConnectorsResult = Schema.Struct({
  /** `unavailable`: Claude Code is missing or did not answer. `signed_out`: no claude.ai sign-in. */
  status: Schema.Literals(["read", "unavailable", "signed_out"]),
  checkedAt: Schema.Number,
  connectors: Schema.Array(McpAccountConnector).check(Schema.isMaxLength(200)),
});
export type McpAccountConnectorsResult = typeof McpAccountConnectorsResult.Type;

export const McpSignInPhase = Schema.Literals([
  "idle",
  "starting",
  "waiting",
  "verifying",
  "succeeded",
  "failed",
  "cancelled",
]);
export type McpSignInPhase = typeof McpSignInPhase.Type;

export const McpSignInFailure = Schema.Literals([
  "not-installed",
  "refused",
  "unavailable",
  "timeout",
  "failed",
]);
export type McpSignInFailure = typeof McpSignInFailure.Type;

export const McpSignInFlowState = Schema.Struct({
  flowId: Schema.NullOr(bounded(64)),
  phase: McpSignInPhase,
  tool: Schema.NullOr(McpSignInTool),
  name: Schema.NullOr(bounded(128)),
  /** The server's authorize page the tool printed, once it did. */
  link: Schema.NullOr(bounded(4096)),
  failure: Schema.NullOr(McpSignInFailure),
  /** Safe for display: never quotes the pasted address or more than one scrubbed line. */
  message: Schema.NullOr(bounded(1000)),
  expiresAt: Schema.NullOr(Schema.Number),
});
export type McpSignInFlowState = typeof McpSignInFlowState.Type;

export const McpSignInStartInput = Schema.Struct({
  tool: McpSignInTool,
  name: McpServerName,
  projectId: Schema.optionalKey(ProjectId),
});
export type McpSignInStartInput = typeof McpSignInStartInput.Type;

const CopilotSignInFailureRow = Schema.Struct({
  homeId: Schema.String,
  instanceId: Schema.optionalKey(Schema.String),
  name: Schema.String,
  reason: bounded(300),
  failedAt: Schema.Number,
});
export const McpSignInStatusResult = Schema.Struct({
  ...McpSignInFlowState.fields,
  canRetryCopilot: Schema.optionalKey(Schema.Boolean),
  copilotFailures: Schema.optionalKey(Schema.Array(CopilotSignInFailureRow)),
});
export const McpSignInStatusInput = Schema.Struct({
  includeCopilotFailures: Schema.optionalKey(Schema.Boolean),
});
export type McpSignInStatusInput = typeof McpSignInStatusInput.Type;

export const McpSignInSubmitInput = Schema.Struct({
  flowId: bounded(64),
  /** The address the browser showed after approving; handed to the tool, never kept. */
  redirectUrl: bounded(4096),
});
export type McpSignInSubmitInput = typeof McpSignInSubmitInput.Type;

export const McpSignInCancelInput = Schema.Struct({
  /** Cancels only this flow, so a stale window never stops a newer sign-in. */
  flowId: Schema.optional(bounded(64)),
});
export type McpSignInCancelInput = typeof McpSignInCancelInput.Type;

export class McpSignInError extends Schema.TaggedError<McpSignInError>()("McpSignInError", {
  reason: bounded(1000),
}) {
  override get message(): string {
    return this.reason;
  }
}

export const MCP_SIGN_IN_RPC_METHODS = {
  clearCopilotSignInFailure: "mcpSignIn.clearCopilotSignInFailure",
  mcpSignInCheck: "mcpSignIn.check",
  mcpSignInStart: "mcpSignIn.start",
  mcpSignInStatus: "mcpSignIn.status",
  mcpSignInSubmit: "mcpSignIn.submit",
  mcpSignInCancel: "mcpSignIn.cancel",
  mcpAccountConnectors: "mcpSignIn.accountConnectors",
} as const;

const error = Schema.Union([McpSignInError, EnvironmentAuthorizationError]);
export const mcpSignInRpcs = [
  Rpc.make(MCP_SIGN_IN_RPC_METHODS.clearCopilotSignInFailure, {
    payload: Schema.Struct({ name: bounded(4096), homeId: bounded(64) }),
    success: Schema.Void,
    error,
  }),
  Rpc.make(MCP_SIGN_IN_RPC_METHODS.mcpSignInCheck, {
    payload: McpSignInCheckInput,
    success: McpSignInCheckResult,
    error,
  }),
  Rpc.make(MCP_SIGN_IN_RPC_METHODS.mcpSignInStart, {
    payload: McpSignInStartInput,
    success: McpSignInFlowState,
    error,
  }),
  Rpc.make(MCP_SIGN_IN_RPC_METHODS.mcpSignInStatus, {
    payload: McpSignInStatusInput,
    success: McpSignInStatusResult,
    error,
  }),
  Rpc.make(MCP_SIGN_IN_RPC_METHODS.mcpSignInSubmit, {
    payload: McpSignInSubmitInput,
    success: McpSignInFlowState,
    error,
  }),
  Rpc.make(MCP_SIGN_IN_RPC_METHODS.mcpSignInCancel, {
    payload: McpSignInCancelInput,
    success: McpSignInFlowState,
    error,
  }),
  Rpc.make(MCP_SIGN_IN_RPC_METHODS.mcpAccountConnectors, {
    payload: McpAccountConnectorsInput,
    success: McpAccountConnectorsResult,
    error,
  }),
] as const;
