import Foundation
import Observation
import SWCWatchCore

/// One open chat on the watch.
@MainActor @Observable
final class WatchSessionModel: Identifiable, Hashable {
  nonisolated static func == (a: WatchSessionModel, b: WatchSessionModel) -> Bool { a === b }
  nonisolated func hash(into hasher: inout Hasher) { hasher.combine(ObjectIdentifier(self)) }

  let target: WatchTarget
  var utteranceId: String?
  var title: String
  var state = SessionState()
  /// An answer to a request is on its way.
  var isAnswering = false
  var answeredQuestionId: String?
  /// When what was heard is sent by itself; nil waits for a tap.
  var sendsAt: Date?
  @ObservationIgnored var countdown: Task<Void, Never>?
  /// A message is being handed to the iPhone: a second tap sends nothing more.
  var isSending = false
  /// Counts the times the microphone opened here, so an answer for an earlier phrase is dropped.
  @ObservationIgnored var listenTurn = 0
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
  private(set) var phoneAnswered = false
  private var connectionRevision = 0
  var session: WatchSessionModel?
  var showsSettings = false
  /// Settings > Persi's voice is open.
  var showsVoices = false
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
  /// The person is looking: the app is in front and the wrist is raised.
  /// Words already counting down to be sent wait for a tap once the wrist drops.
  @ObservationIgnored var isInFront = true { didSet { if !isInFront { holdHeard() } } }
  // First check still diagnoses a missing run at 20 s. Later safety
  // checks let the phone's 25 s background window close between polls.
  static let replyWaits: [Duration] = [.seconds(20), .seconds(40)] + Array(repeating: .seconds(60), count: 9)

  func findThreads(_ query: String) async -> WatchReply { await link.send(.findThreads(query)) }

  /// Why the last voice change did not take, for Settings.
  var voiceProblem: String?

