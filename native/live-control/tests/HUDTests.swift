import AppKit

@main
struct HUDTests {
  static func testVoice() {
    var session = LiveVoiceSession()
    let w = LiveWindow(pid: 1, id: 2, app: "Preview", title: "", frame: .zero)
    let changed = LiveWindow(pid: 1, id: 3, app: "Preview", title: "", frame: .zero)
    precondition(!session.permits(nil, now: 0))
    session.start(on: w, now: 1)
    precondition(session.permits(w, now: 2) && session.awaitingPermission)
    precondition(!session.permits(changed, now: 3))
    precondition(!session.beganAudio(on: changed, now: 4))
    precondition(session.beganAudio(on: w, now: 26) && !session.awaitingPermission)
    precondition(session.beganAudio(on: w, now: 45))
    precondition(session.permits(w, now: 85.999))
    precondition(!session.permits(w, now: 86))
    session.start(on: w, now: 100)
    precondition(!session.beganAudio(on: w, now: 130))
    session.end()
    precondition(!session.permits(w, now: 3))
    for stop in ["Stop!", "STOP listening.", "Persi, stop."] {
      precondition(LiveVoiceSession.stopPhrase(stop))
    }
    for text in ["press", "confirm", "stopwatch", "send", "search", "cancel"] {
      precondition(!LiveVoiceSession.stopPhrase(text))
    }
    var cycle = LiveCycle()
    cycle.begin(.listening, now: 1)
    let voice = cycle.revision
    precondition(cycle.beganAudio(voice, now: 28) && cycle.current(voice, now: 42))
    precondition(!cycle.current(voice, now: 43))
    cycle.begin(.searching, now: 3)
    precondition(!cycle.beganAudio(voice, now: 4))
    precondition(!cycle.current(voice, now: 4))
    let answer = cycle.revision
    session.end()
    cycle.reset()
    precondition(!cycle.current(answer, now: 5))
    precondition(cycle.sendOnce(now: 5) == nil && cycle.consumePress(now: 5) == nil)
    precondition(HUDStage.hearing.chip(elapsed: 91, hint: nil, remaining: 2)?.0 == "On this Mac · 2s")
    precondition(HUDStage.hearing.chip(elapsed: 12, hint: "zoom in", remaining: 3)?.0 == "zoom in")
    precondition(HUDStage.finding.chip(elapsed: 2, hint: nil, remaining: nil)?.1 == "clock")
    precondition(HUDStage.asking(.typesafe).chip(elapsed: 0.79, hint: nil, remaining: nil)?.0 == LiveEngine.typesafe.title)
    precondition(HUDStage.asking(.openai).chip(elapsed: 0.8, hint: nil, remaining: nil)?.1 == "wifi.exclamationmark")
    precondition(HUDStage.asking(.ollama).chip(elapsed: 1.7, hint: nil, remaining: nil)?.1 == "clock")
    let displays = [NSRect(x: 0, y: 0, width: 1500, height: 900),
                    NSRect(x: -1200, y: -100, width: 1200, height: 920)]
    precondition(HUDLayout.screen(for: NSRect(x: -400, y: 20, width: 600, height: 600), displays: displays) == 1)
    precondition(HUDLayout.screen(for: .zero, displays: displays) == nil)
    let anchor = HUDLayout.anchor(frame: displays[1], visible: displays[1], safeTop: 39)
    precondition(anchor.x == -600 && anchor.y == 771)
    precondition(HUDLayout.anchor(frame: displays[0], visible: NSRect(x: 0, y: 0, width: 1500, height: 850),
                                   safeTop: 35).y == 840)
  }

