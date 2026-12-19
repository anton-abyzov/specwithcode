import * as NodeServices from "@effect/platform-node/NodeServices";
import { assert, it } from "@effect/vitest";
import {
  type AccessRequestSubject,
  type CardAnswerProvenance,
  accessGrantKey,
  type OrchestrationV2ServerCommand,
  ThreadId,
  TurnItemId,
} from "@specweave-studio/contracts";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Layer from "effect/Layer";
import * as Path from "effect/Path";
import * as Schema from "effect/Schema";
import * as TestClock from "effect/testing/TestClock";

import * as ServerConfig from "../config.ts";
import * as ServerEnvironment from "../environment/ServerEnvironment.ts";
import * as ThreadManagementService from "../orchestration-v2/ThreadManagementService.ts";
import * as AccessRequests from "./AccessRequests.ts";

const threadId = ThreadId.make("thread-access");
const otherThreadId = ThreadId.make("thread-other");
const turnItemId = TurnItemId.make("turn-item:access-request:1");
/** This machine's own app: the person (1550). */
const person: CardAnswerProvenance = { presence: "person", route: "own-app" };
/** A window another machine paired here over the fleet: code. */
const fleetWindow: CardAnswerProvenance = {
  presence: "code",
  route: "fleet-window",
  machineId: "environment-a",
  machineLabel: "Machine A",
};
const fullAccess: CardAnswerProvenance = { presence: "system", route: "server" };

const notes: AccessRequestSubject = {
  kind: "app",
  key: "app-bundle:com.apple.notes",
  label: "Notes",
  detail: "See and control its windows",
};
const iphone: AccessRequestSubject = {
  kind: "device",
  key: accessGrantKey("device", "local/UDID-1"),
  label: "iPhone 17 Pro",
  detail: "See its screen, tap, type and install apps",
  platform: "ios",
};

interface Options {
  readonly runStatus?: string;
  readonly accessStatus?: string;
  readonly subjects?: ReadonlyArray<AccessRequestSubject>;
  /** How many record dispatches fail before one succeeds. */
  readonly failedRecords?: number;
  /** The agent's wait closes the card just before the answer's record lands. */
  readonly closedFirst?: boolean;
  /** The thread has no card with this id. */
  readonly missing?: boolean;
}

/** A thread with one pending access request card, answered like the orchestrator would. */
const threadsMock = (dispatched: Array<OrchestrationV2ServerCommand>, options: Options = {}) => {
  let accessStatus = options.accessStatus ?? "pending";
  let accessScope: string | undefined;
  let failedRecords = options.failedRecords ?? 0;
  return Layer.mock(ThreadManagementService.ThreadManagementService)({
    getThreadRecords: () =>
      Effect.sync(
        () =>
          ({
            runs: [{ id: "run-1", status: options.runStatus ?? "running" }],
            turnItems: options.missing
              ? []
              : [
                  {
                    id: turnItemId,
                    threadId,
                    runId: "run-1",
                    nodeId: "node-root",
                    type: "access_request",
                    accessTitle: "Use Notes",
                    reason: "To read the shopping list.",
                    subjects: options.subjects ?? [notes],
                    accessStatus,
                    ...(accessScope === undefined ? {} : { accessScope }),
                  },
                ],
          }) as never,
      ),
    dispatch: (command) => {
      if (command.type === "access_request.record" && failedRecords > 0) {
        failedRecords -= 1;
        return Effect.fail(new Error("orchestrator unavailable") as never);
      }
      return Effect.sync(() => {
        dispatched.push(command);
        if (command.type !== "access_request.record") return {} as never;
        // Like the orchestrator, a card that is no longer pending keeps its answer.
        if (options.closedFirst) {
          accessStatus = "cancelled";
        } else if (accessStatus === "pending") {
          accessStatus = command.accessStatus;
          accessScope = command.accessScope;
        }
        return {} as never;
      });
    },
  });
};

/** Builds the service (reading access-grants.json) in the shared temp stateDir. */
const withService = <A, E, R = never>(
  body: (input: {
    readonly service: AccessRequests.AccessRequests["Service"];
    readonly dispatched: Array<OrchestrationV2ServerCommand>;
  }) => Effect.Effect<A, E, R>,
  options: Options = {},
) =>
  Effect.gen(function* () {
    const dispatched: Array<OrchestrationV2ServerCommand> = [];
    return yield* Effect.gen(function* () {
      const service = yield* AccessRequests.AccessRequests;
      return yield* body({ service, dispatched });
    }).pipe(
      Effect.provide(AccessRequests.layer.pipe(Layer.provide(threadsMock(dispatched, options)))),
    );
  });

