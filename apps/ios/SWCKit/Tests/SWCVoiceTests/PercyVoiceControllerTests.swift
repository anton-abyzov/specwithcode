import Foundation
import Testing
import SWCWatchCore
@testable import SWCVoice

@MainActor @Suite struct PercyVoiceControllerTests {
  let percy = WatchTarget(kind: .aide, environmentId: "m", itemId: "p")

  @Test func aTurnSendsTheWordsOnceAndReadsTheReply() async {
    let listener = FakeListener()
    listener.phrases = ["what needs me in spec with code"]
    let (voice, link, _, speaker, uses) = makeController(listener: listener)
    let words = await voice.talk()
    #expect(words == "what needs me in SpecWithCode")
    #expect(link.said.map(\.0) == ["what needs me in SpecWithCode"])
    #expect(link.said.map(\.1) == ["voice-1"])
    #expect(voice.phase == .thinking)
    // The earlier answer that was there when the chat opened is never read.
    #expect(speaker.spoken.isEmpty)
    link.push(WatchConversation(target: percy, title: "Persi", isRunning: true, replyId: "old", reply: "Earlier answer."))
    link.push(WatchConversation(target: percy, title: "Persi", replyId: "new", reply: "Two threads need you.\n\n| a | b |"))
    #expect(speaker.spoken == ["Two threads need you. The rest is on your iPhone."])
    #expect(voice.phase == .talking)
    speaker.finish()
    #expect(voice.phase == .ready)
    #expect(uses() == [.listening, .waiting, .speaking, .idle])
  }

  @Test func theSameReplyIsNeverReadTwice() async {
    let listener = FakeListener()
    listener.phrases = ["hello"]
    let (voice, link, _, speaker, _) = makeController(listener: listener)
    await voice.talk()
    let reply = WatchConversation(target: percy, title: "Persi", replyId: "r1", reply: "Hi.")
    link.push(reply)
    speaker.finish()
    link.push(reply)
    #expect(speaker.spoken == ["Hi."])
  }

  @Test func silenceSendsNothingAndLetsTheAudioGo() async {
    let (voice, link, _, speaker, uses) = makeController()
    #expect(await voice.talk() == "")
    #expect(link.said.isEmpty)
    #expect(speaker.spoken.isEmpty)
    #expect(voice.phase == .ready)
    #expect(uses() == [.listening, .idle])
    #expect(voice.audioUse == .idle)
  }

  @Test func aRefusedMessageIsSpokenNotShown() async {
    let listener = FakeListener()
    listener.phrases = ["status"]
    let link = FakeLink()
    link.answer = .refused("Your computer is offline.")
    let (voice, _, _, speaker, _) = makeController(link: link, listener: listener)
    await voice.talk()
    #expect(speaker.spoken == ["Your computer is offline."])
    #expect(voice.state.problem == "Your computer is offline.")
  }

  @Test func noPercyIsSaidAloud() async {
    let link = FakeLink()
    link.chat = nil
    let (voice, _, _, speaker, _) = makeController(link: link)
    await voice.talk()
    #expect(speaker.spoken == [PercyVoiceController.noPercyLine])
  }

  @Test func aCardIsAnnouncedOnceAndNeverAnsweredByVoice() async {
    let listener = FakeListener()
    listener.phrases = ["push it"]
    let (voice, link, _, speaker, _) = makeController(listener: listener)
    await voice.talk()
    let card = WatchApproval(requestId: "q1", title: "Command approval", summary: "git push", details: "", choices: [])
    var chat = WatchConversation(target: percy, title: "Persi", isRunning: true, replyId: "old", reply: "Earlier answer.")
    chat.approval = card
    link.push(chat)
    link.push(chat)
    #expect(speaker.spoken == [PercyVoiceController.needsYouLine])
    #expect(voice.phase == .needsYou)
  }

  @Test func speakingOverTheReplyStopsIt() async {
    let listener = FakeListener()
    listener.phrases = ["hello", "stop"]
    let (voice, link, _, speaker, _) = makeController(listener: listener)
    await voice.talk()
    link.push(WatchConversation(target: percy, title: "Persi", replyId: "r1", reply: "A long answer."))
    #expect(voice.phase == .talking)
    voice.interrupt()
    #expect(speaker.stops == 1)
    #expect(voice.phase == .thinking || voice.phase == .ready)
    #expect(voice.audioUse == .idle)
  }

  @Test func listeningOpensOnlyAfterSpeechStops() async {
    let listener = FakeListener()
    listener.phrases = ["one", "two"]
    let (voice, link, _, speaker, _) = makeController(listener: listener)
    await voice.talk()
    link.push(WatchConversation(target: percy, title: "Persi", replyId: "r1", reply: "Answer."))
    await voice.talk()
    #expect(speaker.stops >= 1)
    #expect(link.said.map(\.1) == ["voice-1", "voice-2"])
  }

  @Test func endingLetsEverythingGo() async {
    let listener = FakeListener()
    listener.phrases = ["hello"]
    let (voice, link, l, speaker, _) = makeController(listener: listener)
    await voice.talk()
    voice.end()
    #expect(link.closed == 1)
    #expect(l.cancelled >= 1)
    #expect(speaker.stops >= 1)
    #expect(voice.audioUse == .idle)
  }

