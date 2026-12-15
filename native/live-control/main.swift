import AppKit
import Darwin

// The desktop owns an open, write-only liveness pipe. There are no commands.
// Exit even if AppKit is inside a modal loop or a slow app is servicing AX.
guard LiveParent.connected() else { _exit(0) }
DispatchQueue.global(qos: .userInitiated).async {
  var byte: UInt8 = 0
  while read(STDIN_FILENO, &byte, 1) < 0 && errno == EINTR {}
  _exit(0)
}

let app = NSApplication.shared
app.setActivationPolicy(.accessory)
MainActor.assumeIsolated {
  let live = LiveController()
  live.start()
  withExtendedLifetime(live) { app.run() }
}
