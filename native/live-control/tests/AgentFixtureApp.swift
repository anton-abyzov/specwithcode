import AppKit

/// The only app the opt-in live check acts in: a search field, a Search button, a result
/// label, a short list and a Send button, each with an accessibility identifier. It quits when
/// its stdin closes, so the driver never leaves it running.
@MainActor
final class FixtureWindow: NSObject, NSTableViewDataSource, NSTableViewDelegate {
  let window = NSWindow(contentRect: CGRect(x: 0, y: 0, width: 420, height: 300),
                        styleMask: [.titled, .closable], backing: .buffered, defer: false)
  let search = NSSearchField()
  let result = NSTextField(labelWithString: "No results")
  let sent = NSTextField(labelWithString: "")
  private let rows = ["Alpha", "Beta", "Gamma"]

  override init() {
    super.init()
    window.title = "Agent Fixture"
    window.isReleasedWhenClosed = false
    let view = NSView(frame: window.contentLayoutRect)
    window.contentView = view

    search.frame = CGRect(x: 20, y: 250, width: 260, height: 24)
    search.placeholderString = "Search fixture"
    search.setAccessibilityIdentifier("fixture.search")
    search.sendsSearchStringImmediately = false
    search.sendsWholeSearchString = true
    view.addSubview(search)

    let button = NSButton(title: "Search", target: self, action: #selector(runSearch))
    button.frame = CGRect(x: 290, y: 248, width: 110, height: 28)
    button.bezelStyle = .rounded
    button.setAccessibilityIdentifier("fixture.searchButton")
    view.addSubview(button)

    result.frame = CGRect(x: 20, y: 215, width: 380, height: 20)
    result.setAccessibilityIdentifier("fixture.result")
    view.addSubview(result)

    let table = NSTableView()
    table.addTableColumn(NSTableColumn(identifier: NSUserInterfaceItemIdentifier("name")))
    table.headerView = nil
    table.dataSource = self
    table.delegate = self
    table.setAccessibilityIdentifier("fixture.list")
    let scroll = NSScrollView(frame: CGRect(x: 20, y: 70, width: 380, height: 130))
    scroll.documentView = table
    scroll.hasVerticalScroller = true
    view.addSubview(scroll)

    let send = NSButton(title: "Send", target: self, action: #selector(runSend))
    send.frame = CGRect(x: 290, y: 20, width: 110, height: 28)
    send.bezelStyle = .rounded
    send.setAccessibilityIdentifier("fixture.send")
    view.addSubview(send)

    sent.frame = CGRect(x: 20, y: 24, width: 260, height: 20)
    sent.setAccessibilityIdentifier("fixture.sent")
    view.addSubview(sent)
  }

  @objc func runSearch() {
    let query = search.stringValue.trimmingCharacters(in: .whitespacesAndNewlines)
    result.stringValue = query.isEmpty ? "No results" : "Results for \(query)"
  }

  @objc func runSend() { sent.stringValue = "Sent" }

  func numberOfRows(in tableView: NSTableView) -> Int { rows.count }

  func tableView(_ tableView: NSTableView, viewFor tableColumn: NSTableColumn?, row: Int) -> NSView? {
    let cell = NSTextField(labelWithString: rows[row])
    cell.setAccessibilityIdentifier("fixture.row.\(row)")
    return cell
  }
}

@main
enum AgentFixtureApp {
  static func main() {
    DispatchQueue.global(qos: .userInitiated).async {
      var byte: UInt8 = 0
      while read(STDIN_FILENO, &byte, 1) < 0 && errno == EINTR {}
      exit(0)
    }
    MainActor.assumeIsolated {
      let app = NSApplication.shared
      app.setActivationPolicy(.regular)
      let fixture = FixtureWindow()
      // The helper observes the display under the pointer, so open there.
      let mouse = NSEvent.mouseLocation
      if let area = (NSScreen.screens.first { NSMouseInRect(mouse, $0.frame, false) } ?? NSScreen.main)?.visibleFrame {
        let size = fixture.window.frame.size
        fixture.window.setFrameOrigin(CGPoint(x: area.midX - size.width / 2, y: area.midY - size.height / 2))
      } else {
        fixture.window.center()
      }
      fixture.window.makeKeyAndOrderFront(nil)
      app.activate(ignoringOtherApps: true)
      withExtendedLifetime(fixture) { app.run() }
    }
  }
}
