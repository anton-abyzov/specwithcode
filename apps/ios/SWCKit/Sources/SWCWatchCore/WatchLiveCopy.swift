import SWCWire

/// What the Watch says when live voice cannot start or a session ends. Each
/// locked-voice message names the real switch and where it is (1795 AC-05):
/// "Talk while locked" in Persi on the iPhone, and "Talk while your iPhone
/// is locked" in Persi's voice settings on the Mac.
public enum WatchLiveCopy {
  /// The Mac's switch, as Persi's voice settings on the Mac label it.
  public static let macSwitch = "Talk while your iPhone is locked"
  /// The iPhone's switch, as Persi on the iPhone labels it.
  public static let phoneSwitch = "Talk while locked"

  /// What to say when a running session's last message arrived. A session
  /// that was running did reach the Mac, so these do not reuse the start's
  /// "the Mac did not answer". `wentDark`: the Watch screen turned off.
  public static func ended(_ problem: LiveUnavailable?, stall: WatchLiveStall?, wentDark: Bool) -> String {
    switch problem {
    case nil:
      // The Mac gives no reason for its 2 minute quiet window, nor for a
      // session another start replaced; this does not claim which.
      return "Persi’s Mac closed the conversation. That is usually its 2 minute quiet pause. Start again to continue."
    case .phoneUnreachable, .unreachable:
      if case .link("WCErrorDomain", 7007) = stall {
        return "The Watch lost its iPhone connection (7007). Raise your wrist, open Persi on your iPhone and start again."
      }
      if wentDark { return "The conversation stopped while the Watch screen was off\(code(stall)). Start again to continue." }
      if stall != nil { return message(.phoneUnreachable, stall: stall) }
      return problem == .unreachable
        ? "Persi’s Mac ended the conversation or went offline. Start again to continue."
        : "The Watch and your iPhone lost touch for a few seconds, so the conversation ended. Start again to continue."
    case .needsUnlock:
      // The iPhone locked and could not move the session to its voice-only
      // login: that login is missing or was refused, so a new locked start
      // would fail the same way.
      return "Your iPhone locked and \(phoneSwitch) needs renewing. Unlock your iPhone and open Persi once."
    case let problem?:
      return message(problem, stall: stall)
    }
  }

  /// Why a start failed, or a session ended for a reason that is not about
  /// how it ran. The Watch's own link failing names the step, with the
  /// system's code (1742 AC-02).
  public static func message(_ problem: LiveUnavailable, stall: WatchLiveStall? = nil) -> String {
    switch stall {
    case let .noReply(seconds): return "Your iPhone did not answer in \(seconds) seconds. Open Persi on it and try again."
    case .notActivated: return "The Watch’s link to your iPhone has not started. Open Persi on your iPhone and try again."
    case let .link(_, code):
      // 7007: the companion app is not reachable.
      return code == 7007
        ? "Your iPhone is out of reach (WatchConnectivity error 7007). Bring it near and open Persi."
        : "The Watch could not reach your iPhone (WatchConnectivity error \(code)). Open Persi on it and try again."
    case nil: break
    }
    return switch problem {
    case .notSetUp: "No live voice key on Persi’s Mac. Add one in Voice settings."
    case .phoneUnreachable: "Your iPhone didn’t answer. Bring it nearby and open Persi."
    case .phoneIncompatible: "Update Persi on your iPhone and Watch."
    case .spendLimit: "Your Mac’s monthly voice budget is used up."
    case .sessionLimit: "The session reached its time limit."
    // Each says what to do; built-in Talk on Home still works (1702 T-08).
    // The iPhone cannot tell a switch never turned on from one the Mac
    // turned off, so this names both.
    case .lockedDisabled: "\(phoneSwitch) is off. Unlock your iPhone, or turn on \(phoneSwitch) in Persi on your iPhone. If it’s greyed out, first turn on \(macSwitch) in Persi’s voice settings on your Mac."
    case .lockedOff: "\(macSwitch) is off on your Mac. Unlock your iPhone, or turn it on in Persi’s voice settings on your Mac."
    case .needsUnlock: "\(phoneSwitch) needs renewing. Unlock your iPhone and open Persi once."
    case .phoneSuspended: "Your iPhone paused live voice in the background. Start again to continue."
    case .unreachable: "Your iPhone answered, but Persi’s Mac did not. It may be offline or out of date."
    case .unsupported: "Live audio is unavailable. Check your audio route and your Mac’s app version."
    }
  }

  static func code(_ stall: WatchLiveStall?) -> String {
    if case let .link(_, code) = stall { " (WatchConnectivity error \(code))" } else { "" }
  }
}
