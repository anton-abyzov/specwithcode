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

/// The caption can time out before recognition finishes or Return is pressed.
/// Track only the reference to a reply, never the partial words. Overlapping
/// recognition segments and the typed draft must not borrow each other's target.
struct ReplyContext {
  private var spoken = Set<Int>()
  private var draft = false

  mutating func speech(_ words: String, number: Int, visible: Bool, final: Bool)
      -> (text: String, change: ReplyAdjustment?) {
    if visible { spoken.insert(number) }
    if !final {
      let local = ReplyAdjustment.mayAdjust(words, hasReply: spoken.contains(number))
      return (local ? "" : words, nil)
    }
    let change = ReplyAdjustment.parse(words, hasReply: spoken.remove(number) != nil)
    return (change == nil ? words : "", change)
  }

  mutating func edit(empty: Bool, visible: Bool) {
    draft = !empty && (draft || visible)
  }

  mutating func submit(visible: Bool) -> Bool {
    defer { draft = false }
    return draft || visible
  }

  mutating func cancelSpeech() { spoken.removeAll() }
}

/// Only whole requests about the companion belong here. Instructions naming
/// an app, a document or a second action must still use the regular planner.
enum ReplyAdjustment: Equatable {
  /// `text`: the size of Persi's own words, by `steps` sizes ("much bigger" is two).
  case scale(Bool), text(Bool, steps: Int = 1), move(CGFloat, CGFloat), reset

  static let sizes = [85, 100, 115, 130, 150]
  /// The largest sizes read from a normal distance; the reply widens with them.
  static let fonts = [90, 100, 115, 130, 150, 175]
  private static let resets = ["reset appearance", "reset the reply window"]

  private static func normalized(_ words: String) -> String {
    var phrase = words.lowercased().trimmingCharacters(in: .whitespacesAndNewlines.union(.punctuationCharacters))
    // Recognition can insert a comma after “please”. Accept it on either
    // side of “can you” without stripping words from the instruction itself.
    let prefixes = ["can you ", "could you ", "please ", "please, "]
    for _ in 0..<2 {
      guard let prefix = prefixes.first(where: { phrase.hasPrefix($0) }) else { break }
      phrase.removeFirst(prefix.count)
    }
    return phrase
  }

  private static func subjects(_ hasReply: Bool) -> [String] {
    ["the reply", "the response", "the reply window", "the response window",
     "your window", "your reply", "your response", "the persi bar"]
      + (hasReply ? ["it", "this"] : [])
  }

  /// Avoid starting a speculative plan while the rest of a local request
  /// is still arriving. Only parse a whole instruction on the final.
  static func mayAdjust(_ words: String, hasReply: Bool) -> Bool {
    let phrase = normalized(words)
    if phrase == "can you" || phrase == "could you" || phrase == "please" || mayBeText(words) { return true }
    if phrase.hasPrefix("reset") { return resets.contains { $0.hasPrefix(phrase) } }
    guard phrase.hasPrefix("move ") || phrase.hasPrefix("make ") else {
      return phrase == "move" || phrase == "make"
    }
    let subject = String(phrase.dropFirst(5))
    let candidates = subjects(hasReply) + ["your text"] + (hasReply ? ["the text", "the font"] : [])
    return candidates.contains { $0.hasPrefix(subject) || subject.hasPrefix($0 + " ") }
  }

  // MARK: Persi's own words

  /// Words a request about the size of Persi's text is made of. Any other word (a document, an
  /// app, "in", "and", "type") leaves the request to the planner.
  private static let textVocabulary: Set<String> = [
    "make", "the", "your", "text", "font", "size", "letters", "letter", "words", "writing", "reply", "answer",
    "bigger", "larger", "smaller", "increase", "decrease", "reduce", "enlarge", "shrink", "grow", "raise", "lower",
    "much", "a", "lot", "way", "far", "little", "bit", "slightly", "more", "very", "really", "so", "please", "thanks",
    "that", "you", "produce", "write", "show", "is", "are", "too", "small", "tiny", "big", "large", "i", "can't",
    "cant", "cannot", "can", "not", "read", "this", "it", "hard", "to", "could", "would", "will", "me", "for", "up",
    "down", "bump", "turn",
  ]
  private static let textSubjects: Set<String> = ["text", "font", "letters", "letter", "words", "writing"]
  private static let upWords: Set<String> = ["bigger", "larger", "increase", "enlarge", "grow", "raise"]
  private static let downWords: Set<String> = ["smaller", "decrease", "reduce", "shrink", "lower"]

  private static func tokens(_ words: String) -> [String] {
    words.lowercased().replacingOccurrences(of: "\u{2019}", with: "'")
      .split { !($0.isLetter || $0 == "'") }.map(String.init)
  }

  /// "Make the text bigger that you produce", "increase the font size", "text is too small",
  /// "I can't read this, make it bigger", "make the letters much smaller". Nil when a word points
  /// anywhere else, or the direction is missing or contradictory.
  static func textChange(_ words: String, hasReply: Bool) -> Self? {
    let list = tokens(words)
    guard !list.isEmpty, list.allSatisfy(textVocabulary.contains) else { return nil }
    let set = Set(list)
    let complaint = set.contains("read")
    // "It" or "this" is Persi's text only when the person says they cannot read it.
    guard !set.isDisjoint(with: textSubjects) || (complaint && !set.isDisjoint(with: ["it", "this"])) else {
      return nil
    }
    var up = !set.isDisjoint(with: upWords)
    var down = !set.isDisjoint(with: downWords)
    for (index, word) in list.enumerated() where word == "too" && index + 1 < list.count {
      if ["small", "tiny"].contains(list[index + 1]) { up = true }
      if ["big", "large"].contains(list[index + 1]) { down = true }
    }
    if list.contains("up") && (set.contains("turn") || set.contains("bump")) { up = true }
    if list.contains("down") && set.contains("turn") { down = true }
    guard up != down else { return nil }
    let much = !set.isDisjoint(with: ["much", "lot", "way", "far"])
    return .text(up, steps: much ? 2 : 1)
  }

