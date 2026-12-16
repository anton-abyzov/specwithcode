import AppKit
import AVFoundation

/// The companion's flight to a target: an arc, then it lands. Pure.
enum CompanionFlight {
  static func duration(distance: CGFloat) -> TimeInterval { min(max(Double(distance) / 900, 0.55), 1.2) }

  /// A point on a quadratic arc lifted above the straight line, with ease in and out.
  static func position(from: CGPoint, to: CGPoint, progress: CGFloat) -> CGPoint {
    let t = min(max(progress, 0), 1)
    let e = t * t * (3 - 2 * t)
    let dx = to.x - from.x
    let dy = to.y - from.y
    let distance = hypot(dx, dy)
    guard distance > 0 else { return to }
    var normal = CGPoint(x: -dy / distance, y: dx / distance)
    if normal.y < 0 { normal = CGPoint(x: -normal.x, y: -normal.y) }
    let lift = min(distance * 0.25, 140)
    let control = CGPoint(x: (from.x + to.x) / 2 + normal.x * lift, y: (from.y + to.y) / 2 + normal.y * lift)
    let a = (1 - e) * (1 - e)
    let b = 2 * (1 - e) * e
    let c = e * e
    return CGPoint(x: a * from.x + b * control.x + c * to.x, y: a * from.y + b * control.y + c * to.y)
  }

  /// The mark sits below and to the right of its tip, so it never covers the point it names.
  static func markFrame(tip: CGPoint, size: CGSize) -> CGRect {
    CGRect(x: tip.x + 2, y: tip.y - size.height - 2, width: size.width, height: size.height)
  }
}

/// The confirmation countdown on the monotonic clock. A late timer never extends it. Pure.
enum CompanionConfirm {
  static func remaining(now: TimeInterval, deadline: TimeInterval) -> Int {
    max(0, Int((deadline - now).rounded(.up)))
  }

  /// A click that lands after the deadline is a timeout, not an approval.
  static func answer(clickedAt now: TimeInterval, deadline: TimeInterval) -> String {
    now < deadline ? "approve" : "timeout"
  }

  /// A safe floor for 12 pt text in the pill's 428 pt column, so the estimate never runs short.
  static let charactersPerLine = 56
  static let maxDetailLines = 10
  static let lineHeight: CGFloat = 16

  /// Lines the step needs, from 2 up to the most a pill shows.
  static func detailLines(_ detail: String) -> Int {
    let needed = Int((Double(detail.count) / Double(charactersPerLine)).rounded(.up))
    return min(maxDetailLines, max(2, needed))
  }
}

/// Which spoken line is current. Each line has its own token; a callback for a line that was
/// replaced is ignored, and the replaced line is answered once, at once. Pure.
struct VoiceTurns {
  private(set) var current: Int?
  private var next = 0

  /// A new line. Returns its token and the line it displaced, if one was still speaking.
  mutating func begin() -> (token: Int, displaced: Int?) {
    next += 1
    let displaced = current
    current = next
    return (next, displaced)
  }

  /// The synthesizer finished or cancelled this line. True only for the current line, which
  /// ends speaking; a stale callback changes nothing.
  mutating func finish(_ token: Int) -> Bool {
    guard current == token else { return false }
    current = nil
    return true
  }
}

enum CompanionState: String, CaseIterable {
  case idle, listening, thinking, working, waiting, paused, error, done

  var colour: NSColor {
    switch self {
    case .idle: return .systemGray
    case .listening: return .systemRed
    case .thinking: return .systemIndigo
    case .working: return NSColor(srgbRed: 0.36, green: 0.21, blue: 0.88, alpha: 1)
    case .waiting: return .systemOrange
    case .paused: return .systemGray
    case .error: return .systemRed
    case .done: return .systemGreen
    }
  }

  var title: String {
    switch self {
    case .idle: return "Ready"
    case .listening: return "Listening"
    case .thinking: return "Thinking…"
    case .working: return "Working…"
    case .waiting: return "Waiting for you"
    case .paused: return "Paused"
    case .error: return "Something went wrong"
    case .done: return "Done"
    }
  }

  var symbol: String? {
    switch self {
    case .paused: return "pause.fill"
    case .error: return "exclamationmark"
    case .done: return "checkmark"
    case .waiting: return "hand.raised.fill"
    default: return nil
    }
  }
}

