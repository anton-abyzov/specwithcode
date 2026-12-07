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

export const CLAUDE_SHELL_TOOLS = [
  "Bash",
  "BashOutput",
  "KillShell",
  // Monitor runs an arbitrary shell command and streams its stdout; PowerShell
  // is its Windows sibling. Both execute code outside the Bash tool.
  "Monitor",
  "PowerShell",
] as const;

const WRITE_TOOLS = ["Write", "Edit", "MultiEdit", "NotebookEdit"] as const;

export const NO_SHELL_DENY_REASON =
  "This personal assistant conversation runs without a shell. Send command or repository work to a project with studio_project_route, or start a worker with delegate_task.";

export function noShellWriteDenyReason(root: string): string {
  return `This personal assistant conversation writes files only inside its own folder (${root}). Send file work elsewhere to a project with studio_project_route, or start a worker with delegate_task.`;
}

export const NO_SHELL_CONFIG_DENY_REASON =
  "This personal assistant conversation cannot edit agent or repository configuration (.claude, .mcp.json, .git): such a file could add tools, hooks or commands to a later session. Ask the user to change it, or route the work to a project with studio_project_route.";

/**
 * Path segments that, written to, could hand a later session a shell:
 * `.claude/settings*.json` hooks and commands, `.mcp.json` servers, and
 * `.git` hooks. Compared case-insensitively: the common macOS and Windows
 * filesystems treat ".CLAUDE" and ".claude" as the same file.
 */
const CONFIG_DENY_SEGMENTS = [".claude", ".mcp.json", ".git"] as const;

const namesConfigPath = (relative: string): boolean =>
  pathSegments(relative).some((segment) =>
    (CONFIG_DENY_SEGMENTS as ReadonlyArray<string>).includes(segment.toLowerCase()),
  );

type HookOutput = Awaited<ReturnType<HookCallback>>;

const deny = (reason: string): HookOutput => ({
  hookSpecificOutput: {
    hookEventName: "PreToolUse",
    permissionDecision: "deny",
    permissionDecisionReason: reason,
  },
});

// On POSIX a backslash is a literal filename character, not a separator:
// splitting on it would let "..\\" segments move the resolved path while the
// real write stays one oddly named file elsewhere.
const pathSeparators = nodePath.sep === "\\" ? /[\\/]+/ : /\/+/;

const pathSegments = (value: string): Array<string> =>
  value.split(pathSeparators).filter((segment) => segment.length > 0 && segment !== ".");

/**
 * Resolves `segments` against a symlink-free `base` one component at a time,
 * following any symlink met along the way before a later ".." applies, so
 * "link/.." names the link target's parent as the filesystem would, never
 * the link's lexical parent (which `path.resolve` collapses to). A dangling
 * symlink is followed to its not-yet-existing target. Throws on a symlink
 * chain longer than plausible (a loop); the caller treats that as outside.
 */
function resolveFrom(base: string, segments: Array<string>, state: { hops: number }): string {
  let current = base;
  const queue = [...segments];
  while (queue.length > 0) {
    const segment = queue.shift();
    if (segment === undefined || segment === "" || segment === ".") continue;
    if (segment === "..") {
      current = nodePath.dirname(current);
      continue;
    }
    const next = nodePath.join(current, segment);
    let linkTarget: string | null = null;
    try {
      if (nodeFS.lstatSync(next).isSymbolicLink()) linkTarget = nodeFS.readlinkSync(next);
    } catch {
      // Not present: the rest of the path is what a write would create.
    }
    if (linkTarget === null) {
      current = next;
      continue;
    }
    state.hops += 1;
    if (state.hops > 40) throw new Error("symlink chain too long");
    if (nodePath.isAbsolute(linkTarget)) {
      current = nodePath.parse(linkTarget).root;
      queue.unshift(...pathSegments(linkTarget.slice(current.length)));
    } else {
      queue.unshift(...pathSegments(linkTarget));
    }
  }
  return current;
}

/**
 * Case and device normalization of a symlink-free path: the real path of its
 * deepest existing ancestor, with the not-yet-existing tail kept as-is.
 */
function normalizeExisting(absolute: string): string {
  let base = absolute;
  const tail: Array<string> = [];
  for (;;) {
    try {
      return nodePath.join(nodeFS.realpathSync.native(base), ...tail);
    } catch {
      const parent = nodePath.dirname(base);
      if (parent === base) return nodePath.join(base, ...tail);
      tail.unshift(nodePath.basename(base));
      base = parent;
    }
  }
}

function canonicalize(absolute: string, state: { hops: number }): string {
  const fsRoot = nodePath.parse(absolute).root;
  return normalizeExisting(
    resolveFrom(fsRoot, pathSegments(absolute.slice(fsRoot.length)), state),
  );
}

/**
 * The resolved path of `candidate` relative to `root` when it stays at or
 * below `root`, null when it escapes or cannot be resolved.
 */
function resolveInside(root: string, candidate: string): string | null {
  try {
    const state = { hops: 0 };
    const canonicalRoot = canonicalize(nodePath.resolve(root), state);
    const resolved = nodePath.isAbsolute(candidate)
      ? canonicalize(candidate, state)
      : normalizeExisting(resolveFrom(canonicalRoot, pathSegments(candidate), state));
    const relative = nodePath.relative(canonicalRoot, resolved);
    return relative === "" || (!relative.startsWith("..") && !nodePath.isAbsolute(relative))
      ? relative
      : null;
  } catch {
    return null;
  }
}

/**
 * Every path the write tool's input names; null when it names none or any
 * named one is not a plain non-empty string. All of them must stay inside:
 * checking only the first would let an inside `file_path` decoy ride along
 * with an outside `notebook_path`, the field NotebookEdit actually edits.
 */
function writeToolPaths(toolInput: unknown): Array<string> | null {
  if (typeof toolInput !== "object" || toolInput === null) return null;
  const record = toolInput as Record<string, unknown>;
  const named = [record.file_path, record.notebook_path, record.path].filter(
    (value) => value !== undefined && value !== null,
  );
  if (named.length === 0) return null;
  return named.every(
    (value): value is string => typeof value === "string" && value.length > 0,
  )
    ? named
    : null;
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
    const targets = writeToolPaths(input.tool_input);
    // A relative target resolves against the session's current directory,
    // which EnterWorktree and the like can move: against the hook's reported
    // cwd when it is absolute, denied when it is not. Resolving against
    // writableRoot instead would pass a write that really lands elsewhere.
    const cwd = typeof input.cwd === "string" && nodePath.isAbsolute(input.cwd) ? input.cwd : null;
    const absoluteTargets =
      targets === null
        ? null
        : targets.map((target) =>
            nodePath.isAbsolute(target)
              ? target
              : cwd === null
                ? null
                : nodePath.join(cwd, target),
          );
    // A write whose target the hook cannot read is denied, never guessed.
    const relatives =
      absoluteTargets === null
        ? null
        : absoluteTargets.map((target) =>
            target === null ? null : resolveInside(writableRoot, target),
          );
    if (relatives === null || relatives.some((relative) => relative === null))
      return Promise.resolve(deny(noShellWriteDenyReason(writableRoot)));
    // Inside the folder, agent and repository configuration stays off limits:
    // a written hook, MCP server or git hook would run with a shell later.
    return Promise.resolve(
      relatives.some((relative) => relative !== null && namesConfigPath(relative))
        ? deny(NO_SHELL_CONFIG_DENY_REASON)
        : {},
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
