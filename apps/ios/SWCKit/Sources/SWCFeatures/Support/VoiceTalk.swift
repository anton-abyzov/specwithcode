import Foundation
import Observation
import OSLog
import SWCSync
import SWCVoice
import SWCWatchCore
#if canImport(UIKit) && !os(watchOS)
import UIKit
#endif

/// Talking to Persi on this phone: the Talk button, the App Shortcuts and the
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
  /// The voice calls on Persi's machine, for GPT-Live turns through it
  /// (1690 D-08). Nil for sample data or with no Persi.
  @ObservationIgnored public var liveRoute: @MainActor (AppModel) -> (any VoiceRpc)? = VoiceTalk.machineRoute
  /// The microphone and speaker for a GPT-Live turn; nil where there is none.
  @ObservationIgnored public var liveAudio: @MainActor () -> (any LiveMicrophone & LivePlayback)? = VoiceTalk.deviceAudio
  @ObservationIgnored private var liveTurn: LiveTurn?
  @ObservationIgnored private var starting: UUID?
  @ObservationIgnored private var releaseOpeningAudio: (() -> Void)?
  /// Whether the phone is locked: its full session is unreadable then.
  @ObservationIgnored public var isLocked: @MainActor () -> Bool = VoiceTalk.deviceLocked
  /// The voice calls over the voice-only login, for a locked phone (1690 AC-02).
  @ObservationIgnored public var lockedRoute: @MainActor (AppModel) -> (any VoiceRpc)? = VoiceTalk.machineLockedRoute
  /// After a locked turn: lets its connection go, and drops a refused login.
  @ObservationIgnored public var lockedEnded: @MainActor (AppModel, LiveUnavailable?) -> Void = VoiceTalk.machineLockedEnded
  /// While unlocked: mints or renews the voice login, or drops it with the switch off.
  @ObservationIgnored public var lockedPrepare: @MainActor (AppModel, Bool) async -> Void = VoiceTalk.machinePrepare
  @ObservationIgnored public var settings = VoiceSettings.shared
  public private(set) var phase: SessionPhase = .ready
  public private(set) var isRunning = false
  @ObservationIgnored private var controller: PercyVoiceController?
  /// The locked built-in turn's controller and link, for this turn only (1702 AC-06).
  @ObservationIgnored private var lockedVoice: (controller: PercyVoiceController, link: LockedPercyLink)?
  @ObservationIgnored private weak var model: AppModel?
  @ObservationIgnored private var settle: Task<Void, Never>?

  /// Scripted words for sample data, so the flow runs on a simulator without a microphone.
  static let fixtureWords = "What needs me?"

  public init() {}

  /// One voice turn with Persi. Returns the words heard.
  @discardableResult
  public func talk(model: AppModel, surface: VoiceSurface = .phone) async -> String {
    self.surface = surface
    // A tap while Persi's live reply plays stops the reply and keeps the
    // conversation open (1886 AC-03).
    if isRunning, let liveTurn, liveTurn.isSpeaking {
      liveTurn.interrupt()
      return ""
    }
    // A second tap while the microphone is open ends the turn; during a
    // built-in reply it stops the reply and starts a new turn.
    if isRunning, phase == .listening || liveTurn != nil || starting != nil { stop(); return "" }
    if isRunning, phase == .talking {
      controller?.interrupt()
      lockedVoice?.controller.interrupt()
    }
    tappedAt = ContinuousClock.now
    trace = TurnTrace()
    let attempt = UUID()
    starting = attempt
    defer { if starting == attempt { starting = nil } }
    var voice = controller(for: model)
    let wasRunning = isRunning
    isRunning = true
    settle?.cancel()
    if !wasRunning { hooks.began() }
    let locked = isLocked()
    await waitForModel(model, locked: locked)
    guard starting == attempt else { return "" }
    if !locked { prepareLocked(model) }
    let result = await startLive(model, locked: locked, attempt: attempt)
    guard starting == attempt else { return "" }
    switch result {
    case .running: return ""
    case let .builtIn(notice): if let notice { await voice.announce(notice) }
    case let .lockedBuiltIn(rpc, notice):
      voice = lockedController(model, rpc: rpc)
      if let notice { await voice.announce(notice) }
    case let .stopped(notice):
      await voice.announce(notice)
      guard starting == attempt else { return "" }
      finish()
      return ""
    }
    guard starting == attempt else { return "" }
    starting = nil
    let words = await voice.talk()
    if words.isEmpty, !voice.isBusy { finish() } else { finishWhenQuiet(voice) }
    return words
  }

  public static let whatNeedsMe = "What needs me right now?"

  /// Where the running turn came from: the Talk button (phone), Siri or
  /// CarPlay. Sent to the computer as the turn's surface; it changes the
  /// listening note and live instructions only, never what the turn may do.
  public private(set) var surface: VoiceSurface = .phone

  /// Whether a turn should hold the engine's machine connections up. Not
  /// while locked: their logins are unreadable then, and a locked turn opens
  /// only its own voice-only connection (1702, review finding 2).
  public var holdsEngine: Bool { !isLocked() }

  /// Asks Persi fixed words, as "What needs me in Persi" does.
  public func ask(_ words: String, model: AppModel, surface: VoiceSurface = .phone) async {
    self.surface = surface
    var voice = controller(for: model)
    let wasRunning = isRunning
    isRunning = true
    settle?.cancel()
    if !wasRunning { hooks.began() }
    let locked = isLocked()
    await waitForModel(model, locked: locked)
    // Locked, the full session is unreadable: the question goes over the
    // voice-only login when Talk while locked is on (1702 AC-06).
    if locked {
      switch lockedStart(model) {
      case let .stopped(notice):
        await voice.announce(notice)
        return finish()
      case let .lockedBuiltIn(rpc, _):
        voice = lockedController(model, rpc: rpc)
      case .running, .builtIn:
        break
      }
    }
    await voice.ask(words)
    finishWhenQuiet(voice)
  }

  enum LiveStart { case running, builtIn(notice: String?), lockedBuiltIn(any VoiceRpc, notice: String?), stopped(notice: String) }

  /// A locked phone: the voice-only login when Talk while locked is on and
  /// saved, else what to do, each with its own words (1702 AC-06).
  private func lockedStart(_ model: AppModel) -> LiveStart {
    guard settings.worksWhenLocked else { return .stopped(notice: VoiceLockedPhone.offNotice) }
    guard let rpc = lockedRoute(model) else { return .stopped(notice: VoiceLockedPhone.renewNotice) }
    return .lockedBuiltIn(rpc, notice: nil)
  }

  /// With GPT-Live chosen and ready on Persi's machine, runs the turn there;
  /// otherwise built-in runs it, with what is said first (1690 AC-04). A
  /// locked phone talks only over its voice login, and says why when it can't.
  private func startLive(_ model: AppModel, locked: Bool, attempt: UUID) async -> LiveStart {
    if locked {
      let start = lockedStart(model)
      guard case let .lockedBuiltIn(rpc, _) = start, settings.engine == .gptLive else {
        lastPath = "built-in: locked"
        Self.log.info("turn path: built-in (locked) after \(self.sinceTap, privacy: .public) ms")
        return start
      }
      // No status read: the Mac answers liveStart with the reason if it can't.
      switch await runLive(rpc, model: model, locked: true) {
      case nil: return .running
      case let problem? where problem == .notSetUp || problem == .spendLimit || problem == .unsupported:
        // GPT-Live cannot run, built-in can: carry on over the same login.
        lastPath = "built-in: locked, start failed: \(problem.rawValue)"
        Self.log.info("turn path: built-in (locked, start failed: \(problem.rawValue, privacy: .public)) after \(self.sinceTap, privacy: .public) ms")
        return .lockedBuiltIn(rpc, notice: Self.notice(problem))
      case let problem?:
        lockedEnded(model, problem)
        return .stopped(notice: VoiceEngineResolver.endNotice(for: problem) ?? VoiceLockedPhone.renewNotice)
      }
    }
    // The person picked Built-in. Never chosen means GPT-Live when the
    // computer has it ready, and Built-in without a word otherwise (1886 AC-01).
    let chosen = settings.engineChosen
    guard settings.engine == .gptLive || !chosen else {
      // Built-in reads no status; Scribe needs to know the computer can (1886).
      // Read beside listening, never before it.
      if settings.transcribeWithElevenLabs, !locked, let rpc = liveRoute(model) {
        let route = Self.voiceEnvironment(model)
        statusModel = model
        Task { _ = await self.readStatus(rpc, machine: route) }
      }
      return builtIn("chosen", notice: nil)
    }
    var rpc = liveRoute(model)
    // Which computer that is: a status read for another one is not this one's.
    var route = Self.voiceEnvironment(model)
    statusModel = model
    var answered = false
    if settings.gptLiveReady, statusReadMachine == route, let readAt = statusReadAt, Date().timeIntervalSince(readAt) < 300 {
      // Read moments ago: start now, and read again beside the turn. The
      // computer answers the start itself with the reason if that changed.
      answered = true
      if let rpc { Task { [route] in _ = await self.readStatus(rpc, machine: route) } }
    } else if let rpc {
      answered = await readStatus(rpc, machine: route)
    }
    guard starting == attempt else { return .running }
    // Persi's machine said it cannot run it: another of its machines may
    // (1719). One that did not answer in time is not asked twice: the start
    // goes out after the one wait (1886 AC-02).
    if (!settings.gptLiveReady && (answered || rpc == nil)) || (settings.gptLiveReady && lacksChosenVoice) {
      // Looking for the voice is worth one search, not one per turn.
      await pickVoiceMachine(model, ifOlderThan: settings.gptLiveReady ? 600 : 0)
      // The route can also have moved while the status was read (another
      // pick finished, Persi's seat changed): compare where it points now.
      if rpc == nil || Self.voiceEnvironment(model) != route {
        rpc = liveRoute(model)
        route = Self.voiceEnvironment(model)
        if let rpc { answered = await readStatus(rpc, machine: route) }
      }
    }
    guard starting == attempt else { return .running }
    guard settings.engine == .gptLive else { return builtIn("not ready, never chosen", notice: nil) }
    // The computer said GPT-Live is not ready: say why without trying it.
    if answered, !settings.gptLiveReady {
      return builtIn("computer not ready", notice: chosen ? Self.notice(settings.status.gptLiveProblem ?? .unsupported) : nil)
    }
    guard let rpc else { return builtIn("no computer", notice: chosen ? Self.notice(.unsupported) : nil) }
    // Ready, or no answer in time: the start goes out either way, and the
    // computer says why if it cannot run it (1886 AC-02).
    turnMachine = route
    if let problem = await runLive(rpc, model: model, locked: false) {
      return builtIn("start failed: \(problem.rawValue)", notice: Self.notice(problem))
    }
    return .running
  }

  private static let log = Logger(subsystem: "com.specwithcode.live", category: "talk")
  @ObservationIgnored private var tappedAt: ContinuousClock.Instant?
  @ObservationIgnored private var statusReadAt: Date?
  @ObservationIgnored private var statusReadMachine: String?
  @ObservationIgnored private weak var statusModel: AppModel?
  /// The computer the turn in progress runs on, for the trace.
  @ObservationIgnored private var turnMachine: String?
  /// How long a turn waits for the computer's voice status before it sends
  /// the start anyway.
  @ObservationIgnored public var statusWait: Duration = .milliseconds(2500)
  /// What the last turn ran on and why, for tests and the log (1886 AC-09).
  public private(set) var lastPath = ""

  /// The voice the computer said the live session speaks in; nil before one
  /// started and from an older computer.
  public private(set) var voiceInUse: String?

  /// The computer that would run the turn listed its voices and the chosen
  /// ElevenLabs voice is not among them.
  private var lacksChosenVoice: Bool {
    guard let id = settings.liveVoiceId, id.hasPrefix("elevenlabs:"), !settings.voices.isEmpty else { return false }
    return !settings.voices.contains { $0.id == id }
  }

  /// Set when the last live session spoke in another voice than the one
  /// chosen: the name it used. Shown beside Talk, never silent (1886 AC-13).
  public private(set) var voiceSubstitute: String?

  /// One line per turn, kept on the phone for the last 20: which path ran,
  /// which voice, and how long each step took. No words, no audio (1886 AC-09).
  struct TurnTrace: Codable {
    var at = Date()
    var path = ""
    var machine = ""
    var voiceAsked = ""
    var voiceUsed: String?
    var readyMs = -1
    var firstAudioMs = -1
    var interrupts: [String] = []
  }
  static let traceKey = "swc.voice.talkTrace"
  @ObservationIgnored private var trace = TurnTrace()
  private func record(_ change: (inout TurnTrace) -> Void) {
    change(&trace)
    trace.path = lastPath
    let defaults = UserDefaults.standard
    var turns = (defaults.data(forKey: Self.traceKey)).flatMap { try? JSONDecoder().decode([TurnTrace].self, from: $0) } ?? []
    if turns.last?.at == trace.at { turns.removeLast() }
    turns.append(trace)
    if let data = try? JSONEncoder().encode(Array(turns.suffix(20))) { defaults.set(data, forKey: Self.traceKey) }
  }

  private func builtIn(_ why: String, notice: String?) -> LiveStart {
    lastPath = "built-in: \(why)"
    record { $0.readyMs = self.sinceTap }
    Self.log.info("turn path: built-in (\(why, privacy: .public)) after \(self.sinceTap, privacy: .public) ms")
    return .builtIn(notice: notice)
  }

  private var sinceTap: Int {
    guard let tappedAt else { return -1 }
    let passed = ContinuousClock.now - tappedAt
    return Int(passed.components.seconds * 1000 + passed.components.attoseconds / 1_000_000_000_000_000)
  }

  /// Reads the computer's voice status, for at most `statusWait`. False when
  /// it did not answer in time: its last known status stays.
  private func readStatus(_ rpc: any VoiceRpc, machine: String?) async -> Bool {
    let source = RpcVoiceStatusSource(rpc: rpc)
    let answer = StatusAnswerBox()
    let read = Task { answer.value = await source.voiceAnswer() }
    let clock = ContinuousClock()
    let deadline = clock.now.advanced(by: statusWait)
    while answer.value == nil, clock.now < deadline, !Task.isCancelled {
      try? await Task.sleep(for: .milliseconds(20))
    }
    guard let value = answer.value else {
      // A late answer still updates the settings for the next turn.
      Task { [weak self, settings] in
        await read.value
        // Only while voice still talks to the computer that answered.
        guard let self, let late = answer.value, let model = self.statusModel, Self.voiceEnvironment(model) == machine else { return }
        settings.take(late)
      }
      return false
    }
    settings.take(value)
    if case .none = value { return false }
    statusReadAt = Date()
    statusReadMachine = machine
    return true
  }

  static func substituteName(_ used: String, _ voices: [LiveVoice]) -> String {
    voices.first { $0.id == used }?.name ?? "the default voice"
  }

  /// The computer said which voice speaks from here on (1886): a different one
  /// than chosen shows beside Talk, and goes when the chosen one returns.
  func voiceChanged(to id: String) {
    voiceInUse = id
    guard let asked = settings.liveVoiceId else { return }
    voiceSubstitute = id == asked ? nil : Self.substituteName(id, settings.voices)
    if id != asked { Self.log.error("voice substituted for an answer: asked \(asked, privacy: .public), used \(id, privacy: .public)") }
  }

  /// Opens the live turn; nil once it runs, else why it could not.
  private func runLive(_ rpc: any VoiceRpc, model: AppModel, locked: Bool) async -> LiveUnavailable? {
    guard let attempt = starting, let audio = liveAudio() else { return .unsupported }
    defer { if starting == attempt { releaseOpeningAudio = nil } }
    let transport = RelayLiveTransport(channel: RpcLiveRelayChannel(rpc: rpc))
    let turn = LiveTurn(transport: transport, microphone: audio, playback: audio)
    // One answer in another voice is said so, and cleared when the chosen one is back.
    transport.onVoice = { [weak self, weak turn] id in
      guard let self, let turn, self.liveTurn === turn else { return }
      self.voiceChanged(to: id)
    }
    turn.captureEarly = true
    turn.onEnd = { [weak self, weak turn] problem in
      guard let self, self.liveTurn === turn else { return }
      self.liveEnded(problem, model: model, locked: locked)
    }
    do {
      let request = LiveSessionRequest(
        turnId: UUID().uuidString.lowercased(), locale: Locale.current.identifier,
        surface: surface, voice: settings.liveVoiceId
      )
      let task = Task {
        try Task.checkCancellation()
        let info = try await turn.start(request, canCapture: { self.starting == attempt })
        self.voiceInUse = info.voice
      }
      releaseOpeningAudio = { [weak self, weak turn] in
        task.cancel()
        // The microphone closes before the audio session is given back.
        turn?.stop()
        #if os(iOS)
        try? VoiceAudioPolicy.apply(.idle)
        #endif
        if locked { self?.lockedEnded(model, nil) }
      }
      try await withTaskCancellationHandler { try await task.value } onCancel: { task.cancel() }
      guard starting == attempt else {
        turn.stop()
        return nil
      }
    } catch {
      // Stop released this attempt. A newer turn may own the session now.
      guard starting == attempt else { return nil }
      // Give the audio session back before built-in voice runs.
      #if os(iOS)
      try? VoiceAudioPolicy.apply(.idle)
      #endif
      return error as? LiveUnavailable ?? .unreachable
    }
    liveTurn = turn
    lastPath = "live"
    let voice = settings.liveVoiceId ?? "default"
    Self.log.info("turn path: live, voice \(voice, privacy: .public), listening after \(self.sinceTap, privacy: .public) ms")
    record { $0.voiceAsked = voice; $0.voiceUsed = self.voiceInUse; $0.machine = self.turnMachine ?? "unknown"; $0.readyMs = self.sinceTap }
    if let used = voiceInUse, let asked = settings.liveVoiceId, used != asked {
      voiceSubstitute = Self.substituteName(used, settings.voices)
      Self.log.error("voice substituted: asked \(asked, privacy: .public), used \(used, privacy: .public)")
    } else if voiceInUse != nil {
      voiceSubstitute = nil
    }
    var first = true
    turn.onReplyStarted = { [weak self] in
      guard let self, first else { return }
      first = false
      Self.log.info("first reply audio \(self.sinceTap, privacy: .public) ms after the tap")
      self.record { $0.firstAudioMs = self.sinceTap }
    }
    turn.onInterrupt = { [weak self, weak turn] local in
      // Silence follows the flush at once; for speech the time is from the
      // first loud frame to the flush (1886 AC-09).
      let delay = turn?.lastInterruptDelay.map { Int($0.components.seconds * 1000 + $0.components.attoseconds / 1_000_000_000_000_000) }
      let source = !local ? "computer heard speech" : delay == 0 ? "tap" : "speech"
      Self.log.info("interrupt: \(source, privacy: .public), silent after \(delay ?? -1, privacy: .public) ms")
      self?.record { $0.interrupts.append("\(source):\(delay ?? -1)") }
    }
    setPhase(.listening)
    return nil
  }

  /// The Mac closes GPT-Live at a limit or when its owner turns locked-phone
  /// voice off, without speaking; the phone says why in the built-in voice.
  private func liveEnded(_ problem: LiveUnavailable?, model: AppModel, locked: Bool) {
    liveTurn = nil
    // The Mac ends voice-only sessions with `notSetUp` when its owner turns
    // locked-phone voice off (`endedBy: "locked-phone-off"`).
    let problem = locked && problem == .notSetUp ? .lockedOff : problem
    if locked { lockedEnded(model, problem) }
    #if os(iOS)
    try? VoiceAudioPolicy.apply(.idle)
    #endif
    guard let problem, let notice = VoiceEngineResolver.endNotice(for: problem) else {
      setPhase(.ready)
      return finish()
    }
    let voice = controller(for: model)
    settle = Task { [weak self] in
      await voice.announce(notice)
      guard !Task.isCancelled else { return }
      self?.finish()
    }
  }

  /// Mints or drops the voice login to match the setting; unlocked only.
  public func prepareLocked(_ model: AppModel) {
    guard !isLocked() else { return }
    let wanted = settings.worksWhenLocked
    let prepare = lockedPrepare
    // The voice machine first, so the locked login is minted where voice runs.
    Task {
      await pickVoiceMachine(model, ifOlderThan: 300)
      await prepare(model, wanted)
    }
  }

  static func notice(_ problem: LiveUnavailable) -> String? {
    VoiceEngineResolver.resolve(chosen: .gptLive, liveProblem: problem).notice
  }

  private func setPhase(_ next: SessionPhase) {
    phase = next
    hooks.phase(next, nil)
  }

  /// Another of Persi's linked machines that serves live voice when Persi's
  /// own cannot (an older app there, 1719). Found by `pickVoiceMachine`, and
  /// kept across launches so a locked phone reaches the same machine.
  @ObservationIgnored public private(set) var voiceMachineId: String? =
    UserDefaults.standard.string(forKey: VoiceTalk.voiceMachineKey) {
    didSet { UserDefaults.standard.set(voiceMachineId, forKey: Self.voiceMachineKey) }
  }
  static let voiceMachineKey = "voice.liveMachineId"
  @ObservationIgnored private var picking: Task<Void, Never>?
  @ObservationIgnored private var pickedAt: Date?

  /// The machine voice talks to: the picked one while it is still Persi's,
  /// else Persi's own. Unlocked, the picked one must also be online; locked,
  /// the phone sees no machine online, so membership is enough.
  static func voiceEnvironment(_ model: AppModel, locked: Bool = false) -> String? {
    guard let aide = model.aide else { return nil }
    if let picked = shared.voiceMachineId,
       aide.members.contains(where: { $0.ref.environmentId == picked && (locked || $0.machineOnline) }) {
      return picked
    }
    return aide.ref.environmentId
  }

  /// The machine the full (`locked: false`) or voice-only (`locked: true`)
  /// route reaches now, for moving a Watch session at the lock (1795 D-02).
  public static func voiceMachine(_ model: AppModel, locked: Bool) -> String? {
    voiceEnvironment(model, locked: locked)
  }

  /// Asks Persi's online machines at once which have GPT-Live ready, and talks
  /// to the first of them, Persi's own first. Callers at the same time share
  /// one ask; `ifOlderThan` reuses a recent answer. Takes at most 3 seconds:
  /// a machine that has not answered by then is passed over.
  public func pickVoiceMachine(_ model: AppModel, ifOlderThan age: TimeInterval = 0) async {
    if let pickedAt, Date().timeIntervalSince(pickedAt) < age { return }
    if let picking { return await picking.value }
    let task = Task { if await self.findVoiceMachine(model) { self.pickedAt = Date() } }
    picking = task
    await task.value
    picking = nil
  }

  /// True when the answer is settled: a ready machine was found, or every one
  /// of Persi's machines was online and said no. Anything less (no Persi yet,
  /// machines still reconnecting, out of time) keeps the last pick and lets
  /// the next caller ask again.
  private func findVoiceMachine(_ model: AppModel) async -> Bool {
    guard let engine = model.engine as? LiveEngine, let aide = model.aide else { return false }
    let own = aide.ref.environmentId
    let others = aide.members.filter { $0.ref.environmentId != own }
    let ids = [own] + others.filter(\.machineOnline).map(\.ref.environmentId)
    let everyoneAsked = others.allSatisfy(\.machineOnline)
    let answers = VoiceMachineAnswers()
    // A chosen ElevenLabs voice lives on the computers that have its key: one
    // of those is preferred to a ready one that would speak in another voice.
    let wanted = settings.liveVoiceId.flatMap { $0.hasPrefix("elevenlabs:") ? $0 : nil }
    let probes = ids.map { id in
      let rpc = engine.voiceRpc(id)
      return Task {
        let status = await RpcVoiceStatusSource(rpc: rpc).voiceStatus()
        answers.ready[id] = status?.gptLiveReady ?? false
        answers.voiced[id] = wanted.map { voice in status?.voices?.contains { $0.id == voice } ?? false } ?? true
      }
    }
    defer { probes.forEach { $0.cancel() } }
    let deadline = Date().addingTimeInterval(3)
    while Date() < deadline {
      switch answers.decide(ids, waiting: true) {
      case let .machine(id)?:
        voiceMachineId = id == own ? nil : id
        return true
      case .noneReady?:
        guard everyoneAsked else { return false }
        voiceMachineId = nil
        return true
      case nil: break
      }
      try? await Task.sleep(nanoseconds: 100_000_000)
    }
    // Out of time: the first ready one that answered, else keep the last pick.
    guard case let .machine(id)? = answers.decide(ids, waiting: false) else { return false }
    voiceMachineId = id == own ? nil : id
    return true
  }

  /// The voice machine's calls on the live engine: the picked one (1719),
  /// else Persi's own. Voice status is read here, never from Persi's own
  /// machine alone (1795 AC-02).
  public static func machineRoute(_ model: AppModel) -> (any VoiceRpc)? {
    guard let engine = model.engine as? LiveEngine, let environmentId = voiceEnvironment(model) else { return nil }
    return engine.voiceRpc(environmentId)
  }

  static func machineLockedRoute(_ model: AppModel) -> (any VoiceRpc)? {
    guard let engine = model.engine as? LiveEngine, let environmentId = voiceEnvironment(model, locked: true) else { return nil }
    return engine.lockedVoiceRpc(environmentId)
  }

  static func machineLockedEnded(_ model: AppModel, _ problem: LiveUnavailable?) {
    guard let engine = model.engine as? LiveEngine, let environmentId = voiceEnvironment(model, locked: true) else { return }
    engine.releaseLockedVoice(environmentId)
    // Refused: a removed phone or a revoked login. Treated as a sign-out.
    if problem == .needsUnlock { engine.forgetLockedVoice([environmentId]) }
  }

  static func machinePrepare(_ model: AppModel, _ wanted: Bool) async {
    guard let engine = model.engine as? LiveEngine else { return }
    guard let aide = model.aide, let current = voiceEnvironment(model, locked: true) else { return }
    // Switched off: no voice login stays on any of Persi's machines, wherever
    // voice ran before. Switched on: only the voice machine gets one.
    guard wanted else {
      return engine.forgetLockedVoice(Array(Set([aide.ref.environmentId] + aide.members.map(\.ref.environmentId))))
    }
    await engine.prepareLockedVoice(current)
  }

  static func deviceLocked() -> Bool {
    #if canImport(UIKit) && !os(watchOS)
    !UIApplication.shared.isProtectedDataAvailable
    #else
    false
    #endif
  }

  static func deviceAudio() -> (any LiveMicrophone & LivePlayback)? {
    #if os(iOS)
    // Talking and listening at once: the session that does both.
    guard (try? VoiceAudioPolicy.apply(.listening)) != nil else { return nil }
    return EngineLiveAudio()
    #else
    return nil
    #endif
  }

  /// Returns once the running turn is over: its reply read, Persi needing
  /// the phone, or the turn stopped. The App Shortcuts wait here, so the
  /// system keeps the app running for the whole turn.
  public func waitUntilDone() async {
    while isRunning, !Task.isCancelled {
      try? await Task.sleep(for: .milliseconds(200))
    }
  }

  /// Stops listening and speaking now.
  public func stop() {
    starting = nil
    let release = releaseOpeningAudio
    releaseOpeningAudio = nil
    release?()
    // Ends the live session; its onEnd lets the audio go.
    liveTurn?.stop()
    controller?.interrupt()
    lockedVoice?.controller.interrupt()
    finish()
  }

  /// Siri and CarPlay can start the process with no window: the model may
  /// still be loading its machines. Persi is looked for once it has, or
  /// after `loadWait`.
  @ObservationIgnored public var loadWait: Duration = .seconds(10)

  private func waitForModel(_ model: AppModel, locked: Bool = false) async {
    // Locked, only the voice login matters, and the full session's machines
    // cannot finish loading: never wait for them (1702 T-08).
    if locked { _ = await lockedRouteWhenReady(model); return }
    let clock = ContinuousClock()
    let deadline = clock.now.advanced(by: loadWait)
    while (model.isLoading || (model.aideEnabled && model.aide == nil && !model.allMachinesLoaded)), clock.now < deadline, !Task.isCancelled {
      try? await Task.sleep(for: .milliseconds(100))
    }
  }

  /// How long a locked request waits for Persi's machine to load from the
  /// saved list on a cold start, before saying how to recover.
  @ObservationIgnored public var lockedWait: Duration = .seconds(3)

  /// The voice-only login's calls for a locked request: nil at once with
  /// Talk while locked off, or once Persi's machine is known and has no saved
  /// login; otherwise waits up to `lockedWait` for a cold start to load it.
  /// Never opens or waits for the full session (1702 T-08).
  public func lockedRouteWhenReady(_ model: AppModel) async -> (any VoiceRpc)? {
    guard settings.worksWhenLocked else { return nil }
    let clock = ContinuousClock()
    let deadline = clock.now.advanced(by: lockedWait)
    while !Task.isCancelled {
      if let rpc = lockedRoute(model) { return rpc }
      // Persi's machine is known and still no route: no login to wait for.
      if model.aide != nil || clock.now >= deadline { return nil }
      try? await Task.sleep(for: .milliseconds(50))
    }
    return nil
  }

  private func controller(for model: AppModel) -> PercyVoiceController {
    if let controller, self.model === model { return controller }
    controller?.end()
    self.model = model
    let link = BridgePercyLink(model: model)
    let voice = makeController(model, link: link, hints: { link.hints() })
    controller = voice
    return voice
  }

  /// A controller for one locked turn, over the voice-only login. The
  /// recognizer gets only the product's words: the person's names are not readable.
  private func lockedController(_ model: AppModel, rpc: any VoiceRpc) -> PercyVoiceController {
    lockedVoice?.controller.end()
    self.model = model
    let link = LockedPercyLink(rpc: rpc, surface: surface)
    let voice = makeController(model, link: link, hints: { HeardText.hints })
    lockedVoice = (voice, link)
    return voice
  }

  /// Listener `nil` uses the device's own; sample data hears scripted words.
  @ObservationIgnored public var listener: (@MainActor () -> any VoiceListening)?

  private func makeController(_ model: AppModel, link: any PercyVoiceLink, hints: @escaping () -> [String]) -> PercyVoiceController {
    let voice: PercyVoiceController
    if let listener {
      voice = PercyVoiceController(link: link, listener: listener(), speaker: QuietSpeaker(), audio: { _ in }, hints: hints)
    } else if model.engine is FixtureEngine {
      voice = PercyVoiceController(link: link, listener: ScriptedListener(words: Self.fixtureWords), speaker: QuietSpeaker(), audio: { _ in }, hints: hints)
    } else {
      #if os(iOS)
      let speaker: any VoiceSpeaking
      let apple = AppleVoiceListener()
      var heard: any VoiceListening = apple
      if let bridge = link as? BridgePercyLink {
        heard = scribeListener(apple, model: model)
        speaker = ComputerVoiceSpeaker { [weak self, weak model] words in
          guard let self, !self.isLocked(), let engine = model?.engine as? LiveEngine,
                let seat = bridge.replyEnvironmentId else { return nil }
          return try await ComputerVoiceSpeaker.audio(for: words, rpc: engine.voiceRpc(seat), unlocked: { !self.isLocked() })
        }
      } else {
        speaker = SystemVoiceSpeaker()
      }
      voice = PercyVoiceController(link: link, listener: heard, speaker: speaker, audio: { try? VoiceAudioPolicy.apply($0) }, hints: hints)
      #else
      voice = PercyVoiceController(link: link, listener: ScriptedListener(words: ""), speaker: QuietSpeaker(), audio: { _ in }, hints: hints)
      #endif
    }
    voice.onPhase = { [weak self, weak voice] phase in
      self?.phase = phase
      self?.hooks.phase(phase, voice?.lastSpoken)
    }
    return voice
  }

  #if os(iOS)
  /// Apple's recognizer, then Scribe on the voice machine for the words when
  /// "Transcribe with ElevenLabs" is on and that machine can (1886). Only
  /// unlocked, built-in turns: GPT-Live hears for itself, and a locked phone
  /// cannot make the call.
  private func scribeListener(_ apple: AppleVoiceListener, model: AppModel) -> any VoiceListening {
    let recorder = UtteranceRecorder()
    apple.recorder = recorder
    return ScribeVoiceListener(
      inner: apple,
      recorder: recorder,
      capture: { [weak self] in
        guard let self else { return false }
        return self.settings.transcribeWithElevenLabs && !self.isLocked()
      },
      ready: { [weak self] in
        guard let self else { return false }
        return self.settings.scribeReady && !self.isLocked()
      },
      send: { [weak self, weak model] request in
        guard let self, let model, !self.isLocked(), let rpc = self.liveRoute(model) else { return nil }
        let reply = try await rpc.call(VoiceMethod.transcribe, JSONValue.from(request), whileAllowed: { !self.isLocked() })
        return try reply.decode(VoiceTranscribeResult.self).text
      }
    )
  }
  #endif

  /// The turn ends once the reply is read, or Persi needs the phone.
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
    if let locked = lockedVoice {
      // The locked turn is over: its connection goes, and a refused login with it.
      lockedVoice = nil
      phase = locked.controller.phase
      locked.controller.end()
      if let model { lockedEnded(model, locked.link.problem) }
    } else {
      phase = controller?.phase ?? .ready
    }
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

