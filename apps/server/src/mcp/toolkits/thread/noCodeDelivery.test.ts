import { describe, expect, it } from "@effect/vitest";
import { isNonRepositoryWrite, isRepositoryPublishCommand } from "./noCodeDelivery.ts";

const context = { home: "/Users/dev", tempDirs: ["/var/folders/xy/T", "/tmp"] };
const nonRepo = (file: string) => isNonRepositoryWrite(file, context);

describe("isNonRepositoryWrite", () => {
  it("sets aside provider scratch and cache folders", () => {
    expect(nonRepo("/Users/dev/.gemini/tmp/abc/plan.md")).toBe(true);
    expect(nonRepo("~/.gemini/tmp/abc/plan.md")).toBe(true);
    expect(nonRepo("/Users/dev/.codex/sessions/x.jsonl")).toBe(true);
    expect(nonRepo("/Users/dev/.claude/projects/p/memory/a.md")).toBe(true);
  });

  it("sets aside OS temp files", () => {
    expect(nonRepo("/var/folders/xy/T/review.txt")).toBe(true);
    expect(nonRepo("/tmp/notes.md")).toBe(true);
  });

  it("sets aside report files under an increment's reports folder or an evidence folder", () => {
    expect(nonRepo("/repo/.specweave/increments/1720-fix/reports/review-round-1.md")).toBe(true);
    expect(nonRepo(".specweave/increments/1720-fix/reports/review.md")).toBe(true);
    expect(nonRepo("/Users/dev/.specwithcode/m5/evidence/topic/review.md")).toBe(true);
  });

  it("still counts repository files and look-alikes", () => {
    expect(nonRepo("/repo/src/auth.ts")).toBe(false);
    expect(nonRepo("src/auth.ts")).toBe(false);
    expect(nonRepo("/repo/.specweave/increments/1720-fix/spec.md")).toBe(false);
    expect(nonRepo("/repo/.specweave/increments/1720-fix/reports")).toBe(false);
    expect(nonRepo("/Users/dev/.gemini/settings.json")).toBe(false);
    expect(nonRepo("/Users/dev/.codexfoo/a.ts")).toBe(false);
    expect(nonRepo("/repo/tmp/a.ts")).toBe(false);
    expect(nonRepo("/tmpx/a.ts")).toBe(false);
  });

  it("refuses paths that climb out of an allowed folder", () => {
    expect(nonRepo("/repo/.specweave/increments/1720/reports/../../../src/a.ts")).toBe(false);
    expect(nonRepo("/Users/dev/.gemini/tmp/../../repo/src/a.ts")).toBe(false);
    expect(nonRepo("/tmp/../Users/dev/repo/a.ts")).toBe(false);
  });
});

describe("isRepositoryPublishCommand", () => {
  it("finds commits, pushes and pull requests", () => {
    expect(isRepositoryPublishCommand('git commit -m "fix"')).toBe(true);
    expect(isRepositoryPublishCommand("git -C repo push origin HEAD")).toBe(true);
    expect(isRepositoryPublishCommand("git --no-pager commit --amend")).toBe(true);
    expect(isRepositoryPublishCommand("cd x && gh pr create --fill")).toBe(true);
    expect(isRepositoryPublishCommand("gh pr merge 12 --squash")).toBe(true);
  });

  it("ignores read-only git and gh commands", () => {
    expect(isRepositoryPublishCommand("git log --oneline -5")).toBe(false);
    expect(isRepositoryPublishCommand("git diff origin/main")).toBe(false);
    expect(isRepositoryPublishCommand("gh pr view 12 --json files")).toBe(false);
    expect(isRepositoryPublishCommand("git show HEAD")).toBe(false);
  });
});
