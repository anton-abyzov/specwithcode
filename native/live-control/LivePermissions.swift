import AppKit
import ApplicationServices
import AVFoundation
import CoreGraphics
import Speech

/// A button action held as a closure. The checklist and companion keep these alive.
final class AgentClosure: NSObject {
  let run: () -> Void
  init(_ run: @escaping () -> Void) { self.run = run }
  @objc func fire(_ sender: Any?) { run() }
}

/// Live permission state for this process. `snapshot` never prompts; `request` prompts once,
/// serially, from this process, which is the one that captures, listens and posts.
@MainActor
final class LivePermissions {
  var onStop: (() -> Void)?
  var onMode: ((AgentMode) -> Void)?
  var onChange: (() -> Void)?
  var tapProbe: () -> Bool = { false }
  var screenNeedsRelaunch = false
  private var requested = Set<AgentPermission>()
  private var probe: (at: TimeInterval, ok: Bool)?
  private var checklist: ChecklistPanel?

  var checklistVisible: Bool { checklist?.isVisible == true }

  nonisolated static func state(av: AVAuthorizationStatus) -> AgentPermissionState {
    switch av {
    case .authorized: return .granted
    case .denied: return .denied
    case .restricted: return .restricted
    default: return .missing
    }
  }

  nonisolated static func state(speech: SFSpeechRecognizerAuthorizationStatus) -> AgentPermissionState {
    switch speech {
    case .authorized: return .granted
    case .denied: return .denied
    case .restricted: return .restricted
    default: return .missing
    }
  }

  /// Screen Recording and Accessibility cannot tell "never asked" from "declined" without
  /// prompting, so a request made in this session is what marks a decline.
  nonisolated static func trust(granted: Bool, requested: Bool, relaunch: Bool = false) -> AgentPermissionState {
    if granted { return relaunch ? .relaunch : .granted }
    return requested ? .denied : .missing
  }

  /// Input Monitoring counts only when the listen-only tap cannot be created without it. Without
  /// Accessibility it is the only grant that runs the tap, so it is missing until allowed.
  nonisolated static func inputMonitoring(accessibility: Bool, listen: Bool, tap: Bool, requested: Bool) -> AgentPermissionState {
    guard accessibility else { return listen ? .granted : (requested ? .denied : .missing) }
    if tap { return listen ? .granted : .notRequired }
    if listen { return .relaunch }
    return requested ? .denied : .missing
  }

  nonisolated static func paneURL(_ name: AgentPermission) -> URL {
    let anchor: String
    switch name {
    case .microphone: anchor = "Privacy_Microphone"
    case .speech: anchor = "Privacy_SpeechRecognition"
    case .screen: anchor = "Privacy_ScreenCapture"
    case .accessibility: anchor = "Privacy_Accessibility"
    case .inputMonitoring: anchor = "Privacy_ListenEvent"
    }
    return URL(string: "x-apple.systempreferences:com.apple.preference.security?\(anchor)")!
  }

  private func tapWorks() -> Bool {
    let now = ProcessInfo.processInfo.systemUptime
    if let probe, now - probe.at < 3 { return probe.ok }
    let ok = tapProbe()
    probe = (now, ok)
    return ok
  }

  func snapshot() -> AgentPermissionMap {
    let accessibility = AXIsProcessTrusted()
    let screen = CGPreflightScreenCaptureAccess()
    return [
      .microphone: Self.state(av: AVCaptureDevice.authorizationStatus(for: .audio)),
      .speech: Self.state(speech: SFSpeechRecognizer.authorizationStatus()),
      .screen: Self.trust(granted: screen, requested: requested.contains(.screen), relaunch: screenNeedsRelaunch),
      .accessibility: Self.trust(granted: accessibility, requested: requested.contains(.accessibility)),
      .inputMonitoring: Self.inputMonitoring(accessibility: accessibility, listen: CGPreflightListenEventAccess(),
                                             tap: accessibility && tapWorks(),
                                             requested: requested.contains(.inputMonitoring)),
    ]
  }

