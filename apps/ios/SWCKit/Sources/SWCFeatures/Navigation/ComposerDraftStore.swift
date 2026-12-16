import Foundation
import SWCSync

/// Keeps unsent composer text in a file, so a draft survives the system ending
/// the app in the background. Only text: pictures and model choices stay in
/// memory. The file is left out of backups and locked until the phone is first
/// unlocked, as drafts can hold pasted code or secrets. Only the app's own router
/// has one, so tests and sample data never write it.
struct ComposerDraftStore {
  /// Chats kept, newest first; older drafts drop off.
  static let chatLimit = 50
  /// Characters kept per draft.
  static let characterLimit = 20_000
  let url: URL

  init(url: URL = Self.defaultURL) {
    self.url = url
  }

  static var defaultURL: URL {
    let base = FileManager.default.urls(for: .applicationSupportDirectory, in: .userDomainMask).first
      ?? FileManager.default.temporaryDirectory
    return base.appendingPathComponent("SWC", isDirectory: true).appendingPathComponent("composer-drafts.json")
  }

  private struct Entry: Codable {
    var target: ChatTarget
    var text: String
  }

  /// The saved drafts and their chats, newest first.
  struct Saved {
    var drafts: [ChatTarget: String] = [:]
    var recent: [ChatTarget] = []
  }

  func load() -> Saved {
    guard let data = try? Data(contentsOf: url),
          let entries = try? JSONDecoder().decode([Entry].self, from: data) else { return Saved() }
    var saved = Saved()
    for entry in entries.prefix(Self.chatLimit) where !entry.text.isEmpty && saved.drafts[entry.target] == nil {
      saved.drafts[entry.target] = entry.text
      saved.recent.append(entry.target)
    }
    return saved
  }

  /// `recent` lists chats newest first; drafts not in it follow in a stable order.
  func save(_ drafts: [ChatTarget: String], recent: [ChatTarget] = []) {
    var seen = Set<ChatTarget>()
    var ordered: [Entry] = []
    for target in recent + drafts.keys.sorted(by: { "\($0)" < "\($1)" }) where seen.insert(target).inserted {
      guard let text = drafts[target], !text.isEmpty else { continue }
      ordered.append(Entry(target: target, text: String(text.prefix(Self.characterLimit))))
      if ordered.count == Self.chatLimit { break }
    }
    guard !ordered.isEmpty, let data = try? JSONEncoder().encode(ordered) else {
      try? FileManager.default.removeItem(at: url)
      return
    }
    do {
      try FileManager.default.createDirectory(at: url.deletingLastPathComponent(), withIntermediateDirectories: true)
      #if os(iOS)
      try data.write(to: url, options: [.atomic, .completeFileProtectionUntilFirstUserAuthentication])
      #else
      try data.write(to: url, options: [.atomic])
      #endif
      var excluded = url
      var values = URLResourceValues()
      values.isExcludedFromBackup = true
      try excluded.setResourceValues(values)
    } catch {
      // A draft that cannot be written stays in memory until the next save.
    }
  }
}
