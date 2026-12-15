import Foundation
import Testing
import SWCWire
@testable import SWCSync

@Suite struct CoordinatorSettingsTests {
  private func draft() -> ProjectSettingsDraft {
    let choice = ModelChoice(instanceId: "a", provider: "One", slug: "test", name: "Test", descriptors: [
      ProviderOptionDescriptor(id: "reasoning_effort", label: "Reasoning", kind: .select([
        .init(id: "medium", label: "Medium"), .init(id: "high", label: "High"), .init(id: "xhigh", label: "Extra High"),
      ]), currentValue: .string("xhigh")),
      ProviderOptionDescriptor(id: "thinking", label: "Thinking", kind: .boolean),
      ProviderOptionDescriptor(id: "fastMode", label: "Fast", kind: .boolean),
    ])
    var value = ProjectSettingsDraft(title: "Test", goal: "", instructions: "", paused: false, archived: false, coordinatorModel: nil, revision: 4)
    value.coordinatorChoices = [choice, ModelChoice(instanceId: "b", provider: "Two", slug: "test", name: "Test")]
    value.inheritedCoordinatorSelection = choice.selection
    return value
  }

  @Test func defaultsAreForDisplayUntilAnEdit() throws {
    var settings = draft()
    #expect(settings.selectedChoice?.instanceId == "a")
    guard case let .select(levels, current) = settings.coordinatorControls.first?.kind else {
      Issue.record("Missing effort")
      return
    }
    #expect(current == "medium")
    #expect(levels.map(\.id) == ["medium", "high"])
    #expect(settings.coordinatorControls.last { $0.id == "thinking" }?.kind == .toggle(current: true))
    #expect(settings.pickedCoordinatorSelection == nil)
    settings.setCoordinatorOption("reasoning_effort", to: .string("high"))
    settings.setCoordinatorOption("fastMode", to: .bool(true))
    #expect(settings.pickedCoordinatorSelection?.option("reasoning_effort") == .string("high"))
    #expect(settings.pickedCoordinatorSelection?.option("fastMode") == .bool(true))
    #expect(settings.pickedCoordinatorSelection?.option("thinking") == nil)
    settings.pickCoordinatorModel(settings.coordinatorChoices[1])
    #expect(settings.pickedCoordinatorSelection?.instanceId == "b")
    #expect(settings.pickedCoordinatorSelection?.options == nil)
    settings.pickCoordinatorModel(settings.coordinatorChoices[0])
    #expect(settings.pickedCoordinatorSelection == nil)
  }

  @Test func compactControlsPutEffortFirstWithoutDroppingProviderOptions() {
    var settings = draft()
    settings.coordinatorChoices[0].descriptors.reverse()
    let groups = settings.coordinatorControlGroups
    #expect(groups.primary.map(\.id) == ["reasoning_effort"])
    #expect(Set(groups.additional.map(\.id)) == ["thinking", "fastMode"])
    #expect(groups.additional == settings.coordinatorControls.filter { $0.id != "reasoning_effort" })
    settings.coordinatorChoices[0].descriptors.removeLast()
    #expect(settings.coordinatorControlGroups.primary == settings.coordinatorControls)
    #expect(settings.coordinatorControlGroups.additional.isEmpty)
    settings.pickCoordinatorModel(settings.coordinatorChoices[1])
    #expect(settings.coordinatorControlGroups.primary.isEmpty)
    #expect(settings.coordinatorControlGroups.additional.isEmpty)
  }

  @Test func changingAnotherSettingKeepsTheRawEffort() {
    var settings = draft()
    settings.savedCoordinatorSelection = ModelSelection(instanceId: "a", model: "test", options: [
      .init(id: "reasoning_effort", value: .string("xhigh")),
    ])
    guard case let .select(_, current) = settings.coordinatorControls.first?.kind else {
      Issue.record("Missing effort")
      return
    }
    #expect(current == "high")
    settings.setCoordinatorOption("thinking", to: .bool(false))
    #expect(settings.pickedCoordinatorSelection?.option("reasoning_effort") == .string("xhigh"))
    #expect(settings.pickedCoordinatorSelection?.option("thinking") == .bool(false))
  }

  @Test func reloadKeepsAnEditOnTheNewRevisionUnlessItAlreadyLanded() throws {
    var edited = draft()
    edited.setCoordinatorOption("reasoning_effort", to: .string("high"))
    let edit = try #require(edited.pickedCoordinatorSelection)
    var latest = draft()
    latest.revision = 6
    latest.goal = "Someone else's goal"
    latest.savedCoordinatorSelection = latest.coordinatorChoices[1].selection
    latest.restoreCoordinatorEdit(edit)
    #expect(latest.selectedChoice?.instanceId == "a")
    #expect(latest.pickedCoordinatorSelection?.option("reasoning_effort") == .string("high"))
    #expect(latest.revision == 6 && latest.goal == "Someone else's goal")
    latest.savedCoordinatorSelection = edit
    latest.restoreCoordinatorEdit(edit)
    #expect(latest.pickedCoordinatorSelection == nil)
  }

  @Test func keepLegacyModelsButExcludeUnreadyProvidersAndModelsWithoutTools() throws {
    let json = #"[{"slug":"new","name":"New","toolCalls":true},{"slug":"old","name":"Old"},{"slug":"chat","name":"Chat","toolCalls":false}]"#
    let models = try JSONDecoder().decode([ServerProviderModel].self, from: Data(json.utf8))
    let ready = ServerProviderSummary(instanceId: "a", driver: "codex", models: models)
    let disabled = ServerProviderSummary(instanceId: "b", driver: "codex", enabled: false, models: models)
    #expect(ModelChoice.coordinators(providers: [ready, disabled]).map(\.id).sorted() == ["a/new", "a/old"])
  }
}
