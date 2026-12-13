import { describe, expect, it } from "vite-plus/test";

import {
  decideFinishedWorktree,
  type FinishedFolderFacts,
  type FinishedMember,
  type FinishedMemberGit,
  type FinishedWorktreeRules,
  isBuildOutputSecretFile,
  isChatWorktreeDependenciesPrunable,
  isEvidenceFile,
  isMediaFile,
  DEPENDENCY_IDLE_MS,
  FINISHED_WORKTREE_QUIET_MS,
  MEDIA_LIMIT_BYTES,
  WORKTREE_REOPEN_WINDOW_MS,
} from "./finishedWorktrees.ts";

const HOUR = 3_600_000;
const DAY = 24 * HOUR;
const NOW = Date.parse("2026-11-16T12:00:00.000Z");

const git = (overrides: Partial<FinishedMemberGit> = {}): FinishedMemberGit => ({
  branch: "feature",
  changes: false,
  untracked: [],
  ignoredOther: [],
  media: { files: 0, bytes: 0 },
  hiddenTrackedChanges: false,
  stash: false,
  reflogOnlyCommits: 0,
  unpushedCommits: 0,
  restorable: true,
  nestedRepository: false,
  headInDefault: false,
  pullRequest: { state: "open", contentIntegrated: false },
  ...overrides,
});

const member = (
  overrides: Partial<FinishedMemberGit> = {},
  relativePath = "",
  extra: Partial<FinishedMember> = {},
): FinishedMember => ({
  relativePath,
  registration: null,
  locked: false,
  git: git(overrides),
  ...extra,
});

const folder = (overrides: Partial<FinishedFolderFacts> = {}): FinishedFolderFacts => ({
  chats: {
    heads: [{ title: "Worker", state: "resolved" }],
    notQuiet: null,
    newestActivityAt: NOW - WORKTREE_REOPEN_WINDOW_MS,
    pullRequestFinished: false,
  },
  deleted: null,
  chatBranch: "feature",
  outOfReach: null,
  unreadable: null,
  openNearby: null,
  inUse: null,
  processesUnknown: false,
  looseFiles: 0,
  members: [member()],
  ...overrides,
});

const openChat = (activityAgoMs: number | null, pullRequestFinished = true) => ({
  heads: [{ title: "Worker", state: "open" as const }],
  notQuiet: null,
  newestActivityAt: activityAgoMs === null ? null : NOW - activityAgoMs,
  pullRequestFinished,
});

const rules = (overrides: Partial<FinishedWorktreeRules> = {}): FinishedWorktreeRules => ({
  worktreeAfterDays: null,
  worktreeOnMerge: true,
  worktreeOnDelete: false,
  worktreeUnchanged: false,
  removeResolvedWorktrees: true,
  ...overrides,
});

const merged = { state: "merged" as const, contentIntegrated: true };
const closed = { state: "closed" as const, contentIntegrated: false };

