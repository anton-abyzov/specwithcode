import Foundation
import SWCWire

// Sample data for previews, UI tests and simulator screenshots. Nothing here
// talks to a machine: sends echo and stream a short canned reply, actions
// change the summaries in memory, and settings live for the app session.

public enum FixtureScenario: String, Sendable, CaseIterable {
  /// Three machines, Persi, four projects and fourteen threads.
  case `default`
  /// No machines yet, as on first launch.
  case empty
  /// First launch with Persi Connect offered and not signed in yet.
  case connectWelcome = "connect-welcome"
  /// Like `default`, but every opened chat is mid-run with one queued message.
  case running
  /// Like `default`, but every opened chat streams one long reply, for
  /// checks of what stays put while the transcript keeps changing.
  case streaming
  /// Like `streaming`, but the run thinks and calls tools instead of
  /// replying: a reasoning row grows behind the "Working" fold while tool
  /// steps come and go, and a thread's summary changes on every delta, as
  /// the server's updatedAt does during a live run.
  case streamingWork = "streaming-work"
  /// One project linked across M4 and Minis; one thread lives on M4 and runs
  /// on Minis.
  case fleet
  /// `fleet`, then M4 goes offline mid-session and comes back.
  case m4Blip = "m4-blip"
  /// `fleet`, then Minis goes offline and comes back.
  case minisBlip = "minis-blip"
  /// Like `default`, but Persi's chat holds a long history with links, for
  /// scroll, link and app lifecycle checks on a simulator.
  case long
  /// Rich text, thread navigation and explicitly simulated ledger states.
  case checkOutput = "check-output"
  case readability
  case threadLists = "thread-lists"
  /// A new install's first project: its imported Claude Code and Codex
  /// sessions, resolved, and one thread the coordinator started.
  case imported
  /// Duplicate project registrations on the same machine (e.g. trailing slash
  /// or re-registered folder), built from shells as the live engine does;
  /// the drawer shows each unique project once.
  case duplicates
  /// Like `default`, with simulators and an emulator open in threads on the
  /// Office Mac and the build box, for the device viewer's chrome. Nothing
  /// streams: the device hub address leads nowhere.
  case devices
  /// Cold-start outage with a long machine name, matching the phone regression.
  case offlineRecovery = "offline-recovery"
  /// Paired machines are offline and no project/chat cache has loaded yet.
  case offlineStartup = "offline-startup"
  /// Like `default`, signed in to Persi Connect with this iPhone and
  /// two more phones on the account.
  case connect
  /// Like `default`, with Team rules: a limit on the Office Mac, a broken rules
  /// file on the build box, and the travel laptop refusing phones.
  case teamRules = "team-rules"
  /// Machines waiting for their owner to allow this phone (1408). `approval`
  /// keeps the Office Mac allowed, so its chats work under the "Allow this
  /// phone" block (1447); with `approvalSaved` every machine waits and its
  /// chats show saved messages.
  case approval
  case approvalSaved = "approval-saved"
  /// One Persi for linked machines (1448): Studio and Laptop hold linked
  /// seats, Desktop holds an assistant that never joined.
  case onePercy = "one-percy"
  /// `one-percy` with Laptop offline: its chats wait for it.
  case onePercyAway = "one-percy-away"
  /// The Office Mac has two devices waiting and this phone may allow them; the
  /// build box answers like an older server, which has no such list.
  case allowDevice = "allow-device"
  case waitingDeviceNotices = "waiting-device-notices"
  /// Replies with Mermaid diagrams and links to a saved report, a page, a
  /// sheet, a picture and a whiteboard, served from a temporary folder, for
  /// checks of how the phone shows what agents hand over.
  case artifacts

  var isFleet: Bool { self == .fleet || self == .m4Blip || self == .minisBlip }
  var isOnePercy: Bool { self == .onePercy || self == .onePercyAway }
}

@MainActor
public final class FixtureEngine: AppEngine {
  public let scenario: FixtureScenario
  /// Pause between streamed chunks of a fake reply. Tests set it to zero.
  public var streamDelay: Duration = .milliseconds(45)
  /// Simulated round trip for pairing, settings and reconnects.
  public var latency: Duration = .milliseconds(450)

  private weak var model: AppModel?
  private var transcripts: [ChatTarget: [TranscriptRow]] = [:]
  private var openSessions: [ChatTarget: ChatSession] = [:]
  private var replies: [ChatTarget: Task<Void, Never>] = [:]
  private var running: Set<ChatTarget> = []
  private var queued: [ChatTarget: Int] = [:]
  private var projectSettings: [ProjectRef: ProjectSettingsDraft] = [:]
  private var machineSettings: [String: MachineSettings] = [:]
  /// Threads lowered from their fixture mode under Team rules.
  private var threadModes: [ThreadRef: RuntimeModeChoice] = [:]
  /// Machines that stay offline when asked to reconnect.
  private var unreachable: Set<String> = []
  /// The machine chosen for the linked Persi, kept while the engine lives.
  private var aideChoice = AideLink.Choice()
  /// When the phone last had each offline machine connected.
  private var lastSeen: [String: Date] = [:]
  /// Threads that run on another machine than the one they live on.
  private var runsOn: [ThreadRef: String] = [:]
  /// Pause before each step of a blip scenario: the machine drops after one
  /// step and comes back after two. Tests set it to zero.
  public var faultStep: Duration = .seconds(6)
  private var counter = 0
  private var continuedThreads: [ThreadRef: ThreadRef] = [:]
  /// Whether the sample machines turn Persi on. On by default, so screenshots
  /// and UI tests show it; `-SWCAide off` launches with it hidden.
  public let aideEnabled: Bool
  /// The Connect account's phones in the `connect` scenario.
  private var phones: [ConnectPhone] = []
  /// Devices waiting on the Office Mac in the `allowDevice` scenario.
  private var waitingDevices: [WaitingDevice] = []

  public init(scenario: FixtureScenario = .default, aideEnabled: Bool = true) {
    self.scenario = scenario
    self.aideEnabled = aideEnabled
  }

  // Simulated handoff updates the same in-memory summaries and transcript the UI reads.
  // It is not evidence of a remote provider executing.
  func fixtureHandoffOptions(for thread: ThreadRef) -> HandoffOptions {
    Self.projectHandoffOptions(for: thread, model: model, fleet: scenario.isFleet, continued: continuedThreads[thread] != nil)
  }

  func simulateHandoff(_ thread: ThreadRef, to destination: HandoffDestination) async throws -> ThreadRef {
    if let existing = continuedThreads[thread] { return existing }
    guard let model, let original = model.thread(thread), let project = original.projectRef,
      fixtureHandoffOptions(for: thread).destinations.contains(destination) else {
      throw FixtureFailure("This destination cannot continue the sample thread.")
    }
    try await Task.sleep(for: latency * 3)
    try requireOnline(destination.id, doing: "continue the thread")
    let next = ThreadRef(environmentId: destination.id, threadId: "continued-" + thread.threadId)
    let sourceTarget = ChatTarget.thread(thread)
    let nextTarget = ChatTarget.thread(next)
    replies[sourceTarget]?.cancel()
    replies[sourceTarget] = nil
    running.remove(sourceTarget)
    let rows = transcripts[sourceTarget] ?? initialTranscript(for: sourceTarget)
    let receipt = row("handoff", .assistant(markdown: "**Sample continuation on \(destination.name).** The conversation and checkpoint are represented here. No real provider has started; send a sample message to try the composer.", streaming: false))
    transcripts[nextTarget] = Self.projectHandoffRows(rows.map(Self.finished), receipt: receipt)
    continuedThreads[thread] = next
    let moved = ThreadSummary(ref: next, projectRef: project, projectTitle: original.projectTitle,
      title: original.title, activity: .idle, preview: "Sample continuation", updatedAt: Date(),
      machineLabel: destination.name, machineOnline: true, planProgress: original.planProgress,
      placement: ThreadPlacement(owner: destination.name))
    model.threadsByProject[project, default: []].append(moved)
    updateThread(thread) { $0.activity = .idle; $0.placement.runsOn = destination.name }
    recompute()
    return next
  }

  func personalSample(_ route: PersonalContinuationRoute) throws -> (PersonalContinuationPreview, [TranscriptRow]) {
    guard scenario.isOnePercy, let model, try model.personalRoute(for: route.target, to: route.destination) == route,
      !running.contains(route.target), queued[route.target, default: 0] == 0 else {
      throw FixtureFailure("Wait for the current reply to finish and check the machines again.")
    }
    return FixtureOnePercy.preview(route, rows: transcripts[route.target] ?? initialTranscript(for: route.target))
  }

  func recordPersonalSample(_ route: PersonalContinuationRoute, next: ThreadRef, rows: [TranscriptRow]) throws -> Bool {
    guard let model else { throw FixtureFailure("Open the sample conversation again.") }
    if model.thread(next) != nil { return true }
    try FixtureOnePercy.addTopic(next, from: route, model: model)
    transcripts[.thread(next)] = rows.map { row("copied", $0.kind) }
    recompute()
    return false
  }

  // MARK: AppEngine

