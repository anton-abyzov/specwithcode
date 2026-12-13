import Foundation
import OSLog
import SWCLiveAudio
import SWCSync
import SWCWatchCore
import SWCWire

/// The iPhone's side of Watch Live (1690 D-08, 1702 AC-07): the phone owns the
/// machine connection and never captures or plays Watch audio.
///
/// Unlocked, a session runs on the full session's voice calls. Locked, it runs
/// only on the voice-only login the owner already allowed (Talk while locked),
/// to Persi's chosen machine, with the machine's own switch, key and budget
/// checks; never on the full session.
///
/// 1795 D-01 and D-02 reverse 1702's rule that an unlocked session ends when
/// the iPhone locks. With Talk while locked on, the same session (same turn)
/// moves to the voice-only login on the same Mac, which then governs it
/// with its own switch and budget; with it off, or on another Mac, the
/// session ends. It never moves back on unlock. While a session runs, from
/// its start's reservation to any end, `onActivity` reports it, so the
/// phone can release its engine hold when the relay stops.
@MainActor
public final class WatchLiveRelay {
  public struct Routes {
    /// Whether the iPhone is locked now.
    public var isLocked: () -> Bool
    /// The full session's voice calls on Persi's machine; nil with no Persi there.
    public var full: () -> (any VoiceRpc)?
    /// Whether Talk while locked is on for this iPhone.
    public var lockedEnabled: () -> Bool
    /// The voice-only login's calls once Persi's machine has loaded, waiting
    /// a bounded moment on a cold wake; nil with none saved or no Connect route.
    public var lockedReady: () async -> (any VoiceRpc)?
    /// A locked session ended: lets its connection go, and a refused login with it.
    public var lockedEnded: (LiveUnavailable?) -> Void
    /// Chooses which of Persi's machines serves live voice (1719), unlocked
    /// only; bounded by its owner (3 seconds at most).
    public var pickMachine: () async -> Void
    /// The machine the full (`false`) or locked (`true`) route reaches; a
    /// session moves to the voice-only login only on the same one.
    public var machine: (_ locked: Bool) -> String?

    public init(isLocked: @escaping () -> Bool, full: @escaping () -> (any VoiceRpc)?, lockedEnabled: @escaping () -> Bool, lockedReady: @escaping () async -> (any VoiceRpc)?, lockedEnded: @escaping (LiveUnavailable?) -> Void, pickMachine: @escaping () async -> Void = {}, machine: @escaping (_ locked: Bool) -> String? = { _ in nil }) {
      self.isLocked = isLocked
      self.full = full
      self.lockedEnabled = lockedEnabled
      self.lockedReady = lockedReady
      self.lockedEnded = lockedEnded
      self.pickMachine = pickMachine
      self.machine = machine
    }
  }

  /// Why and when the last session ended, as logged (1742 AC-03).
  public struct Ended: Hashable, Sendable {
    public var cause: LiveEndCause
    public var seconds: Int
  }

