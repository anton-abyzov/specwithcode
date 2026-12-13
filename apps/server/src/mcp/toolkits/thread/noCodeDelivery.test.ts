import { describe, expect, it } from "@effect/vitest";
import { isNonRepositoryWrite, isRepositoryPublishCommand } from "./handlers.ts";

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
    expect(nonRepo("/repo/.specweave/reports/threads/review-2026-12-08.md")).toBe(true);
  });

  it("anchors the evidence folder to the home folder", () => {
    expect(nonRepo(".specwithcode/m5/evidence/a.ts")).toBe(false);
    expect(nonRepo("/repo/tests/fixtures/.specwithcode/m5/evidence/a.ts")).toBe(false);
    expect(nonRepo("/Users/dev/.specwithcode/m5/scratch/a.ts")).toBe(false);
  });

  it("matches Windows paths regardless of drive letter case", () => {
    const windows = { home: "C:\\Users\\dev", tempDirs: ["C:\\Users\\dev\\AppData\\Local\\Temp"] };
    expect(isNonRepositoryWrite("c:\\Users\\dev\\.gemini\\tmp\\abc\\plan.md", windows)).toBe(true);
    expect(isNonRepositoryWrite("~\\.codex\\sessions\\x.jsonl", windows)).toBe(true);
    expect(isNonRepositoryWrite("C:\\Users\\dev\\AppData\\Local\\Temp\\r.md", windows)).toBe(true);
    expect(isNonRepositoryWrite("C:\\repo\\src\\auth.ts", windows)).toBe(false);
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

  it("sees through git and gh global options, wrappers and shells", () => {
    for (const command of [
      'git -C "/path/with spaces/repo" commit -m "fix"',
      'git -c "user.name=John Doe" commit -m "fix"',
      'git -C/repo commit -m "fix"',
      'git -cuser.name=bot commit -m "fix"',
      'git --work-tree /repo commit -m "fix"',
      "git --git-dir=/repo/.git push",
      "gh -R owner/repo pr create --fill",
      "gh --repo owner/repo pr merge 12",
      "git.exe commit -m x",
      "C:\\Git\\bin\\git.exe push",
      "gh.exe pr create",
      "git \\\n  commit -m x",
      "GIT_AUTHOR_NAME=x git commit -m y",
      "git cherry-pick abc123",
      "git revert HEAD",
      "git merge origin/main",
      `/bin/zsh -lc 'cd repo && git commit -m "fix"'`,
      `bash -c "gh pr create --fill"`,
    ])
      expect(isRepositoryPublishCommand(command), command).toBe(true);
  });

  it("ignores publish words inside quotes, searches and heredocs", () => {
    for (const command of [
      'git grep "git commit" apps/server/src',
      'rg "git push" apps/server/src',
      'git log --grep="git commit" -n 5',
      "cat <<'EOF' > /tmp/review.md\nRun git commit and gh pr create\nEOF",
      "echo 'gh pr merge 12' 2>&1",
      `/bin/zsh -lc 'rg "git push" src'`,
    ])
      expect(isRepositoryPublishCommand(command), command).toBe(false);
  });

  it("ignores read-only git and gh commands", () => {
    expect(isRepositoryPublishCommand("git log --oneline -5")).toBe(false);
    expect(isRepositoryPublishCommand("git diff origin/main")).toBe(false);
    expect(isRepositoryPublishCommand("gh pr view 12 --json files")).toBe(false);
    expect(isRepositoryPublishCommand("git show HEAD")).toBe(false);
  });

  it("reads escapes, comments, heredoc headers, wrappers and other shells", () => {
    for (const command of [
      String.raw`/bin/zsh -lc "echo \"hello world\" && git commit -m \"fix\""`,
      String.raw`bash -c "cd \"my repo\" && git push"`,
      "cat <<'EOF' > msg.txt && git commit -F msg.txt\nfix bug\nEOF",
      '# don\'t forget to commit\ngit commit -m "fix"',
      "gh pr -R owner/repo create --fill",
      "gh pr --repo owner/repo merge 12",
      "git reset --hard HEAD~1",
      "git pull --rebase",
      "/usr/bin/env git commit -m x",
      "env -u GIT_DIR git commit -m x",
      "sudo -u dev git push",
      "{ git commit -m x; }",
      'bash -c -- "git commit -m x"',
      'cmd /c "git push"',
      'pwsh -Command "git commit -m x"',
      "cat <<-EOF\n\tbody\n\tEOF\ngit push",
      // Unreadable (unclosed quote): matched by pattern, so it still counts.
      "git commit -m 'unfinished",
    ])
      expect(isRepositoryPublishCommand(command), command).toBe(true);
  });

  it("does not count escaped separators, comments or heredoc report text", () => {
    for (const command of [
      String.raw`echo "say \"hello; git commit -m x\""`,
      String.raw`find . -name "*.ts" -exec echo \; git commit`,
      "git status # do not run; git commit",
      "git log -n 5 # avoid && git push",
      "cat <<'END-REPORT' > /tmp/r.md\nRun this:\ngit commit -m x\nEND-REPORT",
      "cat <<EOF > /tmp/r.md\n  EOF\ngit push origin main\nEOF",
      'bash check.sh -c "git commit"',
      "gh pr view 12 --json files",
    ])
      expect(isRepositoryPublishCommand(command), command).toBe(false);
  });

  it("reads shell keywords, here-strings, shell options and unquoted Windows scripts", () => {
    for (const command of [
      'if ! git diff --cached --quiet; then git commit -m "fix"; fi',
      "if true; then git push origin main; fi",
      'for r in a b; do git -C "$r" push; done',
      "if git push origin HEAD; then echo ok; fi",
      "cmd /c git push",
      'cmd.exe /c git commit -m "fix"',
      'pwsh -Command git commit -m "fix"',
      "powershell -NoProfile -Command git push origin HEAD",
      'pwsh -ExecutionPolicy Bypass -Command "git push"',
      'bash -euo pipefail -c "git commit -m fix"',
      'cat <<< EOF\ngit commit -m "fix"\nEOF',
    ])
      expect(isRepositoryPublishCommand(command), command).toBe(true);
    for (const command of [
      'grep -E "git push|git commit" <<< "$diff_output"',
      `jq -r ".msg" <<< '{"msg":"git commit -m fix"}'`,
      'cat <<< "git push origin main"',
      "cmd /c git status",
    ])
      expect(isRepositoryPublishCommand(command), command).toBe(false);
  });
});

describe("isNonRepositoryWrite without a home folder", () => {
  it("sets aside only temp folders", () => {
    const noHome = { home: "", tempDirs: ["/tmp"] };
    expect(isNonRepositoryWrite("/.codex/a.ts", noHome)).toBe(false);
    expect(isNonRepositoryWrite("/.specwithcode/m5/evidence/a.md", noHome)).toBe(false);
    expect(isNonRepositoryWrite("/tmp/a.md", noHome)).toBe(true);
  });
});