describe("finished worktree decision", () => {
  it.each([
    [
      "deleted: every chat deleted, with the delete rule",
      folder({
        chats: null,
        deleted: { cleanupPending: false },
      }),
      rules({ worktreeOnDelete: true }),
      "deleted",
    ],
    [
      "inactive: closed chats quiet for the configured days even inside the 2-day window",
      folder({ chats: { ...folder().chats!, newestActivityAt: NOW - DAY } }),
      rules({ worktreeAfterDays: 1, removeResolvedWorktrees: false }),
      "inactive",
    ],
    [
      "inactive: unpushed commits whose content is on the default branch",
      folder({
        chats: { ...folder().chats!, newestActivityAt: NOW - DAY },
        members: [member({ unpushedCommits: 2, pullRequest: merged })],
      }),
      rules({ worktreeAfterDays: 1, removeResolvedWorktrees: false, worktreeOnMerge: false }),
      "inactive",
    ],
    [
      "unchanged: closed chats quiet for two days and no commits of its own",
      folder({ members: [member({ headInDefault: true })] }),
      rules({ worktreeUnchanged: true }),
      "unchanged",
    ],
    [
      "merged: a resolved chat's merged pull request with its content on the default branch",
      folder({ members: [member({ unpushedCommits: 4, pullRequest: merged })] }),
      rules({ removeResolvedWorktrees: false }),
      "merged",
    ],
    [
      "closed: a closed pull request with every commit pushed",
      folder({ members: [member({ pullRequest: closed })] }),
      rules({ removeResolvedWorktrees: false }),
      "closed",
    ],
    [
      "merged: an open chat quiet for two days",
      folder({
        chats: openChat(WORKTREE_REOPEN_WINDOW_MS),
        members: [member({ pullRequest: merged })],
      }),
      rules(),
      "merged",
    ],
    [
      "resolved: a resolved chat with an open pull request and everything pushed",
      folder(),
      rules(),
      "resolved",
    ],
    [
      "resolved: an archived chat whose unpushed commits are on the default branch",
      folder({
        chats: { ...folder().chats!, heads: [{ title: "Worker", state: "archived" }] },
        members: [member({ unpushedCommits: 2, headInDefault: true })],
      }),
      rules(),
      "resolved",
    ],
    [
      "resolved: two repositories, both pushed",
      folder({ members: [member(), member({ branch: "other" }, "repositories/a/b")] }),
      rules(),
      "resolved",
    ],
  ] as const)("removes it when %s", (_name, facts, rulesInForce, reason) => {
    expect(decideFinishedWorktree(facts, rulesInForce, NOW)).toMatchObject({
      action: "remove",
      reason,
    });
  });

  it.each([
    [
      "broken-registration",
      folder({
        chats: openChat(DAY),
        members: [member({}, "", { registration: "It points elsewhere." })],
      }),
      rules(),
    ],
    ["running", folder({ chats: { ...folder().chats!, notQuiet: "Review" } }), rules()],
    [
      "running",
      folder({ chats: null, deleted: { cleanupPending: true } }),
      rules({ worktreeOnDelete: true }),
    ],
    ["open", folder({ chats: openChat(2 * DAY, false) }), rules()],
    ["open", folder({ openNearby: "Another chat works in a folder inside it." }), rules()],
    [
      "recent",
      folder({ chats: openChat(47 * HOUR), members: [member({ pullRequest: merged })] }),
      rules(),
    ],
    ["recent", folder({ chats: { ...folder().chats!, newestActivityAt: NOW - DAY } }), rules()],
    [
      "recent",
      folder({
        chats: {
          heads: [{ title: "Worker", state: "archived" }],
          notQuiet: null,
          newestActivityAt: NOW - 47 * HOUR,
          pullRequestFinished: true,
        },
        members: [member({ pullRequest: merged })],
      }),
      rules(),
    ],
    // When it was last used could not be read or is in the future.
    [
      "unknown",
      folder({ chats: openChat(null), members: [member({ pullRequest: merged })] }),
      rules(),
    ],
    ["unknown", folder({ chats: { ...folder().chats!, newestActivityAt: null } }), rules()],
    ["unknown", folder({ chats: { ...folder().chats!, newestActivityAt: NOW + HOUR } }), rules()],
    ["changes", folder({ members: [member({ changes: true })] }), rules()],
    ["untracked", folder({ members: [member({ untracked: ["notes.md"] })] }), rules()],
    ["untracked", folder({ members: [], looseFiles: 2 }), rules()],
    [
      "unpushed",
      folder({
        members: [
          member({ unpushedCommits: 1, pullRequest: { state: "none", contentIntegrated: false } }),
        ],
      }),
      rules(),
    ],
    ["unpushed", folder({ members: [member({ reflogOnlyCommits: 1 })] }), rules()],
    ["stash", folder({ members: [member({ stash: true })] }), rules()],
    ["ignored-files", folder({ members: [member({ ignoredOther: [".env"] })] }), rules()],
    [
      "media",
      folder({ members: [member({ media: { files: 3, bytes: MEDIA_LIMIT_BYTES + 1 } })] }),
      rules(),
    ],
    ["in-use", folder({ inUse: "A process works in it." }), rules()],
    ["in-use", folder({ members: [member({}, "", { locked: true })] }), rules()],
    ["nested-work", folder({ members: [member({ hiddenTrackedChanges: true })] }), rules()],
    ["nested-work", folder({ members: [member({ nestedRepository: true })] }), rules()],
    ["no-rule", folder({ outOfReach: "It is outside the app's worktree folders." }), rules()],
    ["no-rule", folder(), rules({ worktreeOnMerge: false, removeResolvedWorktrees: false })],
    ["no-rule", folder({ chats: null, deleted: { cleanupPending: false } }), rules()],
    ["unknown", folder({ processesUnknown: true }), rules()],
    ["unknown", folder({ members: [member({ changes: null })] }), rules()],
    ["unknown", folder({ members: [member({ branch: "elsewhere" })] }), rules()],
    ["unknown", folder({ chatBranch: null }), rules()],
    ["unknown", folder({ members: [member({ restorable: false }, "repositories/a/b")] }), rules()],
    ["unknown", folder({ unreadable: "The worktree-set manifest could not be read." }), rules()],
  ] as const)("keeps it as %s", (reason, facts, rulesInForce) => {
    const decision = decideFinishedWorktree(facts, rulesInForce, NOW);
    expect(decision).toMatchObject({ action: "keep", reason });
    expect("needs" in decision).toBe(false);
  });

  it("keeps a closed pull request's folder with an unpushed commit, and any folder with a stash", () => {
    const unpushedClosed = folder({
      members: [member({ unpushedCommits: 1, pullRequest: closed })],
    });
    expect(decideFinishedWorktree(unpushedClosed, rules(), NOW)).toMatchObject({
      action: "keep",
      reason: "unpushed",
    });
    const stashedOpen = folder({
      chats: openChat(2 * DAY + HOUR),
      members: [member({ pullRequest: merged, stash: true })],
    });
    expect(decideFinishedWorktree(stashedOpen, rules(), NOW)).toMatchObject({ reason: "stash" });
    // Under every rule, the ones that removed folders before this one included.
    const stashedResolvedMerged = folder({
      members: [member({ pullRequest: merged, stash: true })],
    });
    expect(decideFinishedWorktree(stashedResolvedMerged, rules(), NOW)).toMatchObject({
      action: "keep",
      reason: "stash",
    });
    const stashedDeleted = folder({
      chats: null,
      deleted: { cleanupPending: false },
      members: [member({ stash: true })],
    });
    expect(
      decideFinishedWorktree(stashedDeleted, rules({ worktreeOnDelete: true }), NOW),
    ).toMatchObject({ action: "keep", reason: "stash" });
    const unreadableStash = folder({ members: [member({ pullRequest: merged, stash: null })] });
    expect(decideFinishedWorktree(unreadableStash, rules(), NOW)).toMatchObject({
      action: "keep",
      reason: "unknown",
    });
  });

  it("needs one merged or closed member, and every other one finished, to remove a set", () => {
    const facts = (second: Partial<FinishedMemberGit>) =>
      folder({
        chats: openChat(2 * DAY + HOUR),
        members: [member({ pullRequest: merged }), member(second, "repositories/a/b")],
      });
    expect(
      decideFinishedWorktree(
        facts({ pullRequest: { state: "none", contentIntegrated: false }, headInDefault: true }),
        rules(),
        NOW,
      ),
    ).toMatchObject({ action: "remove", reason: "merged" });
    expect(
      decideFinishedWorktree(
        facts({ pullRequest: { state: "open", contentIntegrated: false } }),
        rules(),
        NOW,
      ),
    ).toMatchObject({ action: "keep", reason: "open" });
    expect(
      decideFinishedWorktree(
        folder({
          chats: openChat(2 * DAY + HOUR),
          members: [
            member({
              pullRequest: { state: "none", contentIntegrated: false },
              headInDefault: true,
            }),
          ],
        }),
        rules(),
        NOW,
      ),
    ).toMatchObject({ action: "keep", reason: "open" });
  });

  it("asks for each costlier fact only while a rule could still remove the folder", () => {
    const unread = (overrides: Partial<FinishedMemberGit>) =>
      folder({ chats: openChat(2 * DAY + HOUR), members: [member(overrides)] });
    expect(
      decideFinishedWorktree(
        folder({ members: [member({}, "", { git: undefined })] }),
        rules(),
        NOW,
      ),
    ).toMatchObject({ needs: "git" });
    expect(
      decideFinishedWorktree(unread({ headInDefault: undefined }), rules(), NOW),
    ).toMatchObject({
      needs: "default-branch",
    });
    expect(decideFinishedWorktree(unread({ pullRequest: undefined }), rules(), NOW)).toMatchObject({
      needs: "pull-request",
    });
    expect(
      decideFinishedWorktree(
        unread({ pullRequest: merged, nestedRepository: undefined }),
        rules(),
        NOW,
      ),
    ).toMatchObject({ needs: "nested-repositories" });
    // An open chat at work (no finished PR snapshot) needs no Git command and no host lookup at all.
    expect(
      decideFinishedWorktree(
        folder({ chats: openChat(HOUR, false), members: [member({}, "", { git: undefined })] }),
        rules(),
        NOW,
      ),
    ).toEqual({
      action: "keep",
      reason: "open",
      detail: "Worker is open; checked again after 2 quiet days.",
    });
    // A resolved chat inside the two-day reopen window needs no Git command either.
    expect(
      decideFinishedWorktree(
        folder({
          chats: { ...folder().chats!, newestActivityAt: NOW - DAY },
          members: [member({}, "", { git: undefined })],
        }),
        rules(),
        NOW,
      ),
    ).toEqual({
      action: "keep",
      reason: "recent",
      detail: "Quiet for 24 hours; it goes after 2 days.",
    });
    // A resolved, pushed folder past the two-day reopen window needs no host lookup.
    expect(
      decideFinishedWorktree(
        folder({ members: [member({ pullRequest: undefined, headInDefault: undefined })] }),
        rules({ worktreeOnMerge: false }),
        NOW,
      ),
    ).toMatchObject({ action: "remove", reason: "resolved" });
  });

  it.each([
    [
      "a deleted chat's folder",
      folder({
        chats: null,
        deleted: { cleanupPending: false },
        members: [member({ unpushedCommits: 3 })],
      }),
      rules({ worktreeOnDelete: true }),
    ],
    [
      "a folder nothing happened in for the configured days",
      folder({ members: [member({ unpushedCommits: 2 })] }),
      rules({ worktreeAfterDays: 1, removeResolvedWorktrees: false }),
    ],
    [
      "a merged folder with a later commit",
      folder({
        members: [
          member({
            unpushedCommits: 1,
            pullRequest: { state: "merged", contentIntegrated: false },
          }),
        ],
      }),
      rules({ worktreeAfterDays: 1 }),
    ],
  ] as const)(
    "keeps %s for commits that are on no remote, under every rule",
    (_name, facts, rulesInForce) => {
      expect(decideFinishedWorktree(facts, rulesInForce, NOW)).toMatchObject({
        action: "keep",
        reason: "unpushed",
      });
    },
  );

  it("keeps a folder whose unpushed commits could not be counted, under every rule", () => {
    expect(
      decideFinishedWorktree(
        folder({
          chats: null,
          deleted: { cleanupPending: false },
          members: [member({ unpushedCommits: null })],
        }),
        rules({ worktreeOnDelete: true }),
        NOW,
      ),
    ).toMatchObject({ action: "keep", reason: "unknown" });
  });

  it("asks the host nothing for a resolved chat with everything pushed", () => {
    // The resolved rule covers it, so no pull request lookup is needed.
    expect(
      decideFinishedWorktree(
        folder({ members: [member({ pullRequest: undefined, headInDefault: undefined })] }),
        rules(),
        NOW,
      ),
    ).toMatchObject({ action: "remove", reason: "resolved" });
  });

  it("prefers deleted, then inactive, then unchanged, then merged, then resolved", () => {
    const everything = folder({ members: [member({ headInDefault: true, pullRequest: merged })] });
    const all = rules({ worktreeAfterDays: 1, worktreeUnchanged: true });
    expect(decideFinishedWorktree(everything, all, NOW)).toMatchObject({ reason: "inactive" });
    expect(
      decideFinishedWorktree(everything, { ...all, worktreeAfterDays: null }, NOW),
    ).toMatchObject({ reason: "unchanged" });
    // Unpushed commits whose content merged: the resolved rule alone cannot tell, the host can.
    const squashed = folder({ members: [member({ unpushedCommits: 2, pullRequest: merged })] });
    expect(
      decideFinishedWorktree(
        squashed,
        { ...all, worktreeAfterDays: null, worktreeUnchanged: false },
        NOW,
      ),
    ).toMatchObject({ reason: "merged" });
    // Everything pushed: resolved, without asking the host.
    expect(
      decideFinishedWorktree(
        everything,
        { ...all, worktreeAfterDays: null, worktreeUnchanged: false },
        NOW,
      ),
    ).toMatchObject({ reason: "resolved" });
  });

  it("never reads an unknown activity time as old, and a future one neither", () => {
    for (const newestActivityAt of [null, NOW + DAY])
      expect(
        decideFinishedWorktree(
          folder({
            members: [member({ unpushedCommits: 1 })],
            chats: { ...folder().chats!, newestActivityAt },
          }),
          rules({ worktreeAfterDays: 1, removeResolvedWorktrees: false, worktreeOnMerge: false }),
          NOW,
        ),
      ).toMatchObject({ action: "keep", reason: "no-rule" });
  });

  it("knows media by its extension", () => {
    expect(["clip.MP4", "shot.png", "report.pdf", "voice.m4a"].every(isMediaFile)).toBe(true);
    expect([".env", "notes.md", "png", "data.json"].some(isMediaFile)).toBe(false);
  });
});

