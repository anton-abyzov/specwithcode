import type { ProviderAdapterV2HistoricalContext } from "./ProviderAdapter.ts";
import { assert, describe, it } from "@effect/vitest";
import {
  ContextHandoffId,
  PROVIDER_SEND_TURN_MAX_ATTACHMENTS,
  ProviderDriverKind,
  ProviderInstanceId,
  ProviderThreadId,
  RunId,
  ThreadId,
  TurnItemId,
  OrchestrationV2ContextHandoff,
  type OrchestrationV2HistoricalMessage,
  type OrchestrationV2ProviderThread,
} from "@specweave-studio/contracts";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
import {
  continuationHeadroom,
  contextUsageForHandoff,
  handoffBudget,
  historyCost,
  historyResponseItems,
  latestNativeContextUsage,
  selectHistory,
  historicalMessage,
} from "./ContextHandoffBudget.ts";
import { projectContextHandoffForWire } from "./WireProjection.ts";
import { deliverContextHandoffs, mergePendingHistories } from "./ContextHandoffDelivery.ts";
import { renderNativeSessionPointers } from "./NativeSessionPointers.ts";

const encodeJson = Schema.encodeEffect(Schema.fromJsonString(Schema.Unknown));
const decodeHandoff = Schema.decodeUnknownSync(OrchestrationV2ContextHandoff);

const now = DateTime.makeUnsafe("2026-09-17T00:00:00Z");
const threadId = ThreadId.make("thread:handoff");
const providerThread: OrchestrationV2ProviderThread = {
  id: ProviderThreadId.make("provider-thread:target"),
  driver: ProviderDriverKind.make("codex"),
  providerInstanceId: ProviderInstanceId.make("codex"),
  providerSessionId: null,
  appThreadId: threadId,
  ownerNodeId: null,
  nativeThreadRef: {
    driver: ProviderDriverKind.make("codex"),
    strength: "strong",
    nativeId: "native:target",
  },
  nativeConversationHeadRef: null,
  status: "idle",
  firstRunOrdinal: null,
  lastRunOrdinal: null,
  handoffIds: [],
  forkedFrom: null,
  createdAt: now,
  updatedAt: now,
};
const message = (
  id: string,
  role: "user" | "assistant",
  text: string,
): OrchestrationV2HistoricalMessage => ({
  itemId: TurnItemId.make(id),
  role,
  text,
  threadId,
  runId: RunId.make("run:source"),
  providerThreadId: ProviderThreadId.make("provider-thread:source"),
  status: "interrupted",
  kind: role === "user" ? "user_message" : "assistant_message",
});
const messages = [
  message("item:one", "user", "Preserve every line.\n\n  And this indentation.\n"),
  message("item:two", "assistant", "Partial work: 日本語 🧪 مرحبا\n" + "x".repeat(600)),
];
const handoff: OrchestrationV2ContextHandoff = {
  id: ContextHandoffId.make("handoff:one"),
  threadId,
  targetRunId: RunId.make("run:target"),
  fromProviderThreadIds: [],
  toProviderThreadId: providerThread.id,
  coveredRunOrdinals: { from: 1, to: 2 },
  strategy: "full_thread_summary",
  status: "ready",
  summaryMessageId: null,
  summaryText: "",
  history: {
    messages,
    coverage: "Historical context; retrieve thread:handoff with studio_thread_read.",
    omittedItems: 0,
  },
  createdByProviderInstanceId: null,
  createdAt: now,
  updatedAt: now,
};