  public func start(model: AppModel) {
    self.model = model
    model.aideEnabled = aideEnabled
    defer { model.isLoading = false }
    if scenario == .connectWelcome { model.connect = ConnectState(methods: ConnectSignInMethod.allCases) }
    guard scenario != .empty, scenario != .connectWelcome else { return }
    let now = Date()
    if scenario.isFleet {
      model.machineColors = FixtureFleet.colors
      model.machines = FixtureFleet.machines.map { machine in
        var machine = machine
        machine.color = FixtureFleet.colors[machine.id]
        return machine
      }
      model.projects = [FixtureFleet.project]
      if ProcessInfo.processInfo.arguments.contains("-SWCCoordinatorAsleep") {
        model.machines[0].status = .offline
        lastSeen[FixtureFleet.m4] = now.addingTimeInterval(-1800)
      }
      if ProcessInfo.processInfo.arguments.contains("-SWCSwitcherFixture") {
        let reached = ProcessInfo.processInfo.arguments.contains("-SWCLinuxReached")
        let id = "fixture-linux"
        model.machines.append(MachineSummary(id: id, label: "linux-mini", status: reached ? .connected : .offline))
        var member = ProjectMember(ref: ProjectRef(environmentId: id, projectId: "specweave"), machineLabel: "linux-mini", machineOnline: reached)
        member.isUnreached = !reached
        model.projects[0].members.append(member)
      }
      model.threadsByProject = [FixtureFleet.onM4: FixtureFleet.threads(now: now)]
      runsOn = FixtureFleet.runsOn
      recompute()
      runBlip()
      return
    }
    if scenario.isOnePercy {
      let away = scenario == .onePercyAway
      let output = FixtureOnePercy.output(now: now, away: away, includeAide: aideEnabled)
      model.machines = FixtureOnePercy.machines(away: away)
      if away {
        unreachable = [FixtureOnePercy.laptop]
        lastSeen = [FixtureOnePercy.laptop: now.addingTimeInterval(-3 * 3600)]
      }
      model.aide = output.aide
      model.aideSeats = output.aideSeats
      model.projects = output.projects
      model.threadsByProject = output.threadsByProject
      recompute()
      return
    }
    if scenario == .duplicates {
      let output = FixtureDuplicates.output(now: now)
      model.machines = FixtureDuplicates.machines
      model.projects = output.projects
      model.threadsByProject = output.threadsByProject
      recompute()
      return
    }
    model.machines = FixtureSample.machines
    if scenario == .waitingDeviceNotices {
      model.machines[0].displayName = "m3"
      model.machines[0].color = .teal
      model.machines[1].displayName = "win"
      model.machines[1].platform = "Windows · x64"
      model.machines[1].color = .blue
      let requestId = ProcessInfo.processInfo.environment["SWCNoticeRequestID"] ?? "request-tablet"
      waitingDevices = [WaitingDevice(id: requestId, label: "Spare iPad", shortId: "K3PX", expiresAt: nil)]
    }
    if scenario == .teamRules {
      model.machines = FixtureTeamRules.apply(to: model.machines, limited: FixtureSample.studio, broken: FixtureSample.buildBox, refusing: FixtureSample.travel)
      machineSettings[FixtureSample.studio] = MachineSettings(defaultRuntimeMode: .fullAccess, defaultModel: nil)
    }
    unreachable = [FixtureSample.travel]
    lastSeen = [FixtureSample.travel: now.addingTimeInterval(-26 * 3600)]
    model.aide = aideEnabled ? FixtureSample.aide : nil
    model.aideSeats = aideEnabled ? [FixtureSample.aide, FixtureSample.buildBoxAide] : []
    model.projects = FixtureSample.projects
    var threads = FixtureSample.threads(now: now)
    if scenario == .threadLists {
      threads = Array(threads.prefix(6))
      for i in threads.indices {
        let days = [0, 1, 4, 12, 40, 45][i]
        let at = Calendar.current.date(byAdding: .day, value: -days, to: now)!
        threads[i].activityAt = at
        threads[i].updatedAt = at
      }
    }
    if scenario == .imported { threads = FixtureSample.importedThreads(now: now) }
    model.threadsByProject = Dictionary(grouping: threads) { $0.projectRef ?? FixtureSample.specweave }
    if scenario == .devices { model.devices = FixtureSample.devices }
    if scenario == .connect {
      model.connect = ConnectState(methods: [.apple, .github], user: FixtureSample.connectUser)
      phones = FixtureSample.phones(now: now)
    }
    if scenario == .allowDevice { waitingDevices = FixtureSample.waitingDevices(now: now) }
    if scenario == .approval || scenario == .approvalSaved {
      let codes = ["6X9SF6", "K7QX2M", "U63FZA", "5F5646"]
      for i in model.machines.indices {
        // `approval` keeps the Office Mac allowed, so a chat there shows the
        // "Allow this phone" block over working messages (1447).
        if scenario == .approval, model.machines[i].id == FixtureSample.studio { continue }
        model.machines[i].status = .offline
        model.machines[i].deviceApprovalCode = codes[i % codes.count]
        // The travel laptop shows a code remembered from before it went quiet.
        model.machines[i].approvalReachable = model.machines[i].id != FixtureSample.travel
        unreachable.insert(model.machines[i].id)
      }
      model.thisPhoneName = "iPhone 16 Pro"
      model.thisPhoneShortID = "7KQ2"
    }
    if scenario == .offlineRecovery || scenario == .offlineStartup {
      model.connect = ConnectState(methods: [.apple])
      for i in model.machines.indices {
        model.machines[i].label = "MacBook Pro M1Max with a long machine name"
        model.machines[i].displayName = model.machines[i].label
        model.machines[i].status = .offline
        unreachable.insert(model.machines[i].id)
      }
      if scenario == .offlineStartup {
        model.projects = []
        model.aide = nil
        model.aideSeats = []
        model.threadsByProject = [:]
      }
    }
    recompute()
  }

  public func allowDeviceListing(machineId: String) async -> AllowDeviceListing {
    if scenario == .waitingDeviceNotices, [FixtureSample.studio, FixtureSample.buildBox].contains(machineId) {
      return .ready(waitingDevices)
    }
    guard scenario == .allowDevice, machineId == FixtureSample.studio else { return .unavailable }
    return .ready(waitingDevices)
  }

  /// No code is stored here. What was typed picks the state to show by its
  /// first letter: W wrong, X expired, S this phone's, P paused, N offline.
  public func allowDevice(code: String, machineId: String) async -> AllowDeviceOutcome {
    guard scenario == .allowDevice, machineId == FixtureSample.studio else { return .noLongerAllowed }
    try? await Task.sleep(for: latency)
    switch code.first {
    case "W": return .wrongCode
    case "X":
      waitingDevices = []
      return .expired
    case "S": return .ownCode
    case "P": return .paused
    case "N":
      if let index = model?.machines.firstIndex(where: { $0.id == machineId }) {
        model?.machines[index].status = .offline
      }
      return .unreachable
    default:
      guard !waitingDevices.isEmpty else { return .expired }
      let device = waitingDevices.removeFirst()
      return .allowed(name: device.label, shortId: device.shortId)
    }
  }

  public func deviceHubAccess(machineId: String, hostId: String) async throws -> DeviceHubAccess {
    guard model?.devices[machineId] != nil else { throw SyncError.sendBlocked(MachineDevices.unsupportedMessage) }
    try await Task.sleep(for: .milliseconds(300))
    // Port 9 (discard) refuses, so the viewer shows its chrome and then its error state.
    return DeviceHubAccess(httpBase: "http://127.0.0.1:9/api/device-hub", wsBase: "ws://127.0.0.1:9/api/device-hub", query: ["wsTicket": "fixture", "hostId": hostId])
  }

  public func setActive(_ active: Bool) {}

  // MARK: Connect

  public func connectSignIn(with method: ConnectSignInMethod) async throws {
    guard model?.connect != nil else { return }
    await pause(latency)
    model?.connect?.user = FixtureSample.connectUser
    model?.connect?.wasRemoved = false
    if phones.isEmpty { phones = FixtureSample.phones(now: Date()) }
  }

  public func connectSignOut() async {
    model?.connect?.user = nil
  }

  public func connectPhones() async throws -> [ConnectPhone] {
    guard model?.connect?.isSignedIn == true else { return [] }
    await pause(latency)
    return ConnectPhone.ordered(phones)
  }

  public func connectRemovePhone(_ phoneId: String) async throws {
    await pause(latency)
    guard let index = phones.firstIndex(where: { $0.id == phoneId }) else { return }
    let removed = phones.remove(at: index)
    if removed.isThisPhone {
      phones = []
      model?.connect?.user = nil
    }
  }

  public func pair(link: String) async throws -> MachineSummary {
    try await pair(link: link, expectedEnvironmentId: nil)
  }

  public func pair(link: String, expectedEnvironmentId: String?) async throws -> MachineSummary {
    let trimmed = link.trimmingCharacters(in: .whitespacesAndNewlines)
    await pause(latency)
    guard !trimmed.isEmpty, !trimmed.lowercased().contains("bad") else {
      throw FixtureFailure("This pairing link didn't work. It may have expired or been used already. Create a new one in Persi on your computer and try again.")
    }
    guard let model else { throw FixtureFailure("Persi isn't ready yet. Try again in a moment.") }
    let url = URL(string: trimmed)
    let host = url?.host()
    let address = host.map { h in "\(url?.scheme ?? "https")://\(h)\(url?.port.map { ":\($0)" } ?? "")" }
    if let expectedEnvironmentId, address == nil || model.machines.first(where: { $0.address == address })?.id != expectedEnvironmentId {
      let label = model.machine(expectedEnvironmentId)?.label ?? "this machine"
      throw FixtureFailure("This pairing link is for a different machine. Create one in Persi on \(label) and try again.")
    }
    if let address, let index = model.machines.firstIndex(where: { $0.address == address }) {
      model.machines[index].status = .connected
      model.machines[index].isDisconnected = false
      model.machines[index].tokenDaysLeft = 30
      unreachable.remove(model.machines[index].id)
      recompute()
      return model.machines[index]
    }
    counter += 1
    let machine = MachineSummary(
      id: "env-paired-\(counter)",
      label: Self.label(forHost: host),
      status: .connected,
      platform: "macOS · arm64",
      serverVersion: "0.42.1",
      address: address,
      tokenDaysLeft: 30
    )
    model.machines.append(machine)
    recompute()
    return machine
  }

  public func removeMachine(id: String) {
    guard let model else { return }
    model.machines.removeAll { $0.id == id }
    model.projects.removeAll { $0.ref.environmentId == id }
    model.threadsByProject = model.threadsByProject.filter { $0.key.environmentId != id }
    if model.aide?.ref.environmentId == id { model.aide = nil }
    model.aideSeats.removeAll { $0.ref.environmentId == id }
    unreachable.remove(id)
    recompute()
  }

