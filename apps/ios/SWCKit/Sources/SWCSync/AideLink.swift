import Foundation
import SWCWire

/// One Persi for machines whose assistants are linked (1448). Persi is the
/// same on each machine where you turned it on; a chat stays on the machine
/// it was started on. Seats are linked when they share a `logicalProject.id`
/// that lists more than one member. A seat with no link, or alone in its
/// list, keeps its own row, as every seat did before machines linked them.
/// Pure, so it is tested without sockets.
public enum AideLink {
  /// One machine's assistant, as its project list holds it.
  struct Seat {
    var project: ProjectShell
    var summary: ProjectSummary
    /// The seat's own chats.
    var threads: [ThreadSummary]
    var lastSeenAt: Date?
    var canOperate: Bool
    /// On a machine whose projects the phone lists (see `listedMachines`).
    var listed: Bool

    func lists(_ ref: ProjectRef) -> Bool {
      project.workspaceSettings?.logicalProject?.members.contains {
        $0.environmentId == ref.environmentId && $0.projectId == ref.projectId
      } == true
    }

    var ref: ProjectRef { summary.ref }
    var online: Bool { summary.machineOnline }
    /// Online, or still on its first attempt: its chats are listed.
    var reached: Bool { summary.machineOnline || summary.machineSettling }
    var routineOwner: Bool { project.workspaceSettings?.coordinatorBinding?.routineOwner == true }
  }

  struct Output {
    /// The Persi the phone lands on.
    var aide: ProjectSummary?
    /// The rows to list, `aide` first.
    var rows: [ProjectSummary] = []
    /// What each seat of a listed row shows as its chats.
    var threads: [ProjectRef: [ThreadSummary]] = [:]
    /// The seat each link talks to, by link id, once its machine is online:
    /// what automatic keeps to (see `Choice.last`).
    var talk: [String: ProjectRef] = [:]
  }

  /// Which seat of each linked Persi the phone talks to, by link id (1885).
  public struct Choice: Sendable, Hashable {
    /// The machine the person chose on this phone.
    public var picks: [String: ProjectRef]
    /// The seat automatic used last. It keeps the seat while its machine is
    /// reachable, so Persi never changes machines because another one answers.
    public var last: [String: ProjectRef]

    public init(picks: [String: ProjectRef] = [:], last: [String: ProjectRef] = [:]) {
      self.picks = picks
      self.last = last
    }
  }

  /// The link a seat belongs to, or nil for a seat that is not linked.
  static func linkId(_ project: ProjectShell) -> String? {
    guard let logical = project.workspaceSettings?.logicalProject, logical.members.count > 1 else { return nil }
    return logical.id
  }

