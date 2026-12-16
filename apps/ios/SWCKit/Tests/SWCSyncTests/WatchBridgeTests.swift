import Foundation
import Testing
import SWCWatchCore
import SWCWire
@testable import SWCSync

@MainActor @Suite struct WatchBridgeTests {
  func make(_ scenario: FixtureScenario = .default) async -> (AppModel, WatchBridge, FixtureEngine) {
    let engine = FixtureEngine(scenario: scenario)
    engine.latency = .milliseconds(5)
    let model = AppModel(engine: engine, defaults: UserDefaults(suiteName: "watch-bridge-\(UUID().uuidString)")!)
    for _ in 0..<200 where model.isLoading { try? await Task.sleep(for: .milliseconds(5)) }
    let bridge = WatchBridge(model: model)
    bridge.pushDelay = .milliseconds(1)
    return (model, bridge, engine)
  }

  /// Polls until `check` holds or two seconds pass.
  func wait(_ check: () -> Bool) async {
    for _ in 0..<400 where !check() { try? await Task.sleep(for: .milliseconds(5)) }
  }

  @Test func repeatedOpensAndBurstUseOneProjection() async throws {
    let (model, bridge, _) = await make()
    let target = try #require(bridge.snapshot().coordinators.first?.target)
    bridge.pushDelay = .milliseconds(200)
    var reads = 0
    bridge.voices = { reads += 1; return ([], nil) }
    for _ in 0..<20 {
      bridge.start()
      _ = await bridge.handle(.open(target))
      _ = await bridge.handle(.close(target))
    }
    var pushes: [WatchSnapshot] = []
    bridge.onPush = { if case let .snapshot(value) = $0 { pushes.append(value) } }
    reads = 0
    for i in 0..<100 {
      model.recentThreads = [ThreadSummary(ref: ThreadRef(environmentId: "home", threadId: "row-\(i)"),
        title: "latest", activity: .needsYou, updatedAt: Date(), machineLabel: "Mac", machineOnline: true)]
    }
    await wait { !pushes.isEmpty }
    #expect(reads == 1)
    #expect(pushes.last?.needsYou.contains { $0.target.itemId == "row-99" } == true)
    model.recentThreads = []
    await wait { pushes.count > 1 }
    #expect(reads == 2)
    #expect(pushes.last?.needsYou.contains { $0.target.itemId == "row-99" } == false)
  }

  @Test func removalCancelsQueuedPushAndReinstallFollowsAgain() async throws {
    let (model, bridge, _) = await make()
    var reads = 0
    bridge.voices = { reads += 1; return ([], nil) }
    bridge.start()
    model.aideEnabled.toggle()
    bridge.stopFollowing()
    try await Task.sleep(for: .milliseconds(20))
    #expect(reads == 1)
    bridge.start()
    model.aideEnabled.toggle()
    await wait { reads >= 3 }
    #expect(reads == 3)
  }

  @Test func subMinuteActivityDoesNotResendAnUnchangedRow() async {
    let (model, bridge, _) = await make()
    let base = Date(timeIntervalSince1970: 1_800_000_059)
    var row = ThreadSummary(ref: ThreadRef(environmentId: "home", threadId: "tick"), title: "row",
                            activity: .idle, updatedAt: base, machineLabel: "Mac", machineOnline: true)
    model.threadsByProject = [:]
    var sent = 0
    bridge.onPush = { if case .snapshot = $0 { sent += 1 } }
    row.activityAt = base
    model.recentThreads = [row]
    _ = bridge.snapshotForDelivery()
    for second in 0..<60 {
      row.activityAt = base.addingTimeInterval(Double(second))
      model.recentThreads = [row]
      bridge.pushChanges()
    }
    #expect(sent == 0)
    row.activityAt = base.addingTimeInterval(60)
    model.recentThreads = [row]
    bridge.pushChanges()
    #expect(sent == 1)
    row.activity = .needsYou
    model.recentThreads = [row]
    bridge.pushChanges()
    #expect(sent == 2)
  }

