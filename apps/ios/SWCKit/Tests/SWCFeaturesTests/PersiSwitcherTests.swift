import Foundation
import Testing
@testable import SWCFeatures
import SWCSync

/// The machine switcher of a linked Persi (1885), on the `one-percy` sample
/// data: Studio and Laptop hold linked seats and Studio runs the routines;
/// Desktop's assistant never joined.
@MainActor
@Suite("Persi switcher")
struct PersiSwitcherTests {
  let studio = ProjectRef(environmentId: "env-studio", projectId: "percy")
  let laptop = ProjectRef(environmentId: "env-laptop", projectId: "percy")
  let desktop = ProjectRef(environmentId: "env-desktop", projectId: "assistant")
  let link = "percy-link"

  private func model(_ scenario: FixtureScenario = .onePercy) -> AppModel {
    let engine = FixtureEngine(scenario: scenario)
    engine.latency = .zero
    engine.streamDelay = .zero
    return AppModel(engine: engine)
  }

  @Test func onlyALinkedPersiAndProjectsOfferTheSwitcher() throws {
    let model = model()
    #expect(CoordinatorSheet.showsSwitcher(for: try #require(model.aide)))
    #expect(!CoordinatorSheet.showsSwitcher(for: try #require(model.project(desktop))))
    #expect(CoordinatorSheet.showsSwitcher(for: try #require(model.projects.first)))
    // The row says where new chats start, not "Coordinator".
    let lead = try #require(model.aide?.members.first)
    #expect(OrchestratorSwitcher.detail(lead, lead: OrchestratorSwitcher.persiLead) == "New chats start here")
  }

  @Test func theChosenMachineIsWherePersiOpens() throws {
    let model = model()
    let router = AppRouter(model: model)
    #expect(router.landing(in: model) == .aide(studio))
    #expect(router.defaultCoordinator(for: try #require(model.aide)) == nil)

    CoordinatorDestination.makeDefault(laptop).open(from: studio, beside: false, router: router, model: model)
    #expect(router.root == .aide(laptop))
    let row = try #require(model.aide)
    #expect(row.ref == laptop)
    #expect(row.machineLabel == "Laptop")
    #expect(router.defaultCoordinator(for: row) == laptop)

    // From another chat, its row, a new chat and a restored seat all open on Laptop.
    let project = try #require(model.projects.first)
    router.open(.project(project.ref))
    router.open(.aide(row.ref))
    #expect(router.landing(in: model) == .aide(laptop))
    router.open(.project(project.ref))
    router.startNewChat(in: model)
    #expect(router.root == .aide(laptop))
    #expect(AppRouter.onTalkSeat(.aide(studio), in: model) == .aide(laptop))
    // A relaunch lands there too.
    #expect(AppRouter(model: model).landing(in: model) == .aide(laptop))
  }

  @Test func automaticClearsTheChoiceAndKeepsTheMachineInUse() throws {
    let model = model()
    let router = AppRouter(model: model)
    CoordinatorDestination.makeDefault(laptop).open(from: studio, beside: false, router: router, model: model)
    CoordinatorDestination.automatic.open(from: laptop, beside: false, router: router, model: model)
    #expect(model.aideSeatPicks.isEmpty)
    #expect(router.defaultCoordinator(for: try #require(model.aide)) == nil)
    // Automatic keeps the seat Persi was using: nothing moves.
    #expect(model.aide?.ref == laptop)
    #expect(router.root == .aide(laptop))
  }

