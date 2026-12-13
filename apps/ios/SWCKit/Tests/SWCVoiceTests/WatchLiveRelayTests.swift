import Foundation
import Testing
import SWCLiveAudio
import SWCSync
import SWCWatchCore
import SWCWire
@testable import SWCVoice

/// A relay channel that records which login opened it and what was sent.
@MainActor final class FakeLiveChannel: LiveRelayChannel {
  let login: String
  var sent: [LiveUplink] = []
  var request: LiveSessionRequest?
  var openError: Error?
  /// Runs while the Mac is still opening the session.
  var whileOpening: (@MainActor () async -> Void)?
  var onMessage: (@MainActor (LiveDownlink) -> Void)?
  init(login: String) { self.login = login }
  func open(_ request: LiveSessionRequest, onMessage: @escaping @MainActor (LiveDownlink) -> Void) async throws -> LiveSessionInfo {
    await whileOpening?()
    if let openError { throw openError }
    self.request = request
    #expect(request.surface == .watch)
    self.onMessage = onMessage
    return LiveSessionInfo(sessionId: "live-\(login)", secondsLeft: 1200)
  }
  func send(_ message: LiveUplink) { sent.append(message) }
  /// Dropped without a close, as the move to the voice-only login does.
  var cancels = 0
  func cancel() { cancels += 1 }
}

/// Watch Live with the iPhone locked or unlocked (1702 AC-07): the voice-only
/// login only when the owner turned Talk while locked on, and never the full
/// session while locked. An unlocked session that locks moves to the
/// voice-only login with the same turn on the same Mac (1795 D-02).
@MainActor @Suite struct WatchLiveRelayTests {
  final class World {
    var locked = false
    var voiceId: String?
    var enabled = true
    var hasLogin = true
    var hasPersi = true
    var opened: [FakeLiveChannel] = []
    var released: [LiveUnavailable?] = []
    var openError: Error?
    var whileOpening: (@MainActor () async -> Void)?
    var readyCalls = 0
    /// Holds the locked route like a cold wake still loading Persi's machine.
    var holdReady = false
    var waiting: CheckedContinuation<Void, Never>?
    var pickCalls = 0
    /// Holds the machine pick, as when Persi's machines are slow to answer.
    var holdPick = false
    var pickWaiting: CheckedContinuation<Void, Never>?
    var pickTakes: Duration?
    /// The Mac each route reaches.
    var fullMachine: String? = "mac-1"
    var lockedMachine: String? = "mac-1"
    var activity: [Bool] = []
    let full = FakeVoiceRpc()
    let voice = FakeVoiceRpc()
  }

  func make(startLimit: Duration = .seconds(13), silenceLimit: Duration = .seconds(8), handoverLimit: Duration = .seconds(10)) -> (WatchLiveRelay, World) {
    let world = World()
    let relay = WatchLiveRelay(
      routes: .init(
        isLocked: { world.locked },
        full: { world.hasPersi ? world.full : nil },
        lockedEnabled: { world.enabled },
        lockedReady: {
          world.readyCalls += 1
          if world.holdReady { await withCheckedContinuation { world.waiting = $0 } }
          return world.hasLogin ? world.voice : nil
        },
        lockedEnded: { world.released.append($0) },
        pickMachine: {
          world.pickCalls += 1
          if let takes = world.pickTakes { try? await Task.sleep(for: takes) }
          if world.holdPick { await withCheckedContinuation { world.pickWaiting = $0 } }
        },
        machine: { $0 ? world.lockedMachine : world.fullMachine }
      ),
      selectedVoice: { world.voiceId },
      startLimit: startLimit,
      silenceLimit: silenceLimit,
      handoverLimit: handoverLimit,
      makeChannel: { rpc in
        let channel = FakeLiveChannel(login: rpc === world.voice ? "voice" : "full")
        channel.openError = world.openError
        channel.whileOpening = world.whileOpening
        world.opened.append(channel)
        return channel
      }
    )
    relay.onActivity = { world.activity.append($0) }
    return (relay, world)
  }

  @Test func deniedBackgroundTimeNeverOpensOrForwardsAndFreshStartRecovers() async {
    let (relay, world) = make()
    world.locked = true
    let id = UUID()
    #expect(failed(await relay.handle(.start(id, locale: "en_US"), canRun: false)) == .phoneSuspended)
    #expect(world.pickCalls == 0 && world.readyCalls == 0 && world.opened.isEmpty)
    #expect(started(await relay.handle(.start(id, locale: "en_US"))) == "live-voice")
    #expect(failed(await relay.handle(.exchange(id, [.interrupt]), canRun: false)) == .phoneSuspended)
    #expect(failed(await relay.handle(.exchange(id, []))) == .unreachable)
    #expect(failed(await relay.handle(.exchange(id, []), canRun: false)) == .unreachable)
    #expect(world.opened.first?.sent == [.close])
    #expect(!relay.isActive && world.released.count == 1)
    _ = await relay.handle(.end(id), canRun: false)
    #expect(world.released.count == 1)
    #expect(started(await relay.handle(.start(UUID(), locale: "en_US"))) == "live-voice")
    relay.end()
  }

  func started(_ answer: WatchLiveAnswer) -> String? {
    if case let .started(info) = answer { return info.sessionId }
    return nil
  }

