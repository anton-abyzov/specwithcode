// @effect-diagnostics nodeBuiltinImport:off - reads and writes one record file in a private temporary folder.
import * as NodeFS from "node:fs";
import * as NodeOS from "node:os";
import * as NodePath from "node:path";

import * as DateTime from "effect/DateTime";
import { afterEach, describe, expect, it } from "vite-plus/test";

import {
  parseLsofHoldersUnder,
  REMOVAL_RETRY_AFTER_MS,
  removalFailureStands,
  WORKTREE_REMOVAL_FAILURES_FILE,
  type WorktreeRemovalFailure,
  WorktreeRemovalFailures,
} from "./worktreeRemovalFailures.ts";

const NOW = Date.parse("2026-11-19T12:00:00.000Z");
/** ISO time `offsetMs` from NOW. */
const iso = (offsetMs = 0) => DateTime.formatIso(DateTime.makeUnsafe(NOW + offsetMs));

const failure = (overrides: Partial<WorktreeRemovalFailure> = {}): WorktreeRemovalFailure => ({
  folder: "/worktrees/app/feature",
  member: "the folder",
  at: iso(),
  what: "Git forgot the worktree but could not delete every file (Directory not empty): .DS_Store",
  holders: ["Finder (pid 412)"],
  removedBefore: 0,
  ...overrides,
});

const temporary: Array<string> = [];
const scratch = () => {
  const folder = NodeFS.mkdtempSync(NodePath.join(NodeOS.tmpdir(), "removal-failures-"));
  temporary.push(folder);
  return folder;
};

afterEach(() => {
  for (const folder of temporary.splice(0)) NodeFS.rmSync(folder, { recursive: true, force: true });
});

describe("worktree removal failures", () => {
  it("finds processes with anything open at or under a folder, and only those", () => {
    const listing = [
      "p10",
      "cnode",
      "n/work/a/src/log.txt",
      "p11",
      "cvim",
      "n/work/ab/notes.md",
      "p12",
      "czsh",
      "n/work/a",
      "p13",
      "ctail",
      "n/elsewhere",
    ].join("\n");
    expect(parseLsofHoldersUnder(listing, "/work/a")).toEqual(["node (pid 10)", "zsh (pid 12)"]);
    expect(parseLsofHoldersUnder(listing, "/nothing")).toEqual([]);
  });

  it("stands while the registration is gone, and for six hours after a refusal", () => {
    const old = failure({ at: iso(-REMOVAL_RETRY_AFTER_MS) });
    expect(removalFailureStands(old, { registrationBroken: true, now: NOW })).toBe(true);
    expect(removalFailureStands(old, { registrationBroken: false, now: NOW })).toBe(false);
    expect(removalFailureStands(failure(), { registrationBroken: false, now: NOW + 1 })).toBe(true);
    // A time that cannot be read, or one in the future, is never old.
    expect(
      removalFailureStands(failure({ at: "soon" }), { registrationBroken: false, now: NOW }),
    ).toBe(true);
    expect(
      removalFailureStands(failure({ at: iso(1) }), {
        registrationBroken: false,
        now: NOW,
      }),
    ).toBe(true);
  });

  it("keeps the record across restarts and forgets a folder that was cleared", () => {
    const stateDir = scratch();
    const first = new WorktreeRemovalFailures(stateDir);
    first.record("/real/feature", failure());
    first.record("/real/other", failure({ folder: "/worktrees/app/other" }));
    expect(new WorktreeRemovalFailures(stateDir).get("/real/feature")).toEqual(failure());

    first.clear("/real/feature");
    const again = new WorktreeRemovalFailures(stateDir);
    expect(again.get("/real/feature")).toBeUndefined();
    expect(again.get("/real/other")?.folder).toBe("/worktrees/app/other");
  });

  it("reads a record it cannot parse as empty, and skips entries of another shape", () => {
    const stateDir = scratch();
    const file = NodePath.join(stateDir, WORKTREE_REMOVAL_FAILURES_FILE);
    NodeFS.writeFileSync(file, "{not json");
    expect(new WorktreeRemovalFailures(stateDir).get("/real/feature")).toBeUndefined();

    NodeFS.writeFileSync(
      file,
      JSON.stringify({ failures: { "/real/feature": failure(), "/real/bad": { folder: 1 } } }),
    );
    const record = new WorktreeRemovalFailures(stateDir);
    expect(record.get("/real/feature")).toEqual(failure());
    expect(record.get("/real/bad")).toBeUndefined();
  });
});
