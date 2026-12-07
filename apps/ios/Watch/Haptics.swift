import WatchKit

/// One tap on the wrist per event, so a session works without looking.
@MainActor
enum Haptics {
  enum Event {
    case heard, sent, replied, needsYou, failed
  }

  static func play(_ event: Event) {
    let type: WKHapticType = switch event {
    case .heard: .click
    case .sent: .start
    case .replied: .success
    case .needsYou: .notification
    case .failed: .failure
    }
    WKInterfaceDevice.current().play(type)
  }
}
