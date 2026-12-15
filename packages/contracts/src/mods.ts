import { Rpc } from "effect/rpc";
import * as Schema from "effect/Schema";

import { EnvironmentAuthorizationError } from "./auth.ts";

/**
 * Studio Mods: small workbench customizations a user drops into
 * `<stateDir>/mods/<name>/` on a Studio host. Every client of that host sees
 * the same set. A mod runs only after the user approves its exact contents
 * (pinned by hash) and its declared permissions.
 */

/** What a mod may ask the host for, beyond drawing its own UI and commands. */
export const MOD_PERMISSIONS = [
  "threads:read",
  "threads:open",
  "specweave:read",
  "usage:read",
  "git:read",
  "artifacts:read",
] as const;
export const ModPermission = Schema.Literals(MOD_PERMISSIONS);
export type ModPermission = typeof ModPermission.Type;

export const MOD_NAME_PATTERN = /^[a-z][a-z0-9-]{0,63}$/u;
export const ModName = Schema.String.check(Schema.isPattern(MOD_NAME_PATTERN));

/** A single module file next to `mod.json`; mods in v1 are one file. */
export const MOD_MAIN_PATTERN = /^(?:\.\/)?[A-Za-z0-9_][A-Za-z0-9_.-]*\.m?js$/u;

/** `<stateDir>/mods/<name>/mod.json` */
export const ModManifest = Schema.Struct({
  name: ModName,
  version: Schema.String.check(Schema.isPattern(/^\d+\.\d+\.\d+(?:[-+][0-9A-Za-z.-]+)?$/u)),
  description: Schema.optionalKey(Schema.String.check(Schema.isMaxLength(200))),
  main: Schema.String.check(Schema.isPattern(MOD_MAIN_PATTERN)),
  permissions: Schema.optionalKey(Schema.Array(ModPermission)),
});
export type ModManifest = typeof ModManifest.Type;

/**
 * - `pending`: never approved on this host.
 * - `approved`: approved at exactly these contents; the only status that runs.
 * - `changed`: approved once, but the files changed since; paused until approved again.
 * - `disabled`: turned off by the user.
 * - `invalid`: the folder cannot be loaded; `problems` says why.
 */
export const ModStatus = Schema.Literals(["pending", "approved", "changed", "disabled", "invalid"]);
export type ModStatus = typeof ModStatus.Type;

export const ModEntry = Schema.Struct({
  /** The folder name; equals the manifest name for a valid mod. */
  name: Schema.String,
  status: ModStatus,
  /** Set by the host only for its bundled examples. */
  starter: Schema.optionalKey(Schema.Boolean),
  version: Schema.optionalKey(Schema.String),
  description: Schema.optionalKey(Schema.String),
  permissions: Schema.Array(ModPermission),
  /** Hash of the manifest and module bytes, which an approval pins. */
  sha256: Schema.optionalKey(Schema.String),
  problems: Schema.Array(Schema.String),
  /** The module source, sent only for an approved mod. */
  source: Schema.optionalKey(Schema.String),
});
export type ModEntry = typeof ModEntry.Type;

export const ModsListResult = Schema.Struct({
  modsDir: Schema.String,
  mods: Schema.Array(ModEntry),
});
export type ModsListResult = typeof ModsListResult.Type;

export const ModsApproveInput = Schema.Struct({
  name: ModName,
  /** The hash the user saw; a mod changed since is not approved. */
  sha256: Schema.String,
});
export type ModsApproveInput = typeof ModsApproveInput.Type;

export const ModsDisableInput = Schema.Struct({ name: ModName });
export type ModsDisableInput = typeof ModsDisableInput.Type;

const ModText = (maximum: number) => Schema.String.check(Schema.isMaxLength(maximum));

/** A task of a SpecWeave increment as a mod with `specweave:read` sees it. */
export const ModSpecweaveTask = Schema.Struct({
  id: ModText(40),
  title: ModText(200),
  status: Schema.Literals([
    "planned",
    "claimed",
    "stale",
    "done",
    "released",
    "skipped",
    "blocked",
  ]),
  /** AC ids the task's line cites. */
  criteria: Schema.Array(ModText(48)).check(Schema.isMaxLength(16)),
  /** When the ledger last changed this task. */
  changedAt: Schema.NullOr(Schema.String),
  /** The block or skip reason, bounded; null otherwise. */
  note: Schema.NullOr(ModText(200)),
});
export type ModSpecweaveTask = typeof ModSpecweaveTask.Type;

