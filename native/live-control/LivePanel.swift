import AppKit
import ApplicationServices
import Darwin

/// stdin is only a lifetime signal. Check for EOF before showing anything
/// and again before sensitive actions, in addition to the blocking reader.
enum LiveParent {
  static func connected(_ descriptor: Int32 = STDIN_FILENO) -> Bool {
    guard descriptor >= 0, isatty(descriptor) == 0 else { return false }
    var input = pollfd(fd: descriptor, events: Int16(POLLIN), revents: 0)
    return poll(&input, 1, 0) == 0
  }
}

/// Retire old async callbacks, answers and approvals together. A copied
/// challenge never survives a second submission or gets a newer scan.
struct LiveCycle {
  enum Phase { case idle, listening, searching, preview, reply, marked }
  private(set) var revision = 0
  private(set) var phase: Phase = .idle
  private(set) var expires: TimeInterval = .infinity
  private(set) var target: LiveTarget?
  private(set) var choices: [LiveTarget] = []

  mutating func reset() {
    revision += 1
    phase = .idle
    expires = .infinity
    target = nil
    choices = []
  }

  mutating func begin(_ phase: Phase, now: TimeInterval, choices: [LiveTarget] = []) {
    reset()
    self.phase = phase
    self.choices = choices
    expires = now + (phase == .preview ? 120 : 30)
  }

  func current(_ token: Int, now: TimeInterval) -> Bool {
    revision == token && phase != .idle && now < expires
  }

  mutating func beganAudio(_ token: Int, now: TimeInterval) -> Bool {
    guard phase == .listening && current(token, now: now) else { return false }
    expires = now + 15
    return true
  }

  mutating func copied(now: TimeInterval) -> Bool {
    guard phase == .preview, now < expires else { reset(); return false }
    phase = .reply
    revision += 1
    return true
  }

  mutating func sendOnce(now: TimeInterval) -> [LiveTarget]? {
    guard phase == .preview, now < expires else { reset(); return nil }
    let offered = choices
    let deadline = expires
    begin(.searching, now: now)
    expires = min(deadline, now + 4)
    return offered
  }

  mutating func answer(_ text: String, now: TimeInterval) -> LiveTarget? {
    defer { reset() }
    guard phase == .reply, now < expires else { return nil }
    return LiveResolver.answer(text, targets: choices)
  }

  mutating func mark(_ target: LiveTarget, now: TimeInterval) {
    reset()
    phase = .marked
    expires = now + 15
    self.target = target
  }

  mutating func consumePress(now: TimeInterval) -> LiveTarget? {
    defer { reset() }
    guard phase == .marked, now < expires, let target, target.canPress else { return nil }
    return target
  }
}

/// The app receiving an AX action must stay frontmost while the panel accepts
/// text. A standalone accessory has no application menu for standard editing.
final class LivePanel: NSPanel {
  static let size = CGSize(width: 484, height: 236)
  static let extra: CGFloat = 228
  let body = LiveControls(frame: CGRect(origin: .zero, size: size))

  override var canBecomeKey: Bool { true }
  override var canBecomeMain: Bool { false }

  init() {
    super.init(contentRect: body.bounds, styleMask: [.borderless, .nonactivatingPanel],
               backing: .buffered, defer: true)
    isFloatingPanel = true
    becomesKeyOnlyIfNeeded = true
    isMovableByWindowBackground = true
    isReleasedWhenClosed = false
    isRestorable = false
    hidesOnDeactivate = false
    hasShadow = true
    level = .floating
    isOpaque = false
    backgroundColor = .clear
    OverlaySharing.register(self)
    animationBehavior = .none
    collectionBehavior = [.fullScreenAuxiliary, .transient, .moveToActiveSpace]
    title = "Persi Live Control"
    contentView = body
    initialFirstResponder = body.input
  }

  func expand(_ expanded: Bool) {
    let height = Self.size.height + (expanded ? Self.extra : 0)
    guard frame.height != height else { return }
    let bottom = max(screen?.visibleFrame.minY ?? frame.maxY - height, frame.maxY - height)
    let rect = NSRect(x: frame.minX, y: bottom, width: frame.width, height: height)
    setFrame(rect, display: true)
  }

  override func performKeyEquivalent(with event: NSEvent) -> Bool {
    if event.modifierFlags.intersection(.deviceIndependentFlagsMask).subtracting(.capsLock) == .command,
       let text = firstResponder as? NSText {
      switch event.charactersIgnoringModifiers?.lowercased() {
      case "v": text.paste(nil)
      case "x": text.cut(nil)
      case "a": text.selectAll(nil)
      case "c": text.copy(nil)
      default: return super.performKeyEquivalent(with: event)
      }
      return true
    }
    return super.performKeyEquivalent(with: event)
  }
}