  @Test func snapshotListsCoordinatorsAndThreads() async {
    let (model, bridge, _) = await make()
    let snapshot = bridge.snapshot()
    #expect(snapshot.machinesTotal == model.machines.count)
    #expect(snapshot.machinesOnline > 0)
    #expect(snapshot.coordinators.first?.title == "Persi")
    #expect(snapshot.coordinators.first?.target.kind == .aide)
    #expect(snapshot.coordinators.count > 1)
    #expect(!snapshot.needsYou.isEmpty)
    #expect(snapshot.needsYou.allSatisfy { $0.needsYou })
    // A thread is in one list, never both.
    #expect(Set(snapshot.needsYou.map(\.id)).isDisjoint(with: snapshot.recent.map(\.id)))
    #expect(snapshot.needsYou.count <= WatchLimits.listRows && snapshot.recent.count <= WatchLimits.listRows)
    #expect(snapshot.emptyReason == nil)
  }

  @Test func unavailableRowsDoNotAskForAttentionOnWatch() async {
    let (model, bridge, _) = await make()
    func row(_ id: String, online: Bool) -> ThreadSummary {
      ThreadSummary(ref: ThreadRef(environmentId: "home", threadId: id), title: id,
                    activity: .needsYou, updatedAt: Date(), machineLabel: "Mac", machineOnline: online)
    }
    var unknown = row("unknown", online: true)
    unknown.placement = ThreadPlacement(owner: "Mac", unknown: .init(machine: "Mac", lastSeenAt: Date()))
    model.recentThreads = [row("offline", online: false), unknown, row("live", online: true)]
    model.threadsByProject = [:]
    let snapshot = bridge.snapshot()
    #expect(snapshot.needsYou.map(\.target.itemId) == ["live"])
    #expect(snapshot.recent.allSatisfy { !$0.needsYou })
  }

  @Test func oneCurrentRowPerThreadAndSearchBeyondTheHomeLimit() async throws {
    let (model, bridge, _) = await make()
    let now = Date()
    func row(_ id: String, _ machine: String, _ age: Double) -> ThreadSummary {
      ThreadSummary(ref: ThreadRef(environmentId: machine, threadId: id), title: "ElevenLabs CLI",
                    activity: .idle, updatedAt: now.addingTimeInterval(-age), machineLabel: machine, machineOnline: true)
    }
    var stale = row("cli", "old", 500)
    stale.waitsOnUser = true
    let fresh = row("cli", "new", 100)
    let separate = row("another", "new", 110)
    let filler = (0..<WatchLimits.listRows).map { i in
      var thread = row("filler-\(i)", "new", Double(i))
      thread.title = "Recent thread"
      return thread
    }
    model.recentThreads = [stale, stale] + filler
    model.threadsByProject = [ProjectRef(environmentId: "new", projectId: "p"): [fresh, separate]]
    let snapshot = bridge.snapshot()
    #expect(snapshot.needsYou.isEmpty)
    #expect(snapshot.recent.count == WatchLimits.listRows)
    let found = await bridge.handle(.findThreads("elevenlabs"))
    #expect(found.matches?.map(\.target.itemId) == ["cli", "another"])
    #expect(found.matches?.first?.target.environmentId == "new")
  }