const withStateDir = <A, E, R>(effect: Effect.Effect<A, E, R>) =>
  effect.pipe(
    Effect.provide(
      ServerConfig.layerTest(process.cwd(), { prefix: "studio-access-requests-" }).pipe(
        Layer.provideMerge(NodeServices.layer),
      ),
    ),
  );

const recorded = (dispatched: ReadonlyArray<OrchestrationV2ServerCommand>) =>
  dispatched.filter((command) => command.type === "access_request.record");

it.effect("allow for the thread grants it to this thread only and records allowed", () =>
  withStateDir(
    withService(
      ({ service, dispatched }) =>
        Effect.gen(function* () {
          yield* service.answer(
            {
              threadId,
              turnItemId,
              answer: { type: "allow", scope: "thread" },
            },
            person,
          );
          assert.isTrue(yield* service.isAllowed(threadId, notes.key));
          assert.isTrue(yield* service.isAllowed(threadId, iphone.key));
          assert.isFalse(yield* service.isAllowed(otherThreadId, notes.key));
          assert.isTrue(yield* service.hasAnyGrant(threadId, "device"));
          assert.isFalse(yield* service.hasAnyGrant(otherThreadId, "device"));
          assert.deepEqual((yield* service.listMachineGrants).grants, []);
          const records = recorded(dispatched);
          assert.equal(records.length, 1);
          assert.include(records[0] as object, {
            type: "access_request.record",
            accessStatus: "allowed",
            accessScope: "thread",
            turnItemId,
            runId: "run-1",
            nodeId: "node-root",
          });
        }),
      { subjects: [notes, iphone, notes] },
    ),
  ),
);

it.effect("allow on this machine grants every thread, newest first in the list", () =>
  withStateDir(
    Effect.gen(function* () {
      yield* withService(
        ({ service }) =>
          service.answer(
            { threadId, turnItemId, answer: { type: "allow", scope: "machine" } },
            person,
          ),
        { subjects: [notes] },
      );
      yield* withService(
        ({ service }) =>
          Effect.gen(function* () {
            yield* service.answer(
              {
                threadId,
                turnItemId,
                answer: { type: "allow", scope: "machine" },
              },
              person,
            );
            assert.isTrue(yield* service.isAllowed(otherThreadId, notes.key));
            assert.isTrue(yield* service.isAllowed(otherThreadId, iphone.key));
            assert.isTrue(yield* service.hasAnyGrant(otherThreadId, "device"));
            const { grants } = yield* service.listMachineGrants;
            assert.deepEqual(
              grants.map((grant) => grant.key),
              [iphone.key, notes.key],
            );
            assert.deepEqual(
              grants.map((grant) => grant.label),
              ["iPhone 17 Pro", "Notes"],
            );
          }),
        // Notes again: an existing grant is not written twice.
        { subjects: [notes, iphone] },
      );
    }),
  ),
);

it.effect("deny records denied and grants nothing", () =>
  withStateDir(
    withService(({ service, dispatched }) =>
      Effect.gen(function* () {
        yield* service.answer({ threadId, turnItemId, answer: { type: "deny" } }, person);
        assert.isFalse(yield* service.isAllowed(threadId, notes.key));
        assert.isFalse(yield* service.hasAnyGrant(threadId, "app"));
        const records = recorded(dispatched);
        assert.equal(records.length, 1);
        assert.include(records[0] as object, { accessStatus: "denied" });
        assert.notProperty(records[0] as object, "accessScope");
        const fs = yield* FileSystem.FileSystem;
        const path = yield* Path.Path;
        const config = yield* ServerConfig.ServerConfig;
        assert.isFalse(
          yield* fs.exists(path.join(config.stateDir, AccessRequests.ACCESS_GRANTS_FILE)),
        );
      }),
    ),
  ),
);

const fullDiskAccess: AccessRequestSubject = {
  kind: "permission",
  key: "permission:full-disk-access",
  label: "Full Disk Access",
  detail: "Read other apps' data.",
};

