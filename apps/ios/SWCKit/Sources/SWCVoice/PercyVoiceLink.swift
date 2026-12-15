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
    // The words alone where the machine knows they were said; asked for
    // more, the whole answer, without the note that keeps it short (1702 AC-07, 1886).
    return await bridge.say(trimmed, to: target, spoken: .phone(trimmed), id: utterance)
  }

  public func close() {
    if let target { Task { _ = await bridge.handle(.close(target)) } }
    target = nil
  }
}
