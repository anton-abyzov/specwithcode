import Foundation
import SWCWire

/// Separate from ordinary Watch commands. Each exchange acknowledges one batch and drains
/// a bounded batch in the other direction. No microphone data enters application context.
public enum WatchLivePacket: Codable, Sendable {
  case start(UUID, locale: String)
  case exchange(UUID, [LiveUplink])
  case end(UUID)
}

public enum WatchLiveAnswer: Codable, Sendable {
  case started(LiveSessionInfo)
  case messages([LiveDownlink])
  case failed(LiveUnavailable)
}
