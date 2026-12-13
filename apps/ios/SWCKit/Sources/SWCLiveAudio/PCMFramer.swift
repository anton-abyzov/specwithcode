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
    var bytes = Data(capacity: samples.count * 2)
    for sample in samples {
      let value = UInt16(bitPattern: sample.littleEndian)
      bytes.append(UInt8(value & 0xFF))
      bytes.append(UInt8(value >> 8))
    }
    return bytes
  }

  public static func samples(_ data: Data) -> [Int16] {
    var out: [Int16] = []
    out.reserveCapacity(data.count / 2)
    var index = data.startIndex
    while index + 1 < data.endIndex {
      out.append(Int16(bitPattern: UInt16(data[index]) | UInt16(data[index + 1]) << 8))
      index += 2
    }
    return out
  }
}
