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

  @Test func readyFlagsFollowTheComputer() async {
    let settings = VoiceSettings(defaults: defaults())
    #expect(!settings.gptLiveReady && !settings.lockedPhoneReady, "Nothing is ready before the computer says so")
    settings.engine = .gptLive
    #expect(settings.effectiveEngine == .builtIn)
    let mac = FixedStatus(VoiceStatus(liveKeySaved: true, liveAvailable: true, monthlySpentUsd: 3, monthlyCapUsd: 20, lockedPhoneVoice: true))
    await settings.refresh(from: mac)
    #expect(settings.gptLiveReady && settings.lockedPhoneReady)
    #expect(settings.effectiveEngine == .gptLive)
    #expect(settings.spend?.label == "$3.00 of $20.00 this month")
  }

  @Test func lockedPhoneTurnsOffWhenTheComputerCanNoLongerMintTheKey() async {
    let settings = VoiceSettings(defaults: defaults())
    settings.apply(VoiceStatus(liveKeySaved: false, liveAvailable: false, lockedPhoneVoice: true))
    settings.worksWhenLocked = true
    await settings.refresh(from: FixedStatus(VoiceStatus(liveKeySaved: false, liveAvailable: false, lockedPhoneVoice: false)))
    #expect(!settings.worksWhenLocked)
  }

  @Test func noSourceReadsAsUnavailable() async {
    let settings = VoiceSettings(defaults: defaults())
    settings.apply(VoiceStatus(liveKeySaved: true, liveAvailable: true, lockedPhoneVoice: true))
    await settings.refresh(from: nil)
    #expect(settings.status == .unavailable)
  }
}

@MainActor final class FixedStatus: VoiceStatusSource {
  let status: VoiceStatus?
  init(_ status: VoiceStatus) { self.status = status }
  func voiceStatus() async -> VoiceStatus? { status }
}
