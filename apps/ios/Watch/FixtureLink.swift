import Foundation
import SWCWatchCore

/// Screens the watch app can open on sample data: `-SWCWatchFixture <name>`.
enum WatchFixture: String, CaseIterable {
  case home, empty, looking, ready, listening, heard, thinking, talking, reply, question, approval, details, phoneOnly = "phone-only", settings, voices
  /// Plays the whole flow by itself, for a screen recording.
  case demo
}

/// What the launch arguments ask for.
struct WatchLaunch {
  var fixture: WatchFixture?
  var say: String?
  /// A recording in Documents to send for recognition, and its language (simulator only).
  var sayAudio: String?
  var language: String?

  var showsDetails: Bool { fixture == .details }

  static let current = parse(ProcessInfo.processInfo.arguments)

  static func parse(_ arguments: [String]) -> WatchLaunch {
    func value(after flag: String) -> String? {
      guard let index = arguments.firstIndex(of: flag), arguments.indices.contains(index + 1) else { return nil }
      return arguments[index + 1]
    }
    var launch = WatchLaunch()
    if arguments.contains("-SWCWatchFixture") {
      launch.fixture = value(after: "-SWCWatchFixture").flatMap(WatchFixture.init) ?? .home
    }
    #if targetEnvironment(simulator)
    // A test hook: only a simulator build sends words by itself.
    launch.say = value(after: "-SWCWatchSay")
    launch.sayAudio = value(after: "-SWCWatchSayAudio")
    launch.language = value(after: "-SWCWatchLanguage")
    #endif
    return launch
  }
}

/// A stand-in iPhone that answers from sample data.
final class FixtureLink: PhoneLinking {
  var onPush: ((WatchPush) -> Void)?
  var onReachability: ((Bool) -> Void)?
  var isReachable: Bool { fixture != .looking }

  private let fixture: WatchFixture
  private var chats: [WatchTarget: WatchConversation] = [:]
  private var replyCount = 0
  private var voiceId: String? = "elevenlabs:fixture-sarah"

  static let voices = [
    WatchVoice(id: "elevenlabs:fixture-sarah", name: "Sarah", provider: "ElevenLabs", detail: "American, female, professional"),
    WatchVoice(id: "elevenlabs:fixture-george", name: "George", provider: "ElevenLabs", detail: "British, male, warm narrator"),
    WatchVoice(id: "gpt:marin", name: "Marin", provider: "GPT-Live", detail: "Warm and natural. The default."),
    WatchVoice(id: "gpt:cedar", name: "Cedar", provider: "GPT-Live", detail: "Deep, calm and natural."),
  ]

  init(fixture: WatchFixture) {
    self.fixture = fixture
  }

  static let percy = WatchTarget(kind: .aide, environmentId: "env-studio", itemId: "aide")
  static let project = WatchTarget(kind: .project, environmentId: "env-studio", itemId: "p-app")
  static let release = WatchTarget(kind: .thread, environmentId: "env-studio", itemId: "t-release")
  static let access = WatchTarget(kind: .thread, environmentId: "env-laptop", itemId: "t-access")
  static let tests = WatchTarget(kind: .thread, environmentId: "env-studio", itemId: "t-tests")
  static let docs = WatchTarget(kind: .thread, environmentId: "env-laptop", itemId: "t-docs")

  var snapshot: WatchSnapshot {
    if fixture == .empty { return WatchSnapshot() }
    let now = Date()
    return WatchSnapshot(
      machinesOnline: 2, machinesTotal: 3,
      coordinators: [
        WatchCoordinator(target: Self.percy, title: "Persi", machine: "Mac mini", online: true),
        WatchCoordinator(target: Self.project, title: "Field Notes app", machine: "Mac mini", online: true),
      ],
      needsYou: [
        WatchThread(target: Self.release, title: "Release 3.1", subtitle: "Field Notes app · Mac mini", needsYou: true, working: false, updatedAt: now.addingTimeInterval(-180)),
        WatchThread(target: Self.access, title: "Calendar import", subtitle: "Persi · Laptop", needsYou: true, working: false, updatedAt: now.addingTimeInterval(-1_500)),
      ],
      recent: [
        WatchThread(target: Self.tests, title: "Fix flaky sync tests", subtitle: "Field Notes app · Mac mini", needsYou: false, working: true, updatedAt: now.addingTimeInterval(-2_400)),
        WatchThread(target: Self.docs, title: "Draft the changelog", subtitle: "Field Notes app · Laptop", needsYou: false, working: false, updatedAt: now.addingTimeInterval(-9_000)),
      ],
      voices: Self.voices,
      voiceId: voiceId
    )
  }

