import Foundation
import SWCSync
import SWCTransport

/// `LiveRelayChannel` over the machine's voice calls (1690 contract 4.3):
/// `voice.liveStart`, then `voice.liveStream` at once, uplink batched into
/// `voice.liveSend` with one call in flight, `close` to hang up.
@MainActor
public final class RpcLiveRelayChannel: LiveRelayChannel {
  public struct Timing: Sendable {
    /// Frames per `voice.liveSend` when the line keeps up (100 ms).
    public var batch = 5
    /// A short batch goes up after this long anyway.
    public var flushAfter: Duration = .milliseconds(100)
    /// The machine keeps a session this long for a lost phone.
    public var grace: Duration = .seconds(20)
    public var retryDelay: Duration = .milliseconds(250)
    /// Audio held while the line is down; older frames are dropped first.
    public var maxQueued = 250
    public init() {}
  }

  private let rpc: any VoiceRpc
  private let timing: Timing
  private let sleep: @Sendable (Duration) async throws -> Void
  private var sessionId: String?
  private var onMessage: (@MainActor (LiveDownlink) -> Void)?
  private var queue: [LiveUplink] = []
  private var sending = false
  private var flush: Task<Void, Never>?
  private var listen: Task<Void, Never>?
  private var ended = false
  private var closing = false

  public init(rpc: any VoiceRpc, timing: Timing = Timing(), sleep: @escaping @Sendable (Duration) async throws -> Void = { try await Task.sleep(for: $0) }) {
    self.rpc = rpc
    self.timing = timing
    self.sleep = sleep
  }

  public func open(_ request: LiveSessionRequest, onMessage: @escaping @MainActor (LiveDownlink) -> Void) async throws -> LiveSessionInfo {
    let info: LiveSessionInfo
    do {
      info = try await startRetrying(request)
    } catch let error as ServerError {
      throw Self.cause(error)
    } catch TransportError.needsRepair {
      // A voice login the machine refused, or none saved.
      throw LiveUnavailable.needsUnlock
    }
    sessionId = info.sessionId
    self.onMessage = onMessage
    ended = false
    closing = false
    listen = Task { [weak self] in await self?.follow(info.sessionId) }
    return info
  }

  public func send(_ message: LiveUplink) {
    guard sessionId != nil, !ended, !closing else { return }
    if case .close = message { closing = true }
    if case .interrupt = message {
      // Ahead of queued audio, and never behind a send in flight (1886 AC-04).
      if sending, let id = sessionId { return sendInterrupt(id) }
      queue.insert(message, at: 0)
    } else {
      queue.append(message)
    }
    trim()
    pump()
  }

  /// An interrupt on its own call while audio is in flight. One that fails
  /// is tried again only while it is still about the same reply: a late one
  /// would stop the answer that came after.
  private func sendInterrupt(_ id: String) {
    let asked = ContinuousClock.now
    Task { [weak self, rpc] in
      do {
        _ = try await rpc.call(VoiceMethod.liveSend, LiveSendInput(sessionId: id, messages: [.interrupt]), as: LiveSendResult.self)
      } catch {
        guard let self, self.sessionId == id, !self.ended, !self.closing else { return }
        switch error {
        case is CancellationError: self.endAfterCancellation()
        case let error as ServerError: self.deliver(.ended(reason: Self.cause(error).rawValue))
        case TransportError.needsRepair: self.deliver(.ended(reason: LiveUnavailable.needsUnlock.rawValue))
        default:
          guard ContinuousClock.now - asked < Self.interruptRetryWindow else { return }
          self.queue.insert(.interrupt, at: 0)
          self.pump()
        }
      }
    }
  }
  static let interruptRetryWindow: Duration = .seconds(1)

  public func cancel() {
    finish()
  }

  // MARK: - Start

  /// A retry with the same `turnId` returns the session already open.
  private func startRetrying(_ request: LiveSessionRequest) async throws -> LiveSessionInfo {
    let deadline = ContinuousClock.now + timing.grace
    while true {
      // A start its caller gave up is not sent again: a late one reaching the
      // machine would end the session a newer start opened (1742).
      try Task.checkCancellation()
      do {
        return try await rpc.call(VoiceMethod.liveStart, request, as: LiveSessionInfo.self)
      } catch let error as TransportError where ContinuousClock.now < deadline && Self.isTransient(error) {
        try await sleep(timing.retryDelay)
      }
    }
  }

  // MARK: - Downlink

  /// Follows the stream and subscribes again within the grace window after a drop.
  private func follow(_ id: String) async {
    var droppedAt: ContinuousClock.Instant?
    while !Task.isCancelled, !ended {
      do {
        let values = try await rpc.stream(VoiceMethod.liveStream, .from(LiveSessionRef(sessionId: id)))
        for try await value in values {
          droppedAt = nil
          guard let message = try? value.decode(LiveDownlink.self) else { continue }
          deliver(message)
          if case .ended = message { return }
        }
      } catch is CancellationError {
        // A revoked login can cancel the stream without cancelling this
        // task. In silence there may never be an upload to end capture.
        guard !Task.isCancelled, !ended, sessionId == id else { return }
        return endAfterCancellation()
      } catch let error as ServerError {
        // `not-found` and refusals are final: the session is gone for this phone.
        deliver(.ended(reason: Self.cause(error).rawValue))
        return
      } catch TransportError.needsRepair {
        // The machine refused the login on reconnect: a removed phone.
        deliver(.ended(reason: LiveUnavailable.needsUnlock.rawValue))
        return
      } catch {}
      guard !Task.isCancelled, !ended else { return }
      let start = droppedAt ?? ContinuousClock.now
      droppedAt = start
      if ContinuousClock.now - start >= timing.grace {
        deliver(.ended(reason: LiveUnavailable.unreachable.rawValue))
        return
      }
      try? await sleep(timing.retryDelay)
    }
  }

