import Foundation
import Security
import Synchronization
import Testing
@testable import SWCTransport

final class FakeMinter: VoiceCredentialMinting {
  private let calls = Mutex<[String]>([])
  let scopes: [String]
  let lifetime: TimeInterval
  init(scopes: [String] = [RelayClient.voiceScope], lifetime: TimeInterval = 3600) {
    self.scopes = scopes
    self.lifetime = lifetime
  }
  var minted: [String] { calls.withLock { $0 } }
  func mintVoiceCredential(environmentId: String) async throws -> VoiceCredential {
    let count = calls.withLock { $0.append(environmentId); return $0.count }
    return VoiceCredential(environmentId: environmentId, token: "voice-\(count)", expiresAt: Date().addingTimeInterval(lifetime), scopes: scopes)
  }
}

/// The voice-only credential (1690 AC-02, contract section 2).
@Suite struct VoiceCredentialTests {
  static let voiceToken = #"{"access_token":"voice.sig","issued_token_type":"urn:ietf:params:oauth:token-type:access_token","token_type":"DPoP","expires_in":604800,"scope":"voice:converse"}"#
  static let relayVoiceToken = #"{"access_token":"relay-voice","token_type":"DPoP","expires_in":300,"issued_token_type":"urn:ietf:params:oauth:token-type:access_token","scope":"voice:converse"}"#

  @Test func theCredentialLivesInTheAppGroupAfterFirstUnlock() {
    let query = KeychainVoiceCredentialStore().itemQuery("env-1")
    #expect(query[kSecAttrAccessGroup as String] as? String == "group.com.specwithcode.ios")
    #expect(query[kSecAttrService as String] as? String == "com.specwithcode.ios.voice")
    #expect((query[kSecAttrSynchronizable as String] as? Bool) == false)
    #expect(KeychainVoiceCredentialStore.accessible == kSecAttrAccessibleAfterFirstUnlockThisDeviceOnly)
  }

  @Test func aCredentialIsMintedOnceAndReused() async throws {
    let minter = FakeMinter()
    let provider = VoiceCredentialProvider(store: InMemoryVoiceCredentialStore(), minter: minter)
    let first = try await provider.credential(for: "env-1")
    #expect(try await provider.credential(for: "env-1") == first)
    #expect(minter.minted == ["env-1"])
  }

  @Test func anExpiringCredentialIsMintedAgain() async throws {
    let minter = FakeMinter(lifetime: 60)
    let provider = VoiceCredentialProvider(store: InMemoryVoiceCredentialStore(), minter: minter)
    _ = try await provider.credential(for: "env-1")
    _ = try await provider.credential(for: "env-1")
    #expect(minter.minted.count == 2)
  }

  @Test func aWiderTokenIsRefusedAndNotSaved() async throws {
    let store = InMemoryVoiceCredentialStore()
    let provider = VoiceCredentialProvider(store: store, minter: FakeMinter(scopes: [RelayClient.voiceScope, "orchestration:operate"]))
    await #expect(throws: VoiceCredentialProvider.Failure.notVoiceOnly) { try await provider.credential(for: "env-1") }
    #expect(try store.credential(for: "env-1") == nil)
  }

  @Test func forgettingDropsOnlyTheCredential() async throws {
    let store = InMemoryVoiceCredentialStore()
    let provider = VoiceCredentialProvider(store: store, minter: FakeMinter())
    _ = try await provider.credential(for: "env-1")
    try provider.forget("env-1")
    #expect(try store.credential(for: "env-1") == nil)
  }

  /// Relay token with `voice:converse`, connect asking for that scope, redeem
  /// at the machine: all three signed by the phone's one, approved key.
  @Test func theMintUsesTheExistingKeyThroughout() async throws {
    let keys = FixedKeyStore()
    let relayHTTP = FakeHTTP { request in
      request.url?.path == "/v1/client/dpop-token" ? (200, Self.relayVoiceToken) : (200, RelayFixture.connect)
    }
    let machine = FakeHTTP { _ in (200, Self.voiceToken) }
    let relay = RelayClient(config: RelayFixture.config, session: FakeSession(), keys: keys, transport: relayHTTP)
    let minter = ConnectVoiceMinter(relay: relay, http: MachineHTTP(transport: machine), deviceId: "device-1", clientLabel: "Anton's iPhone")

    let credential = try await minter.mintVoiceCredential(environmentId: "env-1")
    #expect(credential.token == "voice.sig")
    #expect(credential.isVoiceOnly)
    #expect(abs(credential.expiresAt.timeIntervalSinceNow - 604_800) < 60, "A voice session lasts 7 days")

    let exchange = try #require(relayHTTP.requests(path: "/v1/client/dpop-token").first)
    #expect(RelayFixture.form(exchange)["scope"] == "voice:converse")
    #expect(RelayFixture.form(exchange)["client_id"] == "studio-mobile")

    let connect = try #require(relayHTTP.requests(path: "/v1/environments/env-1/connect").first)
    let connectBody = try #require(connect.httpBody)
    let body = try #require(try JSONSerialization.jsonObject(with: connectBody) as? [String: String])
    #expect(body == ["scope": "voice:converse", "deviceId": "device-1", "clientProofKeyThumbprint": keys.key.thumbprint])

    let redeem = try #require(machine.requests.first)
    #expect(redeem.url?.path == "/oauth/token")
    #expect(RelayFixture.form(redeem)["scope"] == nil, "The redeem omits scope; the machine grants voice:converse alone")
    for request in [exchange, connect, redeem] {
      let header = try #require(request.value(forHTTPHeaderField: "DPoP"))
      let proof = try JWS.parts(header)
      #expect((proof.header["jwk"] as? [String: String])?["x"] == Base64URL.encode(keys.key.publicX), "Signed by the device's own key")
    }
  }

  @Test func anOrdinaryConnectStillAsksForEnvironmentConnect() async throws {
    let relayHTTP = FakeHTTP { request in
      request.url?.path == "/v1/client/dpop-token" ? (200, RelayFixture.token) : (200, RelayFixture.connect)
    }
    let relay = RelayClient(config: RelayFixture.config, session: FakeSession(), keys: FixedKeyStore(), transport: relayHTTP)
    _ = try await relay.connect("env-1", deviceId: nil)
    let exchange = try #require(relayHTTP.requests(path: "/v1/client/dpop-token").first)
    #expect(RelayFixture.form(exchange)["scope"] == "environment:connect")
    let connect = try #require(relayHTTP.requests(path: "/v1/environments/env-1/connect").first)
    let connectBody = try #require(connect.httpBody)
    let body = try #require(try JSONSerialization.jsonObject(with: connectBody) as? [String: Any])
    #expect(body["scope"] == nil)
  }
}