  /// A partial that could still become a request about Persi's text.
  private static func mayBeText(_ words: String) -> Bool {
    let list = tokens(words)
    guard !list.isEmpty, list.allSatisfy(textVocabulary.contains) else { return false }
    // A size word alone ("make it bigger") may still be about the reply window or the screen.
    return !Set(list).isDisjoint(with: textSubjects.union(["read"]))
  }

  static func parse(_ words: String, hasReply: Bool) -> Self? {
    let phrase = normalized(words)
    if resets.contains(phrase) { return .reset }
    if let change = textChange(words, hasReply: hasReply) { return change }
    let targets = subjects(hasReply)
    if phrase.hasPrefix("make "), let size = phrase.split(separator: " ").last,
       ["larger", "bigger", "smaller"].contains(size) {
      let subject = String(phrase.dropFirst(5).dropLast(size.count + 1))
      if targets.contains(subject) { return .scale(size != "smaller") }
      if ["the reply text", "your text", "the response text"].contains(subject)
          || (hasReply && ["the text", "the font"].contains(subject)) { return .text(size != "smaller") }
    }
    for target in targets where phrase.hasPrefix("move " + target + " ") {
      var destination = String(phrase.dropFirst(6 + target.count))
      if destination.hasPrefix("to ") { destination.removeFirst(3) }
      if destination.hasPrefix("the ") { destination.removeFirst(4) }
      if destination.hasSuffix(" corner") { destination.removeLast(7) }
      switch destination {
      case "top", "up": return .move(0.5, 1)
      case "left", "top left": return .move(0, 1)
      case "right", "top right": return .move(1, 1)
      case "bottom", "down": return .move(0.5, 0)
      case "bottom left": return .move(0, 0)
      case "bottom right": return .move(1, 0)
      default: continue // "the reply" may be followed by "window".
      }
    }
    return nil
  }

  func apply(to placement: inout CompanionPlacement) -> String {
    func step(_ value: CGFloat, _ choices: [Int], _ larger: Bool) -> CGFloat {
      let current = Int((value * 100).rounded())
      let next = larger ? choices.first { $0 > current } : choices.last { $0 < current }
      return CGFloat(next ?? current) / 100
    }
    switch self {
    case .scale(let up):
      placement.scale = step(placement.scale, Self.sizes, up)
      return "Reply size is now \(Int((placement.scale * 100).rounded())) percent."
    case .text(let up, let steps):
      for _ in 0..<max(1, steps) { placement.font = step(placement.font, Self.fonts, up) }
      return "Text size is now \(Int((placement.font * 100).rounded())) percent."
    case .move(let x, let y):
      placement.x = x
      placement.y = y
      return "I've moved the reply."
    case .reset:
      placement = CompanionPlacement()
      return "I've reset the bar and reply."
    }
  }
}

/// The anchor is the centre of the mark relative to the usable display. A
/// temporary move around a target never overwrites the person's placement.
struct CompanionPlacement {
  var x: CGFloat = 0.5
  var y: CGFloat = 1
  var scale: CGFloat = 1
  var font: CGFloat = 1
  var followPointer = true

  init(_ saved: [String: Double] = [:]) {
    func value(_ name: String, _ fallback: Double, _ limits: ClosedRange<Double>) -> CGFloat {
      guard let value = saved[name], value.isFinite else { return fallback }
      return min(limits.upperBound, max(limits.lowerBound, value))
    }
    x = value("x", 0.5, 0...1)
    y = value("y", 1, 0...1)
    scale = value("scale", 1, 0.85...1.5)
    font = value("font", 1, 0.9...1.75)
    followPointer = saved["followPointer"] != 0
  }

  var values: [String: Double] {
    ["x": x, "y": y, "scale": scale, "font": font, "followPointer": followPointer ? 1 : 0]
  }

  func destination<Screen>(current: Screen?, pointer: Screen?, fallback: Screen?, busy: Bool) -> Screen? {
    if let current, busy || !followPointer { return current }
    return pointer ?? current ?? fallback
  }

  static func fit(_ rect: CGRect, inside area: CGRect, avoiding obstacles: [CGRect]) -> CGRect {
    func clamped(_ x: CGFloat, _ y: CGFloat) -> CGRect {
      CGRect(x: max(area.minX, min(x, area.maxX - rect.width)),
             y: max(area.minY, min(y, area.maxY - rect.height)), width: rect.width, height: rect.height)
    }
    let origin = clamped(rect.minX, rect.minY)
    guard obstacles.contains(where: { $0.intersects(origin) }) else { return origin }
    let options = obstacles.flatMap { box in
      [clamped(origin.minX, box.minY - rect.height - 10), clamped(origin.minX, box.maxY + 10),
       clamped(box.minX - rect.width - 10, origin.minY), clamped(box.maxX + 10, origin.minY)]
    }
    func score(_ box: CGRect) -> CGFloat {
      let overlap = obstacles.reduce(CGFloat.zero) { prior, other in
        let common = box.intersection(other)
        return prior + (common.isNull ? 0 : common.width * common.height)
      }
      return overlap * 10_000 + hypot(box.minX - origin.minX, box.minY - origin.minY)
    }
    return ([origin] + options).min { score($0) < score($1) } ?? origin
  }
}

