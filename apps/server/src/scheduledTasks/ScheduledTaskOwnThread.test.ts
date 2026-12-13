import {
  type CardAnswerProvenance,
  CommandId,
  type OrchestrationV2ServerCommand,
  ProjectId,
  ScheduledTaskId,
  ThreadId,
} from "@specweave-studio/contracts";
import { describe, expect, it } from "@effect/vitest";
import * as Effect from "effect/Effect";

import { asOwnThreadRoutine, syncOwnThreadMode } from "./ScheduledTaskOwnThread.ts";

const projectId = ProjectId.make("project-a");
const routine = (threadId: string | null, ownThread?: boolean) => ({
  projectId,
  threadId: threadId === null ? null : ThreadId.make(threadId),
  ...(ownThread === undefined ? {} : { ownThread }),
});

describe("asOwnThreadRoutine", () => {
  it("gives a routine with no thread one of its own", () => {
    expect(asOwnThreadRoutine(routine(null), null)).toEqual(routine(null, true));
  });

  it("takes a routine off the coordinator, by default id or the project's own", () => {
    expect(asOwnThreadRoutine(routine("project-coordinator:project-a"), null)).toEqual(
      routine(null, true),
    );
    const handedOff = { id: projectId, workspaceSettings: { coordinatorThreadId: "thread-lead" } };
    expect(asOwnThreadRoutine(routine("thread-lead"), handedOff)).toEqual(routine(null, true));
  });

  it("keeps a worker thread someone bound, and an own thread already started", () => {
    expect(asOwnThreadRoutine(routine("thread-worker"), null)).toEqual(routine("thread-worker"));
    expect(asOwnThreadRoutine(routine("thread-own", true), null)).toEqual(
      routine("thread-own", true),
    );
  });
});

describe("syncOwnThreadMode (1550 AC-10)", () => {
  const threadId = ThreadId.make("thread-own");
  const person: CardAnswerProvenance = { presence: "person", route: "own-app" };
  const sync = (runtimeMode: "full-access" | "auto", threadMode: string) =>
    Effect.gen(function* () {
      const dispatched: Array<OrchestrationV2ServerCommand> = [];
      let read = 0;
      yield* syncOwnThreadMode({
        task: { id: ScheduledTaskId.make("routine"), ownThread: true, threadId, runtimeMode },
        threadId,
        commandId: CommandId.make("scheduled-task:routine:run"),
        raisedBy: Effect.sync(() => {
          read++;
          return person;
        }),
        threads: {
          getThreadShell: () => Effect.succeed({ runtimeMode: threadMode } as never),
          dispatch: (command) =>
            Effect.sync(() => {
              dispatched.push(command);
              return {} as never;
            }),
        },
      });
      return { dispatched, read };
    });

  it.effect("records who raised the thread to Full access", () =>
    Effect.gen(function* () {
      const { dispatched } = yield* sync("full-access", "approval-required");
      expect(dispatched).toMatchObject([
        { type: "thread.runtime-mode.set", runtimeMode: "full-access", raisedBy: person },
      ]);
    }),
  );

  it.effect("lowers without asking who", () =>
    Effect.gen(function* () {
      const { dispatched, read } = yield* sync("auto", "full-access");
      expect(read).toBe(0);
      expect(dispatched).toHaveLength(1);
      expect(dispatched[0]).not.toHaveProperty("raisedBy");
    }),
  );

  it.effect("changes nothing when the thread is already in the routine's mode", () =>
    Effect.gen(function* () {
      expect((yield* sync("full-access", "full-access")).dispatched).toEqual([]);
    }),
  );
});
