import Foundation
import Testing
@testable import SWCSync
import SWCWire

/// Which machine a linked Persi talks to (1885): a choice made on the phone
/// leads, and automatic keeps its seat when another machine answers later.
/// Studio has the lower environment id, as the machine that used to take
/// Persi over seconds after launch.
@Suite struct AideSeatChoiceTests {
  let data = OnePercyTests()
  var studio: ProjectRef { data.studio }
  var laptop: ProjectRef { data.laptop }
  let link = OnePercyTests.link

  /// One publish: the rows, and the choice with the talk seat remembered, as the engine keeps it.
  private func publish(_ choice: inout AideLink.Choice, offline: Set<String> = [], settling: Set<String> = [], runner: ProjectRef? = nil) throws -> ProjectRef? {
    let output = ShellSummaries.build(try data.fleet(runner: runner, offline: offline, settling: settling), aideChoice: choice)
    choice.last.merge(output.aideTalk) { _, talk in talk }
    return output.aide?.ref
  }

  @Test func aMachineThatAnswersLaterNeverTakesPersi() throws {
    // Laptop answered, Studio's first attempt ran out, then Studio came up.
    var choice = AideLink.Choice()
    #expect(try publish(&choice, offline: [studio.environmentId]) == laptop)
    #expect(choice.last[link] == laptop)
    #expect(try publish(&choice) == laptop)
    // The other way round: Studio first, Laptop late.
    var other = AideLink.Choice()
    #expect(try publish(&other, offline: [laptop.environmentId]) == studio)
    #expect(try publish(&other) == studio)
  }

  @Test func theFirstPickIsTheSameWhicheverMachineAnswersFirst() throws {
    // While the other machine is still on its first attempt it counts, so
    // both arrival orders land on the same seat and nothing moves after.
    for first in [studio, laptop] {
      var choice = AideLink.Choice()
      let second = first == studio ? laptop : studio
      #expect(try publish(&choice, settling: [studio.environmentId, laptop.environmentId]) == studio)
      #expect(try publish(&choice, settling: [second.environmentId]) == studio)
      #expect(try publish(&choice) == studio)
      #expect(choice.last[link] == studio)
    }
    // Nothing is remembered until the seat is online.
    var waiting = AideLink.Choice()
    _ = try publish(&waiting, settling: [studio.environmentId])
    #expect(waiting.last.isEmpty)
  }

  @Test func theLastSeatIsKeptOnTheNextLaunch() throws {
    // Saved from the last run; this time Studio answers first.
    var choice = AideLink.Choice(last: [link: laptop])
    #expect(try publish(&choice, settling: [laptop.environmentId]) == laptop)
    #expect(try publish(&choice) == laptop)
    // Even the machine that runs the routines does not take it back.
    #expect(try publish(&choice, runner: studio) == laptop)
  }

  @Test func automaticMovesOnlyWhenItsMachineIsGone() throws {
    var choice = AideLink.Choice(last: [link: laptop])
    #expect(try publish(&choice, offline: [laptop.environmentId]) == studio)
    #expect(choice.last[link] == studio)
    // Laptop is back: Persi stays where it went.
    #expect(try publish(&choice) == studio)
  }

  @Test func automaticLeavesASeatThatCannotTakeSends() throws {
    var machines = try data.fleet()
    machines[1].canOperate = false
    let output = ShellSummaries.build(machines, aideChoice: AideLink.Choice(last: [link: laptop]))
    #expect(output.aide?.ref == studio)
  }

  @Test func theChosenMachineLeadsWhileItIsReached() throws {
    var choice = AideLink.Choice(picks: [link: laptop], last: [link: studio])
    #expect(try publish(&choice, runner: studio) == laptop)
    // Still connecting counts as reached: no flash of another machine at launch.
    #expect(try publish(&choice, settling: [laptop.environmentId]) == laptop)
    // Offline: automatic answers, and the choice is kept for when it is back.
    #expect(try publish(&choice, offline: [laptop.environmentId]) == studio)
    #expect(choice.picks[link] == laptop)
    #expect(try publish(&choice) == laptop)
  }

  @Test func aChoiceThatIsNoLongerASeatIsIgnored() throws {
    var choice = AideLink.Choice(picks: [link: ProjectRef(environmentId: "env-gone", projectId: "percy")])
    #expect(try publish(&choice, runner: studio) == studio)
    // Another link's choice says nothing here.
    var foreign = AideLink.Choice(picks: ["other-link": laptop])
    #expect(try publish(&foreign, runner: studio) == studio)
  }

  @Test func theRowNamesTheChosenSeatAsTheOneThePhoneTalksTo() throws {
    let output = ShellSummaries.build(try data.fleet(runner: studio), aideChoice: AideLink.Choice(picks: [link: laptop]))
    let row = try #require(output.aide)
    #expect(row.machineLabel == "Laptop")
    #expect(row.members.map(\.ref) == [laptop, studio])
    #expect(row.members.map(\.isCoordinator) == [true, false])
    // Every seat still lists every chat.
    #expect(output.threadsByProject[studio] == output.threadsByProject[laptop])
  }

  @Test func theStoreKeepsBothAcrossLaunches() throws {
    let suite = "aide-seat-store-\(UUID().uuidString)"
    let defaults = try #require(UserDefaults(suiteName: suite))
    defer { defaults.removePersistentDomain(forName: suite) }
    var store = AideSeatStore(defaults: defaults)
    #expect(store.choice == AideLink.Choice())
    store.save(AideLink.Choice(picks: [link: laptop], last: [link: studio]))
    #expect(AideSeatStore(defaults: defaults).choice == AideLink.Choice(picks: [link: laptop], last: [link: studio]))
    store.save(AideLink.Choice(last: [link: studio]))
    #expect(AideSeatStore(defaults: defaults).choice.picks.isEmpty)
    // With no defaults it lasts as long as the store.
    var memory = AideSeatStore(defaults: nil)
    memory.save(AideLink.Choice(picks: [link: laptop]))
    #expect(memory.choice.picks[link] == laptop)
  }
}
