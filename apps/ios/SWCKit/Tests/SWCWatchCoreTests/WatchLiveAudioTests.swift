import Foundation
import SWCLiveAudio
import SWCWatchCore
import Testing

@MainActor private final class Speaker: LivePlayback {
  var played: [Data] = []
  var isPlaying = false
  func play(_ pcm: Data) { played.append(pcm); isPlaying = true }
  func flush() { isPlaying = false }
  func stop() { flush() }
}

@MainActor @Suite struct WatchLiveAudioTests {
  @Test func shortTailPlaysButInterruptedOrStoppedAudioNeverReturns() async throws {
    let speaker = Speaker()
    let buffer = WatchBufferedPlayback(speaker)
    let frame = Data(repeating: 1, count: 4800)
    buffer.play(frame)
    #expect(buffer.isPlaying && !speaker.isPlaying)
    buffer.flush()
    let tail = Data([3, 4])
    buffer.play(tail)
    try await Task.sleep(for: .milliseconds(310))
    #expect(speaker.played == [tail])
    buffer.flush()
    buffer.play(frame)
    buffer.play(frame)
    #expect(speaker.played == [tail, frame + frame])
    speaker.isPlaying = false
    buffer.play(frame)
    buffer.stop()
    buffer.play(frame)
    try await Task.sleep(for: .milliseconds(310))
    #expect(!buffer.isPlaying && speaker.played.count == 2)
  }

  @Test func traceKeepsBuildAndRecentEventsOnly() throws {
    var trace = WatchLiveTrace()
    trace.add(.build, 67, at: 0)
    for i in 1...500 { trace.add(.exchangeMS, i, at: i) }
    #expect(trace.events.count == 192)
    #expect(trace.events.first?.value == 67)
    #expect(trace.events.last?.value == 500)
    #expect(try JSONEncoder().encode(trace).count < 32768)
    let tone = WatchSoundPacket.make(5)
    #expect(WatchSoundPacket.valid(tone))
    #expect(tone != WatchSoundPacket.make(6))
    #expect(!WatchSoundPacket.valid(tone.dropLast()))
    #expect(throws: (any Error).self) { try WatchLiveWire.read(tone) }
  }

  @Test func legacyStartNegotiatesOnlyWithANewPhone() throws {
    let answer = WatchLiveAnswer.started(.init(sessionId: "s", secondsLeft: 60))
    let old = try PropertyListEncoder().encode(answer)
    let updated = try WatchLiveWire.reply(answer, number: nil)
    #expect(!WatchLiveWire.offered(old))
    #expect(WatchLiveWire.offered(updated))
    guard case .started = try PropertyListDecoder().decode(WatchLiveAnswer.self, from: updated),
          case .started = try WatchLiveWire.answer(old, number: nil) else { Issue.record("mixed versions"); return }
    let id = UUID()
    let frames: [LiveUplink] = (0..<10).map { .audio(seq: $0, pcm: Data(repeating: UInt8($0), count: 960)) }
    let packet = WatchLivePacket.exchange(id, frames)
    let legacy = try WatchLiveWire.request(packet, number: nil)
    let binary = try WatchLiveWire.request(packet, number: 7)
    let (decoded, n) = try WatchLiveWire.read(binary)
    guard case let .exchange(session, audio) = decoded else { Issue.record("exchange missing"); return }
    #expect(n == 7 && session == id && audio == frames)
    #expect(binary.count < legacy.count * 85 / 100)
    let messages: [LiveDownlink] = (0..<6).map { .audio(pcm: Data(repeating: UInt8($0), count: 4800)) }
    let before = try WatchLiveWire.reply(.messages(messages), number: nil)
    let after = try WatchLiveWire.reply(.messages(messages), number: 7)
    print("PCM bytes up \(legacy.count) -> \(binary.count), down \(before.count) -> \(after.count)")
    #expect(after.count < before.count * 85 / 100)
    guard case let .messages(out) = try WatchLiveWire.answer(after, number: 7) else { Issue.record("answer missing"); return }
    #expect(out == messages)
    #expect(throws: LiveUnavailable.phoneIncompatible) { try WatchLiveWire.answer(after, number: 6) }
  }
}