it.effect("a permission card cannot be allowed from the card, only declined", () =>
  withStateDir(
    withService(
      ({ service, dispatched }) =>
        Effect.gen(function* () {
          const error = yield* service
            .answer({ threadId, turnItemId, answer: { type: "allow", scope: "machine" } }, person)
            .pipe(Effect.flip);
          assert.equal(error.reason, "system_settings_only");
          assert.equal(dispatched.length, 0);
          assert.isFalse(yield* service.isAllowed(threadId, fullDiskAccess.key));
          yield* service.answer({ threadId, turnItemId, answer: { type: "deny" } }, person);
          assert.include(recorded(dispatched)[0] as object, { accessStatus: "denied" });
        }),
      { subjects: [fullDiskAccess] },
    ),
  ),
);

it.effect("a sign-in card records allowed and leaves no grant behind (1488)", () =>
  withStateDir(
    withService(
      ({ service, dispatched }) =>
        Effect.gen(function* () {
          yield* service.answer(
            {
              threadId,
              turnItemId,
              answer: { type: "allow", scope: "machine" },
            },
            person,
          );
          assert.include(recorded(dispatched)[0] as object, { accessStatus: "allowed" });
          assert.isFalse(yield* service.isAllowed(threadId, "sign-in:sign-in-abc"));
          assert.isFalse(yield* service.hasAnyGrant(threadId, "sign-in"));
          assert.deepEqual((yield* service.listMachineGrants).grants, []);
        }),
      {
        subjects: [
          {
            kind: "sign-in",
            key: "sign-in:sign-in-abc",
            label: "app.squareup.com",
            detail: "You type the password yourself.",
          },
        ],
      },
    ),
  ),
);

it.effect("refuses a card that is gone", () =>
  withStateDir(
    withService(
      ({ service, dispatched }) =>
        Effect.gen(function* () {
          const error = yield* service
            .answer({ threadId, turnItemId, answer: { type: "allow", scope: "thread" } }, person)
            .pipe(Effect.flip);
          assert.equal(error.reason, "not_found");
          assert.equal(dispatched.length, 0);
          assert.isFalse(yield* service.isAllowed(threadId, notes.key));
        }),
      { missing: true },
    ),
  ),
);

it.effect("refuses a card that was already answered", () =>
  withStateDir(
    withService(
      ({ service, dispatched }) =>
        Effect.gen(function* () {
          const error = yield* service
            .answer({ threadId, turnItemId, answer: { type: "allow", scope: "thread" } }, person)
            .pipe(Effect.flip);
          assert.equal(error.reason, "already_answered");
          assert.equal(dispatched.length, 0);
          assert.isFalse(yield* service.isAllowed(threadId, notes.key));
        }),
      { accessStatus: "denied" },
    ),
  ),
);

it.effect("refuses an answer once the run that asked has ended", () =>
  withStateDir(
    withService(
      ({ service, dispatched }) =>
        Effect.gen(function* () {
          const error = yield* service
            .answer({ threadId, turnItemId, answer: { type: "allow", scope: "machine" } }, person)
            .pipe(Effect.flip);
          assert.equal(error.reason, "agent_stopped");
          assert.equal(dispatched.length, 0);
          assert.deepEqual((yield* service.listMachineGrants).grants, []);
        }),
      { runStatus: "completed" },
    ),
  ),
);

it.effect("takes the grant back when the card cannot be recorded, so Allow can be retried", () =>
  withStateDir(
    withService(
      ({ service, dispatched }) =>
        Effect.gen(function* () {
          const failed = yield* service
            .answer({ threadId, turnItemId, answer: { type: "allow", scope: "machine" } }, person)
            .pipe(Effect.flip);
          assert.equal(failed.reason, "record_failed");
          assert.isFalse(yield* service.isAllowed(threadId, notes.key));
          assert.deepEqual((yield* service.listMachineGrants).grants, []);
          // The card still says pending; a second Allow goes through.
          yield* service.answer(
            {
              threadId,
              turnItemId,
              answer: { type: "allow", scope: "machine" },
            },
            person,
          );
          assert.isTrue(yield* service.isAllowed(threadId, notes.key));
          assert.equal(recorded(dispatched).length, 1);
        }),
      { failedRecords: 1 },
    ),
  ),
);

