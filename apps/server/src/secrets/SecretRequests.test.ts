import * as NodeCrypto from "@effect/platform-node/NodeCrypto";
import * as NodeServices from "@effect/platform-node/NodeServices";
import { assert, it } from "@effect/vitest";
import {
  type CardAnswerProvenance,
  ProjectId,
  type OrchestrationV2ServerCommand,
  ThreadId,
  TurnItemId,
} from "@specweave-studio/contracts";
import * as Clock from "effect/Clock";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Metric from "effect/Metric";
import * as TestClock from "effect/testing/TestClock";
import * as Tracer from "effect/Tracer";
import * as Option from "effect/Option";
import * as PlatformError from "effect/PlatformError";

import * as ServerSecretStore from "../auth/ServerSecretStore.ts";
import * as ServerConfig from "../config.ts";
import * as ServerEnvironment from "../environment/ServerEnvironment.ts";
import * as ThreadManagementService from "../orchestration-v2/ThreadManagementService.ts";
import * as SecretRequests from "./SecretRequests.ts";

const threadId = ThreadId.make("thread-orchestrator");
const turnItemId = TurnItemId.make("turn-item:secret-request:1");
const projectId = ProjectId.make("project-1");
/** This machine's own app: the person (1550). */
const person: CardAnswerProvenance = { presence: "person", route: "own-app" };
/** Another machine's management key: code. */
const managementKey: CardAnswerProvenance = {
  presence: "code",
  route: "management-key",
  machineId: "environment-a",
  machineLabel: "Machine A",
};
const fullAccess: CardAnswerProvenance = { presence: "system", route: "server" };

/** Runs `body` against the service with an in-memory store and a thread holding one request. */
const withService = <A, E>(
  body: (input: {
    readonly service: SecretRequests.SecretRequests["Service"];
    readonly stored: Map<string, Uint8Array>;
    readonly dispatched: Array<OrchestrationV2ServerCommand>;
  }) => Effect.Effect<A, E>,
  options: {
    readonly threadId?: ThreadId;
    readonly runStatus?: string;
    readonly removeFails?: boolean;
    /** The agent's wait closes the card just before the answer's record lands. */
    readonly closedFirst?: boolean;
    /** How many record dispatches fail before one succeeds. */
    readonly failedRecords?: number;
  } = {},
) =>
  Effect.gen(function* () {
    const stored = new Map<string, Uint8Array>();
    const dispatched: Array<OrchestrationV2ServerCommand> = [];
    let secretStatus = "pending";
    let failedRecords = options.failedRecords ?? 0;
    const requestThreadId = options.threadId ?? threadId;
    const layerDependencies = Layer.mergeAll(
      NodeCrypto.layer,
      NodeServices.layer,
      Layer.succeed(
        ServerSecretStore.ServerSecretStore,
        ServerSecretStore.ServerSecretStore.of({
          // Yields like a real file read, so concurrent callers can interleave.
          get: (name) => Effect.yieldNow.pipe(Effect.as(Option.fromNullishOr(stored.get(name)))),
          set: (name, value) => Effect.sync(() => void stored.set(name, value)),
          create: (name, value) =>
            stored.has(name)
              ? Effect.fail(
                  new ServerSecretStore.SecretStorePersistError({
                    resource: name,
                    cause: new PlatformError.PlatformError(
                      new PlatformError.SystemError({
                        _tag: "AlreadyExists",
                        module: "FileSystem",
                        method: "open",
                      }),
                    ),
                  } as never),
                )
              : Effect.sync(() => void stored.set(name, value)),
          getOrCreateRandom: (name, bytes) =>
            Effect.sync(() => {
              const existing = stored.get(name);
              if (existing) return existing;
              const value = new Uint8Array(bytes).fill(7);
              stored.set(name, value);
              return value;
            }),
          remove: (name) =>
            options.removeFails
              ? Effect.fail(
                  new ServerSecretStore.SecretStorePersistError({
                    resource: name,
                    cause: new Error("read-only"),
                  }),
                )
              : Effect.sync(() => void stored.delete(name)),
        }),
      ),
      Layer.mock(ThreadManagementService.ThreadManagementService)({
        getThreadRecords: () =>
          Effect.succeed({
            thread: { projectId },
            runs: [{ id: "run-1", status: options.runStatus ?? "running" }],
            turnItems: [
              {
                id: turnItemId,
                threadId: requestThreadId,
                runId: "run-1",
                nodeId: "node-root",
                type: "secret_request",
                label: "GitHub token",
                reason: "Used as GH_TOKEN.",
                secretStatus,
              },
            ],
          } as never),
        dispatch: (command) => {
          if (command.type === "secret_request.record" && failedRecords > 0) {
            failedRecords -= 1;
            return Effect.fail(new Error("orchestrator unavailable") as never);
          }
          return Effect.sync(() => {
            dispatched.push(command);
            // Like the orchestrator, a card that is no longer pending keeps its answer.
            if (options.closedFirst && command.type === "secret_request.record") {
              secretStatus = "cancelled";
            } else if (command.type === "secret_request.record" && secretStatus === "pending") {
              secretStatus = command.secretStatus;
            }
            return {} as never;
          });
        },
      }),
    );
    return yield* Effect.gen(function* () {
      const service = yield* SecretRequests.SecretRequests;
      return yield* body({ service, stored, dispatched });
    }).pipe(Effect.provide(SecretRequests.layer.pipe(Layer.provide(layerDependencies))));
  });

