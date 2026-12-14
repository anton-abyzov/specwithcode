import SwiftUI
import XCTest
@testable import SpecWithCode

/// The voice hold (1690 T-02): the engine stays up in the background while a
/// voice turn, the CarPlay scene or the watch holds it.
nonisolated final class EngineHoldsTests: XCTestCase {
  @MainActor func make() -> (EngineHolds, () -> [Bool]) {
    let holds = EngineHolds()
    var told: [Bool] = []
    holds.setActive = { told.append($0) }
    return (holds, { told })
  }

  @MainActor func testScenePhasesAloneBehaveAsBefore() {
    let (holds, told) = make()
    holds.scene(.active)
    holds.scene(.inactive)
    holds.scene(.background)
    holds.scene(.active)
    XCTAssertEqual(told(), [true, false, true])
  }

  @MainActor func testAVoiceHoldKeepsTheEngineUpInTheBackground() {
    let (holds, told) = make()
    holds.scene(.active)
    holds.hold("voice")
    holds.scene(.background)
    XCTAssertTrue(holds.isActive)
    XCTAssertEqual(told(), [true])
    holds.release("voice")
    XCTAssertEqual(told(), [true, false])
  }

  @MainActor func testALockedColdLaunchParksUntilAHoldOrTheForeground() {
    // 1702 T-08: started locked, the full session stays closed.
    let (holds, told) = make()
    holds.park()
    XCTAssertEqual(told(), [false])
    holds.scene(.active)
    XCTAssertEqual(told(), [false, true])
    holds.park()
    XCTAssertEqual(told(), [false, true], "Never parks a running foreground")
  }

  @MainActor func testAColdLaunchWithNoWindowConnectsForTheHold() {
    // CarPlay or Siri start the process with no phone window in front.
    let (holds, told) = make()
    holds.hold("carplay")
    XCTAssertEqual(told(), [true])
    holds.release("carplay")
    XCTAssertEqual(told(), [true, false])
  }

  @MainActor func testTheEngineClosesOnlyWhenTheLastHoldGoes() {
    let (holds, told) = make()
    holds.hold("voice")
    holds.hold("watch")
    holds.release("voice")
    XCTAssertEqual(told(), [true])
    holds.release("watch")
    XCTAssertEqual(told(), [true, false])
  }

  @MainActor func testReleasingInTheForegroundKeepsTheEngineUp() {
    let (holds, told) = make()
    holds.scene(.active)
    holds.hold("voice")
    holds.release("voice")
    XCTAssertEqual(told(), [true])
  }

  @MainActor func testAnUnknownReleaseChangesNothing() {
    let (holds, told) = make()
    holds.scene(.background)
    holds.release("never-held")
    XCTAssertEqual(told(), [false])
  }

  /// 1795 AC-04: the watch's holds need the full session's logins, so they
  /// go the moment the iPhone starts locking and are not taken again.
  @MainActor func testUnlockedHoldsGoWhenTheIPhoneStartsLocking() {
    let (holds, told) = make()
    holds.scene(.background)
    XCTAssertTrue(holds.holdUnlocked("watch", locked: false))
    XCTAssertTrue(holds.holdUnlocked("watch-live", locked: false))
    holds.hold("voice")
    holds.protectedData(going: true)
    XCTAssertEqual(holds.holds, ["voice"], "A voice turn's hold stays")
    holds.release("voice")
    XCTAssertEqual(told(), [false, true, false])
    XCTAssertFalse(holds.holdUnlocked("watch", locked: false), "Not taken again while locking")
    XCTAssertFalse(holds.isActive)
    holds.protectedData(going: false)
    XCTAssertTrue(holds.holdUnlocked("watch", locked: false), "Unlocked again")
  }

  @MainActor func testAnUnlockedHoldIsRefusedAndLetGoWhileLocked() {
    let (holds, _) = make()
    holds.scene(.background)
    XCTAssertTrue(holds.holdUnlocked("watch-live", locked: false))
    XCTAssertFalse(holds.holdUnlocked("watch-live", locked: true))
    XCTAssertTrue(holds.holds.isEmpty)
  }
}
