import Foundation
import Observation
import SWCSync
import SWCVoice
import SWCWatchCore

/// Talking to Percy on this phone: the Talk button, the App Shortcuts and the
/// `specwithcode://talk` link all start a turn here (1690). One controller per
/// model; the app hooks in the Live Activity and the engine hold.
@MainActor
@Observable
public final class VoiceTalk {
  public static let shared = VoiceTalk()

  /// What the app does around a turn: start the Live Activity and hold the
  /// engine up, then let both go.
  public struct Hooks {
    public var began: @MainActor () -> Void = {}
    public var phase: @MainActor (SessionPhase, String?) -> Void = { _, _ in }
    public var ended: @MainActor () -> Void = {}
    public init() {}
  }

  @ObservationIgnored public var hooks = Hooks()
  /// How GPT-Live turns reach the computer. The stub until its voice RPC lands.
  @ObservationIgnored public var liveTransport: any LiveVoiceTransport = UnavailableLiveTransport()
  @ObservationIgnored public var settings = VoiceSettings.shared
  public private(set) var phase: SessionPhase = .ready
  public private(set) var isRunning = false
  @ObservationIgnored private var controller: PercyVoiceController?
  @ObservationIgnored private weak var model: AppModel?
  @ObservationIgnored private var settle: Task<Void, Never>?

  /// Scripted words for sample data, so the flow runs on a simulator without a microphone.
  static let fixtureWords = "What needs me?"

  public init() {}

  /// One voice turn with Percy. Returns the words heard.
  @discardableResult
  public func talk(model: AppModel) async -> String {
    // A second tap while the microphone is open ends the turn; during a
    // reply it speaks over it and starts a new one.
    if isRunning, phase == .listening { stop(); return "" }
    let voice = controller(for: model)
    let wasRunning = isRunning
    isRunning = true
    settle?.cancel()
    if !wasRunning { hooks.began() }
    await waitForModel(model)
    if let notice = await engineNotice() { await voice.announce(notice) }
    let words = await voice.talk()
    if words.isEmpty, !voice.isBusy { finish() } else { finishWhenQuiet(voice) }
    return words
  }

  public static let whatNeedsMe = "What needs me right now?"

  /// Asks Percy fixed words, as "What needs me in SpecWithCode" does.
  public func ask(_ words: String, model: AppModel) async {
    let voice = controller(for: model)
    let wasRunning = isRunning
    isRunning = true
    settle?.cancel()
    if !wasRunning { hooks.began() }
    await waitForModel(model)
    await voice.ask(words)
    finishWhenQuiet(voice)
  }

  /// With GPT-Live chosen, tries to open it; when it cannot run, the turn
  /// falls back to built-in and this is what is said first (1690 AC-04).
  private func engineNotice() async -> String? {
    guard settings.engine == .gptLive else { return nil }
    // The computer said GPT-Live is not ready: say why without trying it.
    guard settings.gptLiveReady else {
      return VoiceEngineResolver.resolve(chosen: .gptLive, liveProblem: settings.status.gptLiveProblem ?? .unsupported).notice
    }
    var problem: LiveUnavailable?
    do {
      _ = try await liveTransport.start(LiveSessionRequest(turnId: UUID().uuidString.lowercased(), locale: Locale.current.identifier))
      // The live engine itself lands with the computer's bridge (T-05); until
      // then a session that opens is closed again and built-in runs the turn.
      liveTransport.stop()
    } catch let reason as LiveUnavailable {
      problem = reason
    } catch {
      problem = .unreachable
    }
    return VoiceEngineResolver.resolve(chosen: settings.engine, liveProblem: problem).notice
  }

  /// Returns once the running turn is over: its reply read, Percy needing
  /// the phone, or the turn stopped. The App Shortcuts wait here, so the
  /// system keeps the app running for the whole turn.
  public func waitUntilDone() async {
    while isRunning, !Task.isCancelled {
      try? await Task.sleep(for: .milliseconds(200))
    }
  }

  /// Stops listening and speaking now.
  public func stop() {
    controller?.interrupt()
    finish()
  }

  /// Siri and CarPlay can start the process with no window: the model may
  /// still be loading its machines. Percy is looked for once it has, or
  /// after `loadWait`.
  @ObservationIgnored public var loadWait: Duration = .seconds(10)

  private func waitForModel(_ model: AppModel) async {
    let clock = ContinuousClock()
    let deadline = clock.now.advanced(by: loadWait)
    while (model.isLoading || (model.aideEnabled && model.aide == nil && !model.allMachinesLoaded)), clock.now < deadline, !Task.isCancelled {
      try? await Task.sleep(for: .milliseconds(100))
    }
  }

  private func controller(for model: AppModel) -> PercyVoiceController {
    if let controller, self.model === model { return controller }
    controller?.end()
    self.model = model
    let link = BridgePercyLink(model: model)
    let voice: PercyVoiceController
    if model.engine is FixtureEngine {
      voice = PercyVoiceController(link: link, listener: ScriptedListener(words: Self.fixtureWords), speaker: QuietSpeaker(), audio: { _ in }, hints: { link.hints() })
    } else {
      #if os(iOS)
      voice = PercyVoiceController(link: link, listener: AppleVoiceListener(), speaker: SystemVoiceSpeaker(), audio: { try? VoiceAudioPolicy.apply($0) }, hints: { link.hints() })
      #else
      voice = PercyVoiceController(link: link, listener: ScriptedListener(words: ""), speaker: QuietSpeaker(), audio: { _ in }, hints: { link.hints() })
      #endif
    }
    voice.onPhase = { [weak self, weak voice] phase in
      self?.phase = phase
      self?.hooks.phase(phase, voice?.lastSpoken)
    }
    controller = voice
    return voice
  }

  /// The turn ends once the reply is read, or Percy needs the phone.
  private func finishWhenQuiet(_ voice: PercyVoiceController) {
    settle = Task { [weak self, weak voice] in
      while !Task.isCancelled, let voice, voice.isBusy || voice.phase == .thinking || voice.phase == .talking {
        try? await Task.sleep(for: .milliseconds(250))
      }
      guard !Task.isCancelled else { return }
      self?.finish()
    }
  }

  private func finish() {
    settle?.cancel()
    settle = nil
    guard isRunning else { return }
    isRunning = false
    phase = controller?.phase ?? .ready
    hooks.ended()
  }
}

/// Sample data's microphone: hears the same words every time.
@MainActor
final class ScriptedListener: VoiceListening {
  let words: String
  init(words: String) { self.words = words }
  func listen(locale: Locale, hints: [String]) async throws -> String {
    try? await Task.sleep(for: .milliseconds(300))
    return words
  }
  func cancel() {}
}

/// Sample data's voice: says nothing and finishes after a moment.
@MainActor
final class QuietSpeaker: VoiceSpeaking {
  var onFinish: (() -> Void)?
  var onStop: (() -> Void)?
  private var pending: Task<Void, Never>?
  func speak(_ text: String) {
    pending?.cancel()
    pending = Task { [weak self] in
      try? await Task.sleep(for: .milliseconds(800))
      guard !Task.isCancelled else { return }
      self?.onFinish?()
    }
  }
  func stop() {
    pending?.cancel()
    pending = nil
    onStop?()
  }
}
