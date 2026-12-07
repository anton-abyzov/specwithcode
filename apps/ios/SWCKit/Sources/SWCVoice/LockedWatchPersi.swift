import Foundation
import SWCSync
import SWCWatchCore
import SWCWire

/// Apple Watch talking to Persi while the iPhone is locked in a pocket
/// (1702 AC-07). The iPhone's full session is unreadable then, so Persi's chat
/// goes over the same voice-only login a locked Siri turn uses: `voice.ask`
/// and `voice.reply`, nothing else. Only Persi: every other command, and
/// every command once the iPhone is unlocked, takes the usual path (nil).
@MainActor
public final class LockedWatchPersi {
  /// Persi's chat as it changes, for the watch.
  public var onPush: ((WatchPush) -> Void)?

  private let isLocked: () -> Bool
  /// Whether Talk while locked is on for this iPhone.
  private let enabled: () -> Bool
  /// The voice calls over the voice-only login; nil with none saved or no route.
  private let route: () -> (any VoiceRpc)?
  /// After the chat closes or the iPhone unlocks: lets the connection go, and a refused login with it.
  private let released: (LiveUnavailable?) -> Void
  private var link: LockedPercyLink?
  private var target: WatchTarget?
  private var last: WatchConversation?

  public init(isLocked: @escaping () -> Bool, enabled: @escaping () -> Bool, route: @escaping () -> (any VoiceRpc)?, released: @escaping (LiveUnavailable?) -> Void) {
    self.isLocked = isLocked
    self.enabled = enabled
    self.route = route
    self.released = released
  }

  /// The answer to `command`, or nil to hand it to the full session.
  public func handle(_ command: WatchCommand) async -> WatchReply? {
    guard isLocked() else {
      // Unlocked again: the full session takes Persi's chat back.
      end()
      return nil
    }
    switch command {
    case let .open(target) where target.kind == .aide:
      if let last, target == self.target { return WatchReply(ok: true, conversation: last) }
      if let refusal = start(target) { return refusal }
      let chat = await link?.open()
      last = chat
      return WatchReply(ok: chat != nil, conversation: chat)
    case let .say(text, target, _, id) where target.kind == .aide:
      // The machine adds its own short-answer note, and leaves it out for
      // "tell me more", so the watch's choice is already honoured there.
      if self.target != target || link == nil {
        if let refusal = start(target) { return refusal }
        last = await link?.open()
      }
      guard let link else { return .refused(VoiceLockedPhone.renewNotice) }
      return await link.say(text, utterance: id ?? UUID().uuidString)
    case let .close(target) where target.kind == .aide && target == self.target:
      end()
      return WatchReply(ok: true)
    default:
      return nil
    }
  }

  /// Opens a link for `target`, or says what to do when it cannot.
  private func start(_ target: WatchTarget) -> WatchReply? {
    end()
    guard enabled() else { return .refused(VoiceLockedPhone.offNotice) }
    guard let rpc = route() else { return .refused(VoiceLockedPhone.renewNotice) }
    let link = LockedPercyLink(rpc: rpc, surface: .watch, target: target)
    link.onConversation = { [weak self] chat in
      self?.last = chat
      self?.onPush?(.conversation(chat))
    }
    self.link = link
    self.target = target
    return nil
  }

  private func end() {
    guard let link else { return }
    link.close()
    let problem = link.problem
    self.link = nil
    target = nil
    last = nil
    released(problem)
  }
}
