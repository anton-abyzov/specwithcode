import Foundation
import Observation
import SWCWatchCore

/// One voice conversation with Persi on the phone, for the Talk button, the
/// App Shortcuts and CarPlay alike: listen, send under an idempotent id, read
/// the reply aloud once. Holds no view and no audio hardware of its own; the
/// listener, speaker, link and audio session are handed in.
@MainActor
@Observable
public final class PercyVoiceController {
  public private(set) var state = SessionState()
  public var phase: SessionPhase { state.phase }
  /// What the person said in this turn, after product-word fixes.
  public private(set) var lastHeard: String?
  /// What was last read aloud, for the Live Activity and tests.
  public private(set) var lastSpoken: String?
  /// The audio use now in force. `.idle` whenever no turn is running.
  public private(set) var audioUse: VoiceAudioUse = .idle

  @ObservationIgnored public var locale = Locale.current
  /// Called after every phase change.
  @ObservationIgnored public var onPhase: ((SessionPhase) -> Void)?
  /// How long the controller waits for a reply before it says so.
  @ObservationIgnored public var replyTimeout: Duration = .seconds(120)

  @ObservationIgnored private let link: any PercyVoiceLink
  @ObservationIgnored private let listener: any VoiceListening
  @ObservationIgnored private let speaker: any VoiceSpeaking
  @ObservationIgnored private let audio: (VoiceAudioUse) -> Void
  @ObservationIgnored private let makeId: () -> String
  @ObservationIgnored private let hints: () -> [String]
  @ObservationIgnored private var opened = false
  @ObservationIgnored private var waiting: Task<Void, Never>?
  @ObservationIgnored private var announcedRequest: String?

  /// Read-aloud length, as the desktop's `speakableText` (VOICE_CALL_SPOKEN_CHARACTER_LIMIT).
  public static let spokenLimit = 700
  public static let needsYouLine = "Persi needs you on the phone."
  public static let noPercyLine = "Persi is not set up on this phone."
  public static let timeoutLine = "No answer yet. It will be on your phone."

  public init(
    link: any PercyVoiceLink,
    listener: any VoiceListening,
    speaker: any VoiceSpeaking,
    audio: @escaping (VoiceAudioUse) -> Void,
    hints: @escaping () -> [String] = { HeardText.hints },
    makeId: @escaping () -> String = { "voice-" + UUID().uuidString.lowercased() }
  ) {
    self.link = link
    self.listener = listener
    self.speaker = speaker
    self.audio = audio
    self.hints = hints
    self.makeId = makeId
    link.onConversation = { [weak self] in self?.receive($0) }
    speaker.onFinish = { [weak self] in self?.spokenToTheEnd() }
    speaker.onStop = { [weak self] in self?.spokenToTheEnd() }
  }

  /// A turn is running: listening, waiting for Persi or reading his reply.
  public var isBusy: Bool { audioUse != .idle || state.awaitingRun }

  /// One turn: open Persi's chat, hear a phrase, send it. The reply is read
  /// aloud when it comes. Returns the words heard, empty when none.
  @discardableResult
  public func talk() async -> String {
    guard await openPercy() else { return "" }
    run(state.startListening())
    use(.listening)
    changed()
    let raw: String
    do {
      raw = try await listener.listen(locale: locale, hints: hints())
    } catch {
      state.stopListening()
      changed()
      say(error.localizedDescription)
      return ""
    }
    let words = HeardText.corrected(raw, names: hints())
    guard !words.isEmpty else {
      state.stopListening()
      use(.idle)
      changed()
      return ""
    }
    lastHeard = words
    run(state.heard(words))
    await send(words)
    return words
  }

  /// Sends words that were not heard here, such as a shortcut's fixed
  /// question, and reads the reply like any other.
  public func ask(_ words: String) async {
    guard await openPercy() else { return }
    await send(words)
  }

  private func openPercy() async -> Bool {
    if opened { return true }
    guard let chat = await link.open() else {
      say(Self.noPercyLine)
      return false
    }
    opened = true
    _ = state.apply(chat, speaks: false)
    return true
  }

  private func send(_ words: String) async {
    run(state.willSend(words))
    use(.waiting)
    changed()
    let reply = await link.say(words, utterance: makeId())
    if let chat = reply.conversation { receive(chat) }
    if !reply.ok {
      state.failed(reply.message ?? "That did not go through.")
      changed()
      say(reply.message ?? "That did not go through.")
    } else {
      waitForReply()
    }
  }

  /// Says a short notice before a turn, such as a fallback to built-in
  /// voice, and returns once it has been read.
  public func announce(_ text: String) async {
    say(text)
    while audioUse == .speaking, !Task.isCancelled {
      try? await Task.sleep(for: .milliseconds(100))
    }
  }

  /// The person spoke over the reply, or tapped Stop.
  public func interrupt() {
    listener.cancel()
    run(state.interrupt())
    if state.isListening { state.stopListening() }
    use(.idle)
    changed()
  }

  /// Ends the conversation: nothing more is read, the audio session is let go.
  public func end() {
    waiting?.cancel()
    waiting = nil
    listener.cancel()
    speaker.stop()
    link.close()
    opened = false
    use(.idle)
  }

  /// A new picture of Persi's chat.
  public func receive(_ chat: WatchConversation) {
    let effect = state.apply(chat, speaks: true)
    if let approval = chat.approval, approval.requestId != announcedRequest {
      // A card is never answered by voice: it waits for a tap on the phone.
      announcedRequest = approval.requestId
      say(Self.needsYouLine)
    }
    run(effect)
    if !state.awaitingRun, !(chat.isRunning) {
      waiting?.cancel()
      // The run ended with nothing to read: the turn is over.
      if audioUse == .waiting { use(.idle) }
    }
    changed()
  }

  private func waitForReply() {
    waiting?.cancel()
    waiting = Task { [weak self, replyTimeout] in
      try? await Task.sleep(for: replyTimeout)
      guard !Task.isCancelled, let self, self.state.phase == .thinking || self.audioUse == .waiting else { return }
      self.state.gaveUp(Self.timeoutLine)
      self.changed()
      self.say(Self.timeoutLine)
    }
  }

  private func run(_ effect: SessionState.Effect?) {
    switch effect {
    case let .speak(text, _):
      say(SpokenText.forListening(text, limit: Self.spokenLimit, answering: state.said))
    case .stopSpeaking:
      speaker.stop()
      if audioUse == .speaking, !state.awaitingRun { use(.idle) }
    case nil:
      break
    }
  }

  private func say(_ text: String) {
    lastSpoken = text
    use(.speaking)
    speaker.speak(text)
  }

  private func spokenToTheEnd() {
    state.speechFinished()
    // Still waiting for Persi (a "needs you" line or a refusal was read): keep the session.
    if audioUse == .speaking { use(state.awaitingRun ? .waiting : .idle) }
    changed()
  }

  private func use(_ next: VoiceAudioUse) {
    guard next != audioUse else { return }
    audioUse = next
    audio(next)
  }

  private func changed() { onPhase?(state.phase) }
}
