import Foundation
import Observation
import SWCWatchCore

/// One open chat on the watch.
@MainActor @Observable
final class WatchSessionModel: Identifiable, Hashable {
  nonisolated static func == (a: WatchSessionModel, b: WatchSessionModel) -> Bool { a === b }
  nonisolated func hash(into hasher: inout Hasher) { hasher.combine(ObjectIdentifier(self)) }

  let target: WatchTarget
  var title: String
  var state = SessionState()
  /// An answer to a request is on its way.
  var isAnswering = false
  /// When what was heard is sent by itself; nil waits for a tap.
  var sendsAt: Date?
  @ObservationIgnored var countdown: Task<Void, Never>?
  /// A message the iPhone may or may not have taken, kept so saying it again does not run it twice.
  @ObservationIgnored var unconfirmed: (id: String, words: String, at: Date)?
  /// Looks at the chat again while a reply is awaited.
  @ObservationIgnored var watcher: Task<Void, Never>?
  /// The iPhone cannot recognize speech, or the microphone is not allowed: this chat dictates on the watch.
  var usesDictation = false
  /// A recording is with the iPhone.
  var isRecognizing = false
  /// Counts up each time the session wants the system dictation sheet.
  var listenRequests = 0

  init(target: WatchTarget, title: String) {
    self.target = target
    self.title = title
  }
}

/// Everything the watch app shows and does.
@MainActor @Observable
final class WatchStore {
  var snapshot = WatchSnapshot(isLoading: true)
  var isReachable = false
  var session: WatchSessionModel?
  var showsSettings = false
  let settings: WatchSettings

  @ObservationIgnored private let link: any PhoneLinking
  @ObservationIgnored private let speaker: any Speaking
  let recorder: any VoiceRecording
  /// Sample data never opens the dictation sheet by itself.
  @ObservationIgnored let listensByItself: Bool
  /// A still capture: nothing moves or sends by itself.
  @ObservationIgnored let isStill: Bool
  static let sendPause: Duration = .seconds(3)
  @ObservationIgnored private var pendingWords: String?
  /// A recording in Documents to recognize through the iPhone instead of typed words (simulator test hook).
  @ObservationIgnored private var pendingAudio: String?
  @ObservationIgnored private var heardByPhone: String?
  /// The complication asked to talk before the iPhone had said to whom.
  @ObservationIgnored private var wantsTalk = false
  /// How long a sent message may go without any sign of its run.
  static let replyWait: Duration = .seconds(20)
  /// How many times it looks again before leaving it to pushes (10 minutes).
  static let replyLooks = 30

  init(link: any PhoneLinking, speaker: any Speaking, settings: WatchSettings, recorder: any VoiceRecording = NoRecorder(), listensByItself: Bool = true, isStill: Bool = false) {
    self.recorder = recorder
    self.isStill = isStill
    self.link = link
    self.speaker = speaker
    self.settings = settings
    self.listensByItself = listensByItself
  }

  func start() {
    link.onPush = { [weak self] in self?.receive($0) }
    link.onReachability = { [weak self] in self?.reachabilityChanged($0) }
    speaker.onFinish = { [weak self] in self?.speechFinished() }
    speaker.onStop = { [weak self] in self?.session?.state.speechFinished() }
    recorder.onPause = { [weak self] in Task { await self?.finishListening() } }
    link.start()
    isReachable = link.isReachable
    Task { await refresh() }
  }

  /// The coordinator "Talk to" reaches: the chosen one while the iPhone still lists it.
  var coordinator: WatchCoordinator? {
    snapshot.coordinators.first { $0.id == settings.coordinatorId } ?? snapshot.coordinators.first
  }

  func refresh() async {
    guard link.isReachable else { return }
    let reply = await link.send(.snapshot)
    if let fresh = reply.snapshot { took(fresh) }
  }

  private func took(_ fresh: WatchSnapshot) {
    snapshot = fresh
    if wantsTalk, coordinator != nil {
      wantsTalk = false
      if session == nil { talk() }
    }
  }

