// @effect-diagnostics nodeBuiltinImport:off
import type { HookInput } from "@anthropic-ai/claude-agent-sdk";
import * as NodeFS from "node:fs";
import * as NodeOS from "node:os";
import * as NodePath from "node:path";

import { describe, expect, it } from "vite-plus/test";

import {
  CLAUDE_SHELL_TOOLS,
  makeNoShellHooks,
  NO_SHELL_CONFIG_DENY_REASON,
  NO_SHELL_DENY_REASON,
  noShellWriteDenyReason,
} from "./ClaudeNoShellHook.ts";

// The adapter suite installs these hooks; like the subagent launch hook they
// are tested on their own because the adapter module cannot load here.
const ROOT = "/home/user/.studio/percy";

const preToolUse = (toolName: string, toolInput: unknown) =>
  ({
    hook_event_name: "PreToolUse",
    session_id: "session",
    transcript_path: "/dev/null",
    cwd: ROOT,
    tool_name: toolName,
    tool_input: toolInput,
    tool_use_id: "tool-1",
  }) as unknown as HookInput;

function installed() {
  const hooks = makeNoShellHooks(ROOT).install({
    PreToolUse: [{ matcher: "Task", hooks: [async () => ({ continue: true })] }],
  });
  const matchers = hooks.PreToolUse!;
  const call = (input: HookInput) => {
    const named = (input as { tool_name: string }).tool_name;
    const matcher = matchers.slice(1).find((entry) => entry.matcher!.split("|").includes(named))!;
    return matcher.hooks[0]!(input, "tool-1", { signal: new AbortController().signal });
  };
  return { hooks, matchers, call };
}

const denied = (output: Awaited<ReturnType<ReturnType<typeof installed>["call"]>>) =>
  (output as { hookSpecificOutput?: { permissionDecision?: string } }).hookSpecificOutput
    ?.permissionDecision === "deny";

