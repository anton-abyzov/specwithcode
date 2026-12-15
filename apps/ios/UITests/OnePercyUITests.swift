import XCTest

/// One Persi for linked machines (1448 AC-14), on the `one-percy` sample
/// data: Studio and Laptop hold linked seats, Desktop's assistant never joined.
@MainActor
final class OnePercyUITests: SWCUITestCase {
  private let offlineLine = "Laptop is offline: its chats appear when it is back"

  func testDrawerShowsOnePercyForLinkedMachines() throws {
    launch(fixture: "one-percy")
    waitForHome()
    openDrawer()

    let percy = app.buttons["drawer.percy.env-studio"]
    let own = app.buttons["drawer.percy.env-desktop"]
    waitFor(percy, "The drawer should list the linked Persi")
    waitFor(own, "The drawer should list the assistant that did not join")
    XCTAssertFalse(app.buttons["drawer.percy.env-laptop"].exists, "Laptop's seat should not be a row of its own")
    XCTAssertEqual(app.buttons.matching(NSPredicate(format: "identifier BEGINSWITH %@", "drawer.percy.env-")).count, 2)
    // The linked row names no machine; the other says where it is and that it did not join.
    XCTAssertFalse(percy.label.contains("Studio") || percy.label.contains("Laptop"), "The linked row should name no machine: \(percy.label)")
    XCTAssertTrue(own.label.contains("Persi on Desktop"), "Unexpected label: \(own.label)")
    XCTAssertTrue(own.label.contains("not joined"), "Unexpected label: \(own.label)")
    attachScreenshot("Drawer with one Persi")
  }

  func testPercysChatsComeFromEverySeatWithTheirMachine() throws {
    launch(fixture: "one-percy")
    waitForHome()
    tap(hittableButton("Topics"))
    waitFor(text(startingWith: "Topics"), "Persi's chat list did not open")

    // Chats from both seats, each naming its machine.
    let onStudio = button(startingWith: "Plan the week")
    let onLaptop = button(startingWith: "Book flights to Lisbon")
    waitFor(onStudio)
    waitFor(onLaptop)
    XCTAssertTrue(onStudio.label.contains("Studio") || (onStudio.value as? String)?.contains("Studio") == true, "The chat should name Studio: \(onStudio.label) / \(String(describing: onStudio.value))")
    XCTAssertTrue(onLaptop.label.contains("Laptop") || (onLaptop.value as? String)?.contains("Laptop") == true, "The chat should name Laptop: \(onLaptop.label) / \(String(describing: onLaptop.value))")
    XCTAssertFalse(button(startingWith: "Sort the old notes").exists, "Desktop's assistant did not join, so its chats stay out")
    XCTAssertFalse(element(containing: offlineLine).exists)
    waitFor(element(containing: "Persi is the same on each machine where you turned it on."))
    attachScreenshot("Persi chats with machine tags")

    // A chat opens on the machine that owns it.
    tap(onLaptop)
    waitForHittable(button("Thread actions"), "The chat did not open")
    waitFor(button("Book flights to Lisbon"))
    let machine = app.buttons["chat.machine"]
    waitFor(machine)
    XCTAssertTrue(machine.label.hasPrefix("Laptop,"), "Unexpected chat machine: \(machine.label)")
    attachScreenshot("Persi chat on Laptop")
  }

  func testAnOfflineSeatIsOneQuietLine() throws {
    launch(fixture: "one-percy-away")
    waitForHome()
    // The phone talks to Studio, which is online.
    XCTAssertTrue(button(startingWith: "Persi, Coordinator").label.contains("Studio"))
    tap(hittableButton("Topics"))
    waitFor(text(startingWith: "Topics"), "Persi's chat list did not open")
    waitFor(element(containing: offlineLine), "The list should say Laptop is offline")
    waitFor(button(startingWith: "Plan the week"))
    XCTAssertFalse(button(startingWith: "Book flights to Lisbon").exists, "Laptop's chats wait for Laptop")
    attachScreenshot("Persi chats with Laptop offline")
  }
}

extension OnePercyUITests {
  func testContinueMainPersiOnLaptop() throws {
    launch(fixture: "one-percy")
    waitForHome()
    let unsent = "What should we book next?"
    tap(composer)
    composer.typeText(unsent)
    tap(app.buttons["chat.show-menu"])
    tap(hittableButton("Continue on another machine…"))
    let laptop = app.buttons["personal.machine.env-laptop"]
    waitForHittable(laptop)
    XCTAssertFalse(app.buttons["personal.machine.env-desktop"].exists)
    tap(laptop)
    waitFor(text(startingWith: "Replies may contain private information."))
    waitForHittable(app.buttons["personal.confirm"])
    attachScreenshot("Main Persi confirmation on Laptop")
    tap(app.buttons["personal.confirm"])
    waitForHittable(hittableButton("Thread actions"))
    waitFor(button("Morning plans"))
    XCTAssertTrue(app.buttons["chat.machine"].label.hasPrefix("Laptop,"))
    XCTAssertEqual(composer.value as? String, unsent)
    attachScreenshot("Laptop topic with editable draft")
  }

  func testContinuePersonalTopicOnStudio() throws {
    launch(fixture: "one-percy")
    waitForHome()
    tap(hittableButton("Topics"))
    tap(button(startingWith: "Book flights to Lisbon"))
    tap(hittableButton("Thread actions"))
    waitFor(button("Continue on another machine…"))
    XCTAssertFalse(app.buttons["thread.handoff"].exists)
    tap(hittableButton("Continue on another machine…"))
    tap(app.buttons["personal.machine.env-studio"])
    waitForHittable(app.buttons["personal.confirm"])
    attachScreenshot("Personal topic confirmation on Studio")
    tap(app.buttons["personal.confirm"])
    let badge = app.buttons.matching(NSPredicate(format: "identifier == %@ AND label BEGINSWITH %@", "chat.machine", "Studio,")).firstMatch
    waitForHittable(badge, "The continued topic should open on Studio")
    attachScreenshot("Studio topic after copy")
    tap(badge)
    waitFor(button("Continue on another machine…"))
    waitFor(button("Machine details"))
  }

  func testOfflineDestinationCannotContinue() throws {
    launch(fixture: "one-percy-away")
    waitForHome()
    tap(app.buttons["chat.show-menu"])
    tap(hittableButton("Continue on another machine…"))
    let laptop = app.buttons["personal.machine.env-laptop"]
    waitFor(laptop)
    XCTAssertFalse(laptop.isEnabled)
    XCTAssertFalse(app.buttons["personal.confirm"].exists)
    waitFor(text(startingWith: "Reconnect Laptop"))
    attachScreenshot("Offline machine recovery")
  }
}
