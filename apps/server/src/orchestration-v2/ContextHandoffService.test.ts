import { assert, it } from "@effect/vitest";
import {
  MessageId,
  PlanId,
  ProviderInstanceId,
  ProviderThreadId,
  RunId,
  ThreadId,
  TurnItemId,
  type OrchestrationV2TurnItem,
} from "@specweave-studio/contracts";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";

import * as ContextHandoffService from "./ContextHandoffService.ts";
import * as IdAllocator from "./IdAllocator.ts";

const layerTest = ContextHandoffService.layer.pipe(Layer.provide(IdAllocator.layer));

function importedItem(
  input:
    | {
        readonly role: "user";
        readonly id: string;
        readonly text: string;
        readonly ordinal: number;
      }
    | {
        readonly role: "assistant";
        readonly id: string;
        readonly text: string;
        readonly ordinal: number;
      },
): Extract<OrchestrationV2TurnItem, { type: "user_message" | "assistant_message" }> {
  const now = DateTime.makeUnsafe("2026-01-01T00:00:00.000Z");
  const base = {
    id: TurnItemId.make(`turn-item:${input.id}`),
    threadId: ThreadId.make("thread:legacy-context"),
    runId: null,
    nodeId: null,
    providerThreadId: null,
    providerTurnId: null,
    nativeItemRef: null,
    parentItemId: null,
    ordinal: input.ordinal,
    status: "completed" as const,
    title: null,
    startedAt: now,
    completedAt: now,
    updatedAt: now,
    messageId: MessageId.make(`message:${input.id}`),
    text: input.text,
  };
  return input.role === "user"
    ? {
        ...base,
        createdBy: "user",
        creationSource: "server",
        type: "user_message",
        inputIntent: "turn_start",
        attachments: [],
      }
    : {
        ...base,
        type: "assistant_message",
        streaming: false,
      };
}

it.layer(layerTest)("ContextHandoffService legacy import", (it) => {
  it.effect("prepares imported history for the first native v2 turn", () =>
    Effect.gen(function* () {
      const service = yield* ContextHandoffService.ContextHandoffServiceV2;
      const handoff = yield* service.prepareLegacyImport({
        threadId: ThreadId.make("thread:legacy-context"),
        targetRunId: RunId.make("run:first-v2"),
        toProviderThreadId: ProviderThreadId.make("provider-thread:first-v2"),
        toProviderInstanceId: ProviderInstanceId.make("codex"),
        items: [
          importedItem({ role: "user", id: "one", text: "What did we decide?", ordinal: 1 }),
          importedItem({
            role: "assistant",
            id: "two",
            text: "We decided to keep the migration lightweight.",
            ordinal: 2,
          }),
        ],
        createdAt: DateTime.makeUnsafe("2026-01-02T00:00:00.000Z"),
      });

      assert.equal(handoff.strategy, "manual_context");
      assert.deepStrictEqual(handoff.fromProviderThreadIds, []);
      assert.include(handoff.summaryText, "What did we decide?");
      assert.include(handoff.summaryText, "keep the migration lightweight");
      const providerMessage = ContextHandoffService.providerMessageWithContextHandoff({
        handoff,
        userText: "Continue from there.",
      });
      assert.include(providerMessage, handoff.summaryText);
      assert.include(providerMessage, "User message:\nContinue from there.");
    }),
  );

  it.effect("preserves role attribution when truncating imported history", () =>
    Effect.gen(function* () {
      const service = yield* ContextHandoffService.ContextHandoffServiceV2;
      const handoff = yield* service.prepareLegacyImport({
        threadId: ThreadId.make("thread:legacy-context"),
        targetRunId: RunId.make("run:first-v2"),
        toProviderThreadId: ProviderThreadId.make("provider-thread:first-v2"),
        toProviderInstanceId: ProviderInstanceId.make("codex"),
        items: [
          importedItem({
            role: "user",
            id: "long",
            text: `${"x".repeat(35_000)} retained final words`,
            ordinal: 1,
          }),
        ],
        createdAt: DateTime.makeUnsafe("2026-01-02T00:00:00.000Z"),
      });

      assert.isAtMost(handoff.summaryText.length, 32_000);
      assert.include(handoff.summaryText, "User:\n... retained final words");
      assert.notMatch(handoff.summaryText, /\n+x+ retained final words/);
    }),
  );

  it.effect("retains the newest oversized import even when it has no whitespace", () =>
    Effect.gen(function* () {
      const service = yield* ContextHandoffService.ContextHandoffServiceV2;
      const handoff = yield* service.prepareLegacyImport({
        threadId: ThreadId.make("thread:legacy-context"),
        targetRunId: RunId.make("run:first-v2"),
        toProviderThreadId: ProviderThreadId.make("provider-thread:first-v2"),
        toProviderInstanceId: ProviderInstanceId.make("codex"),
        items: [
          importedItem({
            role: "assistant",
            id: "older",
            text: "older message",
            ordinal: 1,
          }),
          importedItem({
            role: "user",
            id: "long-single-token",
            text: `${"🧪".repeat(20_000)}LATEST_SINGLE_TOKEN`,
            ordinal: 2,
          }),
        ],
        createdAt: DateTime.makeUnsafe("2026-01-02T00:00:00.000Z"),
      });

      assert.include(
        handoff.history?.omittedItemIds ?? [],
        TurnItemId.make("turn-item:long-single-token"),
      );
      assert.isAtMost(handoff.summaryText.length, 32_000);
      assert.include(handoff.summaryText, "User:\n... ");
      assert.include(handoff.summaryText, "LATEST_SINGLE_TOKEN");
      assert.notInclude(handoff.summaryText, "\ufffd");
    }),
  );
});

