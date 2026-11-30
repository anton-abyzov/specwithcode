import { HttpClientError } from "effect/http";

/**
 * How a thread's "Load earlier steps" request copes with a slow machine.
 *
 * Older steps live only on the thread's machine, so a page that does not arrive
 * in time has no fallback. A busy machine (high load, slow disk reads) can take
 * longer than a few seconds to answer even a small page, and the relay adds its
 * own round trip. The request therefore gets a generous deadline, is retried a
 * few times on failures that a later attempt can fix, and the timeline keeps
 * everything it already shows while it waits.
 */

/** Deadline of each attempt. The first matches the thread snapshot's 20 s. */
export const THREAD_HISTORY_ATTEMPT_TIMEOUTS_MS = [20_000, 30_000, 30_000] as const;
/** Pause before the second and third attempts. */
export const THREAD_HISTORY_RETRY_DELAYS_MS = [2_000, 5_000] as const;
/** After this long without a page the timeline says the machine is slow. */
export const THREAD_HISTORY_SLOW_AFTER_MS = 6_000;

/** Shown when every attempt timed out. */
export const THREAD_HISTORY_TIMEOUT_MESSAGE =
  "The machine took too long to send earlier steps. Try again in a moment.";
/** Shown when the machine could not be reached at all. */
export const THREAD_HISTORY_UNREACHABLE_MESSAGE =
  "Could not reach the machine for earlier steps. Try again in a moment.";
/** Shown for any other failure whose own message is not meant for people. */
export const THREAD_HISTORY_FAILED_MESSAGE = "Could not load earlier steps.";

/**
 * A request that never got an HTTP answer, or whose relay credential could not
 * be renewed because the relay itself was unreachable. Other authorization
 * failures share the error class, and a retry cannot fix them.
 */
function isTransportFailure(error: unknown): boolean {
  if (tagOf(error) !== "RemoteEnvironmentAuthFetchError") return false;
  // Authorization wraps a relay that dropped or timed out before minting a
  // credential in a transient connection error; a rate limit is not transient here.
  let current = (error as { readonly cause?: unknown }).cause;
  for (let depth = 0; current !== undefined && current !== null && depth < 6; depth += 1) {
    if (HttpClientError.isHttpClientError(current)) return true;
    if (tagOf(current) === "ConnectionTransientError") {
      // Only a relay or network that gave no answer. A status the relay sent
      // (a 429 from a proxy, a refusal) or a machine waiting to approve this
      // device answered, and asking again soon changes nothing.
      const transient = current as {
        readonly reason?: unknown;
        readonly relayUnreachable?: unknown;
      };
      return (
        ((typeof transient.reason === "string" && NO_ANSWER_REASONS.has(transient.reason)) ||
          transient.relayUnreachable === true) &&
        (current as { readonly deviceApprovalCode?: unknown }).deviceApprovalCode === undefined
      );
    }
    current =
      typeof current === "object" && "cause" in current
        ? (current as { readonly cause?: unknown }).cause
        : undefined;
  }
  return false;
}

const NO_ANSWER_REASONS: ReadonlySet<string> = new Set(["network", "timeout", "transport"]);

/** The reason of a connection error wrapped in an authorization failure, if any. */
function transientReasonOf(error: unknown): string | undefined {
  let current = (error as { readonly cause?: unknown }).cause;
  for (let depth = 0; current !== undefined && current !== null && depth < 6; depth += 1) {
    if (tagOf(current) === "ConnectionTransientError") {
      const reason = (current as { readonly reason?: unknown }).reason;
      return typeof reason === "string" ? reason : undefined;
    }
    current =
      typeof current === "object" && "cause" in current
        ? (current as { readonly cause?: unknown }).cause
        : undefined;
  }
  return undefined;
}

function tagOf(error: unknown): string | undefined {
  if (typeof error !== "object" || error === null || !("_tag" in error)) return undefined;
  const tag = (error as { readonly _tag: unknown })._tag;
  return typeof tag === "string" ? tag : undefined;
}

function statusOf(error: unknown): number | undefined {
  if (typeof error !== "object" || error === null || !("status" in error)) return undefined;
  const status = (error as { readonly status: unknown }).status;
  return typeof status === "number" ? status : undefined;
}

/**
 * Whether another attempt may succeed: a timeout, a transport failure (no HTTP
 * answer), or a gateway answer (5xx outside the API's declared errors) from the
 * relay. A declared server error, a missing thread, a bad cursor, a refused or
 * unobtainable credential and a rate limit (it has its own cooldown) are not
 * retried.
 */
export function isRetryableThreadHistoryError(error: unknown): boolean {
  switch (tagOf(error)) {
    case "RemoteEnvironmentAuthTimeoutError":
      return true;
    case "RemoteEnvironmentAuthFetchError":
      return isTransportFailure(error);
    case "RemoteEnvironmentAuthUndeclaredStatusError": {
      const status = statusOf(error);
      return status !== undefined && status >= 500;
    }
    default:
      return false;
  }
}

/**
 * What the timeline says after the last attempt failed. Request errors carry
 * the endpoint URL in their message; it never reaches the timeline.
 */
export function threadHistoryErrorMessage(error: unknown): string {
  switch (tagOf(error)) {
    case "RemoteEnvironmentAuthTimeoutError":
      return THREAD_HISTORY_TIMEOUT_MESSAGE;
    case "RemoteEnvironmentAuthFetchError":
      if (!isTransportFailure(error)) break;
      return transientReasonOf(error) === "timeout"
        ? THREAD_HISTORY_TIMEOUT_MESSAGE
        : THREAD_HISTORY_UNREACHABLE_MESSAGE;
    case "RemoteEnvironmentAuthUndeclaredStatusError":
    case "RemoteEnvironmentAuthInvalidJsonError":
      return THREAD_HISTORY_FAILED_MESSAGE;
    default:
      break;
  }
  if (error instanceof Error) {
    const message = error.message.trim();
    if (message.length > 0 && !/https?:\/\//.test(message)) return message;
  }
  return THREAD_HISTORY_FAILED_MESSAGE;
}