/// A shape unlike the system pointer: a disc with a short tail toward its tip at the top left.
private final class MarkView: NSView {
  var state = CompanionState.idle { didSet { needsDisplay = true } }

  override func draw(_ dirtyRect: NSRect) {
    let disc = CGRect(x: 7, y: 1, width: bounds.width - 9, height: bounds.height - 9)
    let tail = NSBezierPath()
    tail.move(to: CGPoint(x: 0, y: bounds.height))
    tail.line(to: CGPoint(x: disc.minX + 3, y: disc.midY + 4))
    tail.line(to: CGPoint(x: disc.midX - 4, y: disc.maxY - 3))
    tail.close()
    let body = NSBezierPath(ovalIn: disc)
    let colour = state.colour
    NSGradient(colors: [NSColor(srgbRed: 0.64, green: 0.95, blue: 1, alpha: 0.95), colour.withAlphaComponent(0.95)])?
      .draw(in: body, angle: -58)
    colour.setFill()
    tail.fill()
    NSColor.white.withAlphaComponent(0.9).setStroke()
    body.lineWidth = 1.5
    body.stroke()
    if let symbol = state.symbol,
       let image = NSImage(systemSymbolName: symbol, accessibilityDescription: nil)?
        .withSymbolConfiguration(.init(pointSize: 9, weight: .bold)) {
      image.isTemplate = true
      let tinted = NSImage(size: image.size, flipped: false) { rect in
        image.draw(in: rect)
        NSColor.white.set()
        rect.fill(using: .sourceAtop)
        return true
      }
      tinted.draw(in: CGRect(x: disc.midX - 5, y: disc.midY - 5, width: 10, height: 10))
    }
  }
}

/// Stop always wins and fires on mouse-down, even on an inactive panel.
private final class CompanionStop: NSButton {
  var stop: (() -> Void)?
  override func acceptsFirstMouse(for event: NSEvent?) -> Bool { true }
  override func mouseDown(with event: NSEvent) { stop?() }
  override func accessibilityPerformPress() -> Bool {
    stop?()
    return true
  }
}

/// A floating panel that never activates this helper; standard editing keys work in its fields.
private final class CompanionSurface: NSPanel {
  private let keyable: Bool
  override var canBecomeKey: Bool { keyable }
  override var canBecomeMain: Bool { false }

