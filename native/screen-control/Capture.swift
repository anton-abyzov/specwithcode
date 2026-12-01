import AppKit
import ApplicationServices
import Carbon

final class ViewerCapture {
  let parent: pid_t
  init(parent: pid_t = getppid()) { self.parent = parent }
  var until: UInt64 = 0
  var retried = false
  /// Modifiers this capture reported down, for `modifierEdges`.
  var heldModifiers: Set<String> = []
  var tap: CFMachPort!
  let codes = Dictionary(uniqueKeysWithValues: keyCodes.map { ($1, $0) })
  /// What this capture told the viewer is held, checked against the keyboard here.
  var physical = PhysicalKeys()
  var ticks = 0

  /// Whether the keyboard of this Mac has the key down now (the hardware state, not an app's).
  func isDown(_ code: String) -> Bool {
    guard let virtual = keyCodes[code] else { return false }
    return CGEventSource.keyState(.hidSystemState, key: virtual)
  }

  func capsOn() -> Bool { CGEventSource.flagsState(.hidSystemState).contains(.maskAlphaShift) }

  /// Modifiers held here as capture starts or restarts go down there too, read by key code.
  func pressHeldModifiers() {
    for code in heldModifierKeys where isDown(code) {
      physical.pressed(code)
      heldModifiers.insert(code)
      say(["t": "key", "code": code, "down": true, "caps": capsOn(), "repeat": false])
    }
  }

  /// Keys the keyboard says were let go since a sample saw them down: their key-ups were missed.
  func samplePhysical() {
    for code in physical.sample(isDown) {
      heldModifiers.remove(code)
      say(captureKeyMessage(code, down: false, caps: capsOn(), held: stillDown))
    }
  }

  /// The keys other than modifiers still down here, for a Command key-up.
  func stillDown() -> [String] {
    physical.stillDown(except: Set(heldModifierKeys + ["CapsLock"]), isDown)
  }

  func allowed() -> Bool {
    captureAllowed(front: NSWorkspace.shared.frontmostApplication?.processIdentifier,
                   parent: parent, secure: IsSecureEventInputEnabled(),
                   now: DispatchTime.now().uptimeNanoseconds, until: until)
  }

  func finish(_ reason: String) -> Never {
    if tap != nil { CGEvent.tapEnable(tap: tap, enable: false) }
    say(["t": reason])
    exit(0)
  }

  func handle(_ type: CGEventType, _ event: CGEvent) -> Unmanaged<CGEvent>? {
    let pass = Unmanaged.passUnretained(event)
    if type == .tapDisabledByTimeout || type == .tapDisabledByUserInput {
      guard !retried && allowed() else { finish("disarmed") }
      retried = true
      say(["t": "reset"])
      CGEvent.tapEnable(tap: tap, enable: true)
      // The viewer let go of everything; what the person still holds goes down again.
      physical.reset()
      let held = CGEventSource.flagsState(.hidSystemState)
      heldModifiers = Set(heldModifierCodes(held.rawValue))
      for code in heldModifierCodes(held.rawValue) {
        physical.pressed(code)
        say(["t": "key", "code": code, "down": true, "caps": held.contains(.maskAlphaShift), "repeat": false])
      }
      return pass
    }
    guard allowed() else { CGEvent.tapEnable(tap: tap, enable: false); return pass }
    let virtual = CGKeyCode(truncatingIfNeeded: event.getIntegerValueField(.keyboardEventKeycode))
    guard let code = codes[virtual] else { return pass }
    let flags = event.flags
    if (code == "Escape" || code == "KeyK") && flags.contains([.maskControl, .maskAlternate]) {
      // Only a fresh press acts: the key-up or a repeat of the press that turned capture on
      // must not turn it straight off. Those are swallowed, so they reach neither side.
      guard type == .keyDown && event.getIntegerValueField(.keyboardEventAutorepeat) == 0 else {
        return nil
      }
      CGEvent.tapEnable(tap: tap, enable: false)
      say(["t": code == "Escape" ? "escape" : "toggle"])
      // Return nil before exiting so the escape chord never reaches the peer.
      until = 0
      DispatchQueue.main.async { self.finish("disarmed") }
      return nil
    }
    let caps = flags.contains(.maskAlphaShift)
    let repeating = event.getIntegerValueField(.keyboardEventAutorepeat) != 0
    // A Command let go says which other keys are still down here, so the viewer keeps those held
    // on the machine (Command let go before C) and lets go of the rest pressed under Command.
    if type == .flagsChanged && code != "CapsLock" {
      guard let edges = modifierEdges(code, flags: flags.rawValue, held: heldModifiers) else { return pass }
      for edge in edges {
        if edge.down {
          heldModifiers.insert(edge.code)
          physical.pressed(edge.code)
        } else {
          heldModifiers.remove(edge.code)
          physical.released(edge.code)
        }
        say(captureKeyMessage(edge.code, down: edge.down, caps: caps, held: stillDown))
      }
      return nil
    }
    let down = type == .flagsChanged ? true : type == .keyDown
    if code != "CapsLock" {
      if down { physical.pressed(code) } else { physical.released(code) }
    }
    say(captureKeyMessage(code, down: down, caps: caps, repeating: repeating, held: stillDown))
    return nil
  }

