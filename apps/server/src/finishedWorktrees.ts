/**
 * Whether a chat's worktree folder is finished and may go, and if not, why it
 * stays. Pure: the sweep gathers the facts, and both the plan Settings >
 * Machines > Storage shows and the sweep that removes call this one function, so what a
 * person reads is what the sweep then does.
 *
 * A folder holds one worktree, or one per repository of a worktree set; each
 * is a member. Facts of a later, costlier stage (Git in each member, the
 * default branch, the host's pull request, a walk for nested repositories) may
 * be `undefined`: the decision then asks for that stage (`needs`) instead of
 * guessing, and only while a rule that is switched on could still remove the
 * folder. `null` is a fact that could not be read, and it keeps the folder.
 *
 * Rules, preferred in this order when several hold.
 * Under every rule a member with commits on no remote keeps the folder, unless
 * that content is on the default branch.
 *
 * - deleted: every chat using it was deleted ("Delete worktrees with deleted threads").
 * - inactive: its chats are closed and nothing happened for the configured days.
 * - unchanged: its chats are closed, quiet for two days, and no member has commits of its own.
 * - merged or closed: a member's pull request merged or closed, the folder has
 *   been quiet for two days, and every member is merged with its content on the
 *   default branch, closed with nothing unpushed, or has no commits of its own.
 * - on the default branch: every member has no commits of its own, every head
 *   chat is finished, and the folder has been quiet for two days (the merged
 *   rule's switch; reported as "unchanged").
 * - resolved: every head chat is resolved or archived, the folder has been
 *   quiet for two days, and every member is pushed or on the default branch
 *   ("Delete worktrees of resolved chats").
 * - finished and pushed: no chat using it is open, it has been quiet for
 *   seven days, and every member is pushed or on the default branch, under
 *   the resolved rule's switch. Reported as "inactive": older clients on
 *   other machines know only the existing reasons.
 *
 * A head chat is one whose parent does not use the same folder; sub-chats
 * never decide, but one that is not quiet keeps the folder. A head chat is
 * finished when it is resolved, archived, or its last run completed and it
 * waits for nothing; one whose last run failed or was stopped stays open.
 *
 * @module finishedWorktrees
 */
import type {
  StorageCleanupKeepReason,
  StorageCleanupRemoveReason,
} from "@specweave-studio/contracts";

import { elapsedMs, olderThan } from "./failClosedAge.ts";

const DAY_MS = 86_400_000;
const HOUR_MS = 3_600_000;

/** Finished, resolved, archived, and merged chat worktrees stay for two quiet days so recent work can be reopened. */
export const WORKTREE_REOPEN_WINDOW_DAYS = 2;
export const WORKTREE_REOPEN_WINDOW_MS = WORKTREE_REOPEN_WINDOW_DAYS * DAY_MS;

/**
 * A finished chat nobody resolved: its worktree goes after this many quiet
 * days once its work is pushed. A person who has not come back in a week can
 * still resume it, since the branch stays.
 */
export const FINISHED_WORKTREE_QUIET_DAYS = 7;
export const FINISHED_WORKTREE_QUIET_MS = FINISHED_WORKTREE_QUIET_DAYS * DAY_MS;

/** Dependency installs of a kept chat worktree go after this many idle days. */
export const DEPENDENCY_IDLE_DAYS = 3;
export const DEPENDENCY_IDLE_MS = DEPENDENCY_IDLE_DAYS * DAY_MS;

/** Ignored evidence files are copied up to this much per folder; more keeps the folder. */
export const MEDIA_LIMIT_BYTES = 1024 ** 3;
export const MEDIA_LIMIT_FILES = 2_000;

const MEDIA_EXTENSIONS = new Set([
  "mp4",
  "mov",
  "webm",
  "mkv",
  "m4v",
  "wav",
  "mp3",
  "m4a",
  "png",
  "jpg",
  "jpeg",
  "gif",
  "webp",
  "heic",
  "pdf",
]);

/** A recording, screenshot or document worth keeping as evidence, by its extension. */
export function isMediaFile(name: string): boolean {
  const dot = name.lastIndexOf(".");
  return dot > 0 && MEDIA_EXTENSIONS.has(name.slice(dot + 1).toLowerCase());
}