/** The secret values in the store, leaving out the server's own salt. */
const valuesOf = (stored: Map<string, Uint8Array>) =>
  Array.from(stored.entries())
    .filter(([name]) => name !== "secret-request-salt")
    .map(([, bytes]) => new TextDecoder().decode(bytes));

it.effect("a saved answer becomes a one-use ref, and the thread only learns it was saved", () =>
  withService(({ service, stored, dispatched }) =>
    Effect.gen(function* () {
      yield* service.answer(
        {
          threadId,
          turnItemId,
          answer: { type: "save", secret: "ghp_secret" },
        },
        person,
      );
      assert.equal(dispatched.length, 1);
      assert.include(dispatched[0] as object, {
        type: "secret_request.record",
        secretStatus: "saved",
      });
      assert.notInclude(Object.values(dispatched[0] as object).map(String), "ghp_secret");

      const ref = Option.getOrThrow(yield* service.savedRef({ threadId, turnItemId }));
      assert.equal(yield* service.consume({ ref, projectId }), "ghp_secret");
      // Used once: the value is gone from the store and the ref fails.
      assert.isFalse(valuesOf(stored).some((value) => value.includes("ghp_secret")));
      const again = yield* service.consume({ ref, projectId }).pipe(Effect.flip);
      assert.include(again.message, "already used");
    }),
  ),
);

it.effect("two concurrent uses of one ref hand the value out once", () =>
  withService(({ service }) =>
    Effect.gen(function* () {
      yield* service.answer(
        {
          threadId,
          turnItemId,
          answer: { type: "save", secret: "ghp_secret" },
        },
        person,
      );
      const ref = Option.getOrThrow(yield* service.savedRef({ threadId, turnItemId }));
      const results = yield* Effect.all(
        [service.consume({ ref, projectId }), service.consume({ ref, projectId })].map(
          Effect.result,
        ),
        { concurrency: "unbounded" },
      );
      assert.deepEqual(results.map((result) => result._tag).toSorted(), ["Failure", "Success"]);
    }),
  ),
);

it.effect("a save that loses to the card closing deletes the value and says so", () =>
  withService(
    ({ service, stored }) =>
      Effect.gen(function* () {
        const error = yield* service
          .answer({ threadId, turnItemId, answer: { type: "save", secret: "ghp_secret" } }, person)
          .pipe(Effect.flip);
        assert.equal(error.reason, "agent_stopped");
        assert.isFalse(valuesOf(stored).some((value) => value.includes("ghp_secret")));
      }),
    { closedFirst: true },
  ),
);