it.effect("an Allow that loses to the card closing takes its grant back", () =>
  withStateDir(
    withService(
      ({ service }) =>
        Effect.gen(function* () {
          const error = yield* service
            .answer({ threadId, turnItemId, answer: { type: "allow", scope: "thread" } }, person)
            .pipe(Effect.flip);
          assert.equal(error.reason, "agent_stopped");
          assert.isFalse(yield* service.isAllowed(threadId, notes.key));
        }),
      { closedFirst: true },
    ),
  ),
);

it.effect("revoking a machine grant removes it from every thread", () =>
  withStateDir(
    withService(
      ({ service }) =>
        Effect.gen(function* () {
          yield* service.answer(
            {
              threadId,
              turnItemId,
              answer: { type: "allow", scope: "machine" },
            },
            person,
          );
          const after = yield* service.revokeMachineGrant(notes.key);
          assert.deepEqual(
            after.grants.map((grant) => grant.key),
            [iphone.key],
          );
          assert.isFalse(yield* service.isAllowed(otherThreadId, notes.key));
          assert.isTrue(yield* service.isAllowed(otherThreadId, iphone.key));
        }),
      { subjects: [notes, iphone] },
    ),
  ),
);

it.effect("grants survive a restart, read back from access-grants.json", () =>
  withStateDir(
    Effect.gen(function* () {
      yield* withService(
        ({ service }) =>
          service.answer(
            { threadId, turnItemId, answer: { type: "allow", scope: "machine" } },
            person,
          ),
        { subjects: [iphone] },
      );
      yield* withService(
        ({ service }) =>
          service.answer(
            { threadId, turnItemId, answer: { type: "allow", scope: "thread" } },
            person,
          ),
        { subjects: [notes] },
      );
      const fs = yield* FileSystem.FileSystem;
      const path = yield* Path.Path;
      const config = yield* ServerConfig.ServerConfig;
      const stored = JSON.parse(
        yield* fs.readFileString(path.join(config.stateDir, AccessRequests.ACCESS_GRANTS_FILE)),
      );
      assert.equal(stored.version, 1);
      // A fresh service, as after a restart, reads the same grants.
      yield* withService(({ service }) =>
        Effect.gen(function* () {
          assert.isTrue(yield* service.isAllowed(threadId, notes.key));
          assert.isFalse(yield* service.isAllowed(otherThreadId, notes.key));
          assert.isTrue(yield* service.isAllowed(otherThreadId, iphone.key));
          assert.deepEqual(
            (yield* service.listMachineGrants).grants.map((grant) => grant.key),
            [iphone.key],
          );
        }),
      );
    }),
  ),
);

it.effect("starts with no grants when access-grants.json is unreadable", () =>
  withStateDir(
    Effect.gen(function* () {
      const fs = yield* FileSystem.FileSystem;
      const path = yield* Path.Path;
      const config = yield* ServerConfig.ServerConfig;
      yield* fs.makeDirectory(config.stateDir, { recursive: true });
      yield* fs.writeFileString(
        path.join(config.stateDir, AccessRequests.ACCESS_GRANTS_FILE),
        "{not json",
      );
      yield* withService(({ service }) =>
        Effect.gen(function* () {
          assert.deepEqual((yield* service.listMachineGrants).grants, []);
          assert.isFalse(yield* service.isAllowed(threadId, notes.key));
        }),
      );
    }),
  ),
);

it.effect("two Allows on one card at once: one grants, the other finds it answered", () =>
  withStateDir(
    withService(
      ({ service, dispatched }) =>
        Effect.gen(function* () {
          const results = yield* Effect.all(
            [
              service
                .answer(
                  { threadId, turnItemId, answer: { type: "allow", scope: "machine" } },
                  person,
                )
                .pipe(Effect.result),
              service
                .answer(
                  { threadId, turnItemId, answer: { type: "allow", scope: "thread" } },
                  person,
                )
                .pipe(Effect.result),
            ],
            { concurrency: "unbounded" },
          );
          const failures = results.filter((result) => result._tag === "Failure");
          assert.equal(failures.length, 1);
          assert.equal(
            failures[0]!._tag === "Failure" ? failures[0]!.failure.reason : undefined,
            "already_answered",
          );
          assert.equal(recorded(dispatched).length, 1);
          // Only the first answer's grant exists.
          assert.deepEqual(
            (yield* service.listMachineGrants).grants.map((grant) => grant.key),
            [notes.key],
          );
          assert.isFalse(yield* service.isAllowed(otherThreadId, iphone.key));
        }),
      { subjects: [notes] },
    ),
  ),
);