/**
 * An ignored file that is copied to evidence before its folder goes, by its
 * path in its member with forward slashes: media anywhere, anything in a
 * `reports` folder (review reports, run output), and SpecWeave's own local
 * state and logs under `.specweave/`. Nothing else: an ignored file elsewhere
 * can be a credential, and it keeps the folder instead.
 */
export function isEvidenceFile(relative: string): boolean {
  const name = relative.slice(relative.lastIndexOf("/") + 1);
  // A credential is never evidence, wherever it lies: it keeps the folder.
  if (mayHoldSecret(name)) return false;
  return (
    isMediaFile(name) || /(^|\/)reports\/[^/]/.test(relative) || relative.startsWith(".specweave/")
  );
}

/** Hard secret and key filenames that always fail closed, even inside verified build outputs. */
const HARD_SECRET_NAME =
  /^(\.env.*|.*\.(pem|key|p12|pfx|keystore|jks|kdbx)|id_(rsa|dsa|ecdsa|ed25519)(\.pub)?|\.netrc|\.npmrc|\.pypirc|\.git-credentials)$/i;

/**
 * Exact credential/secret/token/password data and config file names that fail
 * closed inside `node_modules` (files and symlinks only — never directories,
 * because SDK packages ship source folders named `credentials/`).
 */
const DEPENDENCY_CREDENTIAL_FILE_NAME =
  /^(credentials|secrets?|tokens?|passwords?)(\.(json|ya?ml|toml|ini|txt|conf|cfg|properties))?$|^(client_secret|service[-_]account)[^/]*\.json$/i;

/** Broad keyword match for credential/token/password files outside compiled artifacts. */
const SECRET_KEYWORD_NAME = /(credential|secret|token|password)/i;

/** Compiled code, declaration, sourcemap, stylesheet, and native object extensions emitted by builds. */
const COMPILED_BUILD_ARTIFACT_EXTENSION =
  /\.(?:[cm]?js|d\.[cm]?ts|map|css|o|d|swiftmodule|swiftdoc|swiftsourceinfo)$/i;

/**
 * Secret/credential check for entries inside `node_modules`: blocks `.env*`,
 * private keys/certificates/keystores (`*.pem`, `*.key`, etc.), rc/credential
 * files, and exact credential/secret/token/password data files (files/symlinks
 * only) while allowing ordinary package source and compiled code names.
 */
export function isDependencySecretEntry(name: string, isDirectory: boolean): boolean {
  if (HARD_SECRET_NAME.test(name)) return true;
  if (isDirectory) return false;
  return DEPENDENCY_CREDENTIAL_FILE_NAME.test(name);
}

export function mayHoldSecret(name: string): boolean {
  return HARD_SECRET_NAME.test(name) || SECRET_KEYWORD_NAME.test(name);
}

/**
 * Secret check for files inside a verified gitignored build-output folder:
 * `.env*`, key/keystore/rc files, and any non-compiled data/config file with
 * secret/credential/token/password in its name fail closed; compiled code,
 * declarations, sourcemaps, styles, and native object files (for example
 * `useSecretsGate-abc.js` or `credentials-manager.d.ts`) are allowed.
 */
export function isBuildOutputSecretFile(name: string): boolean {
  if (HARD_SECRET_NAME.test(name)) return true;
  if (!SECRET_KEYWORD_NAME.test(name)) return false;
  return !COMPILED_BUILD_ARTIFACT_EXTENSION.test(name);
}

/** "finished": not resolved or archived, but its last run completed and nothing is pending. */
export type FinishedChatState = "open" | "finished" | "resolved" | "archived";

export interface FinishedFolderChats {
  /** Chats whose parent does not use this folder. */
  readonly heads: ReadonlyArray<{ readonly title: string; readonly state: FinishedChatState }>;
  /** True when any chat in the folder, sub-chats included, is still open. */
  readonly anyOpen?: boolean;
  /**
   * True when every chat in the folder, open ones included, has a stored row
   * with no run in progress and a shell that waits for nothing. Absent counts
   * as not idle.
   */
  readonly allIdle?: boolean;
  /** The title of the first chat using it, sub-chats included, that is not quiet. */
  readonly notQuiet: string | null;
  /** The newest activity of any chat using it; null when any is unknown. */
  readonly newestActivityAt: number | null;
  /** A head chat's last synced pull request merged or closed (no host lookup). */
  readonly pullRequestFinished: boolean;
}