it.effect("a save whose record failed can be saved again", () =>
  withService(
    ({ service }) =>
      Effect.gen(function* () {
        const failed = yield* service
          .answer({ threadId, turnItemId, answer: { type: "save", secret: "ghp_secret" } }, person)
          .pipe(Effect.flip);
        assert.equal(failed.reason, "record_failed");
        yield* service.answer(
          {
            threadId,
            turnItemId,
            answer: { type: "save", secret: "ghp_secret" },
          },
          person,
        );
        const ref = Option.getOrThrow(yield* service.savedRef({ threadId, turnItemId }));
        assert.equal(yield* service.consume({ ref, projectId }), "ghp_secret");
      }),
    { failedRecords: 1 },
  ),
);

it.effect("a save whose record and cleanup both failed is finished by saving again", () =>
  withService(
    ({ service }) =>
      Effect.gen(function* () {
        yield* service
          .answer({ threadId, turnItemId, answer: { type: "save", secret: "ghp_secret" } }, person)
          .pipe(Effect.flip);
        yield* service.answer(
          {
            threadId,
            turnItemId,
            answer: { type: "save", secret: "ghp_secret" },
          },
          person,
        );
        assert.isTrue(Option.isSome(yield* service.savedRef({ threadId, turnItemId })));
      }),
    { failedRecords: 1, removeFails: true },
  ),
);

it.effect("a ref only works in the project it was entered for", () =>
  withService(({ service }) =>
    Effect.gen(function* () {
      yield* service.answer(
        {
          threadId,
          turnItemId,
          answer: { type: "save", secret: "ghp_secret" },
        },
        person,
      );
      const ref = Option.getOrThrow(yield* service.savedRef({ threadId, turnItemId }));
      const elsewhere = yield* service
        .consume({ ref, projectId: ProjectId.make("project-other") })
        .pipe(Effect.flip);
      assert.include(elsewhere.message, "does not exist");
      // A failed attempt from another project does not burn the ref.
      assert.equal(yield* service.consume({ ref, projectId }), "ghp_secret");
    }),
  ),
);

it.effect("declining stores nothing, and a request is answered once", () =>
  withService(({ service, stored, dispatched }) =>
    Effect.gen(function* () {
      yield* service.answer({ threadId, turnItemId, answer: { type: "decline" } }, person);
      assert.deepEqual(valuesOf(stored), []);
      assert.isTrue(Option.isNone(yield* service.savedRef({ threadId, turnItemId })));
      const late = yield* service
        .answer({ threadId, turnItemId, answer: { type: "save", secret: "ghp_secret" } }, person)
        .pipe(Effect.flip);
      assert.include(late.message, "already answered");
      assert.equal(dispatched.length, 1);
      assert.deepEqual(valuesOf(stored), []);
    }),
  ),
);

it.effect("traces and counts a saved answer without ever recording the value", () =>
  Effect.gen(function* () {
    const spans: Array<Tracer.NativeSpan> = [];
    const tracer = Tracer.make({
      span: (options) => {
        const span = new Tracer.NativeSpan(options);
        spans.push(span);
        return span;
      },
    });
    const counted = Metric.snapshot.pipe(
      Effect.map((snapshots) => {
        const found = snapshots.find(
          (snapshot) =>
            snapshot.id === "studio_secret_refs_consumed_total" &&
            snapshot.attributes?.result === "used",
        );
        return found?.type === "Counter" ? Number(found.state.count) : 0;
      }),
    );
    const before = yield* counted;
    yield* withService(({ service }) =>
      Effect.gen(function* () {
        yield* service.answer(
          {
            threadId,
            turnItemId,
            answer: { type: "save", secret: "ghp_secret" },
          },
          person,
        );
        const ref = Option.getOrThrow(yield* service.savedRef({ threadId, turnItemId }));
        yield* service.consume({ ref, projectId });
      }),
    ).pipe(Effect.withTracer(tracer));
    assert.equal((yield* counted) - before, 1);
    const recorded = spans.flatMap((span) => [
      span.name,
      ...Array.from(span.attributes.values(), String),
    ]);
    assert.include(recorded, "SecretRequests.answer");
    assert.include(recorded, "SecretRequests.consume");
    assert.isFalse(recorded.some((value) => value.includes("ghp_secret")));
  }),
);