  public func setConnectionEnabled(_ enabled: Bool, machineId: String) async throws {
    guard let model, let index = model.machines.firstIndex(where: { $0.id == machineId }) else { throw SyncError.unknownMachine }
    model.machines[index].isDisconnected = !enabled
    model.machines[index].status = .offline
    recompute()
    if enabled { reconnect(machineId: machineId) }
  }

  public func reconnect(machineId: String) {
    guard let model, let index = model.machines.firstIndex(where: { $0.id == machineId }) else { return }
    guard !model.machines[index].isDisconnected else { return }
    model.machines[index].status = .reconnecting
    recompute()
    let delay = latency * 2
    Task { [weak self] in
      try? await Task.sleep(for: delay)
      self?.finishReconnect(machineId)
    }
  }

  public func open(_ session: ChatSession) {
    let target = session.id
    openSessions[target] = session
    if transcripts[target] == nil { transcripts[target] = initialTranscript(for: target) }
    if scenario == .running, replies[target] == nil, !running.contains(target) {
      running.insert(target)
      queued[target] = 1
      if !(transcripts[target]?.last.map(Self.isRunningTool) ?? false) {
        // The running turn from the November 7, 2026 Duo report: a command, a
        // thought and four MCP calls before the call still in flight.
        transcripts[target, default: []].append(row("t", .tool(title: "Ran cd ~/scratch/ig-reel-replies && ls -t | head -2", detail: nil, symbol: "terminal", status: .completed)))
        transcripts[target, default: []].append(row("t", .reasoning(text: "Check the newest comments next.", streaming: false, seconds: 2)))
        for name in ["chrome_tabs", "chrome_navigate", "chrome_snapshot", "chrome_evaluate"] {
          let title = ToolPresentation(name: "mcp__studio-code__\(name)", output: nil).title
          transcripts[target, default: []].append(row("t", .tool(title: title, detail: nil, symbol: "wrench.and.screwdriver", status: .completed)))
        }
        transcripts[target, default: []].append(row("t", .tool(title: "Running npm test", detail: "vitest run --reporter dot", symbol: "terminal", status: .running)))
      }
    }
    if scenario == .streaming, replies[target] == nil, !running.contains(target) {
      running.insert(target)
      startReply((1...900).map { "tick \($0)" }.joined(separator: " "), in: target)
    }
    if scenario == .streamingWork, replies[target] == nil, !running.contains(target) {
      running.insert(target)
      replies[target] = Task { [weak self] in await self?.work(in: target) }
    }
    if case let .thread(ref) = target { updateThread(ref) { $0.isUnread = false } }
    refresh(target)
  }

  public func close(_ session: ChatSession) {
    openSessions[session.id] = nil
  }

  public func send(_ text: String, images: [OutgoingImage], modelSelection: ModelSelection?, to target: ChatTarget) async throws {
    if case let .thread(ref) = target, let modelSelection {
      updateThread(ref) { thread in
        thread.modelSelection = modelSelection
        if let choice = thread.modelChoices.first(where: { $0.matches(modelSelection) }) {
          thread.identity = ThreadIdentity(provider: choice.provider, model: choice.name, providerBrand: thread.identity.providerBrand, modelBrand: thread.identity.modelBrand)
          thread.traits = choice.traits(for: modelSelection)
        } else {
          thread.traits = thread.traits.map { ModelTraits(selection: modelSelection, descriptors: $0.descriptors) }
        }
      }
    }
    try await send(text, images: images, to: target)
  }

  /// Utterances already taken, as a machine remembers its commands.
  public private(set) var utterances: Set<String> = []
  /// Makes the next sends fail after the machine took them: the answer was lost.
  public var losesSendAnswers = false

  public func send(_ text: String, utterance id: String, to target: ChatTarget) async throws {
    if utterances.insert(id).inserted { try await send(text, images: [], to: target) }
    if losesSendAnswers { throw FixtureFailure("The machine did not answer in time.") }
  }

  /// What each spoken send carried beside its words, oldest first.
  public private(set) var spokenSends: [SpokenOrigin] = []

  /// As a machine that knows spoken sends: the words alone, the origin beside them.
  public func send(_ text: String, utterance id: String?, spoken: SpokenSend, to target: ChatTarget) async throws {
    if let id, !utterances.insert(id).inserted {
      if losesSendAnswers { throw FixtureFailure("The machine did not answer in time.") }
      return
    }
    spokenSends.append(spoken.origin)
    try await send(text, images: [], to: target)
    if losesSendAnswers { throw FixtureFailure("The machine did not answer in time.") }
  }

  public func send(_ text: String, images: [OutgoingImage], to target: ChatTarget) async throws {
    guard let model else { throw FixtureFailure("Persi isn't ready yet. Try again in a moment.") }
    if case let .thread(ref) = target, continuedThreads[ref] != nil { throw FixtureFailure(LiveEngine.handedOffReason) }
    let machine = model.machine(target.environmentId)
    guard machine?.status.isOnline == true else {
      throw FixtureFailure("\(machine?.label ?? "This machine") is offline, so the message wasn't sent. Try again when it reconnects.")
    }
    if transcripts[target] == nil { transcripts[target] = initialTranscript(for: target) }
    let queues = running.contains(target)
    transcripts[target, default: []].append(row("u", .user(text: text, state: queues ? .queued : .sent, attachments: images.map(\.transcriptAttachment))))
    touch(target, preview: text, activity: .working)
    if queues {
      queued[target, default: 0] += 1
      refresh(target)
      return
    }
    running.insert(target)
    startReply(Self.reply(for: target), in: target)
  }

  public func stop(_ target: ChatTarget) async throws {
    replies[target]?.cancel()
    replies[target] = nil
    guard running.remove(target) != nil else { return }
    transcripts[target] = transcripts[target]?.map(Self.finished).map(Self.held)
    let held = queued[target] ?? 0
    transcripts[target, default: []].append(row("n", .notice(text: held > 0 ? "Stopped. \(held) queued message\(held == 1 ? " is" : "s are") on hold." : "Stopped.")))
    touch(target, preview: "Stopped", activity: .idle)
    refresh(target)
  }

  public func answerQuestions(_ answers: [String: UserInputAnswer], requestId: String, in target: ChatTarget) async throws {
    guard var rows = transcripts[target], let index = rows.firstIndex(where: { Self.requestId(of: $0) == requestId }),
          case let .question(id, prompt, false) = rows[index].kind else { throw SyncError.requestGone }
    rows[index].kind = .question(requestId: id, prompt: prompt, resolved: true)
    transcripts[target] = rows
    refresh(target)
  }

  public func respond(to requestId: String, in target: ChatTarget, decision: ApprovalDecision) async throws {
    guard var rows = transcripts[target], let index = rows.firstIndex(where: { Self.requestId(of: $0) == requestId }) else {
      throw FixtureFailure("That request is no longer waiting for an answer.")
    }
    await pause(latency / 3)
    var prompt = ""
    switch rows[index].kind {
    case let .approval(id, text, _, _, _):
      prompt = text
      rows[index].kind = .approval(requestId: id, prompt: text, resolved: true)
    case let .question(id, text, _):
      rows[index].kind = .question(requestId: id, prompt: text, resolved: true)
    default:
      break
    }
    transcripts[target] = rows
    if decision == .deny {
      transcripts[target, default: []].append(row("n", .notice(text: "Denied. The run will look for another way.")))
      touch(target, preview: "Approval denied", activity: .idle)
      refresh(target)
      return
    }
    transcripts[target, default: []].append(row("t", .tool(title: "Ran \(prompt)", detail: "Exit code 0", symbol: "terminal", status: .completed)))
    advancePlan(in: target)
    touch(target, preview: "Publishing 3.1.0", activity: .working)
    running.insert(target)
    startReply("Published **3.1.0** to the `next` tag. The release workflow is running; I'll open the release PR once it's green.", in: target)
  }

  public func answerAccess(_ request: AccessRequestRow, in target: ChatTarget, answer: AccessAnswer) async throws {
    guard var rows = transcripts[target], let index = rows.firstIndex(where: {
      if case let .access(row) = $0.kind { row.itemId == request.itemId && row.isPending } else { false }
    }), case var .access(row) = rows[index].kind else {
      throw FixtureFailure("This access request was already answered.")
    }
    await pause(latency / 3)
    row.state = switch answer {
    case .allow(.thread): .allowedInThread
    case .allow(.machine): .allowedOnMachine
    case .deny: .denied
    }
    rows[index].kind = .access(row)
    transcripts[target] = rows
    refresh(target)
  }

  public func perform(_ action: ThreadAction, on thread: ThreadRef) async throws {
    guard let model, model.thread(thread) != nil else { throw FixtureFailure("That thread no longer exists.") }
    guard model.machine(thread.environmentId)?.status.isOnline == true else {
      throw FixtureFailure("\(model.machine(thread.environmentId)?.label ?? "Its machine") is offline. Try again when it reconnects.")
    }
    switch action {
    case .pin: updateThread(thread) { $0.isPinned = true }
    case .unpin: updateThread(thread) { $0.isPinned = false }
    case .resolve: updateThread(thread) { $0.isResolved = true }
    case .unresolve: updateThread(thread) { $0.isResolved = false }
    case .markUnread: updateThread(thread) { $0.isUnread = true }
    case let .setRuntimeMode(mode):
      threadModes[thread] = mode
      refresh(.thread(thread))
    case let .rename(title):
      let clean = title.trimmingCharacters(in: .whitespacesAndNewlines)
      guard !clean.isEmpty else { throw FixtureFailure("A thread needs a name.") }
      updateThread(thread) { $0.title = clean }
      openSessions[.thread(thread)]?.title = clean
    case .archive, .delete:
      for key in model.threadsByProject.keys { model.threadsByProject[key]?.removeAll { $0.ref == thread } }
      replies[.thread(thread)]?.cancel()
      replies[.thread(thread)] = nil
      running.remove(.thread(thread))
    }
    recompute()
  }