export interface FinishedPullRequest {
  readonly state: "merged" | "closed" | "open" | "none";
  /** Merged, and merging its HEAD would add nothing to the default branch. */
  readonly contentIntegrated: boolean;
}

export interface FinishedMemberGit {
  /** The branch checked out there; null for a detached HEAD. */
  readonly branch: string | null;
  readonly changes: boolean | null;
  /** New files Git does not track, other members left out. */
  readonly untracked: ReadonlyArray<string> | null;
  /** Names of ignored files that are neither rebuildable nor media. */
  readonly ignoredOther: ReadonlyArray<string> | null;
  /**
   * Generated output folders (worktreeGeneratedOutput.ts) that hold media or
   * test results; they keep the folder instead of going with it.
   */
  readonly generatedWithMedia?: ReadonlyArray<string>;
  /** Ignored media, reports and SpecWeave state, copied to evidence before removal. */
  readonly media: { readonly files: number; readonly bytes: number } | null;
  /** Edits Git status hides (assume-unchanged, skip-worktree). */
  readonly hiddenTrackedChanges: boolean | null;
  /** A stash entry made on its branch. */
  readonly stash: boolean | null;
  /** Commits only its own HEAD reflog reaches; removal deletes that reflog. */
  readonly reflogOnlyCommits: number | null;
  /** Commits on HEAD that no remote-tracking ref has. */
  readonly unpushedCommits: number | null;
  /** Its repository has the chat's branch, so a resumed chat gets the member back. */
  readonly restorable: boolean | null;
  /** A repository inside it that is not a member. */
  readonly nestedRepository: boolean | null | undefined;
  /** HEAD is on the refreshed default branch: no commits of its own. */
  readonly headInDefault: boolean | null | undefined;
  readonly pullRequest: FinishedPullRequest | null | undefined;
}

export interface FinishedMember {
  /** Where it sits in the folder; "" is the folder itself. */
  readonly relativePath: string;
  /** Why its Git registration cannot be trusted; null when it can. */
  readonly registration: string | null;
  /** `git worktree lock` was run on it. */
  readonly locked: boolean;
  readonly git: FinishedMemberGit | undefined;
}

export interface FinishedFolderFacts {
  /** The chats using it; null when only deleted chats recorded it. */
  readonly chats: FinishedFolderChats | null;
  /** Only deleted chats recorded it; their cleanup effects may still run. */
  readonly deleted: { readonly cleanupPending: boolean } | null;
  /** The branch its chats record; null when none does or they disagree. */
  readonly chatBranch: string | null;
  /** Why cleanup must never touch it (outside the worktree folders, holds a project). */
  readonly outOfReach: string | null;
  /** Something about it could not be read (the worktree-set manifest). */
  readonly unreadable: string | null;
  /** An open chat of another folder inside it or around it. */
  readonly openNearby: string | null;
  /** A terminal, live agent session or process working in it. */
  readonly inUse: string | null;
  readonly processesUnknown: boolean;
  /** Entries of a folder whose worktree set has no member yet. */
  readonly looseFiles: number;
  readonly members: ReadonlyArray<FinishedMember>;
}

/** The rules in force for the folder's project. */
export interface FinishedWorktreeRules {
  readonly worktreeAfterDays: number | null;
  readonly worktreeOnMerge: boolean;
  readonly worktreeOnDelete: boolean;
  readonly worktreeUnchanged: boolean;
  /** Off too when the project's worktree cleanup is Off. */
  readonly removeResolvedWorktrees: boolean;
}

export type FinishedWorktreeNeed =
  | "git"
  | "default-branch"
  | "pull-request"
  | "nested-repositories";

