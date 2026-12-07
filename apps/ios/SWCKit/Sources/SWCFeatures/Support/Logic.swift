import Foundation
import SWCSync

/// Short "2m" style durations for list rows, plus a spoken form for VoiceOver.
nonisolated enum Elapsed {
  static func short(since date: Date, now: Date = .now) -> String {
    let seconds = max(0, Int(now.timeIntervalSince(date)))
    switch seconds {
    case ..<60: return "<1m"
    case ..<3_600: return "\(seconds / 60)m"
    case ..<86_400: return "\(seconds / 3_600)h"
    case ..<604_800: return "\(seconds / 86_400)d"
    default: return "\(seconds / 604_800)w"
    }
  }

  static func spoken(since date: Date, now: Date = .now) -> String {
    let seconds = max(0, Int(now.timeIntervalSince(date)))
    func unit(_ value: Int, _ name: String) -> String { "\(value) \(name)\(value == 1 ? "" : "s")" }
    switch seconds {
    case ..<60: return "less than a minute"
    case ..<3_600: return unit(seconds / 60, "minute")
    case ..<86_400: return unit(seconds / 3_600, "hour")
    case ..<604_800: return unit(seconds / 86_400, "day")
    default: return unit(seconds / 604_800, "week")
    }
  }
}

/// A project's threads split the way the overview shows them.
nonisolated struct ThreadGroups: Equatable {
  /// Waiting for an answer, or failed.
  var needsYou: [ThreadSummary] = []
  /// Running, or waiting on subagents, CI, a review or a merge.
  var working: [ThreadSummary] = []
  var offline: [ThreadSummary] = []
  var idle: [ThreadSummary] = []
  var resolved: [ThreadSummary] = []

  init(_ threads: [ThreadSummary], query: String = "", content: [ThreadContentMatch] = [], now: Date = .now) {
    let needle = query.trimmingCharacters(in: .whitespacesAndNewlines)
    // The same finder as the drawer: exact matches, then matches by meaning.
    let meant = needle.isEmpty ? [] : Set(ThreadMeaningRank.rank(threads, query: MeaningQuery(needle, now: now), content: content).map(\.ref))
    let order: (ThreadSummary, ThreadSummary) -> Bool = {
      if $0.isPinned != $1.isPinned { return $0.isPinned }
      if $0.activityAt != $1.activityAt { return $0.activityAt > $1.activityAt }
      return ($0.ref.environmentId, $0.ref.threadId) < ($1.ref.environmentId, $1.ref.threadId)
    }
    for thread in threads.sorted(by: order) where needle.isEmpty || thread.matches(needle) || meant.contains(thread.ref) {
      if thread.showsMachineOffline {
        if thread.isResolved { resolved.append(thread) } else { offline.append(thread) }
      }
      else if thread.isUnknown {
        if thread.isResolved { resolved.append(thread) } else { idle.append(thread) }
      }
      else if thread.activity == .needsYou { needsYou.append(thread) }
      else if thread.activity == .working { working.append(thread) }
      else if thread.waitsOnUser { needsYou.append(thread) }
      else if thread.isResolved { resolved.append(thread) }
      else if thread.waitReason != nil { working.append(thread) }
      else {
        switch thread.activity {
        case .needsYou, .failed: needsYou.append(thread)
        case .working: working.append(thread)
        case .idle: idle.append(thread)
        }
      }
    }
  }

  var isEmpty: Bool { needsYou.isEmpty && working.isEmpty && offline.isEmpty && idle.isEmpty && resolved.isEmpty }
}

