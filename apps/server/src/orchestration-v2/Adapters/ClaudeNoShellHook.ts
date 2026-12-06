// @effect-diagnostics nodeBuiltinImport:off
import type { HookCallback, Options } from "@anthropic-ai/claude-agent-sdk";
import * as nodeFS from "node:fs";
import * as nodePath from "node:path";

/**
 * Narrow personal-assistant conversations (1687 AC-05): the session has no
 * shell and writes stay inside the assistant's own folder. `disallowedTools`
 * removes the shell tools from the session; these hooks are the backstop
 * that holds in every permission mode, `bypassPermissions` and the
 * skip-permissions launch argument included, and inside native subagents,
 * which run in the same session and share its hooks.
 */

export const CLAUDE_SHELL_TOOLS = ["Bash", "BashOutput", "KillShell"] as const;

const WRITE_TOOLS = ["Write", "Edit", "MultiEdit", "NotebookEdit"] as const;

export const NO_SHELL_DENY_REASON =
  "This personal assistant conversation runs without a shell. Send command or repository work to a project with studio_project_route, or start a worker with delegate_task.";

export function noShellWriteDenyReason(root: string): string {
  return `This personal assistant conversation writes files only inside its own folder (${root}). Send file work elsewhere to a project with studio_project_route, or start a worker with delegate_task.`;
}

type HookOutput = Awaited<ReturnType<HookCallback>>;

const deny = (reason: string): HookOutput => ({
  hookSpecificOutput: {
    hookEventName: "PreToolUse",
    permissionDecision: "deny",
    permissionDecisionReason: reason,
  },
});

/**
 * Resolves symlinks in the deepest existing ancestor of `absolute` and keeps
 * the not-yet-existing tail as-is; a dangling symlink is followed to its
 * (not-yet-existing) target, so a link inside the root cannot name a file
 * the next write would create outside it. Throws on a symlink chain longer
 * than plausible (a loop); the caller treats that as outside.
 */
function canonicalize(absolute: string, hops: number = 0): string {
  if (hops > 40) throw new Error("symlink chain too long");
  let base = absolute;
  const tail: Array<string> = [];
  for (;;) {
    try {
      return nodePath.join(nodeFS.realpathSync.native(base), ...tail);
    } catch {
      let linkTarget: string | null = null;
      try {
        if (nodeFS.lstatSync(base).isSymbolicLink()) linkTarget = nodeFS.readlinkSync(base);
      } catch {
        // Not present at all: keep walking to the parent.
      }
      if (linkTarget !== null) {
        // The parent may itself be a symlink: canonicalize it first, or a
        // relative target's ".." would collapse the link's name lexically
        // and misplace the result inside the root.
        const linkParent = canonicalize(nodePath.dirname(base), hops + 1);
        return canonicalize(
          nodePath.join(nodePath.resolve(linkParent, linkTarget), ...tail),
          hops + 1,
        );
      }
      const parent = nodePath.dirname(base);
      if (parent === base) return nodePath.join(base, ...tail);
      tail.unshift(nodePath.basename(base));
      base = parent;
    }
  }
}

/** Whether `candidate`, resolved against `root`, stays at or below `root`. */
function staysInside(root: string, candidate: string): boolean {
  try {
    const canonicalRoot = canonicalize(nodePath.resolve(root));
    const resolved = canonicalize(nodePath.resolve(root, candidate));
    const relative = nodePath.relative(canonicalRoot, resolved);
    return relative === "" || (!relative.startsWith("..") && !nodePath.isAbsolute(relative));
  } catch {
    return false;
  }
}

/** The path a write tool would touch; null when the input names none. */
function writeToolPath(toolInput: unknown): string | null {
  if (typeof toolInput !== "object" || toolInput === null) return null;
  const record = toolInput as Record<string, unknown>;
  const candidate = record.file_path ?? record.notebook_path ?? record.path;
  return typeof candidate === "string" && candidate.length > 0 ? candidate : null;
}

export function makeNoShellHooks(writableRoot: string): {
  readonly install: (existing: Options["hooks"]) => NonNullable<Options["hooks"]>;
} {
  const shellHook: HookCallback = (input) =>
    Promise.resolve(
      input.hook_event_name === "PreToolUse" &&
        (CLAUDE_SHELL_TOOLS as ReadonlyArray<string>).includes(input.tool_name)
        ? deny(NO_SHELL_DENY_REASON)
        : {},
    );
  const writeHook: HookCallback = (input) => {
    if (
      input.hook_event_name !== "PreToolUse" ||
      !(WRITE_TOOLS as ReadonlyArray<string>).includes(input.tool_name)
    )
      return Promise.resolve({});
    const target = writeToolPath(input.tool_input);
    // A write whose target the hook cannot read is denied, never guessed.
    return Promise.resolve(
      target !== null && staysInside(writableRoot, target)
        ? {}
        : deny(noShellWriteDenyReason(writableRoot)),
    );
  };
  const install = (existing: Options["hooks"]): NonNullable<Options["hooks"]> => ({
    ...existing,
    PreToolUse: [
      ...(existing?.PreToolUse ?? []),
      { matcher: CLAUDE_SHELL_TOOLS.join("|"), hooks: [shellHook] },
      { matcher: WRITE_TOOLS.join("|"), hooks: [writeHook] },
    ],
  });
  return { install };
}