  /// Persi's live voice (1705 AC-05): listed from the iPhone, changed from the watch.
  @Test func theWatchListsAndChoosesTheLiveVoice() async {
    let (_, bridge, _) = await make()
    #expect(bridge.snapshot().voices == nil, "No voices before the app wires them")
    #expect(await bridge.handle(.chooseVoice("gpt:cedar")).ok == false)

    let choices = [
      WatchVoice(id: "elevenlabs:sarah", name: "Sarah", provider: "ElevenLabs", detail: "American, female"),
      WatchVoice(id: "gpt:marin", name: "Marin", provider: "GPT-Live"),
    ]
    var chosen: String? = "gpt:marin"
    bridge.voices = { (choices, chosen) }
    bridge.chooseVoice = { chosen = $0 }

    #expect(bridge.snapshot().voices == choices)
    #expect(bridge.snapshot().voiceId == "gpt:marin")
    let picked = await bridge.handle(.chooseVoice("elevenlabs:sarah"))
    #expect(picked.ok)
    #expect(chosen == "elevenlabs:sarah")
    #expect(picked.snapshot?.voiceId == "elevenlabs:sarah")
    // A voice the computer no longer offers is refused and changes nothing.
    let gone = await bridge.handle(.chooseVoice("elevenlabs:gone"))
    #expect(!gone.ok)
    #expect(chosen == "elevenlabs:sarah")
    // Nil goes back to the computer's default.
    #expect(await bridge.handle(.chooseVoice(nil)).ok)
    #expect(chosen == nil)
  }

  @Test func aSnapshotAsksTheComputerForVoicesAndPushesNewOnes() async {
    let (_, bridge, _) = await make()
    var choices: [WatchVoice] = []
    bridge.voices = { (choices, nil) }
    bridge.refreshVoices = { choices = [WatchVoice(id: "gpt:cedar", name: "Cedar", provider: "GPT-Live")] }
    var pushed: [WatchSnapshot] = []
    bridge.onPush = { if case let .snapshot(snapshot) = $0 { pushed.append(snapshot) } }
    _ = await bridge.handle(.snapshot)
    await wait { pushed.contains { $0.voices?.first?.id == "gpt:cedar" } }
    #expect(pushed.contains { $0.voices?.first?.id == "gpt:cedar" })
    bridge.pushChanges()
    #expect(pushed.count == 1)
  }

  @Test func emptyPhoneSaysToAddAComputer() async {
    let (_, bridge, _) = await make(.empty)
    #expect(bridge.snapshot().emptyReason == "Add a computer in Persi on your iPhone.")
  }

  @Test func unknownTargetsAreRefused() async {
    let (_, bridge, _) = await make()
    let ghost = WatchTarget(kind: .thread, environmentId: "nope", itemId: "nope")
    for command in [WatchCommand.open(ghost), .say(text: "hi", to: ghost, spoken: false), .answer(requestId: "r", decision: "approve", in: ghost)] {
      let reply = await bridge.handle(command)
      #expect(!reply.ok)
      #expect(reply.message == WatchBridge.goneMessage)
    }
    let ghostProject = WatchTarget(kind: .project, environmentId: "nope", itemId: "nope")
    #expect(await bridge.handle(.open(ghostProject)).ok == false)
  }