/// Drawer search over projects and threads. Typed and spoken queries go
/// through the same path: exact matches first, in the order they had, then
/// threads that match by meaning (title, preview, project, or the messages a
/// machine found), then projects named like the query or holding those threads.
nonisolated struct SearchResults: Equatable {
  var projects: [ProjectSummary]
  var threads: [ThreadSummary]
  /// The matching message text for threads found by what was said in them.
  var snippets: [ThreadRef: String] = [:]

  init(query: String, projects: [ProjectSummary], threads: [ThreadSummary], content: [ThreadContentMatch] = [], threadLimit: Int = 30, now: Date = .now) {
    let needle = query.trimmingCharacters(in: .whitespacesAndNewlines)
    // Every project is listed before anything is typed, Persi and pinned first
    // (pins keep their own order), then the most recently active; typing only
    // narrows that list.
    let listed = Self.recentFirst(projects.filter { !$0.archived && !$0.isAutomated }, threads: threads)
    guard !needle.isEmpty else {
      self.projects = listed
      self.threads = []
      return
    }
    let exactProjects = listed.filter { $0.title.localizedStandardContains(needle) }
    let exactThreads = threads.filter { $0.matches(needle) }
    let meaning = MeaningQuery(needle, now: now)
    let ranked = ThreadMeaningRank.rank(threads, query: meaning, content: content, excluding: Set(exactThreads.map(\.ref)))
    self.threads = Array((exactThreads + ranked).prefix(threadLimit))
    let found = Dictionary(content.map { ($0.ref, $0.snippet) }, uniquingKeysWith: { a, _ in a })
    let exactThreadRefs = Set(exactThreads.map(\.ref))
    self.snippets = self.threads.reduce(into: [:]) { result, thread in
      if !exactThreadRefs.contains(thread.ref), let snippet = found[thread.ref] { result[thread.ref] = snippet }
    }
    guard meaning.isMeaningful else {
      self.projects = exactProjects
      return
    }
    // As the desktop finders: projects named like the query, then projects
    // whose threads it found, in the order of their first found thread. A
    // short name needs fewer of a long sentence's terms ("the football
    // project where we did goal celebrations" finds "Football sim").
    var shown = Set(exactProjects.map(\.ref))
    let named = meaning.terms.isEmpty ? [] : listed.filter { project in
      guard !shown.contains(project.ref) else { return false }
      let nameTerms = MeaningSearch.terms(project.title).count
      let needed = min(meaning.requiredMatches, max(1, (nameTerms + 1) / 2))
      return meaning.matchedTerms(in: [project.title]) >= needed
    }
    shown.formUnion(named.map(\.ref))
    var related: [ProjectSummary] = []
    for thread in ranked {
      guard let ref = thread.projectRef,
        let project = listed.first(where: { $0.ref == ref || $0.members.contains { $0.ref == ref } }),
        !shown.contains(project.ref) else { continue }
      shown.insert(project.ref)
      related.append(project)
    }
    self.projects = exactProjects + named + related
  }

  var isEmpty: Bool { projects.isEmpty && threads.isEmpty }

  private static func recentFirst(_ projects: [ProjectSummary], threads: [ThreadSummary]) -> [ProjectSummary] {
    var latest: [ProjectRef: Date] = [:]
    for thread in threads {
      guard let ref = thread.projectRef else { continue }
      latest[ref] = max(latest[ref] ?? .distantPast, thread.activityAt)
    }
    let keyed = projects.enumerated().map { offset, project in
      let rank = project.kind == .personal ? 0 : project.isPinned ? 1 : 2
      // Only unpinned projects move by activity; a project linked across
      // machines counts its newest copy.
      let active = rank < 2 ? Date.distantPast : ([project.ref] + project.members.map(\.ref)).compactMap { latest[$0] }.max() ?? .distantPast
      return (project: project, offset: offset, rank: rank, active: active)
    }
    return keyed.sorted { a, b in
      if a.rank != b.rank { return a.rank < b.rank }
      if a.active != b.active { return a.active > b.active }
      return a.offset < b.offset
    }.map(\.project)
  }
}

/// Threads ordered by how well they match a query's meaning, scored as the
/// server scores its matches: covered terms, then words in the title, then the
/// time window (inside +150, outside -50), then a message a machine found.
nonisolated enum ThreadMeaningRank {
  /// A thread a machine found by its messages always qualifies; others need
  /// `requiredMatches` terms. A time clue alone lists only that span.
  static func rank(_ threads: [ThreadSummary], query: MeaningQuery, content: [ThreadContentMatch], excluding: Set<ThreadRef> = []) -> [ThreadSummary] {
    guard query.isMeaningful else { return [] }
    let found = Dictionary(grouping: content, by: \.ref)
    var scored: [(thread: ThreadSummary, score: Int)] = []
    for thread in threads where !excluding.contains(thread.ref) {
      let messages = found[thread.ref] ?? []
      let texts = [thread.title, thread.preview, thread.projectTitle, thread.identity.label].compactMap { $0 } + messages.map(\.snippet)
      let matched = query.matchedTerms(in: texts)
      let dates = [thread.activityAt, thread.updatedAt] + messages.compactMap(\.messageCreatedAt)
      let inWindow = query.window.map { window in dates.contains { window.contains($0) } }
      if query.terms.isEmpty {
        guard inWindow == true else { continue }
      } else {
        guard !messages.isEmpty || matched >= max(1, query.requiredMatches) else { continue }
      }
      let windowScore = inWindow.map { $0 ? 150 : -50 } ?? 0
      let score = matched * 100 + query.matchedTerms(in: [thread.title]) * 20 + windowScore + (messages.isEmpty ? 0 : 5)
      scored.append((thread, score))
    }
    return scored.sorted { a, b in
      if a.score != b.score { return a.score > b.score }
      if a.thread.activityAt != b.thread.activityAt { return a.thread.activityAt > b.thread.activityAt }
      return (a.thread.ref.environmentId, a.thread.ref.threadId) < (b.thread.ref.environmentId, b.thread.ref.threadId)
    }.map(\.thread)
  }
}

