import Foundation
import Testing
import SWCWatchCore
import SWCWire
@testable import SWCVoice

@MainActor @Suite struct VoiceSettingsStoreTests {
  func defaults() -> UserDefaults { UserDefaults(suiteName: "voice-settings-\(UUID().uuidString)")! }

  @Test func replyVoiceEditsOnlySendTheirOwnFieldToTheChosenMachine() async throws {
    let machine = FakeVoiceRpc()
    var storedKey = ""
    machine.answer = { _, payload in
      if let key = payload["patch"]?["voice"]?["elevenLabsApiKey"]?.stringValue {
        storedKey = key
      }
      return .object(["voice": .object(["provider": .string("local"), "elevenLabsApiKey": .string(storedKey.isEmpty ? "" : "••••••")])])
    }
    let initial = try await ReplyVoicePreferences.load(machine)
    #expect(!initial.hasKey)
    let saved = try await ReplyVoicePreferences.save(.key("fixture"), on: machine)
    #expect(saved.hasKey)
    _ = try await ReplyVoicePreferences.save(.provider("elevenlabs"), on: machine)
    _ = try await ReplyVoicePreferences.save(.voice("sarah"), on: machine)
    _ = try await ReplyVoicePreferences.save(.key("replacement"), on: machine)
    let removed = try await ReplyVoicePreferences.save(.key(""), on: machine)
    #expect(!removed.hasKey)
    #expect(machine.calls.first?.method == "server.getSettings")
    #expect(machine.calls.dropFirst().allSatisfy { $0.method == "server.updateSettings" })
    #expect(machine.calls.dropFirst().map { $0.payload["patch"]?["voice"] } == [
      .object(["elevenLabsApiKey": .string("fixture")]), .object(["provider": .string("elevenlabs")]),
      .object(["elevenLabsVoiceId": .string("sarah")]), .object(["elevenLabsApiKey": .string("replacement")]),
      .object(["elevenLabsApiKey": .string("")])
    ])
  }

  @Test func replyVoiceChoicesUseOnlyTheAccountVoiceId() {
    #expect(ReplyVoicePreferences.accountVoiceId(LiveVoice(id: "elevenlabs:sarah", name: "Sarah", provider: .elevenLabs)) == "sarah")
    #expect(ReplyVoicePreferences.accountVoiceId(LiveVoice(id: "gpt:marin", name: "Marin", provider: .gptLive)) == nil)
  }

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

  @Test func theWatchListKeepsEveryGPTLiveVoiceAndTheChoiceWithManyElevenLabsVoices() {
    let settings = VoiceSettings(defaults: defaults())
    let gpt = (0..<23).map { LiveVoice(id: "gpt:g\($0)", name: "G\($0)", provider: .gptLive) }
    let eleven = (0..<80).map { LiveVoice(id: "elevenlabs:e\($0)", name: "E\($0)", provider: .elevenLabs) }
    settings.apply(VoiceStatus(liveKeySaved: true, liveAvailable: true, lockedPhoneVoice: false, voices: gpt + eleven))
    settings.liveVoiceId = "elevenlabs:e70"
    let shown = settings.watchVoices
    #expect(shown.choices.count == WatchLimits.voices)
    #expect(shown.choices.filter { $0.provider == "GPT-Live" }.count == 23)
    #expect(shown.choices.first?.id == "elevenlabs:e0")
    #expect(shown.choices.contains { $0.id == "elevenlabs:e70" })
    #expect(shown.chosen == "elevenlabs:e70")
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

  /// 1795 AC-02: only the voice machine's own `lockedPhoneVoice: false`
  /// turns Talk while locked off; a failed call never does.
  @Test func aFailedStatusCallKeepsTalkWhileLockedOn() async {
    let settings = VoiceSettings(defaults: defaults())
    settings.apply(VoiceStatus(liveKeySaved: true, liveAvailable: true, lockedPhoneVoice: true))
    settings.worksWhenLocked = true
    await settings.refresh(from: FailingStatus())
    #expect(settings.status == .unavailable, "A failed call still reads as unavailable")
    #expect(settings.worksWhenLocked, "An error is not the Mac saying no")
    await settings.refresh(from: nil)
    #expect(settings.worksWhenLocked, "No route is not a no either")
    await settings.refresh(from: FixedStatus(VoiceStatus(liveKeySaved: true, liveAvailable: true, lockedPhoneVoice: false)))
    #expect(!settings.worksWhenLocked, "The voice machine's explicit no turns it off")
  }

  @Test func aMachineAnswerLookingLikeUnavailableStillCounts() async {
    let settings = VoiceSettings(defaults: defaults())
    settings.apply(VoiceStatus(liveKeySaved: true, liveAvailable: true, lockedPhoneVoice: true))
    settings.worksWhenLocked = true
    await settings.refresh(from: FixedStatus(.unavailable))
    #expect(!settings.worksWhenLocked, "An explicit answer counts whatever its values")
  }

  @Test func aTapRechecksPermissionEvenWhenTheLastAnswerWasOff() async {
    let settings = VoiceSettings(defaults: defaults())
    let off = FixedStatus(VoiceStatus(liveKeySaved: true, liveAvailable: true, lockedPhoneVoice: false))
    let on = FixedStatus(VoiceStatus(liveKeySaved: true, liveAvailable: true, lockedPhoneVoice: true))
    #expect(await settings.enableLockedVoice(from: off) { true } == .needsPermission)
    #expect(await settings.enableLockedVoice(from: on) { true } == .allowed)
    #expect(settings.worksWhenLocked)
    settings.worksWhenLocked = false
    #expect(await settings.enableLockedVoice(from: FailingStatus()) { true } == .unavailable)
    #expect(await settings.enableLockedVoice(from: nil) { true } == .unavailable)
    #expect(await settings.enableLockedVoice(from: on) { false } == .unavailable)
    #expect(!settings.worksWhenLocked)
  }

  @Test func offlineOrCancelledPermissionDoesNotEnableThePhone() async {
    let settings = VoiceSettings(defaults: defaults())
    let offline = FixedStatus(nil)
    #expect(await settings.enableLockedVoice(from: offline) { true } == .unavailable)
    let grant = FixedStatus(VoiceStatus(liveKeySaved: true, liveAvailable: true, lockedPhoneVoice: true))
    let pending = Task { @MainActor in
      await settings.enableLockedVoice(from: grant) { true }
    }
    pending.cancel()
    #expect(await pending.value == .unavailable)
    #expect(!settings.worksWhenLocked)
    #expect(!settings.lockedPhoneReady)
  }

  @Test func noSourceReadsAsUnavailable() async {
    let settings = VoiceSettings(defaults: defaults())
    settings.apply(VoiceStatus(liveKeySaved: true, liveAvailable: true, lockedPhoneVoice: true))
    await settings.refresh(from: nil)
    #expect(settings.status == .unavailable)
  }

  @Test func anEngineNeverChosenBecomesLiveOnceTheComputerHasItAndAChoiceStays() {
    let ready = VoiceStatus(liveKeySaved: true, liveAvailable: true, monthlySpentUsd: 0, monthlyCapUsd: 10, sessionLimitMinutes: 20, lockedPhoneVoice: false)
    let fresh = VoiceSettings(defaults: UserDefaults(suiteName: "voice-unset-\(UUID().uuidString)")!)
    #expect(!fresh.engineChosen && fresh.engine == .builtIn)
    fresh.apply(ready)
    #expect(fresh.engineChosen && fresh.engine == .gptLive)

    let suite = "voice-kept-\(UUID().uuidString)"
    let chosen = VoiceSettings(defaults: UserDefaults(suiteName: suite)!)
    chosen.engine = .builtIn
    chosen.apply(ready)
    #expect(chosen.engine == .builtIn, "a person's Built-in choice stays")
    #expect(VoiceSettings(defaults: UserDefaults(suiteName: suite)!).engineChosen)
  }
}

@MainActor final class FixedStatus: VoiceStatusSource {
  let status: VoiceStatus?
  init(_ status: VoiceStatus?) { self.status = status }
  func voiceStatus() async -> VoiceStatus? { status }
}

/// A machine whose `voice.status` call fails.
@MainActor final class FailingStatus: VoiceStatusSource {
  func voiceStatus() async -> VoiceStatus? { .unavailable }
  func voiceAnswer() async -> VoiceStatusAnswer { .failed }

}
