import Foundation

// Pure fixtures. Never enumerate the real desktop, obtain AX permission or send an event.
@main
enum AccessTests {
  static func main() throws {
    policy()
    toolbarQueue()
    geometry()
    try offers()
    print("Live Control access: app identity, button scope, geometry and single-use approval passed")
  }

  private static func policy() {
    typealias Policy = LiveControlPolicy
    let calculator = "com.apple.calculator"
    precondition(Policy.sheetFree(count: 2, roles: ["AXToolbar", "AXGroup"], expired: false))
    precondition(!Policy.sheetFree(count: 2, roles: ["AXToolbar", "AXSheet"], expired: false))
    precondition(!Policy.sheetFree(count: 2, roles: ["AXToolbar", "AXPopover"], expired: false))
    precondition(Policy.blocksWindow("AXSheet") && Policy.blocksWindow("AXPopover"))
    precondition(!Policy.blocksWindow("AXPopUpButton"))
    precondition(!Policy.sheetFree(count: 2, roles: ["AXToolbar", nil], expired: false))
    precondition(!Policy.sheetFree(count: 2, roles: ["AXToolbar"], expired: false))
    precondition(!Policy.sheetFree(count: 1, roles: ["AXToolbar"], expired: true))
    precondition(!Policy.sheetFree(count: 65, roles: Array(repeating: "AXGroup", count: 65), expired: false))
    let binary = "/System/Applications/Calculator.app/Contents/MacOS/Calculator"
    precondition(Policy.trusted(calculator, executable: binary))
    let chrome = "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome"
    precondition(!Policy.trusted(Policy.chrome, executable: chrome))
    precondition(!Policy.trusted(Policy.chrome, executable: binary, signedChrome: true))
    precondition(!Policy.verifiedChrome(getpid()))
    precondition(Policy.trusted(Policy.chrome, executable: chrome, signedChrome: true))
    for role in ["AXWebArea", "AXTabGroup", "AXScrollArea", "AXTextField", "AXDocument", "AXList"] {
      precondition(!Policy.descend(role, browser: true))
    }
    precondition(Policy.descend("AXToolbar", browser: true))
    precondition(Policy.chromeLabel("Reload this page") == "Reload")
    precondition(Policy.chromeLabel("Home · private title") == nil)
    precondition(Policy.chromeLabel("Open saved password") == nil)
    precondition(!Policy.trusted(calculator, executable: "/Applications/Calculator.app/Contents/MacOS/Calculator"))
    for id in ["com.apple.Preview", "com.apple.systempreferences", "com.apple.Passwords",
               "com.1password.1password", "dev.persi", ""] {
      precondition(!Policy.trusted(id, executable: binary))
    }

    for role in ["AXTextField", "AXTextArea", "AXSecureTextField", "AXStaticText",
                 "AXWebArea", "AXSheet", "AXDialog", "AXDocument", "AXList"] {
      precondition(!Policy.controls.contains(role) && !Policy.containers.contains(role))
    }
    precondition(Policy.label("  Zoom In ") == "Zoom In")
    precondition(Policy.label(nil) == nil)
    for value in ["", "  ", "Zoom\nIn", "Open\u{202e}txt", "Delete\u{0}", String(repeating: "ä", count: 65)] {
      precondition(Policy.label(value) == nil)
    }

    func press(_ app: String, _ name: String, role: String = "AXButton",
               subrole: String? = nil, toolbar: Bool = false) -> Bool {
      Policy.permitsPress(bundle: app, role: role, name: name, subrole: subrole, inToolbar: toolbar)
    }
    for name in ["4", "nine", "÷", "Multiply", "=", "percent"] { precondition(press(calculator, name)) }
    for name in ["Back", "Reload", "Home", "Extensions", "Zoom In", "Today", "9"] {
      precondition(!press(Policy.chrome, name, toolbar: true))
    }
    for name in ["Erase", "Clear History", "Delete", "Copy", "Close", "1. Transfer", ""] {
      precondition(!press(calculator, name))
    }
    precondition(!press(calculator, "7", role: "AXTextField"))
    precondition(!press(calculator, "7", subrole: "AXCloseButton"))
    precondition(!press("com.apple.Preview", "Zoom In"))
    precondition(press("com.apple.Preview", "Zoom In", toolbar: true))
    precondition(press("com.apple.Preview", "Zoom Out", toolbar: true))
    precondition(!press("com.apple.Preview", "Print", toolbar: true))
    precondition(!press("com.apple.iCal", "Today"))
    precondition(press("com.apple.iCal", "Today", toolbar: true))
    precondition(!press("com.apple.TextEdit", "Today", toolbar: true))
  }

  private static func toolbarQueue() {
    var queue = (0..<320).map { LiveScanEntry($0) }
    func children(_ next: Int, _ role: String, _ values: [Int], browser: Bool = true) {
      let parent = queue[next - 1]
      parent.enqueue(values, role: role, browser: browser, in: &queue, next: next)
      precondition(queue.count == 320)
    }
    children(8, "AXToolbar", [701, 702])
    children(9, "AXGroup", [703])
    children(10, "AXGroup", [704])
    precondition(queue[7...12].map(\.element) == [7, 701, 703, 704, 702, 8])
    func forbiddenRead() -> [Int] { fatalError("Blocked content must never be read") }
    let entry = queue[10]
    entry.enqueue(forbiddenRead(), role: "AXWebArea", browser: true, in: &queue, next: 11)
    children(13, "AXGroup", [705]) // Unrelated group has no priority.
    children(14, "AXToolbar", [705], browser: false)
    precondition(!queue.contains { $0.element == 705 })
    children(319, "AXToolbar", [706, 707])
    children(320, "AXGroup", [708])
    precondition(queue.last?.element == 706)
  }

