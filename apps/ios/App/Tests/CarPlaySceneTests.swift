import SWCFeatures
import SWCSync
import SWCVoice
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

  func testTheShippedEntitlementsLeaveCarPlayOut() throws {
    // Opt-in until Apple grants it: only Config/CarPlay.entitlements carries the key.
    let signed = Bundle.main.object(forInfoDictionaryKey: "SWCCodeSignEntitlements") as? String ?? ""
    XCTAssertFalse(signed.contains("CarPlay"))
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
}
