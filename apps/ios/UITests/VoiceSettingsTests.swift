import XCTest

/// Phone voice settings (1690 AC-08): engine, consent, spend and the locked-phone switch, off by default.
@MainActor
final class VoiceSettingsTests: SWCUITestCase {
  func testVoiceSettingsShowEngineConsentSpendAndLockedSwitch() {
    launch(route: "settings")
    let engine = app.descendants(matching: .any).matching(identifier: "settings.voice.engine").firstMatch
    for _ in 0..<8 where !(engine.exists && engine.isHittable) { app.swipeUp() }
    waitFor(engine, "No voice engine row")
    XCTAssertTrue(engine.label.contains("Built-in"), "Engine is not Built-in by default: \(engine.label)")
    XCTAssertFalse(engine.isEnabled, "GPT-Live can be picked before the computer can run it")
    waitFor(element(containing: "Talk while locked arrive with"))
    waitFor(element(containing: "OpenAI, on your own OpenAI key"))
    waitFor(element(containing: "GPT-Live spend"))
    let toggle = app.descendants(matching: .any).matching(NSPredicate(format: "identifier == %@ OR label == %@", "settings.voice.locked", "Talk while locked")).firstMatch
    for _ in 0..<4 where !(toggle.exists && toggle.isHittable) { app.swipeUp() }
    waitFor(toggle, "No locked-phone switch")
    XCTAssertEqual(toggle.value as? String, "Off", "The locked-phone switch is on by default")
    toggle.tap()
    XCTAssertEqual(toggle.value as? String, "Off", "The locked-phone switch turns on before the computer can mint its key")
    attachScreenshot("Voice settings")
  }
}
