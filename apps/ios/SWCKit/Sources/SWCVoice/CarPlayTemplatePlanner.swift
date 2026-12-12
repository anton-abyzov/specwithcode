import Foundation
import SWCWatchCore

/// What the CarPlay scene knows about voice with Persi right now.
public struct CarPlayVoiceInput: Hashable, Sendable {
  public var phase: SessionPhase
  /// A voice turn is running (listening, waiting or reading the reply).
  public var turnRunning: Bool
  /// Persi is on and reachable from this phone.
  public var percyReady: Bool
  /// Persi's computer is not connected.
  public var offline: Bool

  public init(phase: SessionPhase = .ready, turnRunning: Bool = false, percyReady: Bool = true, offline: Bool = false) {
    self.phase = phase
    self.turnRunning = turnRunning
    self.percyReady = percyReady
    self.offline = offline
  }
}

/// A CarPlay template as plain values, so the template tree is planned and
/// tested on a Mac and dumped as JSON. A thin adapter builds `CPTemplate`s.
public indirect enum CarPlayTemplateNode: Codable, Hashable, Sendable {
  case list(CarPlayList)
  case voiceControl(CarPlayVoiceControl)

  public var kind: String {
    switch self {
    case .list: "CPListTemplate"
    case .voiceControl: "CPVoiceControlTemplate"
    }
  }

  // Encoded flat, with the CarPlay class name: {"template": "CPListTemplate", "title": ..., "items": [...]}.
  private enum Key: String, CodingKey { case template }

  public init(from decoder: any Decoder) throws {
    let kind = try decoder.container(keyedBy: Key.self).decode(String.self, forKey: .template)
    switch kind {
    case "CPListTemplate": self = .list(try CarPlayList(from: decoder))
    case "CPVoiceControlTemplate": self = .voiceControl(try CarPlayVoiceControl(from: decoder))
    default: throw DecodingError.dataCorruptedError(forKey: .template, in: try decoder.container(keyedBy: Key.self), debugDescription: "Unknown template \(kind)")
    }
  }

  public func encode(to encoder: any Encoder) throws {
    var container = encoder.container(keyedBy: Key.self)
    try container.encode(kind, forKey: .template)
    switch self {
    case let .list(list): try list.encode(to: encoder)
    case let .voiceControl(control): try control.encode(to: encoder)
    }
  }
}

public struct CarPlayList: Codable, Hashable, Sendable {
  public var title: String
  public var items: [CarPlayItem]
}

public struct CarPlayItem: Codable, Hashable, Sendable {
  public enum Action: String, Codable, Hashable, Sendable {
    /// Starts a voice turn. The only action CarPlay offers: no Approve (1690 D-04).
    case talk
  }

  public var id: String
  public var text: String
  public var detail: String?
  public var symbol: String?
  /// Nil for a row that only informs.
  public var action: Action?
}

public struct CarPlayVoiceControl: Codable, Hashable, Sendable {
  public struct State: Codable, Hashable, Sendable {
    public var id: String
    public var titles: [String]
    public var symbol: String
    public var repeats: Bool
  }

  public var states: [State]
  public var active: String
}

/// The whole CarPlay screen: the root template and what is presented over it.
public struct CarPlayPlan: Codable, Hashable, Sendable {
  public var root: CarPlayTemplateNode
  public var presented: CarPlayTemplateNode?

  /// Templates stacked on the car's screen, root included.
  public var depth: Int { presented == nil ? 1 : 2 }
}

/// What the adapter does to move the car's screen from one plan to the next.
public enum CarPlayChange: Hashable, Sendable {
  case setRoot(CarPlayTemplateNode)
  case updateRoot(CarPlayList)
  case presentVoiceControl(CarPlayVoiceControl)
  case activateVoiceState(String)
  case dismissVoiceControl
}

/// Turns voice state into CarPlay templates (1690 AC-05). Pure: no CarPlay
/// import, so `swift test` covers every rule.
public enum CarPlayTemplatePlanner {
  public static let maxDepth = 3
  public static let title = "Persi"
  public static let talkItemId = "talk"
  public static let talkText = "Talk to Persi"
  public static let needsYouText = "Persi needs you on the phone"
  public static let offlineText = "Your computer is offline"
  public static let setUpText = "Set up Persi on your iPhone"

  /// The voice control template's states, one per phase that shows it.
  public static let voiceStates: [CarPlayVoiceControl.State] = [
    .init(id: "listening", titles: ["Listening", "Listening…"], symbol: "mic.fill", repeats: true),
    .init(id: "thinking", titles: ["Thinking", "Thinking…"], symbol: "ellipsis", repeats: true),
    .init(id: "talking", titles: ["Talking", "Persi is talking"], symbol: "waveform", repeats: true),
  ]

  public static func plan(_ input: CarPlayVoiceInput) -> CarPlayPlan {
    CarPlayPlan(root: .list(root(input)), presented: voiceControl(input).map(CarPlayTemplateNode.voiceControl))
  }

  /// The main template: a Talk action and, when it matters, one line of
  /// status. Answers are spoken, never shown.
  static func root(_ input: CarPlayVoiceInput) -> CarPlayList {
    guard input.percyReady else {
      return CarPlayList(title: title, items: [CarPlayItem(id: "setup", text: setUpText, detail: nil, symbol: "iphone", action: nil)])
    }
    var items = [CarPlayItem(id: talkItemId, text: talkText, detail: nil, symbol: "mic.fill", action: .talk)]
    if input.phase == .needsYou {
      items.append(CarPlayItem(id: "needs-you", text: needsYouText, detail: nil, symbol: "iphone", action: nil))
    }
    if input.offline {
      items.append(CarPlayItem(id: "offline", text: offlineText, detail: nil, symbol: "wifi.slash", action: nil))
    }
    return CarPlayList(title: title, items: items)
  }

  /// The voice control template shows while a turn listens, thinks or talks.
  static func voiceControl(_ input: CarPlayVoiceInput) -> CarPlayVoiceControl? {
    guard input.percyReady, input.turnRunning, let state = voiceStateId(input.phase) else { return nil }
    return CarPlayVoiceControl(states: voiceStates, active: state)
  }

  static func voiceStateId(_ phase: SessionPhase) -> String? {
    switch phase {
    case .listening, .heard: "listening"
    case .thinking: "thinking"
    case .talking: "talking"
    case .ready, .needsYou: nil
    }
  }

  /// The smallest set of changes from `old` to `new`; nil `old` is a new scene.
  public static func changes(from old: CarPlayPlan?, to new: CarPlayPlan) -> [CarPlayChange] {
    var out: [CarPlayChange] = []
    if let old {
      if old.root != new.root, case let .list(list) = new.root { out.append(.updateRoot(list)) }
    } else {
      out.append(.setRoot(new.root))
    }
    switch (old?.presented, new.presented) {
    case let (.voiceControl(before)?, .voiceControl(after)?):
      if before.active != after.active { out.append(.activateVoiceState(after.active)) }
    case let (nil, .voiceControl(after)?):
      out.append(.presentVoiceControl(after))
    case (.voiceControl?, nil):
      out.append(.dismissVoiceControl)
    default:
      break
    }
    return out
  }

  /// The plan as the JSON the template-tree tool prints.
  public static func json(_ plan: CarPlayPlan) -> String {
    let encoder = JSONEncoder()
    encoder.outputFormatting = [.prettyPrinted, .sortedKeys]
    return (try? encoder.encode(plan)).map { String(decoding: $0, as: UTF8.self) } ?? "{}"
  }
}
