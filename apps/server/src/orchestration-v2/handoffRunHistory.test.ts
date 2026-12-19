import { expect, it } from "vite-plus/test";
import { RunId, type OrchestrationV2Run } from "@specweave-studio/contracts";
import * as DateTime from "effect/DateTime";
import { executedHistory, historyRange, historyAfter } from "./handoffRunHistory.ts";

function run(ordinal: number, status: OrchestrationV2Run["status"], end: number) {
  return {
    id: RunId.make("run:" + ordinal),
    ordinal,
    status,
    requestedAt: DateTime.makeUnsafe(ordinal),
    completedAt: DateTime.makeUnsafe(end),
  } as OrchestrationV2Run;
}

it("includes 315 when queued 314 starts, excluding the current, queued and rolled-back work", () => {
  const runs = [
    run(313, "failed", 400),
    run(314, "running", 420),
    run(315, "completed", 410),
    run(316, "queued", 401),
    run(317, "rolled_back", 405),
  ];
  const history = executedHistory(runs, runs[1]!.id);
  expect(history.map((r) => r.ordinal)).toEqual([313, 315]);
  expect(historyRange(history)).toEqual({ from: 313, to: 315 });
});
it("takes a delta after the last delivery by finish time even when the next run has a lower ordinal", () => {
  const runs = [
    run(313, "completed", 350),
    run(314, "completed", 400),
    run(315, "interrupted", 380),
  ];
  const history = executedHistory(runs);
  expect(historyAfter(history, runs[2]).map((r) => r.ordinal)).toEqual([314]);
  expect(historyRange(history.slice(1))).toEqual({ from: 314, to: 315 });
});
