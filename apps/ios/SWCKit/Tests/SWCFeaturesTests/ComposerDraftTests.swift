import Foundation
import Testing
@testable import SWCFeatures
import SWCSync

@MainActor
@Suite("Composer drafts")
struct ComposerDraftTests {
  /// A store over its own file, so tests never share or leave state.
  private func store() -> ComposerDraftStore {
    ComposerDraftStore(url: FileManager.default.temporaryDirectory
      .appendingPathComponent("swc-drafts-\(UUID().uuidString)", isDirectory: true)
      .appendingPathComponent("composer-drafts.json"))
  }

  /// A chat from the sample data.
  private func sampleChat() throws -> ChatTarget {
    let model = AppModel(engine: FixtureEngine(scenario: .default))
    return .project(try #require(model.projects.first).ref)
  }

  private func thread(_ id: Int) -> ChatTarget {
    .thread(ThreadRef(environmentId: "env-test", threadId: "t\(id)"))
  }

  @Test func draftSurvivesANewRouter() throws {
    let store = store()
    let target = try sampleChat()
    let router = AppRouter()
    router.draftStore = store
    router.drafts[target] = "half a thought"
    router.saveDrafts()

    // The system ended the app: a new router loads what was saved.
    let next = AppRouter()
    next.restoreDrafts(from: store)
    #expect(next.drafts[target] == "half a thought")
  }

  @Test func clearedDraftIsForgotten() throws {
    let store = store()
    let target = try sampleChat()
    let router = AppRouter()
    router.draftStore = store
    router.drafts[target] = "sent soon"
    router.saveDrafts()
    router.drafts[target] = ""
    router.saveDrafts()
    #expect(store.load().drafts[target] == nil)
    #expect(!FileManager.default.fileExists(atPath: store.url.path))
  }

  @Test func routerWithoutStoreWritesNothing() throws {
    let store = store()
    let router = AppRouter()
    router.drafts[try sampleChat()] = "sample data"
    router.saveDrafts()
    #expect(store.load().drafts.isEmpty)
  }

  @Test func longDraftsAreCapped() throws {
    let store = store()
    let target = try sampleChat()
    store.save([target: String(repeating: "x", count: ComposerDraftStore.characterLimit + 500)])
    #expect(store.load().drafts[target]?.count == ComposerDraftStore.characterLimit)
  }

  @Test func corruptDataLoadsNothing() throws {
    let store = store()
    try FileManager.default.createDirectory(at: store.url.deletingLastPathComponent(), withIntermediateDirectories: true)
    try Data("not json".utf8).write(to: store.url)
    #expect(store.load().drafts.isEmpty)
  }

  @Test func savedFileIsLeftOutOfBackups() throws {
    let store = store()
    store.save([try sampleChat(): "secret"])
    let values = try store.url.resourceValues(forKeys: [.isExcludedFromBackupKey])
    #expect(values.isExcludedFromBackup == true)
  }

  /// After a restart the newest drafts still win when the limit is passed.
  @Test func restartKeepsNewestFirst() {
    let store = store()
    let newest = ChatTarget.aide(ProjectRef(environmentId: "env-test", projectId: "p"))
    let router = AppRouter()
    router.draftStore = store
    for id in 0..<ComposerDraftStore.chatLimit { router.drafts[thread(id)] = "draft \(id)" }
    router.saveDrafts()

    let next = AppRouter()
    next.restoreDrafts(from: store)
    next.drafts[newest] = "newest"
    next.saveDrafts()

    let saved = store.load()
    #expect(saved.drafts.count == ComposerDraftStore.chatLimit)
    #expect(saved.recent.first == newest)
    // The oldest draft drops off, not one chosen by its name.
    #expect(saved.drafts[thread(0)] == nil)
    #expect(saved.drafts[thread(ComposerDraftStore.chatLimit - 1)] != nil)
  }
}