it.effect("drops thread grants older than 30 days on load and on write; machine grants stay", () =>
  withStateDir(
    Effect.gen(function* () {
      const fs = yield* FileSystem.FileSystem;
      const path = yield* Path.Path;
      const config = yield* ServerConfig.ServerConfig;
      const file = path.join(config.stateDir, AccessRequests.ACCESS_GRANTS_FILE);
      const finder = "app-bundle:com.apple.finder";
      const stored = (key: string, label: string, grantedAt: string) => ({
        kind: key.startsWith("device:") ? "device" : "app",
        key,
        label,
        grantedAt,
      });
      yield* fs.makeDirectory(config.stateDir, { recursive: true });
      yield* fs.writeFileString(
        file,
        JSON.stringify({
          version: 1,
          machine: [stored(finder, "Finder", "2025-01-01T00:00:00.000Z")],
          threads: {
            [threadId]: [
              stored(notes.key, "Notes", "2026-09-01T00:00:00.000Z"),
              stored(iphone.key, "iPhone 17 Pro", "2026-10-30T00:00:00.000Z"),
            ],
            [otherThreadId]: [stored(notes.key, "Notes", "2026-08-01T00:00:00.000Z")],
          },
        }),
      );
      yield* TestClock.setTime(Date.parse("2026-11-04T00:00:00.000Z"));
      const read = () => fs.readFileString(file).pipe(Effect.map((text) => JSON.parse(text)));
      yield* withService(
        ({ service }) =>
          Effect.gen(function* () {
            assert.isFalse(yield* service.isAllowed(threadId, notes.key));
            assert.isTrue(yield* service.isAllowed(threadId, iphone.key));
            assert.isFalse(yield* service.isAllowed(otherThreadId, notes.key));
            assert.isTrue(yield* service.isAllowed(otherThreadId, finder));
            // Loading wrote the expired grants away.
            const onDisk = yield* read();
            assert.deepEqual(Object.keys(onDisk.threads), [threadId]);
            assert.deepEqual(
              onDisk.threads[threadId].map((grant: { key: string }) => grant.key),
              [iphone.key],
            );
            // A month later, a new grant's write drops the iPhone grant too.
            yield* TestClock.adjust("31 days");
            yield* service.answer(
              {
                threadId,
                turnItemId,
                answer: { type: "allow", scope: "thread" },
              },
              person,
            );
            assert.isTrue(yield* service.isAllowed(threadId, notes.key));
            assert.isFalse(yield* service.isAllowed(threadId, iphone.key));
            assert.isTrue(yield* service.isAllowed(threadId, finder));
            const later = yield* read();
            assert.deepEqual(
              later.threads[threadId].map((grant: { key: string }) => grant.key),
              [notes.key],
            );
            assert.deepEqual(
              later.machine.map((grant: { key: string }) => grant.key),
              [finder],
            );
          }),
        { subjects: [notes] },
      );
    }),
  ),
);

it.effect("a revoke keeps a machine grant written while it waited", () =>
  withStateDir(
    Effect.gen(function* () {
      yield* withService(
        ({ service }) =>
          service.answer(
            { threadId, turnItemId, answer: { type: "allow", scope: "machine" } },
            person,
          ),
        { subjects: [notes] },
      );
      yield* withService(
        ({ service }) =>
          Effect.gen(function* () {
            // The revoke is made first and runs after the grant lands, as when it waits on the lock.
            const revoke = service.revokeMachineGrant(notes.key);
            const [, revoked] = yield* Effect.all(
              [
                service.answer(
                  {
                    threadId,
                    turnItemId,
                    answer: { type: "allow", scope: "machine" },
                  },
                  person,
                ),
                revoke,
              ],
              { concurrency: 1 },
            );
            assert.deepEqual(
              revoked.grants.map((grant) => grant.key),
              [iphone.key],
            );
            assert.isTrue(yield* service.isAllowed(otherThreadId, iphone.key));
            assert.isFalse(yield* service.isAllowed(otherThreadId, notes.key));
          }),
        { subjects: [iphone] },
      );
      // And on disk, read back by a fresh service.
      yield* withService(({ service }) =>
        Effect.gen(function* () {
          assert.deepEqual(
            (yield* service.listMachineGrants).grants.map((grant) => grant.key),
            [iphone.key],
          );
        }),
      );
    }),
  ),
);

