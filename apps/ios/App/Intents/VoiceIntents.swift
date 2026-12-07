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
  // talk while locked, on either engine, and otherwise says how to turn it on
  // or renew it (1690 AC-02, 1702 AC-06). Never opens the app or a finder.
  static let authenticationPolicy: IntentAuthenticationPolicy = .alwaysAllowed

  @MainActor
  func perform() async throws -> some IntentResult {
    guard let model = AppLaunch.model else { throw VoiceIntentError.notReady }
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
  // Locked: asks over the voice-only login when Talk while locked is on, and
  // otherwise says how to turn it on or renew it (1702 AC-06).
  static let authenticationPolicy: IntentAuthenticationPolicy = .alwaysAllowed

  @MainActor
  func perform() async throws -> some IntentResult {
    guard let model = AppLaunch.model else { throw VoiceIntentError.notReady }
    await VoiceTalk.shared.ask(VoiceTalk.whatNeedsMe, model: model)
    await VoiceTalk.shared.waitUntilDone()
    return .result()
  }
}

/// What Siri says when the app could not start a turn at all, as on a cold
/// start before the app has ever opened (1702 AC-06): never a silent end.
enum VoiceIntentError: Error, CustomLocalizedStringResourceConvertible {
  case notReady

  var localizedStringResource: LocalizedStringResource {
    "SpecWithCode is still starting. Open it once, then ask again."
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
