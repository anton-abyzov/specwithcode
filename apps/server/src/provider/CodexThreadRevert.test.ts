import { assert, describe, it } from "@effect/vitest";
import * as CodexClient from "@specweave-studio/effect-codex-app-server/client";
import * as CodexReplay from "@specweave-studio/effect-codex-app-server/replay";
import * as Effect from "effect/Effect";

import { revertCodexThread } from "./CodexThreadRevert.ts";

const page = (
  id: number,
  cursor: string | null,
  limit: number,
  turns: string[],
  nextCursor: string | null,
) => [
  {
    type: "expect_outbound" as const,
    frame: {
      id,
      method: "thread/turns/list",
      params: {
        threadId: "thread",
        cursor,
        limit,
        sortDirection: "desc",
        itemsView: "summary",
      },
    },
  },
  {
    type: "emit_inbound" as const,
    frame: {
      id,
      result: {
        data: turns.map((id) => ({ id, items: [], status: "completed", error: null })),
        nextCursor,
      },
    },
  },
];

it.effect("finds the revert boundary across pages of newest-first turns", () =>
  Effect.gen(function* () {
    const client = yield* CodexClient.CodexAppServerClient;
    const result = yield* revertCodexThread(client, "thread", 3).pipe(Effect.flip);
    // The final request reaches the server with the third-newest turn, not a turn on the first page.
    assert.equal(result.message, "boundary reached");
  }).pipe(
    Effect.provide(
      CodexReplay.layerReplay({
        provider: "codex",
        protocol: "codex.app-server",
        version: "test",
        scenario: "revert-pages",
        entries: [
          ...page(1, null, 3, ["newest", "middle"], "older"),
          ...page(2, "older", 1, ["boundary"], null),
          {
            type: "expect_outbound",
            frame: {
              id: 3,
              method: "thread/revert",
              params: { threadId: "thread", beforeTurnId: "boundary" },
            },
          },
          {
            type: "emit_inbound",
            frame: { id: 3, error: { code: -32603, message: "boundary reached" } },
          },
        ],
      }),
    ),
    Effect.scoped,
  ),
);

it.effect("rejects repeated cursors instead of looping or reverting incomplete history", () =>
  Effect.gen(function* () {
    const client = yield* CodexClient.CodexAppServerClient;
    const result = yield* revertCodexThread(client, "thread", 3).pipe(Effect.flip);
    assert.equal(result.message, "Thread history pagination repeated a cursor.");
  }).pipe(
    Effect.provide(
      CodexReplay.layerReplay({
        provider: "codex",
        protocol: "codex.app-server",
        version: "test",
        scenario: "revert-loop",
        entries: [...page(1, null, 3, ["newest"], "again"), ...page(2, "again", 2, [], "again")],
      }),
    ),
    Effect.scoped,
  ),
);

// Native history newest first: E, B, A. The app also remembers C and D, which
// a managed-sign-in repair reverted from Codex (1570), so its count after B is 3.
const nativeHistory = ["E", "B", "A"];

const client = (calls: Array<{ method: string; params: unknown }>) => ({
  request: ((method: string, params: { readonly limit?: number }) =>
    Effect.sync(() => {
      calls.push({ method, params });
      if (method === "thread/turns/list")
        return {
          data: nativeHistory.slice(0, params.limit).map((id) => ({ id, items: [] })),
          nextCursor: null,
        };
      return { thread: { id: "thread" } };
    })) as never,
});

describe("revertCodexThread", () => {
  it.effect("rolls back to the native turn it names, whatever the app's count says", () =>
    Effect.gen(function* () {
      const calls: Array<{ method: string; params: unknown }> = [];
      yield* revertCodexThread(client(calls), "thread", 3, { keepTurnId: "B", required: true });
      assert.deepEqual(calls.at(-1), {
        method: "thread/revert",
        params: { threadId: "thread", beforeTurnId: "E" },
      });
    }),
  );

  it.effect("reverts nothing when the named turn is the newest", () =>
    Effect.gen(function* () {
      const calls: Array<{ method: string; params: unknown }> = [];
      yield* revertCodexThread(client(calls), "thread", 2, { keepTurnId: "E", required: true });
      assert.equal(calls.at(-1)?.method, "thread/read");
    }),
  );

  it.effect("refuses when a required turn was removed, instead of counting past it", () =>
    Effect.gen(function* () {
      const calls: Array<{ method: string; params: unknown }> = [];
      const failure = yield* revertCodexThread(client(calls), "thread", 2, {
        keepTurnId: "C",
        required: true,
      }).pipe(Effect.flip);
      assert.include(failure.message, "no longer in the Codex session's history");
      assert.isFalse(calls.some(({ method }) => method === "thread/revert"));
    }),
  );

  it.effect("counts turns when an optional turn is not in native history", () =>
    Effect.gen(function* () {
      const calls: Array<{ method: string; params: unknown }> = [];
      yield* revertCodexThread(client(calls), "thread", 2, { keepTurnId: "C", required: false });
      assert.deepEqual(calls.at(-1), {
        method: "thread/revert",
        params: { threadId: "thread", beforeTurnId: "B" },
      });
    }),
  );

  it.effect("restores a fork to its start without cutting inherited turns", () =>
    Effect.gen(function* () {
      // Native: E (the fork's own), B and A (inherited). The fork also
      // remembers C and D, which a repair removed.
      const calls: Array<{ method: string; params: unknown }> = [];
      yield* revertCodexThread(client(calls), "thread", 3, { removeTurnIds: ["C", "D", "E"] });
      assert.deepEqual(calls.at(-1), {
        method: "thread/revert",
        params: { threadId: "thread", beforeTurnId: "E" },
      });
    }),
  );

  it.effect("reverts nothing when none of the thread's own turns remain", () =>
    Effect.gen(function* () {
      const calls: Array<{ method: string; params: unknown }> = [];
      yield* revertCodexThread(client(calls), "thread", 2, { removeTurnIds: ["C", "D"] });
      assert.equal(calls.at(-1)?.method, "thread/read");
    }),
  );

  it.effect("refuses when an unknown turn sits between the thread's own", () =>
    Effect.gen(function* () {
      const calls: Array<{ method: string; params: unknown }> = [];
      const failure = yield* revertCodexThread(client(calls), "thread", 2, {
        removeTurnIds: ["E", "A"],
      }).pipe(Effect.flip);
      assert.include(failure.message, "cannot be restored safely");
      assert.isFalse(calls.some(({ method }) => method === "thread/revert"));
    }),
  );

  it.effect("refuses a fork when none of the turns to remove are found", () =>
    Effect.gen(function* () {
      const calls: Array<{ method: string; params: unknown }> = [];
      const failure = yield* revertCodexThread(client(calls), "thread", 2, {
        removeTurnIds: ["C", "D"],
        requireAny: true,
      }).pipe(Effect.flip);
      assert.include(failure.message, "boundary cannot be found safely");
      assert.isFalse(calls.some(({ method }) => method === "thread/revert"));
    }),
  );
});
