import type { ApplicationStoredEvent, ThreadId } from "@specweave-studio/contracts";

import {
  toShellApplicationEvent,
  type ShellApplicationEvent,
} from "./orchestration-v2/ShellStream.ts";

/**
 * Decides when a live shell subscription may skip re-reading a thread's shell.
 *
 * A streaming turn sends a turn-item or message update about 2.5 times a
 * second, and each one used to re-run `getThreadShell` (about 30 subqueries,
 * one of them a count over every item of the thread) and send a frame. Most of
 * those updates change no shell field except `updatedAt` and
 * `activeRunActivityAt`. `skipUnchangedThreadShells` already lets `updatedAt`
 * go unsent for up to 5 s; this extends the same bound to
 * `activeRunActivityAt`, whose only reader is the stall check with 10 minute
 * and 2 hour thresholds, and skips the read itself, not just the frame.
 *
 * An update is shell-neutral only when the shell row query cannot see it:
 *
 * - `turn-item.updated` for an item this subscription saw before, in the same
 *   thread and run, with the same type and status, and a type the shell does
 *   not read (errors, questions, secret and access requests, and the pending
 *   tool items behind background work are read). The item already existed, so
 *   item counts are unchanged.
 * - `message.updated` for an assistant message still streaming, that this
 *   subscription saw streaming before, outside the fallback notices the shell
 *   reads by id. The shell reads assistant messages only once they finish.
 *
 * Anything else, any entity first seen, and any thread not read in the last
 * `SHELL_PROJECTION_REFRESH_MS`, reads the shell as before. The refresh also
 * advances the client's resume cursor and picks up changes from writes that
 * bypass the event stream.
 */
export const SHELL_PROJECTION_REFRESH_MS = 5_000;

/** Entities remembered per subscription; a forgotten one reads the shell again. */
const MAX_REMEMBERED_ENTITIES = 4_096;

/** Turn item types a shell field reads (selectShellThreadRows and its side reads). */
const SHELL_READ_TURN_ITEM_TYPES: ReadonlySet<string> = new Set([
  "error",
  "user_input_request",
  "secret_request",
  "access_request",
  "command_execution",
  "dynamic_tool",
  "subagent",
]);

/** Message ids the shell's fallback pairing reads whatever their role or state. */
const SHELL_READ_MESSAGE_ID_PREFIXES = ["limit-fallback:", "provider-fallback:"] as const;

/** The few fields of an update the gate compares; bodies are never kept. */
export type ShellGateFact =
  | {
      readonly kind: "turn-item";
      readonly id: string;
      readonly threadId: string;
      readonly runId: string | null;
      readonly type: string;
      readonly status: string;
    }
  | {
      readonly kind: "message";
      readonly id: string;
      readonly threadId: string;
      readonly role: string;
      readonly streaming: boolean;
    };

export type GatedShellApplicationEvent = ShellApplicationEvent & {
  readonly shellGate?: ShellGateFact;
};

const factOf = (stored: ApplicationStoredEvent): ShellGateFact | undefined => {
  if ("aggregateKind" in stored) return undefined;
  const event = stored.event;
  switch (event.type) {
    case "turn-item.updated":
      return {
        kind: "turn-item",
        id: event.payload.id,
        threadId: event.payload.threadId,
        runId: event.payload.runId,
        type: event.payload.type,
        status: event.payload.status,
      };
    case "message.updated":
      return {
        kind: "message",
        id: event.payload.id,
        threadId: event.payload.threadId,
        role: event.payload.role,
        streaming: event.payload.streaming,
      };
    default:
      return undefined;
  }
};

/** `toShellApplicationEvent` plus the facts the gate needs. */
export function toGatedShellApplicationEvent(
  stored: ApplicationStoredEvent,
): GatedShellApplicationEvent {
  const base = toShellApplicationEvent(stored);
  const fact = factOf(stored);
  return fact === undefined ? base : { ...base, shellGate: fact };
}

const neutralAfter = (fact: ShellGateFact, previous: ShellGateFact | undefined): boolean => {
  if (previous === undefined || previous.kind !== fact.kind || previous.threadId !== fact.threadId)
    return false;
  if (fact.kind === "turn-item" && previous.kind === "turn-item") {
    return (
      previous.runId === fact.runId &&
      previous.type === fact.type &&
      previous.status === fact.status &&
      !SHELL_READ_TURN_ITEM_TYPES.has(fact.type)
    );
  }
  if (fact.kind === "message" && previous.kind === "message") {
    return (
      fact.role === "assistant" &&
      fact.streaming &&
      previous.role === "assistant" &&
      previous.streaming &&
      !SHELL_READ_MESSAGE_ID_PREFIXES.some((prefix) => fact.id.startsWith(prefix))
    );
  }
  return false;
};

/** One per live shell subscription; it must see every event the subscription reads, in order. */
export function makeShellProjectionGate() {
  const remembered = new Map<string, ShellGateFact>();
  const projectedAt = new Map<string, number>();

  const remember = (fact: ShellGateFact) => {
    const key = `${fact.kind}:${fact.id}`;
    remembered.delete(key);
    remembered.set(key, fact);
    if (remembered.size > MAX_REMEMBERED_ENTITIES) {
      const oldest = remembered.keys().next().value;
      if (oldest !== undefined) remembered.delete(oldest);
    }
  };

  /**
   * Whether `threadId`'s shell must be read for `events`, its events in this
   * batch. Every event is remembered either way.
   */
  const shouldProject = (
    threadId: ThreadId | string,
    events: ReadonlyArray<GatedShellApplicationEvent>,
    nowMs: number,
  ): boolean => {
    let neutral = true;
    for (const event of events) {
      const fact = event.shellGate;
      if (fact === undefined) {
        neutral = false;
        continue;
      }
      if (!neutralAfter(fact, remembered.get(`${fact.kind}:${fact.id}`))) neutral = false;
      remember(fact);
    }
    if (!neutral) return true;
    const last = projectedAt.get(threadId);
    return last === undefined || nowMs - last < 0 || nowMs - last >= SHELL_PROJECTION_REFRESH_MS;
  };

  /** Call with the time taken before the shell read starts. */
  const recordProjected = (threadId: ThreadId | string, nowMs: number) => {
    projectedAt.set(threadId, nowMs);
  };

  return { shouldProject, recordProjected };
}