export type FinishedWorktreeDecision =
  | {
      readonly action: "remove";
      readonly reason: StorageCleanupRemoveReason;
      readonly detail: string | null;
    }
  | {
      readonly action: "keep";
      readonly reason: StorageCleanupKeepReason;
      readonly detail: string | null;
      /** Facts that may change this answer; gather them and decide again. */
      readonly needs?: FinishedWorktreeNeed;
    };

const keep = (
  reason: StorageCleanupKeepReason,
  detail: string | null,
  needs?: FinishedWorktreeNeed,
): FinishedWorktreeDecision =>
  needs === undefined
    ? { action: "keep", reason, detail }
    : { action: "keep", reason, detail, needs };
const notChecked = (needs: FinishedWorktreeNeed) => keep("unknown", "Not checked yet.", needs);

const label = (member: FinishedMember) =>
  member.relativePath === "" ? "The folder" : member.relativePath;
const plural = (count: number, noun: string) => `${count} ${noun}${count === 1 ? "" : "s"}`;

function keepRecentOrUnknown(
  newestActivityAt: number | null,
  now: number,
): FinishedWorktreeDecision {
  const quiet = elapsedMs(newestActivityAt, now);
  if (quiet === null) return keep("unknown", "When it was last used is unknown, so it is kept.");
  if (quiet >= WORKTREE_REOPEN_WINDOW_MS)
    return keep("unknown", "Its wait window has passed, so it is kept until rechecked.");
  return keep(
    "recent",
    `Quiet for ${plural(Math.floor(quiet / HOUR_MS), "hour")}; it goes after ${plural(WORKTREE_REOPEN_WINDOW_DAYS, "day")}.`,
  );
}

/**
 * Why idle gitignored dependencies (`node_modules`) may not be pruned from a
 * kept chat worktree now, or null when they may: project cleanup must be
 * enabled, no liveness or registration blocker may hold, every chat on the
 * folder (sub-chats included) must be finished, resolved or archived, or open
 * but idle with no run in progress, and the folder must have been quiet for
 * three days.
 */
export function dependencyPruneBlocker(
  facts: FinishedFolderFacts,
  rules: FinishedWorktreeRules,
  now: number,
): string | null {
  const cleanupEnabled =
    rules.worktreeOnMerge ||
    rules.removeResolvedWorktrees ||
    rules.worktreeOnDelete ||
    rules.worktreeUnchanged ||
    rules.worktreeAfterDays !== null;
  if (!cleanupEnabled) return "Worktree cleanup is off for its project.";
  if (facts.outOfReach !== null) return facts.outOfReach;
  if (facts.unreadable !== null) return facts.unreadable;
  if (facts.openNearby !== null) return facts.openNearby;
  if (facts.inUse !== null) return facts.inUse;
  if (facts.processesUnknown) return "The list of running processes could not be read.";
  if (facts.members.length === 0) return "It has no worktree.";
  if (facts.members.some((member) => member.registration !== null || member.locked))
    return "A worktree in it is locked or its registration cannot be trusted.";
  if (facts.deleted !== null) return "Its chat was deleted.";
  const chats = facts.chats;
  if (chats === null || chats.heads.length === 0) return "No chat records it.";
  if (chats.notQuiet !== null) return `${chats.notQuiet} is not finished.`;
  // An open chat counts only when every chat of the folder is known idle: an
  // open state also stands for a run in progress or a chat whose row is missing.
  if (
    chats.allIdle !== true &&
    (chats.anyOpen === true || chats.heads.some((head) => head.state === "open"))
  )
    return "A chat using it is open and not known to be idle.";
  if (!olderThan(chats.newestActivityAt, DEPENDENCY_IDLE_MS, now))
    return `Used within the last ${plural(DEPENDENCY_IDLE_DAYS, "day")}, or when is unknown.`;
  return null;
}

export function isChatWorktreeDependenciesPrunable(
  facts: FinishedFolderFacts,
  rules: FinishedWorktreeRules,
  now: number,
): boolean {
  return dependencyPruneBlocker(facts, rules, now) === null;
}

