import AppKit

/// `window full|fill|bigger|smaller|restore|exit` for the front window only. Frames are Quartz
/// points with the origin at the top left of the primary display, as Accessibility reports them.
/// The plan, the read-back and the memory are pure, so AgentTests drives them with a fake window;
/// LiveInput supplies the real reads and writes.
enum AgentWindowAction: String, CaseIterable {
  case full, fill, bigger, smaller, restore, exit
}

struct AgentWindowDisplay: Equatable {
  let frame: CGRect
  let visible: CGRect
}

/// What the helper read from the window.
struct AgentWindowState: Equatable {
  var frame: CGRect
  var fullScreen: Bool
  /// `AXFullScreen` can be set.
  var canFullScreen: Bool
  /// Size and position can both be set.
  var canResize: Bool
}

/// Persi's last change to one window, for "put it back". In memory, for this helper run only.
struct AgentWindowChange: Equatable {
  let before: CGRect
  /// The frame Persi set and read back, or nil when Persi made the window full screen.
  let set: CGRect?
}

enum AgentWindowStep: Equatable {
  /// Nothing to post; the reason tells the person why.
  case finish(String?)
  case refuse(String)
  case fullScreen(Bool)
  case frame(CGRect, note: String?)
}

enum AgentWindowWrite: Equatable {
  case fullScreen(Bool)
  case size(CGSize)
  case position(CGPoint)
}

enum AgentWindow {
  /// Bigger and smaller change each side by this share, centred, inside the visible frame.
  static let step: CGFloat = 0.15
  /// Smaller never goes below this, or below the window's own size when it is already smaller.
  static let minimum = CGSize(width: 480, height: 320)
  static let exact: CGFloat = 2
  /// An app that rounds its size (to a text grid, say) may stop this far from the goal.
  static let rounding: CGFloat = 24
  static let frameDeadline: TimeInterval = 1.0
  static let fullScreenDeadline: TimeInterval = 1.5
  static let poll: TimeInterval = 0.05

  static func matches(_ a: CGRect, _ b: CGRect, _ tolerance: CGFloat) -> Bool {
    abs(a.minX - b.minX) <= tolerance && abs(a.minY - b.minY) <= tolerance &&
      abs(a.maxX - b.maxX) <= tolerance && abs(a.maxY - b.maxY) <= tolerance
  }

  /// The display holding most of the window, or the nearest one when it is on none.
  static func display(for frame: CGRect, among displays: [AgentWindowDisplay]) -> AgentWindowDisplay? {
    var best: (display: AgentWindowDisplay, area: CGFloat)?
    for display in displays {
      let overlap = display.frame.intersection(frame)
      let area = overlap.isNull ? 0 : overlap.width * overlap.height
      if area > (best?.area ?? 0) { best = (display, area) }
    }
    if let best { return best.display }
    func distance(_ rect: CGRect) -> CGFloat { hypot(rect.midX - frame.midX, rect.midY - frame.midY) }
    return displays.min { distance($0.frame) < distance($1.frame) }
  }

  /// One step bigger or smaller, centred on the window and kept inside `area`.
  static func resized(_ frame: CGRect, bigger: Bool, inside area: CGRect) -> CGRect {
    let factor = bigger ? 1 + step : 1 / (1 + step)
    var width = (frame.width * factor).rounded(), height = (frame.height * factor).rounded()
    if !bigger {
      width = max(width, min(minimum.width, frame.width))
      height = max(height, min(minimum.height, frame.height))
    }
    width = min(width, area.width)
    height = min(height, area.height)
    let x = min(max((frame.midX - width / 2).rounded(), area.minX), area.maxX - width)
    let y = min(max((frame.midY - height / 2).rounded(), area.minY), area.maxY - height)
    return CGRect(x: x, y: y, width: width, height: height)
  }

  static func plan(_ action: AgentWindowAction, _ state: AgentWindowState, display: AgentWindowDisplay,
                   last: AgentWindowChange?) -> AgentWindowStep {
    switch action {
    case .full:
      if state.fullScreen { return .finish("already_full") }
      if state.canFullScreen { return .fullScreen(true) }
      guard state.canResize else { return .refuse("not_resizable") }
      return matches(state.frame, display.visible, exact)
        ? .finish("already_filled") : .frame(display.visible, note: "filled_instead")
    case .exit:
      guard state.fullScreen else { return .finish("not_full") }
      return state.canFullScreen ? .fullScreen(false) : .refuse("not_resizable")
    case .fill:
      if state.fullScreen { return .refuse("in_full_screen") }
      guard state.canResize else { return .refuse("not_resizable") }
      return matches(state.frame, display.visible, exact)
        ? .finish("already_filled") : .frame(display.visible, note: nil)
    case .bigger, .smaller:
      if state.fullScreen { return .refuse("in_full_screen") }
      guard state.canResize else { return .refuse("not_resizable") }
      let goal = resized(state.frame, bigger: action == .bigger, inside: display.visible)
      if matches(goal, state.frame, exact) { return .refuse(action == .bigger ? "at_largest" : "at_smallest") }
      return .frame(goal, note: nil)
    case .restore:
      guard let last else { return .refuse("nothing_to_restore") }
      guard let set = last.set else {
        // Persi made it full screen: leaving full screen puts the earlier frame back.
        guard state.fullScreen else { return .refuse("restore_changed") }
        return state.canFullScreen ? .fullScreen(false) : .refuse("not_resizable")
      }
      if state.fullScreen { return .refuse("in_full_screen") }
      guard matches(state.frame, set, exact) else { return .refuse("restore_changed") }
      guard state.canResize else { return .refuse("not_resizable") }
      return .frame(last.before, note: nil)
    }
  }

