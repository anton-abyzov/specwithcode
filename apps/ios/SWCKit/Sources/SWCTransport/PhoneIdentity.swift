import CryptoKit
import Foundation
import Security

/// A hint shared by every install on one physical phone, so the desktop can
/// group the store build and the dev build under one phone (1790). It is sent
/// only at registration. Push, DPoP, removal and sign-out stay keyed by each
/// install's own deviceId.
public protocol PhoneIdentityStore: Sendable {
  /// 64 lowercase hex characters, or nil when the phone has none to share.
  func phoneIdentity() -> String?
}

/// The Keychain calls the store makes, swappable so tests can return any status.
public struct PhoneKeychain: Sendable {
  public var copyMatching: @Sendable ([String: Any]) -> (OSStatus, Data?)
  public var add: @Sendable ([String: Any]) -> OSStatus
  public var randomBytes: @Sendable (Int) -> Data?

  public init(
    copyMatching: @escaping @Sendable ([String: Any]) -> (OSStatus, Data?),
    add: @escaping @Sendable ([String: Any]) -> OSStatus,
    randomBytes: @escaping @Sendable (Int) -> Data?
  ) {
    self.copyMatching = copyMatching
    self.add = add
    self.randomBytes = randomBytes
  }

  public static let system = PhoneKeychain(
    copyMatching: { query in
      var result: CFTypeRef?
      let status = SecItemCopyMatching(query as CFDictionary, &result)
      return (status, result as? Data)
    },
    add: { query in SecItemAdd(query as CFDictionary, nil) },
    randomBytes: { count in
      var bytes = [UInt8](repeating: 0, count: count)
      guard SecRandomCopyBytes(kSecRandomDefault, count, &bytes) == errSecSuccess else { return nil }
      return Data(bytes)
    }
  )
}

/// One random seed per phone in the App Group's keychain access group, so
/// every install signed into that group reads the same one. Readable after
/// first unlock, on this device only, never synced, so a backup restore or a
/// new phone never joins the old phone's group. Only a hash of the seed
/// leaves the phone.
public struct KeychainPhoneIdentityStore: PhoneIdentityStore {
  public static let service = "com.specwithcode.ios.phone"
  static let account = "phone-seed-v1"
  static let seedLength = 32
  static let derivationPrefix = "specwithcode-phone-v1\n"

  public let accessGroup: String
  let keychain: PhoneKeychain

  public init(accessGroup: String = VoiceKeychain.appGroup, keychain: PhoneKeychain = .system) {
    self.accessGroup = accessGroup
    self.keychain = keychain
  }

  func itemQuery() -> [String: Any] {
    var query: [String: Any] = [
      kSecClass as String: kSecClassGenericPassword,
      kSecAttrService as String: Self.service,
      kSecAttrAccount as String: Self.account,
      kSecAttrAccessGroup as String: accessGroup,
      kSecAttrSynchronizable as String: kCFBooleanFalse as Any,
    ]
    #if os(macOS)
    query[kSecUseDataProtectionKeychain as String] = true
    #endif
    return query
  }

  static var accessible: CFString { kSecAttrAccessibleAfterFirstUnlockThisDeviceOnly }

  /// Creates the seed only when the Keychain says there is none. Any other
  /// failure, such as a locked phone or a build without the App Group, gives
  /// nil, so a second seed is never made.
  public func phoneIdentity() -> String? {
    switch read() {
    case .found(let seed):
      return Self.identity(seed: seed)
    case .missing:
      guard let seed = keychain.randomBytes(Self.seedLength), seed.count == Self.seedLength else { return nil }
      var add = itemQuery()
      add[kSecValueData as String] = seed
      add[kSecAttrAccessible as String] = Self.accessible
      switch keychain.add(add) {
      case errSecSuccess:
        return Self.identity(seed: seed)
      case errSecDuplicateItem:
        // The other build saved one first; use that one.
        if case .found(let saved) = read() { return Self.identity(seed: saved) }
        return nil
      default:
        return nil
      }
    case .failed:
      return nil
    }
  }

  private enum ReadResult {
    case found(Data)
    case missing
    case failed
  }

  private func read() -> ReadResult {
    var lookup = itemQuery()
    lookup[kSecReturnData as String] = true
    lookup[kSecMatchLimit as String] = kSecMatchLimitOne
    let (status, data) = keychain.copyMatching(lookup)
    switch status {
    case errSecSuccess:
      guard let data, data.count == Self.seedLength else { return .failed }
      return .found(data)
    case errSecItemNotFound:
      return .missing
    default:
      return .failed
    }
  }

  /// SHA-256 hex of the prefix and the seed in hex.
  static func identity(seed: Data) -> String {
    let seedHex = seed.map { String(format: "%02x", $0) }.joined()
    let digest = SHA256.hash(data: Data((derivationPrefix + seedHex).utf8))
    return digest.map { String(format: "%02x", $0) }.joined()
  }
}