  private static func geometry() {
    let display = CGRect(x: 0, y: 0, width: 1512, height: 993)
    let menu = "/System/Library/CoreServices/MenuBarAgent.app/Contents/MacOS/MenuBarAgent"
    let dock = "/System/Library/CoreServices/Dock.app/Contents/MacOS/Dock"
    func backdrop(_ layer: Int, _ executable: String?, _ surface: CGRect) -> Bool {
      LiveSurface.displayBackdrop(layer: layer, executable: executable, frame: surface, displays: [display])
    }
    precondition(backdrop(26, menu, display) && backdrop(20, dock, display))
    precondition(!backdrop(20, menu, display) && !backdrop(26, dock, display))
    precondition(!backdrop(26, "/Applications/MenuBarAgent", display) && !backdrop(20, nil, display))
    precondition(!backdrop(20, dock, display.insetBy(dx: 0, dy: 10)))
    let frame = CGRect(x: -800, y: -40, width: 400, height: 700)
    let window = LiveWindow(pid: 10, id: 11, app: "Calculator", title: "Calc", frame: frame)
    let button = CGRect(x: -680, y: 210, width: 60, height: 60)
    func surface(_ id: UInt32 = 11, _ pid: Int32 = 10, frame: CGRect? = nil,
                 title: String = "Calc", layer: Int = 0) -> LiveSurface {
      LiveSurface(pid: pid, id: id, layer: layer, frame: frame ?? window.frame, title: title)
    }
    let original = surface()
    let toolFrame = frame.insetBy(dx: 50, dy: 50)
    let tool = LiveWindow(pid: 10, id: 12, app: window.app, title: "Tool", frame: toolFrame)
    let inspector = surface(12, frame: toolFrame, title: tool.title)
    func resolve(_ surfaces: [LiveSurface], pid: pid_t = 10) -> LiveWindow? {
      LiveSurface.focusedWindow(pid: pid, frame: frame, in: surfaces, candidates: [tool, window])
    }
    precondition(resolve([inspector, original]) == window)
    precondition(resolve([inspector, original, surface(13)]) == nil)
    precondition(resolve([inspector, surface(11, title: "Changed")]) == nil)
    precondition(resolve([inspector, original], pid: 20) == nil)
    func focused(_ surfaces: [LiveSurface], ax: CGRect? = nil) -> Bool {
      LiveSurface.focused(window, frame: ax ?? frame, in: surfaces)
    }
    precondition(focused([original]))
    precondition(focused([original, surface(21, 90)]))
    precondition(focused([original], ax: frame.offsetBy(dx: 0.5, dy: 0)))
    precondition(!focused([original], ax: frame.offsetBy(dx: 3, dy: 0)))
    precondition(!focused([original, surface(22)]))
    precondition(!focused([]))
    for other in [surface(22), surface(11, 90), surface(title: "Different"), surface(layer: 1),
                  surface(frame: frame.offsetBy(dx: 0, dy: 1))] {
      precondition(!focused([other]))
    }
    let blocker = surface(13, 25, frame: button.offsetBy(dx: 50, dy: 0), layer: 3)
    precondition(LiveSurface.visible(button, in: window, surfaces: [original, blocker]))
    precondition(!LiveSurface.visible(button, in: window, surfaces: [blocker, original]))
    precondition(!LiveSurface.visible(button, in: window, surfaces: [surface(12), original]))
    precondition(!LiveSurface.visible(.zero, in: window, surfaces: [original]))
    precondition(!LiveSurface.visible(button.offsetBy(dx: -121, dy: 0), in: window, surfaces: [original]))
  }

  private static func offers() throws {
    let id = LiveControlPolicy.freshID()
    precondition(id.utf8.count == 12 && id.allSatisfy { $0.isASCII && $0.isHexDigit })
    func target(_ key: String, _ name: String = "7", _ role: String = "AXButton",
                x: CGFloat = 100, canPress: Bool = true) -> LiveTarget {
      LiveTarget(id: key, name: name, role: role, frame: CGRect(x: x, y: 10, width: 50, height: 50),
                 canPress: canPress)
    }
    let original = target(id)
    let other = target("B", "More", canPress: false)
    var offer = LiveOffer<Int>()
    try offer.insert(original, 42)
    try offer.insert(other, 43)
    do {
      try offer.insert(original, 44)
      preconditionFailure("rebound an existing id")
    } catch LiveAccessError.changed {}
    precondition(offer.lookup(original) == 42)
    for impostor in [target("B", "More"), target(id, "9"), target(id, "7", "AXCheckBox"),
                     target(id, x: 101), target(id, canPress: false), target(LiveControlPolicy.freshID())] {
      precondition(offer.lookup(impostor) == nil)
    }
    let handle = try offer.consume(original)
    precondition(handle == 42 && offer.lookup(original) == nil && offer.lookup(other) == nil)
    do {
      _ = try offer.consume(original)
      preconditionFailure("previous approval replayed")
    } catch LiveAccessError.changed {}
    try offer.insert(other, 43)
    do {
      _ = try offer.consume(other)
      preconditionFailure("guidance offered as a press")
    } catch LiveAccessError.guidance {}
    precondition(offer.lookup(other) == nil)
    try offer.insert(original, 42)
    do {
      _ = try offer.consume(target(id, x: 101))
      preconditionFailure("moved control inherited approval")
    } catch LiveAccessError.changed {}
    precondition(offer.lookup(original) == nil)
  }
}
