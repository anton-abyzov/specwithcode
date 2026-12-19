import AppKit

/// Renders every state of the pill, the pointer and its ink offscreen, light and dark, at text
/// sizes 100% and 175%, to PNG files. Never orders a window, listens, speaks or posts input.
@main
struct CompanionRender {
  @MainActor
  static func main() throws {
    let arguments = CommandLine.arguments
    guard arguments.count > 1, arguments[1].hasPrefix("/") else {
      FileHandle.standardError.write("Provide an absolute output directory\n".data(using: .utf8)!)
      exit(2)
    }
    let directory = URL(fileURLWithPath: arguments[1], isDirectory: true)
    try FileManager.default.createDirectory(at: directory, withIntermediateDirectories: true)
    NSApplication.shared.setActivationPolicy(.prohibited)
    var written = 0
    var cells: [(row: Int, column: Int, image: NSBitmapImageRep)] = []
    let looks = LiveCompanion.Look.allCases
    for (d, dark) in [false, true].enumerated() {
      for (f, font) in ([1.0, 1.75] as [CGFloat]).enumerated() {
        for (row, look) in looks.enumerated() {
          // A fresh companion per image, so no state carries over between looks.
          let companion = LiveCompanion()
          let image = companion.renderLook(look, dark: dark, font: font)
          // M3-07: the next voice step shows in full on its own line, collapsed and expanded,
          // under the longest line the desktop sends, at 100% and 175%.
          if look == .quietStop {
            guard companion.detailFits else {
              FileHandle.standardError.write("FAIL \(look.rawValue) at \(font): detail truncated line \(companion.line)\n".data(using: .utf8)!)
              exit(1)
            }
          }
          if [.nextTurnReply, .longQuestion, .longQuestionTyping, .replySpeaking, .replyPaused, .quietStopReply].contains(look) {
            let next = companion.nextStepLayout
            guard next.shown && next.fits && next.below else {
              FileHandle.standardError.write("FAIL \(look.rawValue) at \(font): next step \(next) line \(companion.line)\n".data(using: .utf8)!)
              exit(1)
            }
          }
          let name = "\(look.rawValue)-\(dark ? "dark" : "light")-\(Int((font * 100).rounded())).png"
          try image.representation(using: .png, properties: [:])!.write(to: directory.appendingPathComponent(name))
          cells.append((row, d * 2 + f, image))
          written += 1
        }
      }
    }
    // Optional recording frames from the actual bar, with a scripted clock and input.
    if arguments.contains("--frames") {
      for i in 0..<96 {
        let t = Double(i) / 24
        let look: LiveCompanion.Look = t < 1.6 ? .firstTurn : t < 2.4 ? .hearing : t < 3.5 ? .words : .thinking
        try autoreleasepool {
          let image = LiveCompanion().renderLook(look, dark: true, font: 1, time: t)
          let path = directory.appendingPathComponent(String(format: "frame-%03d.png", i))
          try image.representation(using: .png, properties: [:])!.write(to: path)
        }
      }
    }
    // One contact sheet: a row per state; light 100%, light 175%, dark 100%, dark 175%.
    let cell = CGSize(width: 520, height: 266), label: CGFloat = 22
    let sheet = NSImage(size: CGSize(width: cell.width * 4 + 50, height: (cell.height + label) * CGFloat(looks.count) + 40))
    sheet.lockFocusFlipped(true)
    NSColor(white: 0.93, alpha: 1).setFill()
    CGRect(origin: .zero, size: sheet.size).fill()
    let heads = ["Light, text 100%", "Light, text 175%", "Dark, text 100%", "Dark, text 175%"]
    for (column, head) in heads.enumerated() {
      NSAttributedString(string: head, attributes: [.font: NSFont.systemFont(ofSize: 15, weight: .semibold)])
        .draw(at: CGPoint(x: 10 + CGFloat(column) * (cell.width + 10), y: 10))
    }
    for item in cells {
      let x = 10 + CGFloat(item.column) * (cell.width + 10)
      let y = 40 + CGFloat(item.row) * (cell.height + label)
      if item.column == 0 {
        NSAttributedString(string: looks[item.row].rawValue, attributes: [.font: NSFont.systemFont(ofSize: 13, weight: .medium)])
          .draw(at: CGPoint(x: x, y: y))
      }
      let size = item.image.size
      let fit = min(cell.width / size.width, cell.height / size.height)
      item.image.draw(in: CGRect(x: x, y: y + label, width: size.width * fit, height: size.height * fit),
                      from: .zero, operation: .sourceOver, fraction: 1, respectFlipped: true, hints: nil)
    }
    sheet.unlockFocus()
    if let tiff = sheet.tiffRepresentation, let rep = NSBitmapImageRep(data: tiff) {
      try rep.representation(using: .png, properties: [:])!.write(to: directory.appendingPathComponent("contact-sheet.png"))
    }
    for dark in [false, true] {
      for reduce in [false, true] {
        let name = "motion-\(reduce ? "reduced" : "full")-\(dark ? "dark" : "light").png"
        try strip(dark: dark, reduce: reduce).representation(using: .png, properties: [:])!
          .write(to: directory.appendingPathComponent(name))
        written += 1
      }
    }
    print("Companion render: \(written) images in \(directory.path)")
  }