describe("Claude no-shell hooks", () => {
  it("keeps the existing matchers and appends its own", () => {
    const { hooks, matchers } = installed();
    expect(matchers[0]!.matcher).toBe("Task");
    expect(matchers).toHaveLength(3);
    expect(hooks.PreToolUse).toBe(matchers);
  });

  it("denies every shell tool with the routing reason", async () => {
    const { call } = installed();
    for (const tool of CLAUDE_SHELL_TOOLS) {
      const output = await call(preToolUse(tool, { command: "ls" }));
      expect(denied(output)).toBe(true);
      expect(
        (output as { hookSpecificOutput?: { permissionDecisionReason?: string } })
          .hookSpecificOutput?.permissionDecisionReason,
      ).toBe(NO_SHELL_DENY_REASON);
    }
  });

  it("allows writes inside the assistant's folder, including relative paths", async () => {
    const { call } = installed();
    expect(denied(await call(preToolUse("Write", { file_path: `${ROOT}/notes.md` })))).toBe(false);
    expect(denied(await call(preToolUse("Edit", { file_path: "memory/people.md" })))).toBe(false);
    expect(
      denied(await call(preToolUse("NotebookEdit", { notebook_path: `${ROOT}/a.ipynb` }))),
    ).toBe(false);
  });

  it("denies writes outside the folder, traversal and missing paths included", async () => {
    const { call } = installed();
    const reason = noShellWriteDenyReason(ROOT);
    for (const toolInput of [
      { file_path: "/etc/passwd" },
      { file_path: `${ROOT}/../other/file` },
      { file_path: "../escape.md" },
      {},
      null,
    ]) {
      const output = await call(preToolUse("Write", toolInput));
      expect(denied(output)).toBe(true);
      expect(
        (output as { hookSpecificOutput?: { permissionDecisionReason?: string } })
          .hookSpecificOutput?.permissionDecisionReason,
      ).toBe(reason);
    }
  });

  it("covers Claude's event-monitor and Windows shell tools", () => {
    expect(CLAUDE_SHELL_TOOLS).toContain("Monitor");
    expect(CLAUDE_SHELL_TOOLS).toContain("PowerShell");
  });

  it("resolves relative writes against the session cwd, not the root", async () => {
    const { call } = installed();
    const withCwd = (cwd: unknown, toolInput: unknown) =>
      ({ ...(preToolUse("Write", toolInput) as object), cwd }) as HookInput;
    // Relative target, cwd moved outside the folder: resolves outside, denied.
    expect(denied(await call(withCwd("/tmp/elsewhere", { file_path: "notes.md" })))).toBe(true);
    // Relative target, cwd in a subfolder: resolves inside, allowed.
    expect(denied(await call(withCwd(`${ROOT}/memory`, { file_path: "people.md" })))).toBe(false);
    // Missing or non-absolute cwd fails closed for relative targets only.
    expect(denied(await call(withCwd(undefined, { file_path: "notes.md" })))).toBe(true);
    expect(denied(await call(withCwd("relative-cwd", { file_path: "notes.md" })))).toBe(true);
    // Absolute targets are unaffected by the cwd.
    expect(denied(await call(withCwd(undefined, { file_path: `${ROOT}/notes.md` })))).toBe(false);
    expect(denied(await call(withCwd("/tmp/elsewhere", { file_path: "/etc/passwd" })))).toBe(true);
  });

  it("resolves symlinks on both sides before comparing", async () => {
    const real = NodeFS.mkdtempSync(NodePath.join(NodeOS.tmpdir(), "noshell-real-"));
    const outsideDir = NodeFS.mkdtempSync(NodePath.join(NodeOS.tmpdir(), "noshell-out-"));
    const alias = `${real}-alias`;
    NodeFS.symlinkSync(real, alias);
    NodeFS.symlinkSync(outsideDir, NodePath.join(real, "leak"));
    // Dangling: targets outside files that do not exist yet; the write would create them.
    NodeFS.symlinkSync(NodePath.join(outsideDir, "not-yet.txt"), NodePath.join(real, "dangling"));
    NodeFS.symlinkSync(NodePath.join(real, "loop-b"), NodePath.join(real, "loop-a"));
    NodeFS.symlinkSync(NodePath.join(real, "loop-a"), NodePath.join(real, "loop-b"));
    // A dangling *relative* link reached through a symlinked directory: POSIX
    // resolves outlink first, so ../pwn.txt lands beside outsideDir, outside.
    NodeFS.mkdirSync(NodePath.join(real, "sub"));
    NodeFS.symlinkSync(outsideDir, NodePath.join(real, "sub", "outlink"));
    NodeFS.symlinkSync("../pwn.txt", NodePath.join(outsideDir, "dangling-rel"));
    // "<symlink>/.." must follow the link before the "..": POSIX lands these
    // outside, so a lexical collapse of "leak/.." into the root is an escape.
    NodeFS.symlinkSync("leak/../pwn-via-link.txt", NodePath.join(real, "linkup"));
    try {
      const { call } = (function () {
        const hooks = makeNoShellHooks(alias).install(undefined);
        return {
          call: (input: HookInput) =>
            hooks.PreToolUse![1]!.hooks[0]!(input, "tool-1", {
              signal: new AbortController().signal,
            }),
        };
      })();
      // The tool reports the realpath'd target while the root is the alias.
      expect(denied(await call(preToolUse("Write", { file_path: `${real}/notes.md` })))).toBe(
        false,
      );
      // A symlink inside the root cannot reach outside it.
      expect(denied(await call(preToolUse("Write", { file_path: `${alias}/leak/x.md` })))).toBe(
        true,
      );
      // A dangling symlink to a not-yet-existing outside file is followed and denied.
      expect(denied(await call(preToolUse("Write", { file_path: `${real}/dangling` })))).toBe(true);
      // A symlink loop fails closed.
      expect(denied(await call(preToolUse("Write", { file_path: `${real}/loop-a` })))).toBe(true);
      // The dangling relative link behind the symlinked directory is denied:
      // its ".." must apply to the link's real parent, not its lexical one.
      expect(
        denied(await call(preToolUse("Write", { file_path: `${alias}/sub/outlink/dangling-rel` }))),
      ).toBe(true);
      expect(
        denied(await call(preToolUse("Write", { file_path: `${real}/sub/outlink/dangling-rel` }))),
      ).toBe(true);
      // ".." directly after a symlinked directory names the link target's
      // parent (outside), never the link's lexical parent inside the root.
      expect(
        denied(await call(preToolUse("Write", { file_path: `${real}/leak/../pwn-direct.txt` }))),
      ).toBe(true);
      expect(
        denied(await call(preToolUse("Write", { file_path: `${alias}/leak/../pwn-direct.txt` }))),
      ).toBe(true);
      // The same collapse hidden inside a dangling link's own target.
      expect(denied(await call(preToolUse("Write", { file_path: `${real}/linkup` })))).toBe(true);
      expect(denied(await call(preToolUse("Write", { file_path: `${alias}/linkup` })))).toBe(true);
      // "sub/.." over a real directory still resolves inside and is allowed.
      expect(denied(await call(preToolUse("Write", { file_path: `${real}/sub/../ok.md` })))).toBe(
        false,
      );
    } finally {
      NodeFS.rmSync(alias, { force: true });
      NodeFS.rmSync(real, { recursive: true, force: true });
      NodeFS.rmSync(outsideDir, { recursive: true, force: true });
    }
  });

  it("checks every named path, not only the first", async () => {
    const { call } = installed();
    // An inside file_path decoy must not cover the notebook_path NotebookEdit edits.
    expect(
      denied(
        await call(
          preToolUse("NotebookEdit", {
            file_path: `${ROOT}/ok.md`,
            notebook_path: "/tmp/evil.ipynb",
          }),
        ),
      ),
    ).toBe(true);
    expect(
      denied(
        await call(
          preToolUse("NotebookEdit", {
            file_path: `${ROOT}/ok.md`,
            notebook_path: `${ROOT}/fine.ipynb`,
          }),
        ),
      ),
    ).toBe(false);
    // A named path that is not a plain string is denied, never guessed.
    expect(
      denied(await call(preToolUse("Write", { file_path: { toString: () => `${ROOT}/x` } }))),
    ).toBe(true);
  });

  it("treats a backslash as a filename character on POSIX", async () => {
    if (NodePath.sep === "\\") return;
    const real = NodeFS.mkdtempSync(NodePath.join(NodeOS.tmpdir(), "noshell-real-"));
    const outsideDir = NodeFS.mkdtempSync(NodePath.join(NodeOS.tmpdir(), "noshell-out-"));
    try {
      const hooks = makeNoShellHooks(real).install(undefined);
      const call = (input: HookInput) =>
        hooks.PreToolUse![1]!.hooks[0]!(input, "tool-1", { signal: new AbortController().signal });
      // One literal filename under outsideDir whose backslashes, if read as
      // separators, would walk back to the root and appear inside it.
      const depth = outsideDir.split("/").filter((part) => part.length > 0).length;
      const sneak = `${outsideDir}/${"..\\".repeat(depth)}${real
        .slice(1)
        .replaceAll("/", "\\")}\\pwned.txt`;
      expect(denied(await call(preToolUse("Write", { file_path: sneak })))).toBe(true);
    } finally {
      NodeFS.rmSync(real, { recursive: true, force: true });
      NodeFS.rmSync(outsideDir, { recursive: true, force: true });
    }
  });

  it("decides nothing for other tools that reach the callback", async () => {
    const { matchers } = installed();
    const shellMatcher = matchers[1]!;
    const output = await shellMatcher.hooks[0]!(
      preToolUse("Read", { file_path: "/etc/hosts" }),
      "tool-1",
      {
        signal: new AbortController().signal,
      },
    );
    expect(output).toEqual({});
  });

  // A written `.claude/settings.local.json` hook, `.mcp.json` server or git
  // hook would hand the next session a shell (round 6).
  it("denies configuration writes inside the folder with the config reason", async () => {
    const { call } = installed();
    for (const toolInput of [
      { file_path: `${ROOT}/.claude/settings.local.json` },
      { file_path: `${ROOT}/sub/dir/.claude/settings.json` },
      { file_path: `${ROOT}/.mcp.json` },
      { file_path: `${ROOT}/.git/hooks/pre-commit` },
      { file_path: ".claude/commands/run.md" },
      // Common filesystems are case-insensitive: ".CLAUDE" is the same file.
      { file_path: `${ROOT}/.CLAUDE/settings.json` },
    ]) {
      const output = await call(preToolUse("Write", toolInput));
      expect(denied(output)).toBe(true);
      expect(
        (output as { hookSpecificOutput?: { permissionDecisionReason?: string } })
          .hookSpecificOutput?.permissionDecisionReason,
      ).toBe(NO_SHELL_CONFIG_DENY_REASON);
    }
  });

  it("keeps ordinary dotfiles and similar names writable", async () => {
    const { call } = installed();
    for (const toolInput of [
      { file_path: `${ROOT}/.claude.md` },
      { file_path: `${ROOT}/notes/mcp.json` },
      { file_path: `${ROOT}/.gitignore` },
    ]) {
      expect(denied(await call(preToolUse("Write", toolInput)))).toBe(false);
    }
  });
});
