import {
  ProviderDriverKind,
  type OrchestrationV2ExecutionNode,
  type OrchestrationV2TurnItem,
} from "@specweave-studio/contracts";
import type * as DateTime from "effect/DateTime";

import type { ProviderAdapterV2Event } from "../ProviderAdapter.ts";

const CODEX_DRIVER = ProviderDriverKind.make("codex");
const MAX_OPEN_TURN_PLANS = 1_000;

interface OpenTurnPlan {
  readonly node: OrchestrationV2ExecutionNode;
  readonly turnItem: OrchestrationV2TurnItem;
}

/**
 * Codex reports a turn's to-do list only as updates and never closes it, so
 * its node and item would read as running after the turn ends. This keeps
 * each turn's latest list until the turn ends, and closes it when the turn
 * completed. A turn that failed or was interrupted is left to the leaked
 * node sweep, which maps the run's outcome.
 */
export class CodexTurnPlans {
  private readonly open = new Map<string, OpenTurnPlan>();

  remember(nativeTurnId: string, plan: OpenTurnPlan): void {
    this.open.delete(nativeTurnId);
    this.open.set(nativeTurnId, plan);
    if (this.open.size > MAX_OPEN_TURN_PLANS) {
      this.open.delete(this.open.keys().next().value!);
    }
  }

  /** The events that close the turn's list, and forget it either way. */
  close(input: {
    readonly nativeTurnId: string;
    readonly status: string;
    readonly completedAt: DateTime.Utc;
  }): ReadonlyArray<ProviderAdapterV2Event> {
    const plan = this.open.get(input.nativeTurnId);
    this.open.delete(input.nativeTurnId);
    if (plan === undefined || input.status !== "completed") return [];
    const closed = { status: "completed" as const, completedAt: input.completedAt };
    return [
      { type: "node.updated", driver: CODEX_DRIVER, node: { ...plan.node, ...closed } },
      {
        type: "turn_item.updated",
        driver: CODEX_DRIVER,
        turnItem: { ...plan.turnItem, ...closed, updatedAt: input.completedAt },
      },
    ];
  }
}