/// One status read's answer, while its wait runs.
@MainActor
final class StatusAnswerBox {
  var value: VoiceStatusAnswer?
}

/// What each machine said when asked for live voice, while a pick runs.
@MainActor
final class VoiceMachineAnswers {
  var ready: [String: Bool] = [:]
  /// Whether a ready machine offers the chosen voice; true when none is chosen.
  var voiced: [String: Bool] = [:]

  /// The pick once it is clear: the first ready machine in order, with every
  /// one before it answered no. `waiting` holds out for unanswered ones; nil
  /// then means not clear yet.
  enum Pick: Equatable { case machine(String), noneReady }

  func decide(_ ids: [String], waiting: Bool) -> Pick? {
    // The first machine that is ready and has the voice wins, once every one
    // before it has answered: a faster peer never takes Persi's own place.
    if let id = ids.first(where: { ready[$0] == true && voiced[$0] == true }) {
      if !waiting || ids.prefix(while: { $0 != id }).allSatisfy({ ready[$0] != nil }) { return .machine(id) }
      return nil
    }
    // A ready one without the voice is second best: wait for the others first.
    if waiting, ids.contains(where: { ready[$0] == nil }), ids.contains(where: { ready[$0] == true && voiced[$0] == false }) { return nil }
    for id in ids {
      switch ready[id] {
      case true?: return .machine(id)
      case false?: continue
      case nil: if waiting { return nil }
      }
    }
    return waiting ? .noneReady : nil
  }
}
