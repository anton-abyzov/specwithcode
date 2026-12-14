import { ThreadId, type OrchestrationThreadShell } from "@specweave-studio/contracts";
import * as Deferred from "effect/Deferred";
import * as Effect from "effect/Effect";
import * as Fiber from "effect/Fiber";
import { describe, expect, it } from "vite-plus/test";

import { loadCoalescedThreadShell, shellResumeSequence } from "./ws.ts";

describe("shellResumeSequence", () => {
  it("gives a client that holds nothing the snapshot", () => {
    expect(shellResumeSequence(undefined)).toBeUndefined();
    expect(shellResumeSequence(0)).toBeUndefined();
    expect(shellResumeSequence(-1)).toBeUndefined();
  });

  it("resumes a client that already holds a snapshot", () => {
    expect(shellResumeSequence(1)).toBe(1);
    expect(shellResumeSequence(4_200)).toBe(4_200);
  });
});

describe("loadCoalescedThreadShell", () => {
  it("coalesces concurrent subscriber reads for the same (threadId, sequence) into one query", async () => {
    await Effect.runPromise(
      Effect.gen(function* () {
        const started = yield* Deferred.make<void>();
        const release = yield* Deferred.make<void>();
        let calls = 0;
        const fakeShell = { id: ThreadId.make("thread-1") } as unknown as OrchestrationThreadShell;
        const threadManagement = {
          getThreadShell: (_threadId: ThreadId) =>
            Effect.gen(function* () {
              calls += 1;
              yield* Deferred.succeed(started, undefined);
              yield* Deferred.await(release);
              return fakeShell;
            }),
        };

        const tid = ThreadId.make("thread-1");
        const fibers = yield* Effect.all(
          Array.from({ length: 8 }, () =>
            Effect.forkChild(loadCoalescedThreadShell(threadManagement, tid, 42)),
          ),
        );
        yield* Deferred.await(started);
        yield* Effect.yieldNow;
        yield* Deferred.succeed(release, undefined);

        const results = yield* Effect.all(fibers.map(Fiber.join));
        expect(calls).toBe(1);
        expect(results).toHaveLength(8);
        for (const result of results) {
          expect(result).toBe(fakeShell);
        }

        // No post-completion staleness: a subsequent read issues a fresh query.
        const second = yield* loadCoalescedThreadShell(threadManagement, tid, 42);
        expect(second).toBe(fakeShell);
        expect(calls).toBe(2);
      }),
    );
  });

  it("never shares an older sequence read with a newer sequence event", async () => {
    await Effect.runPromise(
      Effect.gen(function* () {
        const started10 = yield* Deferred.make<void>();
        const release10 = yield* Deferred.make<void>();
        let calls = 0;
        const threadManagement = {
          getThreadShell: (_threadId: ThreadId) =>
            Effect.gen(function* () {
              const callNumber = ++calls;
              if (callNumber === 1) {
                yield* Deferred.succeed(started10, undefined);
                yield* Deferred.await(release10);
              }
              return {
                id: ThreadId.make(`rev-${callNumber}`),
              } as unknown as OrchestrationThreadShell;
            }),
        };

        const tid = ThreadId.make("thread-1");
        const fiber10 = yield* Effect.forkChild(
          loadCoalescedThreadShell(threadManagement, tid, 10),
        );
        yield* Deferred.await(started10);
        // Sequence 11 arrives while sequence 10 is in flight; it must run its own fresh read.
        const shell11 = yield* loadCoalescedThreadShell(threadManagement, tid, 11);
        yield* Deferred.succeed(release10, undefined);
        const shell10 = yield* Fiber.join(fiber10);

        expect(calls).toBe(2);
        expect(shell10?.id).toBe("rev-1");
        expect(shell11?.id).toBe("rev-2");
      }),
    );
  });

  it("recovers follower reads cleanly when the leader fiber is interrupted", async () => {
    await Effect.runPromise(
      Effect.gen(function* () {
        const leaderStarted = yield* Deferred.make<void>();
        const neverFinishes = yield* Deferred.make<void>();
        let calls = 0;
        const fakeShell = { id: ThreadId.make("recovered") } as unknown as OrchestrationThreadShell;
        const threadManagement = {
          getThreadShell: (_threadId: ThreadId) =>
            Effect.gen(function* () {
              const callNumber = ++calls;
              if (callNumber === 1) {
                yield* Deferred.succeed(leaderStarted, undefined);
                yield* Deferred.await(neverFinishes);
              }
              return fakeShell;
            }),
        };

        const tid = ThreadId.make("thread-1");
        const leader = yield* Effect.forkChild(loadCoalescedThreadShell(threadManagement, tid, 99));
        yield* Deferred.await(leaderStarted);
        const follower = yield* Effect.forkChild(
          loadCoalescedThreadShell(threadManagement, tid, 99),
        );
        yield* Effect.yieldNow;
        yield* Fiber.interrupt(leader);

        const followerResult = yield* Fiber.join(follower);
        expect(followerResult).toBe(fakeShell);
        expect(calls).toBe(2);
      }),
    );
  });
});
