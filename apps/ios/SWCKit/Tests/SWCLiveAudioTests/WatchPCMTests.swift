import Foundation
import Testing
@testable import SWCLiveAudio

struct WatchPCMTests {
  #if canImport(AVFAudio)
  @Test func noiseFloorDeterminesWhetherTheGateCanSaveWork() {
    for (db, expected) in [(-50.0, 75), (-40.0, 3000)] {
      let amplitude = Int16((32767 * pow(10, db / 20)).rounded())
      let noise = (0..<480).map { $0.isMultiple(of: 2) ? amplitude : -amplitude }
      var tap = TapFrames()
      var deliveries = 0
      for _ in 0..<3000 where !tap.push(noise).isEmpty { deliveries += 1 }
      #expect(deliveries == expected)
    }
  }

  @Test func actualTapSuppressesQuietDeliveriesAndBatchesOnset() {
    var tap = TapFrames()
    let quiet = [Int16](repeating: 0, count: 480)
    let loud = [Int16](repeating: 900, count: 480)
    var deliveries = 0
    for _ in 0..<3000 where !tap.push(quiet).isEmpty { deliveries += 1 }
    #expect(deliveries == 75)
    let onset = tap.push(loud)
    #expect(onset == Array(repeating: 0, count: 15 * 480) + loud)
    tap = TapFrames()
    #expect(tap.push(loud) == loud)
  }
  #endif

  @Test func littleEndianIncludingUnalignedAndPartialSamples() {
    let values: [Int16] = [.min, -1, 0, 1, .max]
    let bytes = Data([0, 128, 255, 255, 0, 0, 1, 0, 255, 127])
    #expect(PCMFramer.data(values) == bytes)
    #expect(PCMFramer.samples((Data([9]) + bytes + Data([8])).dropFirst()) == values)
    #expect(PCMFramer.samples(Data([1])).isEmpty)
    #expect(PCMFramer.samples(Data()).isEmpty)
    #expect(PCMFramer.data([]).isEmpty)
    let all = Array(Int16.min...Int16.max)
    #expect(PCMFramer.samples(PCMFramer.data(all)) == all)
  }
}