  private static let log = Logger(subsystem: "com.specwithcode.live", category: "watch-relay")
  private let selectedVoice: () -> String?
  private let routes: Routes
  /// How long a whole start may take on the iPhone, from the moment the
  /// Watch's packet arrived: choosing the machine, the locked route and the
  /// Mac opening the session. The Watch waits 20 seconds, 4 of which may go
  /// to its own link, so the reply still reaches it in time (1742 AC-02).
  private let startLimit: Duration
  /// A Watch that asks nothing for this long is given up. Longer than the
  /// Watch's own limit on a round trip, so the Watch reports a lost link first.
  private let silenceLimit: Duration
  /// The Mac's open in flight, cancelled when the start is given up or ended.
  private var opening: Task<Void, Never>?
  private var openingId: UUID?
  /// Locked sessions ended while their open was still in flight. The
  /// voice-only connection is let go when that open has exited: letting it
  /// go earlier would let the open's own late calls bring it back up with
  /// nothing left to release it.
  private var releaseAfterOpen: [UUID: LiveUnavailable?] = [:]
  /// A release the voice-only login is owed, held while an open is still in
  /// flight or a newer start may use the same connection.
  private var owedRelease: LiveUnavailable??
  /// The session given up because the Watch stopped asking, said once on its
  /// next exchange so the Watch does not blame the Mac.
  private var lapsed: UUID?
  private var began: ContinuousClock.Instant?
  public private(set) var lastEnded: Ended?
  private let makeChannel: (any VoiceRpc) -> any LiveRelayChannel
  private var active: UUID?
  /// The open session runs on the voice-only login.
  private var activeIsLocked = false
  /// Why a locked session ended, for the login's release.
  private var lockedProblem: LiveUnavailable?
  private var channel: (any LiveRelayChannel)?
  // A new number acknowledges the preceding batch. A lost response
  // permits an empty poll or the same interrupt, never repeated speech.
  private var retained: (number: Int, batch: [LiveDownlink], interrupted: Bool)?
  // Only a terminal control survives teardown. No sound or transcript
  // survives a change of login, Stop, suspension or a new conversation.
  private var terminal: (id: UUID, number: Int, event: LiveDownlink, deadline: ContinuousClock.Instant)?
  private var pending: [LiveDownlink] = []
  private var expiry: Task<Void, Never>?
  private var quietUntil = ContinuousClock.now
  /// The session iOS suspended, reported once on its next exchange.
  private var suspended: UUID?
  /// The session waiting for its route, reserved so nothing else starts.
  private var starting: UUID?
  /// The open session's request and machine, for a move to the voice-only login.
  private var activeRequest: LiveSessionRequest?
  private var activeMachine: String?
  /// The session moving to the voice-only login after the iPhone locked;
  /// the Watch's audio waits in `held` until it has.
  private var handover: UUID?
  private var held: [LiveUplink] = []
  /// A move the Mac or the iPhone refused, said once on the next exchange.
  private var handoverRefused: (id: UUID, problem: LiveUnavailable)?
  /// How long the voice-only login has to take the session over, inside the
  /// Mac's 20 second grace for the full session's connection.
  private let handoverLimit: Duration
  /// Whether a session runs, from its start's reservation to its end; told
  /// on every change.
  public var onActivity: ((Bool) -> Void)?
  private var reported = false

  public init(routes: Routes, selectedVoice: @escaping () -> String?, startLimit: Duration = .seconds(13), silenceLimit: Duration = .seconds(12), handoverLimit: Duration = .seconds(10), makeChannel: @escaping (any VoiceRpc) -> any LiveRelayChannel = { RpcLiveRelayChannel(rpc: $0) }) {
    self.startLimit = startLimit
    self.silenceLimit = silenceLimit
    self.handoverLimit = handoverLimit
    self.selectedVoice = selectedVoice
    self.routes = routes
    self.makeChannel = makeChannel
  }

