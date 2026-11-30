import AppKit
import ApplicationServices
import Carbon

final class ViewerCapture {
  let parent: pid_t
  init(parent: pid_t = getppid()) { self.parent = parent }
  var until: UInt64 = 0
  var retried = false
  var tap: CFMachPort!
  let codes = Dictionary(uniqueKeysWithValues: keyCodes.map { ($1, $0) })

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
      let held = CGEventSource.flagsState(.hidSystemState)
      for (code, flag) in [("ShiftLeft", CGEventFlags.maskShift), ("ControlLeft", .maskControl),
                           ("AltLeft", .maskAlternate), ("MetaLeft", .maskCommand)]
      where held.contains(flag) {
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
    let down: Bool
    if type == .flagsChanged {
      if code == "CapsLock" { down = true }
      else if let modifier = modifierFlags[code] { down = flags.contains(modifier) }
      else { return pass }
    } else { down = type == .keyDown }
    say(["t": "key", "code": code, "down": down, "caps": flags.contains(.maskAlphaShift),
         "repeat": event.getIntegerValueField(.keyboardEventAutorepeat) != 0])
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
      say(["t": "armed"])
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
    }
    timer.resume()
    withExtendedLifetime(timer) { CFRunLoopRun() }
    exit(0)
  }
}
