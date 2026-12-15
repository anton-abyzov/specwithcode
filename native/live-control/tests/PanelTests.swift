import AppKit

@main
struct PanelTests {
  static let target = LiveTarget(id: "123456ABCDEF", name: "Zoom In", role: "AXButton",
                                 frame: CGRect(x: 240, y: 160, width: 44, height: 26), canPress: true)

  @MainActor
  static func main() throws {
    testSession()
    testGesture()
    testDisabledButton()
    testLayout()
    testLock()
    testConnection()
    if let flag = CommandLine.arguments.firstIndex(of: "--render") {
      try render(path: CommandLine.arguments[flag + 1], dark: CommandLine.arguments.contains("--dark"))
    }
    print("Live panel passed: cancellation, expiry, reply/press replay, gestures, displays, lock, parent EOF")
  }

  @MainActor
  static func testDisabledButton() {
    NSApplication.shared.setActivationPolicy(.prohibited)
    let button = LocalButton(frame: CGRect(x: 0, y: 0, width: 80, height: 28))
    let down = NSEvent.mouseEvent(with: .leftMouseDown, location: CGPoint(x: 20, y: 10),
      modifierFlags: [], timestamp: ProcessInfo.processInfo.systemUptime, windowNumber: 0,
      context: nil, eventNumber: 1, clickCount: 1, pressure: 1)!
    var refusals = 0
    button.clicked = { preconditionFailure("An in-memory event cannot approve") }
    button.rejected = { refusals += 1 }
    button.isEnabled = false
    button.mouseDown(with: down)
    precondition(refusals == 0, "Disabled buttons must preserve instructions")
    button.isEnabled = true
    button.mouseDown(with: down)
    precondition(refusals == 1)
    button.stopOnDown = { true }
    button.mouseDown(with: down)
    precondition(refusals == 1)
  }

  static func testSession() {
    var cycle = LiveCycle()
    cycle.begin(.listening, now: 0)
    let voice = cycle.revision
    precondition(cycle.beganAudio(voice, now: 1))
    precondition(cycle.current(voice, now: 15.99))
    precondition(!cycle.current(voice, now: 16)) // Expiry can precede the timer's reset.
    cycle.reset()
    precondition(!cycle.current(voice, now: 1))
    cycle.begin(.searching, now: 2)
    let model = cycle.revision
    precondition(!cycle.current(voice, now: 3))
    precondition(cycle.current(model, now: 31))
    precondition(!cycle.current(model, now: 32))
    precondition(cycle.consumePress(now: 2) == nil)
    let reply = "PICK " + target.id
    cycle.begin(.preview, now: 1, choices: [target])
    precondition(!cycle.current(model, now: 3))
    precondition(cycle.answer(reply, now: 2) == nil) // Preview alone authorizes nothing.
    cycle.begin(.preview, now: 1, choices: [target])
    precondition(!cycle.copied(now: 121))
    cycle.begin(.preview, now: 1, choices: [target])
    precondition(cycle.copied(now: 118))
    precondition(cycle.answer(reply, now: 121) == nil) // Copy cannot extend expiry.
    for unexpected in ["PICK bogus", "PICK 123456ABCDEF and click", "", "NONE"] {
      cycle.begin(.preview, now: 1, choices: [target])
      precondition(cycle.copied(now: 2))
      precondition(cycle.answer(unexpected, now: 3) == nil)
      precondition(cycle.answer(reply, now: 4) == nil)
    }
    cycle.begin(.preview, now: 1, choices: [target])
    precondition(cycle.copied(now: 2))
    cycle.reset() // switched windows, cancelled, or stopped
    precondition(cycle.answer(reply, now: 3) == nil)
    cycle.begin(.preview, now: 1, choices: [target])
    precondition(cycle.copied(now: 2))
    precondition(cycle.answer(reply, now: 85) == target)
    precondition(cycle.answer(reply, now: 86) == nil)
    precondition(cycle.consumePress(now: 87) == nil) // Code is not approval.
    cycle.mark(target, now: 100)
    precondition(cycle.consumePress(now: 115) == nil)
    cycle.mark(target, now: 120)
    cycle.reset()
    precondition(cycle.consumePress(now: 121) == nil)
    cycle.mark(target, now: 130)
    precondition(cycle.consumePress(now: 131) == target)
    precondition(cycle.consumePress(now: 132) == nil)
    cycle.mark(LiveTarget(id: target.id, name: target.name, role: target.role,
                          frame: target.frame, canPress: false), now: 140)
    precondition(cycle.consumePress(now: 141) == nil)
  }

