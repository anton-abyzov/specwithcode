import Foundation
import Security
import Synchronization
import SWCWire

/// The voice-only credential for one machine (1690 AC-02): it lets the phone
/// talk to Persi while locked and nothing else. Bound to the phone's existing,
/// approved DPoP key (a second key would be a new device); only the token is
/// separate, so losing it exposes no cards, threads or settings.
public struct VoiceCredential: Sendable, Hashable, Codable {
  public var environmentId: String
  public var token: String
  public var expiresAt: Date
  /// Always `voice:converse` today; kept so a wider token is refused.
  public var scopes: [String]

  public init(environmentId: String, token: String, expiresAt: Date, scopes: [String] = [RelayClient.voiceScope]) {
    self.environmentId = environmentId
    self.token = token
    self.expiresAt = expiresAt
    self.scopes = scopes
  }

  public func isExpired(now: Date = Date()) -> Bool { expiresAt <= now }

  /// Voice only: a token that carries any other scope is not used as a voice token.
  public var isVoiceOnly: Bool { scopes == [RelayClient.voiceScope] }
}

/// Mints a voice credential for a machine, with the phone unlocked.
public protocol VoiceCredentialMinting: Sendable {
  func mintVoiceCredential(environmentId: String) async throws -> VoiceCredential
}

/// The mint through SpecWithCode Connect (contract section 2): a relay token
/// holding `voice:converse`, a connect asking for that scope, and a redeem at
/// the machine with the same key. The machine answers only while its owner
/// has locked-phone voice on.
public struct ConnectVoiceMinter: VoiceCredentialMinting {
  let relay: RelayClient
  let http: MachineHTTP
  let deviceId: String?
  let clientLabel: String

  public init(relay: RelayClient, http: MachineHTTP = MachineHTTP(), deviceId: String?, clientLabel: String) {
    self.relay = relay
    self.http = http
    self.deviceId = deviceId
    self.clientLabel = clientLabel
  }

  public func mintVoiceCredential(environmentId: String) async throws -> VoiceCredential {
    let key = try relay.keys.loadOrCreate()
    let bootstrap = try await relay.connect(environmentId, deviceId: deviceId, voiceOnly: true)
    guard let base = ConnectEndpoint(httpBaseUrl: bootstrap.endpoint.httpBaseUrl, wsBaseUrl: bootstrap.endpoint.wsBaseUrl).httpBase else {
      throw TransportError.unreachable("No machine address for the voice credential")
    }
    let grant = try await http.redeemConnectCredential(bootstrap.credential, at: base, clientLabel: clientLabel, key: key)
    return VoiceCredential(environmentId: environmentId, token: grant.accessToken, expiresAt: grant.expiresAt, scopes: grant.scopes)
  }
}

/// Where the voice credential lives: the App Group's keychain access group,
/// readable after first unlock on this device only, so the App Shortcuts, the
/// Live Activity and CarPlay read it with the phone locked.
public enum VoiceKeychain {
  public static let credentialService = "com.specwithcode.ios.voice"
  /// The App Group doubles as a keychain access group on iOS.
  public static let appGroup = "group.com.specwithcode.ios"
}

public protocol VoiceCredentialStore: Sendable {
  func credential(for environmentId: String) throws -> VoiceCredential?
  func save(_ credential: VoiceCredential) throws
  func remove(for environmentId: String) throws
}

/// One generic-password item per machine: service `com.specwithcode.ios.voice`,
/// account = environment id, AfterFirstUnlockThisDeviceOnly, never synced.
public struct KeychainVoiceCredentialStore: VoiceCredentialStore {
  public let service: String
  public let accessGroup: String?

  public init(service: String = VoiceKeychain.credentialService, accessGroup: String? = VoiceKeychain.appGroup) {
    self.service = service
    self.accessGroup = accessGroup
  }

  func itemQuery(_ environmentId: String) -> [String: Any] {
    var query: [String: Any] = [
      kSecClass as String: kSecClassGenericPassword,
      kSecAttrService as String: service,
      kSecAttrAccount as String: environmentId,
      kSecAttrSynchronizable as String: kCFBooleanFalse as Any,
    ]
    if let accessGroup { query[kSecAttrAccessGroup as String] = accessGroup }
    #if os(macOS)
    query[kSecUseDataProtectionKeychain as String] = true
    #endif
    return query
  }

  /// Readable with the phone locked once it has been unlocked since boot.
  static var accessible: CFString { kSecAttrAccessibleAfterFirstUnlockThisDeviceOnly }

  public func credential(for environmentId: String) throws -> VoiceCredential? {
    var query = itemQuery(environmentId)
    query[kSecReturnData as String] = true
    query[kSecMatchLimit as String] = kSecMatchLimitOne
    var result: CFTypeRef?
    let status = SecItemCopyMatching(query as CFDictionary, &result)
    if status == errSecItemNotFound { return nil }
    guard status == errSecSuccess else { throw KeychainError(status: status) }
    guard let data = result as? Data else { return nil }
    return try WireCoding.decoder.decode(VoiceCredential.self, from: data)
  }

