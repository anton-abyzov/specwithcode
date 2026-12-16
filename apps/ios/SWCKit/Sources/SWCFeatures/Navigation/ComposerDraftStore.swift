import Foundation
import SWCSync

/// Keeps unsent composer text in UserDefaults, so a draft survives the system
/// ending the app in the background. Only text: pictures and model choices stay
/// in memory. Only the app's own router has one, so tests and sample data never
/// write it.
struct ComposerDraftStore {
  static let key = "swc.composerDrafts"
  /// Chats kept, newest first; older drafts drop off.
  static let chatLimit = 50
  /// Characters kept per draft.
  static let characterLimit = 20_000
  let defaults: UserDefaults

  init(defaults: UserDefaults = .standard) {
    self.defaults = defaults
  }

  private struct Entry: Codable {
    var target: ChatTarget
    var text: String
  }

  func load() -> [ChatTarget: String] {
    guard let data = defaults.data(forKey: Self.key),
          let entries = try? JSONDecoder().decode([Entry].self, from: data) else { return [:] }
    var drafts: [ChatTarget: String] = [:]
    for entry in entries.prefix(Self.chatLimit) where !entry.text.isEmpty {
      drafts[entry.target] = entry.text
    }
    return drafts
  }

  /// `recent` lists chats newest first; drafts not in it keep their old order after them.
  func save(_ drafts: [ChatTarget: String], recent: [ChatTarget] = []) {
    var seen = Set<ChatTarget>()
    var ordered: [Entry] = []
    for target in recent + drafts.keys.sorted(by: { "\($0)" < "\($1)" }) where seen.insert(target).inserted {
      guard let text = drafts[target], !text.isEmpty else { continue }
      ordered.append(Entry(target: target, text: String(text.prefix(Self.characterLimit))))
      if ordered.count == Self.chatLimit { break }
    }
    guard !ordered.isEmpty, let data = try? JSONEncoder().encode(ordered) else {
      defaults.removeObject(forKey: Self.key)
      return
    }
    defaults.set(data, forKey: Self.key)
  }
}