describe("a chat that finished though nobody resolved it", () => {
  const finishedChat = (activityAgoMs: number, pullRequestFinished = false) => ({
    heads: [{ title: "Worker", state: "finished" as const }],
    notQuiet: null,
    newestActivityAt: NOW - activityAgoMs,
    pullRequestFinished,
  });
  const none = { state: "none" as const, contentIntegrated: false };

  it("keeps its merged folder for two quiet days, then removes it", () => {
    expect(
      decideFinishedWorktree(
        folder({ chats: finishedChat(60_000, true), members: [member({ pullRequest: merged })] }),
        rules({ removeResolvedWorktrees: false }),
        NOW,
      ),
    ).toMatchObject({ action: "keep", reason: "recent" });
    expect(
      decideFinishedWorktree(
        folder({
          chats: finishedChat(47 * HOUR, true),
          members: [member({ pullRequest: merged })],
        }),
        rules({ removeResolvedWorktrees: false }),
        NOW,
      ),
    ).toMatchObject({ action: "keep", reason: "recent" });
    expect(
      decideFinishedWorktree(
        folder({
          chats: finishedChat(WORKTREE_REOPEN_WINDOW_MS, true),
          members: [member({ pullRequest: merged })],
        }),
        rules({ removeResolvedWorktrees: false }),
        NOW,
      ),
    ).toMatchObject({ action: "remove", reason: "merged" });
  });

  it("asks for the default branch, then the pull request, once past the two-day window", () => {
    const chats = finishedChat(WORKTREE_REOPEN_WINDOW_MS, true);
    expect(
      decideFinishedWorktree(
        folder({ chats, members: [member({ headInDefault: undefined, pullRequest: undefined })] }),
        rules(),
        NOW,
      ),
    ).toMatchObject({ action: "keep", needs: "default-branch" });
    expect(
      decideFinishedWorktree(
        folder({ chats, members: [member({ pullRequest: undefined })] }),
        rules(),
        NOW,
      ),
    ).toMatchObject({ action: "keep", needs: "pull-request" });
  });

  it("keeps its folder while its work is not merged, whatever the resolved rule says", () => {
    const decision = decideFinishedWorktree(
      folder({ chats: finishedChat(WORKTREE_REOPEN_WINDOW_MS) }),
      rules({ removeResolvedWorktrees: true }),
      NOW,
    );
    expect(decision).toMatchObject({ action: "keep" });
    expect(decision.detail).toContain("is finished, but its work is not merged.");
  });

  it("keeps its folder for a commit on no remote, even after the merge", () => {
    expect(
      decideFinishedWorktree(
        folder({
          chats: finishedChat(WORKTREE_REOPEN_WINDOW_MS, true),
          members: [
            member({
              unpushedCommits: 1,
              pullRequest: { state: "merged", contentIntegrated: false },
            }),
          ],
        }),
        rules(),
        NOW,
      ),
    ).toMatchObject({ action: "keep" });
  });

  it("keeps a closed pull request's folder until the chat has been quiet for two days", () => {
    const closedMember = [member({ pullRequest: closed })];
    expect(
      decideFinishedWorktree(
        folder({ chats: finishedChat(DAY, true), members: closedMember }),
        rules(),
        NOW,
      ),
    ).toMatchObject({ action: "keep", reason: "recent" });
    expect(
      decideFinishedWorktree(
        folder({ chats: finishedChat(WORKTREE_REOPEN_WINDOW_MS, true), members: closedMember }),
        rules(),
        NOW,
      ),
    ).toMatchObject({ action: "remove", reason: "closed" });
  });

  it("with nothing of its own, goes after two quiet days and asks the host nothing", () => {
    const onDefault = [member({ headInDefault: true, pullRequest: undefined })];
    const early = decideFinishedWorktree(
      folder({ chats: finishedChat(DAY), members: onDefault }),
      rules(),
      NOW,
    );
    expect(early).toMatchObject({ action: "keep", reason: "recent" });
    expect("needs" in early).toBe(false);
    expect(
      decideFinishedWorktree(
        folder({ chats: finishedChat(WORKTREE_REOPEN_WINDOW_MS), members: onDefault }),
        rules(),
        NOW,
      ),
    ).toMatchObject({
      action: "remove",
      reason: "unchanged",
      detail: "Everything in it is on the default branch.",
    });
  });

  it("is kept when deleting merged worktrees is off", () => {
    const decision = decideFinishedWorktree(
      folder({
        chats: finishedChat(WORKTREE_REOPEN_WINDOW_MS, true),
        members: [member({ pullRequest: merged })],
      }),
      rules({ worktreeOnMerge: false }),
      NOW,
    );
    expect(decision).toMatchObject({ action: "keep", reason: "no-rule" });
    expect("needs" in decision).toBe(false);
  });

  it("keeps a folder another chat still has open as recent when PR is verified merged and open otherwise", () => {
    expect(
      decideFinishedWorktree(
        folder({
          chats: {
            ...finishedChat(60_000, true),
            heads: [
              { title: "Worker", state: "finished" },
              { title: "Second", state: "open" },
            ],
          },
          members: [member({ pullRequest: merged })],
        }),
        rules(),
        NOW,
      ),
    ).toMatchObject({ action: "keep", reason: "recent" });
    expect(
      decideFinishedWorktree(
        folder({
          chats: {
            ...finishedChat(60_000, true),
            heads: [
              { title: "Worker", state: "finished" },
              { title: "Second", state: "open" },
            ],
          },
          members: [member({ pullRequest: { state: "open", contentIntegrated: false } })],
        }),
        rules(),
        NOW,
      ),
    ).toMatchObject({ action: "keep", reason: "open" });
  });

  it("needs every repository of a set merged or untouched once past the two-day window", () => {
    const set = (second: Parameters<typeof member>[0], activityAgoMs = WORKTREE_REOPEN_WINDOW_MS) =>
      decideFinishedWorktree(
        folder({
          chats: finishedChat(activityAgoMs, true),
          members: [
            member({ pullRequest: merged }),
            member({ branch: "feature", ...second }, "repositories/a/b"),
          ],
        }),
        rules(),
        NOW,
      );
    expect(set({ headInDefault: true, pullRequest: none })).toMatchObject({ action: "remove" });
    // Inside the two-day reopen window even a merged set waits.
    expect(set({ headInDefault: true, pullRequest: none }, DAY)).toMatchObject({
      action: "keep",
      reason: "recent",
    });
    // Closed pull request alongside merged waits for the two-day window, then removes.
    expect(set({ headInDefault: true, pullRequest: closed }, DAY)).toMatchObject({
      action: "keep",
      reason: "recent",
    });
    expect(set({ pullRequest: closed })).toMatchObject({ action: "remove", reason: "merged" });
    expect(set({ pullRequest: { state: "open", contentIntegrated: false } })).toMatchObject({
      action: "keep",
      reason: "open",
    });
  });

  it("uses verified pull-request facts inside the 48h window and never returns recent past 48 hours", () => {
    // Verified merged PR inside the 48h reopen window reports "recent" (even if snapshot is false).
    expect(
      decideFinishedWorktree(
        folder({
          chats: openChat(DAY, false),
          members: [member({ pullRequest: merged })],
        }),
        rules(),
        NOW,
      ),
    ).toMatchObject({ action: "keep", reason: "recent" });
    expect(
      decideFinishedWorktree(
        folder({
          chats: openChat(DAY, true),
          members: [member({ pullRequest: merged })],
        }),
        rules(),
        NOW,
      ),
    ).toMatchObject({ action: "keep", reason: "recent" });
    // Unloaded git/PR facts with pullRequestFinished=true request verification instead of
    // trusting a stale snapshot as "recent" or prematurely reporting "open".
    expect(
      decideFinishedWorktree(
        folder({
          chats: openChat(DAY, true),
          members: [member({}, "", { git: undefined })],
        }),
        rules(),
        NOW,
      ),
    ).toMatchObject({ action: "keep", needs: "git" });
    expect(
      decideFinishedWorktree(
        folder({
          chats: openChat(DAY, true),
          members: [member({ headInDefault: undefined, pullRequest: undefined })],
        }),
        rules(),
        NOW,
      ),
    ).toMatchObject({ action: "keep", needs: "default-branch" });
    expect(
      decideFinishedWorktree(
        folder({
          chats: openChat(DAY, true),
          members: [member({ headInDefault: false, pullRequest: undefined })],
        }),
        rules(),
        NOW,
      ),
    ).toMatchObject({ action: "keep", needs: "pull-request" });
    // Verified open PR or mixed merged+open set keeps as "open" even if snapshot is true.
    expect(
      decideFinishedWorktree(
        folder({
          chats: openChat(DAY, true),
          members: [member({ pullRequest: { state: "open", contentIntegrated: false } })],
        }),
        rules(),
        NOW,
      ),
    ).toMatchObject({ action: "keep", reason: "open" });
    expect(
      decideFinishedWorktree(
        folder({
          chats: openChat(DAY, true),
          members: [
            member({ pullRequest: merged }),
            member({ pullRequest: { state: "open", contentIntegrated: false } }, "repos/b"),
          ],
        }),
        rules(),
        NOW,
      ),
    ).toMatchObject({ action: "keep", reason: "open" });
    // Missing or future activity stays "unknown".
    expect(
      decideFinishedWorktree(
        folder({
          chats: openChat(null, false),
          members: [member({ pullRequest: merged })],
        }),
        rules(),
        NOW,
      ),
    ).toMatchObject({ action: "keep", reason: "unknown" });
    expect(
      decideFinishedWorktree(
        folder({
          chats: { ...openChat(DAY, true), newestActivityAt: NOW + HOUR },
          members: [member({ pullRequest: merged })],
        }),
        rules(),
        NOW,
      ),
    ).toMatchObject({ action: "keep", reason: "unknown" });
    expect(
      decideFinishedWorktree(
        folder({
          chats: openChat(WORKTREE_REOPEN_WINDOW_MS, false),
          members: [member({ pullRequest: merged })],
        }),
        rules(),
        NOW,
      ),
    ).toMatchObject({ action: "remove", reason: "merged" });

    // Finished chat at 60h with stale closed snapshot, reopened PR, and headInDefault=true
    // must keep as "open" (never contradict its age with "recent").
    expect(
      decideFinishedWorktree(
        folder({
          chats: finishedChat(60 * HOUR, true),
          members: [
            member({
              headInDefault: true,
              pullRequest: { state: "open", contentIntegrated: false },
            }),
          ],
        }),
        rules(),
        NOW,
      ),
    ).toMatchObject({ action: "keep", reason: "open" });
  });
});