  /// `arrived` is when the packet reached the iPhone, before any wait its
  /// caller made; the start's one deadline counts from there.
  public func handle(_ packet: WatchLivePacket, arrived: ContinuousClock.Instant = .now, canRun: Bool = true, number: Int? = nil) async -> WatchLiveAnswer {
    defer { report() }
    // UIKit can deny execution on a cold wake or between packets. End is
    // always safe. No audio, machine selection or login starts without time.
    if !canRun {
      switch packet {
      case .end: break
      case .start:
        suspend()
        return .failed(.phoneSuspended)
      case let .exchange(id, _):
        suspend()
        // This reply is the pause notice. A late retry must not repeat it.
        return .failed(takeSuspended(id) ? .phoneSuspended : .unreachable)
      }
    }
    switch packet {
    case let .start(id, locale):
      let deadline = arrived + startLimit
      // One session at a time, reserved before any wait, so a second start,
      // an end or iOS suspending during a cold wake never opens a stray one.
      guard active == nil, starting == nil else { return refuse(.unreachable, "another session is open") }
      terminal = nil
      suspended = nil
      lapsed = nil
      handoverRefused = nil
      starting = id
      // Report the reservation before waiting for the route.
      report()
      defer {
        if starting == id { starting = nil }
        settleLocked()
        report()
      }
      // Which machine serves live voice (1719): chosen after the reservation,
      // so an end, a suspend or a second start during the pick is seen, and
      // counted against the start's one deadline.
      if !routes.isLocked() {
        await routes.pickMachine()
        guard starting == id else { return refuse(takeSuspended(id) ? .phoneSuspended : .unreachable, "ended while choosing the machine") }
        guard ContinuousClock.now < deadline else { return refuse(.unreachable, "choosing the machine took too long") }
      }
      let locked = routes.isLocked()
      let rpc: any VoiceRpc
      if locked {
        // Talk while locked off on this iPhone: say so at once, no wait.
        guard routes.lockedEnabled() else { return refuse(.lockedDisabled, "locked, Talk while locked off") }
        // A cold wake may still be loading Persi's machine; wait briefly for
        // the saved login's route, never for the full session (1702 T-08).
        // Getting the route makes no call, so an abandoned start holds nothing.
        let voice = await routes.lockedReady()
        // Ended or suspended while waiting: nothing opens.
        guard starting == id else { return refuse(takeSuspended(id) ? .phoneSuspended : .unreachable, "ended while waiting for the locked route") }
        // Turned off while waiting: the stale route is not used.
        guard routes.lockedEnabled() else { return refuse(.lockedDisabled, "locked, Talk while locked off") }
        guard let voice else { return refuse(.needsUnlock, "locked, no voice login") }
        rpc = voice
      } else {
        guard let full = routes.full() else { return refuse(.unreachable, "no route to Persi's Mac") }
        rpc = full
      }
      starting = nil
      let relay = makeChannel(rpc)
      let request = LiveSessionRequest(turnId: id.uuidString, locale: locale, surface: .watch, voice: selectedVoice())
      active = id
      activeIsLocked = locked
      activeRequest = request
      activeMachine = routes.machine(locked)
      lockedProblem = nil
      channel = relay
      began = .now
      armExpiry(.seconds(30))
      Self.log.info("watch live start: \(locked ? "locked" : "unlocked", privacy: .public)")
      do {
        // Bounded by what is left of the start's one deadline: a Mac that
        // never answers still gets the Watch a reply, and the open is
        // cancelled so it cannot land on the Mac after a newer start.
        let left = deadline - ContinuousClock.now
        guard left > .zero else { throw WatchLiveLimit.TimedOut() }
        openingId = id
        let info = try await WatchLiveLimit.run(left, onTask: { [weak self] in self?.opening = $0 }) { [weak self] in
          do {
            let info = try await relay.open(request) { [weak self] event in
              guard self?.active == id, self?.channel === relay else { return }
              self?.receive(event)
            }
            self?.openExited(id, relay, opened: true)
            return info
          } catch {
            self?.openExited(id, relay, opened: false)
            throw error
          }
        }
        guard active == id else { return refuse(takeSuspended(id) ? .phoneSuspended : .unreachable, "ended while the Mac was opening") }
        armExpiry(silenceLimit)
        Self.log.info("watch live started")
        return .started(info)
      } catch {
        let timedOut = error is WatchLiveLimit.TimedOut
        let problem = error as? LiveUnavailable ?? .unreachable
        if active == id {
          lockedProblem = problem
          end(LiveEndCause(ended: problem))
        }
        return refuse(takeSuspended(id) ? .phoneSuspended : problem, timedOut ? "the Mac did not answer in \(startLimit.components.seconds) s" : "the Mac refused or was unreachable")
      }
    case let .exchange(id, messages):
      if let terminal, terminal.id == id, terminal.number == number,
         messages.isEmpty || messages == [.interrupt], ContinuousClock.now < terminal.deadline {
        return .messages([terminal.event])
      }
      // iOS ended background time under this session: say so, so the watch
      // can start a fresh one rather than report a lost Mac.
      if id == suspended { suspended = nil; return .failed(.phoneSuspended) }
      // Given up because the Watch went silent: the link lapsed, not the Mac.
      if id == lapsed { lapsed = nil; return .failed(.phoneUnreachable) }
      // The move to the voice-only login was refused: say why, once.
      if let refused = handoverRefused, refused.id == id { handoverRefused = nil; return .failed(refused.problem) }
      guard active == id, messages.count <= VoiceMethod.sendMax else { return .failed(.unreachable) }
      // Opened on the full session and now locked (1795 D-02).
      if !activeIsLocked, routes.isLocked() {
        // Talk while locked off: it ends, naming that switch.
        guard routes.lockedEnabled() else { end(.phoneLocked); return .failed(.lockedDisabled) }
        // The voice-only login reaches another Mac: the same turn cannot
        // continue there, so it ends and the full session's one is closed.
        guard routes.machine(true) == activeMachine else {
          Self.log.error("watch live: iPhone locked, the voice login reaches another Mac")
          end(.phoneLocked)
          return .failed(.unreachable)
        }
        // Do not redeliver an unlocked reply across a change of login.
        // Keep its number so the Watch can advance with an empty answer.
        retained?.batch = []
        beginHandover(id)
      }
      // Talk while locked turned off during a locked session: it ends now.
      if activeIsLocked, !routes.lockedEnabled() { end(.phoneLocked); return .failed(.lockedDisabled) }
      // Always evaluate lock and grant policy before returning retained audio.
      if let number {
        if let retained, retained.number == number {
          guard messages.isEmpty || (messages == [.interrupt] && retained.interrupted) else { return .failed(.unreachable) }
          armExpiry(silenceLimit)
          return .messages(retained.batch)
        }
        guard number == (retained?.number ?? -1) + 1 else { return .failed(.unreachable) }
      } else if retained != nil { return .failed(.unreachable) }
      armExpiry(silenceLimit)
      for message in messages {
        if case .interrupt = message {
          pending.removeAll { if case .audio = $0 { true } else { false } }
          quietUntil = .now + .milliseconds(300)
        }
        if handover == id { hold(message) } else { channel?.send(message) }
      }
      // Give the final audio its own acknowledgement before teardown.
      // A missed terminal reply can then be recovered without caching PCM.
      var batch = Array(pending.prefix(6))
      if number != nil, let index = batch.firstIndex(where: { if case .ended = $0 { true } else { false } }), index > 0 {
        batch.removeSubrange(index...)
      }
      pending.removeFirst(batch.count)
      if let number { retained = (number, batch, messages.contains(.interrupt)) }
      for event in batch {
        guard case let .ended(reason) = event else { continue }
        lockedProblem = LiveUnavailable.ended(reason)
        end(LiveEndCause(ended: lockedProblem))
        if let number { terminal = (id, number, event, .now + silenceLimit) }
        break
      }
      return .messages(batch)
    case let .end(id):
      if terminal?.id == id { terminal = nil }
      if active == id { end(.user) }
      if starting == id { starting = nil }
      return .messages([])
    }
  }

