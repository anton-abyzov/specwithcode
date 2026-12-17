import AppKit

/// Offline: builds the helper's app index on this Mac (app folders, Spotlight metadata, running
/// apps) and prints what each spoken name resolves to. It opens nothing, activates nothing, posts
/// no input and captures no screen. Names come one per line from the file given, or stdin.
/// `--folder-timing <query>` also times one folder search and prints counts only, never paths.
@main
struct ResolveNames {
  static func main() {
    var arguments = Array(CommandLine.arguments.dropFirst())
    var folderQuery: String?
    if let flag = arguments.firstIndex(of: "--folder-timing"), flag + 1 < arguments.count {
      folderQuery = arguments[flag + 1]
      arguments.removeSubrange(flag...(flag + 1))
    }
    let text: String
    if let path = arguments.first {
      guard let read = try? String(contentsOfFile: path, encoding: .utf8) else {
        FileHandle.standardError.write(Data("Cannot read \(path)\n".utf8))
        exit(1)
      }
      text = read
    } else {
      text = String(decoding: FileHandle.standardInput.readDataToEndOfFile(), as: UTF8.self)
    }
    let names = text.split(whereSeparator: \.isNewline).map { $0.trimmingCharacters(in: .whitespaces) }
      .filter { !$0.isEmpty && !$0.hasPrefix("#") }

    let started = ProcessInfo.processInfo.systemUptime
    // On a background queue, as the helper builds its index.
    var spotlight: [URL] = []
    let done = DispatchSemaphore(value: 0)
    DispatchQueue.global(qos: .utility).async {
      spotlight = AgentAppIndex.spotlightApps()
      done.signal()
    }
    // A real helper services its main loop while Spotlight gathers results.
    while done.wait(timeout: .now()) != .success {
      RunLoop.current.run(until: Date(timeIntervalSinceNow: 0.005))
    }
    let spotlightMs = Int((ProcessInfo.processInfo.systemUptime - started) * 1000)
    let running = NSWorkspace.shared.runningApplications.map(AgentAppIndex.runningFacts)
    let index = AgentAppIndex.build(folders: AgentAppIndex.folders, spotlight: spotlight, running: running)
    let builtMs = Int((ProcessInfo.processInfo.systemUptime - started) * 1000)
    print("index: \(index.count) apps, \(index.filter(\.running).count) running, \(spotlight.count) from Spotlight")
    print("build: \(builtMs) ms in total, Spotlight \(spotlightMs) ms")
    print("")

    var counts: [String: Int] = [:]
    var timings: [Double] = []
    for name in names {
      let t0 = ProcessInfo.processInfo.systemUptime
      let match = AgentAppNames.match(name, index)
      timings.append((ProcessInfo.processInfo.systemUptime - t0) * 1000)
      let line: String
      switch match {
      case .one(let entry, let tier):
        counts["one", default: 0] += 1
        let denied = AgentPolicy.isDenied(entry.bundleId) || AgentPolicy.isTerminal(entry.bundleId)
        line = "opens \(entry.bundleId) (\(entry.names.first ?? "")) by \(tier.rawValue)"
          + (denied ? ", then refused as a denied app or terminal" : "")
      case .choose(let entries, let tier):
        counts["choose", default: 0] += 1
        line = "asks which one, by \(tier.rawValue): " + entries.map { $0.names.first ?? $0.bundleId }.joined(separator: " | ")
      case .none(let nearest):
        counts["none", default: 0] += 1
        line = nearest.isEmpty ? "not found" : "not found, nearest: " + nearest.map { $0.names.first ?? "" }.joined(separator: " | ")
      }
      // The helper's own fallback for an `open` by name is stricter on spelling.
      let strict = AgentAppIndex.resolve(name, in: index)
      let helper = strict.url.flatMap { Bundle(url: $0)?.bundleIdentifier } ?? (strict.reason ?? "?")
      var shared = ""
      if case .one(let entry, _) = match { shared = entry.bundleId }
      let differs = !shared.isEmpty && helper != shared
      print("\"\(name)\" -> \(line)" + (differs ? " [helper fallback: \(helper)]" : ""))
    }
    let sorted = timings.sorted()
    let median = sorted.isEmpty ? 0 : sorted[sorted.count / 2]
    print("")
    print("names: \(names.count); opens one: \(counts["one", default: 0]); asks: \(counts["choose", default: 0]); "
      + "not found: \(counts["none", default: 0])")
    print(String(format: "match time: median %.2f ms, max %.2f ms", median, sorted.last ?? 0))

    if let folderQuery {
      let t0 = ProcessInfo.processInfo.systemUptime
      var found: (folders: [(name: String, path: String)], complete: Bool) = ([], false)
      let searched = DispatchSemaphore(value: 0)
      DispatchQueue.global(qos: .userInitiated).async {
        found = AgentFolders.search(folderQuery, limit: AgentWire.maxFolderResults)
        searched.signal()
      }
      searched.wait()
      let ms = Int((ProcessInfo.processInfo.systemUptime - t0) * 1000)
      print("folder search: \(found.folders.count) folders in \(ms) ms, complete \(found.complete)")
    }
  }
}
