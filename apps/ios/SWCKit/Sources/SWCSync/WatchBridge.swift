import Foundation
import Observation
import SWCWatchCore

/// Serves the Apple Watch app from the model this phone already keeps.
///
/// The watch holds no session and no key. It sends a `WatchCommand`; this
/// bridge runs it through the phone's own engine and answers with plain
/// values. It follows one open chat at a time and pushes changes as they come.
@MainActor
public final class WatchBridge {
  private let model: AppModel
  /// The phone supplies its unlocked route to the computer that owns this chat.
  public var synthesizeReply: ((String, String) async throws -> Data?)?
  private var watchQuestion: (target: WatchTarget, utterance: String, message: String)?
  var replyUserMessage: (ChatTarget, String) -> String?

  private var transfer: (id: UUID, audio: Data, expires: ContinuousClock.Instant)?
  private var transferExpiry: Task<Void, Never>?

  /// A zero-length answer declines. Otherwise byte zero marks the final chunk.
  public func replyAudio(_ request: WatchReplyAudioRequest, unlocked: () -> Bool) async -> Data {
    guard unlocked(), let chat = conversation(), chat.target == request.target,
          chat.replyId == request.replyId, chat.replyUtteranceId == request.utteranceId, let text = chat.reply, !chat.isRunning else { return Data() }
    if request.offset == 0 {
      let expires = ContinuousClock.now + .seconds(6)
      let words = SpokenText.forListening(text, answering: request.question)
      guard !words.isEmpty, let data = try? await synthesizeReply?(chat.target.environmentId, words),
            !data.isEmpty, ContinuousClock.now < expires, unlocked(),
            let current = conversation(), current.target == chat.target, current.replyId == chat.replyId,
            current.replyUtteranceId == request.utteranceId else { return Data() }
      transfer = (request.transfer, data, expires)
      transferExpiry?.cancel()
      transferExpiry = Task { [weak self] in
        try? await Task.sleep(until: expires, clock: .continuous)
        guard !Task.isCancelled else { return }
        self?.transfer = nil
      }
    }
    guard let transfer, transfer.id == request.transfer, transfer.expires > ContinuousClock.now,
          request.offset >= 0, request.offset < transfer.audio.count else { return Data() }
    let end = min(request.offset + WatchReplyAudioRequest.chunkBytes, transfer.audio.count)
    let final = end == transfer.audio.count
    var response = Data([final ? 1 : 0])
    response.append(transfer.audio[request.offset..<end])
    if final { self.transfer = nil; transferExpiry?.cancel() }
    return response
  }

  // Track replacement of the chat in the same one-shot observation as
  // changes to its rows. Opening another chat must not add a new chain.
  @MainActor @Observable fileprivate final class Selection {
    var session: ChatSession?
  }
  private let selection = Selection()
  private var following = false
  private var generation = 0
  private var session: ChatSession? {
    get { selection.session }
    set { selection.session = newValue }
  }
  private var lastSnapshot: WatchSnapshot?
  private var lastConversation: WatchConversation?
  private var pending: Task<Void, Never>?
  /// Problems of the open chat that came from the watch's own commands.
  private var commandProblem: String?
  /// Utterances already handed to the engine, by the watch's id, so one
  /// delivered twice (a lost reply, a repeated message) runs once.
  private var sends: [String: Task<WatchReply, Never>] = [:]
  private var sendOrder: [String] = []
  static let rememberedSends = 32
  private var revision = 0
  private var lookedAt = Date.distantPast
  /// The open chat is asked for again at most this often.
  static let lookAgain: TimeInterval = 15

  /// Numbers a picture of the chat as it leaves, always upwards, also across
  /// a restart of the app, so the watch can drop one that arrives late.
  private func stamped(_ chat: WatchConversation?) -> WatchConversation? {
    guard var chat else { return nil }
    revision = max(revision + 1, Int(Date().timeIntervalSince1970 * 1000))
    chat.revision = revision
    return chat
  }

