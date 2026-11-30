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
export const revertCodexThread = Effect.fn("revertCodexThread")(function* (
  client: RevertClient,
  threadId: string,
  numTurns: number,
  keep?: { readonly keepTurnId: string; readonly required: boolean },
) {
  if (keep !== undefined) {
    const after = yield* nativeTurnAfter(client, threadId, keep.keepTurnId);
    if (after.found)
      return after.beforeTurnId === undefined
        ? yield* client.request("thread/read", { threadId, includeTurns: false })
        : yield* client.request("thread/revert", { threadId, beforeTurnId: after.beforeTurnId });
    if (keep.required)
      return yield* CodexErrors.CodexAppServerRequestError.internalError(
        "This checkpoint's turn is no longer in the Codex session's history, so it cannot be restored safely.",
        undefined,
        { method: "thread/turns/list", operation: "decode-payload" },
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
