import Foundation
import SWCWire

/// A thread whose own messages match a finder query, as its machine reports it.
public struct ThreadContentMatch: Equatable, Hashable, Sendable {
  public var ref: ThreadRef
  /// Up to 240 characters around the match.
  public var snippet: String
  public var messageCreatedAt: Date?

  public init(ref: ThreadRef, snippet: String, messageCreatedAt: Date? = nil) {
    self.ref = ref
    self.snippet = snippet
    self.messageCreatedAt = messageCreatedAt
  }
}

/// The wire shapes of `orchestration.searchThreads`.
struct SearchThreadsInput: Encodable, Sendable {
  var query: String
  var limit: Int
}

struct SearchThreadsResult: Decodable, Sendable {
  struct Match: Decodable, Sendable {
    var threadId: String
    var snippet: String
    var messageCreatedAt: Date?
  }
  var matches: [Match]

  enum CodingKeys: String, CodingKey { case matches }

  /// A match this build cannot read is dropped, not the whole answer.
  init(from decoder: Decoder) throws {
    let c = try decoder.container(keyedBy: CodingKeys.self)
    let raw = try c.decodeIfPresent([JSONValue].self, forKey: .matches) ?? []
    matches = raw.compactMap { try? $0.decode(Match.self) }
  }
}

extension ThreadContentMatch {
  /// The server's bounds: 2 to 200 characters after trimming.
  public static func query(_ text: String) -> String? {
    let trimmed = text.trimmingCharacters(in: .whitespacesAndNewlines)
    guard trimmed.count >= 2 else { return nil }
    return String(trimmed.prefix(200)).trimmingCharacters(in: .whitespacesAndNewlines)
  }
}

extension LiveEngine {
  /// One request per online machine, in parallel; a machine that is offline,
  /// refuses or runs a build without the method adds nothing. Each match is
  /// keyed by the machine that answered, so it can only name that machine's
  /// threads.
  public func searchThreadContent(_ text: String) async -> [ThreadContentMatch] {
    guard let query = ThreadContentMatch.query(text) else { return [] }
    let online = machineOrder.compactMap { machines[$0] }.filter { $0.record.enabled && $0.isOnline }.map(\.environmentId)
    guard let payload = try? JSONValue.from(SearchThreadsInput(query: query, limit: 30)) else { return [] }
    var found: [ThreadContentMatch] = []
    await withTaskGroup(of: [ThreadContentMatch].self) { group in
      for environmentId in online {
        group.addTask { await self.searchThreadContent(on: environmentId, payload: payload) }
      }
      for await matches in group { found += matches }
    }
    return found
  }

  private func searchThreadContent(on environmentId: String, payload: JSONValue) async -> [ThreadContentMatch] {
    do {
      let result = try await withRetry(environmentId) { socket in
        try await Self.decode(SearchThreadsResult.self, from: socket.call(tag: RpcMethod.orchestrationSearchThreads.rawValue, payload: payload))
      }
      return result.matches.map {
        ThreadContentMatch(ref: ThreadRef(environmentId: environmentId, threadId: $0.threadId), snippet: $0.snippet, messageCreatedAt: $0.messageCreatedAt)
      }
    } catch {
      return []
    }
  }
}