  public func chooseAideSeat(_ seat: ProjectRef?, link: String) {
    guard scenario.isOnePercy, let model else { return }
    aideChoice.picks[link] = seat
    // Only Persi's rows change: the chats each seat lists stay as they are.
    let output = FixtureOnePercy.output(now: Date(), away: scenario == .onePercyAway, includeAide: aideEnabled, choice: aideChoice)
    aideChoice.last.merge(output.aideTalk) { _, talk in talk }
    model.aideSeatPicks = aideChoice.picks
    model.aide = output.aide
    model.aideSeats = output.aideSeats
  }

  public func setupAide() async throws -> ProjectRef {
    guard let model else { throw FixtureFailure("Persi isn't ready yet. Try again in a moment.") }
    guard aideEnabled else { throw SyncError.aideDisabled }
    if let aide = model.aide { return aide.ref }
    // Every client puts Persi on the machine with the lowest environment id,
    // offline ones included, and creates nothing while a machine is offline:
    // that machine may already hold Persi.
    guard let machine = model.machines.min(by: { $0.id < $1.id }) else {
      throw FixtureFailure("Connect a machine before setting up Persi.")
    }
    guard model.machines.allSatisfy({ $0.status.isOnline }) else {
      throw FixtureFailure("Persi may already be on a machine that's offline. Reconnect your machines, then try again.")
    }
    await pause(latency)
    let ref = ProjectRef(environmentId: machine.id, projectId: "aide")
    model.aide = ProjectSummary(ref: ref, title: "Persi", icon: .symbol(name: "concierge-bell", color: "violet"), kind: .personal, machineLabel: machine.label, machineOnline: true)
    model.aideSeats = [model.aide!]
    transcripts[.aide(ref)] = [row("a", .assistant(markdown: "Hi, I'm Persi. Ask me anything, or tell me what to start. I can open threads in any project on \(machine.label).", streaming: false))]
    recompute()
    return ref
  }

  public func loadProjectSettings(_ project: ProjectRef) async throws -> ProjectSettingsDraft {
    await pause(latency / 2)
    let draft = try currentSettings(project)
    try requireOnline(project.environmentId, doing: "load these settings")
    // A linked sample copy whose machine `-SWCLinkedState` keeps away answers as an offline machine would.
    if FixtureLinkedState.current != .live, let model, let away = linkedCopies(of: project, in: model).first(where: { $0.ref == project && !$0.machineOnline }) {
      throw FixtureFailure("\(away.machineLabel) is offline. Try again when it reconnects.")
    }
    return draft
  }

  public func saveProjectSettings(_ draft: ProjectSettingsDraft, for project: ProjectRef) async throws {
    await pause(latency / 2)
    let current = try currentSettings(project)
    try requireOnline(project.environmentId, doing: "save these settings")
    guard draft.revision == current.revision else {
      throw FixtureFailure("These settings changed on \(model?.machine(project.environmentId)?.label ?? "the machine") while you were editing. Close and reopen them to see the latest.")
    }
    var saved = draft
    saved.title = draft.title.trimmingCharacters(in: .whitespacesAndNewlines)
    guard !saved.title.isEmpty else { throw FixtureFailure("A project needs a name.") }
    if let pick = saved.pickedCoordinatorSelection {
      saved.coordinatorModel = saved.selectedChoice?.name ?? pick.model
      saved.savedCoordinatorSelection = pick
      saved.pickedCoordinatorSelection = nil
    }
    saved.revision += 1
    let icon = saved.icon
    saved.icon = nil
    projectSettings[project] = saved
    guard let model else { return }
    if model.aide?.ref == project {
      if let icon { model.aide?.icon = icon }
      model.aide?.title = saved.title
      model.aide?.paused = saved.paused
      model.aide?.archived = saved.archived
    } else if let index = model.projects.firstIndex(where: { $0.ref == project }) {
      if let icon { model.projects[index].icon = icon }
      model.projects[index].title = saved.title
      model.projects[index].paused = saved.paused
      model.projects[index].archived = saved.archived
    }
    for target in [ChatTarget.project(project), .aide(project)] { openSessions[target]?.title = saved.title }
    recompute()
  }

  public func loadMachineSettings(_ machineId: String) async throws -> MachineSettings {
    await pause(latency / 2)
    try requireOnline(machineId, doing: "read its settings")
    return machineSettings[machineId] ?? MachineSettings(defaultRuntimeMode: .autoAcceptEdits, defaultModel: nil)
  }

  public func saveMachineSettings(_ settings: MachineSettings, for machineId: String) async throws {
    await pause(latency / 2)
    try requireOnline(machineId, doing: "save its settings")
    machineSettings[machineId] = settings
  }

  /// Sample machines write concise replies; a project's own choice is kept here.
  public func setReplyStyle(_ style: ReplyStyle, for project: ProjectRef) async throws {
    await pause(latency / 2)
    try requireOnline(project.environmentId, doing: "change how agents reply")
    guard let model else { return }
    var styles = model.replyStyles[project.environmentId] ?? MachineReplyStyles(machine: .concise, canChange: true)
    styles.projects[project.projectId] = style
    model.replyStyles[project.environmentId] = styles
  }

  // MARK: State

  private func teamRulesNotice(for target: ChatTarget, machine: MachineSummary?) -> ChatTeamRulesNotice? {
    guard scenario == .teamRules, case let .thread(ref) = target else { return nil }
    return ChatTeamRulesNotice.make(rules: machine?.teamRules, carried: nil, mode: threadModes[ref] ?? .fullAccess, thread: ref)
  }

  private func recompute() {
    guard let model else { return }
    let online = Dictionary(model.machines.map { ($0.id, $0.status.isOnline) }, uniquingKeysWith: { a, _ in a })
    // The machine that answers for a thread: where it lives, then where it runs.
    func unknown(_ thread: ThreadSummary) -> ThreadPlacement.Unknown? {
      let owner = thread.ref.environmentId
      guard let machine = online[owner] == true ? runsOn[thread.ref] : owner, online[machine] != true else { return nil }
      return .init(machine: MachineNickname.shortName(model.machine(machine)?.label ?? thread.machineLabel), lastSeenAt: lastSeen[machine])
    }
    for key in model.threadsByProject.keys {
      guard var list = model.threadsByProject[key] else { continue }
      for i in list.indices {
        list[i].machineOnline = online[list[i].ref.environmentId] ?? false
        list[i].placement.unknown = unknown(list[i])
      }
      list.sort { $0.updatedAt > $1.updatedAt }
      model.threadsByProject[key] = list
    }
    func refreshed(_ project: ProjectSummary) -> ProjectSummary {
      var p = project
      let threads = model.threadsByProject[p.ref] ?? []
      p.workingCount = threads.filter { $0.activity == .working && !$0.isResolved }.count
      p.hasUnread = threads.contains { $0.isUnread }
      p.machineOnline = online[p.ref.environmentId] ?? false
      p.machineLabel = model.machine(p.ref.environmentId)?.label ?? p.machineLabel
      for i in p.members.indices {
        let id = p.members[i].ref.environmentId
        p.members[i].machineOnline = online[id] ?? false
        p.members[i].lastSeenAt = lastSeen[id]
      }
      return p
    }
    model.projects = model.projects.map(refreshed).sorted {
      if $0.isPinned != $1.isPinned { return $0.isPinned }
      return $0.title.localizedCaseInsensitiveCompare($1.title) == .orderedAscending
    }
    if let aide = model.aide { model.aide = refreshed(aide) }
    model.aideSeats = model.aideSeats.map(refreshed)
    for machine in model.machines {
      var styles = model.replyStyles[machine.id] ?? MachineReplyStyles(machine: .concise, canChange: false)
      styles.canChange = machine.status.isOnline
      styles.readOnlyReason = machine.status.isOnline ? nil : MachineReplyStyles.offlineReason
      model.replyStyles[machine.id] = styles
    }
    // A merged row lists the same threads under each of its members.
    var seen = Set<ThreadRef>()
    let all = model.threadsByProject.values.flatMap { $0 }.filter { seen.insert($0.ref).inserted }
    model.recentThreads = Array(all.sorted {
      if $0.isPinned != $1.isPinned { return $0.isPinned }
      return $0.updatedAt > $1.updatedAt
    }.prefix(10))
    for target in openSessions.keys { refresh(target) }
  }

  private func refresh(_ target: ChatTarget) {
    guard let session = openSessions[target], let model else { return }
    let rows = transcripts[target] ?? []
    let machine = model.machine(target.environmentId)
    let online = machine?.status.isOnline ?? false
    session.rows = rows
    let blank = scenario == .offlineRecovery || (scenario == .approval && machine?.deviceApprovalCode != nil)
    session.isLoaded = !blank
    if blank { session.rows = [] }
    session.isRunning = running.contains(target)
    session.queuedCount = queued[target] ?? 0
    session.plan = Self.plan(in: rows, running: running.contains(target))
    session.machineLabel = machine?.label ?? ""
    session.machineOnline = online
    session.machineLastSeenAt = lastSeen[target.environmentId]
    session.isStale = !online
    session.sendBlockedReason = online ? nil : "\(machine?.label ?? "This machine") is offline. You can send again when it reconnects."
    if case let .thread(ref) = target, continuedThreads[ref] != nil { session.sendBlockedReason = LiveEngine.handedOffReason }
    session.teamRulesNotice = teamRulesNotice(for: target, machine: machine)
    switch target {
    case let .aide(ref), let .project(ref):
      session.canEditCoordinatorModel = online
      session.coordinatorModel = (try? currentSettings(ref))?.coordinatorModel
      if let project = model.project(ref) { session.title = project.title }
      session.subtitle = "Coordinator · \(machine.map { MachineNickname.shortName($0.label) } ?? "machine")"
    case let .thread(ref):
      if let thread = model.thread(ref) {
        session.title = thread.title
        session.projectTitle = thread.projectTitle
        session.subtitle = ChatSession.threadSubtitle(
          thread.projectTitle ?? "Thread",
          machine: machine.map { MachineNickname.shortName($0.label) } ?? "",
          isPersonal: thread.projectRef.flatMap { model.project($0) }?.kind == .personal
        )
      }
    }
  }