  public var isActive: Bool { active != nil || starting != nil }

  /// A start, or an open session not on the voice-only login: it may use
  /// the full session's logins.
  public var usesFullSession: Bool { starting != nil || (active != nil && !activeIsLocked) }

  private func report() {
    guard isActive != reported else { return }
    reported = isActive
    onActivity?(reported)
  }

  // MARK: - The move to the voice-only login (1795 D-02)

  /// The iPhone locked under an unlocked session: drop the full session's
  /// stream without a close, so the Mac keeps the session for its grace, and
  /// open the same turn over the voice-only login, which the Mac answers
  /// with the same session. From here the session counts as locked, so any
  /// end lets the voice-only connection go once.
  private func beginHandover(_ id: UUID) {
    Self.log.info("watch live: iPhone locked, moving to the voice login")
    handover = id
    activeIsLocked = true
    lockedProblem = nil
    channel?.cancel()
    channel = nil
    held = []
    guard let request = activeRequest else { return handoverFailed(id, .unreachable, "no request to continue", beforeOpen: true) }
    openingId = id
    opening = Task { [weak self] in await self?.handOver(id, request) }
  }

  private func handOver(_ id: UUID, _ request: LiveSessionRequest) async {
    let voice = await routes.lockedReady()
    // Ended, suspended or given up while waiting: nothing was opened.
    guard active == id, handover == id else { return openExited(id, nil, opened: false) }
    guard routes.lockedEnabled() else { return handoverFailed(id, .lockedDisabled, "Talk while locked turned off", beforeOpen: true) }
    guard let voice else { return handoverFailed(id, .needsUnlock, "no voice login", beforeOpen: true) }
    let relay = makeChannel(voice)
    do {
      _ = try await WatchLiveLimit.run(handoverLimit, onTask: { [weak self] in self?.opening = $0 }) { [weak self] in
        do {
          let info = try await relay.open(request) { [weak self] event in
            guard self?.active == id, self?.channel === relay else { return }
            self?.receive(event)
          }
          // Taken over at once, so nothing the Mac sends next is dropped.
          self?.tookOver(id, relay)
          self?.openExited(id, relay, opened: true)
          return info
        } catch {
          self?.openExited(id, relay, opened: false)
          throw error
        }
      }
    } catch {
      // Still moving: refused, unreachable or out of time. A late open is
      // then dropped through `releaseAfterOpen`, as for a start.
      guard active == id, handover == id else { return }
      let timedOut = error is WatchLiveLimit.TimedOut
      handoverFailed(id, error as? LiveUnavailable ?? .unreachable, timedOut ? "the Mac did not answer in \(handoverLimit.components.seconds) s" : "the Mac refused or was unreachable", beforeOpen: false)
    }
  }

