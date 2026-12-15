import Foundation

/// Offline stage timing. No AX reads, microphone, user text, hosted inference or actions.
@main
struct SelectionBench {
  static let names = [
    "Zoom In", "Zoom Out", "Rotate Left", "Rotate Right", "Show Sidebar", "Actual Size",
    "Next Page", "Previous Page", "Print", "Play", "Pause", "Today", "Mute", "Unmute",
    "Week", "Year", "Month", "Day", "Search", "Home"
  ]

  static func report(_ label: String, _ samples: [Double]) {
    let sorted = samples.sorted()
    func p(_ quantile: Double) -> Double { sorted[max(0, Int(ceil(quantile * Double(sorted.count))) - 1)] }
    print(String(format: "%@ • n=%d • p50 %.3f ms • p95 %.3f ms", label, sorted.count, p(0.5), p(0.95)))
  }

  static func main() async throws {
    let targets = names.map { LiveTarget(id: LiveControlPolicy.freshID(), name: $0,
      role: "AXButton", frame: .zero, canPress: false) }
    let local = [("Zoom In", "Zoom In"), ("make it smaller", "Zoom Out"), ("go back to today", "Today"),
                 ("show me the next page button", "Next Page"), ("pause playback", "Pause")]
    let clock = ProcessInfo.processInfo
    var interim: [Double] = []
    var resolved: [Double] = []
    for i in 0..<1000 {
      let pair = local[i % local.count]
      let start = clock.systemUptime
      let hint = LiveResolver.hint(pair.0)
      let finish = clock.systemUptime
      let chosen = try await LiveResolver.choose(pair.0, from: targets, useModel: false)
      let end = clock.systemUptime
      precondition(hint == pair.1.lowercased() && chosen.name == pair.1)
      interim.append((finish - start) * 1000)
      resolved.append((end - finish) * 1000)
    }
    report("Interim hint", interim)
    report("Final local selection from 20 labels", resolved)
    guard LiveResolver.modelAvailable else { print("Apple on-device model unavailable"); return }
    let queries = [("Make the document appear larger", "Zoom In"), ("Make the text look smaller", "Zoom Out"),
      ("I need a paper copy", "Print"), ("Go back one page", "Previous Page"),
      ("Tilt the page clockwise", "Rotate Right"), ("Please open a bank account", "NONE")]
    var correct = 0
    for (text, expected) in queries {
      precondition(LiveResolver.hint(text) == nil)
      let start = clock.systemUptime
      let answer: String
      do { answer = try await LiveResolver.choose(text, from: targets, useModel: true).name }
      catch LiveResolver.Failure.missing { answer = "NONE" }
      catch { answer = "UNAVAILABLE" }
      let ms = Int((clock.systemUptime - start) * 1000)
      if answer == expected { correct += 1 }
      print("Apple • \(ms) ms • \(text) • \(answer) • expected \(expected)")
    }
    print("Apple • \(correct)/\(queries.count) matched expected suggestion or abstention. No action.")
  }
}
