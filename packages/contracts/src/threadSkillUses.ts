import * as Schema from "effect/Schema";

import {
  IsoDateTime,
  NonNegativeInt,
  PositiveInt,
  ThreadId,
  TrimmedNonEmptyString,
} from "./baseSchemas.ts";
import { SkillUseKind } from "./skillUse.ts";

/**
 * `projects.threadSkillUsesRead` (1781): the skills each listed thread used,
 * rolled up over its native subagents and delegated workers at any depth.
 * Read from every stored tool item, not the client's loaded window. Items from
 * before the ingest stamp count too, with the version "not recorded".
 */
export const THREAD_SKILL_USES_MAX_THREADS = 100;

export const ThreadSkillUsesInput = Schema.Struct({
  /** Include model history and follow linked reviews, on demand in the thread header. */
  includeActivity: Schema.optional(Schema.Boolean),
  /** Threads to read. Ids that are not live threads are left out of the answer. */
  threadIds: Schema.Array(ThreadId).check(
    Schema.isMinLength(1),
    Schema.isMaxLength(THREAD_SKILL_USES_MAX_THREADS),
  ),
});
export type ThreadSkillUsesInput = typeof ThreadSkillUsesInput.Type;

/** Who used the skill: the thread itself, a native subagent, or a delegated worker. */
export const ThreadSkillUser = Schema.Literals(["thread", "subagent", "worker"]);
export type ThreadSkillUser = typeof ThreadSkillUser.Type;

/**
 * One skill, at one version, used by one thread through one provider. Uses
 * with the same name key, version, hash, `versionRecorded`, user, source
 * thread and provider share a row. A certain use outranks a read of the same
 * skill: the row takes the certain kind and counts only certain uses, so an
 * activation followed by a read of its `SKILL.md` counts once.
 */
export const ThreadSkillUse = Schema.Struct({
  /** The display name: the leaf name, with a plugin or built-in namespace kept. */
  name: TrimmedNonEmptyString,
  /** The match key (`skillNameKey` in `@specweave-studio/shared/skillUse`). */
  key: TrimmedNonEmptyString,
  kind: SkillUseKind,
  /** False for a read of a `SKILL.md`, which is not proof the agent followed it. */
  certain: Schema.Boolean,
  /** The version the skill file named at use, when recorded and known. */
  version: Schema.NullOr(TrimmedNonEmptyString),
  /** The content hash at use, when recorded and known. */
  digest: Schema.NullOr(TrimmedNonEmptyString),
  /** The `SKILL.md` path or skill folder, when known. */
  path: Schema.NullOr(TrimmedNonEmptyString),
  /** False for items stored before the app recorded versions: the version is "not recorded". */
  versionRecorded: Schema.Boolean,
  count: PositiveInt,
  lastUsedAt: IsoDateTime,
  /** The provider instance or driver that ran the tool. */
  provider: TrimmedNonEmptyString,
  usedBy: ThreadSkillUser,
  /** The thread whose turn used the skill: the thread itself, or a subagent or worker under it. */
  sourceThreadId: ThreadId,
  sourceTitle: Schema.NullOr(Schema.String),
});
export type ThreadSkillUse = typeof ThreadSkillUse.Type;

/** One recorded model on one provider. A fallback run is also a run. */
export const ThreadActivityModel = Schema.Struct({
  provider: TrimmedNonEmptyString,
  model: TrimmedNonEmptyString,
  family: Schema.NullOr(TrimmedNonEmptyString),
  runs: NonNegativeInt,
  fallbackRuns: NonNegativeInt,
  /** Provider-native tasks may have a recorded model but no app run. */
  nativeTasks: NonNegativeInt,
});
export type ThreadActivityModel = typeof ThreadActivityModel.Type;

/** Join skills by sourceThreadId. A thread reached by several links contributes once per root. */
export const ThreadActivitySource = Schema.Struct({
  threadId: ThreadId,
  role: Schema.Literals(["implementation", "review", "advisor"]),
  history: Schema.Literals(["complete", "partial", "unrecorded"]),
  models: Schema.Array(ThreadActivityModel),
});
export type ThreadActivitySource = typeof ThreadActivitySource.Type;

export const ThreadActivity = Schema.Struct({
  /** False on traversal or run limits. Each source also says whether its history was recorded. */
  complete: Schema.Boolean,
  sources: Schema.Array(ThreadActivitySource),
});
export type ThreadActivity = typeof ThreadActivity.Type;

export const ThreadSkillUses = Schema.Struct({
  threadId: ThreadId,
  /** Absent for skill-only reads and older servers. */
  activity: Schema.optional(ThreadActivity),
  /** False when the read stopped at its item cap, so older uses may be missing. */
  complete: Schema.Boolean,
  /** Certain uses first, then the most recent. */
  skills: Schema.Array(ThreadSkillUse),
});
export type ThreadSkillUses = typeof ThreadSkillUses.Type;

export const ThreadSkillUsesSnapshot = Schema.Struct({
  threads: Schema.Array(ThreadSkillUses),
});
export type ThreadSkillUsesSnapshot = typeof ThreadSkillUsesSnapshot.Type;

export class ThreadSkillUsesError extends Schema.TaggedError<ThreadSkillUsesError>()(
  "ThreadSkillUsesError",
  {
    detail: Schema.optional(Schema.String),
  },
) {
  override get message(): string {
    return this.detail ?? "The skills these threads used could not be read. Try again.";
  }
}
