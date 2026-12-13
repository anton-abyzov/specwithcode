// Manual Quartz fixture. Both taps subscribe only to null events.
import ApplicationServices
import Foundation

// The production callback uses these names from the release main.swift.
let keyCodes: [String: CGKeyCode] = ["Escape": 53]
let modifierFlags: [String: CGEventFlags] = [:]
func say(_ object: [String: Any]) {
  let data = try! JSONSerialization.data(withJSONObject: object)
  print(String(decoding: data, as: UTF8.self))
}
import AppKit
let capture = ViewerCapture(parent: NSWorkspace.shared.frontmostApplication?.processIdentifier ?? -1)
alarm(8)
setbuf(stdout, nil)
guard AXIsProcessTrusted() else { exit(1) }
let observer = CommandLine.arguments[1] == "--observe"
let report = CommandLine.arguments.last!
let tag = Int64(CommandLine.arguments[2])!
var tap: CFMachPort?
func install() {
  tap = CGEvent.tapCreate(tap: .cgSessionEventTap,
    place: observer ? .tailAppendEventTap : .headInsertEventTap,
    options: observer ? .listenOnly : .defaultTap, eventsOfInterest: 1 << CGEventType.null.rawValue,
    callback: { _, type, event, _ in
      guard type == .null else { return Unmanaged.passUnretained(event) }
      let mark = event.getIntegerValueField(.eventSourceUserData)
      if observer {
        if mark == -tag { print("delivered") }
      } else if mark == tag + 1 {
        // An in-memory key representation only; the system sees exclusively the tagged null.
        let escape = CGEvent(keyboardEventSource: nil, virtualKey: 53, keyDown: true)!
        escape.flags = [.maskControl, .maskAlternate]
        return capture.handle(.keyDown, escape) == nil ? nil : Unmanaged.passUnretained(event)
      } else if mark == tag {
        try? String(DispatchTime.now().uptimeNanoseconds).write(toFile: report + ".stopped", atomically: true, encoding: .utf8)
        raise(SIGSTOP)
      }
      return Unmanaged.passUnretained(event)
    }, userInfo: nil)
  guard let tap else { exit(2) }
  CFRunLoopAddSource(CFRunLoopGetMain(), CFMachPortCreateRunLoopSource(nil, tap, 0), .commonModes)
}
if observer { install(); print("ready") }
else {
  try String(getpid()).write(toFile: report, atomically: true, encoding: .utf8)
  print("{\"t\":\"captureReady\"}")
}
Thread.detachNewThread {
  while let line = readLine() {
    DispatchQueue.main.async {
      if observer {
        guard let event = CGEvent(source: nil) else { exit(3) }
        event.type = .null
        event.setIntegerValueField(.eventSourceUserData, value: line == "stop" ? tag : (line == "escape" ? tag + 1 : -tag))
        event.post(tap: .cghidEventTap)
      } else {
        capture.until = DispatchTime.now().uptimeNanoseconds + 900_000_000
        if tap == nil { install(); capture.tap = tap; print("{\"t\":\"armed\"}") }
        print("{\"t\":\"pulse\"}")
      }
    }
  }
  exit(0)
}
CFRunLoopRun()