  init(size: CGSize, keyable: Bool, clickThrough: Bool = false) {
    self.keyable = keyable
    super.init(contentRect: CGRect(origin: .zero, size: size), styleMask: [.borderless, .nonactivatingPanel],
               backing: .buffered, defer: true)
    isFloatingPanel = true
    becomesKeyOnlyIfNeeded = true
    hidesOnDeactivate = false
    isReleasedWhenClosed = false
    isRestorable = false
    isMovable = false
    ignoresMouseEvents = clickThrough
    level = .statusBar
    isOpaque = false
    backgroundColor = .clear
    hasShadow = !clickThrough
    sharingType = .none
    animationBehavior = .none
    collectionBehavior = [.canJoinAllSpaces, .fullScreenAuxiliary, .ignoresCycle, .transient]
    title = AgentNames.name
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

/// A high-contrast writing surface, including over moving or brightly coloured windows.
private final class CompanionCard: NSView {
  override var isFlipped: Bool { true }
  override func viewDidChangeEffectiveAppearance() {
    super.viewDidChangeEffectiveAppearance()
    needsDisplay = true
  }

  override func draw(_ dirtyRect: NSRect) {
    let path = NSBezierPath(roundedRect: bounds.insetBy(dx: 0.5, dy: 0.5), xRadius: 18, yRadius: 18)
    NSColor.textBackgroundColor.setFill()
    path.fill()
    NSColor.separatorColor.setStroke()
    path.stroke()
  }
}

/// Glass in the Live Control HUD style.
private final class CompanionGlass: NSVisualEffectView {
  init(size: CGSize, radius: CGFloat) {
    super.init(frame: CGRect(origin: .zero, size: size))
    material = .popover
    state = .active
    blendingMode = .behindWindow
    wantsLayer = true
    layer?.cornerRadius = radius
    layer?.masksToBounds = true
    layer?.borderWidth = 1
    tint()
  }

  required init?(coder: NSCoder) { fatalError("No storyboard") }
  override var isFlipped: Bool { true }

  override func viewDidChangeEffectiveAppearance() {
    super.viewDidChangeEffectiveAppearance()
    tint()
  }

  private func tint() {
    let dark = effectiveAppearance.bestMatch(from: [.aqua, .darkAqua]) == .darkAqua
    let solid = NSWorkspace.shared.accessibilityDisplayShouldReduceTransparency
    layer?.borderColor = NSColor.white.withAlphaComponent(dark ? 0.22 : 0.8).cgColor
    layer?.backgroundColor = NSColor(white: dark ? 0.14 : 0.98, alpha: solid ? 1 : 0.82).cgColor
  }
}

/// Used on the main thread only; delegate callbacks hop back to main with their line's token.
private final class Voice: NSObject, AVSpeechSynthesizerDelegate, @unchecked Sendable {
  private let synthesizer = AVSpeechSynthesizer()
  private var tokens: [ObjectIdentifier: Int] = [:]
  var finished: ((Int, Bool) -> Void)?

  override init() {
    super.init()
    synthesizer.delegate = self
  }

  var speaking: Bool { synthesizer.isSpeaking }

  func speak(_ text: String, token: Int) {
    let utterance = AVSpeechUtterance(string: text)
    utterance.rate = AVSpeechUtteranceDefaultSpeechRate
    tokens[ObjectIdentifier(utterance)] = token
    synthesizer.speak(utterance)
  }

  func stop() { synthesizer.stopSpeaking(at: .immediate) }

  private func done(_ utterance: AVSpeechUtterance, _ spoken: Bool) {
    let key = ObjectIdentifier(utterance)
    DispatchQueue.main.async { [weak self] in
      guard let self, let token = self.tokens.removeValue(forKey: key) else { return }
      self.finished?(token, spoken)
    }
  }

  func speechSynthesizer(_ synthesizer: AVSpeechSynthesizer, didFinish utterance: AVSpeechUtterance) {
    done(utterance, true)
  }

  func speechSynthesizer(_ synthesizer: AVSpeechSynthesizer, didCancel utterance: AVSpeechUtterance) {
    done(utterance, false)
  }
}

/// The top-centre panel, the companion mark, the reply bubble, and the confirmation and hand-off
/// pills. Only a physical click on an armed LocalButton approves or sends; Return never does.
@MainActor
final class LiveCompanion: NSObject, NSTextFieldDelegate {
  var onStop: (() -> Void)?
  var onMute: ((Bool) -> Void)?
  var onEnableVoice: (() -> Void)?
  var onTyped: ((String) -> Void)?
  var onMode: ((AgentMode) -> Void)?
  var onSpeaking: ((Bool) -> Void)?

  private static let width: CGFloat = 532
  private static let height: CGFloat = 64
  private let glass = CompanionCard(frame: CGRect(x: 0, y: 0, width: width, height: height))
  private lazy var panel = CompanionSurface(size: CGSize(width: Self.width, height: Self.height), keyable: true)
  private let modes = NSPopUpButton(frame: .zero, pullsDown: false)
  private let status = NSTextField(labelWithString: "")
  private let mute = NSButton()
  private let stop = CompanionStop()
  // Speech is only a visual hint. It never enters the field editor or a typed submission.
  private var transcript = ""
  private let field = NSTextField()
  private let recipient = NSTextField(labelWithString: "")
  private var actions: [AgentClosure] = []

  private let markView = MarkView(frame: CGRect(x: 0, y: 0, width: 30, height: 30))
  private lazy var mark: CompanionSurface = {
    let surface = CompanionSurface(size: markView.bounds.size, keyable: false, clickThrough: true)
    surface.contentView = markView
    surface.setAccessibilityElement(false)
    return surface
  }()
  private var tip: CGPoint?
  private var flight: (timer: Timer, done: (Bool) -> Void)?

  private let bubbleText = NSTextField(wrappingLabelWithString: "")
  private lazy var bubble: CompanionSurface = {
    let surface = CompanionSurface(size: CGSize(width: Self.width, height: 60), keyable: false, clickThrough: true)
    let view = CompanionCard(frame: CGRect(x: 0, y: 0, width: Self.width, height: 60))
    bubbleText.font = .systemFont(ofSize: 16)
    bubbleText.maximumNumberOfLines = 0
    bubbleText.frame = CGRect(x: 16, y: 10, width: Self.width - 32, height: 40)
    view.addSubview(bubbleText)
    surface.contentView = view
    return surface
  }()
  private var bubbleHide: DispatchWorkItem?
  private let voice = Voice()
  private var turns = VoiceTurns()
  private var saying: [Int: (Bool) -> Void] = [:]

  private var confirmSurface: CompanionSurface?
  private var confirmDone: ((String) -> Void)?
  private var confirmTimer: Timer?
  private var handoffSurface: CompanionSurface?
  private var handoffDone: ((String, String) -> Void)?

  private var state = CompanionState.idle
  private var listening = false
  private var muted = false
  private var paused = false
  private var speechAvailable = false
  private var voiceNotice: String?
  private var override: String?

  var confirming: Bool { confirmDone != nil }
  var handingOff: Bool { handoffDone != nil }

  private func closure(_ run: @escaping () -> Void) -> AgentClosure {
    let action = AgentClosure(run)
    actions.append(action)
    return action
  }

  private func place(_ view: NSView, in parent: NSView, _ x: CGFloat, _ y: CGFloat, _ width: CGFloat,
                     _ height: CGFloat) {
    view.frame = CGRect(x: x, y: y, width: width, height: height)
    parent.addSubview(view)
  }

  override init() {
    super.init()
    panel.contentView = glass
    modes.addItems(withTitles: AgentMode.allCases.map(\.title))
    modes.autoenablesItems = false
    modes.isBordered = false
    modes.font = .systemFont(ofSize: 13, weight: .medium)
    modes.toolTip = "Choose Guide, Act or Dry run"
    modes.setAccessibilityLabel("Mode")
    let modeAction = closure { [weak self] in self?.modeChanged() }
    modes.target = modeAction
    modes.action = #selector(AgentClosure.fire(_:))
    place(modes, in: glass, 10, 19, 84, 26)
    let divider = NSBox()
    divider.boxType = .separator
    place(divider, in: glass, 99, 16, 1, 32)
    for button in [mute, stop] {
      button.isBordered = false
      button.imagePosition = .imageOnly
      button.wantsLayer = true
      button.layer?.cornerRadius = 18
    }
    let muteAction = closure { [weak self] in
      guard let self else { return }
      if self.speechAvailable { self.onMute?(!self.muted) } else { self.onEnableVoice?() }
    }
    mute.target = muteAction
    mute.action = #selector(AgentClosure.fire(_:))
    place(mute, in: glass, Self.width - 92, 14, 36, 36)
    stop.image = NSImage(systemSymbolName: "stop.fill", accessibilityDescription: nil)?
      .withSymbolConfiguration(.init(pointSize: 13, weight: .medium))
    stop.contentTintColor = .systemRed
    stop.layer?.backgroundColor = NSColor.systemRed.withAlphaComponent(0.11).cgColor
    stop.toolTip = AgentNames.stop + " (Esc twice)"
    stop.setAccessibilityLabel(AgentNames.stop)
    stop.stop = { [weak self] in self?.onStop?() }
    place(stop, in: glass, Self.width - 48, 14, 36, 36)
    field.setAccessibilityLabel("Ask \(AgentNames.name)")
    field.isBordered = false
    field.drawsBackground = false
    field.focusRingType = .none
    field.usesSingleLineMode = true
    field.lineBreakMode = .byTruncatingTail
    field.font = .systemFont(ofSize: 17)
    field.isAutomaticTextCompletionEnabled = false
    field.delegate = self
    field.cell?.sendsActionOnEndEditing = false
    let typed = closure { [weak self] in self?.submitTyped() }
    field.target = typed
    field.action = #selector(AgentClosure.fire(_:))
    place(field, in: glass, 112, 11, Self.width - 214, 25)
    for label in [status, recipient] {
      label.font = .systemFont(ofSize: 11, weight: .medium)
      label.textColor = .secondaryLabelColor
      label.lineBreakMode = .byTruncatingTail
      place(label, in: glass, 112, 37, 150, 17)
    }
    updateRecipient([])
    render()
    voice.finished = { [weak self] token, spoken in self?.voiceFinished(token, spoken) }
  }

  // MARK: Panel

  func show(mode: AgentMode, possible: [AgentMode], recipients: [String]) {
    speechAvailable = false
    update(mode: mode, possible: possible, recipients: recipients)
    let screen = NSScreen.screens.first { NSMouseInRect(NSEvent.mouseLocation, $0.frame, false) } ?? NSScreen.main
    if let area = screen?.visibleFrame {
      panel.setFrameOrigin(CGPoint(x: area.midX - Self.width / 2, y: area.maxY - Self.height - 8))
    }
    panel.orderFrontRegardless()
    let start = CGPoint(x: panel.frame.minX - 40, y: panel.frame.maxY - 20)
    moveMark(to: start)
    mark.orderFrontRegardless()
    render()
  }

  func update(mode: AgentMode, possible: [AgentMode], recipients: [String]) {
    for (index, option) in AgentMode.allCases.enumerated() {
      modes.item(at: index)?.isEnabled = possible.contains(option)
      if option == mode { modes.selectItem(at: index) }
    }
    updateRecipient(recipients)
    render()
  }

  private func updateRecipient(_ recipients: [String]) {
    let names = recipients.joined(separator: ", ")
    recipient.stringValue = names.isEmpty ? "On this Mac" : "Screen → \(names)"
    recipient.toolTip = names.isEmpty ? "Nothing leaves this Mac" : "Sharing the screen and your request with \(names)"
    recipient.setAccessibilityLabel(recipient.toolTip)
  }

  func hide() {
    cancelAll()
    field.abortEditing()
    field.stringValue = ""
    transcript = ""
    field.placeholderAttributedString = nil
    bubbleText.stringValue = ""
    panel.orderOut(nil)
    mark.orderOut(nil)
    bubble.orderOut(nil)
  }

  private func modeChanged() {
    guard modes.indexOfSelectedItem >= 0, modes.indexOfSelectedItem < AgentMode.allCases.count else { return }
    onMode?(AgentMode.allCases[modes.indexOfSelectedItem])
  }

  func controlTextDidBeginEditing(_ notification: Notification) {
    guard let editor = field.currentEditor() as? NSTextView else { return }
    editor.isAutomaticQuoteSubstitutionEnabled = false
    editor.isAutomaticDashSubstitutionEnabled = false
    editor.isAutomaticSpellingCorrectionEnabled = false
  }

  private func submitTyped() {
    let text = field.stringValue
    field.stringValue = ""
    guard !text.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty else { return }
    transcript = ""
    render()
    onTyped?(text)
  }

  private func render() {
    let shown: CompanionState = paused ? .paused : state
    markView.state = shown
    if let override, !paused { status.stringValue = override }
    else if paused { status.stringValue = "Paused while you work" }
    else if shown == .idle || shown == .listening {
      status.stringValue = voiceNotice ?? (muted ? "Muted" : (listening ? "Listening" : "Ready"))
    } else { status.stringValue = shown.title }
    layoutStatus()
    updateInput()
  }

  private func layoutStatus() {
    status.toolTip = status.stringValue
    let statusWidth = min(158, ceil(status.intrinsicContentSize.width) + 12)
    status.frame.size.width = statusWidth
    recipient.frame.origin.x = status.frame.maxX + 2
    recipient.frame.size.width = field.frame.maxX - recipient.frame.minX
  }

  private func updateInput() {
    let live = speechAvailable && listening && !muted
    let symbol = live ? "waveform" : (muted ? "mic.slash.fill" : "mic.fill")
    mute.image = NSImage(systemSymbolName: symbol, accessibilityDescription: nil)?
      .withSymbolConfiguration(.init(pointSize: 16, weight: .medium))
    mute.layer?.backgroundColor = NSColor.systemIndigo.withAlphaComponent(live ? 1 : 0.13).cgColor
    mute.contentTintColor = live ? .white : .systemIndigo
    mute.toolTip = !speechAvailable ? "Set up voice commands" : (muted ? "Listen again" : "Mute the microphone")
    mute.setAccessibilityLabel(mute.toolTip)
    let prompt = live ? "Speak or type a request" : "Type or click the mic to speak"
    field.placeholderAttributedString = NSAttributedString(
      string: transcript.isEmpty ? prompt : transcript,
      attributes: [.font: field.font ?? NSFont.systemFont(ofSize: 17),
                   .foregroundColor: transcript.isEmpty ? NSColor.secondaryLabelColor : NSColor.labelColor])
  }

  func setState(_ raw: String, label: String?, transcript text: String?, recipient name: String?) {
    state = CompanionState(rawValue: raw) ?? .idle
    override = label
    if let text { transcript = text }
    else if state == .idle || state == .listening { transcript = "" }
    if let name { updateRecipient([name]) }
    render()
    // The desktop re-sends the last state to focus a running session; the panel never activates.
    if panel.isVisible { panel.orderFrontRegardless() }
  }

  func setPartial(_ text: String) {
    transcript = text
    render()
  }

  func setListening(_ on: Bool) {
    listening = on
    render()
  }

  func voiceEnabled() {
    speechAvailable = true
    muted = false
    voiceNotice = nil
    render()
  }

  func voiceDisabled() {
    speechAvailable = false
    listening = false
    muted = false
    transcript = ""
    voiceNotice = "Voice off"
    render()
  }

  func voiceUnavailable() {
    voiceNotice = "Speech unavailable"
    render()
  }

  func setMuted(_ on: Bool) {
    muted = on
    render()
  }

  func setPaused(_ on: Bool) {
    paused = on
    render()
  }

  // MARK: Mark and flight

  private func moveMark(to point: CGPoint) {
    tip = point
    mark.setFrame(CompanionFlight.markFrame(tip: point, size: markView.bounds.size), display: true)
  }

  func fly(to target: CGPoint, label: String?, completion: @escaping (Bool) -> Void) {
    abortFlight()
    mark.orderFrontRegardless()
    let from = tip ?? target
    if let label { status.stringValue = label; layoutStatus() }
    if NSWorkspace.shared.accessibilityDisplayShouldReduceMotion || from == target {
      moveMark(to: target)
      completion(true)
      return
    }
    let duration = CompanionFlight.duration(distance: hypot(target.x - from.x, target.y - from.y))
    let started = ProcessInfo.processInfo.systemUptime
    let timer = Timer(timeInterval: 1.0 / 60, repeats: true) { [weak self] _ in
      MainActor.assumeIsolated {
        guard let self else { return }
        let progress = CGFloat((ProcessInfo.processInfo.systemUptime - started) / duration)
        self.moveMark(to: CompanionFlight.position(from: from, to: target, progress: progress))
        if progress >= 1 { self.land(true) }
      }
    }
    flight = (timer, completion)
    RunLoop.main.add(timer, forMode: .common)
  }

  private func land(_ landed: Bool) {
    guard let current = flight else { return }
    current.timer.invalidate()
    flight = nil
    current.done(landed)
  }

  func abortFlight() { land(false) }

  // MARK: Bubble and voice

  private func layoutReply(_ text: String) {
    bubbleText.stringValue = text
    let available = max(44, min(440, (panel.screen?.visibleFrame.height ?? 600) - Self.height - 32))
    let measured = bubbleText.sizeThatFits(CGSize(width: Self.width - 32, height: available))
    let height = min(available, max(44, ceil(measured.height) + 20))
    bubble.setContentSize(CGSize(width: Self.width, height: height))
    bubble.contentView?.frame = CGRect(x: 0, y: 0, width: Self.width, height: height)
    bubbleText.frame = CGRect(x: 16, y: 10, width: Self.width - 32, height: height - 20)
    bubble.setFrameOrigin(CGPoint(x: panel.frame.minX, y: panel.frame.minY - height - 8))
  }

  func say(_ text: String, speak: Bool, completion: @escaping (Bool) -> Void) {
    silence()
    layoutReply(text)
    if !confirming && !handingOff { bubble.orderFrontRegardless() }
    bubbleHide?.cancel()
    let hide = DispatchWorkItem { [weak self] in self?.bubble.orderOut(nil) }
    bubbleHide = hide
    let readingTime = min(35, max(6, Double(text.count) / 15))
    DispatchQueue.main.asyncAfter(deadline: .now() + readingTime, execute: hide)
    guard speak else {
      completion(false)
      return
    }
    let turn = turns.begin()
    // The line this one replaced is answered now; its late callback is ignored. Listening
    // stays off: the new line is about to play.
    if let displaced = turn.displaced, let done = saying.removeValue(forKey: displaced) { done(false) }
    saying[turn.token] = completion
    onSpeaking?(true)
    voice.speak(text, token: turn.token)
  }

  private func voiceFinished(_ token: Int, _ spoken: Bool) {
    let done = saying.removeValue(forKey: token)
    // Only the current line ending turns listening back on, after its quiet tail.
    if turns.finish(token) { onSpeaking?(false) }
    done?(spoken)
  }

  func silence() {
    if turns.current != nil { voice.stop() }
  }

  // MARK: Confirmation

  private func position(_ surface: NSPanel, near point: CGPoint?) {
    bubble.orderOut(nil)
    let size = surface.frame.size
    guard let point, let screen = NSScreen.screens.first(where: { NSMouseInRect(point, $0.frame, false) }) else {
      surface.setFrameOrigin(CGPoint(x: panel.frame.midX - size.width / 2, y: panel.frame.minY - size.height - 12))
      return
    }
    let area = screen.visibleFrame.insetBy(dx: 8, dy: 8)
    var origin = CGPoint(x: point.x - 40, y: point.y - 28 - size.height)
    if origin.y < area.minY { origin.y = point.y + 28 }
    origin.x = min(max(area.minX, origin.x), area.maxX - size.width)
    origin.y = min(max(area.minY, origin.y), area.maxY - size.height)
    surface.setFrameOrigin(origin)
  }

  /// `detail` is the exact step, from the helper's own reading of the command and its target.
  func confirm(text: String, detail: String, seconds: Int, near: CGPoint?, completion: @escaping (String) -> Void) {
    dismissConfirm()
    // The pill grows so every character of the step shows (finding 24).
    let lines = CompanionConfirm.detailLines(detail)
    let extra = CGFloat(lines - 2) * CompanionConfirm.lineHeight
    let size = CGSize(width: 460, height: 108 + extra)
    let surface = CompanionSurface(size: size, keyable: false)
    let view = CompanionGlass(size: size, radius: 16)
    surface.contentView = view
    let label = NSTextField(labelWithString: text)
    label.font = .systemFont(ofSize: 14, weight: .semibold)
    label.lineBreakMode = .byTruncatingTail
    label.toolTip = text
    place(label, in: view, 16, 12, size.width - 32, 20)
    let step = NSTextField(wrappingLabelWithString: detail)
    step.font = .systemFont(ofSize: 12, weight: .medium)
    step.maximumNumberOfLines = lines
    step.lineBreakMode = .byCharWrapping
    step.toolTip = detail
    step.setAccessibilityLabel("Step to approve: \(detail)")
    place(step, in: view, 16, 34, size.width - 32, 32 + extra)
    let hint = NSTextField(labelWithString: "")
    hint.font = .systemFont(ofSize: 11)
    hint.textColor = .secondaryLabelColor
    place(hint, in: view, 16, 80 + extra, 200, 16)
    let approve = LocalButton()
    approve.title = "Approve"
    approve.bezelStyle = .rounded
    approve.bezelColor = .controlAccentColor
    approve.font = .systemFont(ofSize: 13, weight: .semibold)
    approve.confirmation = true
    approve.toolTip = "Click once on this Mac to approve this one step"
    approve.setAccessibilityLabel(approve.toolTip)
    place(approve, in: view, size.width - 196, 70 + extra, 96, 30)
    let cancel = NSButton(title: "Cancel", target: closure { [weak self] in self?.answerConfirm("cancel") },
                          action: #selector(AgentClosure.fire(_:)))
    cancel.bezelStyle = .rounded
    place(cancel, in: view, size.width - 96, 70 + extra, 80, 30)
    let deadline = ProcessInfo.processInfo.systemUptime + Double(seconds)
    approve.clicked = { [weak self] in
      self?.answerConfirm(CompanionConfirm.answer(clickedAt: ProcessInfo.processInfo.systemUptime, deadline: deadline))
    }
    approve.rejected = { hint.stringValue = "Click Approve directly on this Mac." }
    confirmSurface = surface
    confirmDone = completion
    position(surface, near: near)
    surface.orderFrontRegardless()
    approve.arm()
    hint.stringValue = "Cancels in \(seconds) s · Esc cancels"
    let timer = Timer(timeInterval: 0.25, repeats: true) { [weak self] _ in
      MainActor.assumeIsolated {
        let left = CompanionConfirm.remaining(now: ProcessInfo.processInfo.systemUptime, deadline: deadline)
        if left <= 0 { self?.answerConfirm("timeout") } else { hint.stringValue = "Cancels in \(left) s · Esc cancels" }
      }
    }
    confirmTimer = timer
    RunLoop.main.add(timer, forMode: .common)
  }

  private func answerConfirm(_ answer: String) {
    guard let done = confirmDone else { return }
    confirmDone = nil
    confirmTimer?.invalidate()
    confirmTimer = nil
    confirmSurface?.orderOut(nil)
    confirmSurface = nil
    done(answer)
  }

  func dismissConfirm() { answerConfirm("cancel") }

  // MARK: Hand-off

  func handoff(text: String, destination: String, completion: @escaping (String, String) -> Void) {
    dismissHandoff()
    let size = CGSize(width: 460, height: 214)
    let surface = CompanionSurface(size: size, keyable: true)
    let view = CompanionGlass(size: size, radius: 16)
    surface.contentView = view
    let title = NSTextField(labelWithString: "Send to \(destination)?")
    title.font = .systemFont(ofSize: 14, weight: .semibold)
    title.lineBreakMode = .byTruncatingTail
    place(title, in: view, 16, 12, size.width - 32, 20)
    let scroll = NSScrollView(frame: CGRect(x: 16, y: 38, width: size.width - 32, height: 100))
    scroll.hasVerticalScroller = true
    scroll.borderType = .bezelBorder
    let editor = NSTextView(frame: scroll.contentView.bounds)
    editor.isRichText = false
    editor.font = .systemFont(ofSize: 13)
    editor.string = text
    editor.autoresizingMask = [.width]
    editor.isAutomaticQuoteSubstitutionEnabled = false
    editor.setAccessibilityLabel("Message to send")
    scroll.documentView = editor
    view.addSubview(scroll)
    let note = NSTextField(wrappingLabelWithString:
      "Only this text is sent. No screenshot, history or screen text is included.")
    note.font = .systemFont(ofSize: 11)
    note.textColor = .secondaryLabelColor
    place(note, in: view, 16, 144, size.width - 32, 28)
    let send = LocalButton()
    send.title = "Send"
    send.bezelStyle = .rounded
    send.bezelColor = .controlAccentColor
    send.confirmation = true
    send.toolTip = "Click once on this Mac to send this message"
    send.setAccessibilityLabel(send.toolTip)
    place(send, in: view, size.width - 196, 176, 96, 30)
    let cancel = NSButton(title: "Cancel", target: closure { [weak self] in self?.answerHandoff("cancel", "") },
                          action: #selector(AgentClosure.fire(_:)))
    cancel.bezelStyle = .rounded
    place(cancel, in: view, size.width - 96, 176, 80, 30)
    send.clicked = { [weak self] in
      guard !editor.string.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty else { return }
      // Sent exactly as shown, or not at all: a cut could drop a restriction at its end.
      // Never rewritten either: a character the wire would drop is named, not removed (round 2, M1).
      guard let edited = AgentRules.handoffText(editor.string) else {
        note.stringValue = AgentRules.handoffProblem(editor.string) == "unsupported"
          ? "This message has a character that cannot be sent, such as a line separator. Remove it, then Send."
          : "This message is too long. Shorten it to 2,000 characters, then Send."
        return
      }
      self?.answerHandoff("send", edited)
    }
    send.rejected = { note.stringValue = "Click Send directly on this Mac." }
    handoffSurface = surface
    handoffDone = completion
    position(surface, near: nil)
    surface.orderFrontRegardless()
    send.arm()
  }

  private func answerHandoff(_ answer: String, _ text: String) {
    guard let done = handoffDone else { return }
    handoffDone = nil
    handoffSurface?.orderOut(nil)
    handoffSurface = nil
    done(answer, text)
  }

  func dismissHandoff() { answerHandoff("cancel", "") }

  // MARK: Cancel

  /// Esc once: cancel the open pill and stop the voice.
  func escape() {
    bubble.orderOut(nil)
    dismissConfirm()
    dismissHandoff()
    silence()
  }

  func cancelAll() {
    escape()
    abortFlight()
    bubbleHide?.cancel()
  }
}