it.effect("works in threads with long ids, such as a delegated subagent's", () => {
  const delegatedThreadId = ThreadId.make(
    `thread:delegated-task:command%3Amcp%3A${"a".repeat(36)}%3Adelegate-task%3Arelease-notes-v0.2.0-${"b".repeat(40)}`,
  );
  return withService(
    ({ service, stored }) =>
      Effect.gen(function* () {
        yield* service.answer(
          {
            threadId: delegatedThreadId,
            turnItemId,
            answer: { type: "save", secret: "ghp_secret" },
          },
          person,
        );
        // Store names never grow with the thread id, so they fit any filesystem.
        assert.isTrue(Array.from(stored.keys()).every((name) => name.length < 100));
        const ref = Option.getOrThrow(
          yield* service.savedRef({ threadId: delegatedThreadId, turnItemId }),
        );
        assert.equal(yield* service.consume({ ref, projectId }), "ghp_secret");
      }),
    { threadId: delegatedThreadId },
  );
});

it.effect("refuses an answer once the agent that asked has stopped", () =>
  withService(
    ({ service, stored, dispatched }) =>
      Effect.gen(function* () {
        const late = yield* service
          .answer({ threadId, turnItemId, answer: { type: "save", secret: "ghp_secret" } }, person)
          .pipe(Effect.flip);
        assert.include(late.message, "has stopped");
        assert.deepEqual(valuesOf(stored), []);
        assert.equal(dispatched.length, 0);
      }),
    { runStatus: "completed" },
  ),
);

it.effect("drops values nobody used once they expire, and keeps the rest", () =>
  Effect.gen(function* () {
    const store = yield* ServerSecretStore.ServerSecretStore;
    const encode = (savedAt: number) =>
      new TextEncoder().encode(
        `{"projectId":"project-1","value":"ghp_secret","savedAt":${savedAt}}`,
      );
    yield* TestClock.adjust("2 days");
    const now = yield* Clock.currentTimeMillis;
    const stale = `secret-request-${"a".repeat(32)}`;
    const fresh = `secret-request-${"b".repeat(32)}`;
    yield* store.set(stale, encode(now - 25 * 60 * 60 * 1000));
    yield* store.set(fresh, encode(now));
    yield* store.set("unrelated", new Uint8Array([1]));

    // Building the service runs the first sweep.
    yield* Effect.gen(function* () {
      yield* SecretRequests.SecretRequests;
    }).pipe(
      Effect.provide(
        SecretRequests.layer.pipe(
          Layer.provide(Layer.mock(ThreadManagementService.ThreadManagementService)({})),
        ),
      ),
      Effect.scoped,
    );

    assert.isTrue(Option.isNone(yield* store.get(stale)));
    assert.isTrue(Option.isSome(yield* store.get(fresh)));
    assert.isTrue(Option.isSome(yield* store.get("unrelated")));
    assert.isTrue(Option.isSome(yield* store.get("secret-request-salt")));
  }).pipe(
    Effect.provide(
      ServerSecretStore.layer.pipe(
        Layer.provideMerge(
          ServerConfig.layerTest(process.cwd(), { prefix: "studio-secret-requests-" }),
        ),
        Layer.provideMerge(NodeServices.layer),
      ),
    ),
  ),
);