  /// A scripted session through the real MarkMotion: silence, a voice that rises and falls,
  /// thinking, acting, done, rest. A row of marks every 0.1 s and the springs as curves, to show
  /// that no frame jumps. The level comes at 10 Hz, as the microphone meter sends it.
  @MainActor
  static func strip(dark: Bool, reduce: Bool) -> NSBitmapImageRep {
    var motion = MarkMotion()
    var gate = VoiceGate()
    let frames = 48, perFrame = 6
    var looks: [MarkMotion.Look] = []
    var curves: [[CGFloat]] = Array(repeating: [], count: 4)
    var moving: [Bool] = []
    for tick in 0..<(frames * perFrame) {
      let t = Double(tick) / 60
      let phase: MarkMotion.Phase = t < 2.2 ? .listening : t < 3.2 ? .thinking : t < 4.0 ? .acting : t < 4.4 ? .done : .rest
      motion.set(phase, reduceMotion: reduce)
      if tick % 6 == 0 {
        // Room noise, then a sentence from 0.4 s with a pause, then quiet.
        let voice = (0.4..<1.0).contains(t) || (1.2..<1.9).contains(t)
        let db: Float = voice ? Float(-30 + 6 * sin(t * 17)) : Float(-56 + 2 * sin(t * 5))
        motion.hear(t < 2.2 ? gate.level(db) : 0)
      }
      motion.step(1.0 / 60)
      let look = motion.look
      curves[0].append(look.level)
      curves[1].append(look.glow)
      curves[2].append(look.arc)
      curves[3].append(look.flash)
      if tick % perFrame == 0 { looks.append(look); moving.append(motion.moving) }
    }
    let cell: CGFloat = 64, columns = 12
    let rows = (frames + columns - 1) / columns
    let plot: CGFloat = 180
    let size = CGSize(width: cell * CGFloat(columns) + 20, height: (cell + 16) * CGFloat(rows) + plot + 50)
    let image = NSImage(size: size)
    image.lockFocusFlipped(true)
    (dark ? NSColor(srgbRed: 0.11, green: 0.106, blue: 0.133, alpha: 1) : NSColor(srgbRed: 0.98, green: 0.98, blue: 0.99, alpha: 1)).setFill()
    CGRect(origin: .zero, size: size).fill()
    let ink = dark ? NSColor.white : NSColor.black
    for (index, look) in looks.enumerated() {
      let x = 10 + CGFloat(index % columns) * cell, y = 10 + CGFloat(index / columns) * (cell + 16)
      let mark = LiveCompanion.drawMark(look, in: CGRect(x: 0, y: 0, width: cell - 8, height: cell - 8), dark: dark)
      mark.draw(in: CGRect(x: x + 4, y: y, width: cell - 8, height: cell - 8), from: .zero, operation: .sourceOver,
                fraction: 1, respectFlipped: true, hints: nil)
      let t = String(format: "%.1f s%@", Double(index) * 0.1, moving[index] ? "" : " idle")
      NSAttributedString(string: t, attributes: [.font: NSFont.systemFont(ofSize: 9), .foregroundColor: ink.withAlphaComponent(0.6)])
        .draw(at: CGPoint(x: x + 6, y: y + cell - 8))
    }
    let top = (cell + 16) * CGFloat(rows) + 30
    let width = size.width - 20
    let colours: [NSColor] = [.systemPurple, .systemBlue, .systemOrange, .systemYellow]
    for (i, curve) in curves.enumerated() {
      let path = NSBezierPath()
      for (j, v) in curve.enumerated() {
        let p = CGPoint(x: 10 + width * CGFloat(j) / CGFloat(curve.count - 1), y: top + plot - min(1.2, v) / 1.2 * plot)
        if j == 0 { path.move(to: p) } else { path.line(to: p) }
      }
      colours[i].setStroke()
      path.lineWidth = 1.5
      path.stroke()
    }
    NSAttributedString(string: "level (purple), glow (blue), light round the bubble (orange), done flash (yellow). Listening to 2.2 s, thinking to 3.2 s, acting to 4.0 s, done to 4.4 s, then rest.",
                       attributes: [.font: NSFont.systemFont(ofSize: 11), .foregroundColor: ink])
      .draw(at: CGPoint(x: 10, y: top - 20))
    image.unlockFocus()
    return NSBitmapImageRep(data: image.tiffRepresentation!)!
  }
}
