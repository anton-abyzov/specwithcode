import { expect, it } from "@effect/vitest";
import {
  DEFAULT_PROJECT_WORKSPACE_SETTINGS,
  EnvironmentId,
  ProjectId,
  ThreadId,
} from "@specweave-studio/contracts";
import * as Sqlite from "../persistence/Sqlite.ts";
import * as SqlClient from "effect/sql/SqlClient";
import * as Effect from "effect/Effect";
import { WorkGrants, type WorkGrantPolicyRecord } from "../fleet/WorkGrants.ts";
import { seedRoutineMessage } from "./ScheduledTaskRecovery.testkit.ts";
import { routineRecoveryFilter } from "./ScheduledTaskRecovery.ts";
import {
  insertRun,
  provider,
  START,
  START_ISO,
  THREAD,
} from "./ScheduledTaskService.providerGate.testkit.ts";

const thread = { id: ThreadId.make(THREAD) };
const project = {
  id: ProjectId.make("aide"),
  workspaceSettings: DEFAULT_PROJECT_WORKSPACE_SETTINGS,
};
const message = "scheduled-task-message:nightly";
const codex = provider("codex", "codex");
const other = provider("claudeAgent", "claudeAgent");
const read = routineRecoveryFilter(thread, project, message, START);

it.effect("fails closed when the routine is missing and preserves a pin after dispatch", () =>
  Effect.gen(function* () {
    expect(yield* read).toBeNull();
    yield* seedRoutineMessage(thread.id, project.id, message, { modelPinned: true });
    const filter = yield* read;
    expect(filter?.(codex, "gpt-5")).toBe(true);
    expect(filter?.(codex, "gpt-6")).toBe(false);
    expect(filter?.(other, "claude-sonnet-5-5")).toBe(false);
  }).pipe(Effect.provide(Sqlite.layerMemory)),
);

it.effect("rechecks saved and thread grants, revoked rights and stops on other threads", () =>
  Effect.gen(function* () {
    const sql = yield* SqlClient.SqlClient;
    yield* seedRoutineMessage(thread.id, project.id, message, {
      grantedBy: {
        coordinatorEnvironmentId: "m4",
        runtimeCap: "full-access",
        accounts: { kind: "all" },
      },
    });
    expect(yield* read).toBeNull();
    const owner = EnvironmentId.make("m1");
    let revoked = false;
    let narrowed = false;
    let missing = false;
    const policy = (id: string): WorkGrantPolicyRecord => ({
      coordinatorEnvironmentId: id,
      projects: { kind: "all" },
      accounts: {
        kind: "listed",
        instanceIds: id === owner ? [codex.instanceId, other.instanceId] : [codex.instanceId],
      },
      owner: "self",
      legacy: false,
      routines: true,
      runtimeCap: narrowed && id === "m4" ? "approval-required" : null,
      createdAt: START_ISO,
      updatedAt: START_ISO,
      revokedAt: revoked && id === owner ? START_ISO : null,
      interruptAt: null,
      interruptedAt: null,
    });
    const filtered = read.pipe(
      Effect.provideService(WorkGrants, {
        ...WorkGrants.defaultValue(),
        enabled: true,
        originOf: () => Effect.succeed({ coordinatorEnvironmentId: owner, path: [owner], hops: 1 }),
        policies: Effect.sync(() => (missing ? [policy(owner)] : [policy("m4"), policy(owner)])),
        managers: Effect.succeed(new Set<string>()),
      }),
    );
    const scope = yield* filtered;
    expect(scope?.(codex, "gpt-5")).toBe(true);
    expect(scope?.(other, "claude-sonnet-5-5")).toBe(false);
    yield* insertRun({
      runId: "other:1",
      threadId: "different",
      ordinal: 1,
      instanceId: codex.instanceId,
      model: "gpt-5",
      status: "failed",
      completedAt: START_ISO,
      userMessageId: "x",
      failure: { class: "usage_limit", message: "Limit", retryable: false },
    });
    expect((yield* filtered)?.(codex, "gpt-5")).toBe(false);
    expect((yield* filtered)?.(codex, "gpt-6")).toBe(true);
    revoked = true;
    expect(yield* filtered).toBeNull();
    revoked = false;
    narrowed = true;
    expect(yield* filtered).toBeNull();
    narrowed = false;
    missing = true;
    expect(yield* filtered).toBeNull();
    missing = false;
    yield* sql`UPDATE scheduled_tasks SET thread_id='moved'`;
    expect(yield* filtered).toBeNull();
  }).pipe(Effect.provide(Sqlite.layerMemory)),
);