it.effect("a thread grant stops counting 30 days on, while the server runs", () =>
  withStateDir(
    Effect.gen(function* () {
      yield* TestClock.setTime(Date.parse("2026-11-04T00:00:00.000Z"));
      yield* withService(
        ({ service }) =>
          Effect.gen(function* () {
            yield* service.answer(
              {
                threadId,
                turnItemId,
                answer: { type: "allow", scope: "thread" },
              },
              person,
            );
            yield* TestClock.adjust("29 days");
            assert.isTrue(yield* service.isAllowed(threadId, notes.key));
            assert.isTrue(yield* service.hasAnyGrant(threadId, "device"));
            yield* TestClock.adjust("2 days");
            assert.isFalse(yield* service.isAllowed(threadId, notes.key));
            assert.isFalse(yield* service.isAllowed(threadId, iphone.key));
            assert.isFalse(yield* service.hasAnyGrant(threadId, "device"));
            assert.isFalse(yield* service.hasAnyGrant(threadId, "app"));
          }),
        { subjects: [notes, iphone] },
      );
    }),
  ),
);

const grantsFileOf = Effect.gen(function* () {
  const fs = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;
  const config = yield* ServerConfig.ServerConfig;
  return path.join(config.stateDir, AccessRequests.ACCESS_GRANTS_FILE);
});

it.effect(
  "only a person can allow: code, Full access and missing provenance grant nothing (1550)",
  () =>
    withStateDir(
      withService(
        ({ service, dispatched }) =>
          Effect.gen(function* () {
            for (const answeredBy of [fleetWindow, fullAccess, undefined]) {
              for (const scope of ["thread", "machine"] as const) {
                const refused = yield* service
                  .answer({ threadId, turnItemId, answer: { type: "allow", scope } }, answeredBy)
                  .pipe(Effect.flip);
                assert.equal(refused.refusal, "person_only");
                // A reason 1.0 readers know, so they still decode the refusal (1550 round 1).
                assert.equal(refused.reason, "grant_failed");
                // It names the machine that holds the card, never the caller's machine.
                assert.equal(
                  refused.message,
                  "Only you can answer this card, from this machine's own app or a device you approved there.",
                );
              }
            }
            assert.equal(dispatched.length, 0);
            assert.isFalse(yield* service.isAllowed(threadId, notes.key));
            assert.deepEqual((yield* service.listMachineGrants).grants, []);
            const fs = yield* FileSystem.FileSystem;
            assert.isFalse(yield* fs.exists(yield* grantsFileOf));
            // The card stays open: the person can still allow it.
            yield* service.answer(
              { threadId, turnItemId, answer: { type: "allow", scope: "thread" } },
              person,
            );
            assert.isTrue(yield* service.isAllowed(threadId, notes.key));
          }),
        { subjects: [notes] },
      ),
    ),
);

it.effect("a refused Allow names this machine as its owner knows it", () =>
  withStateDir(
    withService(({ service }) =>
      Effect.gen(function* () {
        const refused = yield* service
          .answer(
            { threadId, turnItemId, answer: { type: "allow", scope: "machine" } },
            fleetWindow,
          )
          .pipe(
            Effect.flip,
            Effect.provide(
              Layer.mock(ServerEnvironment.ServerEnvironment)({
                getDescriptor: Effect.succeed({
                  environmentId: "environment-b",
                  label: "Machine B",
                } as never),
              }),
            ),
          );
        assert.equal(refused.machineLabel, "Machine B");
        assert.equal(
          refused.message,
          "Only you can answer this card, from Machine B's own app or a device you approved there.",
        );
      }),
    ),
  ),
);

it.effect("a refused Allow on a permission card says only you can answer it", () =>
  withStateDir(
    withService(
      ({ service }) =>
        Effect.gen(function* () {
          const refused = yield* service
            .answer(
              { threadId, turnItemId, answer: { type: "allow", scope: "machine" } },
              fleetWindow,
            )
            .pipe(Effect.flip);
          assert.equal(refused.refusal, "person_only");
          // A reason 1.0 readers know, so they still decode the refusal (1550 round 1).
          assert.equal(refused.reason, "grant_failed");
        }),
      { subjects: [fullDiskAccess] },
    ),
  ),
);