describe("build-output secret classification", () => {
  it("allows compiled code, declaration, map, style, and native object artifacts", () => {
    for (const name of [
      "useSecretsGate-D8a91c.js",
      "useSecretsGate-D8a91c.js.map",
      "token.map",
      "credentials-manager.d.ts",
      "credentials-manager.d.ts.map",
      "password-reset.css",
      "token-store.mjs",
      "AuthToken.swiftmodule",
    ]) {
      expect(isBuildOutputSecretFile(name), name).toBe(false);
    }
  });

  it("always fails closed on env, key, keystore, rc, and data/config secret files", () => {
    for (const name of [
      ".env",
      ".env.local",
      ".env.production",
      "server.key",
      "cert.pem",
      "id_ed25519",
      ".npmrc",
      "secrets.json",
      "credentials.yaml",
      "api-token.txt",
      "password.bin",
      "secret",
    ]) {
      expect(isBuildOutputSecretFile(name), name).toBe(true);
    }
  });
});

describe("idle dependency pruning eligibility for kept chat worktrees", () => {
  const idleFor = (ms: number) => ({ ...folder().chats!, newestActivityAt: NOW - ms });

  it("allows finished, resolved, or archived worktrees idle for three days", () => {
    expect(
      isChatWorktreeDependenciesPrunable(
        folder({ chats: idleFor(DEPENDENCY_IDLE_MS) }),
        rules(),
        NOW,
      ),
    ).toBe(true);
    // The two-day reopen window no longer prunes dependencies.
    expect(isChatWorktreeDependenciesPrunable(folder(), rules(), NOW)).toBe(false);
    expect(
      isChatWorktreeDependenciesPrunable(
        folder({
          chats: {
            heads: [{ title: "Worker", state: "finished" }],
            notQuiet: null,
            newestActivityAt: NOW - DEPENDENCY_IDLE_MS,
            pullRequestFinished: false,
          },
          members: [member({ changes: true, ignoredOther: ["custom.db"] })],
        }),
        rules(),
        NOW,
      ),
    ).toBe(true);
  });

  it("allows an open chat only when every chat of the folder is known idle", () => {
    const open = { ...openChat(DEPENDENCY_IDLE_MS, false), anyOpen: true };
    expect(
      isChatWorktreeDependenciesPrunable(
        folder({ chats: { ...open, allIdle: true } }),
        rules(),
        NOW,
      ),
    ).toBe(true);
    // A run in progress, or a chat whose stored row is missing, is not idle.
    expect(
      isChatWorktreeDependenciesPrunable(
        folder({ chats: { ...open, allIdle: false } }),
        rules(),
        NOW,
      ),
    ).toBe(false);
    expect(isChatWorktreeDependenciesPrunable(folder({ chats: open }), rules(), NOW)).toBe(false);
    expect(
      isChatWorktreeDependenciesPrunable(
        folder({ chats: { ...open, allIdle: true, notQuiet: "Worker" } }),
        rules(),
        NOW,
      ),
    ).toBe(false);
    expect(
      isChatWorktreeDependenciesPrunable(
        folder({ chats: { ...open, allIdle: true }, inUse: "A terminal is open in it." }),
        rules(),
        NOW,
      ),
    ).toBe(false);
  });

  it("refuses open, recent, running, in-use, locked, broken, or cleanup-off worktrees", () => {
    const ready = (overrides: Partial<FinishedFolderFacts> = {}) =>
      folder({ chats: idleFor(DEPENDENCY_IDLE_MS), ...overrides });
    const off = rules({
      worktreeAfterDays: null,
      worktreeOnMerge: false,
      worktreeOnDelete: false,
      worktreeUnchanged: false,
      removeResolvedWorktrees: false,
    });
    expect(isChatWorktreeDependenciesPrunable(ready(), off, NOW)).toBe(false);
    expect(
      isChatWorktreeDependenciesPrunable(ready({ chats: openChat(3 * DAY) }), rules(), NOW),
    ).toBe(false);
    expect(
      isChatWorktreeDependenciesPrunable(
        ready({ chats: idleFor(DEPENDENCY_IDLE_MS - HOUR) }),
        rules(),
        NOW,
      ),
    ).toBe(false);
    expect(
      isChatWorktreeDependenciesPrunable(
        ready({ chats: { ...idleFor(DEPENDENCY_IDLE_MS), newestActivityAt: null } }),
        rules(),
        NOW,
      ),
    ).toBe(false);
    expect(
      isChatWorktreeDependenciesPrunable(
        ready({ chats: { ...idleFor(DEPENDENCY_IDLE_MS), notQuiet: "Sub-chat" } }),
        rules(),
        NOW,
      ),
    ).toBe(false);
    expect(
      isChatWorktreeDependenciesPrunable(
        ready({ chats: { ...idleFor(DEPENDENCY_IDLE_MS), anyOpen: true } }),
        rules(),
        NOW,
      ),
    ).toBe(false);
    expect(
      isChatWorktreeDependenciesPrunable(
        ready({ chats: null, deleted: { cleanupPending: false } }),
        rules({ worktreeOnDelete: true }),
        NOW,
      ),
    ).toBe(false);
    expect(
      isChatWorktreeDependenciesPrunable(ready({ inUse: "Terminal open" }), rules(), NOW),
    ).toBe(false);
    expect(
      isChatWorktreeDependenciesPrunable(ready({ processesUnknown: true }), rules(), NOW),
    ).toBe(false);
    expect(
      isChatWorktreeDependenciesPrunable(
        ready({ members: [member({}, "", { locked: true })] }),
        rules(),
        NOW,
      ),
    ).toBe(false);
    expect(
      isChatWorktreeDependenciesPrunable(
        ready({ members: [member({}, "", { registration: "broken" })] }),
        rules(),
        NOW,
      ),
    ).toBe(false);
  });
});

