import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
import { describe, expect, it } from "@effect/vitest";
import type {
  OrchestrationV2DomainEvent,
  OrchestrationV2ThreadProjection,
} from "@specweave-studio/contracts";
import {
  OrchestrationV2Command,
  OrchestrationV2RunStatus,
  RunId,
} from "@specweave-studio/contracts";
import {
  DeferredResolutionActivation,
  deferredResolutionBlocked,
  invalidatesDeferredResolution,
  requestCardRunEnded,
} from "./DeferredThreadResolution.ts";
import { isTerminalRunStatus } from "./ThreadManagementService.ts";

const runId = RunId.make("run:closing");
const base = () =>
  ({
    thread: { deletedAt: null, archivedAt: null, settledOverride: null, movedTo: null },
    runs: [{ id: runId, ordinal: 1, status: "completed" }],
    runtimeRequests: [],
    subagents: [],
    providerThreads: [],
    turnItems: [],
  }) as unknown as OrchestrationV2ThreadProjection;

describe("deferred resolution guards", () => {
  it("defaults activation off without any runtime or environment switch", () => {
    expect(Effect.runSync(DeferredResolutionActivation)).toBe(false);
  });
  it("keeps deferred lifecycle commands off the public wire", () => {
    const decode = Schema.decodeUnknownExit(OrchestrationV2Command);
    for (const type of [
      "thread.deferred-resolution.request",
      "thread.deferred-resolution.finish",
    ]) {
      expect(
        decode({ type, commandId: "command:external", threadId: "thread:external", runId })._tag,
      ).toBe("Failure");
    }
    const explicit = Schema.decodeUnknownSync(OrchestrationV2Command)({
      type: "thread.settle",
      commandId: "command:external",
      threadId: "thread:external",
      afterRunId: runId,
    });
    expect(explicit).not.toHaveProperty("afterRunId");
  });
  it("refuses a revoked exact run and explicit user reopen", () => {
    const projection = base();
    expect(
      deferredResolutionBlocked(
        {
          ...projection,
          thread: { ...projection.thread, deferredResolution: { runId, revoked: true } },
        },
        runId,
      ),
    ).toBe(true);
    expect(
      deferredResolutionBlocked(
        { ...projection, thread: { ...projection.thread, settledOverride: "active" } },
        runId,
      ),
    ).toBe(true);
  });
  it("accepts only an existing exact run with no pending work", () => {
    expect(deferredResolutionBlocked(base(), runId)).toBe(false);
    expect(deferredResolutionBlocked(base(), RunId.make("run:unknown"))).toBe(true);
  });
  it("keeps a turn with an active pull request watch available for its follow-up", () => {
    const projection = base();
    const withWatch = {
      ...projection,
      thread: {
        ...projection.thread,
        pullRequests: [{ source: "manual", watch: { startedAt: "2026-12-01T00:00:00Z" } }],
      },
    } as unknown as OrchestrationV2ThreadProjection;
    expect(deferredResolutionBlocked(withWatch, runId)).toBe(true);
  });
  for (const kind of ["user_input", "approval", "secret"] as const) {
    it(`refuses a pending ${kind} request`, () => {
      const projection = {
        ...base(),
        runtimeRequests: [{ kind, status: "pending" }],
      } as unknown as OrchestrationV2ThreadProjection;
      expect(deferredResolutionBlocked(projection, runId)).toBe(true);
    });
  }
  for (const status of ["idle", "pending", "running", "waiting"]) {
    it(`refuses ${status} child work`, () => {
      expect(
        deferredResolutionBlocked(
          { ...base(), subagents: [{ status }] } as unknown as OrchestrationV2ThreadProjection,
          runId,
        ),
      ).toBe(true);
    });
  }
  it("refuses a pending secret card", () => {
    expect(
      deferredResolutionBlocked(
        {
          ...base(),
          turnItems: [{ type: "secret_request", secretStatus: "pending" }],
        } as unknown as OrchestrationV2ThreadProjection,
        runId,
      ),
    ).toBe(true);
  });
  it("does not wait on a secret or access card whose run has ended", () => {
    const earlier = RunId.make("run:earlier");
    const projection = {
      ...base(),
      runs: [{ id: earlier, ordinal: 0, status: "interrupted" }, ...base().runs],
      turnItems: [
        { type: "access_request", accessStatus: "pending", runId },
        { type: "secret_request", secretStatus: "pending", runId: earlier },
      ],
    } as unknown as OrchestrationV2ThreadProjection;
    expect(deferredResolutionBlocked(projection, runId)).toBe(false);
  });
  it("still waits on a card whose run is live or unknown", () => {
    const live = {
      ...base(),
      runs: [{ id: runId, ordinal: 1, status: "waiting" }],
    } as unknown as OrchestrationV2ThreadProjection;
    expect(deferredResolutionBlocked(live, runId)).toBe(false);
    for (const card of [
      { type: "access_request", accessStatus: "pending", runId },
      { type: "secret_request", secretStatus: "pending", runId: RunId.make("run:unknown") },
      { type: "access_request", accessStatus: "pending", runId: null },
    ]) {
      const candidate = {
        ...live,
        turnItems: [card],
      } as unknown as OrchestrationV2ThreadProjection;
      expect(deferredResolutionBlocked(candidate, runId), JSON.stringify(card)).toBe(true);
    }
  });
  it("names a request card on an ended run, so archive does not wait on it", () => {
    const runs = [
      { id: runId, status: "completed" },
      { id: RunId.make("run:live"), status: "running" },
    ] as unknown as OrchestrationV2ThreadProjection["runs"];
    const card = (type: string, run: string | null) =>
      ({ type, runId: run }) as unknown as OrchestrationV2ThreadProjection["turnItems"][number];
    expect(requestCardRunEnded(card("access_request", runId), runs)).toBe(true);
    expect(requestCardRunEnded(card("secret_request", runId), runs)).toBe(true);
    expect(requestCardRunEnded(card("access_request", "run:live"), runs)).toBe(false);
    expect(requestCardRunEnded(card("access_request", "run:gone"), runs)).toBe(false);
    expect(requestCardRunEnded(card("access_request", null), runs)).toBe(false);
    expect(requestCardRunEnded(card("user_input_request", runId), runs)).toBe(false);
    // The local set is kept, not imported, to avoid a cycle; it must match.
    for (const status of OrchestrationV2RunStatus.literals) {
      const run = [{ id: runId, status }] as unknown as OrchestrationV2ThreadProjection["runs"];
      expect(requestCardRunEnded(card("access_request", runId), run), status).toBe(
        isTerminalRunStatus(status),
      );
    }
  });
  it("refuses undelivered child results and provider background work", () => {
    expect(
      deferredResolutionBlocked(
        {
          ...base(),
          subagents: [{ status: "completed", completionDelivery: { state: "pending" } }],
        } as unknown as OrchestrationV2ThreadProjection,
        runId,
      ),
    ).toBe(true);
    expect(
      deferredResolutionBlocked(
        {
          ...base(),
          providerThreads: [{ pendingBackgroundTasks: [{ kind: "subagent" }] }],
        } as unknown as OrchestrationV2ThreadProjection,
        runId,
      ),
    ).toBe(true);
  });
  it("refuses a newer run even after that run was cancelled", () => {
    const projection = base();
    expect(
      deferredResolutionBlocked(
        {
          ...projection,
          runs: [
            ...projection.runs,
            { id: RunId.make("run:new"), ordinal: 2, status: "cancelled" },
          ],
        } as OrchestrationV2ThreadProjection,
        runId,
      ),
    ).toBe(true);
  });
  for (const type of [
    "message.updated",
    "runtime-request.updated",
    "subagent.updated",
    "thread.unsettled",
    "thread.pinned",
    "thread.auto-settle-set",
  ]) {
    it(`invalidates on ${type}`, () => {
      const event = {
        type,
        payload: { role: "user", status: "pending" },
      } as unknown as OrchestrationV2DomainEvent;
      expect(invalidatesDeferredResolution(event, runId)).toBe(true);
    });
  }
  it("refuses a pinned, auto-settle-disabled, moved or access-card-waiting thread", () => {
    const projection = base();
    const blocked = [
      { thread: { ...projection.thread, pinnedAt: "2026-12-01T00:00:00Z" } },
      { thread: { ...projection.thread, autoSettleDisabledAt: "2026-12-01T00:00:00Z" } },
      { thread: { ...projection.thread, movedTo: { threadId: "thread:elsewhere" } } },
      { turnItems: [{ type: "access_request", accessStatus: "pending" }] },
    ];
    for (const patch of blocked) {
      const candidate = { ...projection, ...patch } as unknown as OrchestrationV2ThreadProjection;
      expect(deferredResolutionBlocked(candidate, runId)).toBe(true);
    }
    const answered = {
      ...projection,
      turnItems: [{ type: "access_request", accessStatus: "granted" }],
    } as unknown as OrchestrationV2ThreadProjection;
    expect(deferredResolutionBlocked(answered, runId)).toBe(false);
  });
  it("invalidates on other runs, failed or cancelled runs, interrupts and background work", () => {
    const cases: Array<[string, Record<string, unknown>, boolean]> = [
      ["run.created", { id: "run:other" }, true],
      ["run.created", { id: runId }, false],
      ["run.updated", { id: runId, status: "failed" }, true],
      ["run.updated", { id: runId, status: "cancelled" }, true],
      ["run.updated", { id: runId, status: "completed" }, false],
      ["run.updated", { id: "run:other", status: "failed" }, false],
      ["turn-item.updated", { type: "run_interrupt_request" }, true],
      ["turn-item.updated", { type: "access_request", accessStatus: "pending" }, true],
      ["provider-thread.updated", { pendingBackgroundTasks: [{ kind: "subagent" }] }, true],
      ["provider-thread.updated", { pendingBackgroundTasks: [] }, false],
    ];
    for (const [type, payload, expected] of cases) {
      const event = { type, payload } as unknown as OrchestrationV2DomainEvent;
      expect(
        invalidatesDeferredResolution(event, runId),
        `${type} ${JSON.stringify(payload)}`,
      ).toBe(expected);
    }
  });
  it("does not invalidate final assistant output", () => {
    expect(
      invalidatesDeferredResolution(
        {
          type: "message.updated",
          payload: { role: "assistant" },
        } as unknown as OrchestrationV2DomainEvent,
        runId,
      ),
    ).toBe(false);
  });
});
