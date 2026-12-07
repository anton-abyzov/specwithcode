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
  /// The voice calls over the voice-only login, waiting a bounded moment on a
  /// cold wake for Persi's machine to load; nil with none saved or no route.
  private let route: () async -> (any VoiceRpc)?
  /// After the chat closes or the iPhone unlocks: lets the connection go, and a refused login with it.
  private let released: (LiveUnavailable?) -> Void
  private var link: LockedPercyLink?
  private var target: WatchTarget?
  private var last: WatchConversation?
  /// The chat being opened, shared by every request for it while the route
  /// loads, so overlapping requests open one link (1702 T-15).
  private var starting: (target: WatchTarget, task: Task<Started, Never>)?
  /// Bumped when a start is superseded: by a close, another chat, an unlock or opt-out.
  private var generation = 0

  private enum Started { case ready, refused(WatchReply), unlocked, superseded }

  /// Said to a request whose chat was closed or replaced while it loaded.
  public static let closedNotice = "Persi's chat was closed. Open it again to continue."

  public init(isLocked: @escaping () -> Bool, enabled: @escaping () -> Bool, route: @escaping () async -> (any VoiceRpc)?, released: @escaping (LiveUnavailable?) -> Void) {
    self.isLocked = isLocked
    self.enabled = enabled
    self.route = route
    self.released = released
  }

  /// The answer to `command`, or nil to hand it to the full session.
  public func handle(_ command: WatchCommand) async -> WatchReply? {
    guard isLocked() else {
      // Unlocked again: the full session takes Persi's chat back.
      stop()
      return nil
    }
    switch command {
    case let .open(target) where target.kind == .aide:
      // Checked on every request, so a chat kept from before the owner
      // turned Talk while locked off is never reused (1702 T-15).
      guard enabled() else { stop(); return .refused(VoiceLockedPhone.offNotice) }
      if let last, link != nil, target == self.target { return WatchReply(ok: true, conversation: last) }
      if let other = await ensure(target) { return other.reply }
      if let last, target == self.target { return WatchReply(ok: true, conversation: last) }
      guard let link else { return .refused(Self.closedNotice) }
      let chat = await link.open()
      guard self.link === link else { return .refused(Self.closedNotice) }
      last = chat
      return WatchReply(ok: chat != nil, conversation: chat)
    case let .say(text, target, _, id) where target.kind == .aide:
      guard enabled() else { stop(); return .refused(VoiceLockedPhone.offNotice) }
      // The machine adds its own short-answer note, and leaves it out for
      // "tell me more", so the watch's choice is already honoured there.
      if self.target != target || link == nil {
        if let other = await ensure(target) { return other.reply }
        if last == nil, let link { last = await link.open() }
      }
      guard let link, self.target == target else { return .refused(Self.closedNotice) }
      let reply = await link.say(text, utterance: id ?? UUID().uuidString)
      // Turned off while the words went: nothing more is shown from it.
      guard enabled() else { stop(); return .refused(VoiceLockedPhone.offNotice) }
      guard self.link === link else { return reply }
      if let chat = reply.conversation { last = chat }
      // A refused or switched-off login is let go now, and dropped when
      // refused; the next attempt starts over instead of reusing it (1702 T-08).
      if !reply.ok, Self.endsLogin(link.problem) { end() }
      return reply
    case let .close(target) where target.kind == .aide && (target == self.target || target == starting?.target):
      stop()
      return WatchReply(ok: true)
    default:
      return nil
    }
  }

  private enum Other {
    case refused(WatchReply), unlocked
    var reply: WatchReply? {
      switch self {
      case let .refused(reply): reply
      case .unlocked: nil
      }
    }
  }

  /// Makes `target` the open chat, joining a start already under way for it.
  /// Nil when its link is ready; otherwise what to answer instead.
  private func ensure(_ target: WatchTarget) async -> Other? {
    let task: Task<Started, Never>
    if let starting, starting.target == target {
      task = starting.task
    } else {
      stop()
      generation += 1
      let mine = generation
      task = Task { [weak self] in await self?.start(target, mine) ?? .superseded }
      starting = (target, task)
    }
    let started = await task.value
    if starting?.task == task { starting = nil }
    switch started {
    case .ready: return nil
    case let .refused(reply): return .refused(reply)
    case .unlocked: return .unlocked
    case .superseded: return .refused(.refused(Self.closedNotice))
    }
  }

  /// Opens a link for `target` once its route is ready, unless the start
  /// was superseded, the iPhone unlocked or the owner turned it off meanwhile.
  private func start(_ target: WatchTarget, _ mine: Int) async -> Started {
    // Off on this iPhone: said at once, with no wait for anything to load.
    guard enabled() else { return .refused(.refused(VoiceLockedPhone.offNotice)) }
    let rpc = await route()
    // Getting the route makes no call, so a dropped start holds nothing.
    guard mine == generation else { return .superseded }
    guard isLocked() else { return .unlocked }
    guard enabled() else { return .refused(.refused(VoiceLockedPhone.offNotice)) }
    guard let rpc else { return .refused(.refused(VoiceLockedPhone.renewNotice)) }
    let link = LockedPercyLink(rpc: rpc, surface: .watch, target: target)
    link.onConversation = { [weak self, weak link] chat in
      // A late answer from a link already let go is never shown.
      guard let self, let link, self.link === link else { return }
      // Nor one that arrives after the owner turned Talk while locked off.
      guard self.enabled() else { self.end(); return }
      self.last = chat
      self.onPush?(.conversation(chat))
      // Refused while the answer was awaited: the login goes now (1702 T-15).
      if Self.endsLogin(link.problem) { self.end() }
    }
    self.link = link
    self.target = target
    return .ready
  }

  private static func endsLogin(_ problem: LiveUnavailable?) -> Bool {
    problem == .needsUnlock || problem == .lockedOff
  }

  /// Drops any start under way and the open chat.
  private func stop() {
    generation += 1
    starting = nil
    end()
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
