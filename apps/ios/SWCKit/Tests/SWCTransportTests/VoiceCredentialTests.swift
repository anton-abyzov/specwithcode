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

/// A locked phone's connection on the voice login (1690 AC-02).
@Suite struct LockedVoiceConnectionTests {
  let route = ConnectAuthorizer.route(for: ConnectEndpoint(httpBaseUrl: "https://env-1.tunnels.example.com", wsBaseUrl: "wss://env-1.tunnels.example.com"))!

  func saved(_ store: InMemoryVoiceCredentialStore, scopes: [String] = [RelayClient.voiceScope], lifetime: TimeInterval = 86_400) throws {
    try store.save(VoiceCredential(environmentId: "env-1", token: "voice-token", expiresAt: Date().addingTimeInterval(lifetime), scopes: scopes))
  }

  @Test func theSavedLoginIsUsedWithTheDeviceKey() async throws {
    let store = InMemoryVoiceCredentialStore()
    try saved(store)
    let keys = FixedKeyStore()
    let (credential, key) = try await VoiceConnectAuthorizer(store: store, keys: keys).credential(for: "env-1", at: route, refresh: false)
    #expect(credential.token == "voice-token")
    #expect(credential.permissions == ["voice:converse"])
    #expect(key.thumbprint == keys.key.thumbprint)
  }

  @Test func noLoginAWiderOneOrAnExpiredOneNeedsUnlocking() async throws {
    for setup in [{ (_: InMemoryVoiceCredentialStore) in }, { try saved($0, scopes: ["voice:converse", "orchestration:read"]) }, { try saved($0, lifetime: -1) }] {
      let store = InMemoryVoiceCredentialStore()
      try setup(store)
      await #expect(throws: TransportError.needsRepair) {
        _ = try await VoiceConnectAuthorizer(store: store, keys: FixedKeyStore()).credential(for: "env-1", at: route, refresh: false)
      }
    }
  }

  @Test func aRefusedLoginIsDroppedLikeASignOut() async throws {
    let store = InMemoryVoiceCredentialStore()
    try saved(store)
    await #expect(throws: TransportError.needsRepair) {
      _ = try await VoiceConnectAuthorizer(store: store, keys: FixedKeyStore()).credential(for: "env-1", at: route, refresh: true)
    }
    #expect(try store.credential(for: "env-1") == nil)
  }

  func connection(_ store: InMemoryVoiceCredentialStore, keys: FixedKeyStore = FixedKeyStore(), upgrade: [FakeConnector.Step] = []) -> (MachineConnection, FakeHTTP, FakeConnector) {
    let support = MachineConnectionTests()
    let record = MachineRecord(environmentId: "env-1", label: "Mac", routes: [], connectRoute: route)
    let http = FakeHTTP { request in
      switch request.url?.path {
      case "/.well-known/studio/environment": return (200, Captured.descriptor(environmentId: "env-1", version: 2))
      // The machine refuses a voice login a ticket.
      case "/api/auth/websocket-ticket": return (403, "{}")
      default: return (404, "")
      }
    }
    let connector = FakeConnector(upgrade)
    let connection = MachineConnection(record: record, credentials: InMemoryCredentialStore(),
      http: MachineHTTP(transport: http, now: { MachineConnectionTests.now }), connector: connector,
      configuration: support.configuration(), authorizer: VoiceConnectAuthorizer(store: store, keys: keys))
    return (connection, http, connector)
  }

  /// Contract section 2 item 7: `GET /ws` with `Authorization: DPoP <token>`
  /// and a proof for `https://<host>/ws`; no ticket.
  @Test func aLockedConnectionOpensOnTheVoiceTokenWithoutATicket() async throws {
    let store = InMemoryVoiceCredentialStore()
    try saved(store)
    let keys = FixedKeyStore()
    let (connection, http, connector) = connection(store, keys: keys)
    await connection.setActive(true)
    #expect(await eventually { await connection.status.state == .connected })
    #expect(http.requests(path: "/api/auth/websocket-ticket").isEmpty, "A voice login never asks for a ticket")
    let url = try #require(connector.urls.first)
    #expect(url.scheme == "wss" && url.host == "env-1.tunnels.example.com" && url.path == "/ws")
    #expect(url.query?.contains("wsTicket") == false)
    #expect(url.query?.contains("connectionMethod=relay") == true)
    let headers = try #require(connector.headers.first)
    #expect(headers["Authorization"] == "DPoP voice-token")
    let proof = try JWS.parts(try #require(headers["DPoP"]))
    #expect(proof.payload["htm"] as? String == "GET")
    #expect(proof.payload["htu"] as? String == "https://env-1.tunnels.example.com/ws")
    #expect(proof.payload["ath"] != nil, "Bound to the voice token")
    #expect((proof.header["jwk"] as? [String: String])?["x"] == Base64URL.encode(keys.key.publicX), "The device's own key")
    await connection.setActive(false)
  }

  @Test(arguments: [401, 403]) func aRemovedPhoneLosesItsVoiceLoginAtTheUpgrade(status: Int) async throws {
    let store = InMemoryVoiceCredentialStore()
    try saved(store)
    let (connection, _, _) = connection(store, upgrade: [.fail(.upgradeFailed(status: status))])
    await connection.setActive(true)
    #expect(await eventually { await connection.status.state == .needsRepair })
    #expect(try store.credential(for: "env-1") == nil)
    await connection.setActive(false)
  }

  @Test func anUnreachableMachineKeepsTheVoiceLogin() async throws {
    let store = InMemoryVoiceCredentialStore()
    try saved(store)
    let (connection, _, connector) = connection(store, upgrade: [.fail(.unreachable("down")), .fail(.upgradeFailed(status: 502))])
    await connection.setActive(true)
    #expect(await eventually { connector.urls.count >= 2 })
    #expect(try store.credential(for: "env-1") != nil)
    await connection.setActive(false)
  }

  @Test func theFullSessionStillUsesATicket() {
    struct Full: ConnectAuthorizing {
      func credential(for environmentId: String, at route: MachineRoute, refresh: Bool) async throws -> (MachineCredential, any DpopKey) { throw TransportError.needsRepair }
    }
    #expect(!Full().upgradesWithDpop)
    #expect(VoiceConnectAuthorizer(store: InMemoryVoiceCredentialStore(), keys: FixedKeyStore()).upgradesWithDpop)
  }

  @Test func aLoginIsRenewedADayAhead() async throws {
    let minter = FakeMinter(lifetime: 3 * 3600)
    let provider = VoiceCredentialProvider(store: InMemoryVoiceCredentialStore(), minter: minter)
    _ = try await provider.credential(for: "env-1", renewBefore: 86_400)
    _ = try await provider.credential(for: "env-1", renewBefore: 86_400)
    #expect(minter.minted.count == 2, "Three hours left is renewed while unlocked")
    _ = try await provider.credential(for: "env-1")
    #expect(minter.minted.count == 2, "A turn keeps it")
  }
}