  @Test func sayingSomethingBringsAReply() async {
    let (model, bridge, engine) = await make()
    let percy = bridge.snapshot().coordinators[0].target
    var pushed: [WatchConversation] = []
    bridge.onPush = { if case let .conversation(chat) = $0 { pushed.append(chat) } }
    bridge.start()

    let opened = await bridge.handle(.open(percy))
    #expect(opened.ok)
    let before = opened.conversation?.replyId

    let said = await bridge.handle(.say(text: "  What is running?  ", to: percy, spoken: true))
    #expect(said.ok)
    // The words reach the assistant trimmed and alone; that they were said
    // aloud on the watch goes beside them (1886).
    let sent = model.session(for: .aide(ProjectRef(environmentId: percy.environmentId, projectId: percy.itemId))).rows.compactMap { row -> String? in
      if case let .user(text, _, _) = row.kind { return text } else { return nil }
    }.last
    #expect(sent == "What is running?")
    #expect(engine.spokenSends.last == SpokenOrigin(surface: "watch", locale: "en", reply: .short))
    await wait { bridge.conversation().map { !$0.isRunning && $0.replyId != before } ?? false }
    let chat = bridge.conversation()
    #expect(chat?.replyId != before)
    #expect(chat?.reply?.isEmpty == false)
    #expect(chat?.reply?.contains("**") == false)
    await wait { pushed.last?.replyId == chat?.replyId && pushed.last?.isRunning == false }
    #expect(pushed.contains { $0.isRunning })
    #expect(pushed.last?.reply == chat?.reply)
    // The text streams to the phone in pieces; the watch gets it once, whole.
    #expect(Set(pushed.filter(\.isRunning).map(\.reply)).count <= 1)
    // Everything else that changes during a run still goes out.
    let running = WatchConversation(target: percy, title: "Persi", isRunning: true, replyId: "a", reply: "Two")
    var next = running
    next.reply = "Two tests"
    #expect(WatchBridge.onlyStreams(next, after: running))
    var asks = next, fails = next, ends = next
    asks.approval = WatchApproval(requestId: "r", title: "Question", summary: "", details: "", choices: [])
    fails.problem = "Offline"
    ends.isRunning = false
    for news in [asks, fails, ends] { #expect(!WatchBridge.onlyStreams(news, after: running)) }
  }

  @Test func replyAudioRequiresTheCurrentUnlockedReplyAndFitsInMessages() async throws {
    let (model, bridge, _) = await make()
    let utterance = UUID().uuidString
    let target = bridge.snapshot().coordinators[0].target
    let before = await bridge.handle(.open(target)).conversation?.replyId
    _ = await bridge.handle(.say(text: "What's running?", to: target, spoken: true, id: utterance))
    await wait { bridge.conversation().map { !$0.isRunning && $0.replyId != before } ?? false }
    let chat = try #require(bridge.conversation())
    let id = try #require(chat.replyId)
    let reply = try #require(chat.reply)
    // The fixture assigns random timeline IDs. Supply the two runs' originating
    // message IDs as a live projection would, including the coordinator prefix.
    bridge.replyUserMessage = { _, replyId in
      replyId == id ? "coordinator-send:\(target.itemId):utterance-\(utterance.lowercased())" : "desktop-message"
    }
    #expect(bridge.conversation()?.replyUtteranceId == utterance)
    let mp3 = Data(repeating: 17, count: WatchReplyAudioRequest.chunkBytes + 75)
    var calls = 0
    bridge.synthesizeReply = { machine, text in
      calls += 1
      #expect(machine == target.environmentId)
      #expect(text == SpokenText.forListening(reply))
      return mp3
    }
    var request = WatchReplyAudioRequest(target: target, replyId: id, utteranceId: utterance, question: nil)
    #expect(await bridge.replyAudio(request, unlocked: { false }).isEmpty)
    #expect(await bridge.replyAudio(.init(target: target, replyId: "stale", utteranceId: utterance, question: nil), unlocked: { true }).isEmpty)
    #expect(calls == 0)
    let first = await bridge.replyAudio(request, unlocked: { true })
    #expect(first.first == 0)
    #expect(first.count == WatchReplyAudioRequest.chunkBytes + 1)
    request.offset = WatchReplyAudioRequest.chunkBytes
    #expect(await bridge.replyAudio(request, unlocked: { false }).isEmpty)
    let last = await bridge.replyAudio(request, unlocked: { true })
    #expect(last.first == 1)
    #expect(first.dropFirst() + last.dropFirst() == mp3)
    #expect(calls == 1)
    #expect(await bridge.replyAudio(request, unlocked: { true }).isEmpty)

    let session = model.session(for: try #require(bridge.chatTarget(target)))
    session.rows += [TranscriptRow(id: "desktop-user", kind: .user(text: "Private desktop question")),
                     TranscriptRow(id: "desktop-answer", kind: .assistant(markdown: "Private desktop answer", streaming: false))]
    #expect(bridge.conversation()?.replyUtteranceId == nil)
    let unrelated = WatchReplyAudioRequest(target: target, replyId: "desktop-answer", utteranceId: utterance, question: nil)
    #expect(await bridge.replyAudio(unrelated, unlocked: { true }).isEmpty)
    #expect(calls == 1)
  }

  @Test func emptyWordsAreRefused() async {
    let (_, bridge, _) = await make()
    let percy = bridge.snapshot().coordinators[0].target
    let reply = await bridge.handle(.say(text: "   ", to: percy, spoken: true))
    #expect(!reply.ok)
  }

  @Test func anApprovalIsShownAndAnswered() async throws {
    let (_, bridge, _) = await make()
    let waiting = try #require(bridge.snapshot().needsYou.first)
    let opened = await bridge.handle(.open(waiting.target))
    await wait { bridge.conversation()?.isLoaded == true }
    let approval = try #require(bridge.conversation()?.approval ?? opened.conversation?.approval)
    #expect(!approval.summary.isEmpty)
    #expect(approval.details.contains(approval.summary))
    #expect(approval.title.contains("pproval"))
    #expect(approval.choices.map(\.decision) == ["approve", "deny"])

    // A choice that is not on offer, and a request that is not waiting, are refused.
    #expect(await bridge.handle(.answer(requestId: approval.requestId, decision: "approveAlways", in: waiting.target)).ok == false)
    #expect(await bridge.handle(.answer(requestId: "other", decision: "approve", in: waiting.target)).ok == false)
    #expect(await bridge.handle(.answer(requestId: approval.requestId, decision: "bogus", in: waiting.target)).ok == false)
    #expect(bridge.conversation()?.approval != nil)

    let answered = await bridge.handle(.answer(requestId: approval.requestId, decision: "approve", in: waiting.target))
    #expect(answered.ok)
    #expect(bridge.conversation()?.approval == nil)
    // Answering twice is refused.
    #expect(await bridge.handle(.answer(requestId: approval.requestId, decision: "approve", in: waiting.target)).ok == false)
  }

  @Test func closingStopsFollowingTheChat() async throws {
    let (_, bridge, _) = await make()
    let percy = bridge.snapshot().coordinators[0].target
    _ = await bridge.handle(.open(percy))
    #expect(bridge.conversation() != nil)
    // Closing another chat leaves this one open.
    _ = await bridge.handle(.close(WatchTarget(kind: .thread, environmentId: "x", itemId: "y")))
    #expect(bridge.conversation() != nil)
    _ = await bridge.handle(.close(percy))
    #expect(bridge.conversation() == nil)
  }

  @Test func payloadsStaySmall() async {
    let (_, bridge, _) = await make(.long)
    let snapshot = WatchCoding.encode(WatchPush.snapshot(bridge.snapshot()))
    #expect(snapshot.count < 30_000)
    if let thread = bridge.snapshot().recent.first {
      _ = await bridge.handle(.open(thread.target))
      await wait { bridge.conversation()?.isLoaded == true }
      if let chat = bridge.conversation() {
        #expect(WatchCoding.encode(WatchPush.conversation(chat)).count < 30_000)
      }
    }
  }

  @Test func theSameUtteranceDeliveredTwiceRunsOnce() async throws {
    let (model, bridge, _) = await make()
    let percy = try #require(bridge.snapshot().coordinators.first).target
    _ = await bridge.handle(.open(percy))
    let session = model.session(for: try #require(bridge.chatTarget(percy)))
    let before = session.rows.count
    let first = await bridge.handle(.say(text: "Count once", to: percy, spoken: false, id: "utterance-1"))
    let afterFirst = session.rows.count
    let again = await bridge.handle(.say(text: "Count once", to: percy, spoken: false, id: "utterance-1"))
    #expect(first.ok && again.ok)
    #expect(afterFirst > before)
    #expect(session.rows.filter { if case let .user(text, _, _) = $0.kind { text.contains("Count once") } else { false } }.count == 1)
  }

  @Test func aChatThePhoneStoppedOfferingIsDroppedAndTheWatchIsTold() async throws {
    let (model, bridge, _) = await make()
    let percy = try #require(bridge.snapshot().coordinators.first { $0.target.kind == .aide }).target
    _ = await bridge.handle(.open(percy))
    #expect(bridge.conversation() != nil)
    var pushes: [WatchPush] = []
    bridge.onPush = { pushes.append($0) }
    model.aideEnabled = false
    #expect(bridge.conversation() == nil)
    let reply = await bridge.handle(.snapshot)
    #expect(reply.conversation == nil)
    #expect(pushes.contains(.closed(percy)))
    #expect(reply.snapshot?.coordinators.contains { $0.target == percy } == false)
  }

  @Test func aCardWithNoChoicesOnTheWatchCannotBeAnsweredFromIt() async throws {
    let (_, bridge, _) = await make()
    for thread in bridge.snapshot().needsYou {
      _ = await bridge.handle(.open(thread.target))
      guard let approval = bridge.conversation()?.approval, approval.choices.isEmpty else { continue }
      let forged = await bridge.handle(.answer(requestId: approval.requestId, decision: "approve", in: thread.target))
      #expect(!forged.ok)
    }
  }

  @Test func aRecordingGoesToTheRecognizerWithThePersonsOwnNames() async throws {
    let (_, bridge, _) = await make()
    let none = await bridge.handle(.transcribe(audio: Data([1, 2, 3]), language: "ru-RU"))
    #expect(!none.ok && none.message == WatchBridge.noListeningMessage)
    var got: (Data, String?, [String])?
    bridge.transcriber = { audio, language, hints in
      got = (audio, language, hints)
      return WatchReply(ok: true, heard: "what is running")
    }
    let reply = await bridge.handle(.transcribe(audio: Data([1, 2, 3]), language: "ru-RU"))
    #expect(reply.ok && reply.heard == "what is running")
    #expect(got?.1 == "ru-RU")
    #expect(got?.2.contains("SpecWeave") == true && got?.2.contains("Persi") == true)
    let tooLong = await bridge.handle(.transcribe(audio: Data(count: WatchLimits.audioBytes + 1), language: nil))
    #expect(!tooLong.ok)
    let empty = await bridge.handle(.transcribe(audio: Data(), language: nil))
    #expect(!empty.ok)
  }

  @Test func wordsSaidAgainAfterALostAnswerRunOnceOnTheMachine() async throws {
    let (model, bridge, engine) = await make()
    let percy = try #require(bridge.snapshot().coordinators.first).target
    _ = await bridge.handle(.open(percy))
    let session = model.session(for: try #require(bridge.chatTarget(percy)))
    engine.losesSendAnswers = true
    let first = await bridge.handle(.say(text: "Count once more", to: percy, spoken: false, id: "utterance-lost"))
    // The machine took it and its answer was lost: refused, and marked unsure.
    #expect(!first.ok && first.unsure == true)
    engine.losesSendAnswers = false
    let again = await bridge.handle(.say(text: "Count once more", to: percy, spoken: false, id: "utterance-lost"))
    #expect(again.ok)
    #expect(session.rows.filter { if case let .user(text, _, _) = $0.kind { text.contains("Count once more") } else { false } }.count == 1)
  }

  @Test func theUtteranceIdBecomesTheMachinesCommandAndMessageIds() {
    let id = "5B0E6B0C-0F5B-4C60-9C6B-0B3B0E9B7A11"
    let ids = LiveEngine.sendIds(utterance: id)
    #expect(ids == LiveEngine.sendIds(utterance: id))
    #expect(ids.message == id.lowercased() && ids.command.hasSuffix(id.lowercased()))
    #expect(LiveEngine.sendIds(utterance: nil).command != LiveEngine.sendIds(utterance: nil).command)
  }

  /// Opens a thread and puts one waiting request in it.
  func card(kind: String?, prompt: String = "git push origin HEAD", options: [ApprovalChoice]) async throws -> (WatchBridge, WatchTarget, WatchApproval) {
    let (model, bridge, _) = await make()
    let thread = try #require(bridge.snapshot().recent.first).target
    _ = await bridge.handle(.open(thread))
    await wait { bridge.conversation()?.isLoaded == true }
    let session = model.session(for: try #require(bridge.chatTarget(thread)))
    session.rows.append(TranscriptRow(id: "card", kind: .approval(requestId: "req-card", prompt: prompt, resolved: false, kind: kind, options: options)))
    return (bridge, thread, try #require(bridge.conversation()?.approval))
  }

  static let twoChoices = [ApprovalChoice(decision: .approve, label: "Approve"), ApprovalChoice(decision: .deny, label: "Deny")]

  @Test func aCommandWithListedChoicesIsAnsweredOnTheWatch() async throws {
    let (_, _, approval) = try await card(kind: "command", options: Self.twoChoices)
    #expect(approval.choices.map(\.decision) == ["approve", "deny"])
  }

  @Test func aRequestWithNoKnownChoiceIsAnsweredOnTheIPhone() async throws {
    let (bridge, thread, approval) = try await card(kind: "command", options: [])
    #expect(approval.choices.isEmpty)
    #expect(await bridge.handle(.answer(requestId: "req-card", decision: "approve", in: thread)).ok == false)
    #expect(await bridge.handle(.answer(requestId: "req-card", decision: "deny", in: thread)).ok == false)
  }

  @Test func aRequestTooLongToReadOnTheWatchIsAnsweredOnTheIPhone() async throws {
    let long = "echo start\n" + String(repeating: "x", count: WatchLimits.details) + "\nrm -rf build"
    let (bridge, thread, approval) = try await card(kind: "command", prompt: long, options: Self.twoChoices)
    #expect(approval.choices.isEmpty)
    #expect(await bridge.handle(.answer(requestId: "req-card", decision: "approve", in: thread)).ok == false)
  }

  @Test func aFormOnlyAPersonFillsCannotBeDeclinedFromTheWatch() async throws {
    let choices = [ApprovalChoice(decision: .deny, label: "Decline"), ApprovalChoice(decision: .cancel, label: "Cancel")]
    let (bridge, thread, approval) = try await card(kind: "mcp-elicitation", prompt: "Mail is asking for input.", options: choices)
    #expect(approval.choices.isEmpty)
    #expect(await bridge.handle(.answer(requestId: "req-card", decision: "deny", in: thread)).ok == false)
    #expect(await bridge.handle(.answer(requestId: "req-card", decision: "cancel", in: thread)).ok == false)
  }
}

/// 1886: what a spoken send carries, for a machine that knows it and for one that does not.
@Suite struct SpokenSendTests {
  @Test func theOriginAndTheWrittenNoteFollowTheWords() {
    let watch = SpokenSend.watch("Is it green?")
    #expect(watch.origin == SpokenOrigin(surface: "watch", locale: "en", reply: .short))
    #expect(watch.written("Is it green?") == "Is it green?\n\n" + SpokenText.listeningNote)
    let phone = SpokenSend.phone("что сейчас работает")
    #expect(phone.origin == SpokenOrigin(surface: "phone", locale: "ru", reply: .short))
    #expect(phone.note == PhoneVoiceNote.russian)
    // Asked for the full answer: nothing that keeps it short.
    let more = SpokenSend.phone("Tell me more")
    #expect(more.origin.reply == .full)
    #expect(more.written("Tell me more") == "Tell me more")
    // Each written note is the exact text the machine strips (`spokenTurnNote.ts`).
    #expect(SpokenText.withoutListeningNote(phone.written("Что нового?")) == "Что нового?")
    #expect(SpokenText.withoutListeningNote(watch.written("Is it green?")) == "Is it green?")
  }

  @Test func onlyAMachineReportingTheCapabilityGetsTheWordsAlone() {
    #expect(SpokenSend.understood(by: EnvironmentCapabilities(["spokenCoordinatorSend": .bool(true)])))
    #expect(!SpokenSend.understood(by: EnvironmentCapabilities()))
    #expect(!SpokenSend.understood(by: nil))
  }
}