  /// Turns a recording into words: audio, locale, words worth knowing. The
  /// app sets it; without it the watch falls back to its own dictation.
  public var transcriber: ((Data, String?, [String]) async -> WatchReply)?

  /// Words a recognizer should know: the product's own and this person's projects and chats.
  public func listeningHints() -> [String] {
    let snapshot = snapshot()
    let own = snapshot.coordinators.map(\.title) + (snapshot.needsYou + snapshot.recent).map(\.title)
    var seen = Set<String>()
    return (HeardText.hints + own).filter { !$0.isEmpty && seen.insert($0.lowercased()).inserted }.prefix(80).map(\.self)
  }

  /// The live voices and the chosen one (1705); the app sets it from its voice settings.
  public var voices: (() -> (choices: [WatchVoice], chosen: String?))?
  /// Saves the watch's choice of live voice; nil is the computer's default.
  public var chooseVoice: ((String?) -> Void)?
  /// Asks the computer for its voices again; the snapshot follows when they change.
  public var refreshVoices: (() async -> Void)?

  /// Called with each change worth sending to the watch.
  public var onPush: ((WatchPush) -> Void)?
  /// How long changes are gathered before one push.
  public var pushDelay: Duration = .milliseconds(200)

  public init(model: AppModel) {
    self.model = model
    replyUserMessage = { [weak model] target, replyId in
      guard let live = model?.engine as? LiveEngine,
            let projection = live.controllers[target]?.projection,
            let item = projection.visibleTurnItems.last(where: { $0.id == replyId && $0.visibility == .local }),
            let runId = item.item.runId else { return nil }
      return projection.runs.first { $0.id == runId && $0.threadId == item.sourceThreadId }?.userMessageId
    }
  }

  /// Starts following the model. Safe to call again.
  public func start() {
    guard !following else { return }
    following = true
    observe(push: false)
  }

  /// Discard the remaining one-shot callback when the companion is removed.
  public func stopFollowing() {
    guard following else { return }
    following = false
    generation += 1
    pending?.cancel()
    pending = nil
    close()
    lastSnapshot = nil
  }

  // MARK: Commands

  /// Sends words to the chat once under `id`, as `.say` does. Words said
  /// aloud go with `spoken`, so the machine can tell (1886): the phone's own
  /// voice link says them through here.
  public func say(_ text: String, to target: WatchTarget, spoken: SpokenSend?, id: String?) async -> WatchReply {
    var reply = await send(text, to: target, spoken: spoken, id: id)
    reply.conversation = stamped(reply.conversation)
    return reply
  }

  private func send(_ text: String, to target: WatchTarget, spoken: SpokenSend?, id: String?) async -> WatchReply {
    guard let chat = chatTarget(target) else { return .refused(Self.goneMessage) }
    let words = WatchText.cap(text, WatchLimits.said)
    guard !words.isEmpty else { return .refused("Nothing to send.") }
    if let id, let earlier = sends[id] {
      // The same utterance again while the first is on its way or done: answer with how that went.
      var reply = await earlier.value
      if reply.ok { reply.conversation = conversation() }
      return reply
    }
    open(chat)
    commandProblem = nil
    if let id, UUID(uuidString: id) != nil {
      let ids = LiveEngine.sendIds(utterance: id)
      // Text-only projects.coordinatorSend derives its message id from the command id.
      let message = target.kind == .thread ? ids.message : "coordinator-send:\(target.itemId):\(ids.command)"
      watchQuestion = (target, id, message)
    } else {
      watchQuestion = nil
    }
    let sending = Task { [model] () -> WatchReply in
      do {
        // Under the watch's id, so the machine too runs it once.
        if let spoken {
          try await model.engine.send(words, utterance: id, spoken: spoken, to: chat)
        } else if let id {
          try await model.engine.send(words, utterance: id, to: chat)
        } else {
          try await model.engine.send(words, to: chat)
        }
        return WatchReply(ok: true)
      } catch {
        var refusal = WatchReply.refused(error.localizedDescription)
        // Blocked before it left is certain. Anything else may have run all the same.
        if case SyncError.sendBlocked = error {} else { refusal.unsure = true }
        return refusal
      }
    }
    if let id { remember(sending, as: id) }
    var reply = await sending.value
    if reply.ok {
      reply.conversation = conversation()
    } else if let id {
      // Said again under the same id, it must reach the machine, which
      // knows whether it ran.
      forget(id)
    }
    return reply
  }

