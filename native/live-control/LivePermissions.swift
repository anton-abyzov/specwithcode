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

/// Ordinary controls in nonactivating panels must work on the first click.
/// Physical approvals and Stop have their own mouse handling.
final class AgentPanelButton: NSButton {
  override func acceptsFirstMouse(for event: NSEvent?) -> Bool { true }
}

/// Live permission state for this process. `snapshot` never prompts; `request` prompts once,
/// serially, from this process, which is the one that captures, listens and posts.
@MainActor
final class LivePermissions {
  var onStop: (() -> Void)?
  var onMode: ((AgentMode) -> Void)?
  var onChange: (() -> Void)?
  var onKeepTyping: (() -> Void)?
  var tapProbe: () -> Bool = { false }
  var screenNeedsRelaunch = false
  private var requested = Set<AgentPermission>()
  private var prompting: AgentPermission?
  private var unavailable = Set<AgentPermission>()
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

  /// Speech Recognition belongs to Apple's recognizer. With the local speech model chosen it is
  /// neither reported as missing nor asked for. As OpenAI's backup it is still reported truthfully
  /// and can be asked for; `AppleSpeechRole` decides whether voice waits for it.
  static var speechNeeded: Bool { AppleSpeechRole.current != .none }

  private static var speechStatus: SFSpeechRecognizerAuthorizationStatus {
    if #available(macOS 14, *) { return LiveAgentSpeech.speechStatus() }
    return SFSpeechRecognizer.authorizationStatus()
  }

