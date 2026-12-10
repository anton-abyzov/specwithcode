import * as Schema from "effect/Schema";
import { RpcClientError } from "effect/rpc";

import { NETWORK_BLOCKING_HINT } from "./network.ts";

const escapeRegExp = (text: string) => text.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
// Messages stored before the Persi name carry the earlier name: match both.
const underEitherName = (text: string) =>
  escapeRegExp(text).replaceAll("Persi", "(?:Persi|SpecWithCode)");

/**
 * Why a request to the server on this machine did not go: it has no session
 * while it is busy or restarting (an update), and catches up on its own. It is
 * never "not connected", which would tell someone on that machine it is offline.
 */
export const THIS_MACHINE_RPC_UNAVAILABLE_MESSAGE =
  "Persi on this machine is busy. Try again once it catches up.";

const TRANSPORT_ERROR_PATTERNS = [
  // Transient like "<machine> is not connected." below; the busy banner already says it.
  new RegExp(`^${underEitherName(THIS_MACHINE_RPC_UNAVAILABLE_MESSAGE)}$`),
  /\bSocketCloseError\b/i,
  /\bSocketOpenError\b/i,
  /\bSocketReadError\b/,
  /\bSocketWriteError\b/,
  /\bSocket is not connected\b/i,
  /Unable to connect to the Studio server WebSocket\./i,
  // Older clients appended the network hint for relay connections, and such a
  // message can still be stored on a thread. Any other trailing text means a
  // different error that the user should still see.
  new RegExp(
    `\\b(?:is not connected|disconnected|stopped responding|could not establish a WebSocket connection)\\.(?: ${underEitherName(NETWORK_BLOCKING_HINT)})?$`,
    "i",
  ),
  /\bClientProtocolError\b/i,
  /\bRpcClientError\b/i,
  /\bping timeout\b/i,
] as const;

/**
 * Check whether an error message originates from a transport-level connection
 * failure (socket close, socket open, ping timeout, etc.) rather than a
 * business-logic error.
 */
export function isTransportConnectionErrorMessage(message: string | null | undefined): boolean {
  if (typeof message !== "string") {
    return false;
  }

  const normalizedMessage = message.trim();
  if (normalizedMessage.length === 0) {
    return false;
  }

  return TRANSPORT_ERROR_PATTERNS.some((pattern) => pattern.test(normalizedMessage));
}

/**
 * Strip transport connection errors from user-facing error messages.
 * Returns `null` for transport errors so the UI can distinguish between
 * real errors and transient connection issues.
 */
export function sanitizeThreadErrorMessage(message: string | null | undefined): string | null {
  return isTransportConnectionErrorMessage(message) ? null : (message ?? null);
}

const isRpcClientError = Schema.is(RpcClientError.RpcClientError);

export type RpcClientErrorReasonTag = RpcClientError.RpcClientError["reason"]["_tag"];

/** Whether `error` is an `RpcClientError` whose reason is one of `reasons`. */
export function isRpcClientErrorWithReason(
  error: unknown,
  reasons: ReadonlySet<RpcClientErrorReasonTag>,
): boolean {
  return isRpcClientError(error) && reasons.has(error.reason._tag);
}

const RPC_TRANSPORT_REASONS: ReadonlySet<RpcClientErrorReasonTag> = new Set([
  "SocketReadError",
  "SocketWriteError",
  "SocketCloseError",
  "SocketOpenError",
  "SocketUpgradeError",
]);

/**
 * Whether `error` means the RPC socket itself went away (read, write, open or
 * close failure, including a ping timeout) rather than the request failing.
 * The RPC client also reports these wrapped in a `ClientProtocolError`
 * message, which counts too. A replacement session retries such a request, so
 * callers should wait for it instead of showing the failure.
 */
export function isRpcTransportError(error: unknown): boolean {
  if (isRpcClientErrorWithReason(error, RPC_TRANSPORT_REASONS)) {
    return true;
  }
  if (typeof error !== "object" || error === null) {
    return false;
  }
  const message = error as { readonly _tag?: unknown; readonly error?: unknown };
  return (
    message._tag === "ClientProtocolError" &&
    isRpcClientErrorWithReason(message.error, RPC_TRANSPORT_REASONS)
  );
}
