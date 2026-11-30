import Foundation
import SWCWire

/// The short name a machine goes by on thread rows, the orchestrator switcher
/// and notices ("M4", "Minis"). Mirrors the web's `resolveMachineNickname`:
/// the user's nickname for the machine's environment id when one is set, else
/// its short name. Never shorten a resolved name again.
public enum MachineNickname {
  /// Longest nickname the user can set.
  public static let maximumLength = 16

  /// Every machine's nickname, from the settings of all the machines the phone
  /// knows. Mirrors the shared `mergeMachineNicknames`: the newest stamp wins,
  /// and equal stamps keep the greater name so every device agrees.
  public static func merge(_ maps: [[String: MachineNicknameEntry]]) -> [String: String] {
    mergeEntries(maps).mapValues(\.name)
  }

  /// `merge` with each machine's whole entry. Name and color each keep their
  /// newest stated value by the stamp it was chosen at, so an entry that states
  /// no color (a rename made on an older build) takes the newest one another
  /// states, and merging again in any order or grouping gives the same answer.
  public static func mergeEntries(_ maps: [[String: MachineNicknameEntry]]) -> [String: MachineNicknameEntry] {
    var merged: [String: MachineNicknameEntry] = [:]
    for map in maps {
      merged.merge(map) { joined($0, $1) }
    }
    return merged
  }

  /// `entries` as they are, each that states no color taking the one `known`
  /// holds for its machine, at the stamp it was chosen.
  static func keepingColors(of known: [String: MachineNicknameEntry], in entries: [String: MachineNicknameEntry]) -> [String: MachineNicknameEntry] {
    entries.reduce(into: entries) { kept, item in
      guard item.value.color == nil, let last = known[item.key], let color = last.color else { return }
      let chosenAt = last.colorUpdatedAt ?? last.updatedAt
      kept[item.key]?.color = color
      kept[item.key]?.colorUpdatedAt = chosenAt == item.value.updatedAt ? nil : chosenAt
    }
  }

  private static func joined(_ a: MachineNicknameEntry, _ b: MachineNicknameEntry) -> MachineNicknameEntry {
    var entry = nameWins(b, over: a) ? b : a
    let chosen = a.color == nil || (b.color != nil && colorWins(b, over: a)) ? b : a
    entry.color = chosen.color
    let chosenAt = chosen.colorUpdatedAt ?? chosen.updatedAt
    entry.colorUpdatedAt = chosen.color == nil || chosenAt == entry.updatedAt ? nil : chosenAt
    return entry
  }

  private static func nameWins(_ incoming: MachineNicknameEntry, over current: MachineNicknameEntry) -> Bool {
    let difference = stamp(incoming.updatedAt) - stamp(current.updatedAt)
    if difference != 0 { return difference > 0 }
    // JavaScript compares strings by UTF-16 code unit.
    return current.name.utf16.lexicographicallyPrecedes(incoming.name.utf16)
  }

  private static func colorWins(_ incoming: MachineNicknameEntry, over current: MachineNicknameEntry) -> Bool {
    let difference = stamp(incoming.colorUpdatedAt ?? incoming.updatedAt) - stamp(current.colorUpdatedAt ?? current.updatedAt)
    if difference != 0 { return difference > 0 }
    return (incoming.color?.rawValue ?? "") > (current.color?.rawValue ?? "")
  }

  /// Every known machine's color: the one picked for it, else a default from
  /// its id, stepping past colors already taken. Machines with an entry settle
  /// first, from the synced entries alone. Mirrors the shared
  /// `assignMachineColors`, so phone and desktop show one machine in one color.
  public static func colors(of environmentIds: some Sequence<String>, entries: [String: MachineNicknameEntry]) -> [String: MachineColor] {
    func sorted(_ ids: some Sequence<String>) -> [String] { ids.sorted { $0.utf16.lexicographicallyPrecedes($1.utf16) } }
    let named = sorted(entries.keys)
    let others = sorted(Set(environmentIds).subtracting(entries.keys))
    var colors = entries.compactMapValues(\.color)
    var taken = Set(colors.values)
    let all = MachineColor.allCases
    for id in named + others where colors[id] == nil {
      let start = Int(hash(id) % UInt32(all.count))
      let color = all.indices.map { all[(start + $0) % all.count] }.first { !taken.contains($0) } ?? all[start]
      colors[id] = color
      taken.insert(color)
    }
    return colors
  }

  /// FNV-1a over UTF-16 units, as the web hashes a machine id.
  private static func hash(_ id: String) -> UInt32 {
    id.utf16.reduce(0x811c_9dc5) { ($0 ^ UInt32($1)) &* 0x0100_0193 }
  }

