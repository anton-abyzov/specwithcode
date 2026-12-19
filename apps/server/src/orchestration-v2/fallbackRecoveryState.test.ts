import { it, expect } from "vite-plus/test";
import { stringifyJson } from "../json.ts";
import { restoreRecovery } from "./fallbackRecoveryState.ts";

it("keeps a refusal and retry backoff after the substitute finished, pruning expired entries", () => {
  const now = 60_000;
  const state = stringifyJson({
    held: [
      ["codex", { until: 70_000, stoppedAt: 25_000 }],
      ["expired", { until: now, stoppedAt: 0 }],
    ],
    recoveredAt: [["cleared", 150]],
    unreported: [["copilot", 70_000]],
    since: [["copilot", 15_000]],
    unopenable: [],
    retries: [["t:r", { next: 5, failures: 5, lastFailureAt: 55_000 }]],
  });
  const restarted = restoreRecovery(state, now);
  expect([...restarted.held.keys()]).toEqual(["codex"]);
  expect(restarted.recoveredAt.get("cleared")).toBe(150);
  expect(restarted.retries.get("t:r")?.failures).toBe(5);
  expect(restarted.unreported.get("copilot")).toBe(70_000);
  expect(restoreRecovery(state, now + 86_400_000).retries.size).toBe(0);
  expect(restoreRecovery("truncated", now).held.size).toBe(0);
});