  /// - Parameters:
  ///   - seats: Every machine's assistant, in the order machines are visited:
  ///     listed machines by environment id, then the others.
  ///   - machines: Every machine the phone knows, to name a linked seat whose
  ///     machine has not sent its projects.
  ///   - choice: The seat chosen on this phone and the one automatic used last.
  static func rows(_ seats: [Seat], machines: [ShellSummaries.Machine], choice: Choice = Choice()) -> Output {
    let byId = Dictionary(machines.map { ($0.environmentId, $0) }, uniquingKeysWith: { first, _ in first })
    let seated = Set(seats.map(\.ref.environmentId))
    let online = seats.filter(\.online)
    let departed = Set(seats.compactMap { seat -> ProjectRef? in
      guard let id = linkId(seat.project) else { return nil }
      let peers = online.filter { $0.ref != seat.ref && linkId($0.project) == id }
      // A lone snapshot can describe its link. Once peers are online, at
      // least one must still name this seat, even if it claims the routines.
      guard !peers.isEmpty, !peers.contains(where: { $0.lists(seat.ref) }) else { return nil }
      return seat.ref
    })
    let currentOnline = online.filter { !departed.contains($0.ref) }
    var links: [String] = []
    var linked: [String: [Seat]] = [:]
    var single: [Seat] = []
    for seat in seats {
      guard !departed.contains(seat.ref), let id = linkId(seat.project) ?? staleLink(of: seat, among: currentOnline) else {
        single.append(seat)
        continue
      }
      if linked[id] == nil { links.append(id) }
      linked[id, default: []].append(seat)
    }

    var output = Output()
    var units: [(row: ProjectSummary, listed: Bool)] = []
    for id in links {
      let group = linked[id] ?? []
      let merged = row(for: group, linkId: id, machines: byId, seated: seated, choice: choice)
      if merged.row.machineOnline { output.talk[id] = merged.row.ref }
      units.append((merged.row, group.contains(where: \.listed)))
      for seat in group { output.threads[seat.ref] = merged.threads }
    }
    for seat in single {
      units.append((seat.summary, seat.listed))
      output.threads[seat.ref] = seat.threads
    }

    // A linked Persi leads, then an active one beats an archived one, then a
    // listed machine's beats another's, then the lowest environment id wins
    // (seats arrive in that order), as the web's findPersonalAssistant.
    let listed = units.filter(\.listed).map(\.row)
    let others = units.filter { !$0.listed }.map(\.row)
    let aide = listed.first { !$0.archived } ?? others.first { !$0.archived } ?? listed.first ?? others.first
    // Each listed machine's live seat is offered. A machine the desktop does
    // not list (another person's, a bare worker) only shows its Persi when
    // that is the chosen one.
    let rest = listed.filter { !$0.archived && $0.ref != aide?.ref }
    var rows = (aide.map { [$0] } ?? [])
      + rest.filter(\.isLinkedAide)
      + rest.filter { !$0.isLinkedAide }.sorted { $0.machineLabel.localizedStandardCompare($1.machineLabel) == .orderedAscending }
    if rows.contains(where: \.isLinkedAide) {
      for index in rows.indices where !rows[index].isLinkedAide { rows[index].aideNotJoined = true }
    }
    output.aide = rows.first { $0.ref == aide?.ref } ?? aide
    output.rows = rows.filter { !$0.archived }
    let shown = Set(rows.flatMap { [$0.ref] + $0.members.map(\.ref) })
    output.threads = output.threads.filter { shown.contains($0.key) }
    return output
  }

  /// A seat the phone last saw before it joined: its machine is unreachable,
  /// its saved copy says nothing of a link, and a linked seat that is online
  /// lists it. It belongs to that link, not to a row of its own.
  private static func staleLink(of seat: Seat, among seats: [Seat]) -> String? {
    guard !seat.reached else { return nil }
    for other in seats where other.lists(seat.ref) {
      if let id = linkId(other.project) { return id }
    }
    return nil
  }

  /// The seat the phone talks to. The machine chosen on this phone leads
  /// while it is reached; then the seat automatic used last, while it is
  /// reached and accepts sends, so a machine that answers later never takes
  /// Persi from it. Otherwise a fresh pick: a seat that accepts sends and is
  /// online or still on its first attempt, the routine owner first, then
  /// environment order. Counting a connecting seat makes the first pick the
  /// same whichever machine answers first. Read-only and offline rows stay
  /// browsable.
  static func talkSeat(_ seats: [Seat], pick: ProjectRef? = nil, last: ProjectRef? = nil) -> Seat? {
    let ordered = seats.sorted { ($0.ref.environmentId, $0.ref.projectId) < ($1.ref.environmentId, $1.ref.projectId) }
    if let pick, let seat = ordered.first(where: { $0.ref == pick }), seat.reached { return seat }
    if let last, let seat = ordered.first(where: { $0.ref == last }), seat.reached, seat.canOperate { return seat }
    let online = ordered.filter(\.online)
    let ready = ordered.filter { $0.reached && $0.canOperate }
    let available = ready.isEmpty ? online : ready
    return available.first(where: \.routineOwner) ?? available.first ?? ordered.first(where: \.routineOwner) ?? ordered.first
  }

