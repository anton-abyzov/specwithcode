import Foundation

/// Cuts microphone audio into fixed frames of 24 kHz mono 16-bit PCM for the
/// relay (1690 D-08). Pure, so it is tested on a Mac.
public struct PCMFramer: Sendable {
  public static let sampleRate = 24_000
  /// 20 ms: small enough for a quick barge-in, large enough to keep the stream light.
  public static let frameDuration: Duration = .milliseconds(20)
  public static var samplesPerFrame: Int { sampleRate / 50 }

  private var pending: [Int16] = []

  public init() {}

  /// Adds samples already at 24 kHz; returns every whole frame now ready.
  public mutating func push(_ samples: [Int16]) -> [[Int16]] {
    pending.append(contentsOf: samples)
    var frames: [[Int16]] = []
    let size = Self.samplesPerFrame
    while pending.count >= size {
      frames.append(Array(pending.prefix(size)))
      pending.removeFirst(size)
    }
    return frames
  }

  /// Drops a partial frame, for the end of a turn.
  public mutating func reset() { pending.removeAll() }

  /// Float samples in -1...1 to 16-bit, clipped.
  public static func int16(_ floats: [Float]) -> [Int16] {
    floats.map { Int16(max(-1, min(1, $0)) * Float(Int16.max)) }
  }

  /// Little-endian bytes, as the service expects.
  public static func data(_ samples: [Int16]) -> Data {
    // All supported Apple platforms are little-endian. Copy a frame in
    // one pass instead of appending each of its 960 bytes separately.
    samples.withUnsafeBytes { Data($0) }
  }

  public static func samples(_ data: Data) -> [Int16] {
    // Data may be an unaligned slice. Copy whole samples into aligned
    // storage, ignoring a trailing partial sample as before.
    let count = data.count / MemoryLayout<Int16>.size
    return Array(unsafeUninitializedCapacity: count) { buffer, initialized in
      let bytes = UnsafeMutableRawBufferPointer(buffer)
      data.copyBytes(to: bytes)
      initialized = count
    }
  }
}