  @Test func viewingAnotherSeatLeavesTheChoiceAlone() throws {
    let model = model()
    let router = AppRouter(model: model)
    CoordinatorDestination.view(laptop).open(from: studio, beside: false, router: router, model: model)
    #expect(router.root == .aide(laptop))
    #expect(router.landing(in: model) == .aide(laptop))
    #expect(model.aideSeatPicks.isEmpty)
    #expect(model.aide?.ref == studio)
    // Its row and a new chat still go to the seat the phone talks to.
    router.open(.aide(try #require(model.aide).ref))
    #expect(router.landing(in: model) == .aide(studio))
  }

  @Test func anOpenChatStaysOnItsMachineWhenTheChoiceChanges() throws {
    let model = model()
    let router = AppRouter(model: model)
    router.open(.aide(studio))
    // The choice is made elsewhere while the chat on Studio is open.
    model.engine.chooseAideSeat(laptop, link: link)
    #expect(model.aide?.ref == laptop)
    #expect(router.landing(in: model) == .aide(studio))
    router.settleAideSeat(in: model)
    #expect(router.root == .aide(studio))
    // With no root yet (the default landing), settling pins the seat shown.
    let fresh = AppRouter(model: model)
    fresh.settleAideSeat(in: model)
    model.engine.chooseAideSeat(nil, link: link)
    model.engine.chooseAideSeat(studio, link: link)
    #expect(fresh.landing(in: model) == .aide(laptop))
  }

  @Test func aSeatViewedBesideAThreadStaysBesideIt() throws {
    let model = model()
    let router = AppRouter(model: model)
    let chat = try #require(model.threads(in: studio).first)
    router.push(.chat(.thread(chat.ref)))
    CoordinatorDestination.view(laptop).open(from: studio, beside: true, router: router, model: model)
    #expect(router.main.path == [.chat(.thread(chat.ref))])
    #expect(router.openThreadCoordinator(in: model) == .aide(laptop))
    // Folding the thread away shows the same seat.
    router.main.path = []
    #expect(router.landing(in: model) == .aide(laptop))
  }

  @Test func aSeatViewedBesideAThreadDoesNotComeBackWhenItsMachineReturns() throws {
    let model = model()
    let router = AppRouter(model: model)
    let chat = try #require(model.threads(in: studio).first)
    router.push(.chat(.thread(chat.ref)))
    CoordinatorDestination.view(laptop).open(from: studio, beside: true, router: router, model: model)
    var row = try #require(model.aide)

    // Laptop drops: the column shows Studio, which answers.
    for index in row.members.indices where row.members[index].ref == laptop { row.members[index].machineOnline = false }
    model.aide = row
    model.aideSeats = [row] + model.aideSeats.dropFirst()
    router.settleAideSeat(in: model)
    #expect(router.openThreadCoordinator(in: model) == .aide(studio))

    // Laptop is back while the person is on Studio: the column stays there.
    for index in row.members.indices where row.members[index].ref == laptop { row.members[index].machineOnline = true }
    model.aide = row
    model.aideSeats = [row] + model.aideSeats.dropFirst()
    router.settleAideSeat(in: model)
    #expect(router.openThreadCoordinator(in: model) == .aide(studio))
  }

  @Test func aChosenMachineThatIsOfflineFallsBackAndComesBack() throws {
    let model = model(.onePercyAway)
    let router = AppRouter(model: model)
    model.engine.chooseAideSeat(laptop, link: link)
    let row = try #require(model.aide)
    #expect(row.ref == studio)
    // The choice is kept and shown while Persi answers from Studio.
    #expect(router.defaultCoordinator(for: row) == laptop)
    router.open(.aide(row.ref))
    #expect(router.landing(in: model) == .aide(studio))
    // Opening the offline seat itself lands on the one that answers.
    CoordinatorDestination.view(laptop).open(from: studio, beside: false, router: router, model: model)
    #expect(router.landing(in: model) == .aide(studio))
  }

  @Test func choosingAnOfflineMachineKeepsTheOpenChatWhenItIsBack() throws {
    let model = model(.onePercyAway)
    let router = AppRouter(model: model)
    router.open(.aide(studio))
    CoordinatorDestination.makeDefault(laptop).open(from: studio, beside: false, router: router, model: model)
    // The choice is saved; the chat on screen is the seat that answers.
    var row = try #require(model.aide)
    #expect(router.defaultCoordinator(for: row) == laptop)
    #expect(router.root == .aide(studio))

    // Laptop is back while the person is on Studio: the chat stays there.
    for index in row.members.indices where row.members[index].ref == laptop { row.members[index].machineOnline = true }
    model.aide = row
    model.aideSeats = [row] + model.aideSeats.dropFirst()
    router.settleAideSeat(in: model)
    #expect(router.landing(in: model) == .aide(studio))
  }

  @Test func aThreadOpenedOnItsOwnKeepsTheSeatBesideIt() throws {
    let model = model()
    let router = AppRouter(model: model)
    let chat = try #require(model.threads(in: studio).first)
    router.openExact(.thread(chat.ref))
    router.pinAideSeatBesideThread(in: model)
    #expect(router.openThreadCoordinator(in: model) == .aide(studio))

    // The row now leads with Laptop, as when a chosen machine is back: the
    // column beside the open thread stays on Studio.
    model.engine.chooseAideSeat(laptop, link: link)
    #expect(model.aide?.ref == laptop)
    router.settleAideSeat(in: model)
    #expect(router.chosenCoordinator == studio)
    #expect(router.openThreadCoordinator(in: model) == .aide(studio))
  }

  @Test func theSeatBesideAThreadIsForgottenWithTheThread() throws {
    let model = model()
    let router = AppRouter(model: model)
    let chat = try #require(model.threads(in: studio).first)
    router.openExact(.thread(chat.ref))
    router.pinAideSeatBesideThread(in: model)
    #expect(router.chosenCoordinator == studio)

    // The thread is gone (deleted or archived): nothing stays pinned.
    router.root = nil
    router.pinAideSeatBesideThread(in: model)
    #expect(router.chosenCoordinator == nil)

    // A project's thread opened after Persi's drops the pin too.
    router.openExact(.thread(chat.ref))
    router.pinAideSeatBesideThread(in: model)
    let project = try #require(model.projects.first)
    let other = try #require(model.threads(in: project.ref).first)
    router.openExact(.thread(other.ref))
    router.pinAideSeatBesideThread(in: model)
    #expect(router.chosenCoordinator == nil)
  }

  @Test func aMachineNotReachedYetOpensItsConnection() {
    var member = ProjectMember(ref: laptop, machineLabel: "Laptop", machineOnline: false)
    member.isUnreached = true
    #expect(OrchestratorSwitcher.detail(member, approvalCode: "ABC123", lead: OrchestratorSwitcher.persiLead) == "Waiting for approval · type ABC123 on Laptop")
    #expect(ProjectIconPicker.glyphs(personal: true).first == "concierge-bell")
    #expect(!ProjectIconPicker.glyphs(personal: false).contains("concierge-bell"))
  }

  @Test func aProjectsSwitcherStillOpensProjects() throws {
    let engine = FixtureEngine(scenario: .fleet)
    engine.latency = .zero
    let model = AppModel(engine: engine)
    let router = AppRouter(model: model)
    let project = try #require(model.projects.first { $0.members.count > 1 })
    let other = try #require(project.members.first { $0.ref != project.ref })
    CoordinatorDestination.makeDefault(other.ref).open(from: project.ref, beside: false, router: router, model: model)
    #expect(router.root == .project(other.ref))
    #expect(router.defaultCoordinator(for: project) == other.ref)
    #expect(model.aideSeatPicks.isEmpty)
  }
}
