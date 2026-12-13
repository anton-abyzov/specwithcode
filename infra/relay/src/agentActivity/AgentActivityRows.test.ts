import type { RelayAgentActivityState } from "@specweave-studio/contracts/relay";
import { describe, expect, it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";

import * as RelayDb from "../db.ts";
import * as AgentActivityRows from "./AgentActivityRows.ts";

const state: RelayAgentActivityState = {
  environmentId: "env-1" as RelayAgentActivityState["environmentId"],
  threadId: "thread-1" as RelayAgentActivityState["threadId"],
  projectTitle: "Project",
  threadTitle: "Thread",
  modelTitle: "gpt-5.4",
  phase: "running",
  headline: "Running",
  updatedAt: "2026-06-20T00:00:00.000Z",
  deepLink: "/threads/env-1/thread-1",
};

describe("AgentActivityRows", () => {
  it.effect("validates database JSON objects and ignores invalid activity rows", () => {
    const queryRows = [
      { stateJson: null },
      { stateJson: JSON.stringify(state) },
      { stateJson: { ...state, phase: "invalid" } },
      { stateJson: { ...state, unrelated: "ignored" } },
    ];
    const db = {
      select: () => ({
        from: () => ({
          innerJoin: () => ({
            where: () => ({
              orderBy: () => Effect.succeed(queryRows),
            }),
          }),
        }),
      }),
    } as unknown as RelayDb.RelayDb["Service"];

    return Effect.gen(function* () {
      const rows = yield* AgentActivityRows.AgentActivityRows;
      expect(yield* rows.listForUser({ userId: "user-2" })).toEqual([state]);
      expect(
        yield* rows.getForUserThread({
          userId: "user-2",
          environmentId: "env-1",
          threadId: "thread-1",
        }),
      ).toEqual(state);
    }).pipe(
      Effect.provide(
        AgentActivityRows.layer.pipe(Layer.provide(Layer.succeed(RelayDb.RelayDb, db))),
      ),
    );
  });
});
