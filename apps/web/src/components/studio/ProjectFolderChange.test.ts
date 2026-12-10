import { describe, expect, it } from "vite-plus/test";

import {
  nestedProjectsSummary,
  planningSummary,
  repositorySummary,
  workspaceRecommendationLine,
} from "./ProjectFolderChange";

describe("folder check summaries", () => {
  it("asks for confirmation only when plan cards would read other increments", () => {
    const base = { currentRoot: "/Users/me/umb/repositories/a/one" };
    expect(planningSummary(base)).toBeNull();
    expect(
      planningSummary({
        ...base,
        planning: {
          currentRoot: "/Users/me/umb",
          currentIncrements: 1,
          targetRoot: "/Users/me/umb",
          targetIncrements: 1,
          brokenLinks: [],
          changes: false,
        },
      }),
    ).toBeNull();
    expect(
      planningSummary({
        ...base,
        planning: {
          currentRoot: "/Users/me/umb",
          currentIncrements: 40,
          targetRoot: null,
          targetIncrements: 0,
          brokenLinks: ["0007-auth"],
          changes: true,
        },
      }),
    ).toEqual({
      change: "Plan cards read 40 increments in ~/umb now and would read none.",
      broken: '1 linked increment would show "not found": 0007-auth.',
      undo: "Nothing is deleted or rewritten. To go back, change the folder to ~/umb/repositories/a/one again.",
    });
  });

  it("mentions deleted projects only when one overlaps", () => {
    expect(nestedProjectsSummary({})).toBeNull();
    expect(nestedProjectsSummary({ nestedProjects: [] })).toBeNull();
    expect(
      nestedProjectsSummary({
        nestedProjects: [
          {
            id: "p" as never,
            title: "Umb",
            workspaceRoot: "/umb",
            relation: "contains",
            deleted: false,
          },
        ],
      }),
    ).toBe(
      'Other projects overlap this folder: "Umb" (contains it). They keep their own folders and threads.',
    );
  });

  it("recommends a workspace for the new folder without choosing it", () => {
    const base = { repositories: [], repositoryCount: 0, truncated: false };
    expect(
      workspaceRecommendationLine({
        ...base,
        kind: "umbrella",
        rootIsRepository: true,
        repositories: ["repositories/acme/api"],
        repositoryCount: 1,
        separateClones: true,
      }),
    ).toEqual({
      recommended: "worktree",
      text: "Recommended for this folder: on. Each thread gets its own folder and a worktree of only the repositories it changes.",
    });
    expect(
      workspaceRecommendationLine({ ...base, kind: "single", rootIsRepository: true }),
    ).toMatchObject({ recommended: "worktree" });
    expect(
      workspaceRecommendationLine({ ...base, kind: "plain", rootIsRepository: false }),
    ).toBeNull();
  });
});

describe("repositorySummary", () => {
  const base = {
    sameRepository: false,
    currentRoot: "C:\\Users\\me\\Documents\\projects\\crashchampions\\crash",
    targetRoot: "C:\\Users\\me\\Documents\\projects\\crashchampions",
  };
  it("says two folders without a remote cannot be told apart, not that they differ", () => {
    expect(repositorySummary({ ...base, currentRepository: null, targetRepository: null })).toBe(
      "Neither folder has a Git remote, so the app cannot tell whether they hold the same code. The current folder is inside the new one.",
    );
  });
});
