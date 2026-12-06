import Foundation
import Testing
@testable import SWCVoice

@MainActor @Suite struct VoiceSettingsStoreTests {
  func defaults() -> UserDefaults { UserDefaults(suiteName: "voice-settings-\(UUID().uuidString)")! }

  @Test func builtInAndUnlockedOnlyByDefault() {
    let settings = VoiceSettings(defaults: defaults())
    #expect(settings.engine == .builtIn)
    #expect(settings.worksWhenLocked == false)
  }

  @Test func choicesAreKept() {
    let store = defaults()
    let settings = VoiceSettings(defaults: store)
    settings.engine = .gptLive
    settings.worksWhenLocked = true
    let again = VoiceSettings(defaults: store)
    #expect(again.engine == .gptLive)
    #expect(again.worksWhenLocked)
  }

  @Test func anUnknownEngineFallsBackToBuiltIn() {
    let store = defaults()
    store.set("gemini", forKey: VoiceSettings.engineKey)
    #expect(VoiceSettings(defaults: store).engine == .builtIn)
  }

  @Test func spendReadsInDollars() {
    #expect(VoiceSpend(usedCents: 120, limitCents: 1000).label == "$1.20 of $10.00 this month")
    #expect(VoiceSpend(usedCents: 5, limitCents: 1000).label == "$0.05 of $10.00 this month")
  }

  @Test func theConsentLineNamesOpenAIAndTheOwnersKey() {
    #expect(VoiceSettings.consentLine.contains("OpenAI"))
    #expect(VoiceSettings.consentLine.contains("your own OpenAI key"))
  }
}
