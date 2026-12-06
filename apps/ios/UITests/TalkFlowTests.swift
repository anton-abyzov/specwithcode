import XCTest

/// The Talk button starts a voice turn with Percy (1690 AC-01); the
/// `specwithcode://talk` link is covered by VoiceTalkTests. Sample data hears "What needs me?" and speaks silently,
/// so the turn runs on a simulator without a microphone.
@MainActor
final class TalkFlowTests: SWCUITestCase {
  /// The first Percy row's Talk button that is on screen (sample data may list more than one Percy).
  private var talk: XCUIElement {
    let all = app.buttons.matching(identifier: "drawer.percy.talk")
    return all.allElementsBoundByIndex.first(where: \.isHittable) ?? all.firstMatch
  }

  private func waitForValue(_ element: XCUIElement, in values: Set<String>, timeout: TimeInterval = 15) -> String? {
    var seen: String?
    _ = waitUntil(timeout: timeout) {
      let value = element.value as? String ?? ""
      if values.contains(value) { seen = value; return true }
      return false
    }
    return seen
  }

  func testTheTalkButtonRunsATurnWithPercy() {
    launch()
    waitForHome()
    openDrawer()
    XCTAssertTrue(waitUntil { self.talk.isHittable }, "The Persi row has no Talk button")
    attachScreenshot("Talk button")
    let button = talk
    button.tap()
    XCTAssertNotNil(waitForValue(button, in: ["Listening", "Thinking", "Talking"]), "The turn never started")
    attachScreenshot("Talk turn running")
    XCTAssertNotNil(waitForValue(button, in: [""], timeout: 30), "The turn never ended")
  }
}
