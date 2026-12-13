import Testing
import SWCWire
@testable import SWCWatchCore

/// 1795 AC-05: every locked-voice message on the Watch names a real switch
/// and where it is.
@Suite struct WatchLiveCopyTests {
  @Test func lockedDisabledNamesTheIPhoneSwitchAndTheMacOne() {
    let text = WatchLiveCopy.message(.lockedDisabled)
    #expect(text.contains("turn on Talk while locked in Persi on your iPhone"))
    #expect(text.contains("Talk while your iPhone is locked in Persi’s voice settings on your Mac"))
  }

  @Test func lockedOffNamesTheMacSwitch() {
    let text = WatchLiveCopy.message(.lockedOff)
    #expect(text.hasPrefix("Talk while your iPhone is locked is off on your Mac."))
    #expect(text.contains("Persi’s voice settings on your Mac"))
    #expect(!text.contains("in Persi on the Mac"))
  }

  @Test func aLockAfterWhichTheVoiceLoginWasRefusedSaysHowToRenewIt() {
    let text = WatchLiveCopy.ended(.needsUnlock, stall: nil, wentDark: false)
    #expect(text == "Your iPhone locked and Talk while locked needs renewing. Unlock your iPhone and open Persi once.")
    #expect(!text.contains("Start again"), "A new locked start would fail the same way")
    #expect(WatchLiveCopy.message(.needsUnlock) == "Talk while locked needs renewing. Unlock your iPhone and open Persi once.")
  }

  @Test func aSwitchTurnedOffMidSessionNamesItAtTheEnd() {
    #expect(WatchLiveCopy.ended(.lockedOff, stall: nil, wentDark: false) == WatchLiveCopy.message(.lockedOff))
    #expect(WatchLiveCopy.ended(.lockedDisabled, stall: nil, wentDark: false) == WatchLiveCopy.message(.lockedDisabled))
  }

  @Test func theLinkFailingNamesTheStepNotTheSwitch() {
    #expect(WatchLiveCopy.message(.lockedOff, stall: .noReply(seconds: 6)) == "Your iPhone did not answer in 6 seconds. Open Persi on it and try again.")
    #expect(WatchLiveCopy.ended(.unreachable, stall: .link(domain: "WCErrorDomain", code: 7012), wentDark: true).contains("(WatchConnectivity error 7012)"))
  }
}
