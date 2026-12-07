import Foundation
import Testing
import SWCSync
import SWCTransport
import SWCWatchCore
import SWCWire
@testable import SWCVoice

/// `voice.ask` and `voice.reply` as the machine answers them over the voice-only login.
@MainActor final class AskReplyVoiceRpc: VoiceRpc {
  var methods: [String] = []
  var asked: [VoiceAskInput] = []
  var waits: [Int] = []
  /// Answers to `voice.reply`, in order; the last one repeats.
  var replies: [Result<JSONValue, Error>] = []
  var askError: Error?

  static func answer(_ state: String, _ spoken: String?, more: Bool = false) -> JSONValue {
    .object(["state": .string(state), "spoken": spoken.map(JSONValue.string) ?? .null, "more": .bool(more)])
  }

  func call(_ method: String, _ payload: JSONValue) async throws -> JSONValue {
    methods.append(method)
    switch method {
    case VoiceMethod.ask:
      if let askError { throw askError }
      let input = try payload.decode(VoiceAskInput.self)
      asked.append(input)
      return .object(["requestId": .string("voice:phone:\(input.utteranceId)"), "delivery": .string("started")])
    case VoiceMethod.reply:
      waits.append(try payload.decode(VoiceReplyInput.self).waitMs)
      let next = replies.count > 1 ? replies.removeFirst() : replies[0]
      return try next.get()
    default:
      Issue.record("A locked built-in turn makes only voice.ask and voice.reply, not \(method)")
      return .object([:])
    }
  }

  func stream(_ method: String, _ payload: JSONValue) async throws -> AsyncThrowingStream<JSONValue, Error> {
    Issue.record("No stream on a locked built-in turn")
    return AsyncThrowingStream { $0.finish() }
  }
}

/// A locked built-in turn through Persi (1702 AC-06): the phone hears and
/// speaks, the words go over the voice-only login's two calls.
@MainActor @Suite struct LockedPercyLinkTests {
  static let find = "Find the thread where we fixed iPhone notifications last week"
  static let best = "Best match: Fix iPhone notification badges, from last Tuesday."

  func turn(_ rpc: AskReplyVoiceRpc, heard: String = find) async -> (PercyVoiceController, LockedPercyLink, FakeSpeaker) {
    let link = LockedPercyLink(rpc: rpc)
    let listener = FakeListener()
    listener.phrases = [heard]
    let speaker = FakeSpeaker()
    let voice = PercyVoiceController(link: link, listener: listener, speaker: speaker, audio: { _ in }, makeId: { "voice-0123456789" })
    await voice.talk()
    for _ in 0..<2_000 where speaker.spoken.isEmpty { await Task.yield() }
    return (voice, link, speaker)
  }

  @Test func aFindRequestGoesAsHeardAndTheBestMatchIsSpoken() async {
    let rpc = AskReplyVoiceRpc()
    rpc.replies = [.success(AskReplyVoiceRpc.answer("working", nil)), .success(AskReplyVoiceRpc.answer("done", Self.best))]
    let (voice, link, speaker) = await turn(rpc)
    #expect(rpc.methods == [VoiceMethod.ask, VoiceMethod.reply, VoiceMethod.reply])
    #expect(rpc.asked == [VoiceAskInput(utteranceId: "voice-0123456789", text: Self.find, surface: .siri)])
    #expect(rpc.waits == [20_000, 20_000])
    #expect(speaker.spoken == [Self.best])
    #expect(voice.phase == .talking)
    #expect(link.problem == nil)
    speaker.finish()
    #expect(voice.phase == .ready && !voice.isBusy)
  }

  @Test func aClarifyingQuestionIsSpokenLikeAnyAnswer() async {
    let rpc = AskReplyVoiceRpc()
    rpc.replies = [.success(AskReplyVoiceRpc.answer("done", "Two threads fit: badges or the lock screen sound. Which one?"))]
    let (_, _, speaker) = await turn(rpc)
    #expect(speaker.spoken == ["Two threads fit: badges or the lock screen sound. Which one?"])
  }

