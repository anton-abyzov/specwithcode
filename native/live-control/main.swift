import AppKit
import Darwin

// Lists regular apps with visible windows. There is no interactive session in this mode.
if CommandLine.arguments.dropFirst().elementsEqual(["--agent-apps"]) {
  let rows = AgentShare.shareableApps()
  let data = try? JSONSerialization.data(withJSONObject: ["apps": rows])
  print(data.flatMap { String(data: $0, encoding: .utf8) } ?? #"{"apps":[]}"#)
  exit(0)
}

// The desktop owns an open, write-only liveness pipe. There are no commands.
// Exit even if AppKit is inside a modal loop or a slow app is servicing AX.
guard LiveParent.connected() else { _exit(0) }
// Agent mode owns its own liveness, wire on fd 3 and lifecycle. It never returns.
if CommandLine.arguments.dropFirst().elementsEqual(["--agent"]) { LiveAgentEntry.run() }
DispatchQueue.global(qos: .userInitiated).async {
  var byte: UInt8 = 0
  while read(STDIN_FILENO, &byte, 1) < 0 && errno == EINTR {}
  _exit(0)
}

let app = NSApplication.shared
app.setActivationPolicy(.accessory)
// This process mode is display-only. It has no LiveController, selection pipe,
// speech recognizer or Accessibility reader. EOF on either descriptor ends it.
if CommandLine.arguments.dropFirst().elementsEqual(["--project-call"]) {
  MainActor.assumeIsolated {
    let hud = LiveHUD()
    hud.onStop = { _exit(0) }
    DispatchQueue.global(qos: .userInitiated).async {
      let status = FileHandle(fileDescriptor: 4, closeOnDealloc: true)
      var pending = Data()
      var first = true
      while let bytes = try? status.read(upToCount: 2048), !bytes.isEmpty {
        pending.append(bytes)
        while let end = pending.firstIndex(of: 10) {
          guard let frame = ProjectCallFrame.decode(pending.prefix(upTo: end)) else { _exit(1) }
          pending.removeSubrange(...end)
          let acknowledge = first
          first = false
          DispatchQueue.main.async {
            hud.show(.project(frame))
            if acknowledge {
              var byte: UInt8 = 1
              if Darwin.write(4, &byte, 1) != 1 { _exit(1) }
            }
          }
        }
        if pending.count > 2048 { _exit(1) }
      }
      _exit(0)
    }
    withExtendedLifetime(hud) { app.run() }
  }
  _exit(0)
}

MainActor.assumeIsolated {
  let live = LiveController()
  live.start()
  withExtendedLifetime(live) { app.run() }
}
