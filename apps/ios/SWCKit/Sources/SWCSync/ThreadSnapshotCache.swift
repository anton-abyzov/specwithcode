import Foundation
import os
import SWCWire

/// Bounded LRU cache of recent thread snapshots and their HTTP `ETag`s.
/// Keeps up to `maxEntries` snapshots in RAM and on disk so cold and warm
/// opens paint immediately and validate cheaply via `If-None-Match` (`304`).
public actor ThreadSnapshotCache {
  public struct Entry: Codable, Sendable {
    public var snapshot: ThreadSnapshot
    public var etag: String?
    public var savedAt: Date

    public init(snapshot: ThreadSnapshot, etag: String?, savedAt: Date = Date()) {
      self.snapshot = snapshot
      self.etag = etag
      self.savedAt = savedAt
    }
  }

  private struct Key: Hashable, Sendable {
    let environmentId: String
    let threadId: String
  }

  private struct Index: Codable {
    var order: [String] = []
  }

  static let log = Logger(subsystem: "com.specwithcode.ios", category: "thread-cache")

  public let directory: URL
  public let maxEntries: Int
  private var memory: [Key: Entry] = [:]
  private var memoryOrder: [Key] = []
  private var diskIndex: [String]?

  public init(directory: URL, maxEntries: Int = 24) {
    self.directory = directory.appendingPathComponent("threads", isDirectory: true)
    self.maxEntries = max(1, maxEntries)
  }

  public func read(environmentId: String, threadId: String) -> Entry? {
    let key = Key(environmentId: environmentId, threadId: threadId)
    let name = fileName(environmentId: environmentId, threadId: threadId)
    if let hit = memory[key] {
      touchMemory(key)
      touchDiskIndex(name)
      return hit
    }
    let url = directory.appendingPathComponent(name)
    guard let data = try? Data(contentsOf: url),
          let decoded = try? WireCoding.decoder.decode(Entry.self, from: data) else {
      return nil
    }
    storeInMemory(key, entry: decoded)
    touchDiskIndex(name)
    return decoded
  }

  public func save(environmentId: String, threadId: String, snapshot: ThreadSnapshot, etag: String?, now: Date = Date()) {
    let key = Key(environmentId: environmentId, threadId: threadId)
    let entry = Entry(snapshot: snapshot, etag: etag, savedAt: now)
    storeInMemory(key, entry: entry)

    let name = fileName(environmentId: environmentId, threadId: threadId)
    let url = directory.appendingPathComponent(name)
    do {
      try FileManager.default.createDirectory(at: directory, withIntermediateDirectories: true)
      let encoded = try WireCoding.encoder.encode(entry)
      try encoded.write(to: url, options: .atomic)
      var order = loadDiskIndex()
      order.removeAll { $0 == name }
      order.append(name)
      while order.count > maxEntries {
        let evicted = order.removeFirst()
        try? FileManager.default.removeItem(at: directory.appendingPathComponent(evicted))
      }
      saveDiskIndex(order)
    } catch {
      Self.log.error("Could not save thread snapshot cache: \(String(describing: error), privacy: .public)")
    }
  }

  public func remove(environmentId: String, threadId: String) {
    let key = Key(environmentId: environmentId, threadId: threadId)
    memory.removeValue(forKey: key)
    memoryOrder.removeAll { $0 == key }
    let name = fileName(environmentId: environmentId, threadId: threadId)
    try? FileManager.default.removeItem(at: directory.appendingPathComponent(name))
    var order = loadDiskIndex()
    if let idx = order.firstIndex(of: name) {
      order.remove(at: idx)
      saveDiskIndex(order)
    }
  }

  public func clear(environmentId: String) {
    let keysToRemove = memoryOrder.filter { $0.environmentId == environmentId }
    for key in keysToRemove {
      memory.removeValue(forKey: key)
    }
    memoryOrder.removeAll { $0.environmentId == environmentId }
    let prefix = safeComponent(environmentId) + "__"
    var order = loadDiskIndex()
    var removedAny = false
    let indexedRemoved = order.filter { $0.hasPrefix(prefix) }
    for name in indexedRemoved {
      try? FileManager.default.removeItem(at: directory.appendingPathComponent(name))
      removedAny = true
    }
    if let files = try? FileManager.default.contentsOfDirectory(atPath: directory.path) {
      for name in files where name != "index.json" && name.hasPrefix(prefix) {
        try? FileManager.default.removeItem(at: directory.appendingPathComponent(name))
        removedAny = true
      }
    }
    if removedAny {
      order.removeAll { $0.hasPrefix(prefix) }
      saveDiskIndex(order)
    }
  }

  private func storeInMemory(_ key: Key, entry: Entry) {
    memory[key] = entry
    touchMemory(key)
    while memoryOrder.count > maxEntries {
      let oldest = memoryOrder.removeFirst()
      memory.removeValue(forKey: oldest)
    }
  }

  private func touchMemory(_ key: Key) {
    memoryOrder.removeAll { $0 == key }
    memoryOrder.append(key)
  }

  private func touchDiskIndex(_ name: String) {
    var order = loadDiskIndex()
    guard let idx = order.firstIndex(of: name), idx != order.count - 1 else { return }
    order.remove(at: idx)
    order.append(name)
    saveDiskIndex(order)
  }

  private var indexURL: URL { directory.appendingPathComponent("index.json") }

  private func loadDiskIndex() -> [String] {
    if let diskIndex { return diskIndex }
    if let data = try? Data(contentsOf: indexURL),
       let decoded = try? JSONDecoder().decode(Index.self, from: data) {
      diskIndex = decoded.order
      return decoded.order
    }
    // Index missing or corrupt: scan directory to reconcile orphans and enforce `maxEntries`.
    let fm = FileManager.default
    guard let urls = try? fm.contentsOfDirectory(
      at: directory,
      includingPropertiesForKeys: [.contentModificationDateKey],
      options: [.skipsHiddenFiles]
    ) else {
      diskIndex = []
      return []
    }
    var entries: [(name: String, mtime: Date)] = []
    for url in urls {
      let name = url.lastPathComponent
      guard name != "index.json", name.hasSuffix(".json") else { continue }
      let mtime = (try? url.resourceValues(forKeys: [.contentModificationDateKey]).contentModificationDate) ?? .distantPast
      entries.append((name, mtime))
    }
    entries.sort { $0.mtime < $1.mtime }
    while entries.count > maxEntries {
      let evicted = entries.removeFirst()
      try? fm.removeItem(at: directory.appendingPathComponent(evicted.name))
    }
    let rebuilt = entries.map(\.name)
    saveDiskIndex(rebuilt)
    return rebuilt
  }

  private func saveDiskIndex(_ order: [String]) {
    diskIndex = order
    if let data = try? JSONEncoder().encode(Index(order: order)) {
      try? data.write(to: indexURL, options: .atomic)
    }
  }

  private func fileName(environmentId: String, threadId: String) -> String {
    "\(safeComponent(environmentId))__\(safeComponent(threadId)).json"
  }

  private func safeComponent(_ value: String) -> String {
    value.addingPercentEncoding(withAllowedCharacters: .alphanumerics) ?? value
  }
}