  private func finishReconnect(_ machineId: String) {
    guard let model, let index = model.machines.firstIndex(where: { $0.id == machineId }) else { return }
    guard !model.machines[index].isDisconnected else { return }
    model.machines[index].status = unreachable.contains(machineId) ? .offline : .connected
    recompute()
  }

  /// Drops the blip scenario's machine mid-session, then brings it back.
  private func runBlip() {
    let machine: String
    switch scenario {
    case .m4Blip: machine = FixtureFleet.m4
    case .minisBlip: machine = FixtureFleet.minis
    default: return
    }
    let step = faultStep
    Task { [weak self] in
      try? await Task.sleep(for: step)
      self?.setReachable(machine, false)
      try? await Task.sleep(for: step)
      self?.setReachable(machine, true)
    }
  }

  private func setReachable(_ machineId: String, _ reachable: Bool) {
    guard let model, let index = model.machines.firstIndex(where: { $0.id == machineId }) else { return }
    if reachable {
      unreachable.remove(machineId)
      model.machines[index].status = model.machines[index].isDisconnected ? .offline : .connected
    } else {
      unreachable.insert(machineId)
      lastSeen[machineId] = Date()
      model.machines[index].status = .offline
    }
    recompute()
  }

  private func updateThread(_ ref: ThreadRef, _ change: (inout ThreadSummary) -> Void) {
    guard let model else { return }
    for key in model.threadsByProject.keys {
      guard let index = model.threadsByProject[key]?.firstIndex(where: { $0.ref == ref }) else { continue }
      change(&model.threadsByProject[key]![index])
    }
    recompute()
  }

  private func touch(_ target: ChatTarget, preview: String, activity: ThreadActivity) {
    guard case let .thread(ref) = target else { return }
    let line = preview.split(separator: "\n").first.map(String.init) ?? preview
    updateThread(ref) {
      $0.preview = line.replacingOccurrences(of: "*", with: "").replacingOccurrences(of: "`", with: "")
      $0.updatedAt = Date()
      if activity == .working, $0.activity != .working { $0.workStartedAt = Date() }
      if activity == .idle { $0.workStartedAt = nil }
      $0.activity = activity
    }
  }

  private func currentSettings(_ project: ProjectRef) throws -> ProjectSettingsDraft {
    if let saved = projectSettings[project] { return saved }
    guard let summary = model?.project(project) else { throw FixtureFailure("This project is no longer available.") }
    var draft = ProjectSettingsDraft(
      title: summary.title,
      goal: FixtureSample.goal(for: project.projectId),
      instructions: project.projectId == FixtureSample.specweave.projectId ? "Keep pull requests small. Run the full test suite before asking for a merge." : "",
      paused: summary.paused,
      archived: summary.archived,
      coordinatorModel: "Default",
      revision: 1
    )
    draft.coordinatorChoices = FixtureSample.modelChoices
    if scenario.isFleet, let choice = draft.coordinatorChoices.first {
      draft.coordinatorModel = choice.name
      draft.savedCoordinatorSelection = choice.selection
    }
    projectSettings[project] = draft
    return draft
  }

  private func requireOnline(_ machineId: String, doing action: String) throws {
    let machine = model?.machine(machineId)
    guard machine?.status.isOnline == true else {
      throw FixtureFailure("\(machine?.label ?? "That machine") is offline. Connect it to \(action).")
    }
  }

  // MARK: Replies

  private func startReply(_ text: String, in target: ChatTarget) {
    let id = nextId("a")
    transcripts[target, default: []].append(TranscriptRow(id: id, kind: .assistant(markdown: "", streaming: true)))
    refresh(target)
    replies[target] = Task { [weak self] in
      await self?.stream(text, rowId: id, in: target)
    }
  }

  private func stream(_ text: String, rowId: String, in target: ChatTarget) async {
    guard await pause(streamDelay * 8) else { return }
    let chunks = Self.chunks(of: text)
    var shown = ""
    for chunk in chunks {
      shown += chunk
      setAssistant(rowId, in: target, markdown: shown, streaming: true)
      guard await pause(streamDelay) else { return }
    }
    setAssistant(rowId, in: target, markdown: text, streaming: false)
    replies[target] = nil
    if let waiting = queued[target], waiting > 0 {
      queued[target] = waiting - 1
      startQueuedMessage(in: target)
      startReply(Self.reply(for: target), in: target)
    } else {
      running.remove(target)
      touch(target, preview: text, activity: .idle)
      refresh(target)
    }
  }

  /// A run that only thinks and calls tools, for `streamingWork`.
  private func work(in target: ChatTarget) async {
    guard !Task.isCancelled else { return }
    let busy = model?.recentThreads.first?.ref
    for step in 1...40 {
      let id = nextId("r")
      transcripts[target, default: []].append(TranscriptRow(id: id, kind: .reasoning(text: "", streaming: true, seconds: nil)))
      var text = ""
      for word in 1...40 {
        text += "thought \(step).\(word) "
        guard let index = transcripts[target]?.firstIndex(where: { $0.id == id }) else { return }
        transcripts[target]?[index].kind = .reasoning(text: text, streaming: true, seconds: nil)
        if let busy { updateThread(busy) { $0.updatedAt = Date() } }
        refresh(target)
        guard await pause(streamDelay) else { return }
      }
      if let index = transcripts[target]?.firstIndex(where: { $0.id == id }) {
        transcripts[target]?[index].kind = .reasoning(text: text, streaming: false, seconds: 2)
      }
      let tool = row("t", .tool(title: "Running step \(step)", detail: nil, symbol: "terminal", status: .running))
      transcripts[target, default: []].append(tool)
      refresh(target)
      guard await pause(streamDelay * 10) else { return }
      if let index = transcripts[target]?.firstIndex(where: { $0.id == tool.id }) {
        transcripts[target]?[index].kind = .tool(title: "Ran step \(step)", detail: nil, symbol: "terminal", status: .completed)
      }
      refresh(target)
    }
    replies[target] = nil
    running.remove(target)
    refresh(target)
  }

  /// The oldest queued message's run starts.
  private func startQueuedMessage(in target: ChatTarget) {
    guard let index = transcripts[target]?.firstIndex(where: {
      if case let .user(_, state, _) = $0.kind { state == .queued || state == .held } else { false }
    }), case let .user(text, _, attachments)? = transcripts[target]?[index].kind else { return }
    transcripts[target]?[index].kind = .user(text: text, state: .sent, attachments: attachments)
  }

  private func setAssistant(_ id: String, in target: ChatTarget, markdown: String, streaming: Bool) {
    guard let index = transcripts[target]?.firstIndex(where: { $0.id == id }) else { return }
    transcripts[target]?[index].kind = .assistant(markdown: markdown, streaming: streaming)
    refresh(target)
  }

  private func advancePlan(in target: ChatTarget) {
    guard var rows = transcripts[target], let index = rows.lastIndex(where: { if case .plan = $0.kind { true } else { false } }),
          case var .plan(steps) = rows[index].kind else { return }
    if let i = steps.firstIndex(where: { $0.status == .running }) {
      steps[i].status = .completed
      if i + 1 < steps.count { steps[i + 1].status = .running }
    }
    rows[index].kind = .plan(steps: steps)
    transcripts[target] = rows
    if case let .thread(ref) = target {
      let done = steps.filter { $0.status == .completed }.count
      updateThread(ref) { $0.planProgress = PlanProgress(completed: done, total: steps.count) }
    }
  }

  /// Returns false when the task was cancelled.
  @discardableResult
  private func pause(_ duration: Duration) async -> Bool {
    if duration > .zero { try? await Task.sleep(for: duration) } else { await Task.yield() }
    return !Task.isCancelled
  }

  private func nextId(_ prefix: String) -> String {
    counter += 1
    return "\(prefix)-\(counter)"
  }

  private func row(_ prefix: String, _ kind: TranscriptRow.Kind) -> TranscriptRow {
    TranscriptRow(id: nextId(prefix), kind: kind)
  }

  // MARK: Transcripts

