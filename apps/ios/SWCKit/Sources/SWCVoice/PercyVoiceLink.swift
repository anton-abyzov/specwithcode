import Foundation
import SWCSync
import SWCWatchCore

/// How a voice turn reaches Persi: say words under an id, and follow Persi's chat.
@MainActor
public protocol PercyVoiceLink: AnyObject {
  /// Called with each new picture of Persi's chat.
  var onConversation: ((WatchConversation) -> Void)? { get set }
  /// Opens Persi's chat; nil when Persi is off or not on this phone.
  func open() async -> WatchConversation?
  /// Sends the words once under `utterance`, also when said again after a lost answer.
  func say(_ words: String, utterance: String) async -> WatchReply
  func close()
}

/// A note for Persi, added to words said by voice on the phone or in the car,
/// so the answer is short enough to listen to.
public enum PhoneVoiceNote {
  public static let english = "(Sent by voice from iPhone. Answer first in two or three short sentences that work read aloud; give detail only when asked. To find a thread or project, search for it, then name the best match or ask one clarifying question.)"
  public static let russian = "(Сказано голосом с iPhone. Сначала ответь двумя-тремя короткими фразами, которые удобно слушать; подробности давай, только когда попросят. Если просят найти тред или проект, найди его и назови лучшее совпадение или задай один уточняющий вопрос.)"

  public static func note(for words: String) -> String {
    let letters = words.unicodeScalars.filter { CharacterSet.letters.contains($0) }
    let cyrillic = letters.filter { (0x0400...0x04FF).contains($0.value) }.count
    return cyrillic * 2 > letters.count ? russian : english
  }
}

/// The phone's own link to Persi, through a `WatchBridge` of its own over the
/// model this phone already keeps. The bridge counts as one more viewer of
/// Persi's chat, so it never closes the chat for the watch or a screen.
@MainActor
public final class BridgePercyLink: PercyVoiceLink {
  public var onConversation: ((WatchConversation) -> Void)?
  private let bridge: WatchBridge
  private var target: WatchTarget?

  public init(model: AppModel) {
    bridge = WatchBridge(model: model)
    bridge.onPush = { [weak self] push in
      if case let .conversation(chat) = push, chat.target == self?.target { self?.onConversation?(chat) }
    }
  }

  /// The same seat that received this turn, even if another seat comes online.
  public var replyEnvironmentId: String? { target?.environmentId }

  /// Words a recognizer should know.
  public func hints() -> [String] { bridge.listeningHints() }

  public func open() async -> WatchConversation? {
    guard let percy = bridge.snapshot().coordinators.first(where: { $0.target.kind == .aide })?.target else { return nil }
    target = percy
    bridge.start()
    let reply = await bridge.handle(.open(percy))
    return reply.ok ? reply.conversation : nil
  }

  public func say(_ words: String, utterance: String) async -> WatchReply {
    guard let target else { return .refused("Turn on Persi in Settings on your computer first.") }
    let trimmed = words.trimmingCharacters(in: .whitespacesAndNewlines)
    guard !trimmed.isEmpty else { return .refused("Nothing to send.") }
    // Asked for more: the whole answer, without the note that keeps it short (1702 AC-07).
    let text = SpokenText.asksForDetail(trimmed) ? trimmed : trimmed + "\n\n" + PhoneVoiceNote.note(for: trimmed)
    return await bridge.handle(.say(text: text, to: target, spoken: false, id: utterance))
  }

  public func close() {
    if let target { Task { _ = await bridge.handle(.close(target)) } }
    target = nil
  }
}