  public func handle(_ command: WatchCommand) async -> WatchReply {
    var reply = await run(command)
    reply.conversation = stamped(reply.conversation)
    return reply
  }

  private func run(_ command: WatchCommand) async -> WatchReply {
    switch command {
    case let .findThreads(query):
      var reply = WatchReply(ok: true)
      reply.matches = await findThreads(query).map(Self.row)
      return reply
    case .snapshot:
      dropChatIfGone()
      if let refreshVoices {
        let before = voices?().choices
        Task { [weak self] in
          await refreshVoices()
          guard let self, self.voices?().choices != before else { return }
          self.onPush?(.snapshot(self.snapshotForDelivery()))
        }
      }
      return WatchReply(ok: true, snapshot: snapshot(), conversation: conversation())

    case let .chooseVoice(id):
      guard let chooseVoice else { return .refused("Update Persi on your iPhone to change the voice.") }
      if let id, voices?().choices.contains(where: { $0.id == id }) != true {
        return .refused("That voice is no longer offered.")
      }
      chooseVoice(id)
      return WatchReply(ok: true, snapshot: snapshot())

    case let .open(target):
      guard let chat = chatTarget(target) else { return .refused(Self.goneMessage) }
      // Looking again at the chat already open asks its machine again: a
      // subscription that went quiet must not leave the watch waiting.
      if let session, session.id == chat, session.isLoaded, Date().timeIntervalSince(lookedAt) > Self.lookAgain {
        lookedAt = Date()
        model.engine.reload(session)
      }
      open(chat)
      return WatchReply(ok: true, conversation: conversation())

    case let .close(target):
      if let session, Self.watchTarget(session.id) == target { close() }
      return WatchReply(ok: true)

    case let .say(text, target, spoken, id):
      return await send(text, to: target, spoken: spoken ? .watch(WatchText.cap(text, WatchLimits.said)) : nil, id: id)

    case let .transcribe(audio, language):
      guard let transcriber else { return .refused(Self.noListeningMessage) }
      guard !audio.isEmpty, audio.count <= WatchLimits.audioBytes else { return .refused("That recording was too long. Say it in a shorter phrase.") }
      return await transcriber(audio, language, listeningHints())

    case let .answerQuestions(requestId, answers, target):
      guard let chat = chatTarget(target), session?.id == chat,
            let card = conversation()?.approval, card.requestId == requestId,
            card.accepts(answers) else { return .refused("That question has changed. Open it again.") }
      do {
        try await model.engine.answerQuestions(answers, requestId: requestId, in: chat)
        return WatchReply(ok: true, conversation: conversation())
      } catch { return .refused(error.localizedDescription) }

    case let .answer(requestId, decision, target):
      guard let chat = chatTarget(target) else { return .refused(Self.goneMessage) }
      guard let choice = ApprovalDecision(rawValue: decision) else { return .refused("Answer this one on your iPhone.") }
      open(chat)
      // Only a request that is waiting in this chat now, with that choice on offer.
      guard let waiting = conversation()?.approval, waiting.requestId == requestId, waiting.choices.contains(where: { $0.decision == decision }) else {
        return .refused("That request is no longer waiting for an answer.")
      }
      do {
        try await model.engine.respond(to: requestId, in: chat, decision: choice)
        return WatchReply(ok: true, conversation: conversation())
      } catch {
        return .refused(error.localizedDescription)
      }
    }
  }