/**
 * One SpecWeave increment, read-only. Never paths, spec prose, ledger owners,
 * evidence or the commands a task or verify ran.
 */
export const ModSpecweaveIncrement = Schema.Struct({
  /** The Studio project's title. */
  project: ModText(80),
  id: ModText(160),
  title: Schema.NullOr(ModText(120)),
  /** `metadata.json` status, such as active, planned or completed. */
  status: ModText(32),
  updatedAt: Schema.NullOr(Schema.String),
  /** False when spec.md is missing or names no tasks. */
  readable: Schema.Boolean,
  criteria: Schema.Array(Schema.Struct({ id: ModText(48), text: ModText(300) })).check(
    Schema.isMaxLength(64),
  ),
  tasks: Schema.Array(ModSpecweaveTask).check(Schema.isMaxLength(200)),
  malformedLedgerLines: Schema.Number,
  /** The last `specweave verify` run, from reports/verify.json. */
  verify: Schema.NullOr(Schema.Struct({ ok: Schema.Boolean, ranAt: Schema.String })),
});
export type ModSpecweaveIncrement = typeof ModSpecweaveIncrement.Type;

/** Open increments of this host's projects, plus those closed in the last seven days. */
export const ModSpecweaveResult = Schema.Struct({
  increments: Schema.Array(ModSpecweaveIncrement).check(Schema.isMaxLength(60)),
  /** More increments existed than the summary holds. */
  truncated: Schema.Boolean,
});
export type ModSpecweaveResult = typeof ModSpecweaveResult.Type;

/**
 * Text as a mod may receive it: whitespace collapsed and cut to `maximum`.
 * The summary schemas reject longer text, so builders clip with this first.
 */
export const clipModText = (value: string, maximum: number): string => {
  const text = value.replace(/\s+/gu, " ").trim();
  return text.length > maximum ? `${text.slice(0, maximum - 1)}…` : text;
};

const ModCount = Schema.Number.check(Schema.isBetween({ minimum: 0, maximum: 99_999 }));
const ModPercent = Schema.Number.check(Schema.isBetween({ minimum: 0, maximum: 100 }));

export const MOD_USAGE_MAX_PROVIDERS = 24;
export const MOD_USAGE_MAX_WINDOWS = 8;
export const MOD_USAGE_NAME_LENGTH = 60;

/** One quota window of a provider, such as a five-hour session or a week. */
export const ModUsageWindow = Schema.Struct({
  kind: Schema.Literals(["session", "weekly", "monthly", "other"]),
  label: ModText(MOD_USAGE_NAME_LENGTH),
  usedPercent: ModPercent,
  /** ISO time the window resets, when the provider reports one. */
  resetsAt: Schema.NullOr(ModText(40)),
});
export type ModUsageWindow = typeof ModUsageWindow.Type;

/**
 * Subscription usage of one provider as a mod with `usage:read` sees it. Never
 * the account, its email or login, plan, credits, tokens or any identifier.
 */
export const ModUsageProvider = Schema.Struct({
  name: ModText(MOD_USAGE_NAME_LENGTH),
  /** Null when the last check could not tell. */
  signedIn: Schema.NullOr(Schema.Boolean),
  /** The fullest window's percent; null when the provider reports no windows. */
  usedPercent: Schema.NullOr(ModPercent),
  /** When that fullest window resets. */
  resetsAt: Schema.NullOr(ModText(40)),
  windows: Schema.Array(ModUsageWindow).check(Schema.isMaxLength(MOD_USAGE_MAX_WINDOWS)),
});
export type ModUsageProvider = typeof ModUsageProvider.Type;

export const ModUsageResult = Schema.Struct({
  providers: Schema.Array(ModUsageProvider).check(Schema.isMaxLength(MOD_USAGE_MAX_PROVIDERS)),
  truncated: Schema.Boolean,
});
export type ModUsageResult = typeof ModUsageResult.Type;