  @Test func persiNeedingThePhoneIsSaid() async {
    let rpc = AskReplyVoiceRpc()
    rpc.replies = [.success(AskReplyVoiceRpc.answer("needs-you", "Persi needs you on the phone."))]
    let (_, _, speaker) = await turn(rpc)
    #expect(speaker.spoken == ["Persi needs you on the phone."])
  }

  @Test func anAnswerWithNothingToReadEndsTheTurn() async {
    let rpc = AskReplyVoiceRpc()
    rpc.replies = [.success(AskReplyVoiceRpc.answer("done", nil))]
    let link = LockedPercyLink(rpc: rpc)
    let listener = FakeListener()
    listener.phrases = ["hello"]
    let voice = PercyVoiceController(link: link, listener: listener, speaker: FakeSpeaker(), audio: { _ in })
    await voice.talk()
    for _ in 0..<2_000 where voice.isBusy { await Task.yield() }
    #expect(!voice.isBusy)
  }

  @Test func aRefusedLoginSaysHowToRenewIt() async {
    let rpc = AskReplyVoiceRpc()
    rpc.askError = ServerError(kind: .authorization(requiredScope: "voice:converse"), message: "No.")
    let (_, link, speaker) = await turn(rpc)
    #expect(speaker.spoken == [VoiceLockedPhone.renewNotice])
    #expect(link.problem == .needsUnlock)
  }

  @Test func theSwitchOffDuringTheAnswerSaysSo() async {
    let rpc = AskReplyVoiceRpc()
    rpc.replies = [.failure(ServerError(kind: .authorization(requiredScope: nil), message: VoiceLockedPhone.switchedOffNotice))]
    let (_, link, speaker) = await turn(rpc)
    #expect(speaker.spoken == [VoiceLockedPhone.switchedOffNotice])
    #expect(link.problem == .lockedOff)
  }

  @Test func aLostConnectionSaysToAskAgain() async {
    let rpc = AskReplyVoiceRpc()
    rpc.askError = TransportError.unreachable("No voice connection")
    let (_, link, speaker) = await turn(rpc)
    #expect(speaker.spoken == [VoiceLockedPhone.retryNotice])
    #expect(link.problem == .unreachable)
  }

  @Test func theMachinesOwnRefusalIsSaid() async {
    let rpc = AskReplyVoiceRpc()
    let message = "Persi is turned off on this machine. Turn it on in Settings."
    rpc.askError = ServerError(kind: .other(tag: "VoiceConverseError"), message: message, raw: .object(["reason": .string("percy-off"), "message": .string(message)]))
    let (_, link, speaker) = await turn(rpc)
    #expect(speaker.spoken == [message])
    #expect(link.problem == nil, "Persi off is not a refused login")
  }

  @Test func anAnswerStillWorkingAfterEveryLookEndsTheWait() async {
    let rpc = AskReplyVoiceRpc()
    rpc.replies = [.success(AskReplyVoiceRpc.answer("working", nil))]
    let link = LockedPercyLink(rpc: rpc)
    link.replyRounds = 3
    var pictures: [WatchConversation] = []
    link.onConversation = { pictures.append($0) }
    _ = await link.say("Hi there", utterance: "voice-0123456789")
    for _ in 0..<2_000 where pictures.isEmpty { await Task.yield() }
    #expect(rpc.waits.count == 3)
    #expect(pictures.last?.isRunning == false)
    #expect(pictures.last?.problem == LockedPercyLink.stillWorking)
  }

  @Test func utteranceIdsFitTheMachinesPattern() {
    #expect(LockedPercyLink.utteranceId("voice-0123456789") == "voice-0123456789")
    let odd = LockedPercyLink.utteranceId("a b")
    #expect(odd.count >= 8 && odd.count <= 64)
    #expect(odd.allSatisfy { $0.isASCII && ($0.isLetter || $0.isNumber || $0 == "-" || $0 == "_") })
  }

  @Test func everyRecoveryNoticeSaysWhatToDo() {
    #expect(VoiceLockedPhone.offNotice.contains("turn on Talk while locked"))
    #expect(VoiceLockedPhone.renewNotice.contains("Unlock your phone and open SpecWithCode"))
    #expect(VoiceLockedPhone.retryNotice.contains("ask again"))
  }
}
