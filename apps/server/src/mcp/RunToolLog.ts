/**
 * Which SpecWithCode tools each thread called, and when, kept in memory. A
 * personal assistant's route reads it to tell whether the turn has already
 * brought outside text in (1687): the turn's saved items say the same, but
 * they are written by a separate pipeline and may trail the call that is
 * running now. Lost on restart, where the saved items are the record.
 */
const MAX_AGE_MS = 6 * 60 * 60_000;
const MAX_PER_THREAD = 512;

interface Call {
  readonly name: string;
  readonly at: number;
}

const calls = new Map<string, Array<Call>>();

export function recordToolCall(threadId: string, name: string, at: number): void {
  const list = calls.get(threadId) ?? [];
  list.push({ name, at });
  const fresh = list.filter((call) => at - call.at < MAX_AGE_MS).slice(-MAX_PER_THREAD);
  calls.set(threadId, fresh);
}

/** The tools `threadId` called at or after `since`, oldest first. */
export function toolCallsSince(threadId: string, since: number): ReadonlyArray<string> {
  return (calls.get(threadId) ?? []).filter((call) => call.at >= since).map((call) => call.name);
}

/** Tests only. */
export function clearToolCalls(): void {
  calls.clear();
}
