import type { HookCallback, Options } from "@anthropic-ai/claude-agent-sdk";
import { linkForm } from "../../safety/linkForm.ts";

// Literal URLs only. Shell expansion, redirects and scripts can choose other destinations.
const manager = /(?:^|[\s;&|()'"/])(npm|pnpm|yarn|bun|pip[23]?|uv|brew|cargo|go)\s+/gi;
const verbs = new Set(["i", "install", "ci", "add"]);

// Recognise common invocations, including a quoted subshell and global flags.
// Keep the lookahead bounded and never log the tokens (which can include credentials).
function hasInstall(command: string): boolean {
  for (const match of command.matchAll(manager)) {
    const args = command
      .slice(match.index + match[0].length, match.index + match[0].length + 1024)
      .split(/[;&|()\n]/, 1)[0]!
      .trim()
      .split(/\s+/, 32);
    const name = match[1]!.toLowerCase();
    for (let i = 0; i < args.length; i++) {
      const arg = args[i]!;
      if (arg.startsWith("-")) {
        if (/^(?:--filter|-F|--prefix|--dir|-C|--cwd|--registry|--workspace|-w)$/.test(arg)) i++;
        continue;
      }
      if (name === "uv" && (arg === "pip" || arg === "tool")) continue;
      if (verbs.has(arg.replace(/['"]$/, ""))) return true;
      break;
    }
  }
  return false;
}

function report(tool: string, input: unknown): string {
  const field = tool === "WebFetch" ? "url" : "command";
  const raw = (input as Record<string, unknown> | null)?.[field];
  if (typeof raw !== "string" || !raw.trim()) throw new Error("Missing tool input");
  if (tool === "WebFetch") return linkForm(raw);
  // Bound the transcript by distinct verdicts, even for generated commands.
  const notes = new Set<string>();
  if (hasInstall(raw))
    notes.add("Package install detected. Package contents and reputation were not checked.");
  for (const match of raw.matchAll(/https?:\/\/[^\s'"<>|;()]+/gi)) {
    const url = match[0];
    notes.add(
      /[$`]/.test(url)
        ? "Could not check a dynamic shell link. No threat list was consulted."
        : linkForm(url),
    );
  }
  return [...notes].join("\n");
}

const check: HookCallback = async (input) => {
  if (input.hook_event_name !== "PreToolUse" || !["Bash", "WebFetch"].includes(input.tool_name))
    return {};
  try {
    const message = report(input.tool_name, input.tool_input);
    // Omit permissionDecision so existing restrictions and prompts still apply.
    return message
      ? {
          systemMessage: message,
          hookSpecificOutput: { hookEventName: "PreToolUse", additionalContext: message },
        }
      : {};
  } catch {
    return {
      hookSpecificOutput: {
        hookEventName: "PreToolUse",
        permissionDecision: "deny",
        permissionDecisionReason: "Persi could not run the local link check.",
      },
    };
  }
};

export function withClaudeSafetyHook(existing: Options["hooks"]): NonNullable<Options["hooks"]> {
  return {
    ...existing,
    PreToolUse: [
      ...(existing?.PreToolUse ?? []),
      { matcher: "Bash|WebFetch", onFailure: "block", hooks: [check] },
    ],
  };
}