  /// Counts finder queries; a newer one makes an older one skip the machines.
  private var findGeneration = 0
  /// How long the finder waits for the machines' message matches.
  public var contentWait: Duration = .seconds(3)

  /// The watch's thread finder, as the phone's finders search: titles and
  /// projects that contain the words first, in their usual order, then
  /// threads that match by meaning, including what the machines found in
  /// their messages. Only threads this phone lists can come back, each as
  /// the machine that holds it, and only `WatchLimits.listRows` of them. The
  /// watch debounces typing; a query overtaken by a newer one answers from
  /// the phone's own lists without waiting for the machines.
  func findThreads(_ query: String) async -> [ThreadSummary] {
    let text = query.trimmingCharacters(in: .whitespacesAndNewlines)
    findGeneration += 1
    let generation = findGeneration
    let candidates = currentThreads()
    guard !text.isEmpty else { return Array(candidates.prefix(WatchLimits.listRows)) }
    let exact = candidates.filter {
      $0.title.localizedCaseInsensitiveContains(text) || $0.projectTitle?.localizedCaseInsensitiveContains(text) == true
    }
    let meaning = MeaningQuery(text)
    guard exact.count < WatchLimits.listRows, meaning.isMeaningful else { return Array(exact.prefix(WatchLimits.listRows)) }
    var content: [ThreadContentMatch] = []
    if ThreadContentMatch.query(text) != nil {
      content = await contentMatches(text)
      // Overtaken while the machines answered: the newer query decides.
      if generation != findGeneration { content = [] }
    }
    // Recomputed after the wait: the lists may have changed.
    let current = generation == findGeneration ? currentThreads() : candidates
    let exactNow = current.filter { thread in exact.contains { $0.ref == thread.ref } }
    let ranked = ThreadMeaningRank.rank(current, query: meaning, content: content, excluding: Set(exactNow.map(\.ref)))
    return Array((exactNow + ranked).prefix(WatchLimits.listRows))
  }

  /// The machines' matches, or none when they take longer than `contentWait`.
  private func contentMatches(_ text: String) async -> [ThreadContentMatch] {
    let answer = Answer()
    let model = model
    let wait = contentWait
    let search = Task { @MainActor in answer.give(await model.engine.searchThreadContent(text)) }
    let timer = Task { @MainActor in
      try? await Task.sleep(for: wait)
      answer.give([])
    }
    let result = await answer.value()
    search.cancel()
    timer.cancel()
    return result
  }

  /// The first of the machines' answer and the time limit.
  @MainActor private final class Answer {
    private var result: [ThreadContentMatch]?
    private var waiting: CheckedContinuation<[ThreadContentMatch], Never>?
    func give(_ matches: [ThreadContentMatch]) {
      guard result == nil else { return }
      result = matches
      waiting?.resume(returning: matches)
      waiting = nil
    }
    func value() async -> [ThreadContentMatch] {
      if let result { return result }
      return await withCheckedContinuation { waiting = $0 }
    }
  }

  static let goneMessage = "That chat is not on your iPhone any more."
  public nonisolated static let noListeningMessage = "This iPhone cannot recognize speech for the watch."

  private func forget(_ id: String) {
    sends[id] = nil
    sendOrder.removeAll { $0 == id }
  }

  private func remember(_ send: Task<WatchReply, Never>, as id: String) {
    sends[id] = send
    sendOrder.append(id)
    while sendOrder.count > Self.rememberedSends { sends[sendOrder.removeFirst()] = nil }
  }

  /// Closes the open chat when the phone no longer offers it (Persi turned
  /// off, a project paused or removed) and tells the watch to leave it.
  private func dropChatIfGone() {
    guard let session, let target = Self.watchTarget(session.id), chatTarget(target) == nil else { return }
    close()
    onPush?(.closed(target))
  }