  private func tookOver(_ id: UUID, _ relay: any LiveRelayChannel) {
    guard active == id, handover == id else { return }
    handover = nil
    channel = relay
    let waiting = held
    held = []
    for message in waiting { relay.send(message) }
    Self.log.info("watch live: moved to the voice login")
  }

  /// Ends the session with the refusal, reported once on the next exchange.
  /// The voice-only login is let go with that reason, once: at once when
  /// nothing was opened (`beforeOpen`), else after an open still in flight exits.
  private func handoverFailed(_ id: UUID, _ problem: LiveUnavailable, _ why: String, beforeOpen: Bool) {
    Self.log.error("watch live: the move to the voice login failed: \(problem.rawValue, privacy: .public), \(why, privacy: .public)")
    if beforeOpen, openingId == id { opening = nil; openingId = nil }
    lockedProblem = problem
    end(.phoneLocked)
    handoverRefused = (id, problem)
  }

  /// The Watch's audio while the voice-only login takes over: the newest
  /// 50 frames (one second) and every control message; the Mac drops any
  /// frame it already has by its sequence number.
  private func hold(_ message: LiveUplink) {
    held.append(message)
    let audio = held.indices.filter { if case .audio = held[$0] { true } else { false } }
    if audio.count > 50 { held.remove(at: audio[0]) }
  }

  /// iOS is taking the iPhone's background time back: end the session
  /// cleanly and tell the watch on its next exchange (1702 T-08). Never
  /// extends background time.
  public func suspend() {
    terminal = nil
    defer { report() }
    if let id = starting {
      starting = nil
      suspended = id
      return
    }
    guard let id = active else { return }
    end(.phonePaused)
    suspended = id
  }

  /// Whether iOS suspended `id`'s session; said once, then forgotten.
  private func takeSuspended(_ id: UUID) -> Bool {
    guard suspended == id else { return false }
    suspended = nil
    return true
  }