  /// Persi's live voice, kept on the iPhone for both (1705 AC-05).
  func chooseVoice(_ id: String?) async {
    voiceProblem = nil
    let reply = await link.send(.chooseVoice(id))
    if let fresh = reply.snapshot { took(fresh) }
    if !reply.ok { voiceProblem = reply.message ?? PhoneLinkCopy.looking }
  }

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
    snapshot.talkDestination(selectedId: settings.coordinatorId)
  }

  func refresh() async {
    guard WatchLiveConnection.active == nil, link.isReachable else { return }
    let revision = connectionRevision
    let reply = await link.send(.snapshot)
    guard revision == connectionRevision, link.isReachable else { return }
    phoneAnswered = reply.ok
    if let fresh = reply.snapshot { took(fresh) }
  }

  private func took(_ fresh: WatchSnapshot) {
    snapshot = fresh
    // The test hook's words wait for somebody to talk to.
    if pendingWords != nil || pendingAudio != nil, coordinator != nil, link.isReachable, !sendsPending { Task { await sendPending() } }
    if wantsTalk, coordinator != nil {
      wantsTalk = false
      if session == nil { talk() }
    }
  }

  private func reachabilityChanged(_ reachable: Bool) {
    connectionRevision += 1
    isReachable = reachable
    phoneAnswered = false
    WatchLiveConnection.active?.reachabilityChanged(reachable)
    guard reachable else { return }
    if WatchLiveConnection.active != nil {
      WatchLiveConnection.afterCall = { [weak self] in
        guard let self, self.link.isReachable else { return }
        self.reachabilityChanged(true)
      }
      return
    }
    Task {
      await refresh()
      await sendPending()
    }
  }

  @ObservationIgnored private var sendsPending = false
  @ObservationIgnored private var opensMicrophone = false

  /// The simulator test hook: sends the words or the recording it was launched with, once.
  private func sendPending() async {
    guard !sendsPending, link.isReachable else { return }
    sendsPending = true
    defer { sendsPending = false }
    do {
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
      recorder.cancel()
      session.listenTurn += 1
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

  /// A daily question from Home: asks the chosen coordinator without the
  /// microphone, and the answer comes back like any other (1702 AC-07).
  func ask(_ question: WatchQuickQuestions.Question) {
    guard coordinator != nil else { return }
    talk(listening: false)
    Task { await say(question.words) }
  }

  func open(_ thread: WatchThread) {
    open(thread.target, title: thread.title, listening: false)
  }

  private func open(_ target: WatchTarget, title: String, listening: Bool) {
    wantsTalk = false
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
    session.listenTurn += 1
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
    session.countdown = Task { [weak self, weak session] in
      // With the wrist down nobody can read the words: they wait for a tap (1883).
      guard await self?.comesToFront() == true, !Task.isCancelled, let shown = session, shown.state.phase == .heard else { return }
      shown.sendsAt = Date().addingTimeInterval(3)
      try? await Task.sleep(for: Self.sendPause)
      // Only while the words are still on screen with their countdown.
      guard !Task.isCancelled, let self, let session, self.session === session,
            session.state.phase == .heard, session.sendsAt != nil else { return }
      guard self.settings.sendsAfterPause else { session.sendsAt = nil; return }
      await self.sendHeard()
    }
  }

  /// Sends what was heard, only while the person can see it.
  func sendHeard() async {
    guard let session, session.state.phase == .heard, let words = session.state.draft else { return }
    session.countdown?.cancel()
    session.sendsAt = nil
    await say(words, fromDraft: true)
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

  /// `fromDraft`: the words are the ones on screen, and go only while they still are.
  func say(_ text: String, fromDraft: Bool = false) async {
    guard let session, !session.isSending else { return }
    let words = WatchText.cap(text, WatchLimits.said)
    guard !words.isEmpty else { return }
    // Claimed before anything waits: a second tap finds it taken.
    session.isSending = true
    defer { session.isSending = false }
    // Wait for the chat to load, so its earlier reply is never taken for the answer.
    for _ in 0..<50 where self.session === session && session.state.conversation?.isLoaded != true && link.isReachable {
      try? await Task.sleep(for: .milliseconds(100))
    }
    // Looked at again after the wait: the chat may have closed, a request may
    // cover the words, or the person may have dropped or replaced them.
    guard self.session === session, session.state.conversation?.approval == nil else { return }
    if fromDraft { guard session.state.phase == .heard, session.state.draft == text else { return } }
    // The same words again after an answer that never came are the same
    // utterance: the iPhone and the computer run it once, however often it arrives.
    let now = Date()
    settings.unconfirmed.removeAll { now.timeIntervalSince($0.at) >= UnconfirmedSend.window }
    let earlier = settings.unconfirmed.first { $0.target == session.target && $0.words.caseInsensitiveCompare(words) == .orderedSame }
    let id = earlier?.id ?? UUID().uuidString
    // Kept from before it leaves until it is known to have arrived.
    if earlier == nil { settings.unconfirmed.append(UnconfirmedSend(target: session.target, words: words, id: id, at: now)) }
    session.utteranceId = id
    run(session.state.willSend(words))
    Haptics.play(.sent)
    let reply = await link.send(.say(text: words, to: session.target, spoken: WatchQuickQuestions.asksShortAnswer(shortAnswers: settings.shortAnswers, speaksReplies: settings.speaksReplies, words: words), id: id))
    // Forgotten only once the outcome is known: it ran, or this was its first
    // attempt and it certainly did not leave. A refusal of a later attempt
    // says nothing about an earlier one that may have run.
    let certainlyNot = reply.message != PhoneLinkCopy.noAnswer && reply.unsure != true
    if reply.ok || (earlier == nil && certainlyNot) {
      settings.unconfirmed.removeAll { $0.id == id }
    }
    guard self.session === session else { return }
    if reply.ok {
      if let chat = reply.conversation { apply(chat, to: session) }
      watchForReply(in: session)
    } else if reply.message == PhoneLinkCopy.noAnswer {
      // The iPhone may have taken it and its answer was lost: say so, and look.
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
      for (round, delay) in Self.replyWaits.enumerated() {
        try? await Task.sleep(for: delay)
        guard !Task.isCancelled, let self, let session, self.session === session, session.state.phase == .thinking else { return }
        let look = await self.link.send(.open(session.target))
        guard !Task.isCancelled, self.session === session else { return }
        if let chat = look.conversation { self.apply(chat, to: session) }
        // An offline computer is its own state: it will pick the message up, and that stays on screen.
        if round == 0, session.state.awaitingRun, !session.state.isOffline { session.state.failed(PhoneLinkCopy.noReplySeen) }
      }
      // Ten minutes on: say that the watch stopped looking, instead of thinking for ever.
      guard !Task.isCancelled, let self, let session, self.session === session, session.state.phase == .thinking else { return }
      session.state.gaveUp(PhoneLinkCopy.stillWorking)
    }
  }

  func answerQuestions(_ answers: [String: WatchAnswer], card: WatchApproval) async -> Bool {
    guard let session, !session.isAnswering, session.state.conversation?.approval?.requestId == card.requestId else { return false }
    session.isAnswering = true
    defer { session.isAnswering = false }
    let reply = await link.send(.answerQuestions(requestId: card.requestId, answers: answers, in: session.target))
    guard self.session === session else { return false }
    if let chat = reply.conversation { apply(chat, to: session) }
    if reply.ok { session.answeredQuestionId = card.requestId }
    else { session.state.failed(reply.message ?? PhoneLinkCopy.noAnswer) }
    return reply.ok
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
      // Speaking again replaces the words on screen: with them still there the
      // microphone would open behind them, with no way to close it.
      holdHeard()
      session.state.discardDraft()
      Task { await startListening(session) }
    }
  }

  private func canStartListening(_ session: WatchSessionModel, turn: Int) -> Bool {
    self.session === session && session.listenTurn == turn
      && session.state.phase != .listening && session.state.phase != .needsYou
      && !session.isSending && session.state.conversation?.approval == nil
  }

  private func startListening(_ session: WatchSessionModel) async {
    // One opening at a time: a second tap while the first waits for the microphone does nothing.
    guard session.state.phase != .listening, session.state.phase != .needsYou, !session.isSending, !opensMicrophone else { return }
    opensMicrophone = true
    defer { opensMicrophone = false }
    session.listenTurn += 1
    let turn = session.listenTurn
    var refused = false
    let opened = await recorder.start {
      // Asked while the microphone is still closed. The permission question took
      // time: the wrist may be down, the chat closed, or a request on screen (1883).
      let wanted: Bool
      if self.canStartListening(session, turn: turn) {
        let inFront = await self.comesToFront()
        wanted = inFront && self.canStartListening(session, turn: turn)
      } else {
        wanted = false
      }
      refused = !wanted
      return wanted
    }
    if refused { return }
    guard canStartListening(session, turn: turn) else {
      if self.session !== session || session.listenTurn == turn { recorder.cancel() }
      return
    }
    guard opened else {
      // No microphone here: the watch's own dictation takes over for this chat.
      // When permission was refused, `wanted` did not run, so wait for the
      // foreground before presenting Watch dictation (1907).
      recorder.cancel()
      guard await comesToFront(), canStartListening(session, turn: turn) else { return }
      session.usesDictation = true
      session.listenRequests += 1
      return
    }
    run(session.state.startListening())
    Haptics.play(.heard)
  }

  /// Closes the microphone and drops what it holds, whatever closed the listening screen.
  private func stopRecording(in session: WatchSessionModel) {
    recorder.cancel()
    session.listenTurn += 1
    session.isRecognizing = false
    session.state.stopListening()
  }

  /// Abandon the phone attempt before presenting Watch dictation. A late
  /// transcript belongs to the abandoned turn and must never be sent.
  func useWatchDictation(_ session: WatchSessionModel) {
    guard self.session === session, session.isRecognizing else { return }
    stopRecording(in: session)
    session.usesDictation = true
    session.listenRequests += 1
  }

  /// The phrase ended: the iPhone turns the recording into words, which then wait on screen as "Heard".
  func finishListening() async {
    guard let session, !session.isRecognizing else { return }
    guard session.state.phase == .listening else {
      // Nothing is listening any more: the microphone never stays open behind another screen.
      recorder.cancel()
      return
    }
    guard let audio = recorder.finish() else {
      session.state.stopListening()
      session.state.failed("The watch couldn’t capture that recording. Tap to try again.")
      return
    }
    let turn = session.listenTurn
    session.isRecognizing = true
    defer { if session.listenTurn == turn { session.isRecognizing = false } }
    let reply = await link.send(.transcribe(audio: audio, language: settings.language))
    // An answer for a phrase that was dropped meanwhile is dropped too.
    guard self.session === session, session.listenTurn == turn else { return }
    if reply.ok, let words = reply.heard, !words.isEmpty {
      heard(words)
    } else {
      session.state.stopListening()
      session.state.failed(reply.message ?? PhoneLinkCopy.noAnswer)
      // The iPhone cannot recognize speech at all: dictate on the watch from now on.
      if [PhoneLinkCopy.noListening, PhoneLinkCopy.allowSpeech, PhoneLinkCopy.allowSpeechBeforePersi, WatchRecognition.timedOut].contains(reply.message ?? "") { session.usesDictation = true }
    }
  }

  private func apply(_ chat: WatchConversation, to session: WatchSessionModel) {
    guard chat.target == session.target else { return }
    if !chat.title.isEmpty { session.title = chat.title }
    let before = session.state.phase
    let effect = session.state.apply(chat, speaks: settings.speaksReplies)
    run(effect)
    let after = session.state.phase
    // A request took the screen while the microphone was open: close it and drop the phrase.
    if before == .listening, after != .listening { stopRecording(in: session) }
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
    case let .speak(text, replyId):
      let spoken = SpokenText.forListening(text, answering: session?.state.said)
      // Nothing to read aloud (a reply that is all code): the turn is over.
      if spoken.isEmpty { speaker.stop(); speechFinished(); return }
      if let system = speaker as? SystemSpeaker, let session, let utterance = session.utteranceId,
         session.state.conversation?.replyUtteranceId == utterance, link.isReachable {
        let request = WatchReplyAudioRequest(target: session.target, replyId: replyId, utteranceId: utterance, question: session.state.said)
        system.speakReply(spoken, request: request) { [weak self, weak session] in
          guard let self, let session, self.session === session, self.settings.speaksReplies else { return nil }
          return self.settings.rate
        }
      } else {
        speaker.speak(spoken, rate: settings.rate)
      }
    case .stopSpeaking: speaker.stop()
    case nil: break
    }
  }

  private func speechFinished() {
    guard let session else { return }
    session.state.speechFinished()
    // Background audio lets a reply finish with the wrist down; the
    // microphone must not open there by itself (1883).
    if settings.handsFree, isInFront, session.state.phase == .ready { requestListening(session) }
  }

  private func requestListening(_ session: WatchSessionModel) {
    guard listensByItself else { return }
    Task {
      guard await comesToFront(), self.session === session, session.state.phase == .ready else { return }
      if recordsVoice(session) {
        await startListening(session)
      } else {
        session.listenRequests += 1
      }
    }
  }

  /// Whether the person is looking. A launch or a permission question leaves
  /// the app inactive for a moment, so this waits up to two seconds (1883).
  private func comesToFront() async -> Bool {
    for _ in 0..<20 where !isInFront && !Task.isCancelled { try? await Task.sleep(for: .milliseconds(100)) }
    return isInFront
  }

  // MARK: Launch

  /// `specwithcode-watch://talk`, from the complication.
  func handle(url: URL) {
    guard url.host() == "talk" else { return }
    showsSettings = false
    if let session {
      if session.target == coordinator?.target { return }
      end()
    }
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
