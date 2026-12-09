/**
 * A send that fails only because the host is restarting (an update, a lost
 * socket) is sent again with the same command id once the host is back. The
 * server deduplicates by command id, so a send that did land before the
 * connection dropped is not delivered twice.
 */
import {
  SERVICE_UPDATE_IN_PROGRESS_MESSAGE,
  SERVICE_UPDATE_VERIFYING_MESSAGE,
} from "@specweave-studio/contracts";
import {
  squashAtomCommandFailure,
  type AtomCommandResult,
} from "@specweave-studio/client-runtime/state/runtime";

import { THIS_MACHINE_BUSY_TITLE } from "./machineStatus";

const TRANSIENT_TAGS = new Set([
  "EnvironmentRpcUnavailableError",
  "RpcClientError",
  "ServiceUpdateInProgressError",
  // The socket's own failure, when it arrives without the RPC client's wrapper.
  "SocketError",
]);
// A lost socket (RpcClientError) may have carried the request; these never left the window.
const UNSENT_TAGS = new Set(["EnvironmentRpcUnavailableError", "ServiceUpdateInProgressError"]);
const TRANSIENT_MESSAGES = [SERVICE_UPDATE_IN_PROGRESS_MESSAGE, SERVICE_UPDATE_VERIFYING_MESSAGE];

function matchesFailure(error: unknown, tags: ReadonlySet<string>): boolean {
  const seen = new Set<unknown>();
  let current: unknown = error;
  while (current !== null && typeof current === "object" && !seen.has(current)) {
    seen.add(current);
    const tag = (current as { _tag?: unknown })._tag;
    if (typeof tag === "string" && tags.has(tag)) return true;
    const message = (current as { message?: unknown }).message;
    if (typeof message === "string" && TRANSIENT_MESSAGES.some((text) => message.includes(text))) {
      return true;
    }
    current = (current as { cause?: unknown }).cause;
  }
  return false;
}

/** Whether the failure means "the host was not there", not "the host said no". */
export function isTransientSendFailure(error: unknown): boolean {
  return matchesFailure(error, TRANSIENT_TAGS);
}

/**
 * Whether the request never reached the host: there was no session, or the
 * host refused it while updating. Sending it again is safe even for a command
 * the host does not deduplicate, such as an approval decision.
 */
export function isUnsentHostFailure(error: unknown): boolean {
  return matchesFailure(error, UNSENT_TAGS);
}

const UNCONFIRMED_TAGS = new Set(["EnvironmentSendUnconfirmedError"]);

/**
 * Whether a send ended without an answer from the host: it never answered, the
 * connection stayed lost, or the transport itself failed. The message may have
 * landed, so the same message sent again keeps its ids and the host answers a
 * repeat with the first result. A host that said no is not one of these.
 * `EnvironmentSendUnconfirmedError` is not retried by {@link retryTransientSend}:
 * that send already retried itself.
 */
export function isUnconfirmedSendFailure(error: unknown): boolean {
  if (matchesFailure(error, UNCONFIRMED_TAGS) || isTransientSendFailure(error)) return true;
  const message = error instanceof Error ? error.message : "";
  return isRawTransportFailure(error, message);
}

/** What a send this machine never received says: it is busy, never "not connected". */
export const THIS_MACHINE_NOT_SENT = `${THIS_MACHINE_BUSY_TITLE}, so this was not sent. Try again once it catches up.`;

/** What a send says when this machine's connection dropped under it: it may have landed. */
export const THIS_MACHINE_MAYBE_SENT = `${THIS_MACHINE_BUSY_TITLE} and stopped answering, so this may not have gone through. Check before trying again.`;

/** What a send to another machine says when the connection dropped under it. */
export const CONNECTION_DROPPED_MAYBE_SENT =
  "The connection dropped while this was being sent, so it may not have gone through. Check before trying again.";

// A transport error's own words name a library class ("SocketReadError: An
// error occurred during Read"), not what happened to the message. A sentence
// such as "<machine> is not connected." is not one of these and is kept.
// The socket library's fixed messages are listed too: a socket error that
// arrives without a wrapper carries only those ("An error occurred during Read").
const RAW_TRANSPORT_TEXT =
  /\b(?:Socket(?:Read|Write|Close|Open|Upgrade)?Error|RpcClient(?:Error|Defect)|ClientProtocolError|ping timeout|Socket is not connected|Socket does not support TLS upgrade|An error occurred during (?:Read|Write|Open|TLS upgrade)|timeout waiting for "open")(?![\w-])/i;

