import Foundation
import Testing
@testable import SWCFeatures
import SWCSync

@MainActor
@Suite("Composer drafts")
struct ComposerDraftTests {
  /// A store over its own defaults, so tests never share or leave state.
  private func store() -> ComposerDraftStore {
    let name = "swc.composerDrafts.test.\(UUID().uuidString)"
    let defaults = UserDefaults(suiteName: name)!
    defaults.removePersistentDomain(forName: name)
    return ComposerDraftStore(defaults: defaults)
  }

  /// A chat from the sample data.
  private func sampleChat() throws -> ChatTarget {
    let model = AppModel(engine: FixtureEngine(scenario: .default))
    return .project(try #require(model.projects.first).ref)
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
    next.drafts = store.load()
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
    #expect(store.load()[target] == nil)
  }

  @Test func routerWithoutStoreWritesNothing() throws {
    let store = store()
    let router = AppRouter()
    router.drafts[try sampleChat()] = "sample data"
    router.saveDrafts()
    #expect(store.load().isEmpty)
  }

  @Test func longDraftsAreCapped() throws {
    let store = store()
    let target = try sampleChat()
    store.save([target: String(repeating: "x", count: ComposerDraftStore.characterLimit + 500)])
    #expect(store.load()[target]?.count == ComposerDraftStore.characterLimit)
  }

  @Test func corruptDataLoadsNothing() {
    let name = "swc.composerDrafts.test.\(UUID().uuidString)"
    let defaults = UserDefaults(suiteName: name)!
    defaults.set(Data("not json".utf8), forKey: ComposerDraftStore.key)
    #expect(ComposerDraftStore(defaults: defaults).load().isEmpty)
    defaults.removePersistentDomain(forName: name)
  }
}
