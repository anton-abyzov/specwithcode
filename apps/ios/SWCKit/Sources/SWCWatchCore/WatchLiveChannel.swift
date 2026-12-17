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
  private let pollInterval: Duration
  private var recoveryDeadline: ContinuousClock.Instant?
  private var recovering: Bool { recoveryDeadline != nil }
  private var linkRevision = 0
  private var sceneActive = true
  private var screenDimmed = false
  /// Either leaving the active scene or dimming Always-On Display starts
  /// quiet-call battery conservation without pausing active link recovery (1907).
  private var conserving: Bool { !sceneActive || screenDimmed }
  private var reachable: Bool?
  private var canProbe: Bool { sceneActive && reachable != false }
  private var retry: Task<Void, Never>?
  public func sceneChanged(active: Bool, dimmed: Bool = false) {
    guard !closed, sceneActive != active || screenDimmed != dimmed else { return }
    let wasConserving = conserving
    let activeChanged = sceneActive != active
    if activeChanged { linkRevision += 1 }
    sceneActive = active
    screenDimmed = dimmed
    if conserving != wasConserving {
      wristDown = conserving ? .now : nil
      if !conserving { pace?.cancel() }
    }
    if activeChanged, canProbe { retry?.cancel() }
  }
  public var record: ((WatchLiveTrace.Kind, Int) -> Void)?

  public func reachabilityChanged(_ reachable: Bool) {
    guard !closed else { return }
    record?(.reachable, reachable ? 1 : 0)
    guard self.reachable != reachable else { return }
    linkRevision += 1
    self.reachable = reachable
    if !reachable, loop != nil { pause(until: .now + recoveryLimit) }
    if canProbe { retry?.cancel() }
  }
  public var onRecoveryChange: ((Bool) -> Void)?

  /// Recovery includes the original exchange and fits inside the phone's
  /// 12-second silence limit. A start is never retried.
  ///
  /// With the wrist down or screen dimmed and nothing said for ten seconds the
  /// link is asked twice a second, not ten times: each exchange wakes both
  /// radios (1883, 1907). Speech ends that wait at once, so only an answer can
  /// start 0.4 s later.
  static func interval(base: Duration, idle: Duration, active: Bool = true, idlePaceDelay: Duration = .seconds(10)) -> Duration {
    guard base == .milliseconds(60) else { return base }
    if !active, idle >= idlePaceDelay { return .milliseconds(500) }
    return idle >= .seconds(2) ? .milliseconds(100) : base
  }

  public init(startLimit: Duration = .seconds(20), exchangeLimit: Duration = .seconds(6), recoveryLimit: Duration = .seconds(10), pollInterval: Duration = .milliseconds(60), wristDownLimit: Duration = .seconds(180), idlePaceDelay: Duration = .seconds(10), exchange: @escaping @Sendable (WatchLivePacket) async throws -> WatchLiveAnswer) {
    self.pollInterval = pollInterval
    self.wristDownLimit = wristDownLimit
    self.idlePaceDelay = idlePaceDelay
    self.recoveryLimit = recoveryLimit
    self.exchange = exchange
    self.startLimit = startLimit
    self.exchangeLimit = exchangeLimit
  }

  /// Background audio keeps the microphone, the processor and both radios
  /// awake while a conversation runs. With the wrist down or screen dimmed and
  /// no words either way for this long nobody is in it, whatever the room
  /// sounds like (1883, 1907).
  private struct QuietCutoffReached: Error {}
  private let wristDownLimit: Duration
  private let idlePaceDelay: Duration
  private var wristDown: ContinuousClock.Instant?
  private var lastWords = ContinuousClock.now
  private var pace: Task<Void, Never>?
  /// The Watch ended the conversation by itself at `wristDownLimit`.
  public private(set) var endedWristDown = false

  private var quietDeadline: ContinuousClock.Instant? {
    wristDown.map { max($0, lastWords) + wristDownLimit }
  }

  private func quietCutoffReached(at now: ContinuousClock.Instant = .now) -> Bool {
    guard let quietDeadline else { return false }
    return now >= quietDeadline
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
    guard reachable != false else {
      hangUp()
      throw LiveUnavailable.phoneUnreachable
    }
    lastWords = .now
    loop = Task {
      do {
        var delay = pollInterval
        var lastTraffic = ContinuousClock.now
        while !Task.isCancelled {
          await rest(delay)
          try Task.checkCancellation()
          let began = ContinuousClock.now
          if quietCutoffReached(at: began) {
            endedWristDown = true
            hangUp()
            onMessage(.ended(reason: nil))
            return
          }
          record?(.queue, queue.count)
          let batch = Array(queue.prefix(VoiceMethod.sendMax))
          queue.removeFirst(batch.count)
          let sent = generation
          let result = try await exchangeOnce(batch, sent: sent)
          guard !closed else { return }
          let elapsed = ContinuousClock.now - began
          record?(.exchangeMS, WatchLiveTrace.milliseconds(elapsed))
          if case let .failed(problem) = result { throw problem }
          guard case let .messages(messages) = result else { throw LiveUnavailable.unreachable }
          if !batch.isEmpty || !messages.isEmpty || !queue.isEmpty { lastTraffic = .now }
          // Downlink arrives only in a reply. Bound the extra wait to 40 ms
          // until a companion can signal when the first audio is ready.
          let interval = Self.interval(base: pollInterval, idle: began - lastTraffic, active: !conserving, idlePaceDelay: idlePaceDelay)
          delay = max(.milliseconds(10), interval - elapsed)
          for event in messages {
            guard !closed else { return }
            if case .audio = event, generation != sent { continue }
            lastWords = .now
            onMessage(event)
            if case .ended = event { closed = true; loop = nil; return }
          }
        }
      } catch is QuietCutoffReached {
        if !closed {
          endedWristDown = true
          hangUp()
          onMessage(.ended(reason: nil))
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

  private func pause(until deadline: ContinuousClock.Instant) {
    if let current = recoveryDeadline {
      recoveryDeadline = min(current, deadline)
      return
    }
    recoveryDeadline = deadline
    queue.removeAll { if case .audio = $0 { true } else { false } }
    onRecoveryChange?(true)
  }

  /// Waits for the next exchange. Speech, Stop or a raised wrist ends a long wait.
  private func rest(_ duration: Duration) async {
    guard duration > .milliseconds(100) else { try? await Task.sleep(for: duration); return }
    let wait = Task { try? await Task.sleep(for: duration); return }
    pace = wait
    await wait.value
    pace = nil
  }

  private func waitForProbe(_ duration: Duration) async {
    let wait = Task { try? await Task.sleep(for: duration); return }
    retry = wait
    await wait.value
    retry = nil
  }

  private func hasDeliverableEvents(_ messages: [LiveDownlink], sent: Int) -> Bool {
    messages.contains { event in
      if case .audio = event, generation != sent { return false }
      return true
    }
  }

  private func exchangeOnce(_ batch: [LiveUplink], sent: Int) async throws -> WatchLiveAnswer {
    let limit = ContinuousClock.now + recoveryLimit
    var failure: any Error = LiveUnavailable.phoneUnreachable
    var interrupt = batch.contains(.interrupt)
    if !recovering {
      do {
        let answer = try await bounded(.exchange(id, batch), limit: exchangeLimit)
        // Reachability may have dropped while this earlier reply was in flight.
        guard recovering, answer.canContinue else { return answer }
        interrupt = false
      } catch {
        guard !closed, transient(error) else { throw error }
        if quietCutoffReached() { throw QuietCutoffReached() }
        failure = error
        record?(.lost, Self.code(error))
        if interrupt { generation += 1 }
        pause(until: limit)
      }
    }

    // No timer polls during an inactive outage. Either callback can arrive
    // first. A wake is only permission to check the original session.
    guard let deadline = recoveryDeadline else {
      if !closed, quietCutoffReached() { throw QuietCutoffReached() }
      throw failure
    }
    let backoff = [300, 600, 1200, 2400, 4200]
    for delay in backoff {
      guard !closed, deadline > .now else { break }
      if quietCutoffReached() { throw QuietCutoffReached() }
      if canProbe {
        var wait = min(.milliseconds(delay), deadline - .now)
        if let quiet = quietDeadline { wait = min(wait, max(.zero, quiet - .now)) }
        if wait > .zero { await waitForProbe(wait) }
      }
      while !closed, !canProbe, deadline > .now {
        if quietCutoffReached() { throw QuietCutoffReached() }
        var wait = deadline - .now
        if let quiet = quietDeadline { wait = min(wait, max(.zero, quiet - .now)) }
        guard wait > .zero else { throw QuietCutoffReached() }
        await waitForProbe(wait)
      }
      if quietCutoffReached() { throw QuietCutoffReached() }
      let remaining = deadline - ContinuousClock.now
      guard !closed, remaining > .zero else { break }
      // Never replay speech. Only a lost stop-output control is idempotent.
      let revision = linkRevision
      let packet = WatchLivePacket.exchange(id, interrupt ? [.interrupt] : [])
      let answer: WatchLiveAnswer
      do {
        answer = try await bounded(packet, limit: min(remaining, .milliseconds(1500)))
      } catch {
        record?(.probe, Self.code(error))
        if quietCutoffReached() { throw QuietCutoffReached() }
        guard transient(error) else { throw error }
        failure = error
        continue
      }
      guard !closed, ContinuousClock.now < deadline else { break }
      guard answer.canContinue else { return answer }
      interrupt = false
      guard canProbe, revision == linkRevision else { continue }
      // Do not reopen capture if the quiet cutoff elapsed while recovering
      // and the companion had no deliverable words or audio waiting (1907).
      if case let .messages(messages) = answer,
         !hasDeliverableEvents(messages, sent: sent),
         quietCutoffReached() {
        throw QuietCutoffReached()
      }
      recoveryDeadline = nil
      record?(.recovered, 1)
      onRecoveryChange?(false)
      return answer
    }
    if !closed, quietCutoffReached() { throw QuietCutoffReached() }
    throw failure
  }

  private static func code(_ error: any Error) -> Int {
    if case let WatchLiveStall.link(_, code) = error { return code }
    return error is WatchLiveLimit.TimedOut ? -1 : (error as NSError).code
  }

  private func bounded(_ packet: WatchLivePacket, limit: Duration) async throws -> WatchLiveAnswer {
    let isProbe = recovering
    return try await WatchLiveLimit.run(limit) { [exchange, weak self] in
      guard let self, !self.closed, !Task.isCancelled else { throw CancellationError() }
      if case .exchange = packet, self.recovering {
        guard isProbe, self.canProbe, let deadline = self.recoveryDeadline, deadline > .now
        else { throw WatchLiveLimit.TimedOut() }
      }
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
      pace?.cancel()
    case .audio:
      guard !recovering else { return }
      if queue.count >= 50, let first = queue.firstIndex(where: { if case .audio = $0 { true } else { false } }) {
        record?(.dropped, 1)
        queue.remove(at: first)
      }
      queue.append(message)
      pace?.cancel()
    }
  }

  public func cancel() { hangUp() }

  private func hangUp() {
    // Already over: a second end would only wake the iPhone again.
    guard !closed else { return }
    closed = true
    retry?.cancel()
    pace?.cancel()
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

private extension WatchLiveAnswer {
  var canContinue: Bool {
    guard case let .messages(events) = self else { return false }
    return !events.contains { if case .ended = $0 { true } else { false } }
  }
}
