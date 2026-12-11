import { assert, describe, it } from "@effect/vitest";
import {
  NodeId,
  type OrchestrationV2ExecutionNode,
  type OrchestrationV2TurnItem,
} from "@specweave-studio/contracts";
import * as DateTime from "effect/DateTime";

import { CodexTurnPlans } from "./codexTurnPlans.ts";

const ended = DateTime.makeUnsafe("2026-12-10T20:00:00.000Z");
const plan = {
  node: { id: NodeId.make("node:plan"), status: "running", completedAt: null },
  turnItem: { status: "running", completedAt: null, updatedAt: ended },
} as unknown as { node: OrchestrationV2ExecutionNode; turnItem: OrchestrationV2TurnItem };

describe("CodexTurnPlans", () => {
  it("closes the turn's list when the turn completed", () => {
    const plans = new CodexTurnPlans();
    plans.remember("turn-1", plan);
    const events = plans.close({ nativeTurnId: "turn-1", status: "completed", completedAt: ended });
    assert.deepEqual(
      events.map((event) => [
        event.type,
        event.type === "node.updated"
          ? event.node.status
          : event.type === "turn_item.updated"
            ? event.turnItem.status
            : null,
      ]),
      [
        ["node.updated", "completed"],
        ["turn_item.updated", "completed"],
      ],
    );
    // Closed once: a second end of the same turn writes nothing.
    assert.lengthOf(
      plans.close({ nativeTurnId: "turn-1", status: "completed", completedAt: ended }),
      0,
    );
  });

  it("leaves a failed or interrupted turn's list to the sweep and forgets it", () => {
    const plans = new CodexTurnPlans();
    plans.remember("turn-2", plan);
    assert.lengthOf(
      plans.close({ nativeTurnId: "turn-2", status: "interrupted", completedAt: ended }),
      0,
    );
    assert.lengthOf(
      plans.close({ nativeTurnId: "turn-2", status: "completed", completedAt: ended }),
      0,
    );
  });

  it("keeps at most a thousand turns", () => {
    const plans = new CodexTurnPlans();
    for (let index = 0; index <= 1_000; index += 1) plans.remember(`turn-${index}`, plan);
    assert.lengthOf(
      plans.close({ nativeTurnId: "turn-0", status: "completed", completedAt: ended }),
      0,
    );
    assert.lengthOf(
      plans.close({ nativeTurnId: "turn-1000", status: "completed", completedAt: ended }),
      2,
    );
  });
});
