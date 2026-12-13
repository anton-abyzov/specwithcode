import Foundation
import Security
import Synchronization
import Testing
@testable import SWCTransport

/// A keychain held in memory. Each scripted status answers one call in
/// order; once they run out it behaves like a real keychain.
final class FakePhoneKeychain: Sendable {
  private struct State {
    var seed: Data?
    var readStatuses: [OSStatus] = []
    var addStatuses: [OSStatus] = []
    var reads = 0
    var adds = 0
    var lastAdd: (group: String?, accessible: String?)?
  }
  private let state: Mutex<State>
  /// Saved by "another build" when an add reports a duplicate.
  let otherSeed = Data(repeating: 0x5a, count: 32)

  init(seed: Data? = nil, readStatuses: [OSStatus] = [], addStatuses: [OSStatus] = []) {
    state = Mutex(State(seed: seed, readStatuses: readStatuses, addStatuses: addStatuses))
  }

  var reads: Int { state.withLock { $0.reads } }
  var adds: Int { state.withLock { $0.adds } }
  var seed: Data? { state.withLock { $0.seed } }
  var lastAdd: (group: String?, accessible: String?)? { state.withLock { $0.lastAdd } }

  var keychain: PhoneKeychain {
    PhoneKeychain(
      copyMatching: { _ in
        self.state.withLock { state in
          state.reads += 1
          if !state.readStatuses.isEmpty { return (state.readStatuses.removeFirst(), nil) }
          guard let seed = state.seed else { return (errSecItemNotFound, nil) }
          return (errSecSuccess, seed)
        }
      },
      add: { query in
        self.state.withLock { state in
          state.adds += 1
          state.lastAdd = (query[kSecAttrAccessGroup as String] as? String, query[kSecAttrAccessible as String] as? String)
          if !state.addStatuses.isEmpty {
            let status = state.addStatuses.removeFirst()
            if status == errSecDuplicateItem { state.seed = self.otherSeed }
            return status
          }
          if state.seed != nil { return errSecDuplicateItem }
          state.seed = query[kSecValueData as String] as? Data
          return errSecSuccess
        }
      },
      randomBytes: { count in Data((0..<count).map { _ in UInt8.random(in: 0...255) }) }
    )
  }
}

/// The per-phone hint shared by every install on one phone (1790).
@Suite struct PhoneIdentityTests {
  static func isLowercaseHex64(_ value: String?) -> Bool {
    guard let value, value.count == 64 else { return false }
    return value.allSatisfy { "0123456789abcdef".contains($0) }
  }

  @Test func theIdentityIs64LowercaseHexCharacters() {
    let fake = FakePhoneKeychain()
    let identity = KeychainPhoneIdentityStore(keychain: fake.keychain).phoneIdentity()
    #expect(Self.isLowercaseHex64(identity))
    #expect(fake.adds == 1)
    #expect(fake.lastAdd?.group == "group.com.specwithcode.ios")
    #expect(fake.lastAdd?.accessible == kSecAttrAccessibleAfterFirstUnlockThisDeviceOnly as String)
  }

  @Test func theIdentityIsAHashOfTheSeedNotTheSeed() throws {
    let seed = Data(repeating: 0x01, count: 32)
    let identity = try #require(KeychainPhoneIdentityStore(keychain: FakePhoneKeychain(seed: seed).keychain).phoneIdentity())
    #expect(identity == KeychainPhoneIdentityStore.identity(seed: seed))
    #expect(identity != String(repeating: "01", count: 32))
  }

  @Test func aSecondReadReturnsTheSameValue() {
    let fake = FakePhoneKeychain()
    let first = KeychainPhoneIdentityStore(keychain: fake.keychain).phoneIdentity()
    let second = KeychainPhoneIdentityStore(keychain: fake.keychain).phoneIdentity()
    #expect(first != nil)
    #expect(first == second)
    #expect(fake.adds == 1)
  }

  @Test func aDuplicateItemIsReadAgainAndUsed() {
    let fake = FakePhoneKeychain(addStatuses: [errSecDuplicateItem])
    let identity = KeychainPhoneIdentityStore(keychain: fake.keychain).phoneIdentity()
    #expect(identity == KeychainPhoneIdentityStore.identity(seed: fake.otherSeed))
    #expect(fake.reads == 2)
    #expect(fake.adds == 1)
  }

  @Test(arguments: [errSecMissingEntitlement, errSecInteractionNotAllowed, errSecAuthFailed])
  func aFailedReadGivesNilAndCreatesNothing(_ status: OSStatus) {
    let fake = FakePhoneKeychain(readStatuses: [status])
    #expect(KeychainPhoneIdentityStore(keychain: fake.keychain).phoneIdentity() == nil)
    #expect(fake.adds == 0)
    #expect(fake.seed == nil)
  }

  @Test func aFailedAddGivesNil() {
    let fake = FakePhoneKeychain(addStatuses: [errSecMissingEntitlement])
    #expect(KeychainPhoneIdentityStore(keychain: fake.keychain).phoneIdentity() == nil)
    #expect(fake.adds == 1)
  }

  @Test func theSeedLivesInTheAppGroupOnThisDeviceOnly() {
    let query = KeychainPhoneIdentityStore().itemQuery()
    #expect(query[kSecAttrAccessGroup as String] as? String == "group.com.specwithcode.ios")
    #expect(query[kSecAttrService as String] as? String == "com.specwithcode.ios.phone")
    #expect(query[kSecAttrAccount as String] as? String == "phone-seed-v1")
    #expect((query[kSecAttrSynchronizable as String] as? Bool) == false)
    #expect(KeychainPhoneIdentityStore.accessible == kSecAttrAccessibleAfterFirstUnlockThisDeviceOnly)
  }
}