  private func open(_ chat: ChatTarget) {
    if session?.id == chat { return }
    close()
    let next = model.session(for: chat)
    // Looking never starts a coordinator; a message does.
    model.openSession(next, startingCoordinator: false)
    session = next
    commandProblem = nil
    start()
  }

  private func close() {
    guard let session else { return }
    model.closeSession(session)
    self.session = nil
    watchQuestion = nil
    lastConversation = nil
    commandProblem = nil
  }

  // MARK: Snapshot

  public func snapshot() -> WatchSnapshot {
    var coordinators: [WatchCoordinator] = []
    if model.aideEnabled, let aide = model.aide {
      coordinators.append(Self.coordinator(aide, kind: .aide))
    }
    let pinned = model.pinnedProjects
    for project in (pinned.isEmpty ? model.otherProjects : pinned) where !project.paused {
      coordinators.append(Self.coordinator(project, kind: .project))
    }

    let all = currentThreads()
    let waiting = all.filter(\.needsAttention)
    let recent = all.filter { !$0.needsAttention && !$0.isCoordinatorWorker }

    let voice = voices?()
    return WatchSnapshot(
      machinesOnline: model.machines.filter(\.status.isOnline).count,
      machinesTotal: model.machines.count,
      isLoading: model.isLoading,
      coordinators: Array(coordinators.prefix(WatchLimits.coordinators)),
      needsYou: waiting.prefix(WatchLimits.listRows).map(Self.row),
      recent: recent.prefix(WatchLimits.listRows).map(Self.row),
      signedOut: model.connect.map { !$0.isSignedIn },
      voices: voice.map { Array($0.choices.prefix(WatchLimits.voices)) },
      voiceId: voice?.chosen
    )
  }

  /// A thread can arrive in recents, linked project lists and snapshots from
  /// multiple machines. Keep its newest state and the route that supplied it.
  private func currentThreads() -> [ThreadSummary] {
    var latest: [String: ThreadSummary] = [:]
    for thread in model.recentThreads + model.threadsByProject.values.flatMap(\.self) {
      if let old = latest[thread.ref.threadId] {
        let oldRank = (old.updatedAt, old.activityAt, old.machineOnline ? 1 : 0, old.ref.environmentId)
        let newRank = (thread.updatedAt, thread.activityAt, thread.machineOnline ? 1 : 0, thread.ref.environmentId)
        if newRank <= oldRank { continue }
      }
      latest[thread.ref.threadId] = thread
    }
    return latest.values.filter { !$0.isResolved }.sorted {
      ($0.activityAt, $0.updatedAt, $0.ref.threadId) > ($1.activityAt, $1.updatedAt, $1.ref.threadId)
    }
  }

  private static func coordinator(_ project: ProjectSummary, kind: WatchTarget.Kind) -> WatchCoordinator {
    WatchCoordinator(
      target: WatchTarget(kind: kind, environmentId: project.ref.environmentId, itemId: project.ref.projectId),
      title: WatchText.cap(project.title, WatchLimits.title),
      machine: WatchText.cap(project.machineLabel, WatchLimits.title),
      online: project.machineOnline
    )
  }

  private static func row(_ thread: ThreadSummary) -> WatchThread {
    let place = [thread.projectTitle, thread.machineLabel].compactMap(\.self).filter { !$0.isEmpty }.joined(separator: " · ")
    return WatchThread(
      target: WatchTarget(kind: .thread, environmentId: thread.ref.environmentId, itemId: thread.ref.threadId),
      title: WatchText.cap(thread.title, WatchLimits.title),
      subtitle: WatchText.cap(place, WatchLimits.title),
      needsYou: thread.needsAttention,
      working: thread.activity == .working,
      updatedAt: thread.activityAt
    )
  }

  // MARK: Conversation

  /// The open chat, numbered for sending.
  public func numberedConversation() -> WatchConversation? { stamped(conversation()) }

