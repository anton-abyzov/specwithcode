import { assert, it } from "@effect/vitest";

import { folderlessAcceptsStrategy, folderlessFallbackStrategy } from "./ThreadLaunchFolder.ts";

it("lets a project with no folder launch only plainly in its own folder", () => {
  assert.isTrue(folderlessAcceptsStrategy({ type: "root" }));
  assert.isFalse(folderlessAcceptsStrategy({ type: "root", branch: "feature" }));
  assert.isFalse(folderlessAcceptsStrategy({ type: "worktree", baseRef: "main" }));
});

it("turns a default worktree launch into a plain one only for a project with no folder", () => {
  const noFolder = { workspaceRoot: null };
  assert.deepStrictEqual(
    folderlessFallbackStrategy(noFolder, { type: "worktree", baseRef: "main" }),
    {
      type: "root",
    },
  );
  assert.isUndefined(
    folderlessFallbackStrategy(
      { workspaceRoot: "/repos/app" },
      { type: "worktree", baseRef: "main" },
    ),
  );
  assert.isUndefined(
    folderlessFallbackStrategy(noFolder, {
      type: "worktree",
      baseRef: "main",
      repository: "/repos/other",
    }),
  );
  assert.isUndefined(folderlessFallbackStrategy(noFolder, { type: "root" }));
  assert.isUndefined(folderlessFallbackStrategy(undefined, { type: "worktree", baseRef: "main" }));
});
