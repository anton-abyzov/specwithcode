import Foundation

/// A sliding deadline for a stream of Watch packets. Extending the window
/// changes only its end time. A shorter window must wake the sleeper sooner.
@MainActor
public final class WatchDeadline {
  private var end: ContinuousClock.Instant?
  private var sleeper: Task<Void, Never>?
  private var action: (() -> Void)?
  private(set) var starts = 0

  public init() {}

  public func arm(after duration: Duration, perform: @escaping () -> Void) {
    let next = ContinuousClock.now + duration
    let extending = end.map { next >= $0 } ?? false
    end = next
    action = perform
    if extending { return }
    sleeper?.cancel()
    starts += 1
    sleeper = Task { [weak self] in
      while let deadline = self?.end {
        do { try await Task.sleep(until: deadline, clock: .continuous) } catch { return }
        guard !Task.isCancelled, let self, let end = self.end else { return }
        if ContinuousClock.now < end { continue }
        let fire = self.action
        self.end = nil
        self.action = nil
        self.sleeper = nil
        fire?()
        return
      }
    }
  }

  public func cancel() {
    sleeper?.cancel()
    sleeper = nil
    action = nil
    end = nil
  }
}
