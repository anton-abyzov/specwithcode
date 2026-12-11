import Foundation
import Testing
@testable import SWCVoice

/// Silence that records what the keep-alive asked of it.
@MainActor final class FakeKeepAliveAudio: KeepAliveAudio {
  var onEvent: (@MainActor (KeepAliveAudioEvent) -> Void)?
  var starts = 0
  var stops = 0
  var refuse = false
  func start() throws {
    starts += 1
    if refuse { throw LiveUnavailable.unsupported }
  }
  func stop() { stops += 1 }
}

/// 1795 AC-04: the iPhone stays running for a Watch live session, and only for it.
@MainActor @Suite struct PhoneAudioKeepAliveTests {
  @Test func theFirstHoldStartsAndTheLastReleaseStops() {
    let audio = FakeKeepAliveAudio()
    let keepAlive = PhoneAudioKeepAlive(audio: audio)
    #expect(!keepAlive.isHeld && !keepAlive.isRunning)
    keepAlive.hold("watch-live")
    keepAlive.hold("other")
    keepAlive.hold("watch-live")
    #expect(audio.starts == 1 && keepAlive.isRunning && keepAlive.isHeld)
    keepAlive.release("watch-live")
    #expect(audio.stops == 0 && keepAlive.isRunning, "Still held for another reason")
    keepAlive.release("other")
    #expect(audio.stops == 1 && !keepAlive.isRunning && !keepAlive.isHeld)
  }

  @Test func releasingAnUnknownReasonDoesNothing() {
    let audio = FakeKeepAliveAudio()
    let keepAlive = PhoneAudioKeepAlive(audio: audio)
    keepAlive.release("watch-live")
    #expect(audio.stops == 0)
    keepAlive.hold("watch-live")
    keepAlive.release("never-held")
    #expect(audio.stops == 0 && keepAlive.isRunning)
  }

  @Test func anInterruptionThatEndsRestartsOnlyWhileHeld() {
    let audio = FakeKeepAliveAudio()
    let keepAlive = PhoneAudioKeepAlive(audio: audio)
    keepAlive.hold("watch-live")
    audio.onEvent?(.interruptionBegan)
    #expect(!keepAlive.isRunning, "A call took the audio")
    audio.onEvent?(.interruptionEnded)
    #expect(audio.starts == 2 && keepAlive.isRunning)
    audio.onEvent?(.configurationChanged)
    audio.onEvent?(.mediaServicesReset)
    #expect(audio.starts == 4 && keepAlive.isRunning)
    keepAlive.release("watch-live")
    audio.onEvent?(.interruptionEnded)
    audio.onEvent?(.mediaServicesReset)
    #expect(audio.starts == 4 && !keepAlive.isRunning, "Nothing restarts once the session ended")
  }

  @Test func aFailedStartReportsNotRunningSoTheIPhoneFallsBackToBackgroundTime() {
    let audio = FakeKeepAliveAudio()
    audio.refuse = true
    let keepAlive = PhoneAudioKeepAlive(audio: audio)
    keepAlive.hold("watch-live")
    #expect(keepAlive.isHeld && !keepAlive.isRunning)
    audio.refuse = false
    audio.onEvent?(.interruptionEnded)
    #expect(keepAlive.isRunning, "A later chance to start is taken while held")
  }
}