describe("ignored files copied to evidence", () => {
  it.each([
    "shot.png",
    "reports/review.md",
    ".specweave/increments/0001-a/reports/run.log",
    ".specweave/state/.gc-last",
    "apps/web/reports/out.json",
  ])("copies %s", (relative) => {
    expect(isEvidenceFile(relative)).toBe(true);
  });

  it.each([
    ".env",
    "notes.md",
    "reports",
    "src/reports.ts",
    "apps/.specweave/state.json",
    "reports/.env",
    "reports/.env.local",
    ".specweave/state/github-token.json",
    "reports/deploy.pem",
    "reports/.envrc",
  ])("does not copy %s", (relative) => {
    expect(isEvidenceFile(relative)).toBe(false);
  });
});

describe("finished and pushed: removed after 7 quiet days", () => {
  const finished = (
    quietMs: number,
    chats: Partial<NonNullable<FinishedFolderFacts["chats"]>> = {},
  ) =>
    folder({
      chats: {
        heads: [{ title: "Worker", state: "finished" }],
        anyOpen: false,
        notQuiet: null,
        newestActivityAt: NOW - quietMs,
        pullRequestFinished: false,
        ...chats,
      },
    });
  const decide = (facts: FinishedFolderFacts, applied = rules()) =>
    decideFinishedWorktree(facts, applied, NOW);

  it("removes at 7 quiet days and not at 6, with or without the merged rule", () => {
    for (const applied of [rules(), rules({ worktreeOnMerge: false })]) {
      expect(decide(finished(FINISHED_WORKTREE_QUIET_MS), applied)).toMatchObject({
        action: "remove",
        reason: "inactive",
      });
      expect(decide(finished(FINISHED_WORKTREE_QUIET_MS - DAY), applied).action).toBe("keep");
    }
    // Under 7 days the existing answers stand.
    expect(decide(finished(FINISHED_WORKTREE_QUIET_MS - DAY))).toMatchObject({
      reason: "open",
      detail: "Worker is finished, but its work is not merged.",
    });
  });

  it("never removes with an open chat, unsaved work, or the resolved rule off", () => {
    const week = FINISHED_WORKTREE_QUIET_MS + DAY;
    const withMember = (overrides: Partial<FinishedMemberGit>) => ({
      ...finished(week),
      members: [member(overrides)],
    });
    for (const [facts, applied] of [
      // A head whose last run failed, was cancelled or interrupted reads "open".
      [finished(week, { heads: [{ title: "Worker", state: "open" }], anyOpen: true }), rules()],
      // An open sub-chat keeps it too, and so does an unknown one.
      [finished(week, { anyOpen: true }), rules()],
      [
        folder({
          chats: {
            heads: [{ title: "Worker", state: "finished" }],
            notQuiet: null,
            newestActivityAt: NOW - week,
            pullRequestFinished: false,
          },
        }),
        rules(),
      ],
      [withMember({ changes: true }), rules()],
      [withMember({ untracked: ["notes.md"] }), rules()],
      [withMember({ unpushedCommits: 2 }), rules()],
      [withMember({ unpushedCommits: null }), rules()],
      [withMember({ stash: true }), rules()],
      [withMember({ reflogOnlyCommits: 1 }), rules()],
      [withMember({ nestedRepository: true }), rules()],
      [withMember({ generatedWithMedia: ["build/"] }), rules()],
      [finished(week), rules({ removeResolvedWorktrees: false })],
    ] as const)
      expect(decide(facts, applied).action).toBe("keep");
    expect(decide(withMember({ unpushedCommits: 2 })).reason).toBe("unpushed");
    expect(decide(withMember({ generatedWithMedia: ["build/"] })).reason).toBe("media");
  });
});
