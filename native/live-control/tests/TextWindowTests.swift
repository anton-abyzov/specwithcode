import AppKit

/// Pure rules of the Persi Jarvis text window, and (with an absolute directory) offscreen renders
/// at a small and a very large size in two fonts, light and dark. Never orders a window, listens,
/// speaks, captures or posts input.
@main
struct TextWindowTests {
  static var failures = 0
  static func expect(_ condition: Bool, _ message: String) {
    if !condition {
      failures += 1
      FileHandle.standardError.write("FAIL: \(message)\n".data(using: .utf8)!)
    }
  }

  static func inside(_ frame: CGRect, _ area: CGRect) -> Bool {
    frame.minX >= area.minX && frame.minY >= area.minY && frame.maxX <= area.maxX && frame.maxY <= area.maxY
  }

  static func testFrames() {
    let main = CGRect(x: 0, y: 0, width: 1440, height: 875)
    let side = CGRect(x: 1440, y: -200, width: 2560, height: 1415)

    let standard = TextWindowFrame.restore(nil, visible: [main], main: main)
    expect(inside(standard, main) && standard.size == TextWindowFrame.standardSize, "nothing saved: default size, on main")

    // Kept where the person put it, on the second display, at full size.
    let there = CGRect(x: 1600, y: 100, width: 2000, height: 1100)
    expect(TextWindowFrame.restore(there, visible: [main, side], main: main) == there, "a reachable frame is kept")

    // The second display was unplugged: back fully on the main display, sized to it.
    let back = TextWindowFrame.restore(there, visible: [main], main: main)
    expect(inside(back, main), "an unplugged display's frame comes fully onto main: \(back)")
    expect(back.width <= main.width && back.height <= main.height, "and no larger than main")

    // Resolution went down: a frame bigger than the display is clamped to it.
    let small = CGRect(x: 0, y: 0, width: 1024, height: 640)
    let huge = CGRect(x: 0, y: 0, width: 1400, height: 860)
    let shrunk = TextWindowFrame.restore(huge, visible: [small], main: small)
    expect(inside(shrunk, small) && shrunk.width <= 1024 && shrunk.height <= 640, "a frame larger than the display fits it: \(shrunk)")

    // Only a sliver of the strip is on screen: not reachable, so recovered.
    let sliver = CGRect(x: main.maxX - 30, y: 300, width: 600, height: 200)
    expect(!TextWindowFrame.reachable(sliver, visible: [main]), "30 pt of strip is not reachable")
    expect(inside(TextWindowFrame.restore(sliver, visible: [main], main: main), main), "a sliver comes back")

    // The strip is above the visible area (under the menu bar): recovered, even if the body shows.
    let under = CGRect(x: 200, y: main.maxY - 10, width: 600, height: 300)
    expect(!TextWindowFrame.reachable(under, visible: [main]), "a strip under the menu bar is not reachable")
    let recovered = TextWindowFrame.restore(under, visible: [main], main: main)
    expect(inside(recovered, main) && recovered.width == 600, "it comes back down at its size: \(recovered)")

    // Far away, beyond every display, and negative.
    for lost in [CGRect(x: -9_000, y: -9_000, width: 500, height: 200), CGRect(x: 50_000, y: 40, width: 500, height: 200)] {
      expect(inside(TextWindowFrame.restore(lost, visible: [main, side], main: main), main), "a lost frame comes to main")
    }

    // Partly off the edge, strip still reachable: left where it is.
    let edge = CGRect(x: main.maxX - 200, y: 300, width: 600, height: 200)
    expect(TextWindowFrame.restore(edge, visible: [main], main: main) == edge, "a reachable frame partly off the edge stays")

    // Sizes: never below the minimum, never above the visible area.
    let tiny = TextWindowFrame.size(CGRect(x: 10, y: 10, width: 20, height: 5), within: main)
    expect(tiny.size == TextWindowFrame.minimum && tiny.maxY == 15, "minimum size, top edge held")
    let giant = TextWindowFrame.size(CGRect(x: 0, y: 0, width: 9_000, height: 9_000), within: main)
    expect(giant.size == main.size, "at most the visible area")
    expect(TextWindowFrame.clamp(CGRect(x: -50, y: -50, width: 400, height: 200), to: main).origin == .zero, "clamp moves inside")
    // A display smaller than the minimum still yields a frame inside it.
    let phone = CGRect(x: 0, y: 0, width: 200, height: 100)
    expect(inside(TextWindowFrame.clamp(CGRect(x: 0, y: 0, width: 300, height: 300), to: phone), phone), "tiny display")
    // A corner drag past the top or left edge never flips or moves the window.
    let start = CGRect(x: 200, y: 300, width: 500, height: 200)
    let flipped = TextWindowFrame.resized(start, to: CGSize(width: -150, height: -150), within: main)
    expect(flipped.size == TextWindowFrame.minimum && flipped.minX == start.minX && flipped.maxY == start.maxY,
           "a negative size is the minimum with the top-left held: \(flipped)")
    let grown = TextWindowFrame.resized(start, to: CGSize(width: 9_000, height: 9_000), within: main)
    expect(grown.size == main.size && grown.minX == start.minX && grown.maxY == start.maxY, "growth stops at the display")
    // The default on a very short display keeps its strip on the display.
    let short = CGRect(x: 0, y: 0, width: 1000, height: 200)
    let low = TextWindowFrame.standard(in: short)
    expect(inside(low, short) && TextWindowFrame.reachable(low, visible: [short]), "default fits a short display: \(low)")
    // A large window dropped onto a smaller display: restored at the display's size, strip on screen.
    let laptop = CGRect(x: 0, y: 0, width: 1440, height: 850)
    let dropped = TextWindowFrame.restore(CGRect(x: 0, y: -160, width: 1800, height: 1000), visible: [laptop], main: laptop)
    expect(dropped.width <= laptop.width && dropped.height <= laptop.height && dropped.maxY <= laptop.maxY
             && TextWindowFrame.reachable(dropped, visible: [laptop]), "a big drop fits the smaller display: \(dropped)")
    let homed = TextWindowFrame.home(of: there, visible: [main, side])
    expect(homed == side, "home is the display holding the strip")
  }

