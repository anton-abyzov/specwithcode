import Foundation

/// The phone can be asleep or waiting for speech permission even after
/// WatchConnectivity accepts the recording. Only the first reply is relevant.
public enum WatchRecognition {
  public static let timedOut = "The iPhone didn’t return words. Tap the microphone to dictate on your Watch."

  public static func reply(
    within deadline: Duration = .seconds(12),
    start: @Sendable (@escaping @Sendable (WatchReply) -> Void) -> Void
  ) async -> WatchReply {
    let (stream, result) = AsyncStream<WatchReply>.makeStream(bufferingPolicy: .bufferingOldest(1))
    let timer = Task {
      try await Task.sleep(for: deadline)
      result.finish()
    }
    defer {
      timer.cancel()
      result.finish()
    }
    start { reply in
      result.yield(reply)
      result.finish()
    }
    for await reply in stream { return reply }
    return .refused(timedOut)
  }
}