  @MainActor
  static func main() throws {
    testVoice()
    precondition(ProjectCallFrame.decode(Data(#"{"project":"Demo","phase":"press","caption":""}"#.utf8)) == nil)
    precondition(ProjectCallFrame.decode(Data(#"{"project":"Demo","phase":"listening","caption":"test"}"#.utf8))?.phase == .listening)
    precondition(ProjectCallFrame.decode(Data(repeating: 32, count: 2049)) == nil)
    NSApplication.shared.setActivationPolicy(.prohibited)
    let hud = LiveHUD()
    for stage in [HUDStage.finding, .asking(.typesafe), .asking(.ollama)] {
      precondition(hud.elapsed(in: stage, now: 0) == 0)
      precondition(hud.elapsed(in: stage, now: 1) == 1)
      hud.hide()
      precondition(hud.elapsed(in: stage, now: 3) == 0)
      precondition(hud.elapsed(in: stage, now: 3.5) == 0.5)
    }
    var stopped = false
    hud.onListen = { fatalError("No microphone during fixture") }
    hud.onStop = { stopped = true }
    _ = hud.fixture(.ready, elapsed: 0, dark: false)
    _ = hud.fixture(.hearing, elapsed: 0, dark: false)
    _ = hud.fixture(.project(ProjectCallFrame(project: "Paper", phase: .speaking, caption: "All checks passed.")), elapsed: 0, dark: true)
    hud.testStop(NSEvent.mouseEvent(with: .leftMouseDown, location: .zero, modifierFlags: [],
        timestamp: 0, windowNumber: 0, context: nil, eventNumber: 1, clickCount: 1, pressure: 1)!)
    precondition(stopped)
    if let i = CommandLine.arguments.firstIndex(of: "--render") {
      let directory = URL(fileURLWithPath: CommandLine.arguments[i + 1])
      for dark in [false, true] {
        try render(hud, dark: dark, to: directory.appendingPathComponent(dark ? "hud-dark.png" : "hud.png"))
        try render(hud, dark: dark, to: directory.appendingPathComponent(dark ? "project-dark.png" : "project.png"), project: true)
      }
    }
    print("Mac HUD passed. Safe areas, dual displays, no activation, click-through, mic gesture, Stop on down, deadline, identity, cancellation and latency.")
  }

  /// Contact sheet of the real native controls on a neutral backdrop.
  @MainActor
  static func render(_ hud: LiveHUD, dark: Bool, to url: URL, project: Bool = false) throws {
    let size = NSSize(width: project ? 936 : 760, height: project ? 228 : 200)
    let rep = NSBitmapImageRep(bitmapDataPlanes: nil, pixelsWide: Int(size.width * 2),
      pixelsHigh: Int(size.height * 2), bitsPerSample: 8, samplesPerPixel: 4, hasAlpha: true,
      isPlanar: false, colorSpaceName: .deviceRGB, bytesPerRow: 0, bitsPerPixel: 0)!
    rep.size = size
    NSGraphicsContext.saveGraphicsState()
    NSGraphicsContext.current = NSGraphicsContext(bitmapImageRep: rep)
    let base: CGFloat = dark ? 0.11 : 0.91
    NSGradient(starting: NSColor(srgbRed: base - 0.05, green: base, blue: base + 0.08, alpha: 1),
               ending: NSColor(srgbRed: base + 0.03, green: base - 0.02, blue: base + 0.04, alpha: 1))!
      .draw(in: NSRect(origin: .zero, size: size), angle: 15)
    let samples: [(String, HUDStage)] = project ? [
      ("Ask by voice", .project(ProjectCallFrame(project: "Paper", phase: .listening, caption: ""))),
      ("Project request", .project(ProjectCallFrame(project: "Paper", phase: .thinking, caption: "Which changes are ready?"))),
      ("Spoken reply", .project(ProjectCallFrame(project: "Paper", phase: .speaking, caption: "The export fix passed its tests.")))
    ] : [("Ready", .ready), ("On-device speech", .hearing),
                                         ("Waiting for a model", .asking(.typesafe))]
    for (i, entry) in samples.enumerated() {
      let x = CGFloat(project ? [156, 468, 780][i] : [146, 395, 624][i])
      let label = NSAttributedString(string: entry.0, attributes: [
        .font: NSFont.systemFont(ofSize: 13, weight: .medium),
        .foregroundColor: NSColor(white: dark ? 0.83 : 0.25, alpha: 1)])
      label.draw(at: CGPoint(x: x - label.size().width / 2, y: 20))
      for (view, offset) in hud.fixture(entry.1, elapsed: 1.2, dark: dark) {
        view.layoutSubtreeIfNeeded()
        view.displayIfNeeded()
        let image = view.bitmapImageRepForCachingDisplay(in: view.bounds)!
        view.cacheDisplay(in: view.bounds, to: image)
        let left = x - view.bounds.width / 2
        let top = size.height - (!project && i == 0 ? 69 : 21) - offset
        let rect = NSRect(x: left, y: top - view.bounds.height, width: view.bounds.width, height: view.bounds.height)
        NSGraphicsContext.saveGraphicsState()
        let shadow = NSShadow()
        shadow.shadowColor = NSColor.black.withAlphaComponent(0.23)
        shadow.shadowBlurRadius = 9
        shadow.shadowOffset = NSSize(width: 0, height: -3)
        shadow.set()
        image.draw(in: rect, from: .zero, operation: .sourceOver, fraction: 1,
                   respectFlipped: false, hints: nil)
        NSGraphicsContext.restoreGraphicsState()
      }
    }
    NSGraphicsContext.restoreGraphicsState()
    try rep.representation(using: .png, properties: [:])!.write(to: url)
  }
}
