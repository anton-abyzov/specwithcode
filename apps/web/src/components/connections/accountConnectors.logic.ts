/** The words and the sign-in command for one claude.ai connector. Pure. */

/** The state Claude Code reported, as the page words it. */
export function connectorStateLabel(state: string): string {
  switch (state) {
    case "connected":
      return "Connected";
    case "needs_sign_in":
      return "Needs sign-in";
    case "failed":
      return "Not responding";
    default:
      // A state this build does not know, from a newer machine.
      return "Not checked";
  }
}

/**
 * The command that signs Claude Code in to a connector, or null when the name
 * cannot be put in a command to paste: a quote, a backslash, a control
 * character, `$`, a backtick, `!`, `%` or `^` would not survive every shell as
 * typed (cmd.exe expands `%NAME%` inside double quotes).
 */
export function connectorSignInCommand(name: string): string | null {
  if (name.trim() === "" || /["'\\$`!%^\p{C}]/u.test(name)) return null;
  return `claude mcp login "claude.ai ${name}" --no-browser`;
}
