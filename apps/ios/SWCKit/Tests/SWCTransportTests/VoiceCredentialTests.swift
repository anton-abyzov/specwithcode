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
  var thumbprints: [String] { calls.withLock { $0 } }
  func mintVoiceCredential(environmentId: String, voiceKeyThumbprint: String) async throws -> VoiceCredential {
    calls.withLock { $0.append(voiceKeyThumbprint) }
    return VoiceCredential(environmentId: environmentId, token: "voice-\(thumbprints.count)", expiresAt: Date().addingTimeInterval(lifetime), scopes: scopes)
  }
}

/// The voice-only key and credential (1690 AC-02).
@Suite struct VoiceCredentialTests {
  @Test func theVoiceItemsLiveInTheAppGroupAfterFirstUnlock() {
    let store = KeychainVoiceCredentialStore()
    let query = store.itemQuery("env-1")
    #expect(query[kSecAttrAccessGroup as String] as? String == "group.com.specwithcode.ios")
    #expect(query[kSecAttrService as String] as? String == "com.specwithcode.ios.voice")
    #expect((query[kSecAttrSynchronizable as String] as? Bool) == false)
    #expect(KeychainVoiceCredentialStore.accessible == kSecAttrAccessibleAfterFirstUnlockThisDeviceOnly)

    let keys = VoiceKeychain.keyStore()
    #expect(keys.query()[kSecAttrAccessGroup as String] as? String == "group.com.specwithcode.ios")
    #expect(keys.service != KeychainDpopKeyStore.defaultService, "The voice key is a second key, not the device's main key")
    #expect(VoiceKeychain.keyStore(accessGroup: nil).query()[kSecAttrAccessGroup as String] == nil)
    #expect(KeychainDpopKeyStore().query()[kSecAttrAccessGroup as String] == nil, "The main key stays in the app's own group")
  }

  @Test func aCredentialIsMintedForTheVoiceKeyAndReused() async throws {
    let keys = InMemoryDpopKeyStore()
    let minter = FakeMinter()
    let provider = VoiceCredentialProvider(store: InMemoryVoiceCredentialStore(), keys: keys, minter: minter)
    let first = try await provider.credential(for: "env-1")
    let again = try await provider.credential(for: "env-1")
    #expect(first == again)
    #expect(minter.thumbprints == [try keys.loadOrCreate().thumbprint])
  }

  @Test func anExpiringCredentialIsMintedAgain() async throws {
    let minter = FakeMinter(lifetime: 60)
    let provider = VoiceCredentialProvider(store: InMemoryVoiceCredentialStore(), keys: InMemoryDpopKeyStore(), minter: minter)
    _ = try await provider.credential(for: "env-1")
    _ = try await provider.credential(for: "env-1")
    #expect(minter.thumbprints.count == 2)
  }

  @Test func aWiderTokenIsRefusedAndNotSaved() async throws {
    let store = InMemoryVoiceCredentialStore()
    let provider = VoiceCredentialProvider(store: store, keys: InMemoryDpopKeyStore(), minter: FakeMinter(scopes: [RelayClient.voiceScope, "orchestration:operate"]))
    await #expect(throws: VoiceCredentialProvider.Failure.notVoiceOnly) { try await provider.credential(for: "env-1") }
    #expect(try store.credential(for: "env-1") == nil)
  }

  @Test func forgettingDropsTheCredentialAndTheKey() async throws {
    let keys = InMemoryDpopKeyStore()
    let store = InMemoryVoiceCredentialStore()
    let provider = VoiceCredentialProvider(store: store, keys: keys, minter: FakeMinter())
    _ = try await provider.credential(for: "env-1")
    let before = try keys.loadOrCreate().thumbprint
    try provider.forget("env-1")
    #expect(try store.credential(for: "env-1") == nil)
    #expect(try keys.loadOrCreate().thumbprint != before)
  }

  @Test func theRelayExchangesVoiceConverseWithTheVoiceKey() async throws {
    let fake = FakeHTTP { request in
      request.url?.path == "/v1/client/dpop-token" ? (200, RelayFixture.token) : (404, "{}")
    }
    let main = FixedKeyStore()
    let voice = InMemoryDpopKeyStore()
    let relay = RelayClient(config: RelayFixture.config, session: FakeSession(), keys: main, transport: fake)
    let (token, thumbprint) = try await relay.voiceAccessToken(voiceKeys: voice)
    #expect(token == "relay-at")
    #expect(thumbprint == (try voice.loadOrCreate().thumbprint))
    #expect(thumbprint != main.key.thumbprint)
    let exchange = try #require(fake.requests(path: "/v1/client/dpop-token").first)
    #expect(RelayFixture.form(exchange)["scope"] == "voice:converse")
    let proof = try JWS.parts(try #require(exchange.value(forHTTPHeaderField: "DPoP")))
    let jwk = try #require(proof.header["jwk"] as? [String: Any])
    #expect(jwk["x"] as? String == (try voice.loadOrCreate().jwk.x), "The exchange proof is signed by the voice key")
  }
}
