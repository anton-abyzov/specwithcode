import AppIntents
import SWCFeatures

/// "Ask SpecWithCode" and "Talk to SpecWithCode": one voice turn with Persi.
/// An `AudioRecordingIntent`, so the microphone may stay open with the app in
/// the background while the turn's Live Activity shows.
struct AskPercyIntent: AudioRecordingIntent {
  static let title: LocalizedStringResource = "Ask Persi"
  static let description = IntentDescription("Talk to Persi, your SpecWithCode assistant, and hear the answer.")
  static let openAppWhenRun = false
  // Runs locked: the turn uses the voice-only login when the owner allowed
  // talk while locked, and otherwise says to unlock (1690 AC-02).
  static let authenticationPolicy: IntentAuthenticationPolicy = .alwaysAllowed

  @MainActor
  func perform() async throws -> some IntentResult {
    guard let model = AppLaunch.model else { return .result() }
    await VoiceTalk.shared.talk(model: model)
    await VoiceTalk.shared.waitUntilDone()
    return .result()
  }
}

/// "What needs me in SpecWithCode": asks Persi without waiting for words.
struct WhatNeedsMeIntent: AudioRecordingIntent {
  static let title: LocalizedStringResource = "What Needs Me"
  static let description = IntentDescription("Asks Persi what needs you and reads the answer.")
  static let openAppWhenRun = false
  // Built-in only: says to unlock when the phone is locked.
  static let authenticationPolicy: IntentAuthenticationPolicy = .alwaysAllowed

  @MainActor
  func perform() async throws -> some IntentResult {
    guard let model = AppLaunch.model else { return .result() }
    await VoiceTalk.shared.ask(VoiceTalk.whatNeedsMe, model: model)
    await VoiceTalk.shared.waitUntilDone()
    return .result()
  }
}

struct SpecWithCodeShortcuts: AppShortcutsProvider {
  static var appShortcuts: [AppShortcut] {
    AppShortcut(
      intent: AskPercyIntent(),
      phrases: ["Ask \(.applicationName)", "Talk to \(.applicationName)", "Ask Persi in \(.applicationName)"],
      shortTitle: "Ask Persi",
      systemImageName: "mic"
    )
    AppShortcut(
      intent: WhatNeedsMeIntent(),
      phrases: ["What needs me in \(.applicationName)"],
      shortTitle: "What Needs Me",
      systemImageName: "bell"
    )
  }
}
