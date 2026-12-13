import Foundation
import SWCLiveAudio

/// Where the Watch's link to the iPhone stalled or broke (1742 AC-02).
public enum WatchLiveStall: Error, Hashable, Sendable {
  /// The iPhone gave no reply within the limit, in seconds.
  case noReply(seconds: Int)
  /// WatchConnectivity refused or lost the message; `code` is its `WCError` code.
  case link(domain: String, code: Int)
  /// The Watch's WatchConnectivity session never activated.
  case notActivated
}

/// Runs `work` and gives up waiting after `limit`, cancelling it. Work that
/// cannot be cancelled (a WatchConnectivity send) has its late answer dropped.
@MainActor
public enum WatchLiveLimit {
  public struct TimedOut: Error { public init() {} }

  private final class Gate<Value: Sendable> {
    var waiting: CheckedContinuation<Value, any Error>?
    func finish(_ result: Result<Value, any Error>) {
      waiting?.resume(with: result)
      waiting = nil
    }
  }

  /// `onTask` receives the running work, so its owner can cancel it early.
  public static func run<Value: Sendable>(_ limit: Duration, onTask: ((Task<Void, Never>) -> Void)? = nil, _ work: @escaping @MainActor () async throws -> Value) async throws -> Value {
    let gate = Gate<Value>()
    return try await withCheckedThrowingContinuation { continuation in
      gate.waiting = continuation
      var timer: Task<Void, Never>?
      let running = Task {
        let result: Result<Value, any Error>
        do { result = .success(try await work()) } catch { result = .failure(error) }
        timer?.cancel()
        gate.finish(result)
      }
      timer = Task {
        do { try await Task.sleep(for: limit) } catch { return }
        gate.finish(.failure(TimedOut()))
        running.cancel()
      }
      onTask?(running)
    }
  }
}

@MainActor
public final class WatchLiveChannel: LiveRelayChannel {
  private let exchange: @Sendable (WatchLivePacket) async throws -> WatchLiveAnswer
  private let startLimit: Duration
  private let exchangeLimit: Duration

  private let recoveryLimit: Duration
  private var recovering = false
  private var retry: Task<Void, Never>?
  private var woke = false
  public var record: ((WatchLiveTrace.Kind, Int) -> Void)?

  public func reachabilityChanged(_ reachable: Bool) {
    guard !closed else { return }
    record?(.reachable, reachable ? 1 : 0)
    woke = reachable
    if reachable { retry?.cancel() }
  }
  public var onRecoveryChange: ((Bool) -> Void)?

  /// Recovery includes the original exchange and fits inside the phone's
  /// 12-second silence limit. A start is never retried.
  public init(startLimit: Duration = .seconds(20), exchangeLimit: Duration = .seconds(6), recoveryLimit: Duration = .seconds(10), exchange: @escaping @Sendable (WatchLivePacket) async throws -> WatchLiveAnswer) {
    self.recoveryLimit = recoveryLimit
    self.exchange = exchange
    self.startLimit = startLimit
    self.exchangeLimit = exchangeLimit
  }

  private let id = UUID()
  private var queue: [LiveUplink] = []
  private var loop: Task<Void, Never>?
  private var closed = false
  private var generation = 0

  /// Why the link to the iPhone failed, when it did; nil when the iPhone
  /// answered and gave its own reason.
  public private(set) var stall: WatchLiveStall?

  public func open(_ request: LiveSessionRequest, onMessage: @escaping @MainActor (LiveDownlink) -> Void) async throws -> LiveSessionInfo {
    let answer: WatchLiveAnswer
    do {
      answer = try await bounded(.start(id, locale: request.locale ?? Locale.current.identifier), limit: startLimit)
    } catch {
      // The iPhone may still open a session from a start it got late.
      hangUp()
      throw note(error, limit: startLimit)
    }
    // Refused: the iPhone holds no session, so there is nothing to end.
    if case let .failed(problem) = answer { closed = true; throw problem }
    guard case let .started(info) = answer, !closed, !Task.isCancelled else {
      // Hung up while connecting: that end may have reached the iPhone
      // before the start did, so the session it then opened is ended again.
      if closed { sendEnd() } else { hangUp() }
      throw LiveUnavailable.unreachable
    }
    loop = Task {
      do {
        var delay = Duration.milliseconds(60)
        while !Task.isCancelled {
          try await Task.sleep(for: delay)
          let began = ContinuousClock.now
          woke = false
          record?(.queue, queue.count)
          let batch = Array(queue.prefix(VoiceMethod.sendMax))
          queue.removeFirst(batch.count)
          let sent = generation
          let result = try await exchangeOnce(batch)
          guard !closed else { return }
          let elapsed = ContinuousClock.now - began
          record?(.exchangeMS, WatchLiveTrace.milliseconds(elapsed))
          delay = max(.milliseconds(10), .milliseconds(60) - elapsed)
          if case let .failed(problem) = result { throw problem }
          guard case let .messages(messages) = result else { throw LiveUnavailable.unreachable }
          for event in messages {
            guard !closed else { return }
            if case .audio = event, generation != sent { continue }
            onMessage(event)
            if case .ended = event { closed = true; loop = nil; return }
          }
        }
      } catch {
        if !closed {
          hangUp()
          onMessage(.ended(reason: note(error, limit: exchangeLimit).rawValue))
        }
      }
    }
    return info
  }

