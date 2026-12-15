import Foundation
import SWCWatchCore
import SWCWire

/// Words said aloud on the phone or the watch (1886). A machine reporting
/// `spokenCoordinatorSend` gets the words alone with `origin` beside them and
/// adds a short-reply instruction to the turn itself. An older machine, and
/// any thread, gets the words with `note`, the written note it has always read.
public struct SpokenSend: Hashable, Sendable {
  public var origin: SpokenOrigin
  /// The written note; nil when the person asked for the full answer.
  public var note: String?

  public init(origin: SpokenOrigin, note: String?) {
    self.origin = origin
    self.note = note
  }

  /// Said on the Apple Watch.
  public static func watch(_ words: String) -> SpokenSend {
    make(words, surface: "watch", note: SpokenText.listeningNote(for:))
  }

  /// Said on the iPhone, in the car or to Siri through the phone.
  public static func phone(_ words: String) -> SpokenSend {
    make(words, surface: "phone", note: PhoneVoiceNote.note(for:))
  }

  private static func make(_ words: String, surface: String, note: (String) -> String) -> SpokenSend {
    // Asked for more: the whole answer, with nothing that keeps it short (1702 AC-07).
    let detail = SpokenText.asksForDetail(words)
    let origin = SpokenOrigin(surface: surface, locale: PhoneVoiceNote.isRussian(words) ? "ru" : "en", reply: detail ? .full : .short)
    return SpokenSend(origin: origin, note: detail ? nil : note(words))
  }

  /// The text for a machine that reads the note from the message.
  public func written(_ words: String) -> String {
    note.map { words + "\n\n" + $0 } ?? words
  }

  /// Whether this machine takes the words alone with `origin` beside them.
  public static func understood(by capabilities: EnvironmentCapabilities?) -> Bool {
    capabilities?.has("spokenCoordinatorSend") ?? false
  }
}