export const MOD_GIT_MAX_PROJECTS = 20;
export const MOD_GIT_MAX_PULL_REQUESTS = 12;
export const MOD_GIT_BRANCH_LENGTH = 120;
export const MOD_GIT_TITLE_LENGTH = 160;

export const ModGitPullRequest = Schema.Struct({
  number: Schema.Number.check(Schema.isBetween({ minimum: 1, maximum: 99_999_999 })),
  title: ModText(MOD_GIT_TITLE_LENGTH),
  state: Schema.Literals(["open", "closed", "merged"]),
  draft: Schema.Boolean,
  /** Null when the host reports no checks or they were not read. */
  checks: Schema.NullOr(Schema.Literals(["passing", "failing", "pending"])),
});
export type ModGitPullRequest = typeof ModGitPullRequest.Type;

/**
 * Git state of one project folder as a mod with `git:read` sees it. Never
 * paths, file names, diffs, remotes, URLs, commits or authors.
 */
export const ModGitProject = Schema.Struct({
  /** The Studio project's title. */
  project: ModText(80),
  /** Null on a detached head. */
  branch: Schema.NullOr(ModText(MOD_GIT_BRANCH_LENGTH)),
  ahead: ModCount,
  behind: ModCount,
  changedFiles: ModCount,
  /** Pull requests linked to the project's threads, as the app last read them. */
  pullRequests: Schema.Array(ModGitPullRequest).check(
    Schema.isMaxLength(MOD_GIT_MAX_PULL_REQUESTS),
  ),
  /** Linked pull requests the app has not read yet; nothing is fetched for a mod. */
  unreadPullRequests: ModCount,
});
export type ModGitProject = typeof ModGitProject.Type;

export const ModGitResult = Schema.Struct({
  projects: Schema.Array(ModGitProject).check(Schema.isMaxLength(MOD_GIT_MAX_PROJECTS)),
  truncated: Schema.Boolean,
});
export type ModGitResult = typeof ModGitResult.Type;

export const MOD_ARTIFACTS_MAX_THREADS = 20;
export const MOD_ARTIFACTS_MAX_PER_THREAD = 40;
export const MOD_ARTIFACT_TITLE_LENGTH = 120;

/**
 * What the threads open in this client produced, as a mod with
 * `artifacts:read` sees it: names and kinds. Never paths, URLs, contents or
 * the messages that named them.
 */
const ModArtifactsThread = Schema.Struct({
  thread: ModText(MOD_ARTIFACT_TITLE_LENGTH),
  artifacts: Schema.Array(
    Schema.Struct({ title: ModText(MOD_ARTIFACT_TITLE_LENGTH), kind: ModText(24) }),
  ).check(Schema.isMaxLength(MOD_ARTIFACTS_MAX_PER_THREAD)),
});

export const ModArtifactsResult = Schema.Struct({
  threads: Schema.Array(ModArtifactsThread).check(Schema.isMaxLength(MOD_ARTIFACTS_MAX_THREADS)),
  truncated: Schema.Boolean,
});
export type ModArtifactsResult = typeof ModArtifactsResult.Type;

export class ModsError extends Schema.TaggedError<ModsError>()("ModsError", {
  detail: Schema.String,
  cause: Schema.optional(Schema.Defect()),
}) {
  override get message(): string {
    return this.detail;
  }
}

export const MOD_SUMMARY_RPC_METHODS = {
  modsUsage: "mods.usage",
  modsGit: "mods.git",
} as const;

/** Neither takes input: a mod never chooses what is read. */
export const modSummaryRpcs = [
  Rpc.make(MOD_SUMMARY_RPC_METHODS.modsUsage, {
    payload: Schema.Struct({}),
    success: ModUsageResult,
    error: Schema.Union([ModsError, EnvironmentAuthorizationError]),
  }),
  Rpc.make(MOD_SUMMARY_RPC_METHODS.modsGit, {
    payload: Schema.Struct({}),
    success: ModGitResult,
    error: Schema.Union([ModsError, EnvironmentAuthorizationError]),
  }),
] as const;
