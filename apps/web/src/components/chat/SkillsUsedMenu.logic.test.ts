import { ThreadId, type ThreadSkillUse } from "@specweave-studio/contracts";
import { describe, expect, it } from "vite-plus/test";

import {
  boardSkillSummaries,
  certainSkillCount,
  chunkThreadIds,
  groupSkillsUsed,
  isKnownVersionLabel,
  shortSkillDigest,
  skillLastUsedLabel,
  skillUsedByLabel,
  skillVersionLabel,
} from "./SkillsUsedMenu.logic";

const NOW = Date.parse("2026-12-10T12:00:00.000Z");

function use(overrides: Partial<ThreadSkillUse> = {}): ThreadSkillUse {
  return {
    name: "sw-review",
    key: "sw-review",
    kind: "skill_tool",
    certain: true,
    version: "3.1.1",
    digest: "a1b2c3d4e5f60718",
    path: null,
    versionRecorded: true,
    count: 1,
    lastUsedAt: "2026-12-10T11:00:00.000Z",
    provider: "claudeAgent",
    usedBy: "thread",
    sourceThreadId: ThreadId.make("thread-root"),
    sourceTitle: null,
    ...overrides,
  } as ThreadSkillUse;
}

describe("skill row labels", () => {
  it("names the version at use, a missing one and an unrecorded one apart", () => {
    expect(skillVersionLabel(use())).toBe("v3.1.1");
    expect(skillVersionLabel(use({ version: "v2.0.0" }))).toBe("v2.0.0");
    expect(skillVersionLabel(use({ version: null }))).toBe("no version");
    expect(skillVersionLabel(use({ version: null, versionRecorded: false }))).toBe(
      "version not recorded",
    );
    // A stamp that found no skill file (a command skill) recorded nothing to show.
    expect(skillVersionLabel(use({ version: null, digest: null, path: null }))).toBe(
      "version not recorded",
    );
  });

  it("tells a real version from the words for a missing one", () => {
    expect(isKnownVersionLabel("v3.1.1")).toBe(true);
    expect(isKnownVersionLabel("version not recorded")).toBe(false);
    expect(isKnownVersionLabel("no version")).toBe(false);
  });

  it("shortens the hash to seven characters without an algorithm prefix", () => {
    expect(shortSkillDigest("a1b2c3d4e5f60718")).toBe("a1b2c3d");
    expect(shortSkillDigest("sha256:ffee0011aabb")).toBe("ffee001");
    expect(shortSkillDigest(null)).toBeNull();
  });

  it("says who used the skill", () => {
    expect(skillUsedByLabel(use())).toBe("This thread");
    expect(skillUsedByLabel(use({ usedBy: "subagent", sourceTitle: "Explore tests" }))).toBe(
      "Subagent: Explore tests",
    );
    expect(skillUsedByLabel(use({ usedBy: "worker", sourceTitle: null }))).toBe("Worker");
  });

  it("gives a relative last use against a fixed now", () => {
    expect(skillLastUsedLabel("2026-12-10T11:59:40.000Z", NOW)).toBe("Just now");
    expect(skillLastUsedLabel("2026-12-10T11:00:00.000Z", NOW)).toBe("1h ago");
    expect(skillLastUsedLabel("not a date", NOW)).toBe("Time unknown");
  });
});

describe("groupSkillsUsed", () => {
  it("lists certain uses apart from reads and keeps a skill's versions together", () => {
    const groups = groupSkillsUsed(
      [
        use({ lastUsedAt: "2026-12-10T09:00:00.000Z", count: 3 }),
        use({ name: "notes-helper", key: "notes-helper", lastUsedAt: "2026-12-10T10:00:00.000Z" }),
        use({
          version: "3.2.0",
          digest: "ffee0011aabb",
          usedBy: "worker",
          sourceThreadId: ThreadId.make("thread-worker"),
          sourceTitle: "Review the change",
          lastUsedAt: "2026-12-10T11:30:00.000Z",
        }),
        use({
          name: "docs-style",
          key: "docs-style",
          kind: "skill_file_read",
          certain: false,
          provider: "codex",
        }),
      ],
      (provider) => (provider === "claudeAgent" ? "Claude Code" : "Codex"),
    );
    expect(groups.used.map((row) => [row.name, row.versionLabel, row.versionsFlag])).toEqual([
      ["sw-review", "v3.2.0", "2 versions"],
      ["sw-review", "v3.1.1", "2 versions"],
      ["notes-helper", "v3.1.1", null],
    ]);
    expect(groups.used[0]!.usedByLabel).toBe("Worker: Review the change");
    expect(groups.used[1]!.countLabel).toBe("3 times");
    expect(groups.used[0]!.providerLabel).toBe("Claude Code");
    expect(groups.read.map((row) => [row.name, row.providerLabel])).toEqual([
      ["docs-style", "Codex"],
    ]);
  });

  it("does not flag two versions when only the user differs", () => {
    const groups = groupSkillsUsed([
      use(),
      use({ usedBy: "subagent", sourceThreadId: ThreadId.make("thread-sub") }),
    ]);
    expect(groups.used.map((row) => row.versionsFlag)).toEqual([null, null]);
  });
});

describe("certainSkillCount", () => {
  it("counts distinct certain skills, not rows or reads", () => {
    expect(
      certainSkillCount([
        use(),
        use({ version: "3.2.0" }),
        use({ usedBy: "worker", sourceThreadId: ThreadId.make("thread-worker") }),
        use({ name: "notes-helper", key: "notes-helper" }),
        use({ name: "docs-style", key: "docs-style", kind: "skill_file_read", certain: false }),
      ]),
    ).toBe(2);
    expect(certainSkillCount([])).toBe(0);
  });
});

describe("boardSkillSummaries", () => {
  it("counts each thread once per skill and lists each version once", () => {
    const worker = ThreadId.make("thread-worker");
    const summaries = boardSkillSummaries([
      use(),
      use({ version: "3.2.0", digest: "ffee0011aabb", sourceThreadId: worker, usedBy: "worker" }),
      // The same worker is also on the board, so its own roll-up repeats it.
      use({ version: "3.2.0", digest: "ffee0011aabb", sourceThreadId: worker }),
      use({ name: "docs-style", key: "docs-style", kind: "skill_file_read", certain: false }),
    ]);
    expect(summaries.map((entry) => [entry.name, entry.threadCountLabel, entry.certain])).toEqual([
      ["sw-review", "2 threads", true],
      ["docs-style", "1 thread", false],
    ]);
    expect(summaries[0]!.versions.map((version) => version.label).toSorted()).toEqual([
      "v3.1.1",
      "v3.2.0",
    ]);
  });
});

describe("chunkThreadIds", () => {
  it("splits into reads of at most the limit, without repeats", () => {
    const ids = Array.from({ length: 205 }, (_, index) => `t-${String(index).padStart(3, "0")}`);
    const chunks = chunkThreadIds([...ids, "t-000"], 100);
    expect(chunks.map((chunk) => chunk.length)).toEqual([100, 100, 5]);
    expect(chunkThreadIds([], 100)).toEqual([]);
  });
});