/// The bottom row has a fixed location for the proposal. The only resize is
/// an explicit expansion to review the exact text being copied.
final class LiveControls: NSView {
  override var isFlipped: Bool { true }
  override var mouseDownCanMoveWindow: Bool { true }
  let windows = NSPopUpButton()
  let refresh = NSButton()
  let show = LocalButton()
  let input = NSTextField()
  let microphone = LocalButton()
  let find = NSButton()
  let model = NSButton(checkboxWithTitle: "On-device model", target: nil, action: nil)
  let other = NSButton()
  let press = LocalButton()
  let allow = LocalButton()
  let stop = NSButton()
  let compact = NSButton()
  let askProject = NSButton()
  let copyQuestion = LocalButton()
  let destination = NSPopUpButton()
  private(set) var engine = LiveEngine.manual
  let preview = NSScrollView()
  let question = NSTextView()
  private let title = NSTextField(labelWithString: "")
  private let detail = NSTextField(wrappingLabelWithString: "")
  private let symbol = NSImageView()
  private let notice = NSTextField(labelWithString: "Copies the text above to your Mac clipboard.")
  private let rule = NSBox()
  private let caption = NSTextField(labelWithString: "Live Control")
  private let logo = NSImageView()

  required init?(coder: NSCoder) { fatalError("Live Control does not use a storyboard.") }

  private func place(_ view: NSView, _ x: CGFloat, _ y: CGFloat, _ width: CGFloat, _ height: CGFloat) {
    view.frame = CGRect(x: x, y: y, width: width, height: height)
    addSubview(view)
  }

  private func button(_ button: NSButton, _ label: String, _ icon: String?, _ help: String) {
    button.title = label
    button.toolTip = help
    button.setAccessibilityLabel(label.isEmpty ? help : label)
    button.bezelStyle = .rounded
    button.setButtonType(.momentaryPushIn)
    button.font = .systemFont(ofSize: 13, weight: .medium)
    if let icon {
      button.image = NSImage(systemSymbolName: icon, accessibilityDescription: nil)
      button.imagePosition = label.isEmpty ? .imageOnly : .imageLeading
    }
  }

  override init(frame: NSRect) {
    super.init(frame: frame)
    wantsLayer = true
    layer?.cornerRadius = 16
    layer?.masksToBounds = true
    layer?.borderWidth = 1
    logo.image = NSImage(systemSymbolName: "viewfinder", accessibilityDescription: nil)
    logo.symbolConfiguration = NSImage.SymbolConfiguration(pointSize: 19, weight: .semibold)
    logo.contentTintColor = .systemIndigo
    place(logo, 17, 12, 24, 24)
    caption.font = .systemFont(ofSize: 16, weight: .semibold)
    caption.toolTip = "Persi  ·  File › Live Control…  ⌃⌘L"
    place(caption, 49, 13, 104, 23)
    button(askProject, "Ask Persi", "bubble.left", "Close Live Control and ask Persi in the current project")
    askProject.bezelStyle = .rounded
    place(askProject, 151, 8, 103, 32)
    button(compact, "Compact", "menubar.arrow.up.rectangle", "Return to the floating voice control")
    compact.isBordered = false
    place(compact, 256, 8, 105, 32)
    button(stop, "Stop  esc", "stop.fill", "End Live Control (Escape)")
    stop.contentTintColor = .systemRed
    place(stop, 366, 8, 101, 32)

    windows.setAccessibilityLabel("Choose a window on this Mac")
    windows.cell?.lineBreakMode = .byTruncatingMiddle
    windows.autoenablesItems = false
    place(windows, 17, 46, 316, 32)
    button(show, "Show", nil, "Bring the selected app forward")
    place(show, 341, 46, 74, 32)
    button(refresh, "", "arrow.clockwise", "Refresh window list")
    place(refresh, 423, 46, 44, 32)

    input.placeholderString = "Name a control, like “Zoom In”"
    input.setAccessibilityLabel("Request or model reply")
    input.bezelStyle = .roundedBezel
    input.usesSingleLineMode = true
    input.lineBreakMode = .byTruncatingTail
    input.controlSize = .large
    input.font = .systemFont(ofSize: 14)
    input.isAutomaticTextCompletionEnabled = false
    place(input, 17, 86, 266, 32)
    button(microphone, "Speak", "mic", "Listen once using on-device speech")
    place(microphone, 291, 86, 94, 32)
    button(find, "Find", "return", "Point to one control (Return)")
    place(find, 393, 86, 74, 32)

    model.controlSize = .small
    model.font = .systemFont(ofSize: 12)
    model.toolTip = "Use Apple’s on-device model if an exact name does not match."
    place(model, 17, 129, 248, 22)
    button(other, "Ask another model…", nil, "Review a one-time question for another model")
    other.isBordered = false
    other.contentTintColor = .controlAccentColor
    other.alignment = .right
    place(other, 271, 126, 195, 26)

    rule.boxType = .separator
    place(rule, 0, 163, 484, 1)
    symbol.symbolConfiguration = NSImage.SymbolConfiguration(pointSize: 16, weight: .medium)
    place(symbol, 17, 177, 21, 21)
    title.font = .systemFont(ofSize: 13, weight: .semibold)
    title.lineBreakMode = .byTruncatingTail
    place(title, 46, 178, 321, 19)
    detail.font = .systemFont(ofSize: 12)
    detail.textColor = .secondaryLabelColor
    detail.maximumNumberOfLines = 2
    place(detail, 46, 197, 420, 34)
    press.confirmation = true
    button(press, "Press", "hand.tap", "Press once with a direct click on this Mac")
    press.bezelColor = .controlAccentColor
    place(press, 367, 182, 100, 36)
    button(allow, "Allow…", nil, "Request Accessibility permission for this Mac")
    place(allow, 367, 182, 100, 36)

    question.isEditable = false
    question.isSelectable = true
    question.isRichText = false
    question.isVerticallyResizable = true
    question.isHorizontallyResizable = false
    question.font = .monospacedSystemFont(ofSize: 11, weight: .regular)
    question.textContainerInset = NSSize(width: 6, height: 6)
    question.textContainer?.widthTracksTextView = true
    question.autoresizingMask = [.width]
    preview.hasVerticalScroller = true
    preview.borderType = .bezelBorder
    place(preview, 17, 240, 450, 142)
    question.frame = preview.contentView.bounds
    preview.documentView = question
    notice.font = .systemFont(ofSize: 11)
    notice.textColor = .secondaryLabelColor
    place(notice, 18, 388, 448, 20)
    destination.setAccessibilityLabel("Model for this question")
    destination.addItem(withTitle: LiveEngine.manual.title)
    place(destination, 17, 414, 266, 32)
    button(copyQuestion, "Copy question", "doc.on.doc", "Copy this question to the Mac clipboard")
    place(copyQuestion, 292, 414, 175, 32)
    revealQuestion(false)
    status("Choose a window", "Open Calculator or Preview, then refresh the window list.")
  }

