import Foundation

extension FixtureEngine {
  /// Sample message text the finder can find by meaning, as a machine's
  /// `orchestration.searchThreads` would return it. A thread matches when its
  /// text holds any word of four letters or more from the query.
  public func searchThreadContent(_ text: String) async -> [ThreadContentMatch] {
    guard let query = ThreadContentMatch.query(text) else { return [] }
    let words = query.lowercased().components(separatedBy: CharacterSet.alphanumerics.inverted).filter { $0.count >= 4 }
    guard !words.isEmpty else { return [] }
    let refs = Dictionary(Self.sampleThreadRefs().map { ($0.threadId, $0) }, uniquingKeysWith: { a, _ in a })
    return Self.sampleMessageText.compactMap { threadId, message in
      guard let ref = refs[threadId] else { return nil }
      let lower = message.lowercased()
      guard words.contains(where: { lower.contains($0.prefix(max(4, $0.count - 2))) }) else { return nil }
      return ThreadContentMatch(ref: ref, snippet: message)
    }.sorted { $0.ref.threadId < $1.ref.threadId }
  }
}

extension FixtureEngine {
  /// A finished message per sample thread, for content search.
  static let sampleMessageText: [String: String] = [
    "t-onboarding": "The iPhone push notification prompt now waits until onboarding ends, so the alert no longer appears on the first screen.",
    "t-offline": "Saved recipes sync when the phone is back online; the queue retries every 30 seconds.",
    "t-release": "Release notes are ready. Publishing 3.1 to npm needs your approval.",
    "t-links": "Fixed 12 links on the docs site that pointed at the old notifications page.",
  ]
}