  /// False when this process cannot ask safely (a host without usage strings would be killed).
  func request(_ name: AgentPermission, completion: @escaping () -> Void) -> Bool {
    requested.insert(name)
    probe = nil
    let done = { DispatchQueue.main.async { completion() } }
    switch name {
    case .microphone:
      guard LiveSpeech.hostDeclaresVoice() else { return false }
      if AVCaptureDevice.authorizationStatus(for: .audio) == .notDetermined {
        AVCaptureDevice.requestAccess(for: .audio) { _ in done() }
      } else { done() }
    case .speech:
      guard LiveSpeech.hostDeclaresVoice() else { return false }
      if SFSpeechRecognizer.authorizationStatus() == .notDetermined {
        SFSpeechRecognizer.requestAuthorization { _ in done() }
      } else { done() }
    case .screen:
      _ = CGRequestScreenCaptureAccess()
      done()
    case .accessibility:
      let options = [kAXTrustedCheckOptionPrompt.takeUnretainedValue() as String: true]
      _ = AXIsProcessTrustedWithOptions(options as CFDictionary)
      done()
    case .inputMonitoring:
      _ = CGRequestListenEventAccess()
      done()
    }
    return true
  }

  func openPane(_ name: AgentPermission) { NSWorkspace.shared.open(Self.paneURL(name)) }

  /// Shows the running host app in Finder so it can be dragged into the list.
  func revealHost() -> Bool {
    guard let url = AgentExclusions.host else { return false }
    NSWorkspace.shared.activateFileViewerSelecting([url])
    return true
  }

  func showChecklist(mode: AgentMode, map: AgentPermissionMap) {
    let panel = checklist ?? ChecklistPanel()
    checklist = panel
    panel.onRequest = { [weak self] name in
      _ = self?.request(name) { self?.onChange?() }
    }
    panel.onPane = { [weak self] name in self?.openPane(name) }
    panel.onReveal = { [weak self] in _ = self?.revealHost() }
    panel.onStop = { [weak self] in self?.onStop?() }
    panel.onMode = { [weak self] mode in self?.onMode?(mode) }
    panel.render(mode: mode, map: map)
    if let screen = NSScreen.screens.first(where: { NSMouseInRect(NSEvent.mouseLocation, $0.frame, false) })
      ?? NSScreen.main {
      let area = screen.visibleFrame
      panel.setFrameOrigin(CGPoint(x: area.midX - panel.frame.width / 2, y: area.midY - panel.frame.height / 2))
    }
    panel.orderFrontRegardless()
  }

  func updateChecklist(mode: AgentMode, map: AgentPermissionMap) {
    guard let checklist, checklist.isVisible else { return }
    checklist.render(mode: mode, map: map)
  }

  func hideChecklist() { checklist?.orderOut(nil) }
}

/// One live row per permission the mode needs. Never automates a grant.
private final class ChecklistPanel: NSPanel {
  var onRequest: ((AgentPermission) -> Void)?
  var onPane: ((AgentPermission) -> Void)?
  var onReveal: (() -> Void)?
  var onStop: (() -> Void)?
  var onMode: ((AgentMode) -> Void)?
  private var actions: [AgentClosure] = []
  private let body = FlippedView()

  override var canBecomeKey: Bool { true }

  init() {
    super.init(contentRect: CGRect(x: 0, y: 0, width: 520, height: 300), styleMask: [.borderless, .nonactivatingPanel],
               backing: .buffered, defer: true)
    isFloatingPanel = true
    becomesKeyOnlyIfNeeded = true
    hidesOnDeactivate = false
    isReleasedWhenClosed = false
    isMovableByWindowBackground = true
    level = .floating
    isOpaque = false
    backgroundColor = .clear
    hasShadow = true
    sharingType = .none
    animationBehavior = .none
    collectionBehavior = [.fullScreenAuxiliary, .moveToActiveSpace]
    title = AgentNames.name
    body.wantsLayer = true
    body.layer?.cornerRadius = 16
    body.layer?.masksToBounds = true
    body.layer?.borderWidth = 1
    contentView = body
  }