/// Drag the official Persi mark. A click opens the single input, a secondary
/// click opens local controls. The rest of the desktop keeps its focus.
private final class CompanionBadge: NSView {
  var toggle: (() -> Void)?
  var drag: ((CGPoint, Bool) -> Void)?
  var options: (() -> NSMenu)?
  private var start: CGPoint?
  private var moved = false
  override var isFlipped: Bool { true }
  override func acceptsFirstMouse(for event: NSEvent?) -> Bool { true }
  override func menu(for event: NSEvent) -> NSMenu? { options?() }
  override func accessibilityPerformPress() -> Bool { toggle?(); return true }
  override func accessibilityPerformShowMenu() -> Bool {
    options?().popUp(positioning: nil, at: CGPoint(x: 0, y: bounds.maxY), in: self)
    return true
  }
  override func mouseDown(with event: NSEvent) { start = NSEvent.mouseLocation; moved = false }
  override func mouseDragged(with event: NSEvent) {
    let p = NSEvent.mouseLocation
    guard let start, moved || hypot(p.x - start.x, p.y - start.y) > 3 else { return }
    moved = true
    drag?(p, false)
  }
  override func mouseUp(with event: NSEvent) {
    guard start != nil else { return }
    start = nil
    if moved { drag?(NSEvent.mouseLocation, true) } else { toggle?() }
  }

  override func draw(_ dirtyRect: NSRect) {
    let tile = bounds.insetBy(dx: 2, dy: 2)
    let path = NSBezierPath(roundedRect: tile, xRadius: tile.width * 0.32, yRadius: tile.width * 0.32)
    NSGradient(colors: [NSColor(srgbRed: 0.53, green: 0.39, blue: 0.93, alpha: 1),
                        NSColor(srgbRed: 0.23, green: 0.10, blue: 0.55, alpha: 1)])?.draw(in: path, angle: 75)
    NSColor.white.withAlphaComponent(0.4).setStroke()
    path.stroke()
    guard let ctx = NSGraphicsContext.current?.cgContext else { return }
    ctx.saveGState()
    defer { ctx.restoreGState() }
    ctx.concatenate(PersiMarkOutlines.transform(fitting: tile.insetBy(dx: tile.width * 0.08, dy: 0)))
    func fill(_ rings: [[CGFloat]], _ colour: NSColor) {
      ctx.addPath(PersiMarkOutlines.path(rings).cgPath)
      ctx.setFillColor(colour.cgColor)
      ctx.fillPath(using: .evenOdd)
    }
    fill(PersiMarkOutlines.orbit, NSColor(srgbRed: 0.78, green: 0.73, blue: 1, alpha: 1))
    fill(PersiMarkOutlines.chevron, .white)
    fill(PersiMarkOutlines.underscore, .white)
    fill(PersiMarkOutlines.moon, .white)
    fill(PersiMarkOutlines.planet, NSColor(srgbRed: 1, green: 0.84, blue: 0.36, alpha: 1))
  }
}

private final class CompanionStatus: NSTextField {
  var toggle: (() -> Void)?
  override func acceptsFirstMouse(for event: NSEvent?) -> Bool { true }
  override func mouseDown(with event: NSEvent) { toggle?() }
  override func accessibilityPerformPress() -> Bool { toggle?(); return true }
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
  var reply = false
  override var isFlipped: Bool { true }
  override func viewDidChangeEffectiveAppearance() {
    super.viewDidChangeEffectiveAppearance()
    needsDisplay = true
  }

