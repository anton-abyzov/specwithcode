import Foundation
import SWCWire

public typealias WatchQuestion = UserInputQuestion
public typealias WatchAnswer = UserInputAnswer

// What the iPhone app and the watch app say to each other over
// WatchConnectivity. The watch holds no session of its own: every command
// runs in the iPhone app, which answers with these plain values.

/// A chat the watch can open: Persi, a project's coordinator or one thread.
public struct WatchTarget: Codable, Hashable, Sendable, Identifiable {
  public enum Kind: String, Codable, Sendable { case aide, project, thread }
  public var kind: Kind
  public var environmentId: String
  /// The project id, or the thread id for `.thread`.
  public var itemId: String

  public init(kind: Kind, environmentId: String, itemId: String) {
    self.kind = kind
    self.environmentId = environmentId
    self.itemId = itemId
  }

  public var id: String { "\(kind.rawValue):\(environmentId):\(itemId)" }
}

/// Someone "Talk to" can reach: Persi or a project's coordinator.
public struct WatchCoordinator: Codable, Hashable, Sendable, Identifiable {
  public var target: WatchTarget
  public var title: String
  public var machine: String
  public var online: Bool
  public var id: String { target.id }

  public init(target: WatchTarget, title: String, machine: String, online: Bool) {
    self.target = target
    self.title = title
    self.machine = machine
    self.online = online
  }
}

public struct WatchThread: Codable, Hashable, Sendable, Identifiable {
  public var target: WatchTarget
  public var title: String
  /// "Project · machine".
  public var subtitle: String
  public var needsYou: Bool
  public var working: Bool
  public var updatedAt: Date
  public var id: String { target.id }

  public init(target: WatchTarget, title: String, subtitle: String, needsYou: Bool, working: Bool, updatedAt: Date) {
    self.target = target
    self.title = title
    self.subtitle = subtitle
    self.needsYou = needsYou
    self.working = working
    self.updatedAt = updatedAt
  }
}

/// Everything Home shows.
public struct WatchSnapshot: Codable, Hashable, Sendable {
  public var machinesOnline: Int
  public var machinesTotal: Int
  public var isLoading: Bool
  public var coordinators: [WatchCoordinator]
  public var needsYou: [WatchThread]
  public var recent: [WatchThread]
  /// The iPhone app is not signed in to SpecWithCode Connect. Optional so a
  /// watch and a phone on different versions still read each other.
  public var signedOut: Bool?
  /// The live voices Persi can speak in, and the chosen one (1705). Nil from an
  /// older iPhone or before its computer listed them.
  public var voices: [WatchVoice]?
  public var voiceId: String?

  public init(machinesOnline: Int = 0, machinesTotal: Int = 0, isLoading: Bool = false, coordinators: [WatchCoordinator] = [], needsYou: [WatchThread] = [], recent: [WatchThread] = [], signedOut: Bool? = nil, voices: [WatchVoice]? = nil, voiceId: String? = nil) {
    self.signedOut = signedOut
    self.voices = voices
    self.voiceId = voiceId
    self.machinesOnline = machinesOnline
    self.machinesTotal = machinesTotal
    self.isLoading = isLoading
    self.coordinators = coordinators
    self.needsYou = needsYou
    self.recent = recent
  }

  /// An explicitly chosen project or the personal assistant. Snapshot order
  /// changes as machines connect and must never pick the recipient of speech.
  public func talkDestination(selectedId: String?) -> WatchCoordinator? {
    if let selectedId { return coordinators.first { $0.id == selectedId } }
    return coordinators.first { $0.target.kind == .aide }
  }

  /// One line for Home when there is nothing to talk to; nil when there is.
  public var emptyReason: String? {
    if isLoading && coordinators.isEmpty { return "Loading from iPhone…" }
    if machinesTotal == 0, signedOut == true { return "Sign in to SpecWithCode on your iPhone." }
    if machinesTotal == 0 { return "Add a computer in SpecWithCode on your iPhone." }
    if machinesOnline == 0 { return machinesTotal == 1 ? "Your computer is offline." : "Your computers are offline." }
    if coordinators.isEmpty { return "No project to talk to yet." }
    return nil
  }
}

/// One live voice for the watch's picker (1705 AC-05).
public struct WatchVoice: Codable, Hashable, Sendable, Identifiable {
  public var id: String
  public var name: String
  /// "ElevenLabs" or "GPT-Live".
  public var provider: String
  public var detail: String?

  public init(id: String, name: String, provider: String, detail: String? = nil) {
    self.id = id
    self.name = String(name.prefix(WatchLimits.title))
    self.provider = provider
    self.detail = detail.map { String($0.prefix(60)) }
  }
}

public struct WatchChoice: Codable, Hashable, Sendable, Identifiable {
  /// `ApprovalDecision` raw value on the phone.
  public var decision: String
  public var label: String
  public var warning: String?
  public var id: String { decision }

