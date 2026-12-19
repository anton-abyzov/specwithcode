import type {
  OrchestrationV2ContextHandoff,
  OrchestrationV2HistoricalMessage,
  OrchestrationV2ProviderThread,
} from "@specweave-studio/contracts";
import type { ProviderAdapterV2HistoricalContext } from "./ProviderAdapter.ts";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
import { CONTEXT_HANDOFF_TOO_LARGE_MESSAGE } from "@specweave-studio/shared/orchestrationV2ThreadError";
import {
  historyCost,
  personalHistoryNotice,
  renderHistory,
  selectHistory,
} from "./ContextHandoffBudget.ts";

/** A pointer-only handoff is delivered within this many bytes even when the budget is smaller. */
export const POINTER_HANDOFF_FLOOR = 4_096;

/**
 * A provider continuation attaches to wake output the agent produced on its
 * own: adapters never send its text (see ClaudeAdapterV2 and AcpAdapterV2), so
 * history put in front of it reaches nobody.
 */
export function isPromptlessContinuation(message: {
  readonly createdBy: string;
  readonly creationSource: string;
}): boolean {
  return message.createdBy === "agent" && message.creationSource === "provider";
}

/**
 * Merges pending histories into one chronological list, leaving out delivered
 * items. Each history is in order, so its sequence is the base constraint and
 * an item shared by two histories keeps both orders: `[later]` and
 * `[earlier, later]` merge to `[earlier, later]`. Delivered items still carry
 * order between the others. Between items no history orders, the turn-item
 * ordinal decides when both come from the same thread, otherwise first
 * appearance does. Ordinals of different threads (a fork's source) are never
 * compared.
 */
export function mergePendingHistories(
  histories: ReadonlyArray<ReadonlyArray<OrchestrationV2HistoricalMessage>>,
  skip: ReadonlySet<string>,
): ReadonlyArray<OrchestrationV2HistoricalMessage> {
  interface Node {
    readonly message: OrchestrationV2HistoricalMessage;
    readonly seen: number;
    readonly next: Set<Node>;
    waiting: number;
    done: boolean;
  }
  const nodes = new Map<string, Node>();
  for (const history of histories) {
    let previous: Node | undefined;
    for (const message of history) {
      let node = nodes.get(message.itemId);
      if (node === undefined) {
        node = { message, seen: nodes.size, next: new Set(), waiting: 0, done: false };
        nodes.set(message.itemId, node);
      }
      if (previous !== undefined && previous !== node && !previous.next.has(node)) {
        previous.next.add(node);
        node.waiting += 1;
      }
      previous = node;
    }
  }
  const order = [...nodes.values()];
  const emit = (node: Node) => !skip.has(node.message.itemId);
  if (histories.length <= 1) return order.filter(emit).map((node) => node.message);
  let ready = order.filter((node) => node.waiting === 0);
  let cursor = 0;
  let placed = 0;
  const merged: Array<OrchestrationV2HistoricalMessage> = [];
  while (placed < order.length) {
    if (ready.length === 0) {
      // Histories that disagree form a cycle: the earliest seen item breaks it.
      while (order[cursor]!.done) cursor += 1;
      ready = [order[cursor]!];
    }
    // The lowest ordinal of each thread among ready items; a ready item with
    // a higher one waits for it.
    const lowest = new Map<string, number>();
    for (const node of ready) {
      const ordinal = node.message.ordinal;
      if (ordinal === undefined) continue;
      const current = lowest.get(node.message.threadId);
      if (current === undefined || ordinal < current) lowest.set(node.message.threadId, ordinal);
    }
    let pick: Node | undefined;
    for (const node of ready) {
      const ordinal = node.message.ordinal;
      if (ordinal !== undefined && ordinal > lowest.get(node.message.threadId)!) continue;
      if (pick === undefined || node.seen < pick.seen) pick = node;
    }
    const chosen = pick!;
    ready = ready.filter((node) => node !== chosen);
    chosen.done = true;
    placed += 1;
    if (emit(chosen)) merged.push(chosen.message);
    for (const next of chosen.next) {
      next.waiting -= 1;
      if (next.waiting === 0 && !next.done) ready.push(next);
    }
  }
  return merged;
}

/**
 * Persist before/after injection: an ambiguous pending delivery requires a
 * fresh native thread. `rollback` restores the records as they were before
 * this delivery, for a start that failed before its prompt was offered;
 * `delivered` records an accepted inline delivery.
 */