  func snapshot() -> AgentPermissionMap {
    let accessibility = AXIsProcessTrusted()
    let screen = CGPreflightScreenCaptureAccess()
    var map: AgentPermissionMap = [
      .microphone: Self.state(av: AVCaptureDevice.authorizationStatus(for: .audio)),
      .speech: Self.speechNeeded ? Self.state(speech: Self.speechStatus) : .notRequired,
      .screen: Self.trust(granted: screen, requested: requested.contains(.screen), relaunch: screenNeedsRelaunch),
      .accessibility: Self.trust(granted: accessibility, requested: requested.contains(.accessibility)),
      .inputMonitoring: Self.inputMonitoring(accessibility: accessibility, listen: CGPreflightListenEventAccess(),
                                             tap: accessibility && tapWorks(),
                                             requested: requested.contains(.inputMonitoring)),
    ]
    for name in unavailable where map[name] != .granted { map[name] = .restricted }
    return map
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
      if Self.speechNeeded, Self.speechStatus == .notDetermined {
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
      guard let self, self.prompting == nil else { return }
      self.prompting = name
      let asked = self.request(name) { [weak self] in
        self?.prompting = nil
        self?.onChange?()
      }
      if !asked {
        self.prompting = nil
        self.unavailable.insert(name)
        self.onChange?()
      }
    }
    panel.onPane = { [weak self] name in self?.openPane(name) }
    panel.onReveal = { [weak self] in _ = self?.revealHost() }
    panel.onStop = { [weak self] in self?.onStop?() }
    panel.onKeepTyping = { [weak self] in self?.onKeepTyping?() }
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
  var onKeepTyping: (() -> Void)?
  var onPane: ((AgentPermission) -> Void)?
  var onReveal: (() -> Void)?
  var onStop: (() -> Void)?
  var onMode: ((AgentMode) -> Void)?
  private var actions: [AgentClosure] = []
  private let body = FlippedView()
  private var previous: (AgentMode, AgentPermissionMap)?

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
    OverlaySharing.register(self)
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
    let button = AgentPanelButton(title: title, target: action, action: #selector(AgentClosure.fire(_:)))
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
    case .restricted: return ("Unavailable on this Mac", .systemRed)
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
    // Polling must not replace a button under the pointer or reset keyboard focus.
    if let previous, previous.0 == mode && previous.1 == map { return }
    previous = (mode, map)
    body.subviews.forEach { $0.removeFromSuperview() }
    actions.removeAll()
    body.layer?.backgroundColor = NSColor.windowBackgroundColor.cgColor
    body.layer?.borderColor = NSColor.separatorColor.cgColor
    let width: CGFloat = 530
    let voiceSetup = AgentPermissionReport.ready(mode, map)
    let heading = NSTextField(labelWithString: voiceSetup ? "Set up voice commands" : "Set up \(AgentNames.name)")
    heading.font = .systemFont(ofSize: 18, weight: .semibold)
    place(heading, 22, 18, width - 44, 24)
    // With OpenAI speech, Speech Recognition is only the backup: it is offered, marked optional.
    let backup = AppleSpeechRole.current == .backup
    let detail = NSTextField(wrappingLabelWithString: voiceSetup
      ? (backup
        ? "Allow the microphone to speak to Persi. OpenAI hears you, and Speech Recognition is an optional backup."
        : "Allow both to speak to Persi. You can keep typing without voice access.")
      : "Persi does what you ask on your screen. Allow the listed permissions to begin. Use the microphone for voice. Press Esc twice to stop.")
    detail.font = .systemFont(ofSize: 13)
    detail.textColor = .secondaryLabelColor
    place(detail, 22, 48, width - 44, 38)
    var y: CGFloat = 94
    var revealNeeded = false
    for name in AgentPermissionReport.checklist(mode, map) {
      let state = map[name] ?? .missing
      let row = NSView()
      row.wantsLayer = true
      row.layer?.backgroundColor = NSColor.controlBackgroundColor.cgColor
      row.layer?.cornerRadius = 12
      place(row, 16, y, width - 32, 60)
      let icon = NSImageView(image: NSImage(systemSymbolName: Self.symbol(name), accessibilityDescription: nil)
        ?? NSImage())
      icon.contentTintColor = state.met ? .systemGreen : .controlAccentColor
      place(icon, 30, y + 18, 24, 24)
      let optional = backup && name == .speech && !state.met
      let title = NSTextField(labelWithString: optional ? "\(name.title) · Optional" : name.title)
      title.font = .systemFont(ofSize: 14, weight: .semibold)
      place(title, 66, y + 9, 272, 20)
      let (label, colour) = Self.text(state)
      let problem = state == .denied || state == .restricted || state == .relaunch
      let status = NSTextField(labelWithString: problem ? label : optional ? "Backup when OpenAI can't hear." : name.purpose)
      status.font = .systemFont(ofSize: 12)
      status.textColor = problem ? colour : .secondaryLabelColor
      place(status, 66, y + 31, 272, 18)
      if state.met {
        let allowed = NSTextField(labelWithString: label)
        allowed.alignment = .right
        allowed.font = .systemFont(ofSize: 13, weight: .medium)
        allowed.textColor = .systemGreen
        place(allowed, width - 148, y + 20, 112, 20)
      } else {
        if name.canReveal { revealNeeded = true }
        if state == .missing {
          let allow = button("Allow", "Ask macOS for \(name.title)") { [weak self] in self?.onRequest?(name) }
          allow.setAccessibilityLabel("Allow \(name.title)")
          allow.bezelColor = .controlAccentColor
          place(allow, width - 102, y + 16, 74, 28)
        }
        let pane = button(state == .missing ? "Settings" : "Open Settings",
                          "Open \(name.title) in System Settings") { [weak self] in self?.onPane?(name) }
        pane.setAccessibilityLabel("Open \(name.title) in System Settings")
        place(pane, width - (state == .missing ? 186 : 148), y + 16, state == .missing ? 76 : 120, 28)
      }
      y += 68
    }
    if revealNeeded {
      let note = NSTextField(wrappingLabelWithString: "Missing from System Settings? Drag the app into the list, then turn it on.")
      note.font = .systemFont(ofSize: 12)
      note.textColor = .secondaryLabelColor
      place(note, 22, y + 5, 310, 38)
      let reveal = button("Show Persi in Finder", "Find the running app") { [weak self] in self?.onReveal?() }
      place(reveal, width - 184, y + 6, 164, 28)
      y += 48
    }
    let stop = button("Stop", AgentNames.stop) { [weak self] in self?.onStop?() }
    place(stop, width - 90, y, 70, 28)
    if voiceSetup {
      let later = button("Keep typing", "Return to typed commands") { [weak self] in
        self?.orderOut(nil)
        self?.onKeepTyping?()
      }
      place(later, 20, y, 140, 28)
    }
    // No mode choice: Persi always acts once the listed permissions are allowed.
    let height = y + 44
    setContentSize(CGSize(width: width, height: height))
    body.frame = CGRect(x: 0, y: 0, width: width, height: height)
  }
}

final class FlippedView: NSView {
  override var isFlipped: Bool { true }
  override var mouseDownCanMoveWindow: Bool { true }
}