extension ThreadSummary {
  nonisolated func matches(_ needle: String) -> Bool {
    title.localizedStandardContains(needle)
      || identity.label.localizedStandardContains(needle)
      || (preview?.localizedStandardContains(needle) ?? false)
      || (projectTitle?.localizedStandardContains(needle) ?? false)
  }
}

/// Fixed web addresses the app links to.
nonisolated enum AppLinks {
  /// The privacy policy (App Store Guideline 5.1.1(i)); the same URL goes in
  /// App Store Connect.
  static let privacyPolicy = URL(string: "https://spec-weave.com/privacy")!
}

/// User defaults the screens and the app shell share.
nonisolated enum AppDefaults {
  /// The name computers list this phone by; the app reads it at each pairing.
  static let deviceLabel = "deviceLabel"
  /// The language the composer's mic hears; "" follows the phone.
  static let dictationLanguage = "dictationLanguage"
  /// The models picked on this phone, newest first, one "instance/slug" per line.
  static let recentModels = "recentModels"
}

/// A specwithcode:// link the app was opened with.
nonisolated enum DeepLink: Equatable, Sendable {
  /// specwithcode://pair?link=<encoded pairing link>
  case pair(link: String?)
  /// specwithcode://thread/<environmentId>/<threadId>
  case thread(ThreadRef)
  /// specwithcode://talk starts a voice turn with Persi.
  case talk

  init?(url: URL) {
    guard url.scheme?.lowercased() == "specwithcode" else { return nil }
    let parts = url.pathComponents.filter { $0 != "/" }
    switch url.host()?.lowercased() {
    case "pair":
      // `pairingUrl` is the name the desktop's wrapper links use.
      let items = URLComponents(url: url, resolvingAgainstBaseURL: false)?.queryItems ?? []
      let link = (items.first { $0.name == "link" } ?? items.first { $0.name == "pairingUrl" })?.value?
        .trimmingCharacters(in: .whitespacesAndNewlines)
      self = .pair(link: link?.isEmpty == false ? link : nil)
    case "thread":
      guard parts.count == 2, !parts[0].isEmpty, !parts[1].isEmpty else { return nil }
      self = .thread(ThreadRef(environmentId: parts[0], threadId: parts[1]))
    case "talk":
      self = .talk
    default:
      return nil
    }
  }
}

/// Screens a launch argument can open, for screenshots and UI tests.
nonisolated enum LaunchRoute: String, Sendable, CaseIterable {
  case overview, settings, projectSettings, machines, pair, thread
  /// The drawer, open over the home screen.
  case drawer
  /// The drawer with search open.
  case search
  /// The first project's coordinator chat.
  case coordinator
  /// The first project's orchestrator on a machine other than its
  /// coordinator's, as picked in the switcher.
  case orchestrator
  /// The first open device's thread with the device viewer over it.
  case device
}

/// Options read from launch arguments:
/// `-SWCFixture [default|empty|running|fleet|m4-blip|minis-blip]`, `-SWCAppearance light|dark|system`,
/// `-SWCRoute overview|settings|projectSettings|machines|pair|thread|drawer|search|coordinator|orchestrator|device`,
/// `-SWCAide on|off` (sample data shows Persi unless it is `off`).
/// How the "Allow this phone" block starts in sample data, for screenshots.
nonisolated enum ApprovalLaunchState: String, Sendable {
  case hidden, confirm
}

nonisolated struct LaunchOptions: Equatable, Sendable {
  var fixture: FixtureScenario?
  var appearance: AppearancePreference?
  var route: LaunchRoute?
  var aide: Bool?
  var approvalBlock: ApprovalLaunchState?

  static func parse(_ arguments: [String]) -> LaunchOptions {
    var options = LaunchOptions()
    for (index, argument) in arguments.enumerated() {
      let next = index + 1 < arguments.count ? arguments[index + 1] : nil
      switch argument {
      case "-SWCFixture":
        options.fixture = next.flatMap { FixtureScenario(rawValue: $0.lowercased()) } ?? .default
      case "-SWCAppearance":
        options.appearance = next.flatMap { AppearancePreference(rawValue: $0.lowercased()) }
      case "-SWCRoute":
        options.route = next.flatMap { value in LaunchRoute.allCases.first { $0.rawValue.lowercased() == value.lowercased() } }
      case "-SWCApprovalBlock":
        options.approvalBlock = next.flatMap { ApprovalLaunchState(rawValue: $0.lowercased()) }
      case "-SWCAide":
        switch next?.lowercased() {
        case "on", "yes", "true", "1": options.aide = true
        case "off", "no", "false", "0": options.aide = false
        default: break
        }
      default:
        break
      }
    }
    return options
  }
}