export const deliverContextHandoffs = Effect.fn("orchestrationV2.deliverContextHandoffs")(
  function* <InjectError = never, PersistError = never, BudgetError = never>(input: {
    readonly handoffs: ReadonlyArray<OrchestrationV2ContextHandoff>;
    readonly providerThread: OrchestrationV2ProviderThread;
    readonly budget: number | Effect.Effect<number, BudgetError>;
    readonly deferInline?: boolean;
    /** The turn sends no prompt text (isPromptlessContinuation): deliver and mark nothing. */
    readonly promptless?: boolean;
    /** Text that goes before the coverage marker when it fits, such as a SpecWeave checkpoint note. */
    readonly preface?: string;
    readonly recordedActions?: string;
    /**
     * Where this conversation's full native transcripts are on this machine
     * (see NativeSessionPointers). Part of the coverage, so it is delivered
     * even when no history item fits.
     */
    readonly nativeSessions?: string | Effect.Effect<string>;
    readonly alreadyDeliveredItemIds: ReadonlySet<string>;
    readonly inject?: (
      history: ProviderAdapterV2HistoricalContext,
    ) => Effect.Effect<boolean, InjectError>;
    readonly persist: (handoff: OrchestrationV2ContextHandoff) => Effect.Effect<void, PersistError>;
  }) {
    const nativeThreadId = input.providerThread.nativeThreadRef?.nativeId ?? undefined;
    const pending = input.handoffs.filter(
      (handoff) =>
        nativeThreadId === undefined ||
        handoff.delivery?.nativeThreadId !== nativeThreadId ||
        handoff.delivery.status === "pending",
    );
    if (
      pending.length === 0 ||
      input.promptless === true ||
      (input.deferInline && input.inject === undefined)
    )
      return { context: "", delivered: Effect.void, rollback: Effect.void };
    const budget = typeof input.budget === "number" ? input.budget : yield* input.budget;
    const nativeSessions =
      input.nativeSessions === undefined || typeof input.nativeSessions === "string"
        ? (input.nativeSessions ?? "")
        : yield* input.nativeSessions;
    // Replacing a cold session adds a full snapshot beside the switch
    // delta. Count each historical record once, but settle both deliveries.
    // A fork or any delta with unique history remains independent.
    const full = pending.find((h) => h.strategy === "full_thread_summary" && h.history);
    const covered = new Set([
      ...(full?.history?.messages.map((m) => m.itemId) ?? []),
      ...(full?.history?.omittedItemIds ?? []),
    ]);
    const presented =
      full === undefined
        ? pending
        : pending.filter(
            (h) =>
              h.strategy !== "delta_since_target_last_seen" ||
              !h.history ||
              h.threadId !== full.threadId ||
              h.toProviderThreadId !== full.toProviderThreadId ||
              h.targetRunId !== full.targetRunId ||
              h.history.omittedItems > (h.history.omittedItemIds?.length ?? 0) ||
              h.history.messages.some((m) => !covered.has(m.itemId)) ||
              h.history.omittedItemIds?.some((id) => !covered.has(id)),
          );
    let coverage = presented
      .map(
        (handoff) =>
          `Context handoff (${handoff.strategy === "fork_delta_summary" ? "merge_back / fork_delta_summary" : handoff.strategy}):\n${
            handoff.history?.coverage ??
            `From thread ${handoff.threadId}, runs ${handoff.coveredRunOrdinals.from}-${handoff.coveredRunOrdinals.to}. Recover history with studio_thread_read, view=activity: it returns the newest items, beforePosition=earlierPosition reads older ones, and itemId/textOffset reads long items.`
          }`,
      )
      .join("\n");
    const strategies = Array.from(new Set(presented.map((handoff) => handoff.strategy)));
    const personalNotice = coverage.includes(personalHistoryNotice)
      ? `${personalHistoryNotice}\n`
      : "";
    const compactCoverage = `${personalNotice}Context handoff (${strategies.join(", ")}). ${presented.length} handoff records; detailed coverage references omitted. Recover history with studio_thread_read({threadId:"${input.providerThread.appThreadId ?? presented[0]!.threadId}",view:"activity",limit:20,maxCharsPerItem:4000}); it returns the newest items; read older ones with beforePosition=earlierPosition until it is null. Follow fork/handoff source references in activity. For long items use itemId and textOffset=nextTextOffset until null.`;
    // Repeated failures can accumulate many recovery markers. Keep a single
    // thread-level entry point when detailed coverage would crowd out history;
    // its activity includes the original handoff/fork source references.
    if (historyCost([], coverage) > Math.min(4_000, budget / 2)) coverage = compactCoverage;
    const withSessions = (text: string) => (nativeSessions ? `${text}\n${nativeSessions}` : text);
    coverage = withSessions(coverage);
    if (
      input.recordedActions &&
      historyCost([], coverage + "\n" + input.recordedActions) + 512 <= budget / 2
    ) {
      coverage += "\n" + input.recordedActions;
    }
    // The preface is advice for the next turn, not history: it is dropped first
    // when the budget is tight, and never pushes a history message out.
    if (
      input.preface !== undefined &&
      input.preface.length > 0 &&
      historyCost([], `${input.preface}\n\n${coverage}`) + 512 <= budget / 2
    ) {
      coverage = `${input.preface}\n\n${coverage}`;
    }
    const messages = mergePendingHistories(
      presented.map((handoff) => handoff.history?.messages ?? []),
      input.alreadyDeliveredItemIds,
    );
    // Old preview handoffs remain readable. Their preformatted context is included
    // as a whole when it fits, otherwise the coverage marker points to retrieval.
    const oldContext = presented
      .filter((handoff) => handoff.history === undefined)
      .map((handoff) => handoff.summaryText)
      .join("\n\n");
    const fullCoverage =
      oldContext && historyCost([], `${coverage}\n${oldContext}`) + 512 <= budget
        ? `${coverage}\n${oldContext}`
        : coverage;
    const omittedBefore = presented.reduce(
      (sum, handoff) => sum + (handoff.history?.omittedItems ?? 0),
      0,
    );
    const omittedWorkersBefore = presented.reduce(
      (sum, handoff) => sum + (handoff.history?.omittedWorkers ?? 0),
      0,
    );
    let selected = selectHistory({
      messages,
      coverage: fullCoverage,
      omittedItems: omittedBefore,
      omittedWorkers: omittedWorkersBefore,
      budget,
    });
    if (historyCost(selected.messages, selected.context) > budget) {
      if (input.deferInline) return { context: "", delivered: Effect.void, rollback: Effect.void };
      // No history item fits, but where to find all of it always does: the
      // receiving agent rebuilds context from the thread and native
      // transcripts instead of the run failing. A fresh native session leaves
      // room for this; a full one compacts natively.
      const pointer = selectHistory({
        messages: [],
        coverage: withSessions(compactCoverage),
        omittedItems: omittedBefore + messages.length,
        omittedWorkers:
          omittedWorkersBefore +
          new Set(
            messages
              .filter((message) => message.kind === "subagent" || message.kind === "thread_created")
              .map((message) => message.worker?.key ?? message.itemId),
          ).size,
        budget,
      });
      if (historyCost([], pointer.context) > Math.max(budget, POINTER_HANDOFF_FLOOR)) {
        return yield* new ContextHandoffBudgetError();
      }
      selected = { ...pointer, omittedItemIds: messages.map((message) => message.itemId) };
    }
    const omittedItemIds = new Set([
      ...selected.omittedItemIds,
      ...(full?.history?.omittedItemIds ?? []),
    ]);
    for (const message of selected.messages) omittedItemIds.delete(message.itemId);
    const persist = (status: "pending" | "injected" | "inline") =>
      Effect.forEach(
        pending,
        (handoff) =>
          input.persist({
            ...handoff,
            ...(nativeThreadId === undefined
              ? {}
              : {
                  delivery: {
                    nativeThreadId,
                    status,
                    omittedItemIds: [
                      ...(handoff.history?.omittedItemIds ?? []),
                      ...(handoff.history?.messages ?? [])
                        .filter((message) => omittedItemIds.has(message.itemId))
                        .map((message) => message.itemId),
                    ],
                    itemIds: selected.messages
                      .filter((message) =>
                        handoff.history?.messages.some(
                          (candidate) => candidate.itemId === message.itemId,
                        ),
                      )
                      .map((message) => message.itemId),
                  },
                }),
          }),
        { discard: true },
      );
    if (input.inject !== undefined && nativeThreadId !== undefined) {
      if (
        pending.some(
          (handoff) =>
            handoff.delivery?.nativeThreadId === nativeThreadId &&
            handoff.delivery.status === "pending",
        )
      ) {
        return yield* new ContextHandoffDeliveryUncertainError();
      }
      yield* persist("pending");
      const injected = yield* input.inject({
        messages: selected.messages,
        context: selected.context,
      });
      if (injected) {
        yield* persist("injected");
        return { context: "", delivered: Effect.void, rollback: Effect.void };
      }
    } else {
      // Text-only delivery can also be accepted before a connection drops.
      yield* persist("pending");
    }
    if (input.deferInline) {
      // Compaction APIs cannot accept an inline transcript. Keep it available
      // for the next ordinary turn when native injection is unsupported.
      yield* Effect.forEach(pending, input.persist, { discard: true });
      return { context: "", delivered: Effect.void, rollback: Effect.void };
    }
    return {
      context: renderHistory(selected.messages, selected.context),
      delivered: persist("inline"),
      // Nothing reached the provider: a stale pending marker would make the
      // next start abandon this native session as uncertain.
      rollback: Effect.forEach(pending, input.persist, { discard: true }),
    };
  },
);

/** The stable failure code of a handoff that does not fit (see ContextOverflowRecoveryWorker). */
export const CONTEXT_HANDOFF_BUDGET_FAILURE_CODE = "context_handoff_budget";

export class ContextHandoffBudgetError extends Schema.TaggedError<ContextHandoffBudgetError>()(
  "ContextHandoffBudgetError",
  {},
) {
  get code() {
    return CONTEXT_HANDOFF_BUDGET_FAILURE_CODE;
  }
  override get message() {
    return CONTEXT_HANDOFF_TOO_LARGE_MESSAGE;
  }
}
export class ContextHandoffDeliveryUncertainError extends Schema.TaggedError<ContextHandoffDeliveryUncertainError>()(
  "ContextHandoffDeliveryUncertainError",
  {},
) {
  override get message() {
    return "Historical context delivery is uncertain; replace the native thread before retrying.";
  }
}
