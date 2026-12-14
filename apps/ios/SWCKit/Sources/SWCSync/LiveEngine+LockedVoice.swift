import Foundation
import SWCTransport
import SWCWire

/// Talking to Persi with the phone locked (1690 AC-02). While unlocked, the
/// phone mints a voice-only login per machine and keeps it readable after
/// first unlock; locked, it opens a second connection with that login, which
/// the machine lets make only the voice calls.
extension LiveEngine {
  /// Renewed this long ahead while unlocked, so a locked phone has days left.
  static let lockedVoiceRenewal: TimeInterval = 86_400

  /// Mints or keeps the voice login for `environmentId`. Call only unlocked.
  /// False when the machine refused (its owner's switch is off, or this
  /// phone was removed) or cannot be reached; a refusal drops any saved login.
  @discardableResult
  public func prepareLockedVoice(_ environmentId: String) async -> Bool {
    guard let connect else { return false }
    do {
      _ = try await connect.voice.credential(for: environmentId, renewBefore: Self.lockedVoiceRenewal)
      return true
    } catch let error as ConnectError where !error.isOffline {
      try? connect.voice.forget(environmentId)
      return false
    } catch TransportError.pairingCodeRejected, TransportError.needsRepair {
      try? connect.voice.forget(environmentId)
      return false
    } catch TransportError.awaitingApproval {
      // `device_not_approved` at the redeem: a removed phone. A sign-out.
      try? connect.voice.forget(environmentId)
      return false
    } catch {
      return false
    }
  }

  /// Whether a locked turn could run on `environmentId` now.
  public func hasLockedVoice(_ environmentId: String) -> Bool {
    connect?.voice.hasCredential(for: environmentId) ?? false
  }

  /// Drops the voice logins, e.g. on sign-out or with the switch turned off here.
  public func forgetLockedVoice(_ environmentIds: [String]) {
    guard let connect else { return }
    for id in environmentIds {
      try? connect.voice.forget(id)
      if let connection = voiceConnections.removeValue(forKey: id) {
        Task { await connection.setActive(false) }
      }
    }
  }

  /// The voice calls on `environmentId` over the voice-only login; nil with
  /// no login saved or no Connect route to the machine.
  public func lockedVoiceRpc(_ environmentId: String) -> (any VoiceRpc)? {
    guard let connect, hasLockedVoice(environmentId),
          let record = machines[environmentId]?.record, let route = record.connectRoute else { return nil }
    let connection: MachineConnection
    if let existing = voiceConnections[environmentId] {
      connection = existing
    } else {
      // Connect only: the direct routes hold the full session's token.
      let voiceRecord = MachineRecord(environmentId: environmentId, label: record.label, routes: [], connectRoute: route)
      connection = MachineConnection(record: voiceRecord, credentials: InMemoryCredentialStore(), http: http, connector: connector, configuration: options.connection, authorizer: connect.lockedVoiceAuthorizer)
      voiceConnections[environmentId] = connection
    }
    return LockedVoiceRpc(connection: connection, wait: options.socketWait) { [weak self] in
      self?.voiceConnections[environmentId] === connection
    }
  }

  /// Lets the voice-only connection go once the locked turn is over.
  public func releaseLockedVoice(_ environmentId: String) {
    guard let connection = voiceConnections.removeValue(forKey: environmentId) else { return }
    Task { await connection.setActive(false) }
  }
}

/// `VoiceRpc` over a connection of its own. A connection that needs repair
/// (no login, or the machine refused it) fails at once.
@MainActor
final class LockedVoiceRpc: VoiceRpc {
  let connection: MachineConnection
  let wait: Duration

  private let ownsConnection: @MainActor () -> Bool

  init(connection: MachineConnection, wait: Duration, ownsConnection: @escaping @MainActor () -> Bool) {
    self.ownsConnection = ownsConnection
    self.connection = connection
    self.wait = wait
  }

  func call(_ method: String, _ payload: JSONValue) async throws -> JSONValue {
    try await socket().call(tag: method, payload: payload)
  }

  func stream(_ method: String, _ payload: JSONValue) async throws -> AsyncThrowingStream<JSONValue, Error> {
    let chunks = try await socket().stream(tag: method, payload: payload)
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

  private func socket() async throws -> RpcSocket {
    let connection = connection
    let wait = wait
    // A late stream or close must never restart a released voice socket.
    guard ownsConnection() else { throw CancellationError() }
    await connection.setActive(true)
    guard ownsConnection() else {
      await connection.setActive(false)
      throw CancellationError()
    }
    return try await withThrowingTaskGroup(of: RpcSocket.self) { group in
      group.addTask {
        for await socket in await connection.connectedSockets() where !(await socket.isClosed) { return socket }
        throw TransportError.closed
      }
      group.addTask {
        for await status in await connection.statusUpdates() where status.state == .needsRepair {
          throw TransportError.needsRepair
        }
        throw TransportError.closed
      }
      group.addTask {
        try await Task.sleep(for: wait)
        throw TransportError.unreachable("No voice connection")
      }
      defer { group.cancelAll() }
      guard let socket = try await group.next() else { throw TransportError.closed }
      return socket
    }
  }
}