describe("handoff budget", () => {
  it("keeps old preview handoffs readable and delivery history off the wire", () => {
    const projected = projectContextHandoffForWire({
      ...handoff,
      summaryText: "private transcript and command output",
      delivery: {
        nativeThreadId: "native:target",
        status: "injected",
        itemIds: [messages[0]!.itemId],
      },
    });
    assert.equal(projected.summaryText, "");
    assert.isUndefined(projected.history);
    assert.isUndefined(projected.delivery);
    assert.equal(decodeHandoff(projected).id, handoff.id);
    assert.deepEqual(handoff.history?.messages, messages);
  });
  it("carries command outcomes as attributed activity and excludes reasoning", () => {
    const base = {
      id: TurnItemId.make("item:command"),
      threadId,
      runId: RunId.make("run:source"),
      nodeId: null,
      providerThreadId: providerThread.id,
      providerTurnId: null,
      nativeItemRef: null,
      parentItemId: null,
      ordinal: 1,
      status: "failed" as const,
      title: null,
      startedAt: now,
      completedAt: now,
      updatedAt: now,
    };
    const command = historicalMessage({
      ...base,
      type: "command_execution",
      input: "vp test",
      output: "Failure near the end: " + "界".repeat(300),
      exitCode: 1,
    });
    assert.equal(command?.role, "assistant");
    assert.equal(command?.kind, "command_execution");
    assert.include(command!.text, "Exit code: 1");
    assert.include(command!.text, "界".repeat(300));
    assert.isNull(
      historicalMessage({
        ...base,
        type: "reasoning",
        text: "private reasoning",
        streaming: false,
      }),
    );
    assert.equal(historyResponseItems([command!], "Activity")[1]?.type, "message");
  });

  it("retains short conversations verbatim in role and order", () => {
    const selected = selectHistory({ messages, coverage: "History", budget: 16_000 });
    assert.deepEqual(selected.messages, messages);
    const items = historyResponseItems(selected.messages, selected.context);
    assert.deepEqual(
      items.map((item) => item.role),
      ["user", "user", "assistant"],
    );
    assert.include(items[1]!.content[0]!.text, messages[0]!.text);
    assert.include(items[2]!.content[0]!.text, messages[1]!.text);
    assert.equal(selected.omittedItems, 0);
  });

  it("omits oversized multilingual items whole, preserves original constraints and recent work", () => {
    const candidates = [
      messages[0]!,
      message("huge", "assistant", "界🧪".repeat(20_000)),
      message("old", "assistant", "a".repeat(4_000)),
      messages[1]!,
    ];
    const selected = selectHistory({
      messages: candidates,
      coverage: "thread:handoff runs 1-4",
      budget: 3_000,
    });
    assert.deepEqual(selected.messages, messages);
    assert.equal(selected.omittedItems, 2);
    assert.isAtMost(historyCost(selected.messages, selected.context), 3_000);
  });

  it("counts JSON escaping and UTF-8 bytes across many messages", () => {
    const candidates = Array.from({ length: 500 }, (_, i) =>
      message(`item:${i}`, i % 2 ? "assistant" : "user", '\u0000\\"🧪界'.repeat(15)),
    );
    for (const budget of [1_024, 4_000, 16_000]) {
      const selected = selectHistory({
        messages: candidates,
        coverage: "Retrieve omitted history",
        budget,
      });
      assert.isAtMost(historyCost(selected.messages, selected.context), budget);
      assert.isAbove(selected.omittedItems, 0);
    }
  });

  it("fits the final envelope at intermediate selected/omitted digit boundaries", () => {
    const candidates = Array.from({ length: 20 }, (_, index) =>
      message(`boundary:${index}`, "user", "Short request"),
    );
    for (let budget = 4_000; budget <= 9_000; budget++) {
      const selected = selectHistory({
        messages: candidates,
        coverage: "Recover history",
        omittedItems: 90,
        budget,
      });
      assert.isAtMost(historyCost(selected.messages, selected.context), budget);
    }
  });

  it("subtracts native usage, input, attachments, instructions and space for work", () => {
    const base = {
      tokenCap: 16_000,
      userText: "Continue",
      attachments: [],
      providerThread,
      nativeContextEstimate: 0,
      modelContextWindow: 32_000,
    };
    assert.isBelow(handoffBudget(base), 16_000);
    assert.isBelow(handoffBudget({ ...base, nativeContextEstimate: 8_000 }), handoffBudget(base));
    assert.equal(handoffBudget({ ...base, userText: "界".repeat(30_000) }), 0);
    assert.equal(
      handoffBudget({
        ...base,
        providerThread: {
          ...providerThread,
          contextUsage: { usedTokens: 23_000, maxTokens: 24_000 },
        },
      }),
      0,
    );
    for (const sizeBytes of [100_000, 10 * 1024 * 1024]) {
      const attachments = [
        {
          type: "image",
          id: "attachment",
          name: "image.png",
          mimeType: "image/png",
          sizeBytes,
        },
      ];
      const withImage = handoffBudget({ ...base, attachments });
      assert.isAbove(withImage, 4_000);
      assert.isBelow(withImage, handoffBudget(base));
      assert.equal(handoffBudget({ ...base, attachments: [...attachments, ...attachments] }), 0);
      assert.equal(
        handoffBudget({
          ...base,
          tokenCap: 64_000,
          modelContextWindow: 1_000_000,
          // The history byte cap is independent of both current text and image payloads.
          userText: "x".repeat(70_000),
          attachments,
          providerThread: {
            ...providerThread,
            contextUsage: { usedTokens: 0, maxTokens: 1_000_000 },
          },
        }),
        64_000,
      );
    }
    assert.equal(handoffBudget({ ...base, tokenCap: 2_000 }), 2_000);
  });

  it("measures continuation room from the session's compaction boundary, not a 95% rule", () => {
    // The installed Claude queries compact at 400K on a 1M model: the reserve is 100K.
    const measured = (usedTokens: number) =>
      continuationHeadroom({
        userText: "Continue",
        attachments: [],
        modelContextWindow: 1_000_000,
        nativeContextEstimate: 0,
        providerThread: {
          ...providerThread,
          contextUsage: { usedTokens, maxTokens: 1_000_000, autoCompactThreshold: 400_000 },
        },
      });
    // Room for briefs is not limited to the 16K history cap...
    assert.equal(measured(200_000), 64_000);
    assert.isAbove(
      measured(200_000),
      handoffBudget({
        tokenCap: 16_000,
        userText: "Continue",
        attachments: [],
        modelContextWindow: 1_000_000,
        nativeContextEstimate: 0,
        providerThread,
      }),
    );
    // ...and runs out near 300K, long before 95% of the model window (950K).
    assert.isAbove(measured(260_000), 30_000);
    assert.equal(measured(300_000), 0);
    assert.equal(measured(950_000), 0);
  });

  it("gives a new account or session generation its own measurement", () => {
    const old = { usedTokens: 370_000, maxTokens: 1_000_000, autoCompactThreshold: 400_000 };
    // A subscription switch starts a new native session: the old occupancy does not carry.
    const carried = contextUsageForHandoff({
      sameNativeThread: false,
      sameSelection: true,
      reuseTelemetry: true,
      previousUsage: old,
    });
    assert.isNull(carried);
    const fresh = continuationHeadroom({
      userText: "Continue",
      attachments: [],
      modelContextWindow: 200_000,
      nativeContextEstimate: 12_000,
      providerThread: { ...providerThread, contextUsage: carried },
    });
    const stale = continuationHeadroom({
      userText: "Continue",
      attachments: [],
      modelContextWindow: 200_000,
      nativeContextEstimate: 12_000,
      providerThread: { ...providerThread, contextUsage: old },
    });
    // A small destination window keeps its own reserve; unknown occupancy uses the estimate.
    assert.equal(stale, 0);
    assert.isAbove(fresh, 60_000);
    assert.isAtMost(fresh, 200_000 - 12_000 - 50_000);
  });

  it("keeps measured occupancy across a model change", () => {
    const previous = {
      usedTokens: 37_321,
      maxTokens: 258_400,
      autoCompactThreshold: 32_000,
    };
    assert.isNull(
      contextUsageForHandoff({
        sameNativeThread: false,
        sameSelection: false,
        reuseTelemetry: false,
        previousUsage: previous,
      }),
    );
    assert.equal(
      contextUsageForHandoff({
        sameNativeThread: true,
        sameSelection: true,
        reuseTelemetry: true,
        previousUsage: previous,
      }),
      previous,
    );
    assert.deepEqual(
      contextUsageForHandoff({
        sameNativeThread: true,
        sameSelection: false,
        reuseTelemetry: true,
        previousUsage: previous,
      }),
      { usedTokens: 37_321, maxTokens: 258_400 },
    );
    assert.deepEqual(
      contextUsageForHandoff({
        sameNativeThread: true,
        sameSelection: false,
        reuseTelemetry: false,
        previousUsage: previous,
      }),
      { usedTokens: 37_321, maxTokens: 258_400 },
    );
    assert.deepEqual(
      contextUsageForHandoff({
        sameNativeThread: true,
        sameSelection: false,
        reuseTelemetry: false,
        previousUsage: { usedTokens: 30_000, maxTokens: 32_000, autoCompactThreshold: 31_000 },
        knownModelWindow: 1_000_000,
      }),
      { usedTokens: 30_000, maxTokens: 1_000_000 },
    );

    const preserved = contextUsageForHandoff({
      sameNativeThread: true,
      sameSelection: false,
      reuseTelemetry: false,
      previousUsage: previous,
    });
    assert.equal(
      handoffBudget({
        tokenCap: 16_000,
        userText: "Continue work",
        attachments: [
          {
            type: "image",
            id: "screenshot-a",
            name: "a.png",
            mimeType: "image/png",
            sizeBytes: 100_000,
          },
          {
            type: "image",
            id: "screenshot-b",
            name: "b.png",
            mimeType: "image/png",
            sizeBytes: 100_000,
          },
        ],
        providerThread: { ...providerThread, contextUsage: preserved },
        nativeContextEstimate: 0,
        modelContextWindow: preserved?.maxTokens,
      }),
      16_000,
    );
    assert.equal(
      handoffBudget({
        tokenCap: 16_000,
        userText: "Continue work",
        attachments: [],
        providerThread,
        nativeContextEstimate: 120_000,
      }),
      0,
    );
  });
  it("reserves context for image batches up to the attachment limit, honoring smaller known windows", () => {
    let previousBudget = 16_000;
    for (let count = 1; count <= PROVIDER_SEND_TURN_MAX_ATTACHMENTS; count++) {
      const input = {
        tokenCap: 16_000,
        userText: "Compare these screenshots",
        providerThread,
        nativeContextEstimate: 0,
        attachments: Array.from({ length: count }, (_, index) => ({
          type: "image",
          id: `image-${index}`,
          name: "image.png",
          mimeType: "image/png",
          sizeBytes: 100_000,
        })),
      };
      const budget = handoffBudget(input);
      assert.isAtLeast(budget, 0);
      assert.isAtMost(budget, previousBudget);
      previousBudget = budget;
      if (count <= 8) assert.equal(budget, 16_000);
      if (count === 10) {
        assert.isAbove(budget, 0);
        assert.isBelow(budget, 16_000);
      }
      if (count === PROVIDER_SEND_TURN_MAX_ATTACHMENTS) assert.equal(budget, 0);
      if (budget > 0) {
        const selected = selectHistory({ messages, coverage: "Recover omitted history", budget });
        assert.isAtMost(historyCost(selected.messages, selected.context), budget);
      }
      assert.equal(handoffBudget({ ...input, modelContextWindow: 2_000_000 }), 16_000);
      assert.equal(handoffBudget({ ...input, modelContextWindow: 20_000 }), 0);
      assert.equal(
        handoffBudget({
          ...input,
          providerThread: { ...providerThread, contextUsage: { usedTokens: 0, maxTokens: 20_000 } },
        }),
        0,
      );
      assert.equal(
        handoffBudget({
          ...input,
          modelContextWindow: 1_000_000,
          providerThread: {
            ...providerThread,
            contextUsage: { usedTokens: 0, maxTokens: 1_000_000, autoCompactThreshold: 20_000 },
          },
        }),
        0,
      );
    }
  });
});