/** Content a removal would lose, in every member; null when nothing does. */
function contentKeep(
  member: FinishedMember,
  git: FinishedMemberGit,
  chatBranch: string,
): FinishedWorktreeDecision | null {
  const name = label(member);
  if (
    git.changes === null ||
    git.untracked === null ||
    git.ignoredOther === null ||
    git.media === null ||
    git.hiddenTrackedChanges === null ||
    git.restorable === null
  )
    return keep("unknown", `${name}: Git gave no answer.`);
  // The folder's own worktree must hold the chat's branch: resume restores that one.
  if (member.relativePath === "" && git.branch !== chatBranch)
    return keep(
      "unknown",
      `${name} has ${git.branch ?? "no branch"} checked out; its chat records ${chatBranch}.`,
    );
  if (git.changes) return keep("changes", `${name}: files changed and not committed.`);
  if (git.untracked.length > 0)
    return keep(
      "untracked",
      `${name}: ${plural(git.untracked.length, "new file")}, such as ${git.untracked[0]}.`,
    );
  if (git.hiddenTrackedChanges)
    return keep("nested-work", `${name}: changes that Git status hides.`);
  const generatedWithMedia = git.generatedWithMedia ?? [];
  if (generatedWithMedia.length > 0)
    return keep(
      "media",
      `${name}: build output that holds media or test results, such as ${generatedWithMedia[0]}.`,
    );
  if (git.ignoredOther.length > 0)
    return keep(
      "ignored-files",
      `${name}: ${plural(git.ignoredOther.length, "ignored file")} that may hold data, such as ${git.ignoredOther[0]}.`,
    );
  if (!git.restorable)
    return keep(
      "unknown",
      `${name}: its repository no longer has ${chatBranch}, so a resumed chat could not get it back.`,
    );
  return null;
}

/** Content on the default branch: an ancestor, or a merged pull request that adds nothing. */
const integrated = (git: FinishedMemberGit) =>
  git.headInDefault === true || git.pullRequest?.contentIntegrated === true;