  public init(decision: String, label: String, warning: String? = nil) {
    self.decision = decision
    self.label = label
    self.warning = warning
  }

  public var isDeny: Bool { decision == "deny" || decision == "cancel" }
}

/// A request that waits on the person in the open chat.
public struct WatchApproval: Codable, Hashable, Sendable, Identifiable {
  public var requestId: String
  /// "Command approval on M5".
  public var title: String
  /// The request in one line.
  public var summary: String
  /// The whole request, capped.
  public var details: String
  /// Empty when the watch cannot answer it; the card then says to use the iPhone.
  public var questions: [WatchQuestion]?
  public var choices: [WatchChoice]
  public var id: String { requestId }

  public init(requestId: String, title: String, summary: String, details: String, choices: [WatchChoice], questions: [WatchQuestion]? = nil) {
    self.requestId = requestId
    self.title = title
    self.summary = summary
    self.details = details
    self.questions = questions
    self.choices = choices
  }

  public func accepts(_ answers: [String: WatchAnswer]) -> Bool {
    guard let questions, !questions.isEmpty, Set(questions.map(\.id)) == Set(answers.keys) else { return false }
    return questions.allSatisfy { question in
      let options = Set(question.options.map(\.answerValue))
      switch answers[question.id] {
      case let .text(value):
        guard !value.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty else { return false }
        return (question.multiSelect != true && options.contains(value)) || question.allowCustomAnswer != false
      case let .choices(values):
        return question.multiSelect == true && (!values.isEmpty || question.required == false)
          && Set(values).count == values.count && Set(values).isSubset(of: options)
      default: return false
      }
    }
  }

  public var answersOnWatch: Bool { !choices.isEmpty }
}

/// The open chat, as much of it as a watch shows.
public struct WatchConversation: Codable, Hashable, Sendable {
  /// Grows with every picture the iPhone sends, so one that arrives late is
  /// told from the newest. Nil from an iPhone app that does not number them.
  public var revision: Int?
  public var target: WatchTarget
  public var title: String
  public var subtitle: String
  public var isLoaded: Bool
  public var isRunning: Bool
  public var machineOnline: Bool
  /// Identifies the latest reply, so it is spoken once.
  public var replyId: String?
  /// Present only when the reply belongs to the run started by this Watch utterance.
  public var replyUtteranceId: String?
  /// The latest reply as plain text, capped.
  public var reply: String?
  public var approval: WatchApproval?
  /// Why a message cannot be sent now, or what went wrong last.
  public var problem: String?

  public init(target: WatchTarget, title: String, subtitle: String = "", isLoaded: Bool = true, isRunning: Bool = false, machineOnline: Bool = true, replyId: String? = nil, replyUtteranceId: String? = nil, reply: String? = nil, approval: WatchApproval? = nil, problem: String? = nil) {
    self.target = target
    self.title = title
    self.subtitle = subtitle
    self.isLoaded = isLoaded
    self.isRunning = isRunning
    self.machineOnline = machineOnline
    self.replyId = replyId
    self.replyUtteranceId = replyUtteranceId
    self.reply = reply
    self.approval = approval
    self.problem = problem
  }
}

/// What the watch asks the iPhone app to do.
public enum WatchCommand: Codable, Hashable, Sendable {
  case snapshot
  case findThreads(String)
  case open(WatchTarget)
  case close(WatchTarget)
  /// `spoken` asks for an answer short enough to listen to or glance at,
  /// with detail on request; sent whether or not the watch reads it aloud.
  /// `id` names this one utterance: a command delivered twice is run once.
  case say(text: String, to: WatchTarget, spoken: Bool, id: String? = nil)
  case answerQuestions(requestId: String, answers: [String: WatchAnswer], in: WatchTarget)
  case answer(requestId: String, decision: String, in: WatchTarget)
  /// A few seconds of recorded speech for the iPhone to turn into words.
  /// `language` is a locale such as "ru-RU"; nil follows the iPhone.
  case transcribe(audio: Data, language: String?)
  /// Persi's live voice for this iPhone and watch; nil is the computer's default (1705).
  case chooseVoice(String?)
}

/// The answer to one command.
public struct WatchReply: Codable, Hashable, Sendable {
  public var ok: Bool
  /// Why not, in words for the person.
  public var message: String?
  public var snapshot: WatchSnapshot?
  public var conversation: WatchConversation?
  /// The words the iPhone heard in a recording.
  public var matches: [WatchThread]?
  public var heard: String?
  /// A refused message may have run all the same: say it again under the same id.
  public var unsure: Bool?

  public init(ok: Bool, message: String? = nil, snapshot: WatchSnapshot? = nil, conversation: WatchConversation? = nil, heard: String? = nil) {
    self.ok = ok
    self.message = message
    self.snapshot = snapshot
    self.conversation = conversation
    self.heard = heard
  }

  public static func refused(_ message: String) -> WatchReply { WatchReply(ok: false, message: message) }
}