  private func reachabilityChanged(_ reachable: Bool) {
    isReachable = reachable
    guard reachable else { return }
    Task {
      await refresh()
      if let name = pendingAudio, pendingWords == nil, coordinator != nil {
        // The words come from the iPhone's recognition of the recording.
        pendingAudio = nil
        let folder = FileManager.default.urls(for: .documentDirectory, in: .userDomainMask).first
        let audio = folder.flatMap { try? Data(contentsOf: $0.appending(path: name)) } ?? Data()
        let reply = await link.send(.transcribe(audio: audio, language: settings.language))
        heardByPhone = reply.heard ?? "refused: \(reply.message ?? "")"
        pendingWords = reply.heard.map { HeardText.corrected($0, names: snapshot.coordinators.map(\.title)) }
        if pendingWords == nil { await recordRoundTrip(after: nil) }
      }
      if let words = pendingWords, coordinator != nil {
        pendingWords = nil
        talk(listening: false)
        // Only ever into the chat this opened, never one opened meanwhile.
        guard let mine = session else { return }
        // Let the chat open first, so the reply that was already there is not taken for the answer.
        for _ in 0..<50 where session === mine && mine.state.conversation?.isLoaded != true { try? await Task.sleep(for: .milliseconds(100)) }
        guard session === mine else { return }
        let before = mine.state.conversation?.replyId
        await say(words)
        await recordRoundTrip(after: before)
      }
    }
  }

  private func receive(_ push: WatchPush) {
    switch push {
    case let .snapshot(fresh):
      took(fresh)
    case let .conversation(chat):
      guard let session, session.target == chat.target else { return }
      apply(chat, to: session)
    case let .closed(target):
      // The iPhone stopped offering this chat: nothing of it stays on screen.
      guard let session, session.target == target else { return }
      speaker.stop()
      session.countdown?.cancel()
      session.watcher?.cancel()
      self.session = nil
    }
  }

  // MARK: Sessions

  /// A new session with the chosen coordinator.
  func talk(listening: Bool = true) {
    guard let coordinator else { return }
    open(coordinator.target, title: coordinator.title, listening: listening)
  }

  func open(_ thread: WatchThread) {
    open(thread.target, title: thread.title, listening: false)
  }

  private func open(_ target: WatchTarget, title: String, listening: Bool) {
    if let session, session.target != target { end() }
    let next = WatchSessionModel(target: target, title: title)
    session = next
    Task {
      let reply = await link.send(.open(target))
      guard session === next else { return }
      if let chat = reply.conversation { apply(chat, to: next) }
      if !reply.ok { next.state.failed(reply.message ?? PhoneLinkCopy.noAnswer) }
      if listening, reply.ok, next.state.phase == .ready { requestListening(next) }
    }
  }

  func end() {
    guard let session else { return }
    speaker.stop()
    recorder.cancel()
    session.countdown?.cancel()
    session.watcher?.cancel()
    self.session = nil
    Task { _ = await link.send(.close(session.target)) }
  }

  /// Dictation returned words: show them, spelled as the app spells its own
  /// words and the person's projects, and send after a pause unless told to wait.
  func heard(_ raw: String) {
    guard let session else { return }
    let words = HeardText.corrected(raw, names: snapshot.coordinators.map(\.title))
    run(session.state.heard(words))
    session.countdown?.cancel()
    session.sendsAt = nil
    guard session.state.phase == .heard else { return }
    Haptics.play(.heard)
    // Words the app respelled always wait for a tap: the person reads them first.
    guard settings.sendsAfterPause, !isStill, words == raw.trimmingCharacters(in: .whitespacesAndNewlines) else { return }
    session.sendsAt = Date().addingTimeInterval(3)
    session.countdown = Task { [weak self, weak session] in
      try? await Task.sleep(for: Self.sendPause)
      // Only while the words are still on screen with their countdown.
      guard !Task.isCancelled, let self, let session, self.session === session,
            session.state.phase == .heard, session.sendsAt != nil, self.settings.sendsAfterPause else { return }
      await self.sendHeard()
    }
  }

  /// Sends what was heard, only while the person can see it.
  func sendHeard() async {
    guard let session, session.state.phase == .heard, let words = session.state.draft else { return }
    session.countdown?.cancel()
    session.sendsAt = nil
    await say(words)
  }

  /// The person is doing something else with the words (dictating again):
  /// nothing sends by itself any more.
  func holdHeard() {
    session?.countdown?.cancel()
    session?.sendsAt = nil
  }

  /// Drops what was heard and listens again.
  func sayAgain() {
    guard let session else { return }
    session.countdown?.cancel()
    session.sendsAt = nil
    session.state.discardDraft()
    if recordsVoice(session) {
      Task { await startListening(session) }
    } else {
      session.listenRequests += 1
    }
  }

  func dropHeard() {
    guard let session else { return }
    session.countdown?.cancel()
    session.sendsAt = nil
    session.state.discardDraft()
  }

