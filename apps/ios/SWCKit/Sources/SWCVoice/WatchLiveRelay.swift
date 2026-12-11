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
/// checks; never on the full session. A session opened unlocked is never
/// carried over to the locked login: it ends when the phone locks, and the
/// watch starts a fresh, limited one.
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

    public init(isLocked: @escaping () -> Bool, full: @escaping () -> (any VoiceRpc)?, lockedEnabled: @escaping () -> Bool, lockedReady: @escaping () async -> (any VoiceRpc)?, lockedEnded: @escaping (LiveUnavailable?) -> Void, pickMachine: @escaping () async -> Void = {}) {
      self.isLocked = isLocked
      self.full = full
      self.lockedEnabled = lockedEnabled
      self.lockedReady = lockedReady
      self.lockedEnded = lockedEnded
      self.pickMachine = pickMachine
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
  private var pending: [LiveDownlink] = []
  private var expiry: Task<Void, Never>?
  private var quietUntil = ContinuousClock.now
  /// The session iOS suspended, reported once on its next exchange.
  private var suspended: UUID?
  /// The session waiting for its route, reserved so nothing else starts.
  private var starting: UUID?

  public init(routes: Routes, selectedVoice: @escaping () -> String?, startLimit: Duration = .seconds(13), silenceLimit: Duration = .seconds(8), makeChannel: @escaping (any VoiceRpc) -> any LiveRelayChannel = { RpcLiveRelayChannel(rpc: $0) }) {
    self.startLimit = startLimit
    self.silenceLimit = silenceLimit
    self.selectedVoice = selectedVoice
    self.routes = routes
    self.makeChannel = makeChannel
  }

  /// `arrived` is when the packet reached the iPhone, before any wait its
  /// caller made; the start's one deadline counts from there.
  public func handle(_ packet: WatchLivePacket, arrived: ContinuousClock.Instant = .now) async -> WatchLiveAnswer {
    switch packet {
    case let .start(id, locale):
      let deadline = arrived + startLimit
      // One session at a time, reserved before any wait, so a second start,
      // an end or iOS suspending during a cold wake never opens a stray one.
      guard active == nil, starting == nil else { return refuse(.unreachable, "another session is open") }
      suspended = nil
      lapsed = nil
      starting = id
      defer {
        if starting == id { starting = nil }
        settleLocked()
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
      active = id
      activeIsLocked = locked
      lockedProblem = nil
      channel = relay
      began = .now
      armExpiry(.seconds(30))
      Self.log.info("watch live start: \(locked ? "locked" : "unlocked", privacy: .public)")
      do {
        let request = LiveSessionRequest(turnId: id.uuidString, locale: locale, surface: .watch, voice: selectedVoice())
        // Bounded by what is left of the start's one deadline: a Mac that
        // never answers still gets the Watch a reply, and the open is
        // cancelled so it cannot land on the Mac after a newer start.
        let left = deadline - ContinuousClock.now
        guard left > .zero else { throw WatchLiveLimit.TimedOut() }
        openingId = id
        let info = try await WatchLiveLimit.run(left, onTask: { [weak self] in self?.opening = $0 }) { [weak self] in
          do {
            let info = try await relay.open(request) { [weak self] event in
              guard self?.active == id else { return }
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
      // iOS ended background time under this session: say so, so the watch
      // can start a fresh one rather than report a lost Mac.
      if id == suspended { suspended = nil; return .failed(.phoneSuspended) }
      // Given up because the Watch went silent: the link lapsed, not the Mac.
      if id == lapsed { lapsed = nil; return .failed(.phoneUnreachable) }
      guard active == id, messages.count <= VoiceMethod.sendMax else { return .failed(.unreachable) }
      // Opened on the full session and now locked: never carried over to
      // the voice-only login. It ends; the watch may start a fresh one.
      if !activeIsLocked, routes.isLocked() { end(.phoneLocked); return .failed(.needsUnlock) }
      // Talk while locked turned off during a locked session: it ends now.
      if activeIsLocked, !routes.lockedEnabled() { end(.phoneLocked); return .failed(.lockedDisabled) }
      armExpiry(silenceLimit)
      for message in messages {
        if case .interrupt = message {
          pending.removeAll { if case .audio = $0 { true } else { false } }
          quietUntil = .now + .milliseconds(300)
        }
        channel?.send(message)
      }
      let batch = Array(pending.prefix(6))
      pending.removeFirst(batch.count)
      for event in batch {
        guard case let .ended(reason) = event else { continue }
        lockedProblem = LiveUnavailable.ended(reason)
        end(LiveEndCause(ended: lockedProblem))
        break
      }
      return .messages(batch)
    case let .end(id):
      if active == id { end(.user) }
      if starting == id { starting = nil }
      return .messages([])
    }
  }

  public var isActive: Bool { active != nil || starting != nil }

  /// iOS is taking the iPhone's background time back: end the session
  /// cleanly and tell the watch on its next exchange (1702 T-08). Never
  /// extends background time.
  public func suspend() {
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

  /// The Mac's open returned or threw, possibly after its start was given up.
  private func openExited(_ id: UUID, _ relay: any LiveRelayChannel, opened: Bool) {
    if openingId == id { opening = nil; openingId = nil }
    guard active != id else { return }
    let release = releaseAfterOpen.removeValue(forKey: id)
    // Opened after the start was given up or ended. Unlocked, close it on
    // the Mac. Locked, only drop it here, since a close would bring the
    // voice-only connection back up; the Mac ends a session nobody listens
    // to after its own grace window.
    if opened { if release != nil { relay.cancel() } else { relay.send(.close) } }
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
    pending.removeAll()
    quietUntil = .now
    if let ended, activeIsLocked {
      if openInFlight { releaseAfterOpen[ended] = lockedProblem } else { owe(lockedProblem) }
    }
    activeIsLocked = false
    lockedProblem = nil
    settleLocked()
  }
}
