import Foundation
import Testing
import SWCWatchCore
@testable import SWCVoice

/// CarPlay without a car (1690 AC-05, AC-07): every template rule and every
/// transition of the CarPlay scene, on a Mac.
@Suite struct CarPlayTemplatePlannerTests {
  typealias P = CarPlayTemplatePlanner

  func list(_ plan: CarPlayPlan) -> CarPlayList {
    guard case let .list(list) = plan.root else { Issue.record("root is not a list"); return CarPlayList(title: "", items: []) }
    return list
  }

  @Test func theMainTemplateIsATalkAction() {
    let plan = P.plan(CarPlayVoiceInput())
    #expect(plan.root.kind == "CPListTemplate")
    #expect(list(plan).items.first?.action == .talk)
    #expect(list(plan).items.first?.text == P.talkText)
    #expect(plan.presented == nil)
  }

  @Test(arguments: [SessionPhase.listening, .heard, .thinking, .talking])
  func aRunningTurnShowsTheVoiceControlTemplate(phase: SessionPhase) {
    let plan = P.plan(CarPlayVoiceInput(phase: phase, turnRunning: true))
    guard case let .voiceControl(control)? = plan.presented else { Issue.record("no voice control for \(phase)"); return }
    #expect(control.active == P.voiceStateId(phase))
    #expect(Set(control.states.map(\.id)) == ["listening", "thinking", "talking"])
  }

  @Test func listeningShowsTheListeningState() {
    let plan = P.plan(CarPlayVoiceInput(phase: .listening, turnRunning: true))
    #expect(plan.presented == .voiceControl(CarPlayVoiceControl(states: P.voiceStates, active: "listening")))
  }

  @Test(arguments: SessionPhaseCases.all)
  func templatesAreNeverMoreThanThreeDeep(phase: SessionPhase) {
    for running in [false, true] {
      for ready in [false, true] {
        for offline in [false, true] {
          let plan = P.plan(CarPlayVoiceInput(phase: phase, turnRunning: running, percyReady: ready, offline: offline))
          #expect(plan.depth <= P.maxDepth)
        }
      }
    }
  }

  @Test(arguments: SessionPhaseCases.all)
  func noTemplateEverOffersApproveOrShowsAnAnswer(phase: SessionPhase) {
    let plan = P.plan(CarPlayVoiceInput(phase: phase, turnRunning: true, offline: true))
    let json = P.json(plan).lowercased()
    #expect(!json.contains("approve"))
    #expect(!json.contains("decline"))
    // Only Talk acts; every other row informs.
    #expect(list(plan).items.compactMap(\.action) == [.talk])
    // Fixed words only: no reply text reaches the car's screen.
    let known = Set([P.talkText, P.needsYouText, P.offlineText, P.setUpText])
    #expect(list(plan).items.allSatisfy { known.contains($0.text) && $0.detail == nil })
  }

  @Test func aCardIsSpokenAsNeedsYouOnThePhone() {
    let plan = P.plan(CarPlayVoiceInput(phase: .needsYou, turnRunning: true))
    #expect(plan.presented == nil)
    #expect(list(plan).items.map(\.text) == [P.talkText, P.needsYouText])
    #expect(list(plan).items[1].action == nil)
  }

  @Test func offlineIsShownBesideTalk() {
    #expect(list(P.plan(CarPlayVoiceInput(offline: true))).items.map(\.id) == ["talk", "offline"])
  }

  @Test func withoutPercyThereIsNothingToTalkTo() {
    let plan = P.plan(CarPlayVoiceInput(phase: .listening, turnRunning: true, percyReady: false))
    #expect(list(plan).items.map(\.text) == [P.setUpText])
    #expect(list(plan).items.allSatisfy { $0.action == nil })
    #expect(plan.presented == nil)
  }

  @Test func aNewSceneSetsTheRoot() {
    let plan = P.plan(CarPlayVoiceInput())
    #expect(P.changes(from: nil, to: plan) == [.setRoot(plan.root)])
  }

  @Test func aTurnPresentsSwitchesAndDismissesTheVoiceControl() {
    let idle = P.plan(CarPlayVoiceInput())
    let listening = P.plan(CarPlayVoiceInput(phase: .listening, turnRunning: true))
    let thinking = P.plan(CarPlayVoiceInput(phase: .thinking, turnRunning: true))
    let talking = P.plan(CarPlayVoiceInput(phase: .talking, turnRunning: true))
    let done = P.plan(CarPlayVoiceInput(phase: .ready, turnRunning: false))
    #expect(P.changes(from: idle, to: listening) == [.presentVoiceControl(CarPlayVoiceControl(states: P.voiceStates, active: "listening"))])
    #expect(P.changes(from: listening, to: thinking) == [.activateVoiceState("thinking")])
    #expect(P.changes(from: thinking, to: talking) == [.activateVoiceState("talking")])
    #expect(P.changes(from: talking, to: done) == [.dismissVoiceControl])
    #expect(P.changes(from: done, to: done).isEmpty)
  }

  @Test func aCardDuringATurnDismissesTheVoiceControlAndUpdatesTheRoot() {
    let thinking = P.plan(CarPlayVoiceInput(phase: .thinking, turnRunning: true))
    let card = P.plan(CarPlayVoiceInput(phase: .needsYou, turnRunning: true))
    let changes = P.changes(from: thinking, to: card)
    #expect(changes.contains(.dismissVoiceControl))
    #expect(changes.contains { if case .updateRoot = $0 { true } else { false } })
  }

  @Test func theTreeDumpsAsStableJSON() throws {
    let plan = P.plan(CarPlayVoiceInput(phase: .listening, turnRunning: true))
    let json = P.json(plan)
    let decoded = try JSONDecoder().decode(CarPlayPlan.self, from: Data(json.utf8))
    #expect(decoded == plan)
    #expect(P.json(plan) == json)
  }
}

enum SessionPhaseCases {
  static let all: [SessionPhase] = [.ready, .listening, .heard, .thinking, .talking, .needsYou]
}