  func say(_ text: String) async {
    guard let session else { return }
    let words = WatchText.cap(text, WatchLimits.said)
    guard !words.isEmpty else { return }
    // Wait for the chat to load, so its earlier reply is never taken for the answer.
    for _ in 0..<50 where self.session === session && session.state.conversation?.isLoaded != true && link.isReachable {
      try? await Task.sleep(for: .milliseconds(100))
    }
    guard self.session === session else { return }
    // The same words again after "did not confirm" are the same utterance:
    // the iPhone runs it once, however many times it arrives.
    let id: String
    if let earlier = session.unconfirmed, earlier.words.caseInsensitiveCompare(words) == .orderedSame, Date().timeIntervalSince(earlier.at) < 300 {
      id = earlier.id
    } else {
      id = UUID().uuidString
    }
    session.unconfirmed = nil
    run(session.state.willSend(words))
    Haptics.play(.sent)
    let reply = await link.send(.say(text: words, to: session.target, spoken: settings.speaksReplies && settings.shortAnswers, id: id))
    guard self.session === session else { return }
    if reply.ok {
      if let chat = reply.conversation { apply(chat, to: session) }
      watchForReply(in: session)
    } else if reply.message == PhoneLinkCopy.noAnswer {
      // The iPhone may have taken it and its answer was lost: say so, and look.
      session.unconfirmed = (id, words, Date())
      session.state.failed(PhoneLinkCopy.unconfirmed)
      let look = await link.send(.open(session.target))
      if self.session === session, let chat = look.conversation { apply(chat, to: session) }
    } else {
      session.state.failed(reply.message ?? PhoneLinkCopy.noAnswer)
    }
  }

  /// While the watch waits for a reply it looks at the chat again now and
  /// then: a push that got lost must not leave it thinking for ever. A send
  /// that never shows a run or a reply says so.
  private func watchForReply(in session: WatchSessionModel) {
    session.watcher?.cancel()
    session.watcher = Task { [weak self, weak session] in
      for round in 0..<Self.replyLooks {
        try? await Task.sleep(for: Self.replyWait)
        guard !Task.isCancelled, let self, let session, self.session === session, session.state.phase == .thinking else { return }
        let look = await self.link.send(.open(session.target))
        guard !Task.isCancelled, self.session === session else { return }
        if let chat = look.conversation { self.apply(chat, to: session) }
        if round == 0, session.state.awaitingRun { session.state.failed(PhoneLinkCopy.noReplySeen) }
      }
    }
  }

  func answer(_ choice: WatchChoice, to approval: WatchApproval) async {
    guard let session, !session.isAnswering else { return }
    session.isAnswering = true
    defer { session.isAnswering = false }
    let reply = await link.send(.answer(requestId: approval.requestId, decision: choice.decision, in: session.target))
    guard self.session === session else { return }
    if reply.ok {
      if let chat = reply.conversation { apply(chat, to: session) }
      watchForReply(in: session)
    } else {
      session.state.failed(reply.message ?? PhoneLinkCopy.noAnswer)
    }
  }

  /// The person tapped the mark.
  func tapMark() {
    guard let session else { return }
    if session.state.phase == .listening {
      Task { await finishListening() }
    } else if let effect = session.state.interrupt() {
      run(effect)
    } else if session.state.phase == .ready {
      requestListening(session)
    }
  }

  // MARK: Listening through the iPhone

  /// Sample data: the listening screen, with no microphone.
  func showListening() {
    guard let session else { return }
    run(session.state.startListening())
  }

  /// Whether this session records for the iPhone, or uses the watch's dictation sheet.
  func recordsVoice(_ session: WatchSessionModel) -> Bool {
    settings.listensThroughPhone && !session.usesDictation && isReachable
  }

  /// The microphone button: opens the microphone, or closes it and sends what was said for recognition.
  func tapMicrophone() {
    guard let session else { return }
    if session.state.phase == .listening {
      Task { await finishListening() }
    } else {
      holdHeard()
      Task { await startListening(session) }
    }
  }

  private func startListening(_ session: WatchSessionModel) async {
    guard session.state.phase != .listening else { return }
    guard await recorder.start(), self.session === session else {
      // No microphone here: the watch's own dictation takes over for this chat.
      recorder.cancel()
      session.usesDictation = true
      session.listenRequests += 1
      return
    }
    run(session.state.startListening())
    Haptics.play(.heard)
  }

