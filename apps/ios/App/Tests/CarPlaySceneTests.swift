import CarPlay
import SWCFeatures
import SWCSync
import SWCVoice
import SWCWatchCore
import UIKit
import XCTest
@testable import SpecWithCode

/// The CarPlay scene's app side without a car (1690 AC-06, AC-07): the scene
/// is declared and routed to its delegate, and the delegate reads the phone's
/// state into the planner's input. The templates themselves are covered by
/// CarPlayTemplatePlannerTests in `make test-core`.
nonisolated final class CarPlaySceneTests: XCTestCase {
  func testTheCarPlaySceneIsDeclaredWithItsDelegate() throws {
    let manifest = try XCTUnwrap(Bundle.main.object(forInfoDictionaryKey: "UIApplicationSceneManifest") as? [String: Any])
    let configurations = try XCTUnwrap(manifest["UISceneConfigurations"] as? [String: Any])
    let carPlay = try XCTUnwrap((configurations["CPTemplateApplicationSceneSessionRoleApplication"] as? [[String: Any]])?.first)
    XCTAssertEqual(carPlay["UISceneClassName"] as? String, "CPTemplateApplicationScene")
    let delegate = try XCTUnwrap(carPlay["UISceneDelegateClassName"] as? String)
    if #available(iOS 26.4, *) {
      XCTAssertTrue(NSClassFromString(delegate) === CarPlaySceneDelegate.self, "\(delegate) does not name CarPlaySceneDelegate")
    }
  }

  func testVoiceTurnsMayRunInTheBackground() throws {
    let modes = try XCTUnwrap(Bundle.main.object(forInfoDictionaryKey: "UIBackgroundModes") as? [String])
    XCTAssertTrue(modes.contains("audio"))
  }

  @MainActor func testTheDelegateReadsPercyAndTheTurn() async throws {
    guard #available(iOS 26.4, *) else { throw XCTSkip("CarPlay voice needs iOS 26.4") }
    let engine = FixtureEngine(scenario: .default)
    engine.latency = .zero
    let model = AppModel(engine: engine, defaults: UserDefaults(suiteName: "carplay-\(UUID().uuidString)")!)
    for _ in 0..<200 where model.isLoading { try? await Task.sleep(for: .milliseconds(5)) }
    let talk = VoiceTalk()
    let input = CarPlaySceneDelegate.input(talk: talk, model: model)
    XCTAssertTrue(input.percyReady)
    XCTAssertFalse(input.turnRunning)
    XCTAssertEqual(input.phase, .ready)
    XCTAssertFalse(CarPlaySceneDelegate.input(talk: talk, model: nil).percyReady)
    let plan = CarPlayTemplatePlanner.plan(input)
    XCTAssertEqual(plan.depth, 1)
  }

  @MainActor func testAColdLaunchHoldsTheEngineForTheCar() {
    let holds = EngineHolds()
    var told: [Bool] = []
    holds.setActive = { told.append($0) }
    holds.hold("carplay")
    XCTAssertEqual(told, [true])
    holds.release("carplay")
    XCTAssertEqual(told, [true, false])
  }

  @MainActor func testConnectingShowsTalkAndHoldsTheEngineUntilDisconnect() async throws {
    guard #available(iOS 26.4, *) else { throw XCTSkip("CarPlay voice needs iOS 26.4") }
    let model = await loadedModel()
    let car = RecordingCar()
    let delegate = CarPlaySceneDelegate()
    let holds = EngineHolds()
    var told: [Bool] = []
    holds.setActive = { told.append($0) }
    delegate.holds = holds
    delegate.voiceTalk = VoiceTalk()
    delegate.voiceTalk.isLocked = { false }
    delegate.model = { model }

    delegate.connect(car)
    XCTAssertEqual(told, [true], "Connecting does not hold the engine")
    XCTAssertEqual(car.log, ["root CPListTemplate"])
    let root = try XCTUnwrap(car.roots.last as? CPListTemplate)
    let items = root.sections.flatMap(\.items).compactMap { $0 as? CPListItem }
    XCTAssertEqual(items.first?.text, CarPlayTemplatePlanner.talkText)
    XCTAssertNotNil(items.first?.handler, "The Talk row has no handler")

    delegate.disconnect()
    XCTAssertEqual(told, [true, false], "Disconnecting does not release the engine")
    XCTAssertNil(delegate.templates)
  }

  @MainActor func testLockedCarCannotWakeFullSession() async throws {
    guard #available(iOS 26.4, *) else { throw XCTSkip("CarPlay voice needs iOS 26.4") }
    let delegate = CarPlaySceneDelegate()
    let model = await loadedModel()
    delegate.model = { model }
    delegate.voiceTalk = VoiceTalk()
    delegate.voiceTalk.isLocked = { true }
    delegate.holds = EngineHolds()
    delegate.holds.setActive = { active in
      XCTAssertFalse(active)
      model.engine.setActive(active)
    }
    let car = RecordingCar()
    delegate.connect(car)
    let talk = try XCTUnwrap(delegate.templates?.rootList?.sections.first?.items.first as? CPListItem)
    talk.handler?(talk) {}
    XCTAssertFalse(delegate.holds.isActive)
    delegate.disconnect()
  }

  @MainActor func testIdleCarReleasesItsHoldWithoutDisconnecting() async throws {
    guard #available(iOS 26.4, *) else { throw XCTSkip("CarPlay voice needs iOS 26.4") }
    let delegate = CarPlaySceneDelegate()
    let model = await loadedModel()
    delegate.model = { model }
    delegate.voiceTalk = VoiceTalk()
    delegate.voiceTalk.isLocked = { false }
    delegate.holds = EngineHolds()
    delegate.idleLimit = .milliseconds(10)
    let car = RecordingCar()
    delegate.connect(car)
    XCTAssertTrue(delegate.holds.isActive)
    for _ in 0..<100 where delegate.holds.isActive { try await Task.sleep(for: .milliseconds(5)) }
    XCTAssertFalse(delegate.holds.isActive)
    let talk = try XCTUnwrap(delegate.templates?.rootList?.sections.first?.items.first as? CPListItem)
    talk.handler?(talk) {}
    XCTAssertTrue(delegate.holds.isActive, "Talk must wake the engine before opening voice")
    // Disconnect before the queued turn can touch a real audio session.
    delegate.disconnect()
    XCTAssertFalse(delegate.holds.isActive)
  }

  @MainActor func testTheAdapterPresentsUpdatesAndDismissesTheVoiceTemplate() throws {
    guard #available(iOS 26.4, *) else { throw XCTSkip("CarPlay voice needs iOS 26.4") }
    let car = RecordingCar()
    var talks = 0
    let templates = CarPlayTemplates(interface: car) { talks += 1 }
    let idle = CarPlayTemplatePlanner.plan(CarPlayVoiceInput(phase: .ready, turnRunning: false, percyReady: true, offline: false))
    let listening = CarPlayTemplatePlanner.plan(CarPlayVoiceInput(phase: .listening, turnRunning: true, percyReady: true, offline: false))
    templates.apply(CarPlayTemplatePlanner.changes(from: nil, to: idle))
    let talk = try XCTUnwrap(templates.rootList?.sections.first?.items.first as? CPListItem)
    let tapped = expectation(description: "handler completes")
    talk.handler?(talk) { tapped.fulfill() }
    wait(for: [tapped], timeout: 1)
    XCTAssertEqual(talks, 1)

    templates.apply(CarPlayTemplatePlanner.changes(from: idle, to: listening))
    XCTAssertEqual(car.log, ["root CPListTemplate", "present CPVoiceControlTemplate"])
    XCTAssertNotNil(templates.voice)
    templates.apply(CarPlayTemplatePlanner.changes(from: listening, to: idle))
    XCTAssertEqual(car.log.last, "dismiss")
    XCTAssertNil(templates.voice)
  }

  @MainActor private func loadedModel() async -> AppModel {
    let engine = FixtureEngine(scenario: .default)
    engine.latency = .zero
    let model = AppModel(engine: engine, defaults: UserDefaults(suiteName: "carplay-\(UUID().uuidString)")!)
    for _ in 0..<200 where model.isLoading { try? await Task.sleep(for: .milliseconds(5)) }
    return model
  }
}

/// Records what the adapter would show in a car.
@available(iOS 26.4, *)
@MainActor
private final class RecordingCar: CarPlayInterface {
  var log: [String] = []
  var roots: [CPTemplate] = []
  func setRoot(_ template: CPTemplate) { roots.append(template); log.append("root \(type(of: template))") }
  func present(_ template: CPTemplate) { log.append("present \(type(of: template))") }
  func dismissTop() { log.append("dismiss") }
}
