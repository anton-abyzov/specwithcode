import Foundation
import Testing
import SWCSync
import SWCWire
@testable import SWCVoice

@MainActor @Suite struct ComputerVoiceSpeakerTests {
  final class Local: VoiceSpeaking {
    var onFinish: (() -> Void)?
    var onStop: (() -> Void)?
    var words: [String] = []
    func speak(_ text: String) { words.append(text); onFinish?() }
    func stop() {}
  }

  final class Rpc: VoiceRpc {
    var provider = "elevenlabs"
    var key = "••••••"
    var methods: [String] = []
    func call(_ method: String, _ payload: JSONValue) async throws -> JSONValue {
      methods.append(method)
      switch method {
      case "server.getSettings": return .object(["voice": .object(["provider": .string(provider), "elevenLabsApiKey": .string(key)])])
      case "voice.synthesize": return .object(["audio": .string("YWJj")])
      default: throw CancellationError()
      }
    }
    func stream(_ method: String, _ payload: JSONValue) async throws -> AsyncThrowingStream<JSONValue, Error> { throw CancellationError() }
  }

  @Test func selectsComputerOnlyWithKeyAndFullSession() async throws {
    let rpc = Rpc()
    #expect(try await ComputerVoiceSpeaker.audio(for: "hello", rpc: rpc, unlocked: { false }) == nil)
    #expect(rpc.methods.isEmpty)
    #expect(try await ComputerVoiceSpeaker.audio(for: "hello", rpc: rpc, unlocked: { true }) == Data("abc".utf8))
    rpc.provider = "local"
    #expect(try await ComputerVoiceSpeaker.audio(for: "hello", rpc: rpc, unlocked: { true }) == nil)
    rpc.key = ""
    rpc.provider = "elevenlabs"
    #expect(try await ComputerVoiceSpeaker.audio(for: "hello", rpc: rpc, unlocked: { true }) == nil)
    #expect(rpc.methods.filter { $0 == "voice.synthesize" }.count == 1)
  }

  @Test func errorFallsBackOnce() async {
    let local = Local()
    let speaker = ComputerVoiceSpeaker(makeFallback: { local }) { _ in throw CancellationError() }
    await withCheckedContinuation { done in
      speaker.onFinish = { done.resume() }
      speaker.speak("reply")
    }
    #expect(local.words == ["reply"])
  }

  @Test func lateResponseAfterTimeoutCannotSpeakAgain() async {
    let local = Local()
    var delayed: CheckedContinuation<Data?, Never>?
    let speaker = ComputerVoiceSpeaker(timeout: .milliseconds(5), makeFallback: { local }) { _ in
      await withCheckedContinuation { delayed = $0 }
    }
    await withCheckedContinuation { done in
      speaker.onFinish = { done.resume() }
      speaker.speak("reply")
    }
    delayed?.resume(returning: nil)
    await Task.yield()
    #expect(local.words == ["reply"])
  }
}
