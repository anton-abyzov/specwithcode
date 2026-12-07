import AppIntents
import SWCFeatures
import SWCWatchCore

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
    await VoiceTalk.shared.talk(model: model, surface: .siri)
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
    await VoiceTalk.shared.ask(VoiceTalk.whatNeedsMe, model: model, surface: .siri)
    await VoiceTalk.shared.waitUntilDone()
    return .result()
  }
}

/// "Ask a question in SpecWithCode": Siri takes the question itself, so a
/// daily question or a find request is one exchange and the app never opens
/// its microphone or a finder (1702 AC-06). The answer is read like any other.
struct AskPersiQuestionIntent: AudioRecordingIntent {
  static let title: LocalizedStringResource = "Ask Persi a Question"
  static let description = IntentDescription("Ask Persi one question, such as what needs you or where a thread is, and hear the answer.")
  static let openAppWhenRun = false
  // As Ask Persi: the voice-only login while locked when the owner allowed it.
  static let authenticationPolicy: IntentAuthenticationPolicy = .alwaysAllowed

  @Parameter(title: "Question", requestValueDialog: "What would you like to ask Persi?")
  var question: String

  @MainActor
  func perform() async throws -> some IntentResult {
    guard let model = AppLaunch.model else { throw VoiceIntentError.notReady }
    let words = question.trimmingCharacters(in: .whitespacesAndNewlines)
    guard !words.isEmpty else { throw $question.needsValueError("What would you like to ask Persi?") }
    await VoiceTalk.shared.ask(HeardText.corrected(words), model: model, surface: .siri)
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
      intent: AskPersiQuestionIntent(),
      phrases: ["Ask a question in \(.applicationName)", "Find a thread in \(.applicationName)"],
      shortTitle: "Ask a Question",
      systemImageName: "text.bubble"
    )
    AppShortcut(
      intent: WhatNeedsMeIntent(),
      phrases: ["What needs me in \(.applicationName)"],
      shortTitle: "What Needs Me",
      systemImageName: "bell"
    )
  }
}
