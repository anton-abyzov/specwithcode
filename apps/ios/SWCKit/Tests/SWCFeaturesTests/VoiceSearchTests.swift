import Foundation
import SwiftUI
import Testing
@testable import SWCFeatures
@testable import SWCSync

/// Ranked finder examples with distractors, on frozen dates: Wednesday,
/// December 9, 2026 at noon UTC. "Last week" then covers December 2 under
/// covers November 29 to December 8 (Monday weeks, a day of slack each side),
/// so December 2 is in it and November 18 is not.
@Suite("Voice search ranking")
struct VoiceSearchRankingTests {
  let now = ISO8601DateFormatter().date(from: "2026-12-09T12:00:00Z")!
  let utc = TimeZone(identifier: "UTC")!
  let app = ProjectRef(environmentId: "m4", projectId: "app")
  let recipes = ProjectRef(environmentId: "m4", projectId: "recipes")
  let docs = ProjectRef(environmentId: "m1", projectId: "docs")

  func daysAgo(_ days: Double) -> Date { now.addingTimeInterval(-days * 86_400) }

  func thread(_ id: String, _ title: String, preview: String? = nil, project: ProjectRef? = nil, projectTitle: String? = nil, daysAgo days: Double) -> ThreadSummary {
    ThreadSummary(ref: ThreadRef(environmentId: project?.environmentId ?? "m4", threadId: id), projectRef: project ?? app, projectTitle: projectTitle ?? "SpecWithCode", title: title, activity: .idle, preview: preview, updatedAt: daysAgo(days), machineLabel: "M4", machineOnline: true)
  }

  func project(_ ref: ProjectRef, _ title: String) -> ProjectSummary {
    ProjectSummary(ref: ref, title: title, machineLabel: "M4", machineOnline: true)
  }

  @Test func aSpokenSentenceFindsItsThreadAndTheTimeClueBeatsAnOlderTwin() {
    let threads = [
      thread("unrelated", "Recipe import", daysAgo: 6),
      // Shares only "notifications" of three meaningful words.
      thread("desktop-sound", "Desktop notifications sound", daysAgo: 6),
      // Every word, but three weeks old.
      thread("old-twin", "Fix iPhone notifications crash", daysAgo: 21),
      // Paraphrased: iOS for iPhone, alerts for notifications.
      thread("target", "Push alerts on iOS", preview: "Fixed the badge count", daysAgo: 7),
    ]
    let results = SearchResults(query: "The thread where we fixed the iPhone notifications last week.", projects: [], threads: threads, now: now)
    #expect(results.threads.map(\.ref.threadId) == ["target", "old-twin"])
  }

  @Test func theSameWordsTypedRankTheSameWay() {
    let threads = [thread("old-twin", "Fix iPhone notifications crash", daysAgo: 21), thread("target", "Push alerts on iOS", preview: "Fixed the badge count", daysAgo: 7)]
    let spoken = SearchResults(query: "iPhone notifications fixed last week.", projects: [], threads: threads, now: now)
    let typed = SearchResults(query: "iphone notifications fixed last week", projects: [], threads: threads, now: now)
    #expect(spoken.threads == typed.threads)
    #expect(typed.threads.map(\.ref.threadId) == ["target", "old-twin"])
  }

  @Test func whatWasSaidInAThreadFindsItAndShowsTheWords() {
    let target = thread("target", "Misc cleanup", daysAgo: 2)
    let threads = [thread("rate-card", "Rate card copy", daysAgo: 1), target]
    let content = [ThreadContentMatch(ref: target.ref, snippet: "Added exponential backoff to the rate limiter")]
    let results = SearchResults(query: "the rate limiter backoff", projects: [], threads: threads, content: content, now: now)
    #expect(results.threads.map(\.ref.threadId) == ["target"])
    #expect(results.snippets[target.ref] == "Added exponential backoff to the rate limiter")
  }

  @Test func aMatchFromAnotherMachineNeverNamesAThreadThisPhoneCannotSee() {
    let visible = thread("shared-id", "Misc cleanup", daysAgo: 2)
    // Same thread id, but reported by a machine whose copy is not listed here.
    let content = [ThreadContentMatch(ref: ThreadRef(environmentId: "m9", threadId: "shared-id"), snippet: "rate limiter backoff")]
    let results = SearchResults(query: "rate limiter backoff", projects: [], threads: [visible], content: content, now: now)
    #expect(results.threads.isEmpty)
  }