  func start() {
    onReachability?(isReachable)
    onPush?(.snapshot(snapshot))
  }

  private func chat(_ target: WatchTarget) -> WatchConversation {
    if let known = chats[target] { return known }
    var chat = WatchConversation(target: target, title: snapshot.coordinators.first { $0.target == target }?.title ?? (snapshot.needsYou + snapshot.recent).first { $0.target == target }?.title ?? "Thread")
    switch target {
    case Self.release where fixture == .question:
      chat.title = "SketchMate review"
      let question = WatchQuestion(id: "review", header: "SketchMate review", question: "Which changes should I review?", options: [
        .init(label: "Canvas gestures", description: "Check pinch, pan and undo on the drawing canvas.", value: "canvas"),
        .init(label: "Export settings", description: "Review the new size and format options.", value: "export")
      ], allowCustomAnswer: false)
      chat.approval = WatchApproval(requestId: "review", title: "Question", summary: question.question, details: question.question, choices: [], questions: [question])
    case Self.release:
      chat.isRunning = true
      chat.replyId = "a-release"
      chat.reply = "The build is green. I need your OK to publish."
      chat.approval = WatchApproval(
        requestId: "req-release", title: "Command approval on Mac mini", summary: "npm publish --tag next",
        details: "npm publish --tag next\n\nPublishes field-notes 3.1.0 from the release branch at 4f2c91a to the npm registry under the next tag.",
        choices: [WatchChoice(decision: "approve", label: "Approve"), WatchChoice(decision: "approveForSession", label: "For session"), WatchChoice(decision: "deny", label: "Deny")]
      )
    case Self.access:
      chat.approval = WatchApproval(requestId: "req-access", title: "Access request", summary: "Persi asks to use Calendar on Laptop", details: "Persi wants to read your calendars to import next week's events.", choices: [])
    case Self.tests:
      chat.isRunning = true
      chat.replyId = "a-tests"
      chat.reply = "Two of the three flaky tests pass now. I am on the last one."
    default:
      break
    }
    chats[target] = chat
    return chat
  }

  func send(_ command: WatchCommand) async -> WatchReply {
    guard isReachable else { return .refused(PhoneLinkCopy.outOfReach) }
    switch command {
    case let .findThreads(query):
      var reply = WatchReply(ok: true)
      reply.matches = (snapshot.needsYou + snapshot.recent).filter { query.isEmpty || $0.title.localizedCaseInsensitiveContains(query) }
      return reply
    case .snapshot:
      return WatchReply(ok: true, snapshot: snapshot)
    case let .open(target):
      return WatchReply(ok: true, conversation: chat(target))
    case .close:
      return WatchReply(ok: true)
    case let .say(_, target, _, _):
      var running = chat(target)
      running.isRunning = true
      chats[target] = running
      if fixture != .thinking { finish(target, after: .milliseconds(900), with: "Three threads are working and one needs you: Release 3.1 waits for your OK to publish.") }
      return WatchReply(ok: true, conversation: running)
    case .transcribe:
      return WatchReply(ok: true, heard: "ask field notes app to publish spec weave 3.1")
    case let .chooseVoice(id):
      voiceId = id
      return WatchReply(ok: true, snapshot: snapshot)
    case let .answerQuestions(id, answers, target):
      var updated = chat(target)
      guard let card = updated.approval, card.requestId == id, card.accepts(answers) else { return .refused("Question changed.") }
      updated.approval = nil
      chats[target] = updated
      return WatchReply(ok: true, conversation: updated)
    case let .answer(_, decision, target):
      var answered = chat(target)
      answered.approval = nil
      answered.isRunning = true
      chats[target] = answered
      finish(target, after: .milliseconds(900), with: decision == "deny" ? "Understood. I will not publish." : "Published 3.1.0 to the next tag.")
      return WatchReply(ok: true, conversation: answered)
    }
  }

  private func finish(_ target: WatchTarget, after delay: Duration, with reply: String) {
    Task { [weak self] in
      try? await Task.sleep(for: delay)
      guard let self, var done = self.chats[target] else { return }
      self.replyCount += 1
      done.isRunning = false
      done.replyId = "a-fixture-\(self.replyCount)"
      done.reply = reply
      self.chats[target] = done
      self.onPush?(.conversation(done))
    }
  }
}