it.effect("anyone can deny, and the record says who denied", () =>
  withStateDir(
    Effect.gen(function* () {
      yield* withService(({ service, dispatched }) =>
        Effect.gen(function* () {
          yield* service.answer({ threadId, turnItemId, answer: { type: "deny" } }, fleetWindow);
          const records = recorded(dispatched);
          assert.include(records[0] as object, { accessStatus: "denied" });
          assert.deepEqual((records[0] as { answeredBy?: unknown }).answeredBy, fleetWindow);
          assert.isFalse(yield* service.isAllowed(threadId, notes.key));
        }),
      );
      // Missing provenance may deny too; the record then carries no answeredBy,
      // so the card shows no line rather than "Answered by code".
      yield* withService(({ service, dispatched }) =>
        Effect.gen(function* () {
          yield* service.answer({ threadId, turnItemId, answer: { type: "deny" } }, undefined);
          const records = recorded(dispatched);
          assert.include(records[0] as object, { accessStatus: "denied" });
          assert.notProperty(records[0] as object, "answeredBy");
        }),
      );
    }),
  ),
);

it.effect("a person's Allow records who allowed on the card and on each new grant", () =>
  withStateDir(
    Effect.gen(function* () {
      yield* withService(
        ({ service, dispatched }) =>
          Effect.gen(function* () {
            yield* service.answer(
              { threadId, turnItemId, answer: { type: "allow", scope: "machine" } },
              person,
            );
            assert.deepEqual(
              (recorded(dispatched)[0] as { answeredBy?: unknown }).answeredBy,
              person,
            );
            // The list shows the grant only; who allowed it stays in the file.
            assert.deepEqual((yield* service.listMachineGrants).grants.map(Object.keys), [
              ["kind", "key", "label", "grantedAt"],
            ]);
          }),
        { subjects: [notes] },
      );
      const fs = yield* FileSystem.FileSystem;
      const onDisk = JSON.parse(yield* fs.readFileString(yield* grantsFileOf));
      assert.deepEqual(onDisk.machine[0].answeredBy, person);
      // A restarted service reads the field back and keeps the grant.
      yield* withService(({ service }) =>
        Effect.gen(function* () {
          assert.isTrue(yield* service.isAllowed(otherThreadId, notes.key));
        }),
      );
    }),
  ),
);

it.effect("a grants file carrying answeredBy still decodes with the schema from before 1550", () =>
  withStateDir(
    Effect.gen(function* () {
      yield* withService(
        ({ service }) =>
          service.answer(
            { threadId, turnItemId, answer: { type: "allow", scope: "machine" } },
            person,
          ),
        { subjects: [notes] },
      );
      // The file schema as a server from before this change reads it: rolling
      // back must not see an unreadable file and drop every machine grant.
      const PreviousStoredGrant = Schema.Struct({
        kind: Schema.Literals(["app", "device", "machine", "folder", "permission", "sign-in"]),
        key: Schema.String,
        label: Schema.String,
        grantedAt: Schema.String,
      });
      const PreviousGrantsFile = Schema.fromJsonString(
        Schema.Struct({
          version: Schema.Literal(1),
          machine: Schema.Array(PreviousStoredGrant),
          threads: Schema.Record(Schema.String, Schema.Array(PreviousStoredGrant)),
        }),
      );
      const fs = yield* FileSystem.FileSystem;
      const decoded = Schema.decodeUnknownOption(PreviousGrantsFile)(
        yield* fs.readFileString(yield* grantsFileOf),
      );
      assert.equal(decoded._tag, "Some");
      assert.deepEqual(
        decoded._tag === "Some" ? decoded.value.machine.map((grant) => grant.key) : [],
        [notes.key],
      );
    }),
  ),
);

