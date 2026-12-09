import Foundation
import SWCTransport
import SWCWire

/// The voice calls on one machine's socket (1690 contract section 4). Errors
/// keep their `ServerError`, so a `VoiceConverseError` stays readable.
@MainActor
public protocol VoiceRpc: AnyObject {
  func call(_ method: String, _ payload: JSONValue) async throws -> JSONValue
  /// Rechecks permission after connecting, immediately before dispatch.
  func call(_ method: String, _ payload: JSONValue, whileAllowed: @MainActor () -> Bool) async throws -> JSONValue
  /// A stream's values in order; each chunk is acknowledged once read.
  func stream(_ method: String, _ payload: JSONValue) async throws -> AsyncThrowingStream<JSONValue, Error>
}

public extension VoiceRpc {
  func call(_ method: String, _ payload: JSONValue, whileAllowed: @MainActor () -> Bool) async throws -> JSONValue {
    guard !Task.isCancelled, whileAllowed() else { throw CancellationError() }
    return try await call(method, payload)
  }


  func call<Input: Encodable, Output: Decodable>(_ method: String, _ input: Input, as output: Output.Type) async throws -> Output {
    try await call(method, .from(input)).decode(Output.self)
  }
}

extension LiveEngine {
  /// The voice calls on `environmentId`, over the phone's full session.
  public func voiceRpc(_ environmentId: String) -> any VoiceRpc {
    MachineVoiceRpc(engine: self, environmentId: environmentId)
  }
}

@MainActor
final class MachineVoiceRpc: VoiceRpc {
  let engine: LiveEngine
  let environmentId: String

  init(engine: LiveEngine, environmentId: String) {
    self.engine = engine
    self.environmentId = environmentId
  }

  func call(_ method: String, _ payload: JSONValue) async throws -> JSONValue {
    try await call(method, payload, whileAllowed: { true })
  }

  func call(_ method: String, _ payload: JSONValue, whileAllowed: @MainActor () -> Bool) async throws -> JSONValue {
    let socket = try await engine.awaitSocket(environmentId)
    guard !Task.isCancelled, whileAllowed() else { throw CancellationError() }
    return try await socket.call(tag: method, payload: payload)
  }

  func stream(_ method: String, _ payload: JSONValue) async throws -> AsyncThrowingStream<JSONValue, Error> {
    let socket = try await engine.awaitSocket(environmentId)
    let chunks = await socket.stream(tag: method, payload: payload)
    return AsyncThrowingStream { continuation in
      let task = Task {
        do {
          for try await chunk in chunks {
            for value in chunk.values { continuation.yield(value) }
            chunk.ack()
          }
          continuation.finish()
        } catch {
          continuation.finish(throwing: error)
        }
      }
      continuation.onTermination = { _ in task.cancel() }
    }
  }
}
