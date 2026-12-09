// swift-tools-version: 6.2
import PackageDescription

// SWCKit holds everything except the app entry point, so the protocol, sync and
// design layers can be tested with `swift test` without a simulator.
//
// Dependency direction: SWCWire <- SWCTransport <- SWCSync <- SWCFeatures, and
// Weave (design system) depends on nothing. No third-party packages.
let mainActorUI: [SwiftSetting] = [
  .defaultIsolation(MainActor.self),
  .enableUpcomingFeature("NonisolatedNonsendingByDefault"),
]

let package = Package(
  name: "SWCKit",
  platforms: [.iOS(.v26), .macOS(.v15), .watchOS(.v26)],
  products: [
    .library(name: "SWCFeatures", targets: ["SWCFeatures"]),
    .library(name: "Weave", targets: ["Weave"]),
    .library(name: "SWCSync", targets: ["SWCSync"]),
    .library(name: "SWCTransport", targets: ["SWCTransport"]),
    .library(name: "SWCWatchCore", targets: ["SWCWatchCore"]),
    .library(name: "SWCLiveAudio", targets: ["SWCLiveAudio"]),
    .library(name: "SWCVoice", targets: ["SWCVoice"]),
  ],
  targets: [
    .target(name: "SWCWire"),
    .target(name: "SWCLiveAudio", dependencies: ["SWCWire"]),
    .target(name: "SWCTransport", dependencies: ["SWCWire"]),
    // What the iPhone app and the watch app share; the only target the watch builds.
    .target(name: "SWCWatchCore", dependencies: ["SWCWire", "SWCLiveAudio"]),
    .target(name: "SWCSync", dependencies: ["SWCWire", "SWCTransport", "SWCWatchCore"]),
    // Voice with Persi on the phone and in the car (1690): one controller for
    // the Talk button, App Shortcuts and CarPlay.
    .target(name: "SWCVoice", dependencies: ["SWCLiveAudio", "SWCWire", "SWCSync", "SWCWatchCore"]),
    .target(name: "Weave", resources: [.process("Resources")], swiftSettings: mainActorUI),
    .target(name: "SWCFeatures", dependencies: ["SWCSync", "SWCVoice", "Weave"], swiftSettings: mainActorUI),
    .testTarget(name: "SWCWireTests", dependencies: ["SWCWire"], resources: [.copy("Fixtures")]),
    .testTarget(name: "SWCTransportTests", dependencies: ["SWCTransport"]),
    .testTarget(name: "SWCLiveAudioTests", dependencies: ["SWCLiveAudio"]),
    .testTarget(name: "SWCWatchCoreTests", dependencies: ["SWCWatchCore"]),
    .testTarget(name: "SWCSyncTests", dependencies: ["SWCSync", "Weave"]),
    .testTarget(name: "SWCVoiceTests", dependencies: ["SWCVoice", "SWCSync", "SWCWatchCore"]),
    .testTarget(name: "SWCFeaturesTests", dependencies: ["SWCFeatures", "SWCSync"]),
  ]
)