  @Test func theSessionStaysActiveWhileWaitingForPercy() async {
    let listener = FakeListener()
    listener.phrases = ["status"]
    let (voice, link, _, _, uses) = makeController(listener: listener)
    await voice.talk()
    #expect(voice.audioUse == .waiting)
    #expect(!uses().contains(.idle))
    // A run that ends with nothing new to read ends the turn.
    link.push(WatchConversation(target: percy, title: "Persi", isRunning: true, replyId: "old", reply: "Earlier answer."))
    link.push(WatchConversation(target: percy, title: "Persi", isRunning: false, replyId: "old", reply: "Earlier answer."))
    #expect(voice.audioUse == .idle)
  }

  @Test func aLongReplyIsCutAtTheDesktopsSpokenLimit() async {
    let listener = FakeListener()
    listener.phrases = ["status"]
    let (voice, link, _, speaker, _) = makeController(listener: listener)
    await voice.talk()
    let long = Array(repeating: "This sentence is part of a long answer.", count: 40).joined(separator: " ")
    link.push(WatchConversation(target: percy, title: "Persi", replyId: "r1", reply: long))
    let spoken = speaker.spoken.last ?? ""
    #expect(spoken.count <= PercyVoiceController.spokenLimit + SpokenText.more.count + 1)
    #expect(spoken.hasSuffix(SpokenText.more))
  }

  @Test func aSlowReplyIsSaidToBeOnThePhone() async {
    let listener = FakeListener()
    listener.phrases = ["status"]
    let (voice, _, _, speaker, _) = makeController(listener: listener)
    voice.replyTimeout = .milliseconds(20)
    await voice.talk()
    for _ in 0..<100 where speaker.spoken.isEmpty { try? await Task.sleep(for: .milliseconds(5)) }
    #expect(speaker.spoken == [PercyVoiceController.timeoutLine])
  }

  @Test func aListenerErrorIsSpoken() async {
    let listener = FakeListener()
    listener.error = VoiceListenError.notAllowed
    let (voice, link, _, speaker, _) = makeController(listener: listener)
    await voice.talk()
    #expect(link.said.isEmpty)
    #expect(speaker.spoken == [VoiceListenError.notAllowed.localizedDescription])
  }
}

@Suite struct VoiceAudioPolicyTests {
  @Test func theSessionIsActiveOnlyDuringATurn() {
    #expect(VoiceAudioPolicy.setup(for: .idle).active == false)
    #expect(VoiceAudioPolicy.setup(for: .listening).active)
    #expect(VoiceAudioPolicy.setup(for: .speaking).active)
    #expect(VoiceAudioPolicy.setup(for: .waiting).active)
  }

  @Test func oneVoiceChatSessionServesListeningAndSpeaking() {
    let listening = VoiceAudioPolicy.setup(for: .listening)
    #expect(listening == VoiceAudioPolicy.setup(for: .speaking))
    #expect(listening.category == "playAndRecord")
    #expect(listening.mode == "voiceChat")
    #expect(listening.options.contains(.allowBluetoothHFP))
    #expect(listening.options.contains(.duckOthers))
  }

  /// 1795 AC-04: the session that keeps the iPhone running for a Watch.
  @Test func relayingAWatchSessionMixesWithOtherAudioAndNeverRecords() {
    let relaying = VoiceAudioPolicy.relaying
    #expect(relaying.category == "playback", "Playback only: no microphone")
    #expect(relaying.mode == "default")
    #expect(relaying.options == [.mixWithOthers], "Never ducks or pauses other audio")
    #expect(relaying.active)
  }

  @Test func idleWhileRelayingKeepsTheRelaySessionInsteadOfLettingGo() {
    #expect(VoiceAudioPolicy.setup(for: .idle, relaying: true) == VoiceAudioPolicy.relaying)
    #expect(VoiceAudioPolicy.setup(for: .idle, relaying: false) == .inactive)
    #expect(VoiceAudioPolicy.setup(for: .listening, relaying: true) == VoiceAudioPolicy.setup(for: .listening), "A turn on this iPhone still gets its microphone")
  }
}

@Suite struct PhoneVoiceNoteTests {
  @Test func theNoteFollowsTheLanguage() {
    #expect(PhoneVoiceNote.note(for: "what is running") == PhoneVoiceNote.english)
    #expect(PhoneVoiceNote.note(for: "что сейчас работает") == PhoneVoiceNote.russian)
  }
}

@MainActor @Suite struct PercyVoiceAskTests {
  @Test func askingSendsWithoutListening() async {
    let (voice, link, listener, _, uses) = makeController()
    listener.phrases = ["never heard"]
    await voice.ask("What needs me right now?")
    #expect(link.said.map(\.0) == ["What needs me right now?"])
    #expect(listener.phrases == ["never heard"])
    #expect(voice.phase == .thinking)
    #expect(!uses().contains(.listening))
  }
}
