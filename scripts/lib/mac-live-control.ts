/** Both binaries ship outside app.asar under Resources/voice, with separate entry points. */
export const MAC_LIVE_CONTROL_NAME = "persi-live-control";
const liveControlSources = [
  "LiveAccess.swift",
  "LiveSpeech.swift",
  "LiveResolver.swift",
  "LiveSelection.swift",
  "LiveHUD.swift",
  "LivePanel.swift",
  "LiveOverlay.swift",
  // Agent mode (`--agent`), macOS 14+ at run time; the binary still targets macOS 12.
  "LiveAgent.swift",
  "LiveCapture.swift",
  "LiveElements.swift",
  "LiveInput.swift",
  "LiveTakeover.swift",
  "LiveCompanion.swift",
  "LiveInk.swift",
  "LivePermissions.swift",
  "LiveAgentSpeech.swift",
  "main.swift",
].map((name) => `native/live-control/${name}`);

// Share the generated official vector artwork with the native companion.
export const MAC_LIVE_CONTROL_SOURCES = [
  ...liveControlSources,
  "apps/ios/Watch/PersiMarkOutlines.swift",
];

export function macVoicePrograms(voiceExecutable: string) {
  return [
    { name: voiceExecutable, flags: [], sources: ["native/voice/main.swift"] },
    {
      name: MAC_LIVE_CONTROL_NAME,
      flags: ["-swift-version", "5"],
      sources: MAC_LIVE_CONTROL_SOURCES,
    },
  ] as const;
}
