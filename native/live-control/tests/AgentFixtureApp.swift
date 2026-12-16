import AppKit
import Darwin

#if !PERSI_LIVE_FIXTURE
#error("The disposable window is only built by the explicit live test.")
#endif

/// The only app the opt-in live check acts in: a search field, a Search button, a result
/// label, a short list and a Send button, each with an accessibility identifier. It quits when
/// its stdin closes, so the driver never leaves it running.
@MainActor
final class FixtureWindow: NSObject, NSTableViewDataSource, NSTableViewDelegate, NSWindowDelegate {
  let window = NSWindow(contentRect: CGRect(x: 0, y: 0, width: 420, height: 300),
                        styleMask: [.titled, .closable, .resizable], backing: .buffered, defer: false)
  let search = NSSearchField()
  let result = NSTextField(labelWithString: "No results")
  let sent = NSTextField(labelWithString: "")
  private let rows = ["Alpha", "Beta", "Gamma"]

  override init() {
    super.init()
    window.title = "Persi test only · Agent Fixture"
    window.delegate = self
    window.isRestorable = false
    window.collectionBehavior.insert(.fullScreenPrimary)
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

  // A manual close ends the disposable process, even if the driver is
  // still waiting for a helper reply.
  func windowWillClose(_ notification: Notification) { _exit(0) }

  func numberOfRows(in tableView: NSTableView) -> Int { rows.count }

  func tableView(_ tableView: NSTableView, viewFor tableColumn: NSTableColumn?, row: Int) -> NSView? {
    let cell = NSTextField(labelWithString: rows[row])
    cell.setAccessibilityIdentifier("fixture.row.\(row)")
    return cell
  }
}

@main
enum AgentFixtureApp {
  private static func watchOwner(_ owner: pid_t) -> Never {
    var input = pollfd(fd: STDIN_FILENO, events: Int16(POLLIN), revents: 0)
    let until = ProcessInfo.processInfo.systemUptime + 90
    while getppid() == owner && ProcessInfo.processInfo.systemUptime < until {
      let n = poll(&input, 1, 200)
      if n > 0 || (n < 0 && errno != EINTR) { _exit(0) }
    }
    _exit(0)
  }

  static func main() {
    // Never make a window for Finder, a standalone launch, or the offline
    // lifetime test. Only the driver holds the write end of this pipe.
    let args = CommandLine.arguments
    var info = stat()
    guard args.count == 3, let owner = pid_t(args[2]), owner > 1, owner == getppid(),
          fstat(STDIN_FILENO, &info) == 0, info.st_mode & S_IFMT == S_IFIFO,
          args[1] == "--check-lifetime" || (args[1] == "--show-fixture" &&
            ProcessInfo.processInfo.environment["PERSI_AGENT_LIVE"] == "1") else { _exit(64) }
    if args[1] == "--check-lifetime" {
      print("watching")
      fflush(stdout)
      watchOwner(owner)
    }
    DispatchQueue.global(qos: .userInitiated).async { watchOwner(owner) }
    MainActor.assumeIsolated {
      var input = pollfd(fd: STDIN_FILENO, events: Int16(POLLIN), revents: 0)
      guard getppid() == owner, poll(&input, 1, 0) == 0 else { _exit(0) }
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
      guard getppid() == owner, poll(&input, 1, 0) == 0 else { _exit(0) }
      fixture.window.makeKeyAndOrderFront(nil)
      app.activate(ignoringOtherApps: true)
      withExtendedLifetime(fixture) { app.run() }
    }
  }
}