  override func updateLayer() {
    layer?.backgroundColor = NSColor.windowBackgroundColor.cgColor
    layer?.borderColor = NSColor.separatorColor.cgColor
  }

  override var wantsUpdateLayer: Bool { true }

  override func viewDidChangeEffectiveAppearance() {
    super.viewDidChangeEffectiveAppearance()
    needsDisplay = true
  }

  func revealQuestion(_ visible: Bool) {
    for view: NSView in [preview, notice, destination, copyQuestion] { view.isHidden = !visible }
    if visible { setDestination(.manual) } else { question.string = "" }
  }

  func setDestination(_ value: LiveEngine) {
    engine = value
    destination.selectItem(withTitle: value.title)
    notice.stringValue = value.notice
    notice.toolTip = value.notice
    let manual = value == .manual
    copyQuestion.title = manual ? "Copy question" : "Send once"
    copyQuestion.image = NSImage(systemSymbolName: manual ? "doc.on.doc" : "paperplane", accessibilityDescription: nil)
    copyQuestion.toolTip = value.notice
    copyQuestion.setAccessibilityLabel(manual ? "Copy question" : "Send once to " + value.title)
    copyQuestion.confirmation = !manual
    copyQuestion.arm()
  }

  func status(_ heading: String, _ message: String, icon: String = "info.circle",
              color: NSColor = .secondaryLabelColor, action: LocalButton? = nil) {
    title.stringValue = heading
    title.toolTip = heading
    detail.stringValue = message
    detail.toolTip = message
    symbol.image = NSImage(systemSymbolName: icon, accessibilityDescription: nil)
    symbol.contentTintColor = color
    press.isHidden = action !== press
    allow.isHidden = action !== allow
    detail.frame.size.width = action == nil ? 420 : 316
    action?.arm()
  }

  func mark(_ target: LiveTarget) {
    let message = target.canPress ? "Check the outline. Click Press once on this Mac."
      : "Guidance only. Use this control yourself in the app."
    status(target.name, message, icon: "scope", color: .systemIndigo, action: target.canPress ? press : nil)
  }

  func rejectedClick() {
    // Keep the control name, Allow button and single-use challenge intact.
    detail.stringValue = "Try one direct click on this Mac. Remapped clicks may be blocked."
    detail.toolTip = detail.stringValue
  }
}

/// No agent IPC. All callbacks end at this main-thread controller.
@MainActor
final class LiveController: NSObject, NSWindowDelegate, NSTextFieldDelegate {
  private let panel = LivePanel()
  private let hud = LiveHUD()
  private var session = LiveVoiceSession()
  private var previewHint: String?
  private var ui: LiveControls { panel.body }
  private let ring = LiveOverlay()
  private let access = LiveAccess()
  private let speech = LiveSpeech()
  private let selection = LiveSelection()
  private var cycle = LiveCycle()
  private var selected: LiveWindow?
  private var work: Task<Void, Never>?
  private var activation: DispatchWorkItem?
  private var checkingOutline = false
  private var timer: Timer?
  private var localEscape: Any?
  private var globalEscape: Any?
  private var stopped = false
  private var useAppleModel = false
  private var now: TimeInterval { ProcessInfo.processInfo.systemUptime }

  static func unlocked(_ session: [String: Any]?) -> Bool {
    guard let session, session["kCGSSessionOnConsoleKey"] as? Bool == true,
          session["kCGSessionLoginDoneKey"] as? Bool == true else { return false }
    return session["CGSSessionScreenIsLocked"] == nil || session["CGSSessionScreenIsLocked"] as? Bool == false
  }

  private func active() -> Bool {
    guard !stopped else { return false }
    let front = NSWorkspace.shared.frontmostApplication?.bundleIdentifier
    guard LiveParent.connected(), Self.unlocked(CGSessionCopyCurrentDictionary() as? [String: Any]),
          front != "com.apple.loginwindow", front?.hasPrefix("com.apple.ScreenSaver.") != true
    else { stop(); return false }
    return true
  }

