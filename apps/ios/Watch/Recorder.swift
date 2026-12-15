import AVFoundation
import Foundation
import SWCWatchCore

/// Records one spoken phrase on the watch for the iPhone to recognize.
@MainActor
protocol VoiceRecording: AnyObject {
  /// 0 to 1, how loud the last moment was; drives the listening mark.
  var level: Double { get }
  /// The phrase ended by itself: a pause after speech, or the time limit.
  var onPause: (() -> Void)? { get set }
  /// Opens the microphone; false when the person has not allowed it, or when
  /// `wanted`, asked last with the microphone still closed, says no.
  func start(wanted: () async -> Bool) async -> Bool
  /// Closes the microphone and returns what was recorded, nil when nothing was said.
  func finish() -> Data?
  func cancel()
}

/// The watch's microphone into a small AAC file: a quarter of the size
/// WatchConnectivity carries in one message for twelve seconds of speech.
@MainActor @Observable
final class MicrophoneRecorder: VoiceRecording {
  private(set) var level: Double = 0
  @ObservationIgnored var onPause: (() -> Void)?
  @ObservationIgnored private var recorder: AVAudioRecorder?
  @ObservationIgnored private var watch: Task<Void, Never>?
  @ObservationIgnored private var spoke = false
  @ObservationIgnored private let file = FileManager.default.temporaryDirectory.appending(path: "phrase.m4a")

  /// Louder than this is speech; quieter for `pause` after speech ends the phrase.
  static let speechLevel: Float = -32
  static let pause: Duration = .milliseconds(1400)
  /// With no speech at all the microphone closes after this.
  static let patience: Duration = .seconds(6)

  func start(wanted: () async -> Bool) async -> Bool {
    guard await AVAudioApplication.requestRecordPermission(), await wanted() else { return false }
    do {
      let audio = AVAudioSession.sharedInstance()
      try audio.setCategory(.record, mode: .measurement)
      try audio.setActive(true)
      // Recorder construction can throw after the session is already active.
      var started = false
      defer {
        if !started {
          try? audio.setActive(false, options: .notifyOthersOnDeactivation)
          try? FileManager.default.removeItem(at: file)
        }
      }
      try? FileManager.default.removeItem(at: file)
      let recorder = try AVAudioRecorder(url: file, settings: [
        AVFormatIDKey: kAudioFormatMPEG4AAC,
        AVSampleRateKey: 16_000,
        AVNumberOfChannelsKey: 1,
        AVEncoderBitRateKey: 24_000,
      ])
      recorder.isMeteringEnabled = true
      guard recorder.record(forDuration: WatchLimits.listenSeconds) else { return false }
      started = true
      self.recorder = recorder
      spoke = false
      follow()
      return true
    } catch {
      return false
    }
  }

  /// Watches the level: shows it, and ends the phrase at a pause.
  private func follow() {
    watch?.cancel()
    watch = Task { [weak self] in
      let began = ContinuousClock.now
      var quietSince: ContinuousClock.Instant?
      while !Task.isCancelled, let self, let recorder = self.recorder {
        guard recorder.isRecording else { self.onPause?(); return }
        recorder.updateMeters()
        let power = recorder.averagePower(forChannel: 0)
        self.level = Double(max(0, min(1, (power + 50) / 40)))
        if power > Self.speechLevel {
          self.spoke = true
          quietSince = nil
        } else if self.spoke {
          let since = quietSince ?? .now
          quietSince = since
          if ContinuousClock.now - since > Self.pause { self.onPause?(); return }
        } else if ContinuousClock.now - began > Self.patience {
          self.onPause?(); return
        }
        try? await Task.sleep(for: .milliseconds(80))
      }
    }
  }

  func finish() -> Data? {
    stopCapture()
    defer { try? FileManager.default.removeItem(at: file) }
    // Metering detects pauses. Let the phone recognize even a quiet recording.
    guard let data = try? Data(contentsOf: file), !data.isEmpty, data.count <= WatchLimits.audioBytes else { return nil }
    return data
  }

  func cancel() {
    stopCapture()
    try? FileManager.default.removeItem(at: file)
  }

  private func stopCapture() {
    watch?.cancel()
    recorder?.stop()
    recorder = nil
    level = 0
    try? AVAudioSession.sharedInstance().setActive(false, options: .notifyOthersOnDeactivation)
  }
}

/// Sample data's microphone: never opens, so captures stay still.
@MainActor
final class NoRecorder: VoiceRecording {
  var level: Double { 0.5 }
  var onPause: (() -> Void)?
  func start(wanted: () async -> Bool) async -> Bool { false }
  func finish() -> Data? { nil }
  func cancel() {}
}