it.effect("AC-07 keeps old name-keyed app grants in the file, unlisted, and inert", () =>
  withStateDir(
    Effect.gen(function* () {
      const fs = yield* FileSystem.FileSystem;
      const path = yield* Path.Path;
      const config = yield* ServerConfig.ServerConfig;
      const file = path.join(config.stateDir, AccessRequests.ACCESS_GRANTS_FILE);
      const at = "2026-12-01T00:00:00.000Z";
      const legacyMachine = [
        { kind: "app", key: "app:notes", label: "Notes", grantedAt: at },
        { kind: "app", key: "app:bundle:com.apple.notes", label: "Notes", grantedAt: at },
      ];
      const legacyThread = [
        { kind: "app", key: "app:mail", label: "Mail", grantedAt: at },
        { kind: "app", key: "app:bundle:com.apple.mail", label: "Mail", grantedAt: at },
      ];
      const current = [
        { kind: "app", key: "app-bundle:com.apple.finder", label: "Finder", grantedAt: at },
        { kind: "device", key: iphone.key, label: "iPhone 17 Pro", grantedAt: at },
      ];
      yield* fs.makeDirectory(config.stateDir, { recursive: true });
      yield* fs.writeFileString(
        file,
        JSON.stringify({
          version: 1,
          machine: [...legacyMachine, ...current],
          threads: { [threadId]: legacyThread },
        }),
      );
      yield* TestClock.setTime(Date.parse("2026-12-19T00:00:00.000Z"));
      yield* withService(
        ({ service }) =>
          Effect.gen(function* () {
            // Settings lists only bundle-keyed app grants, newest first.
            assert.deepEqual(
              (yield* service.listMachineGrants).grants.map((grant) => grant.key),
              [iphone.key, "app-bundle:com.apple.finder"],
            );
            for (const key of ["app-bundle:com.apple.notes", "app-bundle:com.apple.mail"]) {
              assert.isFalse(yield* service.isAllowed(threadId, key), key);
              assert.isFalse(yield* service.isAllowed(otherThreadId, key), key);
            }
            assert.isTrue(yield* service.isAllowed(otherThreadId, "app-bundle:com.apple.finder"));
            // A new grant rewrites the file and leaves the old rows as they were.
            yield* service.answer(
              { threadId, turnItemId, answer: { type: "allow", scope: "machine" } },
              person,
            );
            assert.isTrue(yield* service.isAllowed(otherThreadId, notes.key));
            const onDisk = JSON.parse(yield* fs.readFileString(file));
            assert.deepEqual(onDisk.machine.slice(0, 2), legacyMachine);
            assert.deepEqual(onDisk.threads[threadId], legacyThread);
            assert.deepEqual(
              (yield* service.listMachineGrants).grants.map((grant) => grant.key),
              [notes.key, iphone.key, "app-bundle:com.apple.finder"],
            );
          }),
        { subjects: [notes] },
      );
    }),
  ),
);

it.effect("hasAnyGrant counts no old name-keyed app grant as an app grant", () =>
  withStateDir(
    Effect.gen(function* () {
      const fs = yield* FileSystem.FileSystem;
      const path = yield* Path.Path;
      const config = yield* ServerConfig.ServerConfig;
      const file = path.join(config.stateDir, AccessRequests.ACCESS_GRANTS_FILE);
      const at = "2026-12-01T00:00:00.000Z";
      yield* fs.makeDirectory(config.stateDir, { recursive: true });
      yield* fs.writeFileString(
        file,
        JSON.stringify({
          version: 1,
          machine: [
            { kind: "app", key: "app:notes", label: "Notes", grantedAt: at },
            { kind: "app", key: "app:bundle:com.apple.notes", label: "Notes", grantedAt: at },
          ],
          threads: {
            [threadId]: [{ kind: "app", key: "app:mail", label: "Mail", grantedAt: at }],
          },
        }),
      );
      yield* TestClock.setTime(Date.parse("2026-12-19T00:00:00.000Z"));
      yield* withService(
        ({ service }) =>
          Effect.gen(function* () {
            assert.isFalse(yield* service.hasAnyGrant(threadId, "app"));
            assert.isFalse(yield* service.hasAnyGrant(otherThreadId, "app"));
            yield* service.answer(
              { threadId, turnItemId, answer: { type: "allow", scope: "thread" } },
              person,
            );
            assert.isTrue(yield* service.hasAnyGrant(threadId, "app"));
            assert.isFalse(yield* service.hasAnyGrant(otherThreadId, "app"));
          }),
        { subjects: [notes] },
      );
    }),
  ),
);