  private func button(_ title: String, _ help: String, _ run: @escaping () -> Void) -> NSButton {
    let action = AgentClosure(run)
    actions.append(action)
    let button = NSButton(title: title, target: action, action: #selector(AgentClosure.fire(_:)))
    button.bezelStyle = .rounded
    button.controlSize = .small
    button.font = .systemFont(ofSize: 12, weight: .medium)
    button.toolTip = help
    return button
  }

  private func place(_ view: NSView, _ x: CGFloat, _ y: CGFloat, _ width: CGFloat, _ height: CGFloat) {
    view.frame = CGRect(x: x, y: y, width: width, height: height)
    body.addSubview(view)
  }

  private static func text(_ state: AgentPermissionState) -> (String, NSColor) {
    switch state {
    case .granted: return ("Allowed", .systemGreen)
    case .notRequired: return ("Not needed", .secondaryLabelColor)
    case .missing: return ("Not allowed yet", .systemOrange)
    case .denied: return ("Turned off", .systemRed)
    case .restricted: return ("Blocked by a profile", .systemRed)
    case .relaunch: return ("Quit and reopen Persi", .systemOrange)
    }
  }

  private static func symbol(_ name: AgentPermission) -> String {
    switch name {
    case .microphone: return "mic"
    case .speech: return "waveform"
    case .screen: return "rectangle.dashed.badge.record"
    case .accessibility: return "accessibility"
    case .inputMonitoring: return "keyboard"
    }
  }

  func render(mode: AgentMode, map: AgentPermissionMap) {
    body.subviews.forEach { $0.removeFromSuperview() }
    actions.removeAll()
    body.layer?.backgroundColor = NSColor.windowBackgroundColor.cgColor
    body.layer?.borderColor = NSColor.separatorColor.cgColor
    let width: CGFloat = 520
    let heading = NSTextField(labelWithString: "\(AgentNames.name) needs these permissions")
    heading.font = .systemFont(ofSize: 16, weight: .semibold)
    place(heading, 20, 16, width - 40, 22)
    let detail = NSTextField(wrappingLabelWithString:
      "\(mode.title) mode. Nothing is captured or heard until every row is allowed.")
    detail.font = .systemFont(ofSize: 12)
    detail.textColor = .secondaryLabelColor
    place(detail, 20, 40, width - 40, 32)
    var y: CGFloat = 80
    for name in mode.required {
      let state = map[name] ?? .missing
      let icon = NSImageView(image: NSImage(systemSymbolName: Self.symbol(name), accessibilityDescription: nil)
        ?? NSImage())
      icon.contentTintColor = .systemIndigo
      place(icon, 20, y + 6, 22, 22)
      let title = NSTextField(labelWithString: name.title)
      title.font = .systemFont(ofSize: 13, weight: .medium)
      place(title, 50, y, 170, 18)
      let (label, colour) = Self.text(state)
      let status = NSTextField(labelWithString: label)
      status.font = .systemFont(ofSize: 12)
      status.textColor = colour
      place(status, 50, y + 18, 170, 16)
      var x = width - 20
      if name.canReveal {
        let reveal = button("Show Persi in Finder", "Show the running Persi app so you can drag it into the list") {
          [weak self] in self?.onReveal?()
        }
        x -= 150
        place(reveal, x, y + 4, 150, 26)
      }
      let pane = button("Open Settings", "Open the \(name.title) list in System Settings") { [weak self] in
        self?.onPane?(name)
      }
      x -= 112
      place(pane, x, y + 4, 106, 26)
      if state == .missing {
        let allow = button("Allow", "Ask macOS for \(name.title)") { [weak self] in self?.onRequest?(name) }
        x -= 70
        place(allow, x, y + 4, 64, 26)
      }
      y += 44
    }
    let note = NSTextField(wrappingLabelWithString:
      "In System Settings, drag Persi from Finder into the list and switch it on. Some changes need Persi to quit and reopen.")
    note.font = .systemFont(ofSize: 11)
    note.textColor = .secondaryLabelColor
    place(note, 20, y + 4, width - 40, 30)
    y += 44
    let stop = button("Stop", AgentNames.stop) { [weak self] in self?.onStop?() }
    place(stop, width - 90, y, 70, 28)
    let possible = AgentPermissionReport.possibleModes(map)
    var left: CGFloat = 20
    for option in possible where option != mode {
      let use = button("Use \(option.title) instead", "Start in \(option.title) mode with the permissions you have") {
        [weak self] in self?.onMode?(option)
      }
      place(use, left, y, 170, 28)
      left += 178
    }
    let height = y + 44
    setContentSize(CGSize(width: width, height: height))
    body.frame = CGRect(x: 0, y: 0, width: width, height: height)
  }
}

final class FlippedView: NSView {
  override var isFlipped: Bool { true }
  override var mouseDownCanMoveWindow: Bool { true }
}
