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

    public init(isLocked: @escaping () -> Bool, full: @escaping () -> (any VoiceRpc)?, lockedEnabled: @escaping () -> Bool, lockedReady: @escaping () async -> (any VoiceRpc)?, lockedEnded: @escaping (LiveUnavailable?) -> Void) {
      self.isLocked = isLocked
      self.full = full
      self.lockedEnabled = lockedEnabled
      self.lockedReady = lockedReady
      self.lockedEnded = lockedEnded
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
  /// How long the Mac may take to open a session. With the route's own waits
  /// the reply still reaches the Watch inside its 20 seconds (1742 AC-02).
  private let startLimit: Duration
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

  public init(routes: Routes, selectedVoice: @escaping () -> String?, startLimit: Duration = .seconds(12), makeChannel: @escaping (any VoiceRpc) -> any LiveRelayChannel = { RpcLiveRelayChannel(rpc: $0) }) {
    self.startLimit = startLimit
    self.selectedVoice = selectedVoice
    self.routes = routes
    self.makeChannel = makeChannel
  }

  public func handle(_ packet: WatchLivePacket) async -> WatchLiveAnswer {
    switch packet {
    case let .start(id, locale):
      // One session at a time, reserved before any wait, so a second start,
      // an end or iOS suspending during a cold wake never opens a stray one.
      guard active == nil, starting == nil else { return refuse(.unreachable, "another session is open") }
      suspended = nil
      starting = id
      defer { if starting == id { starting = nil } }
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
        // Bounded: a Mac that never answers still gets the Watch a reply.
        let info = try await WatchLiveLimit.run(startLimit) { [weak self] in
          let info = try await relay.open(request) { [weak self] event in
            guard self?.active == id else { return }
            self?.receive(event)
          }
          // Opened after the start was given up or ended: close it.
          if self?.active != id { relay.send(.close) }
          return info
        }
        guard active == id else { return refuse(takeSuspended(id) ? .phoneSuspended : .unreachable, "ended while the Mac was opening") }
        armExpiry(.seconds(8))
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
      guard active == id, messages.count <= VoiceMethod.sendMax else { return .failed(.unreachable) }
      // Opened on the full session and now locked: never carried over to
      // the voice-only login. It ends; the watch may start a fresh one.
      if !activeIsLocked, routes.isLocked() { end(.phoneLocked); return .failed(.needsUnlock) }
      // Talk while locked turned off during a locked session: it ends now.
      if activeIsLocked, !routes.lockedEnabled() { end(.phoneLocked); return .failed(.lockedDisabled) }
      armExpiry(.seconds(8))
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
      // The Watch stopped asking: out of reach, asleep or closed.
      self?.end(.watchSilent)
    }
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
    starting = nil
    expiry?.cancel()
    expiry = nil
    let wasActive = active != nil
    channel?.send(.close)
    channel = nil
    active = nil
    pending.removeAll()
    quietUntil = .now
    if wasActive, activeIsLocked { routes.lockedEnded(lockedProblem) }
    activeIsLocked = false
    lockedProblem = nil
  }
}