  func renew(_ deadline: Double) {
    let remaining = deadline - Date().timeIntervalSince1970 * 1000
    guard remaining > 0 && remaining <= 1000 else { finish("disarmed") }
    until = DispatchTime.now().uptimeNanoseconds + UInt64(remaining * 1_000_000)
    guard allowed() else { finish("disarmed") }
    if tap == nil {
      let mask = [CGEventType.keyDown, .keyUp, .flagsChanged].reduce(UInt64(0)) { $0 | (1 << $1.rawValue) }
      tap = CGEvent.tapCreate(tap: .cgSessionEventTap, place: .headInsertEventTap, options: .defaultTap,
        eventsOfInterest: mask, callback: { _, type, event, info in
          Unmanaged<ViewerCapture>.fromOpaque(info!).takeUnretainedValue().handle(type, event)
        }, userInfo: Unmanaged.passUnretained(self).toOpaque())
      guard let tap else { finish("unavailable") }
      CFRunLoopAddSource(CFRunLoopGetMain(), CFMachPortCreateRunLoopSource(nil, tap, 0), .commonModes)
      // `sampling`: this capture reads the keyboard here, so the viewer may leave Command's
      // under-Command keys to it. An older helper says only "armed".
      say(["t": "armed", "sampling": true])
      // A Command held while this window took focus still makes the next key a shortcut there.
      pressHeldModifiers()
    }
    guard CGEvent.tapIsEnabled(tap: tap) else { finish("disarmed") }
    say(["t": "pulse"])
  }

  func run() -> Never {
    guard AXIsProcessTrusted() else { finish("needsAccess") }
    say(["t": "captureReady"])
    Thread.detachNewThread {
      while let line = readLine(), let deadline = Double(line), deadline.isFinite {
        DispatchQueue.main.async { self.renew(deadline) }
      }
      exit(0)
    }
    let timer = DispatchSource.makeTimerSource(queue: .main)
    timer.schedule(deadline: .now() + .milliseconds(25), repeating: .milliseconds(25))
    timer.setEventHandler {
      if self.tap != nil && !self.allowed() { self.finish("disarmed") }
      // While something is held, a slow look at the keyboard lets go of what it missed.
      self.ticks += 1
      if self.tap != nil && !self.physical.isEmpty && self.ticks % physicalSampleTicks == 0 {
        self.samplePhysical()
      }
    }
    timer.resume()
    withExtendedLifetime(timer) { CFRunLoopRun() }
    exit(0)
  }
}