  /// With AXFullScreen on, the window spans the display's width and reaches its bottom, and holds
  /// at least half its height. The top is not checked: a notched display keeps an inset free, and
  /// Chrome reports its full screen window without the toolbar strip it shows at the top (t91:
  /// y 133 and 860 tall on a 993 pt display), while Safari and Electron cover it all.
  static func fillsDisplay(_ frame: CGRect, _ display: CGRect) -> Bool {
    abs(frame.minX - display.minX) <= exact && abs(frame.maxX - display.maxX) <= exact &&
      abs(frame.maxY - display.maxY) <= exact && frame.minY >= display.minY - exact &&
      frame.height >= display.height / 2
  }

  /// A frame that stopped moving is right when it is within the rounding of the goal. Bigger and
  /// smaller also accept an app's own size limit: the size moved the right way by at least half
  /// of the step.
  static func accepts(_ actual: CGRect, goal: CGRect, before: CGRect, stepped: Bool) -> Bool {
    if matches(actual, goal, rounding) { return true }
    guard stepped else { return false }
    func half(_ planned: CGFloat, _ moved: CGFloat) -> Bool {
      abs(planned) < 1 || (moved * planned > 0 && abs(moved) >= abs(planned) / 2)
    }
    let width = goal.width - before.width, height = goal.height - before.height
    return (abs(width) >= 1 || abs(height) >= 1) &&
      half(width, actual.width - before.width) && half(height, actual.height - before.height)
  }

  /// Posts one step and reads it back. `post` checks Stop and claims the act before each write.
  /// `read` returns nil while the window cannot be confirmed (gone, replaced, not in front).
  /// Stop after a write is uncertain: no rollback, and a full screen animation cannot be undone.
  static func run(_ step: AgentWindowStep, action: AgentWindowAction, before: AgentWindowState,
                  display: AgentWindowDisplay, post: ([AgentWindowWrite]) -> (String, String?),
                  read: () -> AgentWindowState?, live: () -> Bool, now: () -> TimeInterval,
                  pause: () -> Void) -> (outcome: String, reason: String?, frame: CGRect?) {
    let deadline: TimeInterval
    let writes: [AgentWindowWrite]
    let done: (AgentWindowState, CGRect?) -> Bool
    var note: String?
    switch step {
    case .finish(let reason): return ("done", reason, nil)
    case .refuse(let reason): return ("refused", reason, nil)
    case .fullScreen(let on):
      deadline = fullScreenDeadline
      writes = [.fullScreen(on)]
      // Entering must cover the display, and both ways must hold one frame for two reads: an
      // app can set or clear AXFullScreen while its animation still moves the window (t101).
      done = { state, previous in
        state.fullScreen == on && previous.map { matches($0, state.frame, 0.5) } == true &&
          (!on || fillsDisplay(state.frame, display.frame))
      }
    case .frame(let goal, let reason):
      deadline = frameDeadline
      note = reason
      // Size, then position, then size again: a move can let a clamped size grow.
      writes = [.size(goal.size), .position(goal.origin), .size(goal.size)]
      let stepped = action == .bigger || action == .smaller
      done = { state, previous in
        !state.fullScreen && (matches(state.frame, goal, exact) ||
          (previous.map { matches($0, state.frame, 0.5) } == true &&
            accepts(state.frame, goal: goal, before: before.frame, stepped: stepped)))
      }
    }
    let posted = post(writes)
    guard posted.0 == "done" else { return (posted.0, posted.1, nil) }
    let end = now() + deadline
    var previous: CGRect?
    repeat {
      guard live() else { return ("unknown_effect", "cancelled", nil) }
      if let state = read() {
        if done(state, previous) { return ("done", note, state.frame) }
        previous = state.frame
      } else {
        previous = nil
      }
      pause()
    } while now() < end
    return live() ? ("unknown_effect", "layout_unverified", nil) : ("unknown_effect", "cancelled", nil)
  }

  /// The memory after a step: a frame change is remembered, entering full screen too, and a
  /// restore or leaving full screen forgets it. Anything that did not finish keeps it as it was.
  static func remember(_ action: AgentWindowAction, step: AgentWindowStep, outcome: String, before: CGRect,
                       measured: CGRect?, last: AgentWindowChange?) -> AgentWindowChange? {
    guard outcome == "done" else { return last }
    switch step {
    case .finish, .refuse: return last
    case .fullScreen(let on): return on ? AgentWindowChange(before: before, set: nil) : nil
    case .frame:
      if action == .restore { return nil }
      return measured.map { AgentWindowChange(before: before, set: $0) } ?? last
    }
  }
}

/// Window ID to Persi's last change. Lives only as long as this helper.
final class AgentWindowMemory {
  static let shared = AgentWindowMemory()
  private let lock = NSLock()
  private var changes: [UInt32: AgentWindowChange] = [:]

  func last(_ id: UInt32) -> AgentWindowChange? {
    lock.lock()
    defer { lock.unlock() }
    return changes[id]
  }

  func record(_ id: UInt32, _ change: AgentWindowChange?) {
    lock.lock()
    defer { lock.unlock() }
    changes[id] = change
  }
}