  override func draw(_ dirtyRect: NSRect) {
    let path = NSBezierPath(roundedRect: bounds.insetBy(dx: 0.5, dy: 0.5), xRadius: 18, yRadius: 18)
    (reply ? NSColor(white: 0.035, alpha: 0.97) : NSColor.textBackgroundColor).setFill()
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
private final class Voice: NSObject, AVSpeechSynthesizerDelegate, AVAudioPlayerDelegate, @unchecked Sendable {
  private let synthesizer = AVSpeechSynthesizer()
  private var tokens: [ObjectIdentifier: Int] = [:]
  var finished: ((Int, Bool) -> Void)?

  override init() {
    super.init()
    synthesizer.delegate = self
  }

  private var playing: (player: AVAudioPlayer, token: Int)?
  var speaking: Bool { synthesizer.isSpeaking || playing != nil }

  func play(_ data: Data, token: Int) {
    guard let player = try? AVAudioPlayer(data: data, fileTypeHint: AVFileType.mp3.rawValue),
          player.duration > 0, player.duration <= 12 else { finished?(token, false); return }
    player.delegate = self
    playing = (player, token)
    if !player.play() { playing = nil; finished?(token, false) }
  }

  private func settle(_ player: AVAudioPlayer, _ success: Bool) {
    let id = ObjectIdentifier(player)
    DispatchQueue.main.async { [weak self] in
      guard let self, let clip = self.playing, ObjectIdentifier(clip.player) == id else { return }
      self.playing = nil
      self.finished?(clip.token, success)
    }
  }

  func audioPlayerDidFinishPlaying(_ player: AVAudioPlayer, successfully flag: Bool) {
    settle(player, flag)
  }

  func audioPlayerDecodeErrorDidOccur(_ player: AVAudioPlayer, error: Error?) {
    settle(player, false)
  }

  func speak(_ text: String, token: Int) {
    let utterance = AVSpeechUtterance(string: text)
    utterance.rate = AVSpeechUtteranceDefaultSpeechRate
    tokens[ObjectIdentifier(utterance)] = token
    synthesizer.speak(utterance)
  }

  func stop() {
    if let clip = playing {
      playing = nil
      clip.player.stop()
      finished?(clip.token, false)
    }
    synthesizer.stopSpeaking(at: .immediate)
  }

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
final class LiveCompanion: NSObject, NSTextFieldDelegate, NSWindowDelegate {
  var onStop: (() -> Void)?
  var onPanelFrame: ((CGRect, CGRect) -> Void)?
  var onPanelKey: ((Bool) -> Void)?
  var onMute: ((Bool) -> Void)?
  var onFinishDictation: ((Int) -> Void)?
  var onEnableVoice: (() -> Void)?
  var onTyped: ((String, Bool) -> Void)?
  var onMode: ((AgentMode) -> Void)?
  var onSpeaking: ((Bool) -> Void)?

  private static let width: CGFloat = 532
  private static let height: CGFloat = 64
  private let glass = CompanionCard(frame: CGRect(x: 0, y: 0, width: width, height: height))
  private lazy var panel = CompanionSurface(size: CGSize(width: Self.width, height: Self.height), keyable: true)
  private let badge = CompanionBadge()
  private let status = CompanionStatus(labelWithString: "")
  private let root = NSView()
  private var mode: AgentMode = .guide
  private var possible: [AgentMode] = []
  private var expanded = false
  private var target: CGRect?
  private var display: NSScreen?
  private var displayTimer: Timer?
  private var candidate: UInt32?
  private var lastVisibleFrame: CGRect?
  // Keep presentation preferences local. No grants, content or mode are stored here.
  private static let defaults = UserDefaults(suiteName: (Bundle.main.bundleIdentifier ?? "dev.persi") + ".hands.overlay") ?? .standard
  private var placement = CompanionPlacement(defaults.dictionary(forKey: "appearance") as? [String: Double] ?? [:])
  var calloutScale: CGFloat { placement.scale * placement.font }
  var occupied: [CGRect] { [panel.frame] + (bubble.isVisible ? [bubble.frame] : []) }
  private let mute = AgentPanelButton()
  private let finish = AgentPanelButton()
  private let level = CALayer()
  private var practicing = false
  private var dictation: Int?
  private var finishing: Int?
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
    bubbleText.textColor = .white
    view.reply = true
    bubbleText.font = .systemFont(ofSize: 16)
    bubbleText.maximumNumberOfLines = 0
    bubbleText.frame = CGRect(x: 16, y: 10, width: Self.width - 32, height: 40)
    view.addSubview(bubbleText)
    surface.contentView = view
    return surface
  }()
  private var bubbleHide: DispatchWorkItem?
  private var replyContext = ReplyContext()
  private var replyNotice: DispatchWorkItem?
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
    panel.delegate = self
    panel.contentView = root
    root.addSubview(glass)
    root.addSubview(badge)
    badge.setAccessibilityElement(true)
    badge.setAccessibilityRole(.button)
    badge.setAccessibilityLabel("Ask Persi or show overlay settings")
    badge.toggle = { [weak self] in self?.toggleInput() }
    badge.options = { [weak self] in self?.menu() ?? NSMenu() }
    badge.drag = { [weak self] p, done in self?.drag(to: p, finished: done) }
    status.toggle = badge.toggle
    status.setAccessibilityRole(.button)
    for button in [mute, stop] {
      button.isBordered = false
      button.imagePosition = .imageOnly
      button.wantsLayer = true
      button.layer?.cornerRadius = 18
    }
    let muteAction = closure { [weak self] in self?.toggleMicrophone() }
    mute.target = muteAction
    mute.action = #selector(AgentClosure.fire(_:))
    place(mute, in: glass, Self.width - 92, 14, 36, 36)
    level.backgroundColor = NSColor.white.cgColor
    level.cornerRadius = 1
    level.isHidden = true
    mute.layer?.addSublayer(level)
    finish.title = "Finish"
    finish.toolTip = "Finish dictating this request"
    finish.setAccessibilityLabel("Finish dictation")
    finish.isBordered = false
    finish.wantsLayer = true
    finish.layer?.backgroundColor = NSColor.systemIndigo.withAlphaComponent(0.14).cgColor
    finish.target = closure { [weak self] in
      guard let self, let number = self.dictation, self.finishing != number,
            !self.confirming, !self.handingOff, !self.finish.isHidden,
            self.field.stringValue.isEmpty else { return }
      self.finishing = number
      self.releaseInput()
      self.render()
      self.onFinishDictation?(number)
    }
    finish.action = #selector(AgentClosure.fire(_:))
    glass.addSubview(finish)
    stop.image = NSImage(systemSymbolName: "stop.fill", accessibilityDescription: nil)?
      .withSymbolConfiguration(.init(pointSize: 13, weight: .medium))
    stop.contentTintColor = .white
    stop.layer?.backgroundColor = NSColor.black.cgColor
    stop.layer?.borderWidth = 1
    stop.layer?.borderColor = NSColor.white.withAlphaComponent(0.48).cgColor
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
    status.textColor = .labelColor
    updateRecipient([])
    render()
    voice.finished = { [weak self] token, spoken in self?.voiceFinished(token, spoken) }
  }

  // MARK: Panel

  func show(mode: AgentMode, possible: [AgentMode], recipients: [String], practice: Bool = false) {
    practicing = practice
    if practice {
      stop.toolTip = "End voice check"
      stop.setAccessibilityLabel(stop.toolTip)
      badge.setAccessibilityLabel("Voice check")
      badge.options = { NSMenu() }
    }
    speechAvailable = false
    update(mode: mode, possible: possible, recipients: recipients)
    let saved = Self.defaults.integer(forKey: "display")
    let pinned = NSScreen.screens.first { AgentDisplays.map(screen: $0).map { Int($0.displayID) == saved } == true }
    display = placement.destination(current: pinned, pointer: AgentDisplays.pointerScreen(),
                                    fallback: NSScreen.main, busy: false)
    expanded = practice
    field.isEditable = !practice
    render()
    panel.orderFrontRegardless()
    tip = CGPoint(x: panel.frame.midX, y: panel.frame.maxY - 24)
    // Read the same point as capture, without installing another global input monitor.
    // Default run-loop mode also leaves an open menu or a drag alone.
    displayTimer?.invalidate()
    displayTimer = Timer.scheduledTimer(withTimeInterval: 0.125, repeats: true) { [weak self] timer in
      MainActor.assumeIsolated {
        guard let self else { timer.invalidate(); return }
        self.followDisplay()
      }
    }
    displayTimer?.tolerance = 0.02
  }

  private func followDisplay(pointer: NSScreen? = AgentDisplays.pointerScreen()) {
    let id = display.flatMap(AgentDisplays.id)
    let current = connectedDisplay
    let busy = confirming || handingOff || NSEvent.pressedMouseButtons != 0 || flight != nil
      || (expanded && panel.isKeyWindow && !field.stringValue.isEmpty)
    guard let next = placement.destination(current: current, pointer: pointer,
                                            fallback: NSScreen.main, busy: busy),
          let nextID = AgentDisplays.id(next) else { candidate = nil; return }
    if nextID == id {
      candidate = nil
      display = next
      if !busy && lastVisibleFrame != next.visibleFrame { layoutStatus() }
      return
    }
    // Ignore a brief pass over a display seam. Do not delay unplug recovery.
    if current != nil && candidate != nextID { candidate = nextID; return }
    candidate = nil
    display = next
    layoutStatus()
    // A visible flight and any ink stay at their real, observed target.
    if !mark.isVisible { tip = CGPoint(x: panel.frame.midX, y: panel.frame.maxY - 24) }
  }

  func update(mode: AgentMode, possible: [AgentMode], recipients: [String]) {
    self.mode = mode
    self.possible = possible
    updateRecipient(recipients)
    render()
  }

  private func updateRecipient(_ recipients: [String]) {
    let names = recipients.joined(separator: ", ")
    recipient.stringValue = names.isEmpty ? (practicing ? "Voice check" : "Local only") : "Screen → \(names)"
    recipient.toolTip = names.isEmpty ? "Nothing leaves this Mac" : "Sharing the screen and your request with \(names)"
    recipient.setAccessibilityLabel(recipient.toolTip)
  }

  func windowDidBecomeKey(_ notification: Notification) { onPanelKey?(true) }
  func windowDidResignKey(_ notification: Notification) { onPanelKey?(false) }

  func hide() {
    replyContext = ReplyContext()
    replyNotice?.cancel()
    replyNotice = nil
    displayTimer?.invalidate()
    displayTimer = nil
    candidate = nil
    dictation = nil
    finishing = nil
    onPanelKey?(false)
    cancelAll()
    field.abortEditing()
    field.stringValue = ""
    transcript = ""
    field.placeholderAttributedString = nil
    bubbleText.stringValue = ""
    panel.orderOut(nil)
    target = nil
    mark.orderOut(nil)
    bubble.orderOut(nil)
  }

  private func toggleInput() {
    guard !practicing, !confirming, !handingOff else { return }
    expanded.toggle()
    if !expanded { panel.makeFirstResponder(nil); panel.resignKey() }
    render()
    if expanded {
      panel.makeKeyAndOrderFront(nil)
      panel.makeFirstResponder(field)
    }
  }

  private func menu() -> NSMenu {
    let menu = NSMenu()
    menu.autoenablesItems = false
    func add(_ to: NSMenu, _ title: String, _ value: String, checked: Bool = false) -> NSMenuItem {
      let item = to.addItem(withTitle: title, action: #selector(choose(_:)), keyEquivalent: "")
      item.target = self
      item.representedObject = value
      item.state = checked ? .on : .off
      return item
    }
    func group(_ title: String) -> NSMenu {
      let item = menu.addItem(withTitle: title, action: nil, keyEquivalent: "")
      let submenu = NSMenu(title: title)
      submenu.autoenablesItems = false
      item.submenu = submenu
      return submenu
    }
    _ = add(menu, expanded ? "Hide input" : "Type a request", "input")
    _ = add(menu, mute.toolTip ?? "Microphone", "microphone")
    // No mode choice: Persi always acts, and a request to show or point at something points.
    menu.addItem(.separator())
    let position = group("Position")
    _ = add(position, "Follow pointer across displays", "follow", checked: placement.followPointer)
    position.addItem(.separator())
    for (name, id) in [("Top centre", "top"), ("Top left", "left"), ("Top right", "right"), ("Bottom centre", "bottom")] {
      _ = add(position, name, id)
    }
    let size = group("Overlay size")
    for value in ReplyAdjustment.sizes {
      _ = add(size, "\(value)%", "scale:\(value)", checked: Int((placement.scale * 100).rounded()) == value)
    }
    let font = group("Text size")
    for value in ReplyAdjustment.fonts {
      _ = add(font, "\(value)%", "font:\(value)", checked: Int((placement.font * 100).rounded()) == value)
    }
    _ = add(menu, "Reset appearance", "reset")
    return menu
  }

  private func toggleMicrophone() {
    if speechAvailable { onMute?(!muted) } else { onEnableVoice?() }
  }

  @objc private func choose(_ sender: NSMenuItem) {
    guard let pick = sender.representedObject as? String else { return }
    if let choice = AgentMode(rawValue: pick) {
      if possible.contains(choice), !confirming, !handingOff { onMode?(choice) }
      return
    }
    switch pick {
    case "input": toggleInput(); return
    case "microphone": toggleMicrophone(); return
    case "follow": placement.followPointer.toggle()
    case "reset": placement = CompanionPlacement()
    case "left", "right", "top", "bottom":
      placement.x = pick == "left" ? 0 : (pick == "right" ? 1 : 0.5)
      placement.y = pick == "bottom" ? 0 : 1
    default:
      let parts = pick.split(separator: ":")
      guard parts.count == 2, let percent = Double(parts[1]) else { return }
      var values = placement.values
      values[String(parts[0])] = percent / 100
      placement = CompanionPlacement(values)
    }
    savePosition()
    render()
  }

  func routeSpeech(_ words: String, utterance: Int, final: Bool) -> (text: String, change: ReplyAdjustment?) {
    replyContext.speech(words, number: utterance, visible: bubble.isVisible, final: final)
  }

  @discardableResult
  func adjustReply(_ change: ReplyAdjustment) -> String {
    guard !confirming, !handingOff, flight == nil else {
      // Keep the approval and the pointer target in place. Only the bar's
      // status changes, then it returns to the current state.
      replyNotice?.cancel()
      let clear = DispatchWorkItem { [weak self] in
        self?.replyNotice = nil
        self?.render()
      }
      replyNotice = clear
      render()
      DispatchQueue.main.asyncAfter(deadline: .now() + 3, execute: clear)
      return "Finish the current step first."
    }
    let feedback = change.apply(to: &placement)
    if !practicing { savePosition() }
    render()
    // Keep the existing answer and extend its reading time. Practice speaks
    // the result separately and never changes the saved appearance.
    if !practicing {
      showReply(bubble.isVisible ? bubbleText.stringValue : feedback)
    }
    return feedback
  }

  private func savePosition() {
    Self.defaults.set(placement.values, forKey: "appearance")
    if let display, let id = AgentDisplays.map(screen: display)?.displayID {
      Self.defaults.set(Int(id), forKey: "display")
    }
  }

  private func drag(to point: CGPoint, finished: Bool) {
    guard let screen = AgentDisplays.pointerScreen(at: point) else { return }
    display = screen
    let area = screen.visibleFrame.insetBy(dx: 8, dy: 8)
    placement.x = min(1, max(0, (point.x - area.minX) / max(1, area.width)))
    placement.y = min(1, max(0, (point.y - area.minY) / max(1, area.height)))
    layoutStatus()
    if finished { savePosition() }
  }

  func avoid(_ rect: CGRect?) {
    target = rect?.insetBy(dx: -10, dy: -10)
    layoutStatus()
  }

  // A display can be unplugged between the last pointer sample and laying out a prompt.
  private var connectedDisplay: NSScreen? {
    guard let id = display.flatMap(AgentDisplays.id) else { return nil }
    return NSScreen.screens.first { AgentDisplays.id($0) == id }
  }

  private var usable: CGRect {
    return (connectedDisplay ?? NSScreen.main)?.visibleFrame.insetBy(dx: 8, dy: 8) ?? CGRect(x: 0, y: 0, width: 1024, height: 768)
  }

  func controlTextDidBeginEditing(_ notification: Notification) {
    guard let editor = field.currentEditor() as? NSTextView else { return }
    editor.isAutomaticQuoteSubstitutionEnabled = false
    editor.isAutomaticDashSubstitutionEnabled = false
    editor.isAutomaticSpellingCorrectionEnabled = false
  }

  func controlTextDidChange(_ notification: Notification) {
    replyContext.edit(empty: field.stringValue.isEmpty, visible: bubble.isVisible)
    if dictation != nil { layoutStatus() }
  }

  private func releaseInput() {
    panel.makeFirstResponder(nil)
    panel.resignKey()
  }

  private func submitTyped() {
    let text = field.stringValue
    let hasReply = replyContext.submit(visible: bubble.isVisible)
    field.stringValue = ""
    guard !text.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty else { return }
    if dictation == nil { transcript = "" }
    if voiceNotice == "Try again or type" { voiceNotice = nil }
    expanded = false
    releaseInput()
    render()
    onTyped?(text, hasReply)
  }

  private func render() {
    let shown: CompanionState = paused ? .paused : state
    markView.state = shown
    if paused { status.stringValue = "Paused while you work" }
    else if replyNotice != nil { status.stringValue = "Finish the current step first." }
    else if let override { status.stringValue = override }
    else if shown == .idle || shown == .listening {
      status.stringValue = voiceNotice ?? (muted ? "Muted" : (listening ? "Listening" : "Mic off"))
    } else { status.stringValue = shown.title }
    if shown == .idle || shown == .listening || shown == .done || shown == .error {
      mark.orderOut(nil)
    }
    layoutStatus()
    updateInput()
  }

  private func layoutStatus() {
    lastVisibleFrame = display?.visibleFrame
    let area = usable
    let ui = min(placement.scale, max(0.8, area.width / 420))
    let type = ui * placement.font
    badge.toolTip = "Click to type or dictate. Drag to move. Right-click for appearance settings."
    status.toolTip = status.stringValue + " · Click to type or dictate"
    if practicing {
      badge.toolTip = "Voice check only. No screen sharing or actions."
      status.toolTip = badge.toolTip
    }
    recipient.font = .systemFont(ofSize: 10.5 * type, weight: .medium)
    status.font = expanded ? recipient.font : .systemFont(ofSize: 13 * type, weight: .medium)
    field.font = .systemFont(ofSize: 16 * type)
    let mic = 32 * ui, circle = 23 * ui, logo = 52 * ui
    let pad = 13 * ui, gap = 7 * ui
    let small = min(350 * ui, ceil(max(status.intrinsicContentSize.width, recipient.intrinsicContentSize.width)) + 6)
    let width = min(area.width, ceil(expanded ? 435 * ui : max(108 * ui, small + pad * 2 + circle + gap * 2 + mic)))
    let height = ceil(max((expanded ? 58 : 43) * ui, (expanded ? 41 : 33) * type + 8 * ui))
    let size = CGSize(width: width, height: height + logo - 3 * ui)
    let requested = CGRect(x: area.minX + area.width * placement.x - width / 2,
                           y: area.minY + area.height * placement.y - size.height + logo / 2,
                           width: width, height: size.height)
    let obstacles = [target, confirmSurface?.frame, handoffSurface?.frame].compactMap { $0 }
    let frame = CompanionPlacement.fit(requested, inside: area, avoiding: obstacles)
    if panel.frame != frame { panel.setFrame(frame, display: true) }
    glass.frame = CGRect(x: 0, y: 0, width: width, height: height)
    badge.frame = CGRect(x: (width - logo) / 2, y: size.height - logo, width: logo, height: logo)
    // The empty space beside the badge belongs to the app behind us.
    onPanelFrame?(panel.convertToScreen(glass.frame), panel.convertToScreen(badge.frame))
    stop.frame = CGRect(x: width - circle - 9 * ui, y: (height - circle) / 2, width: circle, height: circle)
    stop.layer?.cornerRadius = circle / 2
    stop.image = NSImage(systemSymbolName: "stop.fill", accessibilityDescription: nil)?
      .withSymbolConfiguration(.init(pointSize: 10 * ui, weight: .bold))
    mute.isHidden = false
    field.isHidden = !expanded
    mute.frame = CGRect(x: stop.frame.minX - gap - mic, y: (height - mic) / 2, width: mic, height: mic)
    mute.layer?.cornerRadius = mic / 2
    let available = mute.frame.minX - gap - pad
    let top = ceil((expanded ? 22 : 17) * type), bottom = ceil(14 * type)
    let inset = max(0, (height - top - bottom) / 2)
    finish.isHidden = !expanded || dictation == nil || finishing == dictation || !listening || muted || !field.stringValue.isEmpty
      || confirming || handingOff || available < 160 * ui
    finish.font = .systemFont(ofSize: min(16, 12 * type), weight: .medium)
    let button = max(62 * ui, ceil(finish.intrinsicContentSize.width))
    finish.frame = CGRect(x: pad + available - button, y: (height - 28 * ui) / 2, width: button, height: 28 * ui)
    finish.layer?.cornerRadius = finish.frame.height / 2
    let inputWidth = finish.isHidden ? available : available - button - gap
    field.frame = CGRect(x: pad, y: inset, width: max(0, inputWidth), height: top)
    status.frame = expanded
      ? CGRect(x: pad, y: inset + top, width: min(inputWidth * 0.46, ceil(status.intrinsicContentSize.width) + 4), height: bottom)
      : field.frame
    let left = expanded ? status.frame.maxX + gap : pad
    recipient.frame = CGRect(x: left, y: inset + top, width: max(0, pad + inputWidth - left), height: bottom)
    if bubble.isVisible { layoutReply(bubbleText.stringValue) }
  }

  private func updateInput() {
    let live = speechAvailable && listening && !muted
    let symbol = live ? "waveform" : (muted ? "mic.slash.fill" : "mic.fill")
    mute.image = NSImage(systemSymbolName: symbol, accessibilityDescription: nil)?
      .withSymbolConfiguration(.init(pointSize: 16, weight: .medium))
    mute.layer?.backgroundColor = NSColor.systemIndigo.withAlphaComponent(live ? 1 : 0.13).cgColor
    mute.contentTintColor = live ? .white : .systemIndigo
    mute.toolTip = !speechAvailable ? "Start microphone" : (muted ? "Listen again" : "Mute the microphone")
    mute.setAccessibilityLabel(mute.toolTip)
    if !live { level.isHidden = true }
    let prompt = practicing ? (live ? "Say “Can you hear me?”" : "Click the mic to try your voice")
                            : (live ? "Speak or type a request" : "Type or click the mic to speak")
    field.placeholderAttributedString = NSAttributedString(
      string: transcript.isEmpty ? prompt : transcript,
      attributes: [.font: field.font ?? NSFont.systemFont(ofSize: 17),
                   .foregroundColor: transcript.isEmpty ? NSColor.secondaryLabelColor : NSColor.labelColor])
  }

  func setState(_ raw: String, label: String?, transcript text: String?, recipient name: String?) {
    state = CompanionState(rawValue: raw) ?? .idle
    if text != nil && state == .thinking { target = nil }
    override = label
    if dictation == nil {
      if let text { transcript = text }
      else if state == .idle || state == .listening { transcript = "" }
    }
    if let name { updateRecipient([name]) }
    render()
    // The desktop re-sends the last state to focus a running session; the panel never activates.
    if panel.isVisible && !confirming && !handingOff { panel.orderFrontRegardless() }
  }

  func setPartial(_ text: String, utterance: Int? = nil) {
    if let current = dictation, let utterance, utterance < current { return }
    dictation = text.isEmpty ? nil : utterance
    if dictation != finishing { finishing = nil }
    voiceNotice = nil
    transcript = text
    render()
  }

  func endDictation(_ number: Int, empty: Bool) {
    guard dictation == number else { return }
    dictation = nil
    finishing = nil
    if !empty && field.stringValue.isEmpty && panel.isKeyWindow { releaseInput() }
    transcript = ""
    if empty && listening && !muted { voiceNotice = "Try again or type" }
    render()
  }

  /// A short, local meter. No sample or level is stored or sent to the desktop.
  func setInputLevel(_ db: Float) {
    guard listening, !muted else { return }
    CATransaction.begin()
    CATransaction.setDisableActions(true)
    defer { CATransaction.commit() }
    let width = max(2, min(1, CGFloat((db + 65) / 45)) * mute.bounds.width * 0.62)
    level.frame = CGRect(x: (mute.bounds.width - width) / 2, y: mute.bounds.height * 0.13,
                         width: width, height: 2)
    level.isHidden = false
  }

  /// Teach the real Stop control without sending a click or moving the pointer.
  func showPracticeStop(_ on: Bool) {
    guard practicing else { return }
    stop.layer?.borderColor = (on ? NSColor.systemYellow : NSColor.white.withAlphaComponent(0.48)).cgColor
    stop.layer?.borderWidth = on ? 3 : 1
  }

  func setListening(_ on: Bool) {
    listening = on
    if !on { replyContext.cancelSpeech() }
    if !on { dictation = nil; finishing = nil; transcript = ""; voiceNotice = nil }
    render()
  }

  func voiceEnabled() {
    speechAvailable = true
    muted = false
    voiceNotice = nil
    render()
  }

  func voiceDisabled() {
    replyContext.cancelSpeech()
    speechAvailable = false
    listening = false
    dictation = nil
    finishing = nil
    muted = false
    transcript = ""
    voiceNotice = "Voice off"
    render()
  }

  func voiceUnavailable(_ reason: String = "Speech unavailable") {
    voiceNotice = reason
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
    if let label, override == nil { status.stringValue = label }
    avoid(CGRect(x: target.x - 24, y: target.y - 24, width: 48, height: 48))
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
    let area = usable
    // Larger text gets a wider reply, so a line keeps a readable number of words.
    let width = min(area.width, 410 * placement.scale * max(1, placement.font * 0.8))
    let available = max(44, area.height - panel.frame.height - 24)
    bubbleText.font = .systemFont(ofSize: min(30, 16 * calloutScale), weight: .medium)
    let measured = bubbleText.sizeThatFits(CGSize(width: width - 32, height: available))
    let height = min(available, max(44, ceil(measured.height) + 24))
    let requested = CGRect(x: panel.frame.midX - width / 2, y: panel.frame.minY - height - 8, width: width, height: height)
    let frame = CompanionPlacement.fit(requested, inside: area, avoiding: [panel.frame, target].compactMap { $0 })
    bubble.setFrame(frame, display: false)
    bubbleText.frame = CGRect(x: 16, y: 12, width: width - 32, height: height - 24)
  }

  private func showReply(_ text: String) {
    layoutReply(text)
    if !confirming && !handingOff { bubble.orderFrontRegardless() }
    bubbleHide?.cancel()
    let hide = DispatchWorkItem { [weak self] in self?.bubble.orderOut(nil) }
    bubbleHide = hide
    let readingTime = min(35, max(6, Double(text.count) / 15))
    DispatchQueue.main.asyncAfter(deadline: .now() + readingTime, execute: hide)
  }

  func say(_ text: String, speak: Bool, sample: Data? = nil, showBubble: Bool = true, completion: @escaping (Bool) -> Void) {
    silence()
    if showBubble { showReply(text) }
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
    if let sample { voice.play(sample, token: turn.token) }
    else { voice.speak(text, token: turn.token) }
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
    guard let point, let screen = AgentDisplays.pointerScreen(at: point) else {
      let requested = CGRect(x: panel.frame.midX - size.width / 2, y: panel.frame.minY - size.height - 12,
                             width: size.width, height: size.height)
      surface.setFrame(CompanionPlacement.fit(requested, inside: usable, avoiding: [panel.frame]), display: false)
      return
    }
    let area = screen.visibleFrame.insetBy(dx: 8, dy: 8)
    var origin = CGPoint(x: point.x - 40, y: point.y - 28 - size.height)
    if origin.y < area.minY { origin.y = point.y + 28 }
    origin.x = min(max(area.minX, origin.x), area.maxX - size.width)
    origin.y = min(max(area.minY, origin.y), area.maxY - size.height)
    surface.setFrame(CompanionPlacement.fit(CGRect(origin: origin, size: size), inside: area, avoiding: [panel.frame]), display: false)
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
    layoutStatus()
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
    layoutStatus()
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
    layoutStatus()
    surface.orderFrontRegardless()
    send.arm()
  }

  private func answerHandoff(_ answer: String, _ text: String) {
    guard let done = handoffDone else { return }
    handoffDone = nil
    handoffSurface?.orderOut(nil)
    handoffSurface = nil
    layoutStatus()
    done(answer, text)
  }

  func dismissHandoff() { answerHandoff("cancel", "") }

  // MARK: Cancel

  /// Esc once: cancel the open pill and stop the voice.
  func escape() {
    if expanded && !confirming && !handingOff { toggleInput() }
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
