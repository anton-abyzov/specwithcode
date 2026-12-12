import type { HookCallback, Options } from "@anthropic-ai/claude-agent-sdk";
import { linkForm } from "../../safety/linkForm.ts";

// Literal URLs only. Shell expansion, redirects and scripts can choose other destinations.
const install =
  /(?:^|[\s;&|()])(?:(?:npm|pnpm|yarn|bun)\s+(?:i|install|ci|add)|(?:pip[23]?|uv(?:\s+pip)?|brew|cargo|go)\s+install|uv\s+add)(?=\s|$|[;&|)])/i;

function report(tool: string, input: unknown): string {
  const field = tool === "WebFetch" ? "url" : "command";
  const raw = (input as Record<string, unknown> | null)?.[field];
  if (typeof raw !== "string" || !raw.trim()) throw new Error("Missing tool input");
  if (tool === "WebFetch") return linkForm(raw);
  // Bound the transcript by distinct verdicts, even for generated commands.
  const notes = new Set<string>();
  if (install.test(raw))
    notes.add("Package install detected. Package contents and reputation were not checked.");
  for (const match of raw.matchAll(/https?:\/\/[^\s'"`<>|;()]+/gi)) {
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
