import Foundation
import SWCLiveAudio

/// No text, identifiers, audio, device names or wall-clock timestamps.
public struct WatchLiveTrace: Codable, Sendable {
  public enum Kind: String, Codable, Sendable {
    case build, check, scene, route, processing, reachable, exchangeMS, queue, dropped
    case lost, probe, recovered, stagedMS, drained, localInterrupt, serviceInterrupt, stopped
  }
  public struct Event: Codable, Sendable {
    public let ms: Int
    public let kind: Kind
    public let value: Int
  }
  public private(set) var events: [Event] = []
  public init() {}
  public mutating func add(_ kind: Kind, _ value: Int, at ms: Int) {
    // Keep the initial build, route and processing mode alongside recent history.
    if events.count >= 192 {
      let index = events.firstIndex { ![.build, .check, .processing, .route].contains($0.kind) }
      events.remove(at: index ?? 0)
    }
    events.append(Event(ms: ms, kind: kind, value: value))
  }
  public static func milliseconds(_ duration: Duration) -> Int {
    let parts = duration.components
    return Int(parts.seconds * 1000 + parts.attoseconds / 1_000_000_000_000_000)
  }
}

@MainActor
public final class WatchBufferedPlayback: LivePlayback {
  private let output: any LivePlayback
  private var staged = Data()
  private var timer: Task<Void, Never>?
  private var target = 160
  private var last: ContinuousClock.Instant?
  private var stopped = false
  public var record: ((WatchLiveTrace.Kind, Int) -> Void)?
  public init(_ output: any LivePlayback) { self.output = output }
  public var isPlaying: Bool { !staged.isEmpty || output.isPlaying }

  public func play(_ pcm: Data) {
    guard !stopped, !pcm.isEmpty else { return }
    let now = ContinuousClock.now
    defer { last = now }
    if output.isPlaying { output.play(pcm); return }
    if staged.isEmpty {
      if let last, now - last < .milliseconds(700) {
        record?(.drained, WatchLiveTrace.milliseconds(now - last))
        target = min(260, target + 40)
      } else { target = 160 }
      // A short tail cannot wait forever for another packet.
      timer = Task { [weak self, target] in
        do { try await Task.sleep(for: .milliseconds(target)) } catch { return }
        guard !Task.isCancelled else { return }
        self?.drain()
      }
    }
    staged.append(pcm)
    if staged.count >= target * 48 { drain() } // 24 kHz, mono PCM16
  }

  private func drain() {
    timer?.cancel()
    timer = nil
    guard !stopped, !staged.isEmpty else { return }
    record?(.stagedMS, staged.count / 48)
    output.play(staged)
    staged = Data()
  }

  public func flush() {
    timer?.cancel()
    timer = nil
    staged = Data()
    last = nil
    output.flush()
  }

  public func stop() {
    stopped = true
    flush()
    output.stop()
  }
}

/// Exactly 200 ms of synthetic sound per round trip. No live request,
/// microphone input or connection to a Mac.
public enum WatchSoundPacket {
  private static let magic = Data("PSC1".utf8)
  public static func make(_ index: UInt8) -> Data {
    var data = magic + Data([index])
    for i in 0..<4800 {
      let envelope = Double(min(120, i, 4799 - i)) / 120
      var value = Int16(1800 * envelope * sin(Double(i) * .pi * (index.isMultiple(of: 2) ? 880 : 1100) / 24000)).littleEndian
      withUnsafeBytes(of: &value) { data.append(contentsOf: $0) }
    }
    return data
  }
  public static func valid(_ data: Data) -> Bool { data.count == 9605 && data.starts(with: magic) }
}
