import Foundation
import Testing
import SWCTransport
@testable import SWCSync

/// 1795 D-02: the voice-only login signs with the full session's device key,
/// so the Mac matches a Watch session moving to it by device and turn.
@MainActor @Suite struct LockedVoiceKeyTests {
  @Test func releasedLoginRejectsLateSendsAndStreams() async {
    let connection = MachineConnection(record: MachineRecord(environmentId: "gone", label: "Mac", routes: []),
                                       credentials: InMemoryCredentialStore())
    let rpc = LockedVoiceRpc(connection: connection, wait: .milliseconds(10)) { false }
    await #expect(throws: CancellationError.self) { _ = try await rpc.call("voice.liveSend", .object([:])) }
    await #expect(throws: CancellationError.self) { _ = try await rpc.stream("voice.liveListen", .object([:])) }
  }

  @Test func theLockedAndFullAuthorizersShareOneDeviceKey() async throws {
    let voiceStore = InMemoryVoiceCredentialStore()
    try voiceStore.save(VoiceCredential(environmentId: "env-1", token: "voice-token", expiresAt: Date().addingTimeInterval(3_600)))
    let defaults = try #require(UserDefaults(suiteName: "locked-key-\(UUID().uuidString)"))
    let connect = ConnectRuntime(
      account: FakeAccount(signedIn: true),
      credentials: InMemoryCredentialStore(),
      clientLabel: "iPhone",
      device: ConnectDevice(label: "iPhone", iosMajorVersion: 26, appVersion: "0.1.0", bundleId: "com.specwithcode.ios", apsEnvironment: nil),
      keys: InMemoryDpopKeyStore(),
      voiceStore: voiceStore,
      phoneIdentityStore: FixedPhoneIdentity(value: nil),
      defaults: defaults
    )
    // The full session's authorizer signs with this relay's keys.
    let full = try connect.relay.keys.loadOrCreate()
    let route = MachineRoute(httpBase: URL(string: "https://env-1.tunnels.example.com/")!, wsBase: URL(string: "wss://env-1.tunnels.example.com/")!)
    let (credential, locked) = try await connect.lockedVoiceAuthorizer.credential(for: "env-1", at: route, refresh: false)
    #expect(credential.token == "voice-token")
    #expect(locked.thumbprint == full.thumbprint, "One device key for both logins")
  }
}
