import Foundation
import SWCWatchCore
@testable import SWCVoice

@MainActor final class FakeListener: VoiceListening {
  var phrases: [String] = []
  var error: Error?
  var cancelled = 0
  var seenHints: [String] = []
  func listen(locale: Locale, hints: [String]) async throws -> String {
    seenHints = hints
    if let error { throw error }
    return phrases.isEmpty ? "" : phrases.removeFirst()
  }
  func cancel() { cancelled += 1 }
}

@MainActor final class FakeSpeaker: VoiceSpeaking {
  var onFinish: (() -> Void)?
  var onStop: (() -> Void)?
  var spoken: [String] = []
  var stops = 0
  func speak(_ text: String) { spoken.append(text) }
  func stop() { stops += 1 }
  func finish() { onFinish?() }
}

@MainActor final class FakeLink: PercyVoiceLink {
  var onConversation: ((WatchConversation) -> Void)?
  var chat: WatchConversation? = WatchConversation(target: WatchTarget(kind: .aide, environmentId: "m", itemId: "p"), title: "Persi", replyId: "old", reply: "Earlier answer.")
  var said: [(String, String)] = []
  var answer = WatchReply(ok: true)
  var closed = 0
  func open() async -> WatchConversation? { chat }
  func say(_ words: String, utterance: String) async -> WatchReply { said.append((words, utterance)); return answer }
  func close() { closed += 1 }
  func push(_ update: WatchConversation) { onConversation?(update) }
}

@MainActor func makeController(link: FakeLink = FakeLink(), listener: FakeListener = FakeListener(), speaker: FakeSpeaker = FakeSpeaker()) -> (PercyVoiceController, FakeLink, FakeListener, FakeSpeaker, () -> [VoiceAudioUse]) {
  var uses: [VoiceAudioUse] = []
  var n = 0
  let controller = PercyVoiceController(link: link, listener: listener, speaker: speaker, audio: { uses.append($0) }, makeId: { n += 1; return "voice-\(n)" })
  return (controller, link, listener, speaker, { uses })
}