  /// One row for the seats of a link: the link's name, every seat as a member,
  /// the counts summed and the reached seats' chats in one list.
  private static func row(for group: [Seat], linkId: String, machines: [String: ShellSummaries.Machine], seated: Set<String>, choice: Choice) -> (row: ProjectSummary, threads: [ThreadSummary]) {
    // An archived seat leads only when every seat is archived.
    let live = group.filter { !$0.summary.archived }
    let seats = live.isEmpty ? group : live
    let talk = talkSeat(seats, pick: choice.picks[linkId], last: choice.last[linkId]) ?? group[0]
    // An unreachable seat's saved chats stay out: its line says they are back with it.
    let reached = seats.filter(\.reached)
    let threads = ShellSummaries.sortThreads(reached.flatMap(\.threads))

    var members = ([talk] + seats.filter { $0.ref != talk.ref }.sorted { $0.ref.environmentId < $1.ref.environmentId }).map { seat in
      var member = ProjectMember(ref: seat.ref, machineLabel: seat.summary.machineLabel, machineOnline: seat.online, lastSeenAt: seat.lastSeenAt, isCoordinator: seat.ref == talk.ref)
      member.machineSettling = seat.summary.machineSettling
      return member
    }
    // A seat the link names on a machine that has not sent its projects: it
    // is listed as away, so its machine can say why its chats are missing.
    var named = seated
    for listed in seats.flatMap({ $0.project.workspaceSettings?.logicalProject?.members ?? [] }) {
      guard let machine = machines[listed.environmentId], !machine.online, named.insert(listed.environmentId).inserted else { continue }
      var member = ProjectMember(ref: ProjectRef(environmentId: listed.environmentId, projectId: listed.projectId), machineLabel: machine.displayName, machineOnline: false, lastSeenAt: machine.lastSeenAt)
      member.isUnreached = true
      member.machineSettling = machine.settling
      members.append(member)
    }

    var row = talk.summary
    row.members = members
    row.logicalProjectId = linkId
    var others = Set([talk.ref.environmentId])
    row.linkedMachineIds = (talk.project.workspaceSettings?.logicalProject?.members ?? []).map(\.environmentId).filter { others.insert($0).inserted }
    row.archived = live.isEmpty
    row.workingCount = reached.reduce(0) { $0 + $1.summary.workingCount }
    row.hasUnread = reached.contains { $0.summary.hasUnread }
    return (row, threads)
  }
}

extension ProjectSummary {
  /// Persi linked across machines: one row for all of its seats.
  public var isLinkedAide: Bool { kind == .personal && logicalProjectId != nil }

  /// The name of Persi's row. A linked Persi shows the link's name; an
  /// assistant that is not part of a listed link says which machine it is on.
  public var aideRowTitle: String {
    if isLinkedAide { return title }
    return aideNotJoined && !machineLabel.isEmpty ? "Persi on \(machineLabel)" : "Persi"
  }

  /// The second line of Persi's row: nothing for a linked Persi, "not joined"
  /// beside one, and the machine's name when no machines are linked.
  public var aideRowSubtitle: String? {
    if isLinkedAide { return nil }
    if aideNotJoined { return "not joined" }
    return machineLabel.isEmpty ? nil : machineLabel
  }

  /// One quiet line per linked seat whose machine is offline.
  public var aideOfflineLines: [String] {
    guard isLinkedAide else { return [] }
    var seen = Set<String>()
    return members.filter { $0.showsMachineOffline && seen.insert($0.ref.environmentId).inserted }.map { AideLink.offlineLine(machine: $0.machineLabel) }
  }

  /// The seat of this Persi a chat should be on, given the one it shows now:
  /// that seat while its machine is still reachable, so an open chat never
  /// changes machines under someone typing; otherwise the seat the phone
  /// talks to.
  public func aideSeat(showing shown: ProjectRef?) -> ProjectRef {
    guard isLinkedAide, let shown, shown != ref, let member = members.first(where: { $0.ref == shown }), !member.showsMachineOffline else { return ref }
    return shown
  }
}

extension AideLink {
  /// Shown where a linked Persi lists chats from more than one machine.
  public static let sameOnEachMachine = "Persi is the same on each machine where you turned it on. Choose Continue on another machine to copy a chat into a new topic."

  /// Point the person to the personal copy action from ordinary project handoff.
  public static let chatStaysOnItsMachine = "Use Continue on another machine to start a new topic with this history. The original stays here."

  public static func offlineLine(machine: String) -> String {
    "\(machine.isEmpty ? "A machine" : machine) is offline: its chats appear when it is back"
  }
}
