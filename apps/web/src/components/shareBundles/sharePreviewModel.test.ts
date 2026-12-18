import { expect, it } from "vite-plus/test";
import { initialChoices, removeFile, restoreFile } from "./sharePreviewModel";
it("requires the exact file name for a token and revokes consent on removal", () => {
  const row = { path: "docs/key.md", reason: "token", override: "type-name" } as const;
  expect(restoreFile(initialChoices, row, "Key.md")).toBe(initialChoices);
  const accepted = restoreFile(initialChoices, row, "key.md");
  expect(accepted.includeFlagged).toEqual([row.path]);
  expect(removeFile(accepted, row.path).includeFlagged).toEqual([]);
});
it("keeps permanent exclusions and restores removed files", () => {
  for (const reason of ["link", "hard-link", "secret-name"] as const)
    expect(restoreFile(initialChoices, { path: "a", reason, override: "never" }, "a")).toBe(
      initialChoices,
    );
  expect(
    restoreFile(removeFile(initialChoices, "a"), {
      path: "a",
      reason: "removed",
      override: "add-back",
    }),
  ).toEqual(initialChoices);
});

it("revokes numbered page consent on changes to source files", () => {
  const accepted = { ...initialChoices, includeFlagged: ["page-2.html", "docs/keep.txt"] };
  expect(removeFile(accepted, "page-1.html").includeFlagged).toEqual(["docs/keep.txt"]);
  expect(
    restoreFile(accepted, { path: "a", reason: "removed", override: "add-back" }).includeFlagged,
  ).toEqual(["docs/keep.txt"]);
  expect(
    restoreFile(accepted, { path: "b", reason: "working-notes", override: "add-back" })
      .includeFlagged,
  ).toEqual(["docs/keep.txt"]);
});
