import { describe, expect, it } from "@effect/vitest";
import type { OrchestrationV2ThreadProjection } from "@specweave-studio/contracts";
import { RunId } from "@specweave-studio/contracts";
import * as Effect from "effect/Effect";

import * as HandoffLocalThread from "../fleet/handoffLocalThread.ts";
import { pendingPersonCardCount } from "./ProjectionStore.ts";

type Projection = Pick<OrchestrationV2ThreadProjection, "runs" | "turnItems">;
type Run = Projection["runs"][number];
type Item = Projection["turnItems"][number];

const live = RunId.make("run:live");
const ended = RunId.make("run:ended");
const runs = [
  { id: live, ordinal: 2, status: "running", startedAt: null, completedAt: null },
  { id: ended, ordinal: 1, status: "completed", startedAt: null, completedAt: null },
] as unknown as ReadonlyArray<Run>;

const access = (runId: RunId, answered = false) =>
  ({
    id: `access:${runId}:${answered}`,
    type: "access_request",
    runId,
    status: answered ? "completed" : "waiting",
    accessStatus: answered ? "allowed" : "pending",
  }) as unknown as Item;
const secret = (runId: RunId) =>
  ({
    id: `secret:${runId}`,
    type: "secret_request",
    runId,
    status: "waiting",
    secretStatus: "pending",
  }) as unknown as Item;

const count = (...turnItems: ReadonlyArray<Item>) => pendingPersonCardCount({ runs, turnItems });

describe("pendingPersonCardCount", () => {
  it("counts a waiting access or secret card on a live run", () => {
    expect(count(access(live))).toBe(1);
    expect(count(secret(live))).toBe(1);
    expect(count(access(live), secret(live))).toBe(2);
  });

  it("does not count an answered card or a card on an ended run", () => {
    expect(count(access(live, true))).toBe(0);
    expect(count(access(ended))).toBe(0);
    expect(count(secret(ended))).toBe(0);
  });
});

describe("handoffLocalThread read", () => {
  it.effect("counts a waiting card and reads only waiting cards", () =>
    Effect.gen(function* () {
      const filters: Array<unknown> = [];
      const threads = {
        getThreadShell: () =>
          Effect.succeed({ id: "thread:back", projectId: "p", deletedAt: null }),
        getThreadRecords: (_id: unknown, _fields: unknown, filter: unknown) => {
          filters.push(filter);
          return Effect.succeed({
            thread: { execution: null, movedTo: null },
            runs,
            messages: [],
            runtimeRequests: [],
            turnItems: [access(live)],
          });
        },
        waitForThread: () => Effect.die("unused"),
      } as unknown as Parameters<typeof HandoffLocalThread.make>[0];
      const read = (yield* HandoffLocalThread.make(threads).call({
        tool: "studio_thread_read",
        arguments: { threadId: "thread:back" },
      })) as { readonly thread: { readonly pendingRequestCount: number } };
      expect(read.thread.pendingRequestCount).toBe(1);
      expect(filters[0]).toMatchObject({
        turnItemTypes: ["secret_request", "access_request"],
        turnItemStatuses: ["waiting"],
      });
    }),
  );
});
