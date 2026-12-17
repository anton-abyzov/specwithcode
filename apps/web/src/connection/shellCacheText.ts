import { StoredOrchestrationShellSnapshot } from "@specweave-studio/client-runtime/platform";
import {
  OrchestrationV2ThreadShellJson,
  type OrchestrationV2ThreadShell,
} from "@specweave-studio/contracts";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";

type StoredShell = typeof StoredOrchestrationShellSnapshot.Type;

const encodeStoredShell = Schema.encodeEffect(StoredOrchestrationShellSnapshot);
const encodeThreadText = Schema.encodeEffect(Schema.fromJsonString(OrchestrationV2ThreadShellJson));

/**
 * Encodes a shell cache value to the same text as
 * `Schema.encodeEffect(Schema.fromJsonString(StoredOrchestrationShellSnapshot))`,
 * reusing each thread's text while its shell object is unchanged.
 *
 * The full encode of thousands of threads was one long task on the window's
 * main thread every save (measured up to 1.1 s), while a save usually follows
 * changes to a few threads: shell objects are replaced, never mutated, so a
 * thread whose object is the same encodes to the same text. Other windows,
 * possibly on older code, read this text, so it stays byte for byte the text
 * the plain encode produces.
 */
export function makeStoredShellTextEncoder() {
  const threadTexts = new WeakMap<OrchestrationV2ThreadShell, string>();
  const threadText = (thread: OrchestrationV2ThreadShell) => {
    const cached = threadTexts.get(thread);
    if (cached !== undefined) return Effect.succeed(cached);
    return encodeThreadText(thread).pipe(
      Effect.tap((text) => Effect.sync(() => threadTexts.set(thread, text))),
    );
  };
  const listText = (threads: ReadonlyArray<OrchestrationV2ThreadShell>) =>
    Effect.forEach(threads, threadText).pipe(Effect.map((texts) => `[${texts.join(",")}]`));

  return (stored: StoredShell) =>
    Effect.gen(function* () {
      const threadsText = yield* listText(stored.snapshot.threads);
      const archivedText = yield* listText(stored.snapshot.archivedThreads);
      const encoded = yield* encodeStoredShell({
        ...stored,
        snapshot: { ...stored.snapshot, threads: [], archivedThreads: [] },
      });
      // Placeholders no stored value can contain: a fresh nonce per save.
      const nonce = `${Date.now().toString(36)}${Math.random().toString(36).slice(2)}`;
      const threadsMark = `\u0000threads:${nonce}\u0000`;
      const archivedMark = `\u0000archived:${nonce}\u0000`;
      const text = JSON.stringify({
        ...encoded,
        snapshot: { ...encoded.snapshot, threads: threadsMark, archivedThreads: archivedMark },
      });
      return text
        .replace(JSON.stringify(threadsMark), () => threadsText)
        .replace(JSON.stringify(archivedMark), () => archivedText);
    });
}