  private func deliver(_ message: LiveDownlink) {
    guard !ended else { return }
    if case .ended = message {
      let handler = onMessage
      finish()
      handler?(message)
      return
    }
    onMessage?(message)
  }

  // MARK: - Uplink

  private func pump() {
    guard !sending, sessionId != nil, !queue.isEmpty else { return }
    let urgent = queue.contains { if case .audio = $0 { false } else { true } }
    guard urgent || queue.count >= timing.batch else {
      if flush == nil {
        flush = Task { [weak self, sleep, timing] in
          try? await sleep(timing.flushAfter)
          guard !Task.isCancelled else { return }
          self?.flush = nil
          self?.sendNow()
        }
      }
      return
    }
    sendNow()
  }

  private func sendNow() {
    guard !sending, let id = sessionId, !ended, !queue.isEmpty else { return }
    flush?.cancel()
    flush = nil
    let batch = Array(queue.prefix(VoiceMethod.sendMax))
    queue.removeFirst(batch.count)
    sending = true
    // Held strongly: a hang-up's `close` still goes up after the turn lets go.
    Task { await self.deliver(batch, to: id) }
  }

  /// One `voice.liveSend`, sent again after a transient failure (the machine
  /// drops seqs it already has) until the grace window runs out.
  private func deliver(_ batch: [LiveUplink], to id: String) async {
    let started = ContinuousClock.now
    while true {
      do {
        let result = try await rpc.call(VoiceMethod.liveSend, LiveSendInput(sessionId: id, messages: batch), as: LiveSendResult.self)
        sending = false
        guard sessionId == id else { return }
        if batch.contains(.close) { return finish() }
        queue.removeAll { if case let .audio(seq, _) = $0 { seq < result.nextSeq } else { false } }
        return pump()
      } catch is CancellationError {
        // A released voice login cannot recover. Never spend the network
        // grace period retrying it. End any turn still capturing audio.
        sending = false
        guard sessionId == id else { return }
        return endAfterCancellation()
      } catch let error as ServerError {
        sending = false
        guard sessionId == id else { return }
        if batch.contains(.close) { return finish() }
        return deliver(.ended(reason: Self.cause(error).rawValue))
      } catch TransportError.needsRepair {
        sending = false
        guard sessionId == id else { return }
        return deliver(.ended(reason: LiveUnavailable.needsUnlock.rawValue))
      } catch {
        guard sessionId == id, !ended else { sending = false; return }
        if ContinuousClock.now - started >= timing.grace {
          sending = false
          return deliver(.ended(reason: LiveUnavailable.unreachable.rawValue))
        }
        try? await sleep(timing.retryDelay)
        guard sessionId == id, !ended else { sending = false; return }
      }
    }
  }

  /// Keeps the newest audio while the line is down; control messages stay.
  private func trim() {
    var excess = queue.count - timing.maxQueued
    guard excess > 0 else { return }
    queue.removeAll { message in
      guard excess > 0, case .audio = message else { return false }
      excess -= 1
      return true
    }
  }

  private func endAfterCancellation() {
    if closing { return finish() }
    deliver(.ended(reason: LiveUnavailable.unreachable.rawValue))
  }

  private func finish() {
    ended = true
    sessionId = nil
    onMessage = nil
    queue = []
    flush?.cancel()
    flush = nil
    listen?.cancel()
    listen = nil
  }

  /// Why a refused call ends the turn. The owner's locked-phone switch reads
  /// as `lockedOff`; any other refusal of the login (a removed phone, an
  /// expired voice login) as `needsUnlock`, and the phone drops the login.
  static func cause(_ error: ServerError) -> LiveUnavailable {
    if VoiceLockedPhone.isSwitchedOff(error) { return .lockedOff }
    if let refusal = VoiceConverseError(error) { return refusal.unavailable }
    if case .authorization = error.kind { return .needsUnlock }
    return .unreachable
  }

  static func isTransient(_ error: TransportError) -> Bool {
    switch error {
    case .closed, .timedOut, .unreachable: true
    default: false
    }
  }
}

/// `voice.status` from the machine. A machine that answers with an error
/// (no such call, refused) reads as unavailable; one that cannot be reached
/// gives no answer.
@MainActor
public final class RpcVoiceStatusSource: VoiceStatusSource {
  private let rpc: any VoiceRpc
  public init(rpc: any VoiceRpc) { self.rpc = rpc }

  public func voiceStatus() async -> VoiceStatus? {
    switch await voiceAnswer() {
    case let .answered(status): status
    case .failed: .unavailable
    case .none: nil
    }
  }

  public func voiceAnswer() async -> VoiceStatusAnswer {
    do {
      return .answered(try await rpc.call(VoiceMethod.status, .object([:])).decode(VoiceStatus.self))
    } catch is ServerError {
      return .failed
    } catch is DecodingError {
      return .failed
    } catch {
      return .none
    }
  }
}