  @Test func projectsComeByNameOrByTheWorkInThem() {
    let projects = [project(app, "SpecWithCode"), project(recipes, "Recipe app"), project(docs, "Docs site")]
    let threads = [
      thread("offline", "Offline mode for saved recipes", preview: "Writing the sync queue", project: recipes, projectTitle: "Recipe app", daysAgo: 1),
      thread("links", "Fix broken links", project: docs, projectTitle: "Docs site", daysAgo: 3),
    ]
    let byWork = SearchResults(query: "where we built the offline sync queue", projects: projects, threads: threads, now: now)
    #expect(byWork.projects.map(\.title) == ["Recipe app"])
    #expect(byWork.threads.map(\.ref.threadId) == ["offline"])
    let byName = SearchResults(query: "the documentation project", projects: projects, threads: threads, now: now)
    #expect(byName.projects.map(\.title) == ["Docs site"])
    // The desktop's examples: a short name needs fewer of a sentence's terms.
    let named = [project(app, "specweave-umb"), project(recipes, "SpecWithCode app"), project(docs, "Football sim")]
    #expect(SearchResults(query: "the football project where we did goal celebrations", projects: named, threads: [], now: now).projects.map(\.title) == ["Football sim"])
    #expect(SearchResults(query: "fix login", projects: named, threads: [], now: now).projects.isEmpty)
  }

  @Test func exactTypedMatchesStayFirstAndInTheirOrder() {
    let threads = [
      thread("meaning", "Push alerts on iOS", daysAgo: 0.1),
      thread("exact-b", "iPhone notifications badge", daysAgo: 5),
      thread("exact-a", "iPhone notifications sound", daysAgo: 9),
    ]
    let results = SearchResults(query: "iPhone notifications", projects: [], threads: threads, now: now)
    #expect(results.threads.map(\.ref.threadId) == ["exact-b", "exact-a", "meaning"])
  }

  @Test func oneOrTwoLettersOnlyNarrowByExactMatch() {
    let threads = [thread("a", "Recipe import", daysAgo: 1), thread("b", "Release notes", daysAgo: 1)]
    #expect(SearchResults(query: "im", projects: [], threads: threads, now: now).threads.map(\.ref.threadId) == ["a"])
    #expect(!MeaningQuery("re").isMeaningful)
  }

  @Test func aTimeClueAloneListsThatSpan() {
    let threads = [thread("yesterday", "Anything", daysAgo: 1), thread("older", "Anything else", daysAgo: 12)]
    let results = SearchResults(query: "What did we do yesterday?", projects: [], threads: threads, now: now)
    #expect(results.threads.map(\.ref.threadId) == ["yesterday"])
  }

  @Test func theQueryKeepsOnlyMeaningfulWords() {
    let query = MeaningQuery("Find the thread where we fixed the iPhone notifications last week.", now: now, timeZone: utc)
    #expect(query.terms == ["fix", "iphone", "notification"])
    #expect(query.window?.contains(daysAgo(7)) == true)
    #expect(query.window?.contains(daysAgo(21)) == false)
    #expect(MeaningSearch.stem("crashes") == "crash")
    #expect(MeaningSearch.stem("stopped") == "stop")
    #expect(MeaningSearch.stem("ios") == "ios")
    #expect(MeaningSearch.stem("installed") == "install")
    // The shared matcher's examples (packages/shared/src/meaningfulSearch.test.ts).
    #expect(MeaningSearch.stem("dependencies") == "dependenc")
    #expect(MeaningSearch.stem("notified") == "notif")
    #expect(MeaningSearch.stem("query") == "quer")
    #expect(MeaningSearch.stem("notify") == "notif")
    #expect(MeaningSearch.stem("play") == "play")
    #expect(MeaningSearch.terms("thread").isEmpty)
    #expect(MeaningSearch.terms("the one where we").isEmpty)
    // A whole-word root from a synonym never matches inside a longer word.
    #expect(MeaningQuery("desktop").matchedTerms(in: ["Machine settings"]) == 0)
    #expect(MeaningQuery("desktop").matchedTerms(in: ["Mac build"]) == 1)
  }