/** Whether a failure's text is a transport error's own words, which no composer shows. */
export function isRawTransportText(message: string): boolean {
  return RAW_TRANSPORT_TEXT.test(message);
}

// A close reports only its code ("1006"), so the text alone cannot give it away.
const RAW_TRANSPORT_TAGS =
  /^(?:Socket(?:Read|Write|Close|Open|Upgrade)?Error|RpcClient(?:Error|Defect))$/;

/**
 * Whether a failure is the transport's own: by its text, or by the tag of the
 * error or of anything it wraps (`cause`, or the `reason` a socket error holds).
 */
export function isRawTransportFailure(error: unknown, message: string): boolean {
  if (isRawTransportText(message)) return true;
  const seen = new Set<unknown>();
  const queue: Array<unknown> = [error];
  while (queue.length > 0) {
    const current = queue.shift();
    if (current === null || typeof current !== "object" || seen.has(current)) continue;
    seen.add(current);
    const tag = (current as { _tag?: unknown })._tag;
    if (typeof tag === "string" && RAW_TRANSPORT_TAGS.test(tag)) return true;
    queue.push((current as { cause?: unknown }).cause, (current as { reason?: unknown }).reason);
  }
  return false;
}

/**
 * The text for a failed send. The app's own machine is never "not connected":
 * a send it did not take while busy says so, instead of the connection's raw
 * "<machine> is not connected." A dropped socket may have carried the request,
 * so it is not called unsent, and its own words ("SocketReadError: ...") are
 * never shown. Another machine keeps the host's words when they are a sentence.
 */
export function hostSendFailureText(
  error: unknown,
  input: { readonly isThisMachine: boolean; readonly fallback: string },
): string {
  if (input.isThisMachine && isUnsentHostFailure(error)) return THIS_MACHINE_NOT_SENT;
  if (input.isThisMachine && isTransientSendFailure(error)) return THIS_MACHINE_MAYBE_SENT;
  const message = error instanceof Error && error.message ? error.message : input.fallback;
  if (!isRawTransportFailure(error, message)) return message;
  return input.isThisMachine ? THIS_MACHINE_MAYBE_SENT : CONNECTION_DROPPED_MAYBE_SENT;
}

/**
 * The last guard before a composer prints a failure it knows nothing about:
 * the message as it is, unless it is a transport error's own words.
 */
export function composerFailureText(error: unknown, fallback: string): string {
  const message = error instanceof Error && error.message ? error.message : fallback;
  return isRawTransportFailure(error, message) ? CONNECTION_DROPPED_MAYBE_SENT : message;
}

export interface TransientRetryOptions {
  /** Resolves true once the host is reachable again, false to give up. */
  readonly waitForHost: () => Promise<boolean>;
  /** Pauses between attempts; the last one repeats until the deadline. */
  readonly delaysMs?: ReadonlyArray<number>;
  /** Total time to keep trying before the send is reported as failed. */
  readonly deadlineMs?: number;
  readonly sleep?: (ms: number) => Promise<void>;
  readonly now?: () => number;
  /** Called before each retry, for a "Sending again…" hint. */
  readonly onRetry?: (attempt: number) => void;
  /** Which failures are sent again; defaults to {@link isTransientSendFailure}. */
  readonly retryable?: (error: unknown) => boolean;
}

export async function retryTransientSend<A, E>(
  send: () => Promise<AtomCommandResult<A, E>>,
  options: TransientRetryOptions,
): Promise<AtomCommandResult<A, E>> {
  const delays = options.delaysMs ?? [1_000, 2_000, 5_000, 10_000];
  const sleep = options.sleep ?? ((ms) => new Promise<void>((done) => setTimeout(done, ms)));
  const now = options.now ?? Date.now;
  const deadline = now() + (options.deadlineMs ?? 3 * 60_000);
  const retryable = options.retryable ?? isTransientSendFailure;
  let attempt = 0;
  for (;;) {
    const result = await send();
    // An interrupt or a refusal from the host is final; only "not there" is retried.
    if (result._tag === "Success" || !retryable(squashAtomCommandFailure(result))) {
      return result;
    }
    const delay = delays[Math.min(attempt, delays.length - 1)] ?? 10_000;
    if (now() + delay > deadline) return result;
    await sleep(delay);
    if (!(await options.waitForHost()) || now() > deadline) return result;
    attempt += 1;
    options.onRetry?.(attempt);
  }
}