  public func save(_ credential: VoiceCredential) throws {
    let data = try WireCoding.encoder.encode(credential)
    let attributes: [String: Any] = [
      kSecValueData as String: data,
      kSecAttrAccessible as String: Self.accessible,
    ]
    let status = SecItemUpdate(itemQuery(credential.environmentId) as CFDictionary, attributes as CFDictionary)
    if status == errSecSuccess { return }
    guard status == errSecItemNotFound else { throw KeychainError(status: status) }
    var add = itemQuery(credential.environmentId)
    add.merge(attributes) { _, new in new }
    let addStatus = SecItemAdd(add as CFDictionary, nil)
    guard addStatus == errSecSuccess else { throw KeychainError(status: addStatus) }
  }

  public func remove(for environmentId: String) throws {
    let status = SecItemDelete(itemQuery(environmentId) as CFDictionary)
    guard status == errSecSuccess || status == errSecItemNotFound else { throw KeychainError(status: status) }
  }
}

/// For tests and previews.
public final class InMemoryVoiceCredentialStore: VoiceCredentialStore {
  private let items = Mutex<[String: VoiceCredential]>([:])
  public init() {}
  public func credential(for environmentId: String) throws -> VoiceCredential? { items.withLock { $0[environmentId] } }
  public func save(_ credential: VoiceCredential) throws { items.withLock { $0[credential.environmentId] = credential } }
  public func remove(for environmentId: String) throws { _ = items.withLock { $0.removeValue(forKey: environmentId) } }
}

/// Gets a voice credential for a machine: the saved one while it has time
/// left, else a new mint. Refuses a token wider than `voice:converse`.
public struct VoiceCredentialProvider: Sendable {
  public enum Failure: Error, Hashable, Sendable { case notVoiceOnly }

  let store: any VoiceCredentialStore
  let minter: any VoiceCredentialMinting
  let now: @Sendable () -> Date
  /// Renewed this long before it expires.
  public static let skew: TimeInterval = 300

  public init(store: any VoiceCredentialStore, minter: any VoiceCredentialMinting, now: @escaping @Sendable () -> Date = { Date() }) {
    self.store = store
    self.minter = minter
    self.now = now
  }

  /// The saved credential, or a new one once less than `renewBefore` is
  /// left. The app renews a day ahead while unlocked, so a locked phone still
  /// holds days of talk.
  public func credential(for environmentId: String, renewBefore: TimeInterval = skew) async throws -> VoiceCredential {
    if let saved = try store.credential(for: environmentId), saved.isVoiceOnly,
       saved.expiresAt.timeIntervalSince(now()) > max(renewBefore, Self.skew) {
      return saved
    }
    let minted = try await minter.mintVoiceCredential(environmentId: environmentId)
    guard minted.isVoiceOnly else { throw Failure.notVoiceOnly }
    try store.save(minted)
    return minted
  }

  /// Talk while locked turned off, or sign-out: forget the credential. The
  /// DPoP key is the device's own and stays.
  public func forget(_ environmentId: String) throws {
    try store.remove(for: environmentId)
  }

  /// Whether a voice login is saved for the machine and still has time left.
  public func hasCredential(for environmentId: String) -> Bool {
    guard let saved = try? store.credential(for: environmentId) else { return false }
    return saved.isVoiceOnly && !saved.isExpired(now: now())
  }
}

/// Opens a machine connection with the saved voice credential, for a locked
/// phone: the full session's token is readable only while unlocked, the voice
/// credential and the DPoP key after first unlock. Never mints; minting needs
/// the phone unlocked. The socket opens on the token itself, never a ticket.
/// A token the machine refuses at the upgrade (a removed phone, an expired or
/// revoked login) is dropped, as a sign-out.
public struct VoiceConnectAuthorizer: ConnectAuthorizing {
  let store: any VoiceCredentialStore
  let keys: any DpopKeyStore
  let now: @Sendable () -> Date

  public init(store: any VoiceCredentialStore, keys: any DpopKeyStore, now: @escaping @Sendable () -> Date = { Date() }) {
    self.store = store
    self.keys = keys
    self.now = now
  }

  /// `/api/auth/websocket-ticket` refuses a voice login with 403.
  public var upgradesWithDpop: Bool { true }

  public func credential(for environmentId: String, at route: MachineRoute, refresh: Bool) async throws -> (MachineCredential, any DpopKey) {
    if refresh {
      try? store.remove(for: environmentId)
      throw TransportError.needsRepair
    }
    guard let saved = try? store.credential(for: environmentId), saved.isVoiceOnly, !saved.isExpired(now: now()) else {
      throw TransportError.needsRepair
    }
    let key: any DpopKey
    do {
      key = try keys.loadOrCreate()
    } catch {
      throw TransportError.unreachable("Device key unavailable: \(error.redactedDescription)")
    }
    return (MachineCredential(token: saved.token, expiresAt: saved.expiresAt, permissions: saved.scopes), key)
  }
}
