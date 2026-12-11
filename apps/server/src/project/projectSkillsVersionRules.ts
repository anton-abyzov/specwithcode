/**
 * Small rules behind the Skills view's version and lock checks: the
 * frontmatter keys vskill strips for agents other than Claude Code, whether a
 * lock entry's version agrees with the file, and which agents a lock entry
 * was installed for.
 *
 * @module project/projectSkillsVersionRules
 */

/** Claude Code-only frontmatter keys vskill strips for other agents (vskill `CLAUDE_ONLY_KEYS`). */
export const CLAUDE_ONLY_KEYS: ReadonlyArray<string> = [
  "user-invocable",
  "user-invokable",
  "allowed-tools",
  "model",
  "argument-hint",
  "context",
];

/**
 * True when a frontmatter line belongs to the value of the key above it:
 * indented, a block list item, or the column-0 `]` or `}` that closes a
 * multiline flow collection (optionally followed by spaces or a comment).
 */
function isContinuationLine(line: string): boolean {
  return (
    /^[ \t]/.test(line) ||
    line === "-" ||
    line.startsWith("- ") ||
    /^[\]}][ \t]*(?:#.*)?$/.test(line)
  );
}

/** A blank line or a column-0 YAML comment: neither ends a value block by itself. */
function isBlankOrComment(line: string): boolean {
  return line.trim() === "" || line.startsWith("#");
}

/**
 * vskill's `stripTopLevelKeys`: drop each matching column-0 `key:` line with
 * every line that continues its value (indented lines, block list items),
 * until the next top-level line. A blank or column-0 comment line inside the
 * dropped value goes with it; one that only separates it from the next key stays. Nested keys
 * such as `metadata.model` stay. The text after the last newline, the part
 * before the closing `---`, is always kept.
 */
export function stripTopLevelKeys(block: string, keys: ReadonlyArray<string>): string {
  if (keys.length === 0) return block;
  const keySet = new Set(keys);
  const lines = block.split("\n");
  const out: Array<string> = [];
  let skipping = false;
  for (let index = 0; index < lines.length; index++) {
    const line = lines[index]!;
    const isLast = index === lines.length - 1;
    if (skipping && !isLast) {
      if (isContinuationLine(line)) continue;
      if (isBlankOrComment(line)) {
        let next = index + 1;
        while (next < lines.length - 1 && isBlankOrComment(lines[next]!)) next++;
        if (next < lines.length - 1 && isContinuationLine(lines[next]!)) continue;
      }
    }
    skipping = false;
    const key = /^([A-Za-z0-9_-]+)[ \t]*:/.exec(line)?.[1];
    if (!isLast && key !== undefined && keySet.has(key)) {
      skipping = true;
      continue;
    }
    out.push(line);
  }
  return out.join("\n");
}

/**
 * Whether a lock entry's version and the file's version agree: equal, either
 * side unknown, or the lock names another version the file declares. vskill
 * locks the top-level `version` first while the page reads `metadata.version`
 * first, so a file with both keys agrees with either.
 */
export function lockVersionAgrees(
  lockVersion: string | null,
  fileVersion: string | null | undefined,
  declaredVersions: ReadonlyArray<string> = [],
): boolean {
  return (
    lockVersion === null ||
    fileVersion == null ||
    lockVersion === fileVersion ||
    declaredVersions.includes(lockVersion)
  );
}

/** The sentence for a lock entry and a file that name different versions. */
export function lockVersionMismatchIssue(lockVersion: string, fileVersion: string): string {
  return `The lock records ${lockVersion}, the file says ${fileVersion}.`;
}

/** vskill's agent ids that read their own copy, not the shared `.agents/skills` folder. */
const OWN_COPY_AGENTS: ReadonlySet<string> = new Set(["claude-code"]);

/**
 * True when a lock entry records the agents it was installed for and none of
 * them reads the shared folder, so Codex, Copilot and Gemini do not have it.
 */
export function installedForClaudeOnly(agents: ReadonlyArray<string> | null | undefined): boolean {
  return agents != null && agents.length > 0 && agents.every((agent) => OWN_COPY_AGENTS.has(agent));
}

export const CLAUDE_ONLY_INSTALL_ISSUE =
  "Installed for Claude Code only. Codex, Copilot and Gemini do not have it.";

/** The sentence for a lock entry whose version vskill filled in because the skill declares none. */
export function versionNotDeclaredIssue(lockVersion: string | null): string {
  return lockVersion === null
    ? "The skill does not declare a version."
    : `The skill does not declare a version. The lock's ${lockVersion} is a placeholder.`;
}