  /// Milliseconds, as `Date.parse`; an unreadable stamp loses to any real one.
  private static func stamp(_ updatedAt: String) -> Double {
    guard let date = WireCoding.parseDate(updatedAt) else { return 0 }
    return (date.timeIntervalSince1970 * 1000).rounded()
  }

  /// The machine's nickname, else its label without the owner, else its id.
  public static func resolve(environmentId: String, label: String, nicknames: [String: String] = [:]) -> String {
    known(environmentId: environmentId, label: label, nicknames: nicknames) ?? environmentId
  }

  /// The nickname or the label without the owner; nil when neither names it.
  public static func known(environmentId: String, label: String, nicknames: [String: String] = [:]) -> String? {
    let nickname = normalize(nicknames[environmentId] ?? "")
    if !nickname.isEmpty { return nickname }
    let name = shortName(label)
    return name.isEmpty ? nil : name
  }

  /// Mirrors the shared `normalizeMachineNickname`: trims, collapses inner
  /// whitespace and keeps the first 16 UTF-16 units, as JavaScript's `slice`.
  public static func normalize(_ name: String) -> String {
    let collapsed = name.trimmingCharacters(in: .whitespacesAndNewlines)
      .replacingOccurrences(of: #"\s+"#, with: " ", options: .regularExpression)
    var units = 0
    var kept = String.UnicodeScalarView()
    for scalar in collapsed.unicodeScalars {
      units += scalar.utf16.count
      guard units <= maximumLength else { break }
      kept.append(scalar)
    }
    return String(kept).trimmingCharacters(in: .whitespacesAndNewlines)
  }

  /// Drops a possessive owner prefix: "Sam's MacBook M4MAX" reads "MacBook
  /// M4MAX". Every machine is the user's own, so the owner adds nothing.
  public static func shortName(_ label: String) -> String {
    let trimmed = label.trimmingCharacters(in: .whitespacesAndNewlines)
    guard let range = trimmed.range(of: #"^[^\s'’]+['’]s\s+"#, options: .regularExpression) else { return trimmed }
    let rest = trimmed[range.upperBound...]
    return rest.isEmpty ? trimmed : String(rest)
  }
}

/// Where a thread lives and runs, by machine nickname.
public struct ThreadPlacement: Hashable, Sendable {
  /// The machine the thread lives on.
  public var owner: String
  /// The machine it runs on, when that is another machine.
  public var runsOn: String?
  public var ownerColor: MachineColor?
  public var runsOnColor: MachineColor?
  /// Set when the machine that answers for the thread is unreachable: its
  /// state is unknown, never idle or missing.
  public var unknown: Unknown?

  public struct Unknown: Hashable, Sendable {
    /// The unreachable machine.
    public var machine: String
    /// When the phone last had it connected; nil when it never did.
    public var lastSeenAt: Date?

    public init(machine: String, lastSeenAt: Date?) {
      self.machine = machine
      self.lastSeenAt = lastSeenAt
    }
  }

  public init(owner: String, runsOn: String? = nil, unknown: Unknown? = nil) {
    self.owner = owner
    self.runsOn = runsOn
    self.unknown = unknown
  }

  /// "M4", or "M4 → Minis" when it lives on M4 and runs on Minis.
  public var label: String {
    guard let runsOn else { return owner }
    return "\(owner) → \(runsOn)"
  }

  /// "Unknown · last seen 2:05 PM" while the machine that answers for the
  /// thread is unreachable. Names that machine when the row's label ends with
  /// another one: "Unknown · M4 last seen 2:05 PM" on "M4 → Minis".
  public func unknownLabel(now: Date = .now, calendar: Calendar = .current, locale: Locale = .current) -> String? {
    guard let unknown else { return nil }
    let named = unknown.machine == (runsOn ?? owner) ? "" : "\(unknown.machine) "
    guard let seen = unknown.lastSeenAt else { return "Unknown · \(named)not reached yet" }
    return "Unknown · \(named)last seen \(Self.seenTime(seen, now: now, calendar: calendar, locale: locale))"
  }

  /// The row subtitle: "M4 → Minis", or "M4 · Unknown · last seen 2:05 PM".
  public func subtitle(now: Date = .now, calendar: Calendar = .current, locale: Locale = .current) -> String {
    guard let unknown = unknownLabel(now: now, calendar: calendar, locale: locale) else { return label }
    return "\(label) · \(unknown)"
  }

  /// A clock time today, else the date and time.
  public static func seenTime(_ date: Date, now: Date, calendar: Calendar, locale: Locale) -> String {
    var style = Date.FormatStyle(date: .omitted, time: .shortened, locale: locale, calendar: calendar, timeZone: calendar.timeZone)
    if !calendar.isDate(date, inSameDayAs: now) {
      style = Date.FormatStyle(locale: locale, calendar: calendar, timeZone: calendar.timeZone).month(.abbreviated).day().hour().minute()
    }
    return date.formatted(style)
  }
}