  private func initialTranscript(for target: ChatTarget) -> [TranscriptRow] {
    if scenario == .checkOutput { return Self.checkOutputRows.map { row("check-output", $0) } }
    if scenario == .readability { return Self.readabilityRows.map { row("readability", $0) } }
    if scenario == .artifacts { return FixtureArtifacts.rows.map { row("artifacts", $0) } }
    switch target {
    case .aide:
      let rows = scenario.isOnePercy ? FixtureOnePercy.transcript : scenario == .long ? FixtureSample.longAideTranscript : FixtureSample.aideTranscript
      return rows.map { row("a", $0) }
    case let .project(ref):
      if scenario.isFleet, ProcessInfo.processInfo.arguments.contains("-SWCCoordinatorLimit") {
        return [row("limit", .error(message: "Subscription usage limit reached.", isUsageLimit: true, resetAt: "2026-11-28T13:59:59.000Z"))]
      }
      let title = model?.project(ref)?.title ?? "this project"
      let threads = model?.threads(in: ref) ?? []
      let working = threads.filter { $0.activity == .working }.count
      let needs = threads.filter { $0.activity == .needsYou }.count
      var summary = "Here's where **\(title)** stands: \(working) working, \(needsYouLabel(needs)), \(threads.count - working - needs) idle."
      if let first = threads.first(where: { $0.activity == .needsYou }) {
        summary += "\n\n*\(first.title)* needs an answer before it can continue."
      }
      return [row("u", .user(text: "What's the status?")), row("a", .assistant(markdown: summary, streaming: false))]
    case let .thread(ref):
      if ref.threadId == "t-release" { return FixtureSample.releaseTranscript.map { row("r", $0) } }
      if ref.threadId == "t-aide-research" { return FixtureSample.aideResearchTranscript.map { row("ar", $0) } }
      guard let thread = model?.thread(ref) else {
        return [row("n", .notice(text: "No messages yet."))]
      }
      var rows: [TranscriptRow] = [row("u", .user(text: thread.title))]
      if let progress = thread.planProgress {
        rows.append(row("p", .plan(steps: FixtureSample.steps(progress))))
      }
      switch thread.activity {
      case .working:
        rows.append(row("t", .tool(title: "Read the open increment", detail: ".specweave/increments/spec.md", symbol: "doc.text", status: .completed)))
        rows.append(row("t", .tool(title: thread.preview ?? "Working", detail: nil, symbol: "terminal", status: .running)))
        running.insert(target)
      case .failed:
        rows.append(row("t", .tool(title: "Ran npm test", detail: "3 files failed · exit code 1", symbol: "terminal", status: .failed)))
        rows.append(row("e", .error(message: thread.preview ?? "The run failed.")))
      case .needsYou:
        rows.append(row("q", .approval(requestId: "req-\(ref.threadId)", prompt: "git push origin HEAD", resolved: false, kind: "command", options: [ApprovalChoice(decision: .approve, label: "Approve"), ApprovalChoice(decision: .deny, label: "Deny")])))
      case .idle:
        rows.append(row("a", .assistant(markdown: thread.preview ?? "Done.", streaming: false)))
      }
      return rows
    }
  }

  private static func reply(for target: ChatTarget) -> String {
    switch target {
    case .aide:
      "Sure. I'll take care of that and let you know here when it's done."
    case .project:
      "On it. I'll start a thread for this and report back once it has a plan.\n\n- Read the open increment\n- Split the work into tasks\n- Start the first task"
    case .thread:
      "Got it. I'll fold that into the current work.\n\nNext I'll run the checks again and post the results here."
    }
  }

  private static func chunks(of text: String) -> [String] {
    var words: [String] = []
    var current = ""
    for character in text {
      current.append(character)
      if character == " " || character == "\n" {
        words.append(current)
        current = ""
      }
    }
    if !current.isEmpty { words.append(current) }
    return stride(from: 0, to: words.count, by: 2).map { words[$0..<min($0 + 2, words.count)].joined() }
  }

  private static func plan(in rows: [TranscriptRow], running: Bool) -> PlanProgress? {
    for row in rows.reversed() {
      if case let .plan(steps) = row.kind, !steps.isEmpty {
        let done = steps.filter { $0.status == .completed }.count
        return done < steps.count || running ? PlanProgress(completed: done, total: steps.count) : nil
      }
    }
    return nil
  }

  private static func finished(_ row: TranscriptRow) -> TranscriptRow {
    var row = row
    switch row.kind {
    case let .assistant(markdown, true): row.kind = .assistant(markdown: markdown, streaming: false)
    case let .reasoning(text, true, seconds): row.kind = .reasoning(text: text, streaming: false, seconds: seconds)
    case let .tool(title, detail, symbol, .running): row.kind = .tool(title: title, detail: detail, symbol: symbol, status: .failed)
    default: break
    }
    return row
  }

  /// Stop holds the queue: queued messages wait until it is resumed.
  private static func held(_ row: TranscriptRow) -> TranscriptRow {
    var row = row
    if case let .user(text, .queued, attachments) = row.kind { row.kind = .user(text: text, state: .held, attachments: attachments) }
    return row
  }

  private static func isRunningTool(_ row: TranscriptRow) -> Bool {
    if case .tool(_, _, _, .running) = row.kind { return true }
    return false
  }

  private static func requestId(of row: TranscriptRow) -> String? {
    switch row.kind {
    case let .approval(id, _, _, _, _), let .question(id, _, _): id
    default: nil
    }
  }

  static func label(forHost host: String?) -> String {
    guard let host, !host.isEmpty else { return "New machine" }
    if host.allSatisfy({ $0.isNumber || $0 == "." || $0 == ":" }) { return "Machine at \(host)" }
    let name = (host.split(separator: ".").first.map(String.init) ?? host).replacingOccurrences(of: "-", with: " ")
    return name.prefix(1).uppercased() + name.dropFirst()
  }
}

private struct FixtureFailure: LocalizedError {
  let message: String
  init(_ message: String) { self.message = message }
  var errorDescription: String? { message }
}

// MARK: - Sample data

private enum FixtureSample {
  /// Opus's options as a machine lists them.
  static let claudeOptions: [ProviderOptionDescriptor] = [
    ProviderOptionDescriptor(id: "contextWindow", label: "Context window", kind: .select([
      .init(id: "200k", label: "200K"), .init(id: "1m", label: "1M", isDefault: true),
    ])),
    ProviderOptionDescriptor(id: "effort", label: "Reasoning", kind: .select([
      .init(id: "low", label: "Low"), .init(id: "medium", label: "Medium"), .init(id: "high", label: "High", isDefault: true),
      .init(id: "xhigh", label: "Extra High"), .init(id: "max", label: "Max"),
    ])),
    ProviderOptionDescriptor(id: "ultracode", label: "Ultracode", description: "Multi-agent workflows on every task, at any effort", kind: .boolean),
    ProviderOptionDescriptor(id: "thinking", label: "Thinking", kind: .boolean, currentValue: .bool(true)),
    ProviderOptionDescriptor(id: "fastMode", label: "Fast Mode", kind: .boolean),
  ]

  /// The models a fixture thread can switch to: a machine with many
  /// providers, several of them serving the same model. Only Claude Code's
  /// models take options.
  static let modelChoices: [ModelChoice] = {
    func models(_ instanceId: String, _ provider: String, _ brand: String?, _ list: [(String, String)], descriptors: [ProviderOptionDescriptor] = []) -> [ModelChoice] {
      list.map { ModelChoice(instanceId: instanceId, provider: provider, brand: brand, slug: $0.0, name: $0.1, descriptors: descriptors) }
    }
    return models("claudeAgent", "Claude Code", "claude", [("claude-fable-5-2", "Fable 5.2"), ("claude-opus-5-5", "Opus 5.5"), ("claude-sonnet-5-5", "Sonnet 5.5"), ("claude-haiku-5-5", "Haiku 5.5")], descriptors: claudeOptions)
      + models("codex", "Codex", "openai", [("gpt-5.5", "GPT-5.5"), ("gpt-6.2-sol", "GPT-6.2 Sol"), ("gpt-6-astra", "GPT-6 Astra"), ("gpt-6-luna", "GPT-6 Luna")])
      + models("muse", "Muse Code", "meta", [("muse-wonder-full-1.0", "Wonder Full 1.0"), ("muse-wonder-1.0", "Wonder 1.0")])
      + models("cursor", "Cursor", "cursor", [("claude-opus-5-5", "Claude Opus 5.5"), ("claude-fable-5-2", "Claude Fable 5.2"), ("gemini-4-carbon", "Gemini 4 Carbon"), ("gpt-6.2-sol", "GPT-6.2 Sol"), ("grok-4.7", "Grok 4.7")])
      + models("grok", "Grok", "grok", [("grok-4.7", "Grok 4.7"), ("grok-4.7-fast", "Grok 4.7 Fast")])
      + models("acpRegistry_copilot", "Copilot Enterprise", "copilot", [("claude-opus-5-5", "Claude Opus 5.5"), ("claude-opus-5", "Claude Opus 5"), ("claude-sonnet-5-5", "Claude Sonnet 5.5"), ("gemini-4-neon", "Gemini 4 Neon"), ("gemini-4-carbon", "Gemini 4 Carbon"), ("gpt-6.2-sol", "GPT-6.2 Sol"), ("gpt-6-mini", "GPT-6 mini")])
      + models("acpRegistry_copilot_personal", "Copilot personal", "copilot", [("claude-sonnet-5-5", "Claude Sonnet 5.5"), ("gpt-6.1-sol", "GPT-6.1 Sol"), ("gpt-6-mini", "GPT-6 mini")])
      + models("acpRegistry_deepseek", "DeepSeek Harness (Experimental)", "deepseek", [("deepseek-v4", "DeepSeek V4"), ("deepseek-r2", "DeepSeek R2")])
      + models("devin", "Devin", nil, [("devin-claude-opus-5-5", "Claude Opus 5.5"), ("devin-gpt-6.2-sol", "GPT-6.2 Sol")])
      + models("gemini", "Gemini CLI (Vertex AI)", "gemini", [("gemini-4-carbon", "Gemini 4 Carbon"), ("gemini-4-neon", "Gemini 4 Neon"), ("gemini-4-flash", "Gemini 4 Flash")])
      + models("opencode", "OpenCode Go", "opencode", [("kimi-k3", "Kimi K3"), ("qwen-4-coder", "Qwen 4 Coder")])
  }()

  static let studio = "env-studio-mac"
  static let buildBox = "env-build-box"
  static let travel = "env-travel-laptop"

  static let specweave = ProjectRef(environmentId: studio, projectId: "specweave")

  static func waitingDevices(now: Date) -> [WaitingDevice] {
    [
      WaitingDevice(id: "request-tablet", label: "Spare iPad", shortId: "K3PX", expiresAt: now.addingTimeInterval(240)),
      WaitingDevice(id: "request-laptop", label: "Work laptop", shortId: "9TQM", expiresAt: now.addingTimeInterval(180)),
    ]
  }

  static let connectUser = ConnectUser(id: "user_fixture", displayName: "Anton", email: "anton@example.com")