  private func transient(_ error: any Error) -> Bool {
    if error is WatchLiveLimit.TimedOut { return true }
    // WCError: not reachable, reply failed/timed out, delivery failed.
    guard case let WatchLiveStall.link(domain, code) = error else { return false }
    return domain == "WCErrorDomain" && [7007, 7011, 7012, 7014].contains(code)
  }

  private func exchangeOnce(_ batch: [LiveUplink]) async throws -> WatchLiveAnswer {
    let deadline = ContinuousClock.now + recoveryLimit
    do {
      return try await bounded(.exchange(id, batch), limit: exchangeLimit)
    } catch {
      guard !closed, transient(error) else { throw error }
      // A lost reply says nothing about whether the phone processed the
      // batch. Never resend it or forward speech queued during the outage.
      record?(.lost, Self.code(error))
      // Repeat only the stop-output control, never speech. Numbered peers
      // deduplicate it. Discard stale audio even on an older companion.
      let interrupt = batch.contains(.interrupt)
      if interrupt { generation += 1 }
      recovering = true
      // An interrupt still in the queue was never sent. Preserve it so
      // later audio from that answer cannot restart after the empty poll.
      queue.removeAll { if case .audio = $0 { true } else { false } }
      onRecoveryChange?(true)
      while !closed, ContinuousClock.now < deadline {
        if !woke {
          let wait = Task { try? await Task.sleep(for: min(.milliseconds(300), deadline - .now)); return }
          retry = wait
          await wait.value
          retry = nil
        }
        woke = false
        let remaining = deadline - ContinuousClock.now
        guard !closed, remaining > .zero else { break }
        do {
          let answer = try await bounded(.exchange(id, interrupt ? [.interrupt] : []), limit: min(remaining, .milliseconds(1500)))
          guard !closed, ContinuousClock.now < deadline else { break }
          if case .messages = answer {
            record?(.recovered, 1)
            recovering = false
            onRecoveryChange?(false)
          }
          return answer
        } catch let probeError {
          record?(.probe, Self.code(probeError))
          guard transient(probeError) else { throw probeError }
        }
      }
      throw error
    }
  }

  private static func code(_ error: any Error) -> Int {
    if case let WatchLiveStall.link(_, code) = error { return code }
    return error is WatchLiveLimit.TimedOut ? -1 : (error as NSError).code
  }

  private func bounded(_ packet: WatchLivePacket, limit: Duration) async throws -> WatchLiveAnswer {
    try await WatchLiveLimit.run(limit) { [exchange, weak self] in
      guard self?.closed == false else { throw CancellationError() }
      return try await exchange(packet)
    }
  }

  /// Keeps a link failure for the Watch's message and reads it as the cause.
  private func note(_ error: any Error, limit: Duration) -> LiveUnavailable {
    if let problem = error as? LiveUnavailable { return problem }
    if error is WatchLiveLimit.TimedOut {
      stall = .noReply(seconds: Int(limit.components.seconds))
    } else if let known = error as? WatchLiveStall {
      stall = known
    } else {
      let failure = error as NSError
      stall = .link(domain: failure.domain, code: failure.code)
    }
    return .phoneUnreachable
  }

  public func send(_ message: LiveUplink) {
    guard !closed else { return }
    switch message {
    case .close: hangUp()
    case .interrupt:
      generation += 1
      queue.removeAll { if case .interrupt = $0 { true } else { false } }
      queue.insert(.interrupt, at: 0)
    case .audio:
      guard !recovering else { return }
      if queue.count >= 50, let first = queue.firstIndex(where: { if case .audio = $0 { true } else { false } }) {
        record?(.dropped, 1)
        queue.remove(at: first)
      }
      queue.append(message)
    }
  }

  public func cancel() { hangUp() }

  private func hangUp() {
    // Already over: a second end would only wake the iPhone again.
    guard !closed else { return }
    closed = true
    retry?.cancel()
    loop?.cancel()
    loop = nil
    queue.removeAll()
    sendEnd()
  }

  private func sendEnd() {
    let id = id
    Task { [exchange] in _ = try? await exchange(.end(id)) }
  }

}
