import XCTest

/// Persi's mark and the machine switcher of a linked Persi (1885), on the
/// `one-percy` sample data: Studio and Laptop hold linked seats.
@MainActor
final class PersiSwitcherUITests: SWCUITestCase {
  /// A screenshot attached to the run and, when SWC_SHOTS_DIR is set for the
  /// runner, written there as evidence.
  private func saveShot(_ name: String) {
    attachScreenshot(name)
    guard let dir = ProcessInfo.processInfo.environment["SWC_SHOTS_DIR"] else { return }
    try? XCUIScreen.main.screenshot().pngRepresentation.write(to: URL(fileURLWithPath: dir).appendingPathComponent("\(name).png"))
  }

  func testALinkedPersiChoosesItsMachine() throws {
    launch(fixture: "one-percy")
    waitForHome()
    let control = app.buttons["chat.coordinator"]
    waitFor(control)
    XCTAssertTrue(control.label.contains("Studio"), "Persi should start on Studio: \(control.label)")
    saveShot("persi-chat-title")

    openDrawer()
    waitFor(app.buttons["drawer.percy.env-studio"], "The drawer should list the linked Persi")
    saveShot("persi-drawer")
    tap(app.buttons["drawer.percy.env-studio"])

    tap(control)
    let laptop = app.buttons["coordinator.view.env-laptop"]
    let menu = app.buttons["coordinator.default"]
    XCTAssertTrue(waitUntil {
      if laptop.exists && menu.exists && menu.isHittable { return true }
      self.app.swipeUp()
      return false
    }, "Persi's sheet should list its machines and the default menu")
    XCTAssertTrue(laptop.label.hasPrefix("Open Persi on Laptop"), "Unexpected row: \(laptop.label)")
    XCTAssertEqual(menu.label, "New chats start on")
    XCTAssertTrue((menu.value as? String)?.hasPrefix("Automatic") == true, "Unexpected default: \(String(describing: menu.value))")
    waitFor(element(containing: "Persi is the same on each machine."))
    saveShot("persi-machine-switcher")

    tap(menu)
    saveShot("persi-machine-menu")
    tap(hittableButton("Laptop"))
    waitForGone(menu, "Choosing a machine should close the sheet")
    XCTAssertTrue(waitUntil { control.label.contains("Laptop") }, "Persi should open on Laptop: \(control.label)")

    // Its row now opens Laptop's seat, and the sheet shows the choice.
    openDrawer()
    waitFor(app.buttons["drawer.percy.env-laptop"], "The linked row should lead with Laptop")
    tap(app.buttons["drawer.percy.env-laptop"])
    XCTAssertTrue(control.label.contains("Laptop"), "The row should open on Laptop: \(control.label)")
    tap(control)
    XCTAssertTrue(waitUntil {
      if menu.exists && menu.isHittable { return true }
      self.app.swipeUp()
      return false
    })
    XCTAssertEqual(menu.value as? String, "Laptop")
    saveShot("persi-machine-chosen")
  }

  func testAnAssistantThatDidNotJoinHasNoSwitcher() throws {
    launch(fixture: "one-percy", appearance: "dark")
    waitForHome()
    openDrawer()
    saveShot("persi-drawer-dark")
    tap(app.buttons["drawer.percy.env-desktop"])
    tap(app.buttons["chat.coordinator"])
    waitFor(app.navigationBars["Coordinator"])
    app.swipeUp()
    XCTAssertFalse(app.buttons["coordinator.default"].exists, "One machine: nothing to choose")
    XCTAssertFalse(app.buttons["coordinator.view.env-studio"].exists)
  }
}
