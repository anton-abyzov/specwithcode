#if canImport(AVFAudio)
import AVFoundation
import Foundation
import Testing
@testable import SWCLiveAudio

/// AVFAudio calls the microphone tap and the playback completion on its own
/// queues. A closure that inherited the main actor stops the process there
/// (1742), so these run both off the main thread.
@MainActor @Suite struct EngineLiveAudioIsolationTests {
  private nonisolated struct Carried<Value>: @unchecked Sendable { let value: Value }

  private func buffer(_ format: AVAudioFormat, frames: AVAudioFrameCount = 1024) -> AVAudioPCMBuffer {
    let buffer = AVAudioPCMBuffer(pcmFormat: format, frameCapacity: frames)!
    buffer.frameLength = frames
    return buffer
  }

  @Test func theTapBlockRunsOffTheMainThreadAndDeliversOnIt() async throws {
    let format = AVAudioFormat(standardFormatWithSampleRate: 48_000, channels: 1)!
    let wire = EngineLiveAudio.wireFormat
    var delivered: [[Int16]] = []
    let block = Carried(value: EngineLiveAudio.tapBlock(wire: wire) { samples in
      MainActor.preconditionIsolated()
      delivered.append(samples)
    })
    let input = Carried(value: buffer(format))
    await withCheckedContinuation { (done: CheckedContinuation<Void, Never>) in
      DispatchQueue(label: "test.audio.tap").async {
        #expect(!Thread.isMainThread)
        block.value(input.value, AVAudioTime(hostTime: 0))
        done.resume()
      }
    }
    let deadline = ContinuousClock.now + .seconds(3)
    while delivered.isEmpty, ContinuousClock.now < deadline { try await Task.sleep(for: .milliseconds(5)) }
    // 1024 frames at 48 kHz are about 512 at the wire's 24 kHz (the converter primes).
    #expect((480...512).contains(delivered.first?.count ?? 0))
  }

  @Test func thePlaybackCompletionRunsOffTheMainThreadAndDeliversOnIt() async throws {
    var played = 0
    let completion = EngineLiveAudio.played {
      MainActor.preconditionIsolated()
      played += 1
    }
    await withCheckedContinuation { (done: CheckedContinuation<Void, Never>) in
      DispatchQueue(label: "test.audio.completion").async {
        #expect(!Thread.isMainThread)
        completion(.dataPlayedBack)
        done.resume()
      }
    }
    let deadline = ContinuousClock.now + .seconds(3)
    while played == 0, ContinuousClock.now < deadline { try await Task.sleep(for: .milliseconds(5)) }
    #expect(played == 1)
  }

  /// The real thing: AVFAudio delivers the tap on its own queue. Offline
  /// rendering needs no microphone, so this runs anywhere.
  @Test func anInstalledTapSurvivesAVFAudioCallingIt() async throws {
    let format = AVAudioFormat(standardFormatWithSampleRate: 48_000, channels: 1)!
    let wire = EngineLiveAudio.wireFormat
    let engine = AVAudioEngine()
    let player = AVAudioPlayerNode()
    engine.attach(player)
    engine.connect(player, to: engine.mainMixerNode, format: format)
    try engine.enableManualRenderingMode(.offline, format: format, maximumFrameCount: 1024)
    var delivered = 0
    // The mixer hands the tap two channels whatever format was asked for.
    engine.mainMixerNode.installTap(onBus: 0, bufferSize: 1024, format: format, block: EngineLiveAudio.tapBlock(wire: wire) { samples in
      MainActor.preconditionIsolated()
      delivered += samples.count
    })
    try engine.start()
    player.play()
    let out = buffer(engine.manualRenderingFormat)
    for _ in 0..<20 { _ = try engine.renderOffline(1024, to: out) }
    let deadline = ContinuousClock.now + .seconds(3)
    while delivered == 0, ContinuousClock.now < deadline { try await Task.sleep(for: .milliseconds(5)) }
    engine.mainMixerNode.removeTap(onBus: 0)
    engine.stop()
    #expect(delivered > 0)
  }
}
#endif