  static func phones(now: Date) -> [ConnectPhone] {
    [
      ConnectPhone(id: "phone-this", label: "Anton's iPhone", model: "iPhone 17 Pro", appVersion: "0.2.0", lastSeen: now, isThisPhone: true),
      ConnectPhone(id: "phone-old", label: "Old iPhone", model: "iPhone 13 mini", appVersion: "0.1.1", lastSeen: now.addingTimeInterval(-9 * 86_400)),
      ConnectPhone(id: "phone-work", label: "Work iPhone", model: "iPhone 16", appVersion: "0.2.0", lastSeen: now.addingTimeInterval(-2 * 3600)),
    ]
  }

  static let devices: [String: MachineDevices] = [
    studio: MachineDevices(support: .available, sessions: [
      DeviceSessionSummary(environmentId: studio, hostId: "local", deviceId: "439CE36F-1D2B-4F0A-9C77-2B1E5A0D6C11", isAndroid: false, name: "iPhone 17 Pro", detail: "iOS 26.0 · Office Mac", threadIds: ["t-release"]),
      DeviceSessionSummary(environmentId: studio, hostId: "local", deviceId: "emulator-5554", isAndroid: true, name: "Pixel 9", detail: "Android 16 · Office Mac", threadIds: ["t-release", "t-ledger"]),
    ]),
    buildBox: MachineDevices(support: .unavailable(MachineDevices.disabledMessage)),
  ]
  static let verified = ProjectRef(environmentId: studio, projectId: "verified-skill")
  static let recipes = ProjectRef(environmentId: buildBox, projectId: "recipe-app")
  static let docs = ProjectRef(environmentId: travel, projectId: "docs-site")

  static let machines: [MachineSummary] = [
    MachineSummary(id: studio, label: "Office Mac", status: .connected, platform: "macOS · arm64", serverVersion: "0.42.1", address: "https://studio-mac.local:3773", tokenDaysLeft: 24),
    MachineSummary(id: buildBox, label: "Build box", status: .connected, platform: "Linux · x64", serverVersion: "0.42.1", address: "https://build-box.local:3773", tokenDaysLeft: 3),
    MachineSummary(id: travel, label: "Travel laptop", status: .offline, platform: "macOS · arm64", serverVersion: "0.41.0", address: "http://192.168.1.24:3773", tokenDaysLeft: 12),
  ]

  static let aide = ProjectSummary(
    ref: ProjectRef(environmentId: studio, projectId: "aide"),
    title: "Persi",
    icon: .symbol(name: "concierge-bell", color: "violet"),
    kind: .personal,
    machineLabel: "Office Mac",
    machineOnline: true
  )

  /// The build box's assistant, not linked to the Office Mac's, so the phone lists both.
  static let buildBoxAide = ProjectSummary(
    ref: ProjectRef(environmentId: buildBox, projectId: "aide"),
    title: "Persi",
    icon: .symbol(name: "concierge-bell", color: "violet"),
    kind: .personal,
    machineLabel: "Build box",
    machineOnline: true
  )

  static let projects: [ProjectSummary] = [
    ProjectSummary(ref: specweave, title: "SpecWeave", icon: .symbol(name: "dna", color: "amber"), machineLabel: "Office Mac", machineOnline: true, isPinned: true),
    // Linked across three machines, so rows show more than one.
    ProjectSummary(ref: verified, title: "Verified Skill", icon: .symbol(name: "shield-check", color: "green"), machineLabel: "Office Mac", machineOnline: true, isPinned: true, members: [
      ProjectMember(ref: verified, machineLabel: "Office Mac", machineOnline: true, isCoordinator: true),
      ProjectMember(ref: ProjectRef(environmentId: buildBox, projectId: "verified-skill"), machineLabel: "Build box", machineOnline: true),
      ProjectMember(ref: ProjectRef(environmentId: travel, projectId: "verified-skill"), machineLabel: "Travel laptop", machineOnline: false),
    ]),
    ProjectSummary(ref: recipes, title: "Recipe app", icon: .symbol(name: "utensils", color: "orange"), machineLabel: "Build box", machineOnline: true),
    ProjectSummary(ref: docs, title: "Docs site", icon: .symbol(name: "book-open", color: "blue"), machineLabel: "Travel laptop", machineOnline: false),
  ]

  static func threads(now: Date) -> [ThreadSummary] {
    func ago(_ minutes: Double) -> Date { now.addingTimeInterval(-minutes * 60) }
    func thread(_ id: String, _ project: ProjectRef, _ projectTitle: String, _ machine: String, _ title: String, _ activity: ThreadActivity, _ preview: String, updated: Double, started: Double? = nil, pinned: Bool = false, resolved: Bool = false, unread: Bool = false, plan: (Int, Int)? = nil) -> ThreadSummary {
      var summary = ThreadSummary(
        ref: ThreadRef(environmentId: project.environmentId, threadId: id),
        projectRef: project,
        projectTitle: projectTitle,
        title: title,
        activity: activity,
        preview: preview,
        updatedAt: ago(updated),
        workStartedAt: started.map(ago),
        isPinned: pinned,
        isResolved: resolved,
        isUnread: unread,
        machineLabel: machine,
        machineOnline: project.environmentId != travel,
        planProgress: plan.map { PlanProgress(completed: $0.0, total: $0.1) },
        identity: id == "t-handoff" ? ThreadIdentity(provider: "Codex", model: "GPT-6.1 Sol", providerBrand: "openai", modelBrand: "openai")
          : id == "t-ledger" ? ThreadIdentity(provider: "GitHub Copilot", model: "Opus 5.5", providerBrand: "copilot", modelBrand: "claude")
          : ThreadIdentity(provider: "Claude Code", model: "Opus 5.5", providerBrand: "claude", modelBrand: "claude")
      )
      summary.isDone = activity == .idle
      summary.runtimeMode = .fullAccess
      if id != "t-handoff", id != "t-ledger" {
        summary.traits = ModelTraits(
          selection: ModelSelection(instanceId: "claudeAgent", model: "claude-opus-5-5", options: [ModelOption(id: "effort", value: .string("high"))]),
          descriptors: FixtureSample.claudeOptions
        )
        summary.modelChoices = FixtureSample.modelChoices
        summary.modelSelection = summary.traits?.selection
      }
      // Handed to the build box, so the project's threads span two machines.
      if id == "t-flaky" { summary.placement.runsOn = "Build box" }
      return summary
    }
    return [
      thread("t-release", specweave, "SpecWeave", "Office Mac", "Release 3.1 checklist", .needsYou, "Wants to run npm publish --tag next", updated: 1, started: 9, unread: true, plan: (3, 5)),
      thread("t-handoff", specweave, "SpecWeave", "Office Mac", "Write handoff docs for cross-tool pickup", .working, "Editing docs/handoff.md", updated: 0.5, started: 2, plan: (2, 5)),
      thread("t-ledger", specweave, "SpecWeave", "Office Mac", "Fix ledger merge conflicts", .working, "Running the ledger tests", updated: 3, started: 14, plan: (3, 4)),
      thread("t-flaky", specweave, "SpecWeave", "Office Mac", "Investigate flaky end-to-end run", .failed, "npm test exited with code 1 in 3 files", updated: 40),
      thread("t-verify-gate", specweave, "SpecWeave", "Office Mac", "Add verify gate to CI", .idle, "PR #42 open; waiting for checks", updated: 120, pinned: true),
      thread("t-changelog", specweave, "SpecWeave", "Office Mac", "Draft changelog for 3.0.24", .idle, "Changelog merged in #39", updated: 1440, resolved: true),
      thread("t-ranking", verified, "Verified Skill", "Office Mac", "Improve skill search ranking", .working, "Comparing ranking results", updated: 2, started: 6, plan: (1, 3)),
      thread("t-dedupe", verified, "Verified Skill", "Office Mac", "Deduplicate skill imports", .idle, "Tests pass; ready to merge", updated: 25, unread: true),
      thread("t-crawler", verified, "Verified Skill", "Office Mac", "Crawler retry backoff", .idle, "Shipped in 1.4.2", updated: 4320, resolved: true),
      thread("t-offline", recipes, "Recipe app", "Build box", "Offline mode for saved recipes", .working, "Writing the sync queue", updated: 4, started: 48, plan: (4, 6)),
      thread("t-onboarding", recipes, "Recipe app", "Build box", "Polish onboarding screens", .idle, "Screenshots attached for review", updated: 300),
      thread("t-images", recipes, "Recipe app", "Build box", "Shrink the image cache", .idle, "Cache now capped at 200 MB", updated: 1500),
      thread("t-search-index", docs, "Docs site", "Travel laptop", "Rebuild the search index", .idle, "Index rebuilt; 1,284 pages", updated: 2880),
      thread("t-links", docs, "Docs site", "Travel laptop", "Fix broken links after the move", .idle, "12 links fixed; 3 need a decision", updated: 5760),
      // Persi's own thread: a long research prompt and a reply with a table.
      thread("t-aide-research", aide.ref, "Persi", "Office Mac", "Rail pass research", .idle, "Compared five rail passes", updated: 15),
    ]
  }

  static func goal(for projectId: String) -> String {
    switch projectId {
    case "specweave": "Plan work in a spec, let any tool do it, and keep the record in git. Ship small releases often and keep the docs current."
    case "verified-skill": "Make it easy to find skills that are safe to install, and show why each one can be trusted."
    case "recipe-app": "A recipe app that works offline and makes weekly meal planning quick."
    case "docs-site": "Clear, searchable docs for every release."
    case "aide": "Help with anything across my machines, and start work in the right project."
    default: ""
    }
  }

  static func steps(_ progress: PlanProgress) -> [TodoStep] {
    let names = ["Read the open increment", "Write the failing test", "Make the change", "Run the full test suite", "Update the docs", "Open a pull request"]
    return (0..<progress.total).map { i in
      let status: TodoStep.Status = i < progress.completed ? .completed : (i == progress.completed ? .running : .pending)
      return TodoStep(id: "s\(i)", text: names[i % names.count], status: status)
    }
  }

