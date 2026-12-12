import Foundation

/// Volatile handoff only. Expire an unclaimed memo even while the app is idle.
@MainActor @Observable public final class WatchMemo {
  public static let shared = WatchMemo()
  public private(set) var data: Data?
  private var expiry: Task<Void, Never>?

  public func replace(_ value: Data?) {
    expiry?.cancel()
    data = value
    guard value != nil else { return }
    expiry = Task {
      try? await Task.sleep(for: .seconds(600))
      if !Task.isCancelled { data = nil }
    }
  }
}
