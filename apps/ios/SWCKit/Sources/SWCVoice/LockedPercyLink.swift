import Foundation
import SWCSync
import SWCTransport
import SWCWatchCore
import SWCWire

/// Persi on a locked phone with the built-in engine (1702 AC-06): the phone
/// hears and speaks, and the words go over the voice-only login with the two
/// calls that login was made for, `voice.ask` and `voice.reply` (1690 AC-02).
/// Nothing else is read: no threads, no cards, no settings. The machine adds
/// its own listening note, so the words go as heard.
@MainActor
public final class LockedPercyLink: PercyVoiceLink {
  public var onConversation: ((WatchConversation) -> Void)?
  /// Why the last call was refused, if it was; the phone drops a refused login.
  public private(set) var problem: LiveUnavailable?
  /// How long one `voice.reply` waits on the machine (at most 25 s there).
  public var replyWaitMs = 20_000
  /// `voice.reply` calls before the link stops looking; the controller says so.
  public var replyRounds = 7

  private let rpc: any VoiceRpc
  private let surface: VoiceSurface
  private let target: WatchTarget
  private var revision = 0
  private var following: Task<Void, Never>?

  /// `target` names Persi's chat in the pictures this link shows; a locked
  /// turn reaches only Persi, whatever it says.
  public init(rpc: any VoiceRpc, surface: VoiceSurface = .siri, target: WatchTarget = WatchTarget(kind: .aide, environmentId: "locked-voice", itemId: "persi")) {
    self.rpc = rpc
    self.surface = surface
    self.target = target
  }

  public func open() async -> WatchConversation? {
    picture(running: false)
  }

  public func say(_ words: String, utterance: String) async -> WatchReply {
    let text = words.trimmingCharacters(in: .whitespacesAndNewlines)
    guard !text.isEmpty else { return .refused("Nothing to send.") }
    following?.cancel()
    do {
      let input = VoiceAskInput(utteranceId: Self.utteranceId(utterance), text: String(text.prefix(2_000)), surface: surface)
      let asked = try await rpc.call(VoiceMethod.ask, input, as: VoiceAskResult.self)
      follow(asked.requestId)
      return WatchReply(ok: true, conversation: picture(running: true))
    } catch {
      let refusal = Self.refusal(error)
      problem = refusal.cause
      return .refused(refusal.notice)
    }
  }

  public func close() {
    following?.cancel()
    following = nil
  }

  /// Asks for the answer until it is ready, then shows it as Persi's reply.
  private func follow(_ requestId: String) {
    following = Task { [weak self] in
      guard let self else { return }
      for _ in 0..<self.replyRounds {
        guard !Task.isCancelled else { return }
        do {
          let answer = try await self.rpc.call(VoiceMethod.reply, VoiceReplyInput(requestId: requestId, waitMs: self.replyWaitMs), as: VoiceReplyResult.self)
          guard !Task.isCancelled else { return }
          if answer.state == "working" { continue }
          let line = answer.spoken.flatMap { $0.isEmpty ? nil : $0 }
          self.onConversation?(self.picture(running: false, replyId: line == nil ? nil : requestId, reply: line))
          return
        } catch {
          guard !Task.isCancelled else { return }
          let refusal = Self.refusal(error)
          self.problem = refusal.cause
          // Said like a reply, so the person hears what to do next.
          self.onConversation?(self.picture(running: false, replyId: requestId + ":problem", reply: refusal.notice))
          return
        }
      }
      // Still working after every look: end the wait with a picture that
      // says so, never leaving the watch on Thinking (1702 T-08).
      guard !Task.isCancelled else { return }
      self.onConversation?(self.picture(running: false, problem: Self.stillWorking))
    }
  }

  /// Said when the answer did not come within the link's looks.
  public static let stillWorking = "No answer yet. Persi is still working; ask again in a moment or check your phone."

  private func picture(running: Bool, replyId: String? = nil, reply: String? = nil, problem: String? = nil) -> WatchConversation {
    // Numbered as `WatchBridge` numbers them, so a watch that saw the full
    // session's pictures before the iPhone locked never takes these for old.
    revision = max(revision + 1, Int(Date().timeIntervalSince1970 * 1000))
    var chat = WatchConversation(target: target, title: "Persi", isLoaded: true, isRunning: running, replyId: replyId, reply: reply, problem: problem)
    chat.revision = revision
    return chat
  }

  /// `voice.ask` takes 8 to 64 of `A-Za-z0-9_-`; a retry keeps the same id.
  static func utteranceId(_ raw: String) -> String {
    let kept = String(raw.unicodeScalars.filter { ($0.isASCII && CharacterSet.alphanumerics.contains($0)) || $0 == "-" || $0 == "_" }.map(Character.init).prefix(64))
    return kept.count >= 8 ? kept : "voice-" + UUID().uuidString.lowercased()
  }

  /// What the person hears when a locked turn cannot go on, and why, so a
  /// refused login is dropped. Each notice says what to do next.
  public static func refusal(_ error: Error) -> (notice: String, cause: LiveUnavailable?) {
    if let server = error as? ServerError {
      if VoiceLockedPhone.isSwitchedOff(server) { return (VoiceLockedPhone.switchedOffNotice, .lockedOff) }
      // The machine's own fixed words: Persi off, missing, busy or updating.
      if let refusal = VoiceConverseError(server) { return (refusal.message, nil) }
      if case .authorization = server.kind { return (VoiceLockedPhone.renewNotice, .needsUnlock) }
      return (VoiceLockedPhone.retryNotice, .unreachable)
    }
    switch error as? TransportError {
    case .needsRepair?, .pairingCodeRejected?, .awaitingApproval?:
      // No login saved, or the machine refused it (expired, revoked, a removed phone).
      return (VoiceLockedPhone.renewNotice, .needsUnlock)
    default: break
    }
    return (VoiceLockedPhone.retryNotice, .unreachable)
  }
}
