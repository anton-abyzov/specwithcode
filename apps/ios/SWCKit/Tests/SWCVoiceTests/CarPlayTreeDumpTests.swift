import Foundation
import Testing
import SWCWatchCore
@testable import SWCVoice

/// The CarPlay template tree for each named state, as JSON (1690 AC-07).
/// `Tools/carplay-tree.sh` sets CARPLAY_TREE_OUT and prints the files.
@Suite struct CarPlayTreeDumpTests {
  static let scenes: [(String, CarPlayVoiceInput)] = [
    ("01-idle", CarPlayVoiceInput()),
    ("02-listening", CarPlayVoiceInput(phase: .listening, turnRunning: true)),
    ("03-thinking", CarPlayVoiceInput(phase: .thinking, turnRunning: true)),
    ("04-talking", CarPlayVoiceInput(phase: .talking, turnRunning: true)),
    ("05-needs-you", CarPlayVoiceInput(phase: .needsYou, turnRunning: true)),
    ("06-offline", CarPlayVoiceInput(offline: true)),
    ("07-no-percy", CarPlayVoiceInput(percyReady: false)),
  ]

  @Test func everySceneDumpsWithinTheLimits() throws {
    let out = ProcessInfo.processInfo.environment["CARPLAY_TREE_OUT"].map { URL(fileURLWithPath: $0) }
    if let out { try FileManager.default.createDirectory(at: out, withIntermediateDirectories: true) }
    for (name, input) in Self.scenes {
      let plan = CarPlayTemplatePlanner.plan(input)
      #expect(plan.depth <= CarPlayTemplatePlanner.maxDepth, "\(name)")
      if let out {
        try Data(CarPlayTemplatePlanner.json(plan).utf8).write(to: out.appendingPathComponent("\(name).json"))
      }
    }
  }
}