describe("handoff delivery", () => {
  it.effect.each([
    { native: true, label: "injected" },
    { native: false, label: "inline" },
  ])("records omitted recovery coverage separately from $label text", ({ native }) =>
    Effect.gen(function* () {
      const omittedBeforeDelivery = TurnItemId.make("item:omitted-during-preparation");
      const oversized = message("item:oversized", "user", "x".repeat(20_000));
      let durable: OrchestrationV2ContextHandoff = {
        ...handoff,
        history: {
          ...handoff.history!,
          messages: [...messages, oversized],
          omittedItems: 1,
          omittedItemIds: [omittedBeforeDelivery],
        },
      };
      const result = yield* deliverContextHandoffs({
        handoffs: [durable],
        providerThread,
        budget: 16_000,
        alreadyDeliveredItemIds: new Set(),
        inject: (value) => {
          assert.include(value.context, "omitted 2 items");
          assert.notInclude(
            value.messages.map((item) => item.itemId),
            oversized.itemId,
          );
          return Effect.succeed(native);
        },
        persist: (value) =>
          Effect.sync(() => {
            durable = value;
          }),
      });
      assert.equal(durable.delivery?.status, native ? "injected" : "pending");
      yield* result.delivered;
      assert.equal(durable.delivery?.status, native ? "injected" : "inline");
      assert.deepEqual(
        durable.delivery?.itemIds,
        messages.map((item) => item.itemId),
      );
      assert.deepEqual(durable.delivery?.omittedItemIds, [omittedBeforeDelivery, oversized.itemId]);
      assert.deepEqual(decodeHandoff(durable).delivery, durable.delivery);
    }),
  );
  it.effect("loads the history budget only when a handoff needs delivery", () =>
    Effect.gen(function* () {
      let reads = 0;
      const input = {
        providerThread,
        budget: Effect.sync(() => {
          reads++;
          return 16_000;
        }),
        alreadyDeliveredItemIds: new Set<string>(),
        persist: () => Effect.void,
      };
      yield* deliverContextHandoffs({ ...input, handoffs: [] });
      yield* deliverContextHandoffs({ ...input, handoffs: [handoff], deferInline: true });
      yield* deliverContextHandoffs({
        ...input,
        handoffs: [
          {
            ...handoff,
            delivery: {
              nativeThreadId: providerThread.nativeThreadRef!.nativeId!,
              status: "injected",
              itemIds: [],
            },
          },
        ],
      });
      assert.equal(reads, 0);
      const result = yield* deliverContextHandoffs({ ...input, handoffs: [handoff] });
      assert.equal(reads, 1);
      assert.include(result.context, messages[0]!.text);
    }),
  );

  it.effect("persists successful injection before turn start and skips it on retry", () =>
    Effect.gen(function* () {
      let durable = handoff;
      const history: unknown[] = [];
      const statuses: string[] = [];
      const input = {
        providerThread,
        budget: 16_000,
        alreadyDeliveredItemIds: new Set<string>(),
        inject: (value: ProviderAdapterV2HistoricalContext) =>
          Effect.sync(() => {
            history.push(...historyResponseItems(value.messages, value.context));
            return true;
          }),
        persist: (value: OrchestrationV2ContextHandoff) =>
          Effect.sync(() => {
            durable = value;
            statuses.push(value.delivery!.status);
          }),
      };
      const first = yield* deliverContextHandoffs({ ...input, handoffs: [durable] });
      assert.equal(first.context, "");
      assert.deepEqual(statuses, ["pending", "injected"]);
      assert.lengthOf(history, 3);
      // No turn has started. Reconstruct from the durable projection as a retry would.
      const second = yield* deliverContextHandoffs({ ...input, handoffs: [durable] });
      assert.equal(second.context, "");
      assert.lengthOf(history, 3);
    }),
  );

  it.effect(
    "uses the same selection on explicit native fallback, marking only accepted input",
    () =>
      Effect.gen(function* () {
        let durable = handoff;
        const result = yield* deliverContextHandoffs({
          handoffs: [handoff],
          providerThread,
          budget: 16_000,
          alreadyDeliveredItemIds: new Set(),
          inject: () => Effect.succeed(false),
          persist: (value) =>
            Effect.sync(() => {
              durable = value;
            }),
        });
        assert.include(result.context, messages[0]!.text);
        assert.include(result.context, messages[1]!.text);
        assert.equal(durable.delivery?.status, "pending");
        yield* result.delivered;
        assert.equal(durable.delivery?.status, "inline");
      }),
  );

  it.effect(
    "defers unsupported compaction history until a normal turn without marking delivery uncertain",
    () =>
      Effect.gen(function* () {
        let durable = handoff;
        const persist = (value: OrchestrationV2ContextHandoff) =>
          Effect.sync(() => {
            durable = value;
          });
        const compact = yield* deliverContextHandoffs({
          handoffs: [durable],
          providerThread,
          budget: 16_000,
          alreadyDeliveredItemIds: new Set(),
          deferInline: true,
          inject: () => Effect.succeed(false),
          persist,
        });
        yield* compact.delivered;
        assert.equal(compact.context, "");
        assert.isUndefined((() => durable.delivery)());
        const next = yield* deliverContextHandoffs({
          handoffs: [durable],
          providerThread,
          budget: 16_000,
          alreadyDeliveredItemIds: new Set(),
          inject: () => Effect.succeed(false),
          persist,
        });
        assert.include(next.context, messages[0]!.text);
        yield* next.delivered;
        assert.equal(durable.delivery?.status, "inline");
      }),
  );

  it.effect("bounds accumulated recovery markers while keeping omitted history discoverable", () =>
    Effect.gen(function* () {
      const many = Array.from({ length: 100 }, (_, index) => ({
        ...handoff,
        id: ContextHandoffId.make(`handoff:retry:${index}`),
      }));
      let captured: ProviderAdapterV2HistoricalContext | undefined;
      const result = yield* deliverContextHandoffs({
        handoffs: many,
        providerThread,
        budget: 2_500,
        alreadyDeliveredItemIds: new Set(),
        inject: (history) =>
          Effect.sync(() => {
            captured = history;
            return true;
          }),
        persist: () => Effect.void,
      });
      assert.equal(result.context, "");
      assert.isDefined(captured);
      assert.include(captured.context, "detailed coverage references omitted");
      assert.include(captured.context, "studio_thread_read");
      assert.include(captured.context, threadId);
      assert.isAtMost(historyCost(captured.messages, captured.context), 2_500);
      assert.isAbove(captured.messages.length, 0);
    }),
  );

  it.effect("does not redeliver after ambiguous injection failure", () =>
    Effect.gen(function* () {
      let durable = handoff;
      let calls = 0;
      const input = {
        providerThread,
        budget: 16_000,
        alreadyDeliveredItemIds: new Set<string>(),
        inject: () =>
          Effect.sync(() => {
            calls++;
          }).pipe(Effect.andThen(Effect.fail("connection lost"))),
        persist: (value: OrchestrationV2ContextHandoff) =>
          Effect.sync(() => {
            durable = value;
          }),
      };
      yield* deliverContextHandoffs({ ...input, handoffs: [durable] }).pipe(Effect.result);
      assert.equal(durable.delivery?.status, "pending");
      const retry = yield* deliverContextHandoffs({ ...input, handoffs: [durable] }).pipe(
        Effect.result,
      );
      assert.equal(retry._tag, "Failure");
      assert.equal(calls, 1);
    }),
  );

  it.effect("budgets multiple handoffs together and skips previously delivered items", () =>
    Effect.gen(function* () {
      const extra = {
        ...handoff,
        id: ContextHandoffId.make("handoff:two"),
        history: {
          ...handoff.history!,
          messages: [...messages, message("item:three", "assistant", "Latest result")],
        },
      };
      let delivered: ReadonlyArray<unknown> = [];
      yield* deliverContextHandoffs({
        handoffs: [handoff, extra],
        providerThread,
        budget: 2_500,
        alreadyDeliveredItemIds: new Set(["item:one"]),
        inject: (value) =>
          Effect.sync(() => {
            delivered = historyResponseItems(value.messages, value.context);
            return true;
          }),
        persist: () => Effect.void,
      });
      const serialized = yield* encodeJson(delivered);
      assert.isAtMost(Buffer.byteLength(serialized), 2_500);
      assert.notInclude(serialized, "Preserve every line");
      assert.equal(serialized.split("Partial work").length - 1, 1);
      assert.include(serialized, "Latest result");
    }),
  );

  const nativeSessions = renderNativeSessionPointers([
    {
      label: "Claude Code",
      sessionId: "0b878647-0b05-4925-8073-e844050d7cf4",
      file: "/Users/test/.claude/projects/-work/0b878647-0b05-4925-8073-e844050d7cf4.jsonl",
    },
    {
      label: "Codex",
      sessionId: "01a15acc-ee93-7c13-b157-8b7c6635575c",
      file: "/Users/test/.codex/sessions/2026/10/20/rollout-2026-10-20T15-32-22-01a15acc-ee93-7c13-b157-8b7c6635575c.jsonl",
    },
  ]);

  it.effect("points at the native transcripts beside the selected history", () =>
    Effect.gen(function* () {
      const result = yield* deliverContextHandoffs({
        handoffs: [handoff],
        providerThread,
        budget: 16_000,
        nativeSessions,
        alreadyDeliveredItemIds: new Set(),
        persist: () => Effect.void,
      });
      assert.include(result.context, "Full native transcripts of this conversation");
      assert.include(result.context, "rollout-2026-10-20T15-32-22-01a15acc");
      assert.include(result.context, "never repeat credentials or tokens");
      assert.include(result.context, "Partial work");
      assert.isAtMost(historyCost([], result.context), 16_000);
    }),
  );

  it.effect("looks up transcripts only when a handoff is delivered", () =>
    Effect.gen(function* () {
      let lookups = 0;
      const lookup = Effect.sync(() => {
        lookups++;
        return nativeSessions;
      });
      const input = {
        providerThread,
        budget: 16_000,
        nativeSessions: lookup,
        alreadyDeliveredItemIds: new Set<string>(),
        persist: () => Effect.void,
      };
      yield* deliverContextHandoffs({ ...input, handoffs: [] });
      assert.equal(lookups, 0);
      const result = yield* deliverContextHandoffs({ ...input, handoffs: [handoff] });
      assert.equal(lookups, 1);
      assert.include(result.context, "rollout-2026-10-20T15-32-22-01a15acc");
    }),
  );

  it.effect("delivers a pointer-only handoff when no history item fits", () =>
    Effect.gen(function* () {
      let durable = handoff;
      let captured: ProviderAdapterV2HistoricalContext | undefined;
      yield* deliverContextHandoffs({
        handoffs: [handoff],
        providerThread,
        budget: 0,
        nativeSessions,
        alreadyDeliveredItemIds: new Set(),
        inject: (history) =>
          Effect.sync(() => {
            captured = history;
            return true;
          }),
        persist: (value) =>
          Effect.sync(() => {
            durable = value;
          }),
      });
      assert.isDefined(captured);
      assert.deepEqual(captured.messages, []);
      assert.include(captured.context, "studio_thread_read");
      assert.include(captured.context, "Selected 0 history entries; omitted 2 items");
      assert.include(captured.context, "/Users/test/.claude/projects/-work/0b878647");
      assert.isAtMost(historyCost([], captured.context), 4_096);
      assert.equal(durable.delivery?.status, "injected");
      assert.deepEqual(
        durable.delivery?.omittedItemIds,
        messages.map((item) => item.itemId),
      );
    }),
  );

  it.effect("fails before delivery only when even the pointer cannot fit", () =>
    Effect.gen(function* () {
      let calls = 0;
      const result = yield* deliverContextHandoffs({
        handoffs: [handoff],
        providerThread,
        budget: 0,
        nativeSessions: "x".repeat(5_000),
        alreadyDeliveredItemIds: new Set(),
        inject: () =>
          Effect.sync(() => {
            calls++;
            return true;
          }),
        persist: () => Effect.void,
      }).pipe(Effect.result);
      assert.equal(result._tag, "Failure");
      assert.equal(calls, 0);
    }),
  );
});

