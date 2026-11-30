import { assert, describe, it } from "@effect/vitest";
import * as CodexSchema from "@specweave-studio/effect-codex-app-server/schema";
import * as Effect from "effect/Effect";
import * as Fiber from "effect/Fiber";
import * as TestClock from "effect/testing/TestClock";
import * as Schema from "effect/Schema";

import fixture from "./CodexSharedHistoryRepair.fixture.json" with { type: "json" };

import {
  poisonedTurnsOf,
  recapOfRevertedTurns,
  repairSharedSubscriptionHistory,
  type RepairTurn,
} from "./CodexSharedHistoryRepair.ts";

// The shape of the thread that died on November 30, 2026 (rollout 01a22da7):
// a planning turn spawned two native subagents, a child's `agent_message`
// landed in the parent's history, and Continue and a switch to Sol then failed
// on the first request with the same rejection.
const REJECTION = JSON.stringify({
  error: {
    code: "subscription_sharing_unsupported_capability",
    message: "User subscription sharing currently supports only text, image, and file messages…",
  },
});
const decodeTurnsPage = Schema.decodeUnknownEffect(CodexSchema.V2ThreadTurnsListResponse);
const user = (text: string) => ({ type: "userMessage", content: [{ type: "text", text }] });
const said = (text: string) => ({ type: "agentMessage", text });
const turns: ReadonlyArray<RepairTurn> = [
  { id: "t1", items: [user("Plan increment 1570."), said("Planning the increment.")] },
  {
    id: "t2",
    error: { message: REJECTION },
    items: [
      user("Complete the job."),
      said("Codex CLI 0.172.0 advertises Ultrafast for GPT-6.2 Sol only."),
      { type: "subAgentActivity" },
      { type: "subAgentActivity" },
    ],
  },
  { id: "t3", error: { message: REJECTION }, items: [user("Continue where you left off.")] },
];

const paginated = {
  historyMode: Effect.succeed("paginated"),
  keepPending: () => {},
};

const fakeClient = (history: ReadonlyArray<RepairTurn>, calls: Array<string>) => ({
  request: ((
    method: string,
    params: { readonly limit?: number; readonly cursor?: string | null },
  ) =>
    Effect.sync(() => {
      calls.push(method);
      if (params.limit === 1)
        return { data: [{ ...history[history.length - 1], items: [] }], nextCursor: null };
      // Two pages, so the scan follows the cursor.
      return params.cursor === null
        ? { data: history.slice(0, 2), nextCursor: "page-2" }
        : { data: history.slice(2), nextCursor: null };
    })) as never,
});