  static func testGesture() {
    func sample(_ when: Double, number: Int = 17, count: Int = 1,
                hardware: Bool = true, x: CGFloat = 20) -> LocalClick.Sample {
      .init(number: number, time: when, point: CGPoint(x: x, y: 3), clicks: count, hardware: hardware)
    }
    func local(_ pid: Int64 = 0, tag: Int64 = 0, age: Double = 0.01, hid: Double = 0.01) -> Bool {
      LocalClick.local(pid: pid, tag: tag, eventAge: age, hidAge: hid)
    }
    precondition(local() && local(age: 0.13, hid: 0.13))
    precondition(!local(42) && !local(tag: 7))
    precondition(!local(hid: 0.16) && !local(age: 0.5, hid: 0.5))
    // Make a synthetic CGEvent in memory. Never post it to the OS.
    let generated = CGEvent(mouseEventSource: nil, mouseType: .leftMouseDown,
                            mouseCursorPosition: .zero, mouseButton: .left)!
    generated.setIntegerValueField(.eventSourceUnixProcessID, value: Int64(getpid()))
    precondition(!local(generated.getIntegerValueField(.eventSourceUnixProcessID)))
    generated.setIntegerValueField(.eventSourceUnixProcessID, value: 0)
    precondition(!local(generated.getIntegerValueField(.eventSourceUnixProcessID), hid: 1.0))
    var click = LocalClick()
    precondition(!click.begin(sample(1), now: 1))
    click.arm(now: 1)
    precondition(!click.begin(sample(1.49), now: 1.5))
    precondition(!click.begin(sample(2, hardware: false), now: 2))
    precondition(!click.begin(sample(2, count: 2), now: 2))
    precondition(!click.begin(sample(2), now: 2.3))
    precondition(!click.end(sample(2.1), now: 2.1))
    for invalid in [sample(2.1, number: 13), sample(2.1, count: 2), sample(2.1, hardware: false),
                    sample(2.1, x: 48), sample(1.99), sample(4)] {
      precondition(click.begin(sample(2), now: 2))
      precondition(!click.end(invalid, now: invalid.time))
      precondition(!click.end(sample(2.1), now: 2.1))
    }
    precondition(click.begin(sample(3), now: 3))
    precondition(!click.end(sample(3.1), now: 3.4))
    precondition(click.begin(sample(4), now: 4))
    click.arm(now: 4.01)
    precondition(!click.end(sample(4.12), now: 4.12))
    precondition(click.begin(sample(5), now: 5.01))
    precondition(click.end(sample(5.1), now: 5.1))
    precondition(!click.end(sample(5.1), now: 5.1))
    precondition(click.begin(sample(6), now: 6))
    precondition(click.end(sample(6.0005), now: 6.001)) // trackpad tap
    click.arm(now: 7, delay: 0)
    precondition(click.begin(sample(7.001), now: 7.002))
    click.arm(now: 7.01) // drag-off or movement retires the pair
    precondition(!click.tracking && !click.end(sample(7.04), now: 7.04))
  }

  static func testLayout() {
    let rect = CGRect(x: -1280, y: -70, width: 44, height: 26)
    let result = LiveLayout.appKit(rect, primaryTop: 900)
    precondition(result == CGRect(x: -1280, y: 944, width: 44, height: 26))
    let panel = CGSize(width: 484, height: 236)
    let area = CGRect(x: -1440, y: 0, width: 1440, height: 900)
    let window = CGRect(x: -400, y: 580, width: 400, height: 320)
    let away = LiveLayout.beside(window, panel: panel, in: area)!
    precondition(!window.intersects(away) && area.contains(away))
    precondition(LiveLayout.beside(area, panel: panel, in: area) == nil)
  }

