import * as Schema from "effect/Schema";

import { TrimmedNonEmptyString } from "./baseSchemas.ts";

/**
 * How a skill use was detected. `skill_file_read` is a read of a `SKILL.md`,
 * not a certain use. Kept in step with `@specweave-studio/shared/skillUse`.
 */
export const SkillUseKind = Schema.Literals([
  "skill_tool",
  "acp_skill",
  "activate_skill",
  "read_skill",
  "skill_file_read",
]);
export type SkillUseKind = typeof SkillUseKind.Type;

/**
 * The skill a tool item used, resolved when the item reached the server. The
 * folder, version and hash are null when the skill could not be resolved then.
 */
export const SkillUseStamp = Schema.Struct({
  name: TrimmedNonEmptyString,
  kind: SkillUseKind,
  /** The `SKILL.md` path or skill folder. */
  path: Schema.NullOr(TrimmedNonEmptyString),
  /** The version the skill file names. */
  version: Schema.NullOr(TrimmedNonEmptyString),
  /** The content hash of the skill at use. */
  digest: Schema.NullOr(TrimmedNonEmptyString),
});
export type SkillUseStamp = typeof SkillUseStamp.Type;