  func start() {
    guard active() else { return }
    let center = NSWorkspace.shared.notificationCenter
    for name in [NSWorkspace.willSleepNotification, NSWorkspace.screensDidSleepNotification,
                 NSWorkspace.sessionDidResignActiveNotification, NSWorkspace.willPowerOffNotification] {
      center.addObserver(self, selector: #selector(closeSession(_:)), name: name, object: nil)
    }
    for name in ["com.apple.screenIsLocked", "com.apple.screensaver.didstart"] {
      DistributedNotificationCenter.default().addObserver(
        self, selector: #selector(closeSession(_:)), name: Notification.Name(name), object: nil)
    }
    center.addObserver(self, selector: #selector(spaceChanged(_:)),
                       name: NSWorkspace.activeSpaceDidChangeNotification, object: nil)
    center.addObserver(self, selector: #selector(appChanged(_:)),
                       name: NSWorkspace.didActivateApplicationNotification, object: nil)
    NotificationCenter.default.addObserver(self, selector: #selector(closeSession(_:)),
      name: NSApplication.didChangeScreenParametersNotification, object: nil)
    localEscape = NSEvent.addLocalMonitorForEvents(matching: .keyDown) { [weak self] event in
      if event.keyCode == 53 { self?.stop(); return nil }
      return event
    }
    installEscape()
    panel.delegate = self
    ui.input.delegate = self
    ui.input.cell?.sendsActionOnEndEditing = false
    ui.input.target = self
    ui.input.action = #selector(find)
    ui.windows.target = self
    ui.windows.action = #selector(pick)
    ui.refresh.target = self
    ui.refresh.action = #selector(refresh)
    ui.show.clicked = { [weak self] in self?.bringForward() }
    ui.stop.target = self
    ui.stop.action = #selector(stop)
    ui.askProject.target = self
    ui.askProject.action = #selector(openProject)
    ui.compact.target = self
    ui.compact.action = #selector(compact)
    hud.onOpen = { [weak self] in self?.expandHUD() }
    hud.onListen = { [weak self] in self?.startSession() }
    hud.onStop = { [weak self] in self?.stop() }
    hud.onReject = { [weak self] in self?.expandHUD(); self?.ui.rejectedClick() }
    ui.microphone.clicked = { [weak self] in self?.listen() }
    ui.microphone.stopOnDown = { [weak self] in
      guard let self, self.cycle.phase == .listening else { return false }
      self.listen()
      return true
    }
    ui.find.target = self
    ui.find.action = #selector(find)
    ui.model.target = self
    ui.model.action = #selector(changeModel)
    ui.other.target = self
    ui.other.action = #selector(otherModel)
    if selection.available {
      ui.destination.addItems(withTitles: LiveEngine.allCases.dropFirst().map(\.title))
    }
    ui.destination.target = self
    ui.destination.action = #selector(changeDestination)
    ui.copyQuestion.clicked = { [weak self] in self?.submitQuestion() }
    ui.press.clicked = { [weak self] in self?.press() }
    ui.allow.clicked = { [weak self] in self?.allow() }
    for button in [ui.microphone, ui.show, ui.allow, ui.copyQuestion, ui.press] {
      button.arm()
      button.rejected = { [weak self] in self?.ui.rejectedClick() }
    }
    useAppleModel = LiveResolver.modelAvailable
    ui.model.state = useAppleModel ? .on : .off
    if !useAppleModel { ui.model.title = "On-device model unavailable" }
    if let screen = NSScreen.screens.first(where: { $0.frame.contains(NSEvent.mouseLocation) }) {
      let area = screen.visibleFrame.insetBy(dx: 18, dy: 18)
      panel.setFrameTopLeftPoint(NSPoint(x: area.maxX - panel.frame.width, y: area.maxY))
    } else { panel.center() }
    refresh()
    hud.show(.ready)
    timer = Timer(timeInterval: 0.4, target: self, selector: #selector(checkSession),
                  userInfo: nil, repeats: true)
    if let timer { RunLoop.main.add(timer, forMode: .common) }
  }

  /// Resolve only the current foreground window. Do not activate the first
  /// window in the list or start capture while a picker or permission is open.
  private func pinForeground() -> Bool {
    refresh()
    guard AXIsProcessTrusted(), let pid = NSWorkspace.shared.frontmostApplication?.processIdentifier else {
      return false
    }
    let items = ui.windows.itemArray
    let candidates = items.compactMap { $0.representedObject as? LiveWindow }
    guard let window = access.focusedWindow(pid: pid, candidates: candidates),
          let item = items.first(where: { ($0.representedObject as? LiveWindow) == window }) else { return false }
    ui.windows.select(item)
    selected = window
    update()
    return true
  }

  private func expandHUD() {
    guard active() else { return }
    if cycle.phase == .marked {
      panel.orderFrontRegardless()
      return
    }
    if cycle.phase != .idle {
      retry("Type a request or check the model options.",
            title: cycle.phase == .listening ? "Microphone off" : "Request cancelled")
      return
    }
    let pinned = pinForeground()
    panel.orderFrontRegardless()
    if pinned { focusInput() }
  }

  private func startSession() {
    guard active(), cycle.phase == .idle, !panel.isVisible else { return }
    guard pinForeground(), let selected else {
      panel.orderFrontRegardless()
      return
    }
    session.start(on: selected, now: now)
    listen(repeating: true)
  }

  // End this helper before opening a blank project conversation. No control,
  // window, transcript or permission crosses from one mode to the other.
  @objc private func openProject() { _exit(42) }

  @objc private func compact() {
    guard active() else { return }
    reset()
    panel.orderOut(nil)
    hud.show(.ready, window: selected)
  }

  private func showHUD(_ stage: HUDStage) {
    let remaining = session.pinned == nil ? nil : Int(ceil(session.deadline - now))
    hud.show(stage, window: selected, hint: previewHint, remaining: remaining, now: now)
  }

  private func installEscape() {
    guard globalEscape == nil, AXIsProcessTrusted() else { return }
    globalEscape = NSEvent.addGlobalMonitorForEvents(
      matching: [.keyDown, .leftMouseDown, .rightMouseDown, .otherMouseDown]
    ) { [weak self] event in
      if event.type == .keyDown && event.keyCode == 53 { self?.stop(); return }
      // A direct click on the highlighted control is already a takeover.
      if self?.cycle.phase == .marked || (self?.session.pinned != nil && self?.speech.authorizing == false) {
        self?.retry("Start a new request to continue.", title: "You took over")
      }
    }
  }

  @objc private func closeSession(_ notification: Notification) { stop() }
  func windowWillClose(_ notification: Notification) { stop() }

  func windowDidMove(_ notification: Notification) {
    // Never let a button move under an in-flight click.
    for button in [ui.microphone, ui.show, ui.allow, ui.copyQuestion, ui.press] { button.arm() }
  }

  @objc private func stop() {
    guard !stopped else { return }
    stopped = true
    activation?.cancel()
    timer?.invalidate()
    if let localEscape { NSEvent.removeMonitor(localEscape) }
    if let globalEscape { NSEvent.removeMonitor(globalEscape) }
    cycle.reset()
    session.end()
    hud.hide()
    selection.cancel()
    work?.cancel()
    speech.stop()
    access.clear()
    ring.orderOut(nil)
    panel.orderOut(nil)
    NSApp.terminate(nil)
  }

  private func update() {
    let listening = cycle.phase == .listening
    let preview = cycle.phase == .preview
    let reply = cycle.phase == .reply
    let hasWindow = selected != nil
    ui.show.isEnabled = hasWindow && !preview
    ui.input.isEnabled = hasWindow && !preview
    ui.input.placeholderString = reply ? "Paste the PICK code here" : "Name a control, like “Zoom In”"
    ui.find.isEnabled = hasWindow && !preview && !listening
    ui.microphone.isEnabled = hasWindow && !preview && !reply
    ui.microphone.title = listening ? "End mic" : "Speak"
    ui.microphone.image = NSImage(systemSymbolName: listening ? "waveform" : "mic",
                                  accessibilityDescription: nil)
    ui.microphone.contentTintColor = listening ? .systemRed : nil
    ui.microphone.toolTip = listening ? "Stop listening and discard this request" : "Listen once on this Mac"
    ui.microphone.setAccessibilityLabel(ui.microphone.toolTip)
    ui.model.isEnabled = useAppleModel && !preview && !reply
    ui.other.isEnabled = hasWindow && !listening
    ui.other.title = preview || reply ? "Cancel question" : "Ask another model…"
    ui.other.setAccessibilityLabel(ui.other.title)
    panel.expand(preview)
    ui.revealQuestion(preview)
  }

  private func reset(keepSession: Bool = false) {
    if !keepSession { session.end() }
    previewHint = nil
    hud.hide()
    activation?.cancel()
    activation = nil
    cycle.reset()
    selection.cancel()
    work?.cancel()
    work = nil
    speech.stop()
    ring.orderOut(nil)
    access.clear()
    ui.press.arm()
    ui.press.isHidden = true
    update()
  }

  private func retry(_ message: String, title: String = "Try again") {
    reset()
    panel.orderFrontRegardless()
    ui.status(title, message, icon: "exclamationmark.circle", color: .systemOrange)
  }

  @objc private func refresh() {
    selected = nil
    reset()
    ui.input.stringValue = ""
    ui.windows.removeAllItems()
    ui.windows.addItem(withTitle: "Choose a window…")
    ui.windows.lastItem?.isEnabled = false
    let windows = LiveAccess.windows()
    for (index, window) in windows.enumerated() {
      let label = window.title.isEmpty || window.app == "Google Chrome"
        ? "\(window.app) · Window \(index + 1)" : "\(window.app) · \(window.title)"
      // A pop-up ignores duplicate titles. Distinct documents can have the
      // same displayed name, so create each item with a unique initial title.
      ui.windows.addItem(withTitle: String(index))
      ui.windows.lastItem?.title = label
      ui.windows.lastItem?.representedObject = window
    }
    ui.windows.selectItem(at: 0)
    ui.windows.isEnabled = !windows.isEmpty
    if !AXIsProcessTrusted() { needPermission() }
    else if windows.isEmpty {
      ui.status("No supported windows in view", "Open Calculator or Preview, then refresh the window list.")
    } else {
      ui.status("Choose a window", "Nothing is shared unless you copy or send a reviewed question.")
    }
  }

  private func needPermission() {
    ui.status("Accessibility required", "Allow access in System Settings, then refresh the window list.",
              icon: "hand.raised", color: .systemOrange, action: ui.allow)
  }

  private func allow() {
    guard active() else { return }
    let options = [kAXTrustedCheckOptionPrompt.takeUnretainedValue() as String: true]
    _ = AXIsProcessTrustedWithOptions(options as CFDictionary)
    refresh()
  }

  @objc private func pick() {
    selected = ui.windows.selectedItem?.representedObject as? LiveWindow
    reset()
    ui.input.stringValue = ""
    guard let selected else { return }
    if let primary = NSScreen.screens.first {
      let window = LiveLayout.appKit(selected.frame, primaryTop: primary.frame.maxY)
      if window.intersects(panel.frame), let screen = panel.screen,
         let rect = LiveLayout.beside(window, panel: panel.frame.size, in: screen.visibleFrame) {
        panel.setFrame(rect, display: true)
      }
    }
    bringForward()
  }

  private func bringForward() {
    guard active(), let selected else { return }
    if cycle.phase != .reply { reset() }
    guard LiveAccess.windows().contains(selected),
          let app = NSRunningApplication(processIdentifier: selected.pid) else {
      retry("Refresh the list and select the window again.", title: "Window changed")
      return
    }
    guard AXIsProcessTrusted() else { needPermission(); return }
    activation?.cancel()
    let requested: Bool
    if app.isActive { requested = true }
    else if #available(macOS 14, *) { requested = app.activate() }
    else { requested = app.activate(options: [.activateIgnoringOtherApps]) }
    access.raiseWindow(selected)
    let revision = cycle.revision
    let finish = DispatchWorkItem { [weak self] in
      guard let self, self.active(), self.selected == selected, self.cycle.revision == revision else { return }
      guard self.access.isFocused(selected) else { self.askForFocus(); return }
      self.focusInput()
    }
    activation = finish
    if !requested { askForFocus() }
    DispatchQueue.main.asyncAfter(deadline: .now() + 0.18, execute: finish)
  }

  private func askForFocus() {
    ui.status("Bring the selected window forward",
              "Click the original window, close any dialog, then choose Show.",
              icon: "macwindow", color: .systemOrange)
  }

  private func focusInput() {
    panel.makeKey()
    panel.makeFirstResponder(ui.input)
    if !AXIsProcessTrusted() { needPermission() }
    else if cycle.phase == .reply {
      ui.status("Paste one reply", "With the original window in front, paste the code and choose Find.")
    } else {
      ui.status("Ready on this Mac", "Type a control name and press Return, or click the microphone to speak.",
                icon: "scope", color: .systemIndigo)
    }
  }

  func controlTextDidChange(_ obj: Notification) {
    // Editing a pasted reply is allowed until its one submission.
    guard cycle.phase != .reply, cycle.phase != .idle else { return }
    reset()
    ui.status("Request changed", "Press Return to find the new control.")
  }

  @objc private func changeModel() {
    reset()
    ui.status(ui.model.state == .on ? "On-device model on" : "Names and common phrases",
              "Press Return to find a control in the selected window.")
  }

  private func listen(repeating: Bool = false) {
    guard active(), let selected else { return }
    if cycle.phase == .listening {
      reset()
      ui.input.stringValue = ""
      ui.status("Microphone off", "Type a control name or click the microphone to start again.")
      return
    }
    if repeating && (!session.permits(selected, now: now) || !access.isFocused(selected)) {
      retry("Click the microphone to begin a new request.", title: "Voice session ended")
      return
    }
    reset(keepSession: repeating)
    guard AXIsProcessTrusted() else { panel.orderFrontRegardless(); needPermission(); return }
    guard LiveSpeech.hostDeclaresVoice() else {
      retry("Use a packaged Persi build with microphone and speech permissions, or type your request.",
            title: "Voice unavailable in this build")
      return
    }
    if repeating { panel.orderOut(nil) }
    cycle.begin(.listening, now: now)
    let token = cycle.revision
    ui.input.stringValue = ""
    update()
    showHUD(.starting)
    ui.status("Starting the microphone", "Say one request. Speech can point to a control but cannot press it.",
              icon: "waveform", color: .systemRed)
    speech.start(canListen: { [weak self] in
      guard let self, self.active(), self.cycle.current(token, now: self.now),
            let selected = self.selected else { return false }
      return (!repeating || self.session.permits(selected, now: self.now)) && self.access.isFocused(selected)
    }, recording: { [weak self] recording in
      guard let self, self.cycle.revision == token else { return }
      if recording {
        let start = self.now
        guard self.cycle.beganAudio(token, now: start),
              !repeating || self.session.beganAudio(on: selected, now: start) else {
          self.retry("Click the microphone to begin again.", title: "Request expired")
          return
        }
      } else if !self.cycle.current(token, now: self.now) {
        // Silence can arrive between expiry and the next HUD timer tick.
        return
      }
      self.showHUD(recording ? .hearing : .finishing)
      self.ui.status(recording ? "Listening on this Mac" : "Microphone off",
                     "Say one request. Only a direct click can approve an action.")
    }, partial: { [weak self] text in
      guard let self, self.cycle.phase == .listening, self.cycle.current(token, now: self.now) else { return }
      self.ui.input.stringValue = text
      let hint = LiveResolver.hint(text)
      self.previewHint = hint
      self.showHUD(.hearing)
      self.ui.status(hint.map { "Hearing “\($0)”" } ?? "Listening on this Mac",
                     "Keep speaking to correct this. I’ll check the window when you finish.",
                     icon: "waveform", color: .systemRed)
    }, final: { [weak self] text in
      guard let self, self.cycle.current(token, now: self.now) else { return }
      if LiveVoiceSession.stopPhrase(text) { self.stop(); return }
      if repeating && !self.session.permits(selected, now: self.now) { self.stop(); return }
      self.ui.input.stringValue = text
      self.search(question: false, followUp: repeating)
    }, failure: { [weak self] message in
      guard let self, self.cycle.current(token, now: self.now) else { return }
      self.retry(message, title: "Microphone off")
    })
  }

  @objc private func find() {
    guard active(), cycle.phase != .listening, cycle.phase != .preview, let selected else { return }
    if cycle.phase == .reply {
      // A refused activation must not spend the user's single submission.
      guard access.isFocused(selected) else { askForFocus(); return }
      guard let match = cycle.answer(ui.input.stringValue, now: now) else {
        retry("This reply is invalid or expired. Review a new question and try again.")
        return
      }
      ui.input.stringValue = ""
      propose(match)
      return
    }
    search(question: false)
  }

  @objc private func otherModel() {
    if cycle.phase == .reply || cycle.phase == .preview {
      if cycle.phase == .reply { ui.input.stringValue = "" }
      reset()
      ui.status("Question cancelled", "Any previously copied code has expired.")
    } else { search(question: true) }
  }

  private func search(question: Bool, followUp: Bool = false) {
    guard active(), let selected else { return }
    reset(keepSession: followUp)
    guard AXIsProcessTrusted() else { panel.orderFrontRegardless(); needPermission(); return }
    let request = ui.input.stringValue
    guard !request.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty else {
      retry("Type the name of a control or click the microphone first.")
      return
    }
    do {
      let choices = try access.scan(selected)
      if question {
        let text = LiveResolver.question(request, targets: choices)
        guard !text.isEmpty else {
          retry("Use a short request and a window with standard controls, or try an exact name locally.")
          return
        }
        cycle.begin(.preview, now: now, choices: choices)
        update()
        ui.question.string = text
        ui.question.scrollToBeginningOfDocument(nil)
        ui.status("Review this question", "Check the request and control names. Copy it or choose a model below.",
                  icon: "doc.text", color: .systemIndigo)
        return
      }
      cycle.begin(.searching, now: now)
      showHUD(.finding)
      let token = cycle.revision
      let useModel = useAppleModel && ui.model.state == .on
      ui.status("Looking in \(selected.app)…", "Edit the request to cancel or press Escape to stop.")
      work = Task { [weak self] in
        do {
          let target = try await LiveResolver.choose(request, from: choices, useModel: useModel)
          guard let self, self.cycle.current(token, now: self.now), !Task.isCancelled else { return }
          self.propose(target)
        } catch {
          guard let self, self.cycle.current(token, now: self.now), !Task.isCancelled else { return }
          self.retry(error.localizedDescription)
        }
      }
    } catch { retry(error.localizedDescription) }
  }

  @objc private func changeDestination() {
    guard cycle.phase == .preview,
          let engine = LiveEngine.allCases.first(where: { $0.title == ui.destination.titleOfSelectedItem }) else { return }
    ui.setDestination(engine)
    ui.question.string = engine == .manual
      ? LiveResolver.question(ui.input.stringValue, targets: cycle.choices)
      : LiveQuestion.preview(ui.input.stringValue, choices: cycle.choices)
    ui.question.scrollToBeginningOfDocument(nil)
    ui.status(engine == .manual ? "Review this question" : "Review before sending",
              engine == .manual ? "Copy the question and return one reply within two minutes." :
                "Only this request and standard control names with temporary IDs will be sent.",
              icon: "doc.text", color: .systemIndigo)
  }

  private func submitQuestion() {
    guard active(), cycle.phase == .preview, ui.destination.titleOfSelectedItem == ui.engine.title else { return }
    let engine = ui.engine
    if engine == .manual { copyQuestion(); return }
    guard let selected, selection.available, access.isFocused(selected),
          let offered = cycle.sendOnce(now: now),
          let question = LiveQuestion(engine: engine, text: ui.input.stringValue,
                                      choices: offered, preview: ui.question.string) else {
      retry("Check the original window and review a fresh question.")
      return
    }
    let token = cycle.revision
    update()
    ui.status("Asking \(engine.title)", "Edit to cancel. A sent request may still count toward usage.")
    showHUD(.asking(engine))
    selection.ask(question) { [weak self] id in
      guard let self, self.active(), self.cycle.current(token, now: self.now) else { return }
      guard let id, let match = offered.first(where: { $0.id == id }) else {
        self.retry("Check the model setup or try an exact name. No action was taken.", title: "No confident match")
        return
      }
      self.propose(match)
    }
  }

  private func copyQuestion() {
    guard active(), !ui.question.string.isEmpty, cycle.copied(now: now) else {
      retry("This question expired. Review a new question before copying.")
      return
    }
    let clipboard = NSPasteboard.general
    clipboard.prepareForNewContents(with: .currentHostOnly)
    guard clipboard.setString(ui.question.string, forType: .string) else {
      retry("Couldn’t copy the question. Try again.")
      return
    }
    ui.input.stringValue = ""
    update()
    ui.status("Question copied", "Paste it into your model. Return here, click Show and paste its reply. You have one try.",
              icon: "checkmark.circle", color: .systemGreen)
  }

  private func propose(_ match: LiveTarget) {
    hud.hide()
    if !panel.isVisible {
      if let primary = NSScreen.screens.first {
        let box = LiveLayout.appKit(match.frame, primaryTop: primary.frame.maxY)
        if let screen = NSScreen.screens.first(where: { $0.frame.contains(box) }),
           let rect = LiveLayout.beside(box, panel: panel.frame.size, in: screen.visibleFrame) {
          panel.setFrame(rect, display: true)
        }
      }
      panel.orderFrontRegardless()
    }
    guard active(), access.valid(match) else {
      retry("Bring the original window forward with Show, then find the control again.", title: "Window changed")
      return
    }
    guard ring.mark(match, avoiding: panel) else {
      retry("Move the panel away from the control and try again.")
      return
    }
    cycle.mark(match, now: now)
    update()
    ui.mark(match)
    if session.pinned != nil {
      if match.canPress {
        ui.status(match.name, "Press once to confirm and resume listening for the rest of this minute.",
                  icon: "scope", color: .systemIndigo, action: ui.press)
      } else {
        ui.status(match.name, "Click it yourself to end voice control, or wait three seconds to speak again.",
                  icon: "scope", color: .systemIndigo)
        let token = cycle.revision
        DispatchQueue.main.asyncAfter(deadline: .now() + 3) { [weak self] in
          guard let self, self.cycle.current(token, now: self.now) else { return }
          self.listen(repeating: true)
        }
      }
    }
  }

  private func press() {
    if session.pinned != nil && !session.permits(selected, now: now) {
      retry("Find this control again to continue.", title: "Voice session ended")
      return
    }
    guard active(), let target = cycle.consumePress(now: now), ring.isVisible,
          !panel.frame.intersects(ring.frame), let selected else {
      retry("Find the control again before pressing.")
      return
    }
    ui.press.isHidden = true
    ring.orderOut(nil)
    do {
      // The access layer consumes the AX handle, revalidates it and issues
      // exactly one AXPress. Never retry, even on an indeterminate response.
      try access.press(target)
    } catch {
      retry(error.localizedDescription, title: "Check the app")
      return
    }
    let refreshed = (try? access.scan(selected)) != nil
    if refreshed, session.permits(selected, now: now) {
      listen(repeating: true)
      return
    }
    reset()
    ui.input.stringValue = ""
    ui.status("Pressed \(target.name)", refreshed ? "Ready for your next request." : "Refresh the window list to continue.",
              icon: "checkmark.circle", color: .systemGreen)
  }

  @objc private func appChanged(_ notification: Notification) {
    guard let app = notification.userInfo?[NSWorkspace.applicationUserInfoKey] as? NSRunningApplication,
          app.processIdentifier != selected?.pid else { return }
    // The system can take focus while asking for speech/microphone access.
    // Before the tap starts, canListen rechecks the original window.
    if cycle.phase == .marked || cycle.phase == .searching || (cycle.phase == .listening && !speech.authorizing) {
      retry("Use Show to bring the original app forward and try again.", title: "App changed")
    }
  }

  @objc private func spaceChanged(_ notification: Notification) {
    if cycle.phase != .idle && cycle.phase != .reply {
      retry("Return to the original window and try again.", title: "Desktop changed")
    }
  }

  @objc private func checkSession() {
    guard active() else { return }
    installEscape()
    if session.pinned != nil && !session.permits(selected, now: now) {
      retry("Start another session to continue.", title: "Voice session ended")
      return
    }
    if cycle.phase == .listening && !speech.authorizing {
      guard let selected, access.isFocused(selected) else {
        retry("Return to the same window and try again.", title: "Microphone off")
        return
      }
      showHUD(hud.stage)
    } else if cycle.phase == .searching { showHUD(hud.stage) }
    if cycle.expires <= now {
      retry("Start a new request to continue.", title: "Request expired")
    } else if let target = cycle.target {
      guard ring.isVisible, !ring.frame.intersects(panel.frame) else {
        retry("Move the panel away from the control and try again.")
        return
      }
      guard !checkingOutline else { return }
      checkingOutline = true
      let token = cycle.revision
      access.checkOutline(target) { [weak self] valid in
        guard let self else { return }
        self.checkingOutline = false
        guard !valid, self.cycle.current(token, now: self.now) else { return }
        self.retry("Bring the window forward and find the control again.", title: "Control changed")
      }
    }
  }
}