  /// The open chat as the watch shows it; nil when none is open.
  public func conversation() -> WatchConversation? {
    // Checked on every read: a chat the phone stopped offering is not shown.
    guard let session, let target = Self.watchTarget(session.id), chatTarget(target) != nil else { return nil }
    var replyId: String?
    var reply: String?
    var approval: WatchApproval?
    for row in session.rows.reversed() {
      switch row.kind {
      case let .assistant(markdown, _) where reply == nil:
        replyId = row.id
        reply = WatchText.cap(WatchText.plain(markdown: markdown), WatchLimits.reply)
      case let .approval(requestId, prompt, resolved, kind, options) where approval == nil && !resolved:
        approval = Self.approval(requestId: requestId, prompt: prompt, kind: kind, options: options, machine: session.machineLabel)
      case let .question(requestId, prompt, resolved) where approval == nil && !resolved:
        let fits = (try? JSONEncoder().encode(row.questions).count).map { $0 <= 32_000 } ?? false
        approval = WatchApproval(requestId: requestId, title: "Question", summary: WatchText.cap(WatchText.firstLine(prompt), WatchLimits.summary), details: WatchText.cap(prompt, WatchLimits.details), choices: [], questions: fits && !row.questions.isEmpty ? row.questions : nil)
      case let .access(request) where approval == nil && request.awaitsAnswerHere:
        approval = WatchApproval(requestId: request.itemId, title: "Access request", summary: WatchText.cap(request.headline(agent: nil), WatchLimits.summary), details: WatchText.cap([request.reason, request.note].filter { !$0.isEmpty }.joined(separator: "\n\n"), WatchLimits.details), choices: [])
      default:
        break
      }
      if reply != nil, approval != nil { break }
    }
    // A request older than the latest reply was already dealt with elsewhere
    // only when it is resolved, so an open one always shows.
    let problem = commandProblem ?? session.sendBlockedReason ?? session.loadError ?? session.lastError
    let utterance = watchQuestion.flatMap { question -> String? in
      guard question.target == target, let replyId,
            replyUserMessage(session.id, replyId) == question.message else { return nil }
      return question.utterance
    }
    return WatchConversation(
      target: target,
      title: WatchText.cap(session.title, WatchLimits.title),
      subtitle: WatchText.cap(session.subtitle, WatchLimits.title),
      isLoaded: session.isLoaded,
      isRunning: session.showsRunning,
      machineOnline: session.machineOnline,
      replyId: replyId,
      replyUtteranceId: utterance,
      reply: reply,
      approval: approval,
      problem: problem.map { WatchText.cap($0, WatchLimits.summary * 2) }
    )
  }

  private static func approval(requestId: String, prompt: String, kind: String?, options: [ApprovalChoice], machine: String) -> WatchApproval {
    let name = switch kind {
    case "command": "Command approval"
    case "file-read": "File read approval"
    case "file-change": "File change approval"
    case "mcp-elicitation": "App access approval"
    case "permission": "App permission approval"
    default: "Approval needed"
    }
    // The watch answers only what it can show whole and what it knows: a
    // command or a file request, with the choices the machine listed. A form
    // or link a person must fill, a request with no listed choice, and one
    // too long to read here are answered on the iPhone.
    let answersHere = ["command", "file-read", "file-change"].contains(kind ?? "") && prompt.count <= WatchLimits.details
    let choices = answersHere
      ? options.map { WatchChoice(decision: $0.decision.rawValue, label: WatchText.cap($0.label, 40), warning: $0.warning.map { WatchText.cap($0, WatchLimits.summary) }) }
      : []
    return WatchApproval(
      requestId: requestId,
      title: machine.isEmpty ? name : "\(name) on \(machine)",
      summary: WatchText.cap(WatchText.firstLine(prompt), WatchLimits.summary),
      details: WatchText.cap(prompt, WatchLimits.details),
      choices: choices
    )
  }

  // MARK: Targets

