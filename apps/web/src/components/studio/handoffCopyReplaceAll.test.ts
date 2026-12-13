import type { FolderCopyStatus } from "@specweave-studio/contracts";
import { expect, it } from "vite-plus/test";
import { replaceAllPointer, replaceAllReady } from "./handoffCopyAuto";
import { copyStatus } from "./HandoffFolderCopy.testkit";

const ready = (overrides: Record<string, unknown> = {}) =>
  copyStatus("previewed", {
    totals: { filesToMove: 1, bytesToMove: 10, bytesPresent: 0, decisionsNeeded: 0 },
    ...overrides,
  }) as unknown as FolderCopyStatus;

it("does not let a Replace all click approve a plan another window mirrored", () => {
  const clicked = ready();
  const saved = replaceAllPointer(
    { operationId: clicked.operationId, environmentId: "m3" } as never,
    clicked,
  );
  expect(saved.replaceAll).toBe(true);
  expect(replaceAllReady(ready(), saved.replaceAllBasis)).toBe(true);
  expect(replaceAllReady(ready({ mirror: true }), saved.replaceAllBasis)).toBe(false);
});

it("requires review when the saved click cannot identify the destination contents", () => {
  const legacy = ready({ destinationRevision: undefined });
  const saved = replaceAllPointer(
    { operationId: legacy.operationId, environmentId: "m3" } as never,
    legacy,
  );
  expect(replaceAllReady(ready())).toBe(false);
  expect(replaceAllReady(legacy, saved.replaceAllBasis)).toBe(false);
  expect(replaceAllReady(ready(), saved.replaceAllBasis)).toBe(false);
  expect(replaceAllReady(ready(), "null")).toBe(false);
});

const row = (first: string | null, second: string | null) => ({
  id: "repo",
  path: ".",
  status: "conflict",
  choices: [],
  decision: null,
  needsDecision: second === null,
  clone: false,
  cloneAvailable: false,
  moreConflicts: 0,
  conflicts: [
    {
      id: "a",
      path: "a.txt",
      reason: "differs",
      choices: ["keep-mine", "take-theirs"],
      decision: first,
    },
    {
      id: "b",
      path: "b.txt",
      reason: "differs",
      choices: ["keep-mine", "take-theirs"],
      decision: second,
    },
  ],
});

it("does not let a Replace all click cover a conflict that appeared after it", () => {
  const clicked = ready({ rows: [row("keep-mine", null)] });
  const { replaceAllBasis: basis } = replaceAllPointer(
    { operationId: clicked.operationId, environmentId: "m3" } as never,
    clicked,
  );
  const grown = row("keep-mine", "take-theirs");
  const appeared = {
    ...grown,
    conflicts: [
      ...grown.conflicts,
      {
        id: "c",
        path: "c.txt",
        reason: "differs",
        choices: ["keep-mine", "take-theirs"],
        decision: "take-theirs",
      },
    ],
  };
  expect(replaceAllReady(ready({ rows: [appeared] }), basis)).toBe(false);
  // A row the click never saw needs review too.
  expect(replaceAllReady(ready({ rows: [grown, { ...grown, id: "other" }] }), basis)).toBe(false);
  // A row the click saw that the new comparison settles away still approves.
  expect(replaceAllReady(ready({ rows: [] }), basis)).toBe(true);
});

it("does not let a Replace all click cover a conflict that took the place of one it saw", () => {
  const clicked = ready({ rows: [row("keep-mine", null)] });
  const { replaceAllBasis: basis } = replaceAllPointer(
    { operationId: clicked.operationId, environmentId: "m3" } as never,
    clicked,
  );
  // Same row, same count: b.txt went away and c.txt appeared.
  const grown = row("keep-mine", "take-theirs");
  const swapped = {
    ...grown,
    conflicts: [
      grown.conflicts[0]!,
      {
        id: "c",
        path: "c.txt",
        reason: "differs",
        choices: ["keep-mine", "take-theirs"],
        decision: "take-theirs",
      },
    ],
  };
  expect(replaceAllReady(ready({ rows: [swapped] }), basis)).toBe(false);
  // The listed conflict the click saw that settled away still approves.
  expect(
    replaceAllReady(ready({ rows: [{ ...grown, conflicts: [grown.conflicts[0]!] }] }), basis),
  ).toBe(true);
});

it("does not let a Replace all click approve a conflict choice another window made", () => {
  // The click saw Keep mine on a.txt and an open choice on b.txt.
  const clicked = ready({ rows: [row("keep-mine", null)] });
  const { replaceAllBasis: basis } = replaceAllPointer(
    { operationId: clicked.operationId, environmentId: "m3" } as never,
    clicked,
  );
  // The click's answer lands; a.txt keeps what was shown.
  expect(replaceAllReady(ready({ rows: [row("keep-mine", "take-theirs")] }), basis)).toBe(true);
  // Another window turned a.txt to Take theirs meanwhile.
  expect(replaceAllReady(ready({ rows: [row("take-theirs", "take-theirs")] }), basis)).toBe(false);
});

it("does not let a Replace all click approve destination contents it never saw", () => {
  const clicked = ready({ rows: [row("keep-mine", null)], destinationRevision: "seen" });
  const { replaceAllBasis: basis } = replaceAllPointer(
    { operationId: clicked.operationId, environmentId: "m3" } as never,
    clicked,
  );
  const answered = [row("keep-mine", "take-theirs")];
  expect(replaceAllReady(ready({ rows: answered, destinationRevision: "seen" }), basis)).toBe(true);
  // A conflicting file there was edited before the new comparison read it.
  expect(replaceAllReady(ready({ rows: answered, destinationRevision: "edited" }), basis)).toBe(
    false,
  );
  // So was one whose comparison names no contents at all.
  expect(replaceAllReady(ready({ rows: answered, destinationRevision: undefined }), basis)).toBe(
    false,
  );
});