it.layer(layerTest)("ContextHandoffService fork delta", (it) => {
  it.effect("names the question an ask_user card asked, beside the person's answer", () =>
    Effect.gen(function* () {
      const service = yield* ContextHandoffService.ContextHandoffServiceV2;
      const question = (id: string, text: string) => ({
        id,
        header: id,
        question: text,
        options: [],
        allowCustomAnswer: true,
      });
      const card = (id: string, questions: ReadonlyArray<ReturnType<typeof question>>) =>
        ({
          ...importedItem({ role: "assistant", id, text: "", ordinal: 2 }),
          type: "user_input_request",
          requestId: `ask-user:${id}`,
          responseMode: "message",
          questions,
        }) as unknown as OrchestrationV2TurnItem;
      const handoff = yield* service.prepareForkDelta({
        sourceThreadId: ThreadId.make("thread:fork"),
        targetThreadId: ThreadId.make("thread:legacy-context"),
        targetRunId: RunId.make("run:merge-back"),
        transferId: null,
        fromProviderThreadIds: [ProviderThreadId.make("provider-thread:fork")],
        toProviderThreadId: ProviderThreadId.make("provider-thread:target"),
        fromProviderInstanceId: ProviderInstanceId.make("codex"),
        toProviderInstanceId: ProviderInstanceId.make("codex"),
        coveredRunOrdinals: { from: 1, to: 1 },
        deltaItems: [
          card("layout", [
            question("q1", "Which header layout?"),
            question("q2", "Which pages change?"),
          ]),
          card("empty", []),
          importedItem({ role: "user", id: "answer", text: "Tall", ordinal: 3 }),
        ],
        createdAt: DateTime.makeUnsafe("2026-01-02T00:00:00.000Z"),
      });

      assert.include(
        handoff.summaryText,
        "- Assistant asked: Which header layout? / Which pages change?\n- User: Tall",
      );
      assert.notInclude(handoff.summaryText, "- Assistant asked: \n");
    }),
  );
});

it.effect(
  "orders completed work by execution and preserves the original and latest request under a tight budget",
  () =>
    Effect.gen(function* () {
      const service = yield* ContextHandoffService.ContextHandoffServiceV2;
      const runs = [314, 315].map((ordinal) => ({
        id: RunId.make("run:" + ordinal),
        ordinal,
        status: "completed",
        completedAt: DateTime.makeUnsafe(ordinal === 314 ? 500 : 400),
      }));
      const item = (i: number, role: "user" | "assistant", text: string) => ({
        ...importedItem({ id: role + i, ordinal: i + 1, text, role }),
        runId: runs[i]!.id,
        creationSource: "web" as const,
      });
      const handoff = yield* service.prepareProviderHandoff({
        threadId: ThreadId.make("thread:legacy-context"),
        targetRunId: RunId.make("run:316"),
        transferId: null,
        fromProviderThreadIds: [],
        toProviderThreadId: ProviderThreadId.make("provider-thread:target"),
        fromProviderInstanceId: ProviderInstanceId.make("codex"),
        toProviderInstanceId: ProviderInstanceId.make("claudeAgent"),
        coveredRunOrdinals: { from: 314, to: 315 },
        strategy: "full_thread_summary",
        runs: runs as never,
        items: [
          item(0, "user", "Keep receipts " + "x".repeat(90000)),
          item(0, "assistant", "Queued answer"),
          {
            ...item(0, "assistant", ""),
            type: "proposed_plan",
            id: TurnItemId.make("plan:later"),
            planId: PlanId.make("later"),
            streaming: false,
            markdown: "- [ ] Updated steps",
          },
          item(1, "user", "Do not merge"),
          item(1, "assistant", "Urgent answer"),
          {
            ...item(1, "assistant", ""),
            type: "proposed_plan",
            id: TurnItemId.make("plan:earlier"),
            planId: PlanId.make("earlier"),
            streaming: false,
            markdown: "- [ ] Old steps",
          },
        ],
        createdAt: DateTime.makeUnsafe(600),
      });
      const answers = handoff.history!.messages.filter((m) => m.kind === "assistant_message");
      assert.deepEqual(
        answers.map((m) => m.text),
        ["Urgent answer", "Queued answer"],
      );
      assert.include(handoff.history!.coverage, "Updated steps");
      assert.notInclude(handoff.history!.coverage, "Old steps");
      assert.include(handoff.history!.coverage, "Keep receipts");
      assert.include(handoff.history!.coverage, "Latest request · item turn-item:user1");
      assert.lengthOf(handoff.summaryText.split("Do not merge"), 2);
      assert.include(handoff.summaryText, "omitted 1 items");
      assert.isBelow(Buffer.byteLength(handoff.summaryText), 16000);
    }).pipe(Effect.provide(layerTest)),
);
