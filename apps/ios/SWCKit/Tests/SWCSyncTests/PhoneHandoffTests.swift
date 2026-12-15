import Foundation
import Testing
import SWCWire
import SWCTransport
@testable import SWCSync

@MainActor @Suite struct PhoneHandoffTests {
  let base = LiveEngineTests()
  let ref = ThreadRef(environmentId: "env-1", threadId: "thr_1")
  let destination = HandoffDestination(id: "env-2", name: "Minis", usesReplica: false)

  func addDestination(_ h: LiveEngineTests.Harness) async throws -> FakeMachine {
    let source = try #require(h.engine.machines["env-1"])
    let machine = FakeMachine()
    let socket = RpcSocket(connection: ScriptedConnection(responder: machine.respond))
    await socket.start()
    let entry = MachineEntry(record: MachineRecord(environmentId: "env-2", label: "Minis", routes: []), connection: source.connection)
    entry.socket = socket
    entry.status = .init(state: .connected)
    entry.permissions = ["orchestration:read", "orchestration:operate"]
    h.engine.machines["env-2"] = entry
    return machine
  }

  @Test func preflightFailureNeverMoves() async throws {
    let h = try await base.harness()
    defer { h.engine.setActive(false) }
    #expect(await base.loaded(h))
    _ = try await addDestination(h)
    h.machine.answer("handoffMode.preflight", with: #"[{"threadId":"thr_1","ok":false,"failures":[{"message":"Minis: missing project grant"}],"resume":false}]"#)
    let check = try await h.engine.checkHandoff(ref, destination: destination)
    #expect(!check.allowed)
    #expect(check.messages == ["Minis: missing project grant"])
    await #expect(throws: (any Error).self) { try await h.engine.continueThread(ref, destination: destination) }
    #expect(h.machine.requests("handoffMode.handOff").isEmpty)
  }

  @Test func successfulMoveUsesExactContractAndReturnedThread() async throws {
    let h = try await base.harness()
    defer { h.engine.setActive(false) }
    #expect(await base.loaded(h))
    _ = try await addDestination(h)
    h.machine.answer("handoffMode.preflight", with: #"[{"threadId":"thr_1","ok":true,"failures":[],"resume":true}]"#)
    h.machine.answer("handoffMode.handOff", with: #"{"environmentId":"env-2","threadId":"continued"}"#)
    h.machine.answer("handoffMode.snapshot", with: #"{"threads":[{"threadId":"thr_1","continuedOn":{"environmentId":"env-2","threadId":"continued"}}],"incoming":[]}"#)
    let next = try await h.engine.continueThread(ref, destination: destination)
    #expect(next.threadId == "continued")
    #expect(h.machine.payloads("handoffMode.handOff") == [.object(["threadId": .string("thr_1"), "destinationEnvironmentId": .string("env-2")])])
    #expect(h.machine.requests("handoffMode.preflight").count == 1)
  }

  @Test func savedReplicaUsesDestinationAndPreservesLeaseRefusal() async throws {
    let h = try await base.harness()
    defer { h.engine.setActive(false) }
    #expect(await base.loaded(h))
    let remote = try await addDestination(h)
    h.engine.machines["env-1"]?.status = .init(state: .offline)
    remote.answer("handoffMode.snapshot", with: #"{"threads":[],"incoming":[{"sourceEnvironmentId":"env-1","sourceThreadId":"thr_1","continuedThreadId":null}]}"#)
    remote.fail("handoffMode.continueHere", with: #"{"_tag":"HandoffModeError","code":"busy","message":"Source lease is still fresh."}"#)
    let offline = ref
    let options = try await h.engine.handoffOptions(for: offline)
    #expect(options.destinations.map(\.id) == ["env-2"])
    #expect(options.destinations.first?.usesReplica == true)
    let target = HandoffDestination(id: "env-2", name: "Minis", usesReplica: true)
    do {
      _ = try await h.engine.continueThread(offline, destination: target)
      Issue.record("A fresh source lease must prevent continuation")
    } catch { #expect(error.localizedDescription.contains("Source lease is still fresh.")) }
    #expect(remote.payloads("handoffMode.continueHere") == [.object(["sourceEnvironmentId": .string("env-1"), "sourceThreadId": .string("thr_1")])])
    #expect(h.machine.requests("handoffMode.handOff").isEmpty)
    #expect(remote.requests("handoffMode.continueHere").count == 1)
  }

  @Test func fencedCopyBlocksComposerAndDispatch() async throws {
    let h = try await base.harness()
    defer { h.engine.setActive(false) }
    #expect(await base.loaded(h))
    let entry = try #require(h.engine.machines[ref.environmentId])
    entry.snapshot?.threads[0].executionState = .fenced
    let session = h.model.session(for: .thread(ref))
    h.engine.open(session)
    #expect(session.sendBlockedReason?.contains("not confirmed") == true)
    await #expect(throws: (any Error).self) { try await h.engine.send("do not send", to: .thread(ref)) }
    #expect(h.machine.payloads("orchestration.dispatchCommand").allSatisfy { $0["type"] != .string("message.dispatch") })
  }

  @Test func openingHandoffOnlyReadsSnapshot() async throws {
    let h = try await base.harness()
    defer { h.engine.setActive(false) }
    #expect(await base.loaded(h))
    h.machine.answer("handoffMode.snapshot", with: #"{"threads":[{"threadId":"thr_1","badge":"ready"}],"incoming":[]}"#)
    let options = try await h.engine.handoffOptions(for: ref)
    #expect(options.badge == "ready")
    #expect(h.machine.requests("handoffMode.preflight").isEmpty)
    #expect(h.machine.requests("handoffMode.handOff").isEmpty)
    #expect(h.machine.requests("handoffMode.continueHere").isEmpty)
  }
  @Test func unlinkedAndOfflineMachinesExplainUnavailableChoices() async throws {
    let h = try await base.harness()
    defer { h.engine.setActive(false) }
    #expect(await base.loaded(h))
    _ = try await addDestination(h)
    h.machine.answer("handoffMode.snapshot", with: #"{"threads":[],"incoming":[]}"#)
    let unlinked = try await h.engine.handoffOptions(for: ref)
    #expect(unlinked.destinations.isEmpty)
    #expect(unlinked.notices.contains { $0.contains("not linked") })
    h.engine.machines["env-2"]?.status = .init(state: .offline)
    let offline = try await h.engine.handoffOptions(for: ref)
    #expect(offline.notices.contains { $0.contains("offline or unreachable") })
    #expect(h.machine.requests("handoffMode.preflight").isEmpty)
  }

  @Test func completedTurnPreflightSaysMoveWithoutRestart() async throws {
    let h = try await base.harness()
    defer { h.engine.setActive(false) }
    #expect(await base.loaded(h))
    _ = try await addDestination(h)
    h.machine.answer("handoffMode.preflight", with: #"[{"threadId":"thr_1","ok":true,"failures":[],"resume":false}]"#)
    let check = try await h.engine.checkHandoff(ref, destination: destination)
    #expect(check.allowed)
    #expect(check.messages.first?.contains("without starting a new turn") == true)
  }

  @Test func fixtureContinuationExistsAndSourceCannotSend() async throws {
    let engine = FixtureEngine(scenario: .fleet)
    engine.latency = .zero
    let model = AppModel(engine: engine)
    engine.start(model: model)
    let source = ThreadRef(environmentId: "env-m4", threadId: "f-phone")
    let session = model.session(for: .thread(source))
    engine.open(session)
    let sourceRows = session.rows.count
    let target = try #require(try await engine.handoffOptions(for: source).destinations.first)
    let next = try await engine.continueThread(source, destination: target)
    #expect(next.threadId != source.threadId)
    #expect(model.thread(next)?.machineLabel == "Minis")
    let continued = model.session(for: .thread(next))
    engine.open(continued)
    #expect(continued.rows.count == sourceRows + 1)
    #expect(continued.machineLabel == "Minis")
    #expect(continued.rows.allSatisfy { if case .approval = $0.kind { return false }; return true })
    #expect(session.sendBlockedReason?.contains("handed off") == true)
    await #expect(throws: (any Error).self) { try await engine.send("must not run", to: .thread(source)) }
    #expect(try await engine.continueThread(source, destination: target) == next)
  }

  @Test func unreachableMoveRemainsInDoubtAndRefreshNeverRetries() async throws {
    let h = try await base.harness()
    defer { h.engine.setActive(false) }
    #expect(await base.loaded(h))
    _ = try await addDestination(h)
    h.machine.answer("handoffMode.preflight", with: #"[{"threadId":"thr_1","ok":true,"failures":[],"resume":false}]"#)
    h.machine.fail("handoffMode.handOff", with: #"{"_tag":"HandoffModeError","code":"unreachable","message":"Minis did not answer…"}"#)
    do {
      _ = try await h.engine.continueThread(ref, destination: destination)
      Issue.record("An unreachable transfer must not report completion")
    } catch {
      #expect(error is HandoffUncertain)
      #expect(error.localizedDescription.contains("Minis did not answer…"))
    }
    h.machine.answer("handoffMode.snapshot", with: #"{"threads":[{"threadId":"thr_1","badge":"handing-off","lastError":"Minis did not answer…"}],"incoming":[]}"#)
    let status = try await h.engine.handoffOptions(for: ref)
    #expect(status.badge == "handing-off")
    #expect(status.destinations.isEmpty)
    #expect(status.notices.contains("Minis did not answer…"))
    h.engine.machines["env-1"]?.status = .init(state: .offline)
    let reopened = try await h.engine.handoffOptions(for: ref)
    #expect(reopened.destinations.isEmpty)
    await #expect(throws: HandoffUncertain.self) { try await h.engine.continueThread(ref, destination: destination) }
    #expect(h.machine.requests("handoffMode.handOff").count == 1)
  }

  @Test func returnedDestinationWithoutSourceConfirmationIsNotSuccess() async throws {
    let h = try await base.harness()
    defer { h.engine.setActive(false) }
    #expect(await base.loaded(h))
    _ = try await addDestination(h)
    h.machine.answer("handoffMode.preflight", with: #"[{"threadId":"thr_1","ok":true,"failures":[],"resume":false}]"#)
    h.machine.answer("handoffMode.handOff", with: #"{"environmentId":"env-2","threadId":"continued"}"#)
    h.machine.answer("handoffMode.snapshot", with: #"{"threads":[{"threadId":"thr_1","badge":"handing-off"}],"incoming":[]}"#)
    await #expect(throws: HandoffUncertain.self) { try await h.engine.continueThread(ref, destination: destination) }
    #expect(h.machine.requests("handoffMode.handOff").count == 1)
  }

  @Test func uncertaintySurvivesJournalRecreation() throws {
    let suite = "handoff-test-" + UUID().uuidString
    let defaults = try #require(UserDefaults(suiteName: suite))
    defer { defaults.removePersistentDomain(forName: suite) }
    let first = HandoffJournal(defaults: defaults)
    first[ref] = "Minis did not answer…"
    let reopened = HandoffJournal(defaults: defaults)
    #expect(reopened[ref] == "Minis did not answer…")
    reopened[ref] = nil
    #expect(HandoffJournal(defaults: defaults)[ref] == nil)
  }

}

extension PhoneHandoffTests {
  @Test func personalMainAndTopicStartIdleAndKeepSource() async throws {
    let engine = FixtureEngine(scenario: .onePercy)
    let model = AppModel(engine: engine)
    let main = try #require(model.aide?.ref)
    let laptop = ProjectRef(environmentId: FixtureOnePercy.laptop, projectId: "percy")
    let topic = ThreadRef(environmentId: FixtureOnePercy.laptop, threadId: "t-flights")
    for (target, destination) in [(ChatTarget.aide(main), laptop), (.thread(topic), main)] {
      let source = model.session(for: target)
      engine.open(source)
      let saved = source.rows
      let count = model.threads(in: main).count
      #expect(model.personalDestinations(for: target).map(\.ref) == [destination])
      let preview = try await model.previewPersonalConversation(target, to: destination)
      #expect(preview.messageCount == saved.count)
      #expect(model.threads(in: main).count == count)
      let receipt = try await model.continuePersonalConversation(target, to: destination, preview: preview)
      #expect(!receipt.reused)
      let next = receipt.ref
      #expect(next.environmentId == destination.environmentId)
      #expect(model.thread(next)?.projectRef == destination)
      #expect(model.threads(in: main).count == count + 1)
      let opened = model.session(for: .thread(next))
      engine.open(opened)
      #expect(opened.rows.map(\.kind) == saved.map(\.kind))
      #expect(opened.queuedCount == 0 && !opened.isRunning)
      #expect(opened.sendBlockedReason == nil)
      #expect(model.aide?.ref == main)
      #expect(source.sendBlockedReason == nil && source.rows == saved)
      engine.close(opened)
      engine.close(source)
    }
  }

  @Test func personalReplayOpensExistingTopicWithoutSeedingDraftAgain() async throws {
    let engine = FixtureEngine(scenario: .onePercy)
    let model = AppModel(engine: engine)
    let target = ChatTarget.aide(try #require(model.aide?.ref))
    let peer = try #require(model.personalDestinations(for: target).first?.ref)
    let route = try model.personalRoute(for: target, to: peer)
    let preview = try await model.previewPersonalConversation(target, to: peer)
    let id = try model.personalRequests.begin(preview.plan)
    let first = try await engine.sendPersonalContinuation(route, preview: preview, requestId: id)
    let count = model.threads(in: peer).count
    let replay = try await model.continuePersonalConversation(target, to: peer, preview: preview)
    #expect(!first.reused && replay.reused && replay.ref == first.ref)
    #expect(model.threads(in: peer).count == count)
  }

  @Test func personalContinuationNeedsOnlineLinkedSeats() async throws {
    let model = AppModel(engine: FixtureEngine(scenario: .onePercyAway))
    let target = ChatTarget.aide(try #require(model.aide?.ref))
    let peers = model.personalDestinations(for: target)
    let peer = try #require(peers.first)
    #expect(peers.count == 1 && !peer.machineOnline)
    await #expect(throws: SyncError.self) { try await model.previewPersonalConversation(target, to: peer.ref) }
    let other = ProjectRef(environmentId: FixtureOnePercy.desktop, projectId: "assistant")
    await #expect(throws: SyncError.self) { try await model.previewPersonalConversation(target, to: other) }
  }

  @Test func personalDraftKeepsItsPhotosAndNeverReplacesEdits() throws {
    let image = OutgoingImage(id: "original", name: "photo.jpg", data: Data([1, 2]), preview: Data([1]))
    let saved = try PersonalConversationDraft(text: " Unsent\n", photos: [image], preparingPhotos: false)
    let empty = try PersonalConversationDraft(text: "", photos: [], preparingPhotos: false)
    let edited = try PersonalConversationDraft(text: "Later", photos: [], preparingPhotos: false)
    let copy = try saved.copyIfUnchanged(current: saved, destination: empty)
    #expect(copy.text == saved.text && copy.photos.first?.data == image.data)
    #expect(copy.photos.first?.id != image.id && saved.photos == [image])
    #expect(throws: SyncError.self) { try saved.copyIfUnchanged(current: edited, destination: empty) }
    #expect(throws: SyncError.self) { try saved.copyIfUnchanged(current: saved, destination: edited) }
    #expect(throws: SyncError.self) { try PersonalConversationDraft(text: "", photos: [], preparingPhotos: true) }
    for path in ["file:///local", "~/Documents/plan", "/Users/owner/budget", "C:\\Data\\file"] {
      #expect(throws: SyncError.self) { try PersonalConversationDraft(text: "See " + path, photos: [], preparingPhotos: false) }
    }
    _ = try PersonalConversationDraft(text: "https://example.org/Users/me", photos: [], preparingPhotos: false)
  }

  @Test func personalDraftRefusesLocalLinksAndHiddenReferences() throws {
    let references = [
      "![Trip](/var/tmp/itinerary.png)", "[route](<report/our trip.pdf>)",
      "![photo](booking.jpg)", "[map](..\\files\\route)", "[link](notes)",
      "![picture][tag]\n\n[tag]:\n  <trip.jpg>", "[map](%2e%2e%2Ftrip.jpg)",
      "See /etc/hosts", "Open /opt/reports/route", "See trip/photos/hotel.jpg",
      #"`\tmp\itinerary.png#map`"#, #"`\etc\hosts`"#, #"`\README`"#,
      #"See \tmp\itinerary.png#map"#, #"\etc\hosts"#, #"`\tmp/itinerary.png#map`"#,
      #"`photos\map.png#view`"#, #"`reports\README`"#, #"`reports\plan:12:5`"#,
      #"`photos\private\`"#, #"`reports\Makefile#diff`"#, "`/Dockerfile`", "`/tmp:12`",
      #"[map](photos\plan.png)"#, #"[map](..\images\plan)"#, #"`..\private\notes`"#,
      "`%5Cetc%5Chosts`", "`%255Ctmp%255Citinerary.png%23map`",
      "`&#x5C;etc&#92;hosts`", "`&bsol;tmp&bsol;itinerary.png#map`",
      "`reports%5Cplan.png%23view`", "`/etc/hosts`", "`/tmp/itinerary.png#map`",
      #"[`\etc\hosts`](https://example.org/media/Travel%20photos/file.jpg)"#,
      #"https://example.org/media/Travel%20photos/file.jpg and `\etc\hosts`"#,
      "~~/tmp/itinerary.png~~", "**/var/tmp/map.png**", "`report.pdf`",
      "```text\ntravel.png\n```", "See \\/var\\/tmp\\/trip.png",
      "50% done, see %252Fvar%252Ftmp%252Fphoto.png", "Open &#47;tmp&#x2f;day.png",
      "fi&#108;e&colon;photo", "fi\u{200b}le:///private/report", "`&sol;var&sol;tmp&sol;day.jpg`",
      "%5Bphoto%5D%28trip.png%29", "[map](https%3A%2F%2Fexample.org%2Froute.png)",
      "![image](http://localhost:8312/api/assets/12)", "[ref](http://%31%32%37.0.0.1/files)",
      "studio-context://v1/image/other", "<img src='trip.jpg'>", "attachment:old-photo",
    ]
    for reference in references {
      #expect(throws: SyncError.self) {
        try PersonalConversationDraft(text: reference, photos: [], preparingPhotos: false)
      }
    }
  }

  @Test func personalDraftPreservesRemoteLinksAndPastedPhotos() throws {
    let image = OutgoingImage(id: "pasted", name: "trip.jpg", data: Data([1, 2]), preview: Data([1]))
    let empty = try PersonalConversationDraft(text: "", photos: [], preparingPhotos: false)
    for text in [
      "How about 12/14/2026? A/B and 24/7, or use `/compact`.",
      #"Math `\alpha` and a newline `\n` are not paths."#,
      "![map](https://example.org/our%20hotel/day2.png) and https://example.org/Users/me",
      "[map](https://example.org/route?next=%2Fvar%2Ftmp%2Fphoto.png)",
      "https://example.org/media/Travel%20photos/file.jpg",
      "[photo](https://example.org/media/Travel%20photos/file.jpg)",
      "`https://example.org/media/Travel%20photos/file.jpg`",
      "[photo](https://example.org?path=Travel%20photos/file.jpg)",
      "`https://example.org#Travel%20photos/file.jpg`",
      "`https://example.org/?next=%5Cetc%5Chosts`",
      "![map](//cdn.example.org/images/image.png)", "See persi.dev/photos/route.png",
      "[Email](mailto:test@example.org) or [call](tel:123456789) or [above](#start)",
      "Pasted photo and 100% ordinary text", "",
    ] {
      let saved = try PersonalConversationDraft(text: text, photos: [image], preparingPhotos: false)
      let copy = try saved.copyIfUnchanged(current: saved, destination: empty)
      #expect(copy.text == text && copy.photos.first?.data == image.data)
      #expect(copy.photos.first?.id != image.id && saved.photos == [image])
    }
  }

  @Test func personalRetryUsesSameReceiptAcrossRestarts() throws {
    let suite = "personal-retry-" + UUID().uuidString
    let defaults = try #require(UserDefaults(suiteName: suite))
    defer { defaults.removePersistentDomain(forName: suite) }
    let plan = PersonalContinuationPlan(sourceEnvironmentId: "env-1", sourceProjectId: "per/si", threadId: "thr_1",
      targetEnvironmentId: "env-2", targetProjectId: "per/si", linkId: "percy-link", digest: String(repeating: "a", count: 64))
    let request = try PersonalContinuationRequests(defaults: defaults).begin(plan)
    let reopened = PersonalContinuationRequests(defaults: defaults)
    #expect(try reopened.begin(plan) == request)
    try reopened.finish(plan, requestId: request)
    #expect(try reopened.begin(plan) != request)
    // Generated with the server's JSON.stringify + SHA-256 algorithm, including slashes.
    let expected = try plan.expectedThread(requestId: "12345678-1234-4234-8234-123456789abc")
    #expect(expected.threadId == "persi-eed0e68adbdd5354854948dc82bb6e071db1fa6c01840bd3cf258f629867990a")
  }

  @Test func personalCopyUsesSeparateSocketsAndRejectsWrongTargetOrRevocation() async throws {
    let h = try await base.harness()
    defer { h.engine.setActive(false) }
    #expect(await base.loaded(h))
    let remote = try await addDestination(h)
    let from = ProjectRef(environmentId: ref.environmentId, projectId: "proj_1")
    let to = ProjectRef(environmentId: destination.id, projectId: "destination")
    let linked = OnePercyTests()
    let host = try #require(h.engine.machines[from.environmentId])
    let peer = try #require(h.engine.machines[to.environmentId])
    host.snapshot = ShellSnapshot(threads: [try TestData.thread()], projects: [try linked.assistant(from, members: [from, to])])
    peer.snapshot = ShellSnapshot(projects: [try linked.assistant(to, members: [from, to])])
    let route = PersonalContinuationRoute(target: .thread(ref), source: from, thread: ref, destination: to, linkId: OnePercyTests.link)
    let digest = String(repeating: "a", count: 64)
    let permit = String(repeating: "b", count: 64)
    let plan = route.plan(digest: digest)
    let requestId = try h.model.personalRequests.begin(plan)
    let encoded = String(decoding: try JSONEncoder().encode(plan), as: UTF8.self)
    h.machine.answer("personalLink.previewContinuation", with: #"{"plan":\#(encoded),"messageCount":2,"attachmentCount":1,"skippedCount":0}"#)
    let preview = try await h.engine.previewPersonalContinuation(route)
    #expect(remote.requests("personalLink.prepareContinuation").isEmpty)
    #expect(h.machine.payloads("personalLink.previewContinuation") == [.object(["threadId": .string("thr_1"), "targetEnvironmentId": .string("env-2")])])
    remote.answer("personalLink.prepareContinuation", with: #"{"permit":"\#(permit)"}"#)
    h.machine.answer("personalLink.sendContinuation", with: #"{"environmentId":"env-2","threadId":"wrong","reused":false}"#)
    await #expect(throws: SyncError.self) { try await h.engine.sendPersonalContinuation(route, preview: preview, requestId: requestId) }
    let expected = try plan.expectedThread(requestId: requestId)
    h.machine.answer("personalLink.sendContinuation", with: #"{"environmentId":"env-2","threadId":"\#(expected.threadId)","reused":true}"#)
    let recovered = try await h.engine.sendPersonalContinuation(route, preview: preview, requestId: requestId)
    #expect(recovered.ref == expected && recovered.reused)
    let value = try JSONValue.from(plan)
    let prepare = JSONValue.object(["requestId": .string(requestId), "plan": value])
    let send = JSONValue.object(["requestId": .string(requestId), "plan": value, "permit": .string(permit)])
    #expect(remote.payloads("personalLink.prepareContinuation") == [prepare, prepare])
    #expect(h.machine.payloads("personalLink.sendContinuation") == [send, send])
    #expect(h.machine.requests("personalLink.prepareContinuation").isEmpty)
    #expect(remote.requests("personalLink.sendContinuation").isEmpty)
    #expect(h.machine.requests("handoffMode.handOff").isEmpty)
    peer.permissions = ["orchestration:read"]
    await #expect(throws: SyncError.self) { try await h.engine.sendPersonalContinuation(route, preview: preview, requestId: requestId) }
    peer.permissions = ["orchestration:operate"]
    peer.snapshot?.projects[0].workspaceSettings?.logicalProject = nil
    await #expect(throws: SyncError.self) { try await h.engine.sendPersonalContinuation(route, preview: preview, requestId: requestId) }
    #expect(remote.requests("personalLink.prepareContinuation").count == 2)
    #expect(try h.model.personalRequests.begin(plan) == requestId)
    peer.snapshot = ShellSnapshot(projects: [try linked.assistant(to, members: [from, to])])
    let missing = #"{"_tag":"PersonalLinkError","code":"not_found","message":"The copied topic was removed."}"#
    remote.fail("personalLink.prepareContinuation", with: missing)
    await #expect(throws: SyncError.self) { try await h.engine.sendPersonalContinuation(route, preview: preview, requestId: requestId) }
    #expect(try h.model.personalRequests.begin(plan) == requestId)
    h.machine.fail("personalLink.sendContinuation", with: missing)
    await #expect(throws: SyncError.self) { try await h.engine.sendPersonalContinuation(route, preview: preview, requestId: requestId) }
    let renewed = try h.model.personalRequests.begin(plan)
    #expect(renewed != requestId)
    try h.model.personalRequests.finish(plan, requestId: renewed)
  }
}
