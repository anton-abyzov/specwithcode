/**
 * Which helper the desktop talks to, and the build switch for Persi Jarvis on Windows
 * (increment 1954). The macOS helper never sends `platform` in its hello reply; the Windows
 * helper always sends `platform: "windows"`. Readers in protocol.ts take the platform of the
 * machine the desktop runs on and default to macOS, so every macOS reading stays as it was.
 */

/**
 * Persi Jarvis on Windows. While false a Windows build behaves as before: Jarvis answers
 * `not_macos`, no Jarvis IPC or bridge exists and the installer ships no helper. It turns on only
 * after every row of the increment's parity checklist passed on its named verifier.
 */
export const LIVE_AGENT_WINDOWS: boolean = false;

export const LIVE_AGENT_PLATFORMS = ["macos", "windows"] as const;
export type LiveAgentPlatform = (typeof LIVE_AGENT_PLATFORMS)[number];

/** The helper platform for a Node platform name; `null` where Persi Jarvis has no helper. */
export function liveAgentPlatformOf(platform: string): LiveAgentPlatform | null {
  if (platform === "darwin") return "macos";
  if (platform === "win32") return "windows";
  return null;
}

/** Whether Persi Jarvis may open on this machine: always on macOS, on Windows only with the switch. */
export function liveAgentAvailableOn(
  platform: string,
  windows: boolean = LIVE_AGENT_WINDOWS,
): boolean {
  const helper = liveAgentPlatformOf(platform);
  return helper === "macos" || (helper === "windows" && windows);
}