  static let aideTranscript: [TranscriptRow.Kind] = [
    .user(text: "Good morning. What needs me today?"),
    .assistant(markdown: """
      Good morning. Here's where things stand across your machines.

      **Needs you**
      - *Release 3.1 checklist* in SpecWeave wants approval to publish to npm.

      **Working**
      - *Write handoff docs for cross-tool pickup* (2 of 5 tasks)
      - *Fix ledger merge conflicts* (3 of 4 tasks)
      - *Offline mode for saved recipes* on Build box

      **Heads up**
      - The pairing for Build box expires in 3 days.
      - Travel laptop has been offline since yesterday.
      """, streaming: false),
    .user(text: "Remind me to check the release after lunch."),
    .assistant(markdown: "Done. I'll bring it up at 1:00 PM.", streaming: false),
  ]

  /// Sixty check-ins, oldest first: the oldest message is "Start of history"
  /// and every tenth reply links to the release notes.
  static let longAideTranscript: [TranscriptRow.Kind] = {
    var rows: [TranscriptRow.Kind] = [.user(text: "Start of history"), .assistant(markdown: "Noted. This is where our chat begins.", streaming: false)]
    for day in 1...60 {
      rows.append(.user(text: "Check-in \(day): anything new?"))
      var reply = "Check-in \(day): two threads moved forward and nothing needs you."
      if day % 10 == 0 {
        reply += "\n\nThe [release notes](https://spec-weave.com/docs/whats-new) list what shipped this week."
      }
      rows.append(.assistant(markdown: reply, streaming: false))
    }
    // A long report from another machine, collapsed behind Show more.
    rows.append(.user(text: "What did ministorm report?"))
    var report = "## Ministorm report\n\n"
    for section in 1...24 {
      report += "### Step \(section)\n\nRoot `/home/dev/projects/fleet` on branch `feature/handoff`, HEAD `73b0efcc9a873ff24ad2490b5dfe20810d8929f3`. "
      report += "Nested package `console-ui` verified with `npm run i18n-audit && vitest run`.\n\n- Checkpoint marker M4-CONTEXT-\(section)\n- No installs, builds or writes\n\n"
    }
    rows.append(.assistant(markdown: report, streaming: false))
    return rows
  }()

  /// The shape that hung build 38 on an iPhone Duo: a long prompt that
  /// collapses, a fold of searches, and a reply with a heading and a table.
  static let aideResearchTranscript: [TranscriptRow.Kind] = [
    .user(text: "Research rail passes for a three-week trip through Europe this spring. Use the operators' own sites and recent traveller reports, and keep the answer in this thread, and don't mention it anywhere else. " + String(repeating: "Compare what each pass covers, how seat reservations work on high-speed lines, which countries charge extra, how the mobile pass behaves offline, and when point-to-point tickets are cheaper for the route Lisbon, Madrid, Barcelona, Lyon, Geneva, Milan, Venice, Vienna, Prague and Berlin. ", count: 4)),
    .tool(title: "Searched the web", detail: "Eurail Global Pass coverage 2027", symbol: "magnifyingglass", status: .completed),
    .tool(title: "Searched the web", detail: "high-speed seat reservation fees Spain France Italy", symbol: "magnifyingglass", status: .completed),
    .tool(title: "Searched the web", detail: "Rail Europe mobile pass offline", symbol: "magnifyingglass", status: .completed),
    .tool(title: "Searched the web", detail: "point-to-point vs pass three weeks", symbol: "magnifyingglass", status: .completed),
    .tool(title: "Read eurail.com/en/eurail-passes", detail: nil, symbol: "doc.text", status: .completed),
    .assistant(markdown: """
      **Not a booking.** This is a general guide from the operators' sites and recent traveller reports. Prices change weekly, so check them before you buy.

      ## Passes and how far they go

      | Pass | What it covers | Typical price |
      | --- | --- | --- |
      | Global Pass, 15 days in 2 months | Trains in 33 countries, most ferries between Italy and Greece, discounts on some buses and boats | About €520 second class, more for first class and for travellers over 27 |
      | Global Pass, 22 days continuous | Unlimited travel every day for three weeks, good when you move almost every day | About €600 second class |
      | One Country Pass, Spain | Up to 8 days in a month on Renfe, reservations extra on AVE trains | About €230 for 4 days |
      | Swiss Travel Pass | Trains, buses, boats and city transport, with half price on most mountain railways | About CHF 390 for 8 days |
      | Point-to-point tickets | Each journey bought on its own, cheapest when booked 60 to 90 days ahead | €25 to €120 per leg |

      ### Reservations

      High-speed trains in Spain, France and Italy need a seat reservation on top of the pass. Budget **€10 to €35 per train**, and book TGV seats early because pass quotas sell out.

      ### What I'd do

      1. Buy point-to-point tickets for the Spanish and French legs.
      2. Use a 7-day flexi pass from Milan onwards.
      3. Keep the mobile pass synced before each journey, since it needs a connection to activate a day.
      """, streaming: false),
  ]

  static let releaseTranscript: [TranscriptRow.Kind] = [
    .user(text: "Prepare the 3.1 release. Run the full checks, update the changelog and publish to the next tag when everything passes."),
    .reasoning(text: "The release script lives in scripts/release. Run the checks first, then bump the version and build the changelog from merged pull requests.", streaming: false, seconds: 14),
    .plan(steps: [
      TodoStep(id: "r1", text: "Run the full test suite", status: .completed),
      TodoStep(id: "r2", text: "Update CHANGELOG.md", status: .completed),
      TodoStep(id: "r3", text: "Bump the version to 3.1.0", status: .completed),
      TodoStep(id: "r4", text: "Publish to npm with the next tag", status: .running),
      TodoStep(id: "r5", text: "Open the release pull request", status: .pending),
    ]),
    .tool(title: "Ran npm test", detail: "1,482 passed · 0 failed · 41.2s", symbol: "terminal", status: .completed),
    .tool(title: "Edited CHANGELOG.md", detail: "+38 −2", symbol: "pencil", status: .completed),
    .tool(title: "Ran npm version 3.1.0", detail: "--no-git-tag-version", symbol: "terminal", status: .completed),
    .subagent(title: "Checked the docs for old version numbers", child: ThreadRef(environmentId: studio, threadId: "t-changelog")),
    .assistant(markdown: """
      ## Release 3.1 is ready to publish

      All checks passed on Office Mac. Here's what changed since 3.0.24.

      ### Highlights
      - **Verify gate.** `specweave verify` runs the project's build, test and lint commands and blocks completion when one fails.
      - **Cross-tool handoff.** `specweave handoff` writes a short note that any tool can pick up later.
      - **Faster pickup.** Starting a session reads only the open increment, so large projects start in under a second.

      ### Fixes
      1. Ledger merges keep every line from both sides.
      2. Task counters agree when fields share a line.
      3. The docs build no longer breaks on a bare `<digit` in MDX.

      ### Publish step
      This is what runs next:

      ```bash
      npm publish --tag next
      git tag v3.1.0
      git push origin v3.1.0
      ```

      The package is 1.8 MB with 214 files. Nothing from `.env` files or `.specweave/state` is included; I checked the tarball list.

      ### Checks
      | Check | Result | Time |
      | --- | --- | --- |
      | Unit tests | 1,482 passed | 41s |
      | Lint | Clean | 6s |
      | Docs build | Clean | 18s |
      | Package size | 1.8 MB | — |

      ### After publishing
      - Watch the release workflow until it's green.
      - Move the `latest` tag after a day on `next`.
      - Post the changelog link in the project notes.

      Say the word if you'd like a dry run first.
      """, streaming: false),
    .approval(requestId: "req-publish", prompt: "npm publish --tag next", resolved: false, kind: "command", options: [ApprovalChoice(decision: .approve, label: "Approve"), ApprovalChoice(decision: .deny, label: "Deny")]),
  ]
}

private extension FixtureSample {
  /// A new install's first project, as its machine lists it: the Claude Code
  /// and Codex sessions the welcome step imported, resolved, and the one thread
  /// the coordinator started. One title is what a desktop before the import
  /// fix stored, to show how the row reads until that desktop updates.
  static func importedThreads(now: Date) -> [ThreadSummary] {
    func ago(_ minutes: Double) -> Date { now.addingTimeInterval(-minutes * 60) }
    let claude = ThreadIdentity(provider: "Claude Code", model: "Opus 5.5", providerBrand: "claude", modelBrand: "claude")
    let codex = ThreadIdentity(provider: "Codex", model: "GPT-5.5", providerBrand: "openai", modelBrand: "openai")
    func thread(_ id: String, _ title: String, _ identity: ThreadIdentity, updated: Double, resolved: Bool = true) -> ThreadSummary {
      var summary = ThreadSummary(
        ref: ThreadRef(environmentId: studio, threadId: id),
        projectRef: specweave,
        projectTitle: "SpecWeave",
        title: ThreadTitle.shown(title),
        activity: .idle,
        updatedAt: ago(updated),
        isResolved: resolved,
        machineLabel: "Office Mac",
        machineOnline: true,
        identity: identity
      )
      summary.isDone = true
      summary.runtimeMode = .fullAccess
      return summary
    }
    let day = 1440.0
    return [
      thread("i-inventory", "In-progress tasks inventory", claude, updated: 28, resolved: false),
      thread("i-workouts", "Plan this week of workouts", claude, updated: 3 * 60),
      thread("i-readme", "Initialize Git and add a README.", codex, updated: 26 * 60),
      thread("i-login", "/sw-do fix the login page", claude, updated: 2 * day),
      thread("i-prices", "Compare the three pricing tables", codex, updated: 4 * day),
      thread("i-older", "<environment_context>", codex, updated: 9 * day),
      thread("i-invoice", "Why does the invoice total round down?", claude, updated: 16 * day),
    ]
  }
}

extension FixtureEngine {
  /// The sample threads' refs, for content search (FixtureSearch.swift).
  static func sampleThreadRefs() -> [ThreadRef] { FixtureSample.threads(now: .now).map(\.ref) }
}