/// What the iPhone app sends without being asked.
public enum WatchPush: Codable, Hashable, Sendable {
  case snapshot(WatchSnapshot)
  case conversation(WatchConversation)
  /// The iPhone no longer offers this chat: the watch leaves it.
  case closed(WatchTarget)
}

/// JSON for WatchConnectivity payloads. One key, so the dictionary forms
/// (application context) and the data forms (messages) carry the same bytes.
public enum WatchCoding {
  public static let contextKey = "swc"

  public static func encode<T: Encodable>(_ value: T) -> Data {
    let encoder = JSONEncoder()
    encoder.dateEncodingStrategy = .secondsSince1970
    // These are plain value types; encoding them cannot fail.
    return (try? encoder.encode(value)) ?? Data()
  }

  public static func decode<T: Decodable>(_ type: T.Type, from data: Data) -> T? {
    let decoder = JSONDecoder()
    decoder.dateDecodingStrategy = .secondsSince1970
    return try? decoder.decode(type, from: data)
  }
}

/// Limits that keep a payload well under what WatchConnectivity carries.
public enum WatchLimits {
  /// The longest recording sent for recognition, and its size.
  public static let listenSeconds = 12.0
  public static let audioBytes = 60_000
  public static let title = 80
  public static let summary = 140
  public static let details = 2_000
  public static let reply = 4_000
  public static let said = 2_000
  public static let listRows = 12
  public static let coordinators = 8
  /// Live voices offered on the watch.
  public static let voices = 60
}

public enum WatchText {
  /// Cuts at `limit` characters and marks the cut.
  public static func cap(_ text: String, _ limit: Int) -> String {
    let trimmed = text.trimmingCharacters(in: .whitespacesAndNewlines)
    guard trimmed.count > limit, limit > 1 else { return trimmed }
    return String(trimmed.prefix(limit - 1)).trimmingCharacters(in: .whitespaces) + "…"
  }

  /// The first line with something on it.
  public static func firstLine(_ text: String) -> String {
    text.split(whereSeparator: \.isNewline).map { $0.trimmingCharacters(in: .whitespaces) }.first { !$0.isEmpty } ?? ""
  }

  /// Markdown as words to read or speak: code blocks are named, not read out,
  /// links keep their text, and marks for emphasis, headings and lists go.
  public static func plain(markdown: String) -> String {
    var lines: [String] = []
    var inFence = false
    for raw in markdown.split(separator: "\n", omittingEmptySubsequences: false) {
      let line = raw.trimmingCharacters(in: .whitespaces)
      if line.hasPrefix("```") {
        if !inFence { lines.append("(code block)") }
        inFence.toggle()
        continue
      }
      if inFence { continue }
      var text = line
      while text.hasPrefix("#") { text.removeFirst() }
      if text.hasPrefix("- ") || text.hasPrefix("* ") { text = "• " + text.dropFirst(2) }
      if text.hasPrefix("> ") { text = String(text.dropFirst(2)) }
      text = unlinked(text)
      text = text.replacingOccurrences(of: "**", with: "").replacingOccurrences(of: "__", with: "").replacingOccurrences(of: "`", with: "")
      lines.append(text.trimmingCharacters(in: .whitespaces))
    }
    // At most one blank line in a row.
    var out: [String] = []
    for line in lines where !(line.isEmpty && (out.last?.isEmpty ?? true)) { out.append(line) }
    return out.joined(separator: "\n").trimmingCharacters(in: .whitespacesAndNewlines)
  }

  /// "[text](url)" becomes "text"; an image becomes its alt text.
  private static func unlinked(_ text: String) -> String {
    var out = ""
    var rest = Substring(text)
    while let open = rest.firstIndex(of: "[") {
      guard let close = rest[open...].firstIndex(of: "]"),
            rest.index(after: close) < rest.endIndex, rest[rest.index(after: close)] == "(",
            let end = rest[close...].firstIndex(of: ")") else {
        // Not a link ("[]", "array[0]"): keep the bracket and look further on.
        out += rest[...open]
        rest = rest[rest.index(after: open)...]
        continue
      }
      var before = rest[..<open]
      if before.hasSuffix("!") { before = before.dropLast() }
      out += before
      out += rest[rest.index(after: open)..<close]
      rest = rest[rest.index(after: end)...]
    }
    return out + rest
  }
}

/// A WatchConnectivity request for one bounded piece of an in-memory MP3.
public struct WatchReplyAudioRequest: Codable, Sendable {
  public static let chunkBytes = 48 * 1024
  public let utteranceId: String
  public let transfer: UUID
  public let target: WatchTarget
  public let replyId: String
  public let question: String?
  public var offset: Int

  public init(target: WatchTarget, replyId: String, utteranceId: String, question: String?) {
    self.utteranceId = utteranceId
    self.transfer = UUID()
    self.target = target
    self.replyId = replyId
    self.question = question
    self.offset = 0
  }
}
