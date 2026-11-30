import { assert, describe, it } from "@effect/vitest";
import * as Effect from "effect/Effect";

import { revertCodexThread } from "./CodexThreadRevert.ts";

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
      yield* revertCodexThread(client(calls), "thread", 3, "B");
      assert.deepEqual(calls.at(-1), {
        method: "thread/revert",
        params: { threadId: "thread", beforeTurnId: "E" },
      });
    }),
  );

  it.effect("reverts nothing when the named turn is the newest", () =>
    Effect.gen(function* () {
      const calls: Array<{ method: string; params: unknown }> = [];
      yield* revertCodexThread(client(calls), "thread", 2, "E");
      assert.equal(calls.at(-1)?.method, "thread/read");
    }),
  );

  it.effect("counts turns when the named turn is not in native history", () =>
    Effect.gen(function* () {
      const calls: Array<{ method: string; params: unknown }> = [];
      yield* revertCodexThread(client(calls), "thread", 2, "C");
      assert.deepEqual(calls.at(-1), {
        method: "thread/revert",
        params: { threadId: "thread", beforeTurnId: "B" },
      });
    }),
  );
});
