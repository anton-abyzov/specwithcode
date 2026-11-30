import type * as CodexClient from "@specweave-studio/effect-codex-app-server/client";
import type * as CodexSchema from "@specweave-studio/effect-codex-app-server/schema";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";

/**
 * Repair for a Codex thread that a managed ChatGPT sign-in (subscription
 * sharing) can no longer continue (1570 AC-05).
 *
 * Codex's native multi-agent tools write `agent_message` items into the
 * parent's history when a child reports back. Subscription sharing rejects
 * that item type with `subscription_sharing_unsupported_capability`, and
 * Codex replays the whole history on every later request, so Continue and
 * a model switch fail the same way forever. New managed launches turn the
 * native agents off (`CodexManagedRuntime`); this repairs threads poisoned
 * before that: the turns from the first one that ran a native subagent are
 * reverted, and the next turn gets a short recap of what they said.
 */

export const SUBSCRIPTION_SHARING_REJECTION = "subscription_sharing_unsupported_capability";

/** Thread items that mark a turn whose history holds native inter-agent messages. */
const NATIVE_AGENT_ITEM_TYPES: ReadonlySet<string> = new Set([
  "subAgentActivity",
  "collabAgentToolCall",
]);

interface RepairItem {
  readonly type: string;
  readonly text?: unknown;
  readonly content?: unknown;
}
export interface RepairTurn {
  readonly id: string;
  readonly error?: { readonly message: string } | null;
  readonly items: ReadonlyArray<RepairItem>;
}

export function isSubscriptionSharingRejection(message: string | null | undefined): boolean {
  return typeof message === "string" && message.includes(SUBSCRIPTION_SHARING_REJECTION);
}

/**
 * The earliest turn holding native subagent items and every turn after it,
 * from turns in ascending order, or null when no turn has them.
 */
export function poisonedTurnsOf(
  turns: ReadonlyArray<RepairTurn>,
): ReadonlyArray<RepairTurn> | null {
  const first = turns.findIndex((turn) =>
    turn.items.some((item) => NATIVE_AGENT_ITEM_TYPES.has(item.type)),
  );
  return first === -1 ? null : turns.slice(first);
}

const ENTRY_LIMIT = 800;
const RECAP_LIMIT = 6000;

const clip = (text: string, limit: number) =>
  text.length <= limit ? text : `${text.slice(0, limit - 1).trimEnd()}…`;

function itemText(item: RepairItem): string | null {
  if (item.type === "agentMessage" && typeof item.text === "string") return item.text;
  if (item.type === "userMessage" && Array.isArray(item.content)) {
    const text = item.content
      .flatMap((part: unknown) =>
        typeof part === "object" &&
        part !== null &&
        (part as { type?: unknown }).type === "text" &&
        typeof (part as { text?: unknown }).text === "string"
          ? [(part as { text: string }).text]
          : [],
      )
      .join("\n");
    return text.length > 0 ? text : null;
  }
  return null;
}

/**
 * What the reverted turns said, for the model's next turn. The first request
 * is kept, then as many of the latest entries as fit.
 */
export function recapOfRevertedTurns(turns: ReadonlyArray<RepairTurn>): string {
  const entries = turns.flatMap((turn) =>
    turn.items.flatMap((item) => {
      const text = itemText(item)?.trim();
      if (!text) return [];
      const who = item.type === "userMessage" ? "Request" : "You said";
      return [`${who}: ${clip(text, ENTRY_LIMIT)}`];
    }),
  );
  const header =
    "[SpecWithCode: earlier turns of this Codex session were removed from its history because " +
    "they held Codex native subagent messages, which a managed ChatGPT sign-in cannot send. " +
    "Files and commits from those turns are still on disk; check them before redoing work. " +
    "Native subagents are off on this sign-in: delegate through SpecWithCode's delegate_task " +
    "instead. What those turns said, oldest first:]";
  const kept: Array<string> = [];
  let size = header.length;
  const [first, ...rest] = entries;
  if (first !== undefined) {
    kept.push(first);
    size += first.length;
  }
  const tail: Array<string> = [];
  for (const entry of rest.toReversed()) {
    if (size + entry.length > RECAP_LIMIT) break;
    tail.unshift(entry);
    size += entry.length;
  }
  if (tail.length < rest.length) kept.push("…");
  return [header, ...kept, ...tail].join("\n\n");
}

type TurnsClient = Pick<CodexClient.CodexAppServerClient["Service"], "request">;

const PAGE = 25;