/** What happens to one folder now. `needs` asks for more facts before answering. */
export function decideFinishedWorktree(
  facts: FinishedFolderFacts,
  rules: FinishedWorktreeRules,
  now: number,
): FinishedWorktreeDecision {
  // Nothing in a folder whose registration points elsewhere is trusted, not even to read it.
  for (const member of facts.members)
    if (member.registration !== null)
      return keep("broken-registration", `${label(member)}: ${member.registration}`);
  if (facts.unreadable !== null) return keep("unknown", facts.unreadable);
  if (facts.outOfReach !== null) return keep("no-rule", facts.outOfReach);

  const chats = facts.chats;
  if (facts.deleted?.cleanupPending)
    return keep("running", "Its deleted chat's cleanup has not finished.");
  if (chats?.notQuiet != null) return keep("running", `${chats.notQuiet} is not finished.`);
  if (facts.openNearby !== null) return keep("open", facts.openNearby);
  if (facts.inUse !== null) return keep("in-use", facts.inUse);
  if (facts.processesUnknown)
    return keep("unknown", "The list of running processes could not be read.");
  if (facts.looseFiles > 0)
    return keep("untracked", `${plural(facts.looseFiles, "file")} outside any repository.`);
  for (const member of facts.members)
    if (member.locked) return keep("in-use", `${label(member)} is locked (git worktree lock).`);
  const chatBranch = facts.chatBranch;
  if (chatBranch === null) return keep("unknown", "Its chats record no branch, or different ones.");

  const heads = chats?.heads ?? [];
  const openHead = heads.find((head) => head.state === "open");
  const unclosedHead = heads.find((head) => head.state !== "resolved" && head.state !== "archived");
  const headsClosed = heads.length > 0 && unclosedHead === undefined;
  /** Every head chat is finished, resolved or archived. */
  const headsFinished = heads.length > 0 && openHead === undefined;
  const newestActivityAt = chats?.newestActivityAt ?? null;
  const quietLongEnough = olderThan(newestActivityAt, WORKTREE_REOPEN_WINDOW_MS, now);
  const byInactive =
    headsClosed &&
    rules.worktreeAfterDays !== null &&
    olderThan(newestActivityAt, rules.worktreeAfterDays * DAY_MS, now);
  // Finished, resolved or archived, nothing open even among sub-chats, and a
  // week without use: the finished-and-pushed rule may apply.
  const finishedLongAgo =
    facts.deleted === null &&
    rules.removeResolvedWorktrees &&
    headsFinished &&
    chats?.anyOpen === false &&
    olderThan(newestActivityAt, FINISHED_WORKTREE_QUIET_MS, now);
  // Settled before any Git command: most folders belong to chats still at work.
  if (facts.deleted !== null && !rules.worktreeOnDelete)
    return keep("no-rule", "Its chat was deleted, and deleting those worktrees is off.");
  if (openHead !== undefined && !(rules.worktreeOnMerge && quietLongEnough)) {
    if (rules.worktreeOnMerge) {
      if (newestActivityAt === null || newestActivityAt > now) {
        return keepRecentOrUnknown(newestActivityAt, now);
      }
      if (chats?.pullRequestFinished === true && facts.members.length > 0) {
        if (facts.members.some((member) => member.git === undefined)) {
          return notChecked("git");
        }
        if (facts.members.some((member) => member.git!.headInDefault === undefined)) {
          return notChecked("default-branch");
        }
        if (
          facts.members.some(
            (member) => member.git!.branch !== null && member.git!.pullRequest === undefined,
          )
        ) {
          return notChecked("pull-request");
        }
      }
      const hasVerifiedPrFacts =
        facts.members.length > 0 &&
        facts.members.every(
          (member) =>
            member.git !== undefined &&
            (member.git.branch === null ||
              member.git.headInDefault === true ||
              member.git.pullRequest !== undefined),
        );
      const prKnownFinished =
        hasVerifiedPrFacts &&
        facts.members.some(
          (member) =>
            member.git !== undefined &&
            member.git.branch !== null &&
            (member.git.pullRequest?.state === "merged" ||
              member.git.pullRequest?.state === "closed"),
        ) &&
        facts.members.every(
          (member) =>
            member.git !== undefined &&
            (member.git.branch === null ||
              member.git.headInDefault === true ||
              member.git.pullRequest?.state === "merged" ||
              member.git.pullRequest?.state === "closed"),
        );
      if (prKnownFinished) {
        return keepRecentOrUnknown(newestActivityAt, now);
      }
    }
    return keep(
      "open",
      rules.worktreeOnMerge
        ? `${openHead.title} is open; checked again after ${WORKTREE_REOPEN_WINDOW_DAYS} quiet days.`
        : `${openHead.title} is open.`,
    );
  }
  // A finished chat that is not resolved goes under the merged rule, or after
  // a quiet week under the finished-and-pushed rule.
  if (unclosedHead !== undefined && !rules.worktreeOnMerge && !finishedLongAgo)
    return keep(
      "no-rule",
      `${unclosedHead.title} is finished but not resolved, and deleting merged worktrees is off.`,
    );
  if (
    facts.deleted === null &&
    rules.worktreeAfterDays === null &&
    !rules.worktreeUnchanged &&
    !rules.worktreeOnMerge &&
    !rules.removeResolvedWorktrees
  )
    return keep("no-rule", "No cleanup rule that is switched on covers it.");
  // Resolved, archived, merged, closed, and unchanged worktrees stay for two
  // quiet days so recent work can be reopened. Explicit `worktreeAfterDays`
  // keeps its configured threshold when it has already elapsed.
  if (
    facts.deleted === null &&
    !byInactive &&
    !quietLongEnough &&
    (rules.worktreeUnchanged || rules.worktreeOnMerge || rules.removeResolvedWorktrees)
  )
    return keepRecentOrUnknown(newestActivityAt, now);

  const gits: Array<{ readonly member: FinishedMember; readonly git: FinishedMemberGit }> = [];
  for (const member of facts.members) {
    if (member.git === undefined) return notChecked("git");
    gits.push({ member, git: member.git });
  }
  for (const { member, git } of gits) {
    const content = contentKeep(member, git, chatBranch);
    if (content !== null) return content;
  }
  const media = gits.reduce(
    (total, { git }) => ({
      files: total.files + (git.media?.files ?? 0),
      bytes: total.bytes + (git.media?.bytes ?? 0),
    }),
    { files: 0, bytes: 0 },
  );
  if (media.files > MEDIA_LIMIT_FILES || media.bytes > MEDIA_LIMIT_BYTES)
    return keep(
      "media",
      `${plural(media.files, "file")} to keep, ${(media.bytes / 1024 ** 3).toFixed(1)} GB: more than is copied to evidence automatically.`,
    );

  let applied: {
    readonly reason: StorageCleanupRemoveReason;
    readonly detail: string;
  } | null = null;
  let unpushedBlocker: string | null = null;
  let unknownHistory: string | null = null;

  if (facts.deleted !== null && rules.worktreeOnDelete) {
    applied = { reason: "deleted", detail: "Its chat was deleted." };
  } else if (byInactive && rules.worktreeAfterDays !== null) {
    applied = {
      reason: "inactive",
      detail: `Nothing happened in it for ${plural(rules.worktreeAfterDays, "day")}.`,
    };
  }
  if (
    applied === null &&
    headsClosed &&
    quietLongEnough &&
    rules.worktreeUnchanged &&
    gits.length > 0
  ) {
    if (gits.some(({ git }) => git.headInDefault === undefined))
      return notChecked("default-branch");
    if (gits.every(({ git }) => git.headInDefault === true))
      applied = { reason: "unchanged", detail: "No commits of its own." };
  }
  // Resolved chats with everything pushed go under the resolved rule, which
  // asks the host nothing: one lookup per finished folder on every sweep is
  // what exhausts a host's rate limit.
  const resolvedAndPushed =
    facts.deleted === null &&
    headsClosed &&
    quietLongEnough &&
    rules.removeResolvedWorktrees &&
    gits.every(({ git }) => git.unpushedCommits === 0);
  if (
    applied === null &&
    !resolvedAndPushed &&
    facts.deleted === null &&
    rules.worktreeOnMerge &&
    gits.length > 0 &&
    quietLongEnough
  ) {
    if (gits.some(({ git }) => git.headInDefault === undefined))
      return notChecked("default-branch");
    // Nothing of its own and no pull request its chats know as finished: the
    // host is not asked. It goes once it has been quiet, so a chat that only
    // answered a question keeps its folder while the person may still reply.
    const nothingOfItsOwn =
      headsFinished &&
      !headsClosed &&
      gits.every(({ git }) => git.headInDefault === true) &&
      chats?.pullRequestFinished !== true;
    if (nothingOfItsOwn) {
      applied = { reason: "unchanged", detail: "Everything in it is on the default branch." };
    } else if (gits.some(({ git }) => git.branch !== null && git.pullRequest === undefined))
      return notChecked("pull-request");
  }
  if (
    applied === null &&
    !resolvedAndPushed &&
    facts.deleted === null &&
    rules.worktreeOnMerge &&
    gits.length > 0 &&
    quietLongEnough &&
    gits.every(({ git }) => git.branch === null || git.pullRequest !== undefined)
  ) {
    const state = (git: FinishedMemberGit) => (git.branch === null ? null : git.pullRequest?.state);
    const finished = gits.some(({ git }) => state(git) === "merged" || state(git) === "closed");
    const everyDone = gits.every(
      ({ git }) =>
        git.headInDefault === true ||
        (state(git) === "merged" && integrated(git)) ||
        (state(git) === "closed" && git.unpushedCommits === 0),
    );
    const merged = gits.some(({ git }) => state(git) === "merged");
    if (finished && everyDone) {
      applied = {
        reason: merged ? "merged" : "closed",
        detail: merged
          ? "Its pull request merged."
          : "Its pull request closed and every commit is on the remote.",
      };
    }
  }
  if (
    applied === null &&
    facts.deleted === null &&
    rules.removeResolvedWorktrees &&
    headsClosed &&
    quietLongEnough
  ) {
    let pushed = true;
    for (const { member, git } of gits) {
      if (git.unpushedCommits === null) {
        unknownHistory ??= `${label(member)}: its unpushed commits could not be counted.`;
        pushed = false;
      } else if (git.unpushedCommits > 0) {
        if (git.headInDefault === undefined) return notChecked("default-branch");
        if (git.headInDefault !== true && git.branch !== null && git.pullRequest === undefined)
          return notChecked("pull-request");
        if (!integrated(git)) {
          unpushedBlocker ??= `${label(member)}: ${plural(git.unpushedCommits, "commit")} on no remote.`;
          pushed = false;
        }
      }
    }
    if (pushed) {
      const head = heads[0]!;
      applied = {
        reason: "resolved",
        detail:
          heads.length === 1
            ? `${head.title} is ${head.state}.`
            : "Its chats are resolved or archived.",
      };
    }
  }
  // The same proof as the resolved rule, for a chat that finished and was left
  // alone for a week. Every check below still applies.
  if (applied === null && finishedLongAgo) {
    let pushed = true;
    for (const { member, git } of gits) {
      if (git.unpushedCommits === null) {
        unknownHistory ??= `${label(member)}: its unpushed commits could not be counted.`;
        pushed = false;
      } else if (git.unpushedCommits > 0) {
        if (git.headInDefault === undefined) return notChecked("default-branch");
        if (git.headInDefault !== true && git.branch !== null && git.pullRequest === undefined)
          return notChecked("pull-request");
        if (!integrated(git)) {
          unpushedBlocker ??= `${label(member)}: ${plural(git.unpushedCommits, "commit")} on no remote.`;
          pushed = false;
        }
      }
    }
    if (pushed && gits.length > 0)
      applied = {
        reason: "inactive",
        detail: `Its chat finished, its work is pushed, and it has been quiet for ${plural(FINISHED_WORKTREE_QUIET_DAYS, "day")}.`,
      };
  }

  if (applied !== null) {
    // The branch stays, so removal deletes no commit; but commits on no remote
    // exist on this machine only, and every rule keeps the folder for them.
    for (const { member, git } of gits) {
      if (git.unpushedCommits === null)
        return keep("unknown", `${label(member)}: its unpushed commits could not be counted.`);
      if (git.unpushedCommits === 0) continue;
      if (git.headInDefault === undefined) return notChecked("default-branch");
      if (git.headInDefault !== true && git.branch !== null && git.pullRequest === undefined)
        return notChecked("pull-request");
      if (!integrated(git))
        return keep(
          "unpushed",
          `${label(member)}: ${plural(git.unpushedCommits, "commit")} on no remote.`,
        );
    }
    // Walked last: a walk through every untracked and ignored folder is slow.
    for (const { member, git } of gits) {
      if (git.nestedRepository === undefined) return notChecked("nested-repositories");
      if (git.nestedRepository === null)
        return keep("unknown", `${label(member)}: its folders could not be fully checked.`);
      if (git.nestedRepository)
        return keep("nested-work", `${label(member)}: another repository is inside it.`);
    }
    for (const { member, git } of gits) {
      if (git.reflogOnlyCommits === null)
        return keep("unknown", `${label(member)}: its commit history could not be read.`);
      if (git.reflogOnlyCommits > 0)
        return keep(
          "unpushed",
          `${label(member)}: ${plural(git.reflogOnlyCommits, "commit")} that only its own history reaches.`,
        );
      // The stash is the repository's, so removal loses nothing; a person who
      // stashed on this branch may still mean to come back to the folder.
      if (git.stash !== false)
        return git.stash === null
          ? keep("unknown", `${label(member)}: its stash could not be read.`)
          : keep("stash", `${label(member)}: a stash entry made on ${git.branch ?? chatBranch}.`);
    }
    return { action: "remove", reason: applied.reason, detail: applied.detail };
  }

  // A host that gave no answer is why nothing applied: say so, not "open" or "unpushed".
  const silentHost = gits.find(({ git }) => git.pullRequest === null);
  if (silentHost !== undefined)
    return keep(
      "unknown",
      `${label(silentHost.member)}: the Git host gave no answer about its pull request.`,
    );
  if (openHead !== undefined) return keep("open", `${openHead.title} is open.`);
  if (unpushedBlocker !== null) return keep("unpushed", unpushedBlocker);
  if (unknownHistory !== null) return keep("unknown", unknownHistory);
  if (unclosedHead !== undefined && rules.worktreeOnMerge)
    return keep("open", `${unclosedHead.title} is finished, but its work is not merged.`);
  return keep("no-rule", "No cleanup rule that is switched on covers it.");
}
