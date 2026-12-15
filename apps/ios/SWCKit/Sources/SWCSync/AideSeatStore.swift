import Foundation

/// Which machine a linked Persi opens on, kept on this phone (1885): the
/// machine the person chose, and the one automatic used last so it does not
/// change because another machine answers first on the next launch. With no
/// defaults it lasts as long as the engine, for tests and sample data.
struct AideSeatStore {
  static let key = "swc.aideSeats"
  let defaults: UserDefaults?
  private var memory = AideLink.Choice()

  init(defaults: UserDefaults?) {
    self.defaults = defaults
    if let saved = defaults?.dictionary(forKey: Self.key) {
      memory = AideLink.Choice(picks: Self.refs(saved["picks"]), last: Self.refs(saved["last"]))
    }
  }

  var choice: AideLink.Choice { memory }

  /// Writes only a change, so a publish that settles nothing costs nothing.
  mutating func save(_ choice: AideLink.Choice) {
    guard choice != memory else { return }
    memory = choice
    defaults?.set(["picks": Self.strings(choice.picks), "last": Self.strings(choice.last)], forKey: Self.key)
  }

  private static func strings(_ refs: [String: ProjectRef]) -> [String: String] {
    refs.mapValues { "\($0.environmentId)\n\($0.projectId)" }
  }

  private static func refs(_ saved: Any?) -> [String: ProjectRef] {
    guard let saved = saved as? [String: String] else { return [:] }
    return saved.compactMapValues { value in
      let parts = value.split(separator: "\n", maxSplits: 1).map(String.init)
      return parts.count == 2 ? ProjectRef(environmentId: parts[0], projectId: parts[1]) : nil
    }
  }
}