/** Every turn of the thread with full items, oldest first. */
const readAllTurns = Effect.fn("CodexSharedHistoryRepair.readAllTurns")(function* (
  client: TurnsClient,
  threadId: string,
) {
  const turns: Array<RepairTurn> = [];
  const visited = new Set<string | null>();
  let cursor: string | null = null;
  do {
    if (visited.has(cursor)) break;
    visited.add(cursor);
    const page: CodexSchema.V2ThreadTurnsListResponse = yield* client.request("thread/turns/list", {
      threadId,
      cursor,
      limit: PAGE,
      sortDirection: "asc",
      itemsView: "full",
    });
    turns.push(...(page.data as ReadonlyArray<RepairTurn>));
    cursor = page.nextCursor ?? null;
  } while (cursor !== null);
  return turns;
});

/** How long the read-only check may hold a turn before it is skipped. */
export const REPAIR_PROBE_DEADLINE = "8 seconds";

/**
 * The turns to revert and their recap, from reads only, or null when there is
 * nothing to repair. Costs one one-turn read on a healthy paginated thread.
 */
const planRepair = Effect.fn("CodexSharedHistoryRepair.plan")(function* (
  client: TurnsClient,
  threadId: string,
) {
  const latest = yield* client.request("thread/turns/list", {
    threadId,
    limit: 1,
    sortDirection: "desc",
    itemsView: "notLoaded",
  });
  const last = latest.data[0];
  if (last === undefined || !isSubscriptionSharingRejection(last.error?.message)) return null;
  const turns = yield* readAllTurns(client, threadId);
  // A turn that started after the probe moves the tail: leave the thread alone.
  if (turns.at(-1)?.id !== last.id) {
    yield* Effect.logWarning("codex.shared-history-repair.tail-moved", { threadId });
    return null;
  }
  const poisoned = poisonedTurnsOf(turns);
  if (poisoned === null || poisoned[0] === undefined) {
    yield* Effect.logWarning("codex.shared-history-repair.no-native-agent-turn", { threadId });
    return null;
  }
  return { beforeTurnId: poisoned[0].id, poisoned };
});

/**
 * Checks the thread before a managed turn. Unless the latest turn failed with
 * the subscription-sharing rejection it changes nothing; then it reverts the
 * poisoned turns through `revert` and returns the recap for the next turn.
 *
 * - Only paginated history can be reverted (Codex 0.172.0 refuses legacy), so
 *   a legacy thread is left alone without reading its turns, which would
 *   replay its whole rollout.
 * - The reads give up after `REPAIR_PROBE_DEADLINE`, so a stalled read never
 *   holds a healthy turn.
 * - `keepRecap` receives the recap before the revert: the revert cannot be
 *   undone, and Codex can commit it and still answer with an error, so the
 *   caller keeps the recap until a turn start succeeds and passes it back as
 *   `pending`. With nothing to repair, `pending` is returned: its revert
 *   already happened.
 * - Concurrent starts on one native thread are not guarded here; the app runs
 *   one turn per thread at a time.
 */
export const repairSharedSubscriptionHistory = Effect.fn("repairSharedSubscriptionHistory")(
  function* <E, H>(input: {
    readonly client: TurnsClient;
    readonly threadId: string;
    readonly historyMode: Effect.Effect<string | undefined, H>;
    readonly keepRecap: (recap: string) => void;
    /** A recap kept from an earlier repair whose turn has not started yet. */
    readonly pending?: string | undefined;
    /** `thread/revert`, run on a loaded thread. */
    readonly revert: (beforeTurnId: string) => Effect.Effect<unknown, E>;
  }) {
    const plan = yield* Effect.gen(function* () {
      const mode = yield* input.historyMode;
      return mode === "paginated" ? yield* planRepair(input.client, input.threadId) : null;
    }).pipe(Effect.timeoutOption(REPAIR_PROBE_DEADLINE));
    if (Option.isNone(plan)) {
      yield* Effect.logWarning("codex.shared-history-repair.probe-timed-out", {
        threadId: input.threadId,
      });
      return input.pending ?? null;
    }
    if (plan.value === null) return input.pending ?? null;
    const { beforeTurnId, poisoned } = plan.value;
    const recap = recapOfRevertedTurns(poisoned);
    input.keepRecap(recap);
    yield* input.revert(beforeTurnId);
    yield* Effect.logInfo("codex.shared-history-repair.reverted", {
      threadId: input.threadId,
      beforeTurnId,
      turns: poisoned.length,
    });
    return recap;
  },
);