  @Test func aProjectsThreadFinderUsesTheSameMeaning() {
    let threads = [thread("target", "Push alerts on iOS", daysAgo: 2), thread("other", "Recipe import", daysAgo: 1)]
    let groups = ThreadGroups(threads, query: "iphone notifications", now: now)
    #expect(groups.idle.map(\.ref.threadId) == ["target"])
  }
}

@MainActor
@Suite("Voice search finder")
struct VoiceSearchFinderTests {
  private func engine() -> FixtureEngine {
    let engine = FixtureEngine(scenario: .default)
    engine.latency = .zero
    engine.streamDelay = .zero
    return engine
  }

  @Test func theFinderAsksOnceTheQuerySettlesAndDropsStaleAnswers() async throws {
    let finder = FinderSearch(settle: .milliseconds(20), dictation: SpeechDictation(makeEngine: { FinderFakeSpeech() }))
    let engine = engine()
    finder.queryChanged("iphone notifications", engine: engine)
    finder.queryChanged("zzzz qqqq", engine: engine)
    for _ in 0..<200 where finder.answered != "zzzz qqqq" { try await Task.sleep(for: .milliseconds(5)) }
    #expect(finder.answered == "zzzz qqqq")
    #expect(finder.content.isEmpty)
    finder.queryChanged("iPhone push notification", engine: engine)
    for _ in 0..<200 where finder.content.isEmpty { try await Task.sleep(for: .milliseconds(5)) }
    #expect(finder.content.map(\.ref.threadId).contains("t-onboarding"))
  }

  @Test func spokenWordsLandInTheEditableFieldAndClosingStopsTheMic() async throws {
    let speech = FinderFakeSpeech()
    let finder = FinderSearch(settle: .zero, dictation: SpeechDictation(makeEngine: { speech }))
    final class Box { var text = "" }
    let box = Box()
    let query = Binding(get: { box.text }, set: { box.text = $0 })
    finder.toggleMic(language: "", query: query)
    try await speech.started()
    speech.emit(.partial("the iPhone"))
    speech.emit(.final("the iPhone notifications thread."))
    #expect(box.text == "the iPhone notifications thread.")
    #expect(finder.dictation.isActive)
    // A correction typed while listening wins, as in the composer.
    box.text = "iPhone notifications"
    finder.close()
    #expect(!finder.dictation.isActive)
    #expect(speech.stopped)
    speech.emit(.partial("ignored"))
    #expect(box.text == "iPhone notifications")
  }

  @Test func aMissingMicSaysWhyAndTypingStillWorks() async throws {
    let finder = FinderSearch(settle: .zero, dictation: SpeechDictation(makeEngine: { UnavailableSpeechEngine() }))
    final class Box { var text = "" }
    let box = Box()
    finder.toggleMic(language: "", query: Binding(get: { box.text }, set: { box.text = $0 }))
    for _ in 0..<50 where finder.dictation.error == nil { await Task.yield() }
    #expect(finder.dictation.error == DictationError.unavailable.errorDescription)
    #expect(!finder.dictation.isActive)
    box.text = "release"
    let release = ThreadSummary(ref: ThreadRef(environmentId: "m4", threadId: "t-release"), title: "Release 3.1 checklist", activity: .idle, updatedAt: .now, machineLabel: "M4", machineOnline: true)
    #expect(SearchResults(query: box.text, projects: [], threads: [release]).threads.map(\.ref.threadId) == ["t-release"])
  }
}

@MainActor
private final class FinderFakeSpeech: SpeechEngine {
  private var onEvent: (@MainActor (SpeechEvent) -> Void)?
  private(set) var stopped = false

  func start(locale: Locale, onEvent: @escaping @MainActor (SpeechEvent) -> Void) async throws {
    self.onEvent = onEvent
  }

  func started() async throws {
    for _ in 0..<50 where onEvent == nil { await Task.yield() }
    try #require(onEvent != nil)
  }

  func emit(_ event: SpeechEvent) { onEvent?(event) }
  func stop() { stopped = true }
}
