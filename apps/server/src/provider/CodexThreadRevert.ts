import type * as CodexSchema from "@specweave-studio/effect-codex-app-server/schema";
import type * as CodexClient from "@specweave-studio/effect-codex-app-server/client";
import * as CodexErrors from "@specweave-studio/effect-codex-app-server/errors";
import * as Effect from "effect/Effect";

type RevertClient = Pick<CodexClient.CodexAppServerClient["Service"], "request">;

/**
 * Where native history continues after `keepTurnId`: `found` with the turn
 * just after it (undefined when it is the newest), or not found.
 */
const nativeTurnAfter = Effect.fn("revertCodexThread.nativeTurnAfter")(function* (
  client: RevertClient,
  threadId: string,
  keepTurnId: string,
) {
  let newer: string | undefined;
  let cursor: string | null = null;
  const visited = new Set<string | null>();
  do {
    if (visited.has(cursor)) break;
    visited.add(cursor);
    const page: CodexSchema.V2ThreadTurnsListResponse = yield* client.request("thread/turns/list", {
      threadId,
      cursor,
      limit: 100,
      sortDirection: "desc",
      itemsView: "notLoaded",
    });
    for (const turn of page.data) {
      if (turn.id === keepTurnId) return { found: true as const, beforeTurnId: newer };
      newer = turn.id;
    }
    cursor = page.nextCursor ?? null;
  } while (cursor !== null);
  return { found: false as const };
});

/**
 * Codex 0.156 replaces count-based rollback with a boundary in paginated history.
 *
 * With `keep.keepTurnId` (the native id of the turn to roll back to) the
 * boundary comes from native history itself. The app's turn count can include
 * turns Codex no longer holds, such as those a managed-sign-in repair reverted
 * (1570), and counting them would cut past the target. When that turn is not
 * in native history, `keep.required` refuses instead of counting; otherwise
 * the count is used, as before.
 */
/** The native turn ids of a thread, newest first. */
const nativeTurnIds = Effect.fn("revertCodexThread.nativeTurnIds")(function* (
  client: RevertClient,
  threadId: string,
) {
  const ids: Array<string> = [];
  let cursor: string | null = null;
  const visited = new Set<string | null>();
  do {
    if (visited.has(cursor)) break;
    visited.add(cursor);
    const page: CodexSchema.V2ThreadTurnsListResponse = yield* client.request("thread/turns/list", {
      threadId,
      cursor,
      limit: 100,
      sortDirection: "desc",
      itemsView: "notLoaded",
    });
    ids.push(...page.data.map(({ id }) => id));
    cursor = page.nextCursor ?? null;
  } while (cursor !== null);
  return ids;
});

const unsafeBoundary = (message: string) =>
  CodexErrors.CodexAppServerRequestError.internalError(message, undefined, {
    method: "thread/turns/list",
    operation: "decode-payload",
  });

export type CodexRevertBoundary =
  /** Keep this native turn and everything before it. */
  | { readonly keepTurnId: string; readonly required: boolean }
  /**
   * Remove exactly these native turns, the newest suffix of history. With
   * `requireAny`, finding none of them refuses instead of changing nothing.
   */
  | { readonly removeTurnIds: ReadonlyArray<string>; readonly requireAny?: boolean };

export const revertCodexThread = Effect.fn("revertCodexThread")(function* (
  client: RevertClient,
  threadId: string,
  numTurns: number,
  keep?: CodexRevertBoundary,
) {
  // A thread's own turns, by id: a fork's inherited turns are never counted
  // and turns a repair already removed are skipped (1570).
  if (keep !== undefined && "removeTurnIds" in keep) {
    const remove = new Set(keep.removeTurnIds);
    const history = yield* nativeTurnIds(client, threadId);
    let suffix = 0;
    while (suffix < history.length && remove.has(history[suffix]!)) suffix++;
    if (history.slice(suffix).some((id) => remove.has(id)))
      return yield* unsafeBoundary(
        "The Codex session's history has turns this thread does not know between its own, so it cannot be restored safely.",
      );
    if (suffix === 0 && keep.requireAny === true && remove.size > 0)
      return yield* unsafeBoundary(
        "None of the turns to remove are in the Codex session's history, so the boundary cannot be found safely.",
      );
    const beforeTurnId = suffix === 0 ? undefined : history[suffix - 1];
    return beforeTurnId === undefined
      ? yield* client.request("thread/read", { threadId, includeTurns: false })
      : yield* client.request("thread/revert", { threadId, beforeTurnId });
  }
  if (keep !== undefined) {
    const after = yield* nativeTurnAfter(client, threadId, keep.keepTurnId);
    if (after.found)
      return after.beforeTurnId === undefined
        ? yield* client.request("thread/read", { threadId, includeTurns: false })
        : yield* client.request("thread/revert", { threadId, beforeTurnId: after.beforeTurnId });
    if (keep.required)
      return yield* unsafeBoundary(
        "This checkpoint's turn is no longer in the Codex session's history, so it cannot be restored safely.",
      );
  }
  let remaining = numTurns;
  let beforeTurnId: string | undefined;
  let cursor: string | null = null;
  const visited = new Set<string | null>();
  while (remaining > 0) {
    if (visited.has(cursor)) {
      return yield* CodexErrors.CodexAppServerRequestError.internalError(
        "Thread history pagination repeated a cursor.",
        undefined,
        { method: "thread/turns/list", operation: "decode-payload" },
      );
    }
    visited.add(cursor);
    const page: CodexSchema.V2ThreadTurnsListResponse = yield* client.request("thread/turns/list", {
      threadId,
      cursor,
      limit: Math.min(remaining, 100),
      sortDirection: "desc",
      itemsView: "summary",
    });
    for (const turn of page.data) {
      beforeTurnId = turn.id;
      if (--remaining === 0) break;
    }
    cursor = page.nextCursor ?? null;
    if (cursor === null) break;
  }
  return beforeTurnId === undefined
    ? yield* client.request("thread/read", { threadId, includeTurns: false })
    : yield* client.request("thread/revert", { threadId, beforeTurnId });
});