  func failed(_ answer: WatchLiveAnswer) -> LiveUnavailable? {
    if case let .failed(problem) = answer { return problem }
    return nil
  }

  @Test func unlockedUsesTheFullSession() async {
    let (relay, world) = make()
    #expect(started(await relay.handle(.start(UUID(), locale: "en_US"))) == "live-full")
    #expect(world.opened.map(\.login) == ["full"])
    #expect(world.opened.first?.request?.voice == nil)
  }

  @Test func watchStartsWithTheCurrentlySelectedVoiceOnEitherLogin() async {
    let (relay, world) = make()
    for locked in [false, true] {
      world.locked = locked
      world.voiceId = locked ? "cedar" : "marin"
      let id = UUID()
      #expect(started(await relay.handle(.start(id, locale: "en_US"))) != nil)
      #expect(world.opened.last?.request?.voice == world.voiceId)
      #expect(world.opened.last?.request?.surface == .watch)
      _ = await relay.handle(.end(id))
    }
  }

  @Test func lockedWithTalkWhileLockedUsesOnlyTheVoiceLogin() async {
    let (relay, world) = make()
    world.locked = true
    let id = UUID()
    #expect(started(await relay.handle(.start(id, locale: "en_US"))) == "live-voice")
    #expect(world.opened.map(\.login) == ["voice"], "Never the full session while locked")
    _ = await relay.handle(.end(id))
    #expect(world.opened[0].sent.last == .close)
    #expect(world.released.count == 1 && world.released[0] == nil, "The voice connection is let go once")
  }

  @Test func lockedWithTheSwitchOffOnThisIPhoneSaysSoWithoutWaiting() async {
    let (relay, world) = make()
    world.locked = true
    world.enabled = false
    #expect(failed(await relay.handle(.start(UUID(), locale: "en_US"))) == .lockedDisabled)
    #expect(world.readyCalls == 0, "No wait for a login when the switch is off")
    #expect(world.opened.isEmpty && world.released.isEmpty)
  }

  @Test func iOSSuspendingTheIPhoneEndsTheSessionAndSaysSoOnce() async {
    let (relay, world) = make()
    world.locked = true
    let id = UUID()
    _ = await relay.handle(.start(id, locale: "en_US"))
    relay.suspend()
    #expect(world.opened[0].sent.last == .close)
    #expect(world.released.count == 1)
    #expect(failed(await relay.handle(.exchange(id, []))) == .phoneSuspended)
    #expect(failed(await relay.handle(.exchange(id, []))) == .unreachable, "Said once")
    #expect(started(await relay.handle(.start(UUID(), locale: "en_US"))) == "live-voice", "A fresh session starts at once")
  }

  @Test func lockedWithNoSavedLoginAsksToUnlockAndNeverFallsBackToTheFullSession() async {
    let (relay, world) = make()
    world.locked = true
    world.hasLogin = false
    #expect(failed(await relay.handle(.start(UUID(), locale: "en_US"))) == .needsUnlock)
    #expect(world.opened.isEmpty)
  }

  @Test func theMachinesRefusalsReachTheWatchAndRefusedLoginsAreDropped() async {
    for problem in [LiveUnavailable.notSetUp, .spendLimit, .lockedOff, .needsUnlock, .unreachable] {
      let (relay, world) = make()
      world.locked = true
      world.openError = problem
      #expect(failed(await relay.handle(.start(UUID(), locale: "en_US"))) == problem)
      #expect(world.released.count == 1 && world.released[0] == problem, "\(problem)")
      #expect(!relay.isActive)
    }
  }

  @Test func anUnlockedSessionEndsAtTheLockWhenTalkWhileLockedIsOff() async {
    let (relay, world) = make()
    let first = UUID()
    _ = await relay.handle(.start(first, locale: "en_US"))
    world.enabled = false
    world.locked = true
    #expect(failed(await relay.handle(.exchange(first, [.interrupt]))) == .lockedDisabled, "The Watch names the switch")
    #expect(world.opened[0].sent == [.close], "Nothing more goes over the full session once locked")
    #expect(world.opened.count == 1, "Nothing moves to the voice login")
    #expect(world.released.isEmpty, "The full session is not the voice login")
    #expect(relay.lastEnded?.cause == .phoneLocked)
  }

