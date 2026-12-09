import Testing
import SWCLiveAudio
import SWCWire

/// 1742 AC-03: every way a session ends has a cause to show and log.
@Suite struct LiveEndCauseTests {
  @Test func eachLastMessageHasACause() {
    #expect(LiveEndCause(ended: nil) == .macClosed)
    #expect(LiveEndCause(ended: LiveUnavailable.ended("idle")) == .macClosed)
    #expect(LiveEndCause(ended: .sessionLimit) == .timeLimit)
    #expect(LiveEndCause(ended: .spendLimit) == .budget)
    #expect(LiveEndCause(ended: .phoneSuspended) == .phonePaused)
    for locked in [LiveUnavailable.needsUnlock, .lockedDisabled, .lockedOff] {
      #expect(LiveEndCause(ended: locked) == .phoneLocked)
    }
    #expect(LiveEndCause(ended: .phoneUnreachable) == .phoneSilent)
    #expect(LiveEndCause(ended: .unreachable) == .macEnded)
    #expect(LiveEndCause(ended: .unsupported) == .unsupported)
  }
}