describe("pending handoff chronology", () => {
  const deliveredOrder = (
    histories: ReadonlyArray<ReadonlyArray<OrchestrationV2HistoricalMessage>>,
    alreadyDeliveredItemIds: ReadonlySet<string> = new Set(),
  ) =>
    Effect.gen(function* () {
      let order: ReadonlyArray<string> = [];
      yield* deliverContextHandoffs({
        handoffs: histories.map((messages, index) => ({
          ...handoff,
          id: ContextHandoffId.make(`handoff:chronology:${index}`),
          history: { ...handoff.history!, messages },
        })),
        providerThread,
        budget: 16_000,
        alreadyDeliveredItemIds,
        inject: (history) =>
          Effect.sync(() => {
            order = history.messages.map((item) => String(item.itemId));
            return true;
          }),
        persist: () => Effect.void,
      });
      return order;
    });
  const at = (id: string, ordinal: number | undefined, thread = threadId) => ({
    ...message(id, "user", id),
    threadId: thread,
    ...(ordinal === undefined ? {} : { ordinal }),
  });

  it.effect("keeps an overlapping earlier item ahead of a later one", () =>
    Effect.gen(function* () {
      // The 1004 audit probe: [later] then [earlier, later].
      const earlier = { ...at("item:earlier", undefined), runId: RunId.make("run:1") };
      const later = { ...at("item:later", undefined), runId: RunId.make("run:2") };
      assert.deepEqual(yield* deliveredOrder([[later], [earlier, later]]), [
        "item:earlier",
        "item:later",
      ]);
    }),
  );

  it.effect("orders disjoint histories of one thread by item ordinal", () =>
    Effect.gen(function* () {
      assert.deepEqual(
        yield* deliveredOrder([
          [at("item:detour-user", 30), at("item:detour-answer", 31)],
          [at("item:missed", 20)],
        ]),
        ["item:missed", "item:detour-user", "item:detour-answer"],
      );
    }),
  );

  it.effect("keeps the order a delivered item carries between the others", () =>
    Effect.gen(function* () {
      // earlier -> bridge -> later, with bridge already delivered.
      assert.deepEqual(
        yield* deliveredOrder(
          [
            [at("item:bridge", undefined), at("item:later", undefined)],
            [at("item:earlier", undefined), at("item:bridge", undefined)],
          ],
          new Set(["item:bridge"]),
        ),
        ["item:earlier", "item:later"],
      );
    }),
  );

  it("merges many unordered histories in first appearance order", () => {
    const histories = Array.from({ length: 2_000 }, (_, index) => [
      at(`item:many:${index}`, undefined),
    ]);
    const started = performance.now();
    const merged = mergePendingHistories(histories, new Set());
    assert.isBelow(performance.now() - started, 1_000);
    assert.deepEqual(
      merged.map((item) => String(item.itemId)),
      histories.map(([item]) => String(item!.itemId)),
    );
  });

  it.effect("keeps already ordered and single histories as they are", () =>
    Effect.gen(function* () {
      assert.deepEqual(
        yield* deliveredOrder([
          [at("item:a", 1), at("item:b", 2)],
          [at("item:b", 2), at("item:c", 3)],
        ]),
        ["item:a", "item:b", "item:c"],
      );
      // A fork brings its source thread's items first; their ordinals belong
      // to another thread and never reorder this one.
      const source = ThreadId.make("thread:fork-source");
      assert.deepEqual(
        yield* deliveredOrder([[at("item:source", 90, source), at("item:own", 1)]]),
        ["item:source", "item:own"],
      );
      assert.deepEqual(
        yield* deliveredOrder([[at("item:source", 90, source)], [at("item:own", 1)]]),
        ["item:source", "item:own"],
      );
    }),
  );
});