  private func receive(_ event: LiveDownlink) {
    var event = event
    // The Mac ends a session it no longer allows on the locked phone with
    // `notSetUp`, as it does for the iPhone (`VoiceTalk`); on a locked
    // session that means switched off there, not a missing key. A missing
    // key is refused at the start, which keeps its own message (1702 T-15).
    if activeIsLocked, case let .ended(reason) = event, LiveUnavailable.ended(reason) == .notSetUp {
      event = .ended(reason: "lockedOff")
    }
    if case .audio = event, ContinuousClock.now < quietUntil { return }
    if pending.count >= 32 {
      if let index = pending.firstIndex(where: { if case .audio = $0 { true } else { false } }) {
        pending.remove(at: index)
      } else { pending.removeFirst() }
    }
    pending.append(event)
  }

  private func armExpiry(_ duration: Duration) {
    expiry?.cancel()
    expiry = Task { [weak self] in
      do { try await Task.sleep(for: duration) } catch { return }
      // The Watch stopped asking: out of reach, asleep or closed. Not when
      // the sleep finished just as an exchange re-armed it.
      guard !Task.isCancelled, let self else { return }
      let id = self.active
      self.end(.watchSilent)
      self.lapsed = id
    }
  }

  /// The Mac's open returned or threw, possibly after its start was given
  /// up; `relay` is nil when a move to the voice-only login ended before
  /// opening anything.
  private func openExited(_ id: UUID, _ relay: (any LiveRelayChannel)?, opened: Bool) {
    if openingId == id { opening = nil; openingId = nil }
    guard active != id else { return }
    let release = releaseAfterOpen.removeValue(forKey: id)
    // Opened after the start was given up or ended. Unlocked, close it on
    // the Mac. Locked, only drop it here, since a close would bring the
    // voice-only connection back up; the Mac ends a session nobody listens
    // to after its own grace window.
    if opened, let relay { if release != nil { relay.cancel() } else { relay.send(.close) } }
    if let release { owe(release) }
    settleLocked()
  }

  /// A refused login is kept over a later plain release: it is what makes
  /// the iPhone forget that login.
  private func owe(_ problem: LiveUnavailable?) {
    if owedRelease == .some(.needsUnlock) { return }
    owedRelease = .some(problem)
  }

  /// Lets the voice-only connection go once, when no open is still in flight
  /// and no newer start or locked session is using it; a locked session
  /// releases it itself when it ends.
  private func settleLocked() {
    guard let problem = owedRelease, releaseAfterOpen.isEmpty, starting == nil, !(activeIsLocked && active != nil) else { return }
    owedRelease = nil
    routes.lockedEnded(problem)
  }

  private func refuse(_ problem: LiveUnavailable, _ why: String) -> WatchLiveAnswer {
    Self.log.error("watch live start refused: \(problem.rawValue, privacy: .public), \(why, privacy: .public)")
    return .failed(problem)
  }

  /// Ends the open session and logs why with its length.
  public func end(_ cause: LiveEndCause = .phoneEnded) {
    if active != nil {
      let seconds = began.map { Int((ContinuousClock.now - $0).components.seconds) } ?? 0
      lastEnded = Ended(cause: cause, seconds: seconds)
      Self.log.info("watch live ended: \(cause.rawValue, privacy: .public) after \(seconds, privacy: .public) s")
    }
    began = nil
    let openInFlight = opening != nil && openingId == active
    opening?.cancel()
    starting = nil
    expiry?.cancel()
    expiry = nil
    let ended = active
    channel?.send(.close)
    channel = nil
    active = nil
    activeRequest = nil
    activeMachine = nil
    handover = nil
    held = []
    terminal = nil
    retained = nil
    pending.removeAll()
    quietUntil = .now
    if let ended, activeIsLocked {
      if openInFlight { releaseAfterOpen[ended] = lockedProblem } else { owe(lockedProblem) }
    }
    activeIsLocked = false
    lockedProblem = nil
    settleLocked()
    report()
  }
}
