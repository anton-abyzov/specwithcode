/** Stable delivery key used by studio_thread_send for the original user message. */
export function forwardedRequestKey(messageId: string, target: string) {
  return `forward:${messageId}:${target}`;
}

/**
 * A message typed in a worker's thread is stored on the coordinator with this
 * one-line wrapper. It names the message so the coordinator can forward it
 * unchanged with studio_thread_send forwardMessageId.
 */
export function workerFollowUpPrefix(sourceThreadId: string, messageId: string): string {
  return `User follow-up from selected worker ${sourceThreadId}, message ${messageId}. Review that thread and decide whether to reuse it or route elsewhere.\n\n`;
}

/** Wrappers stored before messages named their own ID. */
function legacyWorkerFollowUpPrefix(sourceThreadId: string): string {
  return `User follow-up from selected worker ${sourceThreadId}. Review that thread and decide whether to reuse it or route elsewhere.\n\n`;
}

/** The user's own words, or null when the text does not carry this message's wrapper. */
export function workerFollowUpText(message: {
  readonly id: string;
  readonly text: string;
  readonly senderThreadId?: string | undefined;
}): string | null {
  if (!message.senderThreadId) return null;
  for (const prefix of [
    workerFollowUpPrefix(message.senderThreadId, message.id),
    legacyWorkerFollowUpPrefix(message.senderThreadId),
  ])
    if (message.text.startsWith(prefix)) return message.text.slice(prefix.length);
  return null;
}

// Owner check (1771): the words a person typed, for sharedRepositories.ts ownersNamedIn.
const COMMAND_LINE = /^\s*[/$]/u;

/**
 * The stored message's fields the check reads. Spelled out here, so this
 * module stays free of imports. It lives in this file because the context
 * delivery already reaches it: a module newly imported there changes the order
 * tsc checks files in, and server.ts then reports a false missing service
 * under CI's two checkers.
 */
export interface TypedMessage {
  readonly messageId: string;
  readonly text: string;
  readonly createdBy?: string | undefined;
  readonly creationSource?: string | undefined;
  readonly senderThreadId?: string | undefined;
  readonly scheduledTaskId?: string | undefined;
  readonly peerMessage?: unknown;
  readonly notification?: unknown;
  readonly delegatedCompletion?: unknown;
}

/** Sent from the person's phone through the project's Telegram bot: relayed by the server, written by them. */
const sentFromPersonsPhone = (messageId: string): boolean =>
  messageId.startsWith("telegram-message:");

/**
 * The words the person typed in this stored message, or null when the message
 * is not theirs to check: an agent's or a schedule's message, a card answer the
 * server wrote, or a command line. Called on the message as stored, never on
 * the provider text, which carries notes, handoff history and child results in
 * front of it.
 */
export function ownerCheckWords(message: TypedMessage): string | null {
  if (message.createdBy !== "user") return null;
  if (message.scheduledTaskId !== undefined) return null;
  if (
    message.peerMessage !== undefined ||
    message.notification !== undefined ||
    message.delegatedCompletion !== undefined
  )
    return null;
  // A reply the person typed in one of the assistant's topics arrives wrapped,
  // with that topic as sender; any other relayed message is not theirs.
  const followUp = workerFollowUpText({
    id: message.messageId,
    text: message.text,
    senderThreadId: message.senderThreadId,
  });
  if (message.senderThreadId !== undefined && followUp === null) return null;
  const typed =
    message.creationSource === "web" ||
    message.creationSource === "mobile" ||
    sentFromPersonsPhone(message.messageId);
  if (!typed) return null;
  // A mention or attachment is stored as a link; its label is the person's word, its address is not.
  const words = (followUp ?? message.text).replace(/\]\(studio-context:\/\/[^)\s]*\)/gu, "]");
  return COMMAND_LINE.test(words) ? null : words;
}
