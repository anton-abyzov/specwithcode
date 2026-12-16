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
          let name = "\(look.rawValue)-\(dark ? "dark" : "light")-\(Int((font * 100).rounded())).png"
          try image.representation(using: .png, properties: [:])!.write(to: directory.appendingPathComponent(name))
          cells.append((row, d * 2 + f, image))
          written += 1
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
    print("Companion render: \(written) images in \(directory.path)")
  }
}