  static func testSaved() {
    let frame = CGRect(x: 10, y: 20, width: 700, height: 300)
    let saved = TextWindowSaved(frame: frame, reset: 3)
    expect(TextWindowSaved(saved.values) == saved, "saved values round-trip")
    expect(TextWindowSaved([:]) == TextWindowSaved(), "empty is nothing saved")
    for bad: [String: Double] in [
      ["x": .nan, "y": 0, "w": 100, "h": 100], ["x": 0, "y": 0, "w": -1, "h": 100], ["x": 0, "y": 0, "w": 100, "h": 0],
      ["x": 1e12, "y": 0, "w": 100, "h": 100], ["x": 0, "y": 0, "w": .infinity, "h": 100], ["x": 0, "y": 0, "w": 100],
    ] {
      expect(TextWindowSaved(bad).frame == nil, "a damaged frame is ignored: \(bad)")
    }
    expect(TextWindowSaved(["reset": -4]).reset == 0 && TextWindowSaved(["reset": .nan]).reset == 0, "bad reset is 0")
  }

  static func testFonts() {
    for name in ["system", "serif", "rounded", "monospaced"] {
      expect(TextWindowFont(name).name == name, "keyword \(name)")
    }
    expect(TextWindowFont("Helvetica") == .family("Helvetica"), "a family name")
    for bad in ["", " ", " Helvetica", "Helvetica ", "Line\nbreak", "Tab\there", String(repeating: "a", count: 65)] {
      expect(TextWindowFont(bad) == .system, "invalid name falls back to system: \(bad.debugDescription)")
    }
    expect(TextWindowFont.size(4) == 12 && TextWindowFont.size(500) == 160 && TextWindowFont.size(.nan) == 22, "size clamp")
    expect(TextWindowFont.size(48) == 48, "size kept")

    let system = NSFont.systemFont(ofSize: 30)
    let missing = TextWindowFont("No Such Family 1909").font(size: 30)
    expect(!TextWindowFont("No Such Family 1909").installed, "unknown family is not installed")
    expect(missing.familyName == system.familyName && missing.pointSize == 30, "unknown family is the system font")
    let helvetica = TextWindowFont("Helvetica").font(size: 30)
    expect(helvetica.familyName == "Helvetica" && helvetica.pointSize == 30, "an installed family: \(helvetica.familyName ?? "")")
    let mono = TextWindowFont.monospaced.font(size: 30)
    expect(mono.isFixedPitch, "monospaced is fixed pitch")
    expect(TextWindowFont.serif.font(size: 30).fontName != system.fontName, "serif differs from system")
    expect(TextWindowFont.rounded.font(size: 30).pointSize == 30, "rounded size")
  }