describe("repairing a Codex thread a managed sign-in rejects (1570)", () => {
  it("finds the first turn that ran native subagents and every turn after it", () => {
    assert.deepEqual(
      poisonedTurnsOf(turns)?.map(({ id }) => id),
      ["t2", "t3"],
    );
    assert.isNull(poisonedTurnsOf(turns.slice(0, 1)));
  });

  it("recaps the reverted turns and points at app-owned delegation", () => {
    const recap = recapOfRevertedTurns(turns.slice(1));
    assert.include(recap, "Request: Complete the job.");
    assert.include(recap, "You said: Codex CLI 0.172.0 advertises Ultrafast");
    assert.include(recap, "Request: Continue where you left off.");
    assert.include(recap, "delegate_task");
    const long = recapOfRevertedTurns(
      Array.from({ length: 40 }, (_, index) => ({
        id: `x${index}`,
        items: [user(`request ${index} ${"x".repeat(900)}`)],
      })),
    );
    assert.isAtMost(long.length, 7000);
    assert.include(long, "request 0 ");
    assert.include(long, "request 39 ");
  });

  it.effect("reverts before the poisoned turn and returns the recap", () =>
    Effect.gen(function* () {
      const calls: Array<string> = [];
      const reverted: Array<string> = [];
      const recap = yield* repairSharedSubscriptionHistory({
        client: fakeClient(turns, calls),
        threadId: "thread",
        revert: (beforeTurnId) => Effect.sync(() => reverted.push(beforeTurnId)),
        ...paginated,
      });
      assert.deepEqual(reverted, ["t2"]);
      assert.include(recap ?? "", "Complete the job.");
      assert.deepEqual(calls, ["thread/turns/list", "thread/turns/list", "thread/turns/list"]);
    }),
  );

  it.effect("costs one small read and changes nothing on a healthy thread", () =>
    Effect.gen(function* () {
      const calls: Array<string> = [];
      const reverted: Array<string> = [];
      const healthy = [...turns.slice(0, 2), { id: "t3", items: [user("Next.")] }];
      const recap = yield* repairSharedSubscriptionHistory({
        client: fakeClient(healthy, calls),
        threadId: "thread",
        revert: (beforeTurnId) => Effect.sync(() => reverted.push(beforeTurnId)),
        ...paginated,
      });
      assert.isNull(recap);
      assert.deepEqual(reverted, []);
      assert.deepEqual(calls, ["thread/turns/list"]);
    }),
  );

  it.effect("leaves a rejected thread without native subagent turns alone", () =>
    Effect.gen(function* () {
      const reverted: Array<string> = [];
      const recap = yield* repairSharedSubscriptionHistory({
        client: fakeClient(
          [turns[0]!, { id: "t2", error: { message: REJECTION }, items: [user("Hi")] }, turns[2]!],
          [],
        ),
        threadId: "thread",
        revert: (beforeTurnId) => Effect.sync(() => reverted.push(beforeTurnId)),
        ...paginated,
      });
      assert.isNull(recap);
      assert.deepEqual(reverted, []);
    }),
  );

  it.effect("sends no recap when Codex refused the revert and the turns remain", () =>
    Effect.gen(function* () {
      const kept: Array<unknown> = [];
      const recap = yield* repairSharedSubscriptionHistory({
        client: fakeClient(turns, []),
        threadId: "thread",
        historyMode: Effect.succeed("paginated"),
        keepPending: (pending) => kept.push(pending),
        revert: () => Effect.fail("revert refused"),
      });
      // t2 is still in history, so nothing claims it was removed.
      assert.isNull(recap);
      assert.isUndefined(kept.at(-1));
    }),
  );

  it.effect("sends the recap when Codex removed the turns but answered with an error", () =>
    Effect.gen(function* () {
      let history: ReadonlyArray<RepairTurn> = turns;
      const kept: Array<{ readonly confirmed: boolean } | undefined> = [];
      const client = {
        request: ((_method: string, params: { readonly limit?: number }) =>
          Effect.sync(() =>
            params.limit === 1
              ? { data: [{ ...history[history.length - 1], items: [] }], nextCursor: null }
              : { data: history, nextCursor: null },
          )) as never,
      };
      const recap = yield* repairSharedSubscriptionHistory({
        client,
        threadId: "thread",
        historyMode: Effect.succeed("paginated"),
        keepPending: (pending) => kept.push(pending),
        revert: () =>
          Effect.sync(() => {
            history = turns.slice(0, 1);
          }).pipe(Effect.andThen(Effect.fail("reload failed"))),
      });
      assert.include(recap ?? "", "Complete the job.");
      assert.isTrue(kept.at(-1)?.confirmed);
    }),
  );

  it.effect("sends a confirmed recap kept from an earlier start without reading", () =>
    Effect.gen(function* () {
      const calls: Array<string> = [];
      const recap = yield* repairSharedSubscriptionHistory({
        client: fakeClient(turns, calls),
        threadId: "thread",
        pending: { recap: "kept recap", beforeTurnId: "t2", confirmed: true },
        historyMode: Effect.succeed("paginated"),
        keepPending: () => {},
        revert: () => Effect.die("must not revert"),
      });
      assert.equal(recap, "kept recap");
      assert.deepEqual(calls, []);
    }),
  );

  it.effect("confirms an unacknowledged revert on the next start", () =>
    Effect.gen(function* () {
      const recap = yield* repairSharedSubscriptionHistory({
        client: fakeClient([turns[0]!], []),
        threadId: "thread",
        pending: { recap: "kept recap", beforeTurnId: "t2", confirmed: false },
        historyMode: Effect.succeed("paginated"),
        keepPending: () => {},
        revert: () => Effect.die("must not revert"),
      });
      assert.equal(recap, "kept recap");
    }),
  );

  it.effect("leaves a legacy-history thread alone without reading its turns", () =>
    Effect.gen(function* () {
      const calls: Array<string> = [];
      const recap = yield* repairSharedSubscriptionHistory({
        client: fakeClient(turns, calls),
        threadId: "thread",
        historyMode: Effect.succeed("legacy"),
        keepPending: () => {},
        revert: () => Effect.die("must not revert"),
      });
      assert.isNull(recap);
      assert.deepEqual(calls, []);
    }),
  );

  it.effect("gives up on a stalled read instead of holding the turn", () =>
    Effect.gen(function* () {
      const fiber = yield* repairSharedSubscriptionHistory({
        client: { request: (() => Effect.never) as never },
        threadId: "thread",
        historyMode: Effect.succeed("paginated"),
        keepPending: () => {},
        revert: () => Effect.die("must not revert"),
      }).pipe(Effect.forkChild);
      yield* TestClock.adjust("9 seconds");
      assert.isNull(yield* Fiber.join(fiber));
    }),
  );

  it.effect("does not revert when a newer turn started after the probe", () =>
    Effect.gen(function* () {
      const reverted: Array<string> = [];
      const moved = [...turns, { id: "t4", items: [user("A newer turn.")] }];
      const client = {
        request: ((_method: string, params: { readonly limit?: number }) =>
          Effect.succeed(
            params.limit === 1
              ? { data: [{ ...turns[2], items: [] }], nextCursor: null }
              : { data: moved, nextCursor: null },
          )) as never,
      };
      const recap = yield* repairSharedSubscriptionHistory({
        client,
        threadId: "thread",
        revert: (beforeTurnId) => Effect.sync(() => reverted.push(beforeTurnId)),
        ...paginated,
      });
      assert.isNull(recap);
      assert.deepEqual(reverted, []);
    }),
  );
});

describe("the real poisoned thread (rollout 01a22da7, text redacted)", () => {
  it.effect("decodes with the generated schema and reverts before the planning turn", () =>
    Effect.gen(function* () {
      const page = yield* decodeTurnsPage(fixture);
      const reverted: Array<string> = [];
      const client = {
        request: ((_method: string, params: { readonly limit?: number }) =>
          Effect.succeed(
            params.limit === 1
              ? { data: [page.data[page.data.length - 1]], nextCursor: null }
              : page,
          )) as never,
      };
      const recap = yield* repairSharedSubscriptionHistory({
        client,
        threadId: "01a22da7-c755-7630-8734-4b61037f1520",
        revert: (beforeTurnId) => Effect.sync(() => reverted.push(beforeTurnId)),
        ...paginated,
      });
      // The planning turn ran /root/picker and /root/tracks; it and the four
      // failed turns after it (Continue, the switch to Sol, "complete the job")
      // are reverted, and the first, interrupted turn is kept.
      assert.deepEqual(reverted, ["01a22da8-5974-7653-853d-308ae2eed9c8"]);
      assert.strictEqual(page.data.length, 6);
      assert.isNotNull(recap);
    }),
  );
});