describe("latestNativeContextUsage", () => {
  it("ignores rolled-back runs and returns the retained checkpoint measurement", () => {
    const retainedModel = {
      instanceId: ProviderInstanceId.make("claudeAgent"),
      model: "claude-sonnet-4-6",
    };
    const rolledBackModel = {
      instanceId: ProviderInstanceId.make("claudeAgent"),
      model: "claude-opus-4-6",
    };
    const projection = {
      runs: [
        {
          id: RunId.make("run:retained"),
          status: "completed",
          modelSelection: retainedModel,
        },
        {
          id: RunId.make("run:rolled-back"),
          status: "rolled_back",
          modelSelection: rolledBackModel,
        },
      ],
      attempts: [
        {
          id: "attempt:retained",
          runId: RunId.make("run:retained"),
          providerThreadId: providerThread.id,
          nativeThreadId: providerThread.nativeThreadRef!.nativeId!,
          rootNodeId: "node:retained",
        },
        {
          id: "attempt:rolled-back",
          runId: RunId.make("run:rolled-back"),
          providerThreadId: providerThread.id,
          nativeThreadId: providerThread.nativeThreadRef!.nativeId!,
          rootNodeId: "node:rolled-back",
        },
      ],
      providerTurns: [
        {
          providerThreadId: providerThread.id,
          runAttemptId: "attempt:retained",
          nodeId: "node:retained",
          tokenUsage: {
            usedTokens: 400,
            maxTokens: 200_000,
            updatedAt: "2026-09-17T00:01:00Z",
          },
        },
        {
          providerThreadId: providerThread.id,
          runAttemptId: "attempt:rolled-back",
          nodeId: "node:rolled-back",
          tokenUsage: {
            usedTokens: 1_500,
            maxTokens: 200_000,
            updatedAt: "2026-09-17T00:02:00Z",
          },
        },
      ],
    } as never;

    const latest = latestNativeContextUsage(projection, providerThread);
    assert.deepEqual(latest, {
      usage: { usedTokens: 400, maxTokens: 200_000 },
      modelSelection: retainedModel,
      reportedAt: "2026-09-17T00:01:00Z",
    });
  });
});

