import type { NativeListedTool, NativeTool } from "@specweave-studio/contracts";

/** The AI tools listed beside Codex and Claude Code, by the name people know. */
export const otherToolNames: Record<NativeListedTool, string> = {
  "claude-desktop": "Claude Desktop",
  gemini: "Gemini CLI",
  copilot: "Copilot CLI",
  cursor: "Cursor",
  opencode: "OpenCode",
  windsurf: "Windsurf",
  antigravity: "Antigravity",
};

export const toolLabels: Record<NativeTool, string> = {
  codex: "Codex",
  claude: "Claude Code",
  ...otherToolNames,
};