  static func testConnection() {
    precondition(!LiveParent.connected(-1))
    for interrupted in [true, false] {
      var fds: [Int32] = [-1, -1]
      precondition(pipe(&fds) == 0)
      precondition(LiveParent.connected(fds[0]))
      if interrupted {
        var byte: UInt8 = 1
        precondition(write(fds[1], &byte, 1) == 1)
        precondition(!LiveParent.connected(fds[0]))
      }
      close(fds[1])
      precondition(!LiveParent.connected(fds[0]))
      close(fds[0])
    }
  }

  @MainActor
  static func testLock() {
    var session: [String: Any] = ["kCGSSessionOnConsoleKey": true, "kCGSessionLoginDoneKey": true]
    precondition(!LiveController.unlocked(nil) && !LiveController.unlocked([:]))
    precondition(LiveController.unlocked(session))
    session["CGSSessionScreenIsLocked"] = "unknown"
    precondition(!LiveController.unlocked(session))
    session["CGSSessionScreenIsLocked"] = true
    precondition(!LiveController.unlocked(session))
    session["CGSSessionScreenIsLocked"] = false
    precondition(LiveController.unlocked(session))
    session["kCGSSessionOnConsoleKey"] = false
    precondition(!LiveController.unlocked(session))
  }

  /// This opt-in fixture never orders a window, touches AX, starts speech,
  /// installs event monitors, reads the clipboard or posts an event.
  @MainActor
  static func render(path: String, dark: Bool) throws {
    let app = NSApplication.shared
    app.setActivationPolicy(.prohibited)
    let panel = LivePanel()
    let body = panel.body
    panel.appearance = NSAppearance(named: dark ? .darkAqua : .aqua)
    body.windows.addItem(withTitle: "Preview · Field notes.pdf")
    body.input.stringValue = "Zoom in"
    body.model.state = .on
    body.mark(target)
    body.rejectedClick()
    precondition(body.press.confirmation && !body.press.isHidden)
    body.status("Permission", "Allow access.", action: body.allow)
    body.rejectedClick()
    precondition(!body.allow.isHidden)
    body.mark(target)
    precondition(!panel.isVisible && !body.press.isHidden)
    for button in [body.press, body.microphone, body.copyQuestion] {
      button.clicked = { preconditionFailure("AX or performClick must never reach a physical handler") }
      button.performClick(nil)
      precondition(!button.accessibilityPerformPress() && button.keyEquivalent.isEmpty)
    }
    if CommandLine.arguments.contains("--preview") {
      panel.expand(true)
      body.revealQuestion(true)
      body.question.string = LiveResolver.question("Zoom in", targets: [target])
      body.status("Review before copying", "Check for private details. Paste this into your model and return within two minutes.",
                  icon: "doc.text", color: .systemIndigo)
      body.other.title = "Cancel question"
      body.input.isEnabled = false
      body.show.isEnabled = false
      body.model.isEnabled = false
      body.find.isEnabled = false
      body.microphone.isEnabled = false
      body.rejectedClick()
      precondition(!body.copyQuestion.isHidden)
      body.destination.addItems(withTitles: LiveEngine.allCases.dropFirst().map(\.title))
      body.setDestination(.typesafe)
      body.input.stringValue = "Make the page easier to read"
      body.question.string = LiveQuestion.preview(body.input.stringValue, choices: [target,
        LiveTarget(id: "4AE76DC749B2", name: "Zoom Out", role: "AXButton", frame: .zero, canPress: true),
        LiveTarget(id: "271847AB39CD", name: "Actual Size", role: "AXButton", frame: .zero, canPress: false)])
      precondition(body.copyQuestion.confirmation && !body.destination.isHidden)
      body.status("Review before sending", "Only this request and standard control names with temporary IDs will be sent.",
                  icon: "doc.text", color: .systemIndigo)
      precondition(panel.frame.height == LivePanel.size.height + LivePanel.extra)
      precondition(body.bounds.contains(body.preview.frame))
      precondition(!body.question.string.isEmpty && body.press.isHidden)
    }
    body.layoutSubtreeIfNeeded()
    body.displayIfNeeded()
    let image = body.bitmapImageRepForCachingDisplay(in: body.bounds)!
    body.cacheDisplay(in: body.bounds, to: image)
    try image.representation(using: .png, properties: [:])!.write(to: URL(fileURLWithPath: path))
    precondition(!panel.isVisible)
  }
}