it.effect(
  "presents a fresh full handoff once while settling both its superseded delta and the summary",
  () =>
    Effect.gen(function* () {
      const saved: OrchestrationV2ContextHandoff[] = [];
      const full = {
        ...handoff,
        history: {
          ...handoff.history!,
          omittedItems: 5,
          omittedItemIds: [TurnItemId.make("item:old")],
        },
      };
      const delta = {
        ...handoff,
        id: ContextHandoffId.make("handoff:old"),
        strategy: "delta_since_target_last_seen" as const,
        history: {
          ...handoff.history!,
          coverage: "obsolete coverage",
          omittedItems: 1,
          omittedItemIds: [TurnItemId.make("item:old")],
        },
      };
      const result = yield* deliverContextHandoffs({
        providerThread,
        handoffs: [full, delta],
        alreadyDeliveredItemIds: new Set(),
        budget: 16000,
        recordedActions: "PR created, do not repeat",
        persist: (record) =>
          Effect.sync(() => {
            saved.push(record);
          }),
      });
      assert.include(result.context, "omitted 5 items");
      assert.notInclude(result.context, "obsolete coverage");
      assert.include(result.context, "PR created, do not repeat");
      assert.include(result.context, "studio_thread_read");
      yield* result.delivered;
      assert.equal(saved.filter((entry) => entry.delivery?.status === "inline").length, 2);
    }),
);