  @Test func aLockedSessionEndedByTheMachineReleasesWithItsReason() async {
    let (relay, world) = make()
    world.locked = true
    let id = UUID()
    _ = await relay.handle(.start(id, locale: "en_US"))
    world.opened[0].onMessage?(.ended(reason: "lockedOff"))
    let answer = await relay.handle(.exchange(id, []))
    if case let .messages(batch) = answer { #expect(batch == [.ended(reason: "lockedOff")]) } else { Issue.record("expected messages") }
    #expect(world.released.count == 1 && world.released[0] == .lockedOff)
    #expect(!relay.isActive)
  }

  @Test func unlockedWithoutPersiIsUnreachable() async {
    let (relay, world) = make()
    world.hasPersi = false
    #expect(failed(await relay.handle(.start(UUID(), locale: "en_US"))) == .unreachable)
  }

  /// Starts a locked session whose route is still loading; returns once it waits.
  func coldStart(_ relay: WatchLiveRelay, _ world: World, _ id: UUID) async -> Task<WatchLiveAnswer, Never> {
    world.locked = true
    world.holdReady = true
    let start = Task { await relay.handle(.start(id, locale: "en_US")) }
    for _ in 0..<2_000 where world.waiting == nil { await Task.yield() }
    #expect(world.waiting != nil)
    return start
  }

  func loaded(_ world: World) {
    world.waiting?.resume()
    world.waiting = nil
  }

  @Test func aSecondStartDuringAColdWakeIsRefusedAndOnlyOneSessionOpens() async {
    let (relay, world) = make()
    let first = await coldStart(relay, world, UUID())
    #expect(relay.isActive, "Reserved before the wait")
    #expect(failed(await relay.handle(.start(UUID(), locale: "en_US"))) == .unreachable)
    #expect(world.readyCalls == 1, "The second start never asks for a route")
    loaded(world)
    #expect(started(await first.value) == "live-voice")
    #expect(world.opened.map(\.login) == ["voice"])
  }

  @Test func theWatchEndingDuringAColdWakeOpensNothing() async {
    let (relay, world) = make()
    let id = UUID()
    let start = await coldStart(relay, world, id)
    _ = await relay.handle(.end(id))
    loaded(world)
    #expect(failed(await start.value) == .unreachable)
    #expect(world.opened.isEmpty && world.released.isEmpty, "No call was made, so nothing to let go")
    #expect(!relay.isActive)
    world.holdReady = false
    #expect(started(await relay.handle(.start(UUID(), locale: "en_US"))) == "live-voice", "A fresh start works")
  }

  @Test func iOSSuspendingDuringAColdWakeOpensNothingAndSaysSo() async {
    let (relay, world) = make()
    let id = UUID()
    let start = await coldStart(relay, world, id)
    relay.suspend()
    loaded(world)
    #expect(failed(await start.value) == .phoneSuspended)
    #expect(world.opened.isEmpty)
    #expect(failed(await relay.handle(.exchange(id, []))) == .unreachable, "Said once, on the start")
  }

  @Test func turningTalkWhileLockedOffDuringAColdWakeDropsTheStaleRoute() async {
    let (relay, world) = make()
    let start = await coldStart(relay, world, UUID())
    world.enabled = false
    loaded(world)
    #expect(failed(await start.value) == .lockedDisabled)
    #expect(world.opened.isEmpty)
    #expect(!relay.isActive)
  }

  @Test func turningTalkWhileLockedOffEndsALockedSession() async {
    let (relay, world) = make()
    world.locked = true
    let id = UUID()
    _ = await relay.handle(.start(id, locale: "en_US"))
    world.enabled = false
    #expect(failed(await relay.handle(.exchange(id, [.interrupt]))) == .lockedDisabled)
    #expect(world.opened[0].sent == [.close], "Nothing more goes over the voice login")
    #expect(world.released.count == 1)
    #expect(!relay.isActive)
  }

  // 1702 T-15: suspension while the Mac opens the session, and the Mac's
  // locked-phone switch going off mid-session.

  @Test func iOSSuspendingWhileTheMacOpensTheSessionSaysPaused() async {
    let (relay, world) = make()
    world.locked = true
    world.whileOpening = { relay.suspend() }
    let id = UUID()
    #expect(failed(await relay.handle(.start(id, locale: "en_US"))) == .phoneSuspended)
    #expect(world.opened[0].sent.last == .close)
    #expect(failed(await relay.handle(.exchange(id, []))) == .unreachable, "Said once")
    #expect(!relay.isActive)
  }

  @Test func theMacSwitchingLockedVoiceOffMidSessionIsNotCalledAMissingKey() async {
    let (relay, world) = make()
    world.locked = true
    let id = UUID()
    _ = await relay.handle(.start(id, locale: "en_US"))
    world.opened[0].onMessage?(.ended(reason: "notSetUp"))
    let answer = await relay.handle(.exchange(id, []))
    if case let .messages(batch) = answer { #expect(batch == [.ended(reason: "lockedOff")]) } else { Issue.record("expected messages") }
    #expect(world.released == [.lockedOff])
  }

  @Test func aMissingKeyKeepsItsOwnMessage() async {
    // Refused at the start while locked: a real missing key.
    let (relay, world) = make()
    world.locked = true
    world.openError = LiveUnavailable.notSetUp
    #expect(failed(await relay.handle(.start(UUID(), locale: "en_US"))) == .notSetUp)
    // Unlocked, a mid-session notSetUp passes through unchanged.
    let (unlocked, other) = make()
    let id = UUID()
    _ = await unlocked.handle(.start(id, locale: "en_US"))
    other.opened[0].onMessage?(.ended(reason: "notSetUp"))
    let answer = await unlocked.handle(.exchange(id, []))
    if case let .messages(batch) = answer { #expect(batch == [.ended(reason: "notSetUp")]) } else { Issue.record("expected messages") }
  }

  /// 1742 AC-02: a Mac that never answers still gets the Watch a reply.
  @Test func aMacThatNeverAnswersIsReportedInsideTheLimit() async throws {
    let (relay, world) = make(startLimit: .milliseconds(80))
    var held: CheckedContinuation<Void, Never>?
    world.whileOpening = { await withCheckedContinuation { held = $0 } }
    let began = ContinuousClock.now
    #expect(failed(await relay.handle(.start(UUID(), locale: "en_US"))) == .unreachable)
    #expect(ContinuousClock.now - began < .seconds(2))
    #expect(!relay.isActive)
    #expect(relay.lastEnded?.cause == .macEnded)
    // The Mac answers late: that session is closed, and a new start works.
    held?.resume()
    let deadline = ContinuousClock.now + .seconds(3)
    while world.opened[0].sent.last != .close, ContinuousClock.now < deadline { try await Task.sleep(for: .milliseconds(5)) }
    #expect(world.opened[0].sent.last == .close)
    world.whileOpening = nil
    #expect(started(await relay.handle(.start(UUID(), locale: "en_US"))) == "live-full")
  }

  /// 1742 AC-03: the iPhone records why each session ended.
  @Test func theIPhoneRecordsWhyASessionEnded() async {
    let (relay, world) = make()
    var id = UUID()
    _ = await relay.handle(.start(id, locale: "en_US"))
    _ = await relay.handle(.end(id))
    #expect(relay.lastEnded?.cause == .user)

    id = UUID()
    _ = await relay.handle(.start(id, locale: "en_US"))
    world.opened[1].onMessage?(.ended(reason: nil))
    _ = await relay.handle(.exchange(id, []))
    #expect(relay.lastEnded?.cause == .macClosed)

    id = UUID()
    _ = await relay.handle(.start(id, locale: "en_US"))
    world.opened[2].onMessage?(.ended(reason: "sessionLimit"))
    _ = await relay.handle(.exchange(id, []))
    #expect(relay.lastEnded?.cause == .timeLimit)

    id = UUID()
    _ = await relay.handle(.start(id, locale: "en_US"))
    relay.suspend()
    #expect(relay.lastEnded?.cause == .phonePaused)

    id = UUID()
    _ = await relay.handle(.start(id, locale: "en_US"))
    world.enabled = false
    world.locked = true
    #expect(failed(await relay.handle(.exchange(id, []))) == .lockedDisabled)
    #expect(relay.lastEnded?.cause == .phoneLocked)
  }

  /// The start's one deadline counts from when the packet arrived, so waits
  /// before the Mac is asked cannot push the reply past the Watch's limit.
  @Test func aStartThatArrivedTooLongAgoIsRefusedWithoutAskingTheMac() async {
    let (relay, world) = make(startLimit: .seconds(13))
    let answer = await relay.handle(.start(UUID(), locale: "en_US"), arrived: .now - .seconds(14))
    #expect(failed(answer) == .unreachable)
    #expect(world.opened.first?.request == nil, "The Mac was never asked")
    #expect(!relay.isActive)
  }

  /// A start given up is cancelled, so it cannot reach the Mac after a newer one.
  @Test func aStartGivenUpIsCancelled() async throws {
    let (relay, world) = make(startLimit: .milliseconds(80))
    var cancelled = false
    world.whileOpening = {
      while !Task.isCancelled { try? await Task.sleep(for: .milliseconds(5)) }
      cancelled = true
    }
    #expect(failed(await relay.handle(.start(UUID(), locale: "en_US"))) == .unreachable)
    let deadline = ContinuousClock.now + .seconds(3)
    while !cancelled, ContinuousClock.now < deadline { try await Task.sleep(for: .milliseconds(5)) }
    #expect(cancelled)
  }

  /// The Watch ending a start still opening cancels the open as well.
  @Test func theWatchEndingAStartStillOpeningCancelsIt() async throws {
    let (relay, world) = make()
    var cancelled = false
    world.whileOpening = {
      while !Task.isCancelled { try? await Task.sleep(for: .milliseconds(5)) }
      cancelled = true
    }
    let id = UUID()
    async let answer = relay.handle(.start(id, locale: "en_US"))
    let deadline = ContinuousClock.now + .seconds(3)
    while world.opened.isEmpty, ContinuousClock.now < deadline { try await Task.sleep(for: .milliseconds(5)) }
    _ = await relay.handle(.end(id))
    #expect(failed(await answer) == .unreachable)
    while !cancelled, ContinuousClock.now < deadline { try await Task.sleep(for: .milliseconds(5)) }
    #expect(cancelled)
  }

  /// A session given up because the Watch stopped asking says so on the
  /// Watch's next exchange, once, instead of blaming the Mac.
  @Test func aWatchThatWentSilentIsToldTheLinkLapsed() async throws {
    let (relay, world) = make(silenceLimit: .milliseconds(60))
    let id = UUID()
    #expect(started(await relay.handle(.start(id, locale: "en_US"))) != nil)
    let deadline = ContinuousClock.now + .seconds(3)
    while relay.isActive, ContinuousClock.now < deadline { try await Task.sleep(for: .milliseconds(5)) }
    #expect(relay.lastEnded?.cause == .watchSilent)
    #expect(world.opened[0].sent.last == .close)
    #expect(failed(await relay.handle(.exchange(id, []))) == .phoneUnreachable)
    #expect(failed(await relay.handle(.exchange(id, []))) == .unreachable, "Said once")
  }

  /// A locked start given up lets the voice-only connection go only once the
  /// Mac's open has exited, so a late open cannot bring it back up unreleased.
  @Test func aLockedStartGivenUpReleasesTheLoginAfterItsOpenExits() async throws {
    let (relay, world) = make(startLimit: .milliseconds(80))
    world.locked = true
    var held: CheckedContinuation<Void, Never>?
    world.whileOpening = { await withCheckedContinuation { held = $0 } }
    #expect(failed(await relay.handle(.start(UUID(), locale: "en_US"))) == .unreachable)
    #expect(world.released.isEmpty, "Still opening: not released yet")
    // The close sent when the start was given up; the real channel drops it, having no session yet.
    let sentBefore = world.opened[0].sent.count
    held?.resume()
    let deadline = ContinuousClock.now + .seconds(3)
    while world.released.isEmpty, ContinuousClock.now < deadline { try await Task.sleep(for: .milliseconds(5)) }
    #expect(world.released == [.unreachable])
    #expect(world.opened[0].sent.count == sentBefore, "A late locked open is dropped, not closed over the released connection")
  }

  @Test func aReleaseHeldForANewerStartIsNotLostWhenThatStartFails() async throws {
    let (relay, world) = make(startLimit: .milliseconds(80))
    world.locked = true
    var held: CheckedContinuation<Void, Never>?
    world.whileOpening = { await withCheckedContinuation { held = $0 } }
    #expect(failed(await relay.handle(.start(UUID(), locale: "en_US"))) == .unreachable)
    // A second start waits for its route while the first open is still unwinding.
    world.holdReady = true
    world.hasLogin = false
    let second = Task { await relay.handle(.start(UUID(), locale: "en_US")) }
    let deadline = ContinuousClock.now + .seconds(3)
    while world.waiting == nil, ContinuousClock.now < deadline { try await Task.sleep(for: .milliseconds(5)) }
    held?.resume()
    try await Task.sleep(for: .milliseconds(50))
    #expect(world.released.isEmpty, "A newer start may use the connection: not released yet")
    world.waiting?.resume()
    #expect(failed(await second.value) == .needsUnlock)
    #expect(world.released == [.unreachable], "Released once when the newer start failed")
  }

  @Test func aLockedSessionEndedWhileAnEarlierOpenUnwindsReleasesOnce() async throws {
    let (relay, world) = make(startLimit: .milliseconds(80))
    world.locked = true
    var held: CheckedContinuation<Void, Never>?
    world.whileOpening = { await withCheckedContinuation { held = $0 } }
    #expect(failed(await relay.handle(.start(UUID(), locale: "en_US"))) == .unreachable)
    // A start that arrived too long ago ends before its own open, with the first still in flight.
    #expect(failed(await relay.handle(.start(UUID(), locale: "en_US"), arrived: .now - .seconds(1))) == .unreachable)
    #expect(world.released.isEmpty, "The first open is still in flight")
    held?.resume()
    let deadline = ContinuousClock.now + .seconds(3)
    while world.released.isEmpty, ContinuousClock.now < deadline { try await Task.sleep(for: .milliseconds(5)) }
    try await Task.sleep(for: .milliseconds(30))
    #expect(world.released == [.unreachable])
  }

  @Test func aRefusedLoginIsNotLostToAnEarlierOpenStillUnwinding() async throws {
    let (relay, world) = make(startLimit: .milliseconds(80))
    world.locked = true
    var held: CheckedContinuation<Void, Never>?
    world.whileOpening = { await withCheckedContinuation { held = $0 } }
    #expect(failed(await relay.handle(.start(UUID(), locale: "en_US"))) == .unreachable)
    // The Mac refuses the login on a second start while the first open unwinds.
    world.whileOpening = nil
    world.openError = LiveUnavailable.needsUnlock
    #expect(failed(await relay.handle(.start(UUID(), locale: "en_US"))) == .needsUnlock)
    #expect(world.released.isEmpty, "The first open is still in flight")
    held?.resume()
    let deadline = ContinuousClock.now + .seconds(3)
    while world.released.isEmpty, ContinuousClock.now < deadline { try await Task.sleep(for: .milliseconds(5)) }
    #expect(world.released == [.needsUnlock])
  }

  // 1795 AC-03: the machine is chosen inside the start's reservation, so an
  // End, a suspend or a second start during the pick is seen.

  /// Starts an unlocked session whose machine pick is held; returns once it waits.
  func pickStart(_ relay: WatchLiveRelay, _ world: World, _ id: UUID) async -> Task<WatchLiveAnswer, Never> {
    world.holdPick = true
    let start = Task { await relay.handle(.start(id, locale: "en_US")) }
    for _ in 0..<2_000 where world.pickWaiting == nil { await Task.yield() }
    #expect(world.pickWaiting != nil)
    return start
  }

  func picked(_ world: World) {
    world.holdPick = false
    world.pickWaiting?.resume()
    world.pickWaiting = nil
  }

  @Test func theWatchEndingWhileTheMachineIsPickedOpensNothing() async {
    let (relay, world) = make()
    let id = UUID()
    let start = await pickStart(relay, world, id)
    #expect(relay.isActive, "Reserved before the pick")
    _ = await relay.handle(.end(id))
    picked(world)
    #expect(failed(await start.value) == .unreachable)
    #expect(world.opened.isEmpty)
    #expect(!relay.isActive)
    #expect(relay.lastEnded == nil, "Nothing was running")
    #expect(started(await relay.handle(.start(UUID(), locale: "en_US"))) == "live-full", "A fresh start works")
  }

  @Test func iOSSuspendingWhileTheMachineIsPickedOpensNothingAndSaysSo() async {
    let (relay, world) = make()
    let id = UUID()
    let start = await pickStart(relay, world, id)
    relay.suspend()
    picked(world)
    #expect(failed(await start.value) == .phoneSuspended)
    #expect(world.opened.isEmpty)
    #expect(failed(await relay.handle(.exchange(id, []))) == .unreachable, "Said once, on the start")
  }

  @Test func aSecondStartWhileTheMachineIsPickedIsRefusedAndPicksOnce() async {
    let (relay, world) = make()
    let first = await pickStart(relay, world, UUID())
    #expect(failed(await relay.handle(.start(UUID(), locale: "en_US"))) == .unreachable)
    picked(world)
    #expect(started(await first.value) == "live-full")
    #expect(world.pickCalls == 1)
    #expect(world.opened.map(\.login) == ["full"])
  }

  @Test func aLockedStartNeverPicksAMachine() async {
    let (relay, world) = make()
    world.locked = true
    #expect(started(await relay.handle(.start(UUID(), locale: "en_US"))) == "live-voice")
    #expect(world.pickCalls == 0)
  }

  @Test func theIPhoneLockingWhileTheMachineIsPickedUsesTheVoiceLogin() async {
    let (relay, world) = make()
    let start = await pickStart(relay, world, UUID())
    world.locked = true
    picked(world)
    #expect(started(await start.value) == "live-voice")
    #expect(world.opened.map(\.login) == ["voice"], "Never the full session once locked")
  }

  @Test func thePickCountsAgainstTheStartsOneDeadline() async {
    let (relay, world) = make(startLimit: .milliseconds(200))
    world.pickTakes = .milliseconds(300)
    #expect(failed(await relay.handle(.start(UUID(), locale: "en_US"))) == .unreachable)
    #expect(world.opened.isEmpty)
    #expect(!relay.isActive)
  }

  /// Another Watch took over during the pick (`WatchLink` ends the relay).
  @Test func theRelayEndedWhileTheMachineIsPickedOpensNothing() async {
    let (relay, world) = make()
    let start = await pickStart(relay, world, UUID())
    relay.end()
    picked(world)
    #expect(failed(await start.value) == .unreachable)
    #expect(world.opened.isEmpty)
    #expect(!relay.isActive)
  }

  // 1795 AC-04: a session carried through the lock on the voice-only login,
  // and the iPhone kept running from a start's reservation to any end.

  func until(_ condition: () -> Bool) async {
    let deadline = ContinuousClock.now + .seconds(3)
    while !condition(), ContinuousClock.now < deadline { try? await Task.sleep(for: .milliseconds(2)) }
  }

  func frame(_ seq: Int) -> LiveUplink { .audio(seq: seq, pcm: Data([UInt8(seq % 256)])) }

  /// Starts unlocked, locks and sends one exchange; returns the session's id.
  func lockMidSession(_ relay: WatchLiveRelay, _ world: World) async -> UUID {
    let id = UUID()
    #expect(started(await relay.handle(.start(id, locale: "en_US"))) == "live-full")
    world.locked = true
    if case .messages = await relay.handle(.exchange(id, [frame(0)])) {} else { Issue.record("the lock answered at once") }
    return id
  }

  @Test func anUnlockedSessionCarriesIntoTheLockOverTheVoiceLoginWithTheSameTurn() async {
    let (relay, world) = make()
    let id = await lockMidSession(relay, world)
    await until { world.opened.count == 2 && world.opened[1].request != nil }
    #expect(world.opened.map(\.login) == ["full", "voice"])
    #expect(world.opened[1].request?.turnId == id.uuidString, "The same turn, so the Mac keeps the session")
    #expect(world.opened[1].request == world.opened[0].request)
    #expect(!world.opened[0].sent.contains(.close), "The full session's stream is dropped, never closed")
    #expect(world.opened[0].cancels == 1)
    _ = await relay.handle(.exchange(id, [frame(1)]))
    #expect(world.opened[1].sent == [frame(0), frame(1)], "The held frame, then the next, over the voice login")
    #expect(world.released.isEmpty, "Running on the voice login")
    #expect(relay.isActive && !relay.usesFullSession)
    _ = await relay.handle(.end(id))
    #expect(world.opened[1].sent.last == .close)
    #expect(world.released == [nil], "The voice connection is let go once")
  }

  @Test func aLockedSessionThatUnlocksStaysOnTheVoiceLogin() async {
    let (relay, world) = make()
    let id = await lockMidSession(relay, world)
    await until { world.opened.count == 2 && world.opened[1].request != nil }
    world.locked = false
    _ = await relay.handle(.exchange(id, [frame(1)]))
    #expect(world.opened.count == 2 && world.opened[1].sent.last == frame(1))
  }

  @Test func aSessionWhoseVoiceLoginReachesAnotherMacEndsAtTheLock() async {
    let (relay, world) = make()
    world.lockedMachine = "mac-2"
    let id = UUID()
    _ = await relay.handle(.start(id, locale: "en_US"))
    world.locked = true
    #expect(failed(await relay.handle(.exchange(id, []))) == .unreachable)
    #expect(world.opened.count == 1, "No second session on another Mac")
    #expect(world.opened[0].sent == [.close], "The first Mac's session is closed, not left in its grace")
    #expect(world.released.isEmpty)
  }

  @Test func aHandoverTheMacRefusesEndsWithItsReasonAndReleasesTheLoginOnce() async {
    for problem in [LiveUnavailable.lockedOff, .needsUnlock] {
      let (relay, world) = make()
      let id = UUID()
      _ = await relay.handle(.start(id, locale: "en_US"))
      world.openError = problem
      world.locked = true
      _ = await relay.handle(.exchange(id, []))
      await until { !relay.isActive }
      #expect(!relay.isActive)
      #expect(failed(await relay.handle(.exchange(id, []))) == problem, "\(problem) is said")
      #expect(failed(await relay.handle(.exchange(id, []))) == .unreachable, "Said once")
      #expect(world.released == [problem], "\(problem): the voice login is let go once, with its reason")
      #expect(relay.lastEnded?.cause == .phoneLocked)
    }
  }

  @Test func aHandoverWithNoVoiceLoginEndsAsNeedsUnlock() async {
    let (relay, world) = make()
    let id = UUID()
    _ = await relay.handle(.start(id, locale: "en_US"))
    world.hasLogin = false
    world.locked = true
    _ = await relay.handle(.exchange(id, []))
    await until { !relay.isActive }
    #expect(failed(await relay.handle(.exchange(id, []))) == .needsUnlock)
    #expect(world.opened.count == 1)
    #expect(world.released == [.needsUnlock])
  }

  @Test func audioDuringTheHandoverIsHeldAndSentOnceTheVoiceLoginOpens() async {
    let (relay, world) = make()
    let id = UUID()
    _ = await relay.handle(.start(id, locale: "en_US"))
    var held: CheckedContinuation<Void, Never>?
    world.whileOpening = { await withCheckedContinuation { held = $0 } }
    world.locked = true
    // 60 frames and an interrupt while the voice login is opening.
    _ = await relay.handle(.exchange(id, (0..<20).map(frame)))
    _ = await relay.handle(.exchange(id, (20..<40).map(frame) + [.interrupt]))
    _ = await relay.handle(.exchange(id, (40..<60).map(frame)))
    await until { held != nil }
    #expect(world.opened[1].sent.isEmpty, "Nothing goes up before the voice login opens")
    held?.resume()
    await until { !world.opened[1].sent.isEmpty }
    let sent = world.opened[1].sent
    #expect(sent.filter { $0 != .interrupt } == (10..<60).map(frame), "The newest 50 frames")
    #expect(sent.contains(.interrupt), "Every control message")
    #expect(world.opened[0].sent.isEmpty, "None of it over the full session")
  }

  @Test func theWatchEndingDuringTheHandoverOpensNothingAndReleasesOnce() async {
    let (relay, world) = make()
    world.holdReady = true
    let id = await lockMidSession(relay, world)
    await until { world.waiting != nil }
    _ = await relay.handle(.end(id))
    loaded(world)
    await until { !world.released.isEmpty }
    try? await Task.sleep(for: .milliseconds(20))
    #expect(world.opened.count == 1, "The voice login opened nothing")
    #expect(world.released == [nil])
    #expect(!relay.isActive)
  }

  @Test func iOSSuspendingDuringTheHandoverSaysPaused() async {
    let (relay, world) = make()
    world.holdReady = true
    let id = await lockMidSession(relay, world)
    await until { world.waiting != nil }
    relay.suspend()
    loaded(world)
    await until { !world.released.isEmpty }
    #expect(failed(await relay.handle(.exchange(id, []))) == .phoneSuspended)
    #expect(world.opened.count == 1)
    #expect(world.released.count == 1)
  }

  @Test func aHandoverTheMacNeverAnswersEndsAndReleasesAfterTheOpenExits() async {
    let (relay, world) = make(handoverLimit: .milliseconds(80))
    let id = UUID()
    _ = await relay.handle(.start(id, locale: "en_US"))
    var held: CheckedContinuation<Void, Never>?
    world.whileOpening = { await withCheckedContinuation { held = $0 } }
    world.locked = true
    _ = await relay.handle(.exchange(id, []))
    await until { !relay.isActive }
    #expect(failed(await relay.handle(.exchange(id, []))) == .unreachable)
    #expect(world.released.isEmpty, "The voice login's open is still in flight")
    held?.resume()
    await until { !world.released.isEmpty }
    #expect(world.released == [.unreachable])
    #expect(world.opened[1].sent.isEmpty, "A late open is dropped, not closed over the released connection")
  }

  @Test func theRelayReportsActivityFromTheStartReservationUntilEveryKindOfEnd() async {
    // The Watch's End.
    var (relay, world) = make()
    var id = UUID()
    _ = await relay.handle(.start(id, locale: "en_US"))
    #expect(world.activity == [true])
    #expect(failed(await relay.handle(.start(UUID(), locale: "en_US"))) == .unreachable)
    #expect(world.activity == [true], "A refused second start changes nothing")
    _ = await relay.handle(.end(id))
    #expect(world.activity == [true, false])

    // A refused start.
    (relay, world) = make()
    world.hasPersi = false
    _ = await relay.handle(.start(UUID(), locale: "en_US"))
    #expect(world.activity == [true, false])

    // iOS suspending.
    (relay, world) = make()
    _ = await relay.handle(.start(UUID(), locale: "en_US"))
    relay.suspend()
    #expect(world.activity == [true, false])

    // The Watch going silent.
    (relay, world) = make(silenceLimit: .milliseconds(40))
    _ = await relay.handle(.start(UUID(), locale: "en_US"))
    await until { !relay.isActive }
    #expect(world.activity == [true, false])

    // The Mac ending it.
    (relay, world) = make()
    id = UUID()
    _ = await relay.handle(.start(id, locale: "en_US"))
    world.opened[0].onMessage?(.ended(reason: "sessionLimit"))
    _ = await relay.handle(.exchange(id, []))
    #expect(world.activity == [true, false])

    // A refused move to the voice login.
    (relay, world) = make()
    world.hasLogin = false
    _ = await lockMidSession(relay, world)
    await until { !relay.isActive }
    #expect(world.activity == [true, false])

    // Carried through the lock: still one running session.
    (relay, world) = make()
    id = await lockMidSession(relay, world)
    await until { world.opened.count == 2 && world.opened[1].request != nil }
    #expect(world.activity == [true])
    relay.end()
    #expect(world.activity == [true, false])
  }

  @Test func aLockedColdWakeStartIsActiveWhileItWaitsForTheRoute() async {
    let (relay, world) = make()
    let id = UUID()
    let start = await coldStart(relay, world, id)
    #expect(world.activity == [true], "Kept running while the route loads")
    loaded(world)
    #expect(started(await start.value) == "live-voice")
    #expect(world.activity == [true])
    _ = await relay.handle(.end(id))
    #expect(world.activity == [true, false])
  }
}

extension WatchLiveRelayTests {
  @Test func missingReplyIsRetainedOnlyUntilAcknowledgedAndLockStillApplies() async throws {
    let (relay, world) = make()
    let id = UUID()
    _ = await relay.handle(.start(id, locale: "en"))
    let mac = try #require(world.opened.first)
    let reply = LiveDownlink.audio(pcm: Data([1, 0]))
    mac.onMessage?(reply)
    let input = LiveUplink.audio(seq: 0, pcm: Data([2, 0]))
    _ = await relay.handle(.exchange(id, [input]), number: 0)
    #expect(failed(await relay.handle(.exchange(id, [input]), number: 0)) == .unreachable)
    guard case let .messages(retry) = await relay.handle(.exchange(id, []), number: 0),
          case let .messages(next) = await relay.handle(.exchange(id, []), number: 1)
    else { Issue.record("lost answer"); return }
    #expect(retry == [reply] && next.isEmpty && mac.sent == [input])
    #expect(failed(await relay.handle(.exchange(id, []), number: 0)) == .unreachable)
    mac.onMessage?(reply)
    _ = await relay.handle(.exchange(id, []), number: 2)
    world.locked = true
    world.enabled = false
    #expect(failed(await relay.handle(.exchange(id, []), number: 2)) == .lockedDisabled)
    #expect(!relay.isActive)
  }
}

extension WatchLiveRelayTests {
  @Test func anUnlockedReplyCannotBeRecoveredDuringALoginChange() async throws {
    let (relay, world) = make()
    let id = UUID()
    _ = await relay.handle(.start(id, locale: "en"))
    let mac = try #require(world.opened.first)
    mac.onMessage?(.audio(pcm: Data([7, 0])))
    _ = await relay.handle(.exchange(id, []), number: 0)
    world.locked = true
    guard case let .messages(retry) = await relay.handle(.exchange(id, []), number: 0) else {
      Issue.record("missing acknowledgement"); return
    }
    #expect(retry.isEmpty)
    relay.end()
  }
}

extension WatchLiveRelayTests {
  @Test func interruptProbeIsIdempotentAndFinalReasonSurvivesLoss() async throws {
    let (relay, world) = make()
    let id = UUID()
    _ = await relay.handle(.start(id, locale: "en"))
    let mac = try #require(world.opened.first)
    let tail = LiveDownlink.audio(pcm: Data([1, 0]))
    mac.onMessage?(tail)
    mac.onMessage?(.ended(reason: "sessionLimit"))
    _ = await relay.handle(.exchange(id, []), number: 0)
    guard case let .messages(audio) = await relay.handle(.exchange(id, []), number: 0) else {
      Issue.record("missing tail"); return
    }
    #expect(audio == [tail])
    _ = await relay.handle(.exchange(id, []), number: 1)
    #expect(!relay.isActive)
    guard case let .messages(reason) = await relay.handle(.exchange(id, []), number: 1) else {
      Issue.record("missing reason"); return
    }
    #expect(reason == [.ended(reason: "sessionLimit")])
    _ = await relay.handle(.end(id))
    #expect(failed(await relay.handle(.exchange(id, []), number: 1)) == .unreachable)
    let fresh = UUID()
    _ = await relay.handle(.start(fresh, locale: "en"))
    _ = await relay.handle(.exchange(fresh, [.interrupt, .audio(seq: 1, pcm: Data([0, 0]))]), number: 0)
    guard case .messages = await relay.handle(.exchange(fresh, [.interrupt]), number: 0) else {
      Issue.record("interrupt probe refused"); return
    }
    #expect(world.opened.last?.sent == [.interrupt, .audio(seq: 1, pcm: Data([0, 0]))])
    relay.end()
  }
}