  /// The phrase ended: the iPhone turns the recording into words, which then wait on screen as "Heard".
  func finishListening() async {
    guard let session, session.state.phase == .listening, !session.isRecognizing else { return }
    guard let audio = recorder.finish() else {
      session.state.stopListening()
      return
    }
    session.isRecognizing = true
    defer { session.isRecognizing = false }
    let reply = await link.send(.transcribe(audio: audio, language: settings.language))
    guard self.session === session else { return }
    if reply.ok, let words = reply.heard, !words.isEmpty {
      heard(words)
    } else {
      session.state.stopListening()
      session.state.failed(reply.message ?? PhoneLinkCopy.noAnswer)
      // The iPhone cannot recognize speech at all: dictate on the watch from now on.
      if reply.message == PhoneLinkCopy.noListening || reply.message == PhoneLinkCopy.allowSpeech { session.usesDictation = true }
    }
  }

  private func apply(_ chat: WatchConversation, to session: WatchSessionModel) {
    if !chat.title.isEmpty { session.title = chat.title }
    let before = session.state.phase
    let effect = session.state.apply(chat, speaks: settings.speaksReplies)
    run(effect)
    let after = session.state.phase
    if after != .heard, session.sendsAt != nil {
      // Something covered the heard words: they wait for a tap when they return.
      session.countdown?.cancel()
      session.sendsAt = nil
    }
    if after == .needsYou, before != .needsYou { Haptics.play(.needsYou) }
    if before == .thinking, after == .ready || after == .talking { Haptics.play(.replied) }
    if chat.problem != nil, before == .thinking, after == .ready, effect == nil, session.state.shownReply == nil { Haptics.play(.failed) }
  }

  private func run(_ effect: SessionState.Effect?) {
    switch effect {
    case let .speak(text, _):
      let spoken = SpokenText.forListening(text)
      // Nothing to read aloud (a reply that is all code): the turn is over.
      if spoken.isEmpty { speechFinished() } else { speaker.speak(spoken, rate: settings.rate) }
    case .stopSpeaking: speaker.stop()
    case nil: break
    }
  }

  private func speechFinished() {
    guard let session else { return }
    session.state.speechFinished()
    if settings.handsFree, session.state.phase == .ready { requestListening(session) }
  }

  private func requestListening(_ session: WatchSessionModel) {
    guard listensByItself else { return }
    if recordsVoice(session) {
      Task { await startListening(session) }
    } else {
      session.listenRequests += 1
    }
  }

  // MARK: Launch

  /// `specwithcode-watch://talk`, from the complication.
  func handle(url: URL) {
    guard url.host() == "talk" else { return }
    showsSettings = false
    guard session == nil else { return }
    // Before the first list arrives there is nobody to talk to yet: remember the ask.
    if coordinator == nil { wantsTalk = true } else { talk() }
  }

  /// Writes what came back to Documents/roundtrip.json, for `Tools/watch.sh roundtrip`:
  /// sizes and states only, never the words.
  private func recordRoundTrip(after before: String?) async {
    for _ in 0..<300 {
      if let chat = session?.state.conversation, !chat.isRunning, chat.replyId != before, session?.state.awaitingRun == false { break }
      if session?.state.problem != nil { break }
      try? await Task.sleep(for: .milliseconds(100))
    }
    let chat = session?.state.conversation
    var record: [String: Any] = [
      "replied": chat?.replyId != nil && chat?.replyId != before && chat?.isRunning == false,
      "replyCharacters": chat?.reply?.count ?? 0,
      "problem": session?.state.problem ?? "",
      "needsYou": snapshot.needsYou.count,
      "recent": snapshot.recent.count,
      "coordinators": snapshot.coordinators.count,
    ]
    // Only the test hook's own recording, never a person's words.
    if let heardByPhone { record["heardByPhone"] = heardByPhone }
    guard let folder = FileManager.default.urls(for: .documentDirectory, in: .userDomainMask).first,
          let data = try? JSONSerialization.data(withJSONObject: record, options: [.sortedKeys]) else { return }
    try? data.write(to: folder.appending(path: "roundtrip.json"))
  }

  /// `-SWCWatchSay <words>`: sends them to the coordinator once the iPhone
  /// answers, so a round trip can run in simulators with nobody tapping.
  func sayOnceReachable(_ words: String?, audio: String? = nil, language: String? = nil) {
    pendingWords = words
    pendingAudio = audio
    if let language { settings.language = language }
    if isReachable { reachabilityChanged(true) }
  }
}
