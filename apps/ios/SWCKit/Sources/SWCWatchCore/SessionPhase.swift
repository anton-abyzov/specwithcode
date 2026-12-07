import Foundation

/// What the session screen shows.
public enum SessionPhase: Hashable, Sendable {
  /// Waiting for the person to speak.
  case ready
  /// The microphone is open, or the recording is being turned into words.
  case listening
  /// What was heard is on screen, waiting to be sent.
  case heard
  /// A message is on its way or the run is working.
  case thinking
  /// The reply is being spoken.
  case talking
  /// A request waits for an answer.
  case needsYou

  public var label: String {
    switch self {
    case .ready: "Tap to speak"
    case .listening: "Listening"
    case .heard: "Heard"
    case .thinking: "Thinking"
    case .talking: "Talking"
    case .needsYou: "Needs you"
    }
  }
}

/// The rules of one session on the watch, apart from any view: which phase
/// shows, and which reply is spoken, once.
public struct SessionState: Hashable, Sendable {
  public enum Effect: Hashable, Sendable {
    case speak(text: String, replyId: String)
    case stopSpeaking
  }

  public private(set) var phase: SessionPhase = .ready
  public private(set) var conversation: WatchConversation?
  /// A message was sent and the phone has not shown its run or reply yet.
  public private(set) var awaitingRun = false
  /// What the person last said here, shown until the reply arrives.
  public private(set) var said: String?
  /// Why the last message or answer did not go through.
  public private(set) var problem: String?
  /// What was heard and not sent yet.
  public private(set) var draft: String?
  private var seenFirst = false
  private var handledReplyId: String?
  /// Replies already read aloud or passed over; none is ever read twice.
  private var settledReplyIds: Set<String> = []
  private var lastRevision: Int?
  private var isSpeaking = false
  /// The watch stopped looking for a reply: the last picture's "running" is not trusted until a new one comes.
  private var stoppedLooking = false
  public private(set) var isListening = false

  /// The chat's computer is not connected: nothing sent now can run yet.
  public var isOffline: Bool { conversation?.isLoaded == true && conversation?.machineOnline == false }

  public init() {}

  /// The reply to show under the mark: the latest one, unless a newer
  /// message of the person's is still waiting for its answer.
  public var shownReply: String? { isListening || awaitingRun ? nil : conversation?.reply }

  /// A new picture of the chat from the phone.
  public mutating func apply(_ update: WatchConversation, speaks: Bool) -> Effect? {
    // A picture older than one already shown changes nothing.
    if let revision = update.revision {
      if let lastRevision, revision < lastRevision { return nil }
      lastRevision = revision
    }
    let before = conversation
    conversation = update
    // Only the chat moving on is news again: a new reply, a request, or a
    // run that starts or ends. The same old "running" read once more is not.
    if update.replyId != before?.replyId || update.reply != before?.reply || update.approval != before?.approval
        || update.isRunning != before?.isRunning {
      stoppedLooking = false
    }
    if !seenFirst, update.isLoaded {
      seenFirst = true
      // What was already there when the chat opened is never read out.
      handledReplyId = update.replyId
      if let id = update.replyId { settledReplyIds.insert(id) }
    }
    // A reply only counts as new against a chat that had loaded: the first
    // loaded picture shows what was there before the message.
    let newReply = before?.isLoaded == true && update.replyId != before?.replyId
    if awaitingRun, update.isRunning || newReply || update.approval != nil || update.problem != nil {
      awaitingRun = false
    }
    if let trouble = update.problem {
      problem = trouble
    } else if (update.isRunning && !stoppedLooking) || newReply || (before?.problem != nil && problem == before?.problem) {
      // The chat moved on: what went wrong before is no longer the news.
      problem = nil
    }
    var effect: Effect?
    // A reply that comes with a request waits: it is read once the request is answered.
    if seenFirst, !update.isRunning, !awaitingRun, update.approval == nil,
       let id = update.replyId, id != handledReplyId, !settledReplyIds.contains(id), let text = update.reply, !text.isEmpty {
      handledReplyId = id
      settledReplyIds.insert(id)
      if speaks {
        isSpeaking = true
        effect = .speak(text: text, replyId: id)
      }
    }
    // A request covers the screen: the microphone does not stay open behind it.
    if update.approval != nil { isListening = false }
    if update.approval != nil, isSpeaking {
      isSpeaking = false
      effect = .stopSpeaking
    }
    settle()
    return effect
  }

  /// The microphone opened. Speech stops: the watch never listens to itself.
  public mutating func startListening() -> Effect? {
    isListening = true
    problem = nil
    let wasSpeaking = isSpeaking
    isSpeaking = false
    settle()
    return wasSpeaking ? .stopSpeaking : nil
  }

  /// Listening ended without words.
  public mutating func stopListening() {
    isListening = false
    settle()
  }

  /// Dictation returned words. They wait on screen until sent or dropped.
  public mutating func heard(_ text: String) -> Effect? {
    isListening = false
    let words = text.trimmingCharacters(in: .whitespacesAndNewlines)
    guard !words.isEmpty else { settle(); return nil }
    draft = words
    problem = nil
    let wasSpeaking = isSpeaking
    isSpeaking = false
    settle()
    return wasSpeaking ? .stopSpeaking : nil
  }

  /// The person dropped what was heard.
  public mutating func discardDraft() {
    draft = nil
    settle()
  }

  /// The person said something; the watch is handing it to the phone.
  public mutating func willSend(_ text: String) -> Effect? {
    draft = nil
    said = text
    problem = nil
    awaitingRun = true
    stoppedLooking = false
    let wasSpeaking = isSpeaking
    isSpeaking = false
    settle()
    return wasSpeaking ? .stopSpeaking : nil
  }

  /// The phone refused the message or the answer.
  public mutating func failed(_ message: String) {
    awaitingRun = false
    problem = message
    settle()
  }

  /// The watch looked for a reply long enough and stops: no more Thinking on an old picture.
  public mutating func gaveUp(_ message: String) {
    awaitingRun = false
    stoppedLooking = true
    problem = message
    settle()
  }

  public mutating func speechFinished() {
    isSpeaking = false
    settle()
  }

  /// The person tapped the mark while it was talking.
  public mutating func interrupt() -> Effect? {
    guard isSpeaking else { return nil }
    isSpeaking = false
    settle()
    return .stopSpeaking
  }

  private mutating func settle() {
    if conversation?.approval != nil {
      phase = .needsYou
    } else if draft != nil {
      phase = .heard
    } else if isListening {
      phase = .listening
    } else if awaitingRun || (conversation?.isRunning == true && !stoppedLooking) {
      phase = .thinking
    } else if isSpeaking {
      phase = .talking
    } else {
      phase = .ready
    }
  }
}