  /// A watch target as a chat, only when this phone offers it now: the
  /// assistant while it is on, a project by its own reference while it is
  /// listed and not paused, a thread the phone knows.
  func chatTarget(_ target: WatchTarget) -> ChatTarget? {
    switch target.kind {
    case .aide:
      let ref = ProjectRef(environmentId: target.environmentId, projectId: target.itemId)
      return model.aideEnabled && model.isAideSeat(ref) ? .aide(ref) : nil
    case .project:
      let ref = ProjectRef(environmentId: target.environmentId, projectId: target.itemId)
      return model.projects.contains { $0.ref == ref && !$0.paused } ? .project(ref) : nil
    case .thread:
      let ref = ThreadRef(environmentId: target.environmentId, threadId: target.itemId)
      return model.thread(ref) == nil ? nil : .thread(ref)
    }
  }

  static func watchTarget(_ target: ChatTarget) -> WatchTarget? {
    switch target {
    case let .aide(ref): WatchTarget(kind: .aide, environmentId: ref.environmentId, itemId: ref.projectId)
    case let .project(ref): WatchTarget(kind: .project, environmentId: ref.environmentId, itemId: ref.projectId)
    case let .thread(ref): WatchTarget(kind: .thread, environmentId: ref.environmentId, itemId: ref.threadId)
    }
  }

  // MARK: Following changes

  private func observe(push: Bool) {
    if push { dropChatIfGone() }
    let token = generation
    let (now, chat) = withObservationTracking {
      (snapshot(), conversation())
    } onChange: { [weak self] in
      Task { @MainActor [weak self] in
        guard let self, self.generation == token else { return }
        self.changed()
      }
    }
    if push { publish(now, chat) }
  }

  private func changed() {
    // Observation fires once. Re-arm only when reading the latest values
    // at the end of the window, so bursts pay for one sort and projection.
    guard pending == nil else { return }
    pending = Task { [weak self] in
      try? await Task.sleep(for: self?.pushDelay ?? .zero)
      guard !Task.isCancelled else { return }
      self?.pending = nil
      self?.observe(push: true)
    }
  }

  /// Sends whatever differs from what the watch last got.
  public func pushChanges() {
    dropChatIfGone()
    publish(snapshot(), conversation())
  }

  /// A direct activation push also counts as the last published list.
  public func snapshotForDelivery() -> WatchSnapshot {
    let value = snapshot()
    lastSnapshot = value
    return value
  }

  /// The watch shows and reads a reply only when its run ends. Text still
  /// streaming is not sent: it woke both radios five times a second (1883).
  static func onlyStreams(_ chat: WatchConversation, after last: WatchConversation?) -> Bool {
    guard var last, chat.isRunning, last.isRunning else { return false }
    last.replyId = chat.replyId
    last.replyUtteranceId = chat.replyUtteranceId
    last.reply = chat.reply
    return last == chat
  }

  private func publish(_ now: WatchSnapshot, _ chat: WatchConversation?) {
    if lastSnapshot?.matchesDisplay(now) != true {
      lastSnapshot = now
      onPush?(.snapshot(now))
    }
    if let chat, chat != lastConversation, !Self.onlyStreams(chat, after: lastConversation) {
      lastConversation = chat
      if let numbered = stamped(chat) { onPush?(.conversation(numbered)) }
    }
  }
}

private extension WatchSnapshot {
  /// Keep full dates on the wire. Relative labels need no sub-minute ticks.
  func matchesDisplay(_ other: WatchSnapshot) -> Bool {
    var key = self
    func align(_ rows: inout [WatchThread], with newer: [WatchThread]) {
      guard rows.count == newer.count else { return }
      for i in rows.indices where abs(rows[i].updatedAt.timeIntervalSince(newer[i].updatedAt)) < 60 {
        rows[i].updatedAt = newer[i].updatedAt
      }
    }
    align(&key.recent, with: other.recent)
    align(&key.needsYou, with: other.needsYou)
    return key == other
  }
}