  @MainActor
  static func testWindow() {
    let suite = "dev.persi.tests.textwindow.\(getpid())"
    let defaults = UserDefaults(suiteName: suite)!
    defer { defaults.removePersistentDomain(forName: suite) }
    defaults.set(TextWindowSaved(frame: CGRect(x: 5, y: 6, width: 700, height: 300), reset: 0).values,
                 forKey: LiveTextWindow.defaultsKey)
    let window = LiveTextWindow(defaults: defaults)
    var told: [Bool] = []
    window.onVisible = { told.append($0) }
    window.apply(TextWindowSettings(visible: false, font: .serif, size: 999, reset: 0))
    expect(window.settings.size == 160, "size clamped on apply")
    // Not running: never shown, even when visible is on.
    window.apply(TextWindowSettings(visible: true, font: .serif, size: 40, reset: 0))
    expect(!window.isShown && window.shownFrame == nil, "never shown outside a session")
    // A new reset counter forgets the frame, and remembers the counter.
    window.apply(TextWindowSettings(visible: true, font: .serif, size: 40, reset: 1))
    let after = TextWindowSaved(defaults.dictionary(forKey: LiveTextWindow.defaultsKey) as? [String: Double] ?? [:])
    expect(after.frame == nil && after.reset == 1, "reset clears the saved frame: \(after)")
    // The person hides it: Settings is told once, and an equal setting is not echoed back.
    window.setVisibleByPerson(false)
    window.setVisibleByPerson(false)
    expect(told == [false], "visible change told once: \(told)")
    window.setRequest("  open mail  ")
    window.setRequest("")
    expect(window.request == "open mail", "request trimmed; empty keeps it")
    // "Show what Persi Jarvis heard" off: the request goes, and none shows until it is on again.
    window.setShowsRequest(false)
    window.setRequest("open notes")
    expect(window.request.isEmpty, "the person's words hidden: \(window.request)")
    window.setShowsRequest(true)
    window.setRequest("open notes")
    expect(window.request == "open notes", "the person's words shown again")
    window.setReply(String(repeating: "x", count: 5_000))
    expect(window.reply.count == 2_000, "reply capped")
    // Clicks on the words reach the card even though the panel never becomes key.
    let views = NSApplication.shared.windows.filter { $0.title == "\(AgentNames.name) text" }
      .compactMap(\.contentView).flatMap { card in card.subviews }
    let scrolls = views.compactMap { $0 as? NSScrollView }
    expect(!scrolls.isEmpty && scrolls.allSatisfy { $0.acceptsFirstMouse(for: nil) && $0.contentView.acceptsFirstMouse(for: nil) },
           "the scrolling words accept the first click, so the window drags from them")
    window.stop()
    expect(window.reply.isEmpty && window.request.isEmpty, "stop clears the words")

    let text = LiveTextWindow.text(reply: "Done.", request: "Open Mail", settings: TextWindowSettings(font: .monospaced, size: 40))
    expect(text.string == "Open Mail\nDone.", "request above reply")
    let replyFont = text.attribute(.font, at: text.length - 1, effectiveRange: nil) as? NSFont
    let requestFont = text.attribute(.font, at: 0, effectiveRange: nil) as? NSFont
    expect(replyFont?.pointSize == 40 && replyFont?.isFixedPitch == true, "reply in the chosen font and size")
    expect((requestFont?.pointSize ?? 99) < 40, "request smaller")
    expect(LiveTextWindow.text(reply: "", request: "", settings: TextWindowSettings()).string.contains(AgentNames.name),
           "empty shows a hint naming Persi Jarvis")
  }

  @MainActor
  static func render(to directory: URL) throws {
    try FileManager.default.createDirectory(at: directory, withIntermediateDirectories: true)
    let reply = "Your next meeting is at 3:30 with the design team. I opened the agenda in Notes and highlighted the two open questions."
    let request = "What's my next meeting, and open the agenda"
    let cases: [(String, CGSize, TextWindowSettings)] = [
      ("small-system", CGSize(width: 320, height: 160), TextWindowSettings(visible: true, font: .system, size: 15)),
      ("small-serif", CGSize(width: 320, height: 160), TextWindowSettings(visible: true, font: .serif, size: 15)),
      ("large-rounded", CGSize(width: 1800, height: 1000), TextWindowSettings(visible: true, font: .rounded, size: 96)),
      ("large-georgia", CGSize(width: 1800, height: 1000), TextWindowSettings(visible: true, font: TextWindowFont("Georgia"), size: 96)),
    ]
    var written = 0
    for (name, size, settings) in cases {
      for dark in [false, true] {
        let window = LiveTextWindow(defaults: UserDefaults(suiteName: "dev.persi.tests.textwindow.render.\(getpid())"))
        let image = window.renderImage(size: size, dark: dark, reply: reply, request: request, settings: settings)
        let file = directory.appendingPathComponent("text-window-\(name)-\(dark ? "dark" : "light").png")
        try image.representation(using: .png, properties: [:])!.write(to: file)
        written += 1
      }
    }
    UserDefaults.standard.removePersistentDomain(forName: "dev.persi.tests.textwindow.render.\(getpid())")
    print("wrote \(written) text window renders to \(directory.path)")
  }

  @MainActor
  static func main() throws {
    NSApplication.shared.setActivationPolicy(.prohibited)
    testFrames()
    testSaved()
    testFonts()
    testWindow()
    let arguments = CommandLine.arguments
    if arguments.count > 1 {
      guard arguments[1].hasPrefix("/") else {
        FileHandle.standardError.write("Provide an absolute output directory\n".data(using: .utf8)!)
        exit(2)
      }
      try render(to: URL(fileURLWithPath: arguments[1], isDirectory: true))
    }
    if failures > 0 {
      FileHandle.standardError.write("\(failures) text window checks failed\n".data(using: .utf8)!)
      exit(1)
    }
    print("text window checks passed")
  }
}