it.effect("a used value that cannot be deleted is not handed out", () =>
  withService(
    ({ service }) =>
      Effect.gen(function* () {
        yield* service.answer(
          {
            threadId,
            turnItemId,
            answer: { type: "save", secret: "ghp_secret" },
          },
          person,
        );
        const ref = Option.getOrThrow(yield* service.savedRef({ threadId, turnItemId }));
        const failed = yield* service.consume({ ref, projectId }).pipe(Effect.flip);
        assert.include(failed.message, "Could not use");
      }),
    { removeFails: true },
  ),
);

/** This machine, named "Machine B", so the refusal can say where to answer. */
const machineB = Layer.mock(ServerEnvironment.ServerEnvironment)({
  getDescriptor: Effect.succeed({ environmentId: "environment-b", label: "Machine B" } as never),
});

it.effect(
  "only a person can save: code, Full access and missing provenance store nothing (1550)",
  () =>
    withService(({ service, stored, dispatched }) =>
      Effect.gen(function* () {
        for (const answeredBy of [managementKey, fullAccess, undefined]) {
          const refused = yield* service
            .answer(
              { threadId, turnItemId, answer: { type: "save", secret: "ghp_secret" } },
              answeredBy,
            )
            .pipe(Effect.flip);
          assert.equal(refused.refusal, "person_only");
          // A reason 1.0 readers know, so they still decode the refusal (1550 round 1).
          assert.equal(refused.reason, "store_failed");
          // It names the machine that holds the card, never the caller's machine.
          assert.equal(
            refused.message,
            "Only you can answer this card, from this machine's own app or a device you approved there.",
          );
        }
        assert.deepEqual(valuesOf(stored), []);
        assert.equal(dispatched.length, 0);
        assert.isTrue(Option.isNone(yield* service.savedRef({ threadId, turnItemId })));
        // The card stays open: the person can still save it.
        yield* service.answer(
          { threadId, turnItemId, answer: { type: "save", secret: "ghp_secret" } },
          person,
        );
        assert.include(dispatched[0] as object, { secretStatus: "saved" });
      }),
    ),
);

it.effect("a refused save names this machine as its owner knows it", () =>
  withService(({ service }) =>
    Effect.gen(function* () {
      const refused = yield* service
        .answer(
          { threadId, turnItemId, answer: { type: "save", secret: "ghp_secret" } },
          managementKey,
        )
        .pipe(Effect.flip, Effect.provide(machineB));
      assert.equal(refused.machineLabel, "Machine B");
      assert.equal(
        refused.message,
        "Only you can answer this card, from Machine B's own app or a device you approved there.",
      );
    }),
  ),
);

it.effect("a person's save records who saved it on the card's record", () =>
  withService(({ service, dispatched }) =>
    Effect.gen(function* () {
      yield* service.answer(
        { threadId, turnItemId, answer: { type: "save", secret: "ghp_secret" } },
        person,
      );
      assert.deepEqual((dispatched[0] as { answeredBy?: unknown }).answeredBy, person);
    }),
  ),
);

it.effect("anyone can decline, and the record says who declined", () =>
  Effect.gen(function* () {
    yield* withService(({ service, stored, dispatched }) =>
      Effect.gen(function* () {
        yield* service.answer({ threadId, turnItemId, answer: { type: "decline" } }, managementKey);
        assert.include(dispatched[0] as object, { secretStatus: "declined" });
        assert.deepEqual((dispatched[0] as { answeredBy?: unknown }).answeredBy, managementKey);
        assert.deepEqual(valuesOf(stored), []);
      }),
    );
    // Missing provenance may decline too; the record then carries no answeredBy,
    // so the card shows no line rather than "Answered by code".
    yield* withService(({ service, dispatched }) =>
      Effect.gen(function* () {
        yield* service.answer({ threadId, turnItemId, answer: { type: "decline" } }, undefined);
        assert.include(dispatched[0] as object, { secretStatus: "declined" });
        assert.notProperty(dispatched[0] as object, "answeredBy");
      }),
    );
  }),
);
