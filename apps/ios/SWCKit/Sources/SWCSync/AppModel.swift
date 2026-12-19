import Foundation
import Observation
import SWCWire

// The UI contract. SwiftUI views read `AppModel` and `ChatSession` only; they
// never see wire types, sockets or reducers. An `AppEngine` fills the model:
// `LiveEngine` talks to real machines, `FixtureEngine` serves sample data for
// previews, snapshot tests and simulator screenshots.

// MARK: - References

public struct ProjectRef: Hashable, Sendable, Codable {
  public let environmentId: String
  public let projectId: String
  public init(environmentId: String, projectId: String) {
    self.environmentId = environmentId
    self.projectId = projectId
  }
}

public struct ThreadRef: Hashable, Sendable, Codable {
  public let environmentId: String
  public let threadId: String
  public init(environmentId: String, threadId: String) {
    self.environmentId = environmentId
    self.threadId = threadId
  }
}

/// Where a message goes. Persi and projects talk to their coordinator.
public enum ChatTarget: Hashable, Sendable, Codable {
  case aide(ProjectRef)
  case project(ProjectRef)
  case thread(ThreadRef)

  public var environmentId: String {
    switch self {
    case let .aide(p), let .project(p): p.environmentId
    case let .thread(t): t.environmentId
    }
  }
}

// MARK: - Machines

public enum MachineStatus: String, Sendable, Codable {
  case offline, connecting, connected, reconnecting, needsRepair, unsupported

  public var isOnline: Bool { self == .connected }

  public var label: String {
    switch self {
    case .offline: "Offline"
    case .connecting: "Connecting"
    case .connected: "Online"
    case .reconnecting: "Reconnecting"
    case .needsRepair: "Pair again"
    case .unsupported: "Update needed"
    }
  }
}

public struct MachineSummary: Identifiable, Hashable, Sendable {
  /// The machine's environment id.
  public let id: String
  public var label: String
  /// The user's nickname for it, else its short name: what rows and notices show.
  public var displayName: String
  /// The color it is told apart by, the same on every device.
  public var color: MachineColor? = nil
  public var status: MachineStatus
  /// e.g. "macOS · arm64"
  public var platform: String?
  public var serverVersion: String?
  /// Base URL the app currently uses, e.g. https://m4.tailnet.ts.net
  public var address: String?
  /// Days until the pairing token expires, when known.
  public var tokenDaysLeft: Int?
  /// Online, but the machine's projects and threads are not live right now:
  /// the app is catching up or subscribing again after a failed stream.
  public var isStale: Bool
  /// Reached through Persi Connect, the signed-in account.
  public var viaConnect: Bool
  /// The account signed out; signing in again reconnects it.
  public var needsSignIn: Bool
  /// When Persi Connect last checked an offline computer.
  public var checkedAt: Date?
  /// Paired with a link or QR code, so it has a pairing that expires.
  public var hasDirectPairing: Bool
  /// This phone has paused the connection without forgetting its credentials.
  public var isDisconnected: Bool = false
  /// Not connected yet, but its first attempt since the app opened or came
  /// back to the front is still inside the connecting grace (3 seconds), so
  /// it reads "Connecting" instead of offline. A failed attempt ends it at once.
  public var isSettling: Bool = false
  /// When its thread list last finished catching up over a live connection;
  /// nil while offline or before the first catch-up.
  public var caughtUpAt: Date? = nil
  /// The computer is refusing sign-ins from this network for a while after
  /// too many failed attempts, usually from another device on the same Wi-Fi.
  public var isRefusingSignIns: Bool = false
  /// The machine's Team rules. Nil with no rules, which changes nothing on any screen.
  public var teamRules: TeamRulesInfo? = nil
  /// Why the machine's Team rules refuse this phone right now, in the machine's words.
  public var teamRulesRefusal: String? = nil
  /// The code this machine waits for before this phone may use it (1327).
  public var deviceApprovalCode: String? = nil
  /// False while the code above is only remembered: the last attempt did not
  /// reach the machine, so typing it there may not work yet (1408).
  public var approvalReachable: Bool = true

  public init(id: String, label: String, displayName: String? = nil, status: MachineStatus, platform: String? = nil, serverVersion: String? = nil, address: String? = nil, tokenDaysLeft: Int? = nil, isStale: Bool = false, viaConnect: Bool = false, needsSignIn: Bool = false, checkedAt: Date? = nil, hasDirectPairing: Bool? = nil) {
    self.displayName = displayName ?? MachineNickname.shortName(label)
    self.hasDirectPairing = hasDirectPairing ?? !viaConnect
    self.viaConnect = viaConnect
    self.needsSignIn = needsSignIn
    self.checkedAt = checkedAt
    self.id = id
    self.label = label
    self.status = status
    self.platform = platform
    self.serverVersion = serverVersion
    self.address = address
    self.tokenDaysLeft = tokenDaysLeft
    self.isStale = isStale
  }
}

// MARK: - Projects

public enum ProjectIcon: Hashable, Sendable {
  /// A Lucide icon name (e.g. "concierge-bell") and a color name or hex.
  case symbol(name: String, color: String?)
  case emoji(String)
  case monogram(text: String, color: String?)
  case none
}

public enum ProjectKind: String, Sendable { case code, personal }

public struct ProjectSummary: Identifiable, Hashable, Sendable {
  public var id: ProjectRef { ref }
  /// The project's own row; for a project on several machines, the member
  /// whose coordinator is active.
  public let ref: ProjectRef
  public var title: String
  public var icon: ProjectIcon
  public var kind: ProjectKind
  public var machineLabel: String
  public var machineOnline: Bool
  /// The machine is still on its first attempt; see `MachineSummary.isSettling`.
  public var machineSettling: Bool = false
  public var isPinned: Bool
  public var paused: Bool
  public var archived: Bool
  /// Made by a check or agent for itself; listed under "Automated", apart from the person's projects.
  public var isAutomated: Bool
  /// Threads of this project that are working right now.
  public var workingCount: Int
  public var hasUnread: Bool
  /// Each machine's copy of a project linked across machines, coordinator
  /// first. Empty for a project on one machine.
  public var members: [ProjectMember]
  /// The other machines the row's copy is linked with, by environment id, as
  /// its linked project lists them, so a machine this phone never loaded counts.
  public var linkedMachineIds: [String] = []
  /// The machine running the coordinator when the row's copy only runs
  /// workers, followed along later moves; nil when it runs its own.
  public var coordinatorElsewhereId: String?
  /// The linked project its copies share; nil for an unlinked project.
  public var logicalProjectId: String?
  /// Navigation hints only. A matching remote never makes two projects members.
  public var repositoryPlaces: [ProjectRef: String] = [:]
  /// An assistant that is not part of the linked Persi listed beside it, so
  /// its row says which machine it is on.
  public var aideNotJoined = false

  public init(ref: ProjectRef, title: String, icon: ProjectIcon = .none, kind: ProjectKind = .code, machineLabel: String, machineOnline: Bool, isPinned: Bool = false, paused: Bool = false, archived: Bool = false, isAutomated: Bool = false, workingCount: Int = 0, hasUnread: Bool = false, members: [ProjectMember] = []) {
    self.ref = ref
    self.title = title
    self.icon = icon
    self.kind = kind
    self.machineLabel = machineLabel
    self.machineOnline = machineOnline
    self.isPinned = isPinned
    self.paused = paused
    self.archived = archived
    self.isAutomated = isAutomated
    self.workingCount = workingCount
    self.hasUnread = hasUnread
    self.members = members
  }

  /// Its machine is unreachable and past its first attempt, so rows say offline.
  public var showsMachineOffline: Bool { !machineOnline && !machineSettling }

  /// True for this project's row or any machine's copy of it.
  public func contains(_ ref: ProjectRef) -> Bool {
    self.ref == ref || members.contains { $0.ref == ref }
  }
}

/// One machine's copy of a project linked across machines. Each has its own
/// coordinator; viewing one never moves a thread.
public struct ProjectMember: Identifiable, Hashable, Sendable {
  public var id: ProjectRef { ref }
  public let ref: ProjectRef
  /// Only the linked roster names this copy. Its shell has never loaded.
  public var isUnreached = false
  /// The machine's nickname.
  public var machineLabel: String
  public var machineOnline: Bool
  /// The machine is still on its first attempt; see `MachineSummary.isSettling`.
  public var machineSettling: Bool = false
  /// When the phone last had the machine connected.
  public var lastSeenAt: Date?
  /// This copy's coordinator is the project's active coordinator.
  public var isCoordinator: Bool
  /// Linked to the project's other copies (one logical project), so a thread
  /// can move here. A copy that is only the same folder is listed in the
  /// same row but is not linked.
  public var isLinked: Bool
  /// The copy's folder on its machine, normalized; tells apart several
  /// checkouts of one repository on the same machine.
  public var folder: String?

  public init(ref: ProjectRef, machineLabel: String, machineOnline: Bool, lastSeenAt: Date? = nil, isCoordinator: Bool = false, isLinked: Bool = true, folder: String? = nil) {
    self.ref = ref
    self.isLinked = isLinked
    self.folder = folder
    self.machineLabel = machineLabel
    self.machineOnline = machineOnline
    self.lastSeenAt = lastSeenAt
    self.isCoordinator = isCoordinator
  }

  /// Its machine is unreachable and past its first attempt, so it reads offline.
  public var showsMachineOffline: Bool { !machineOnline && !machineSettling }
}

// MARK: - Threads

public enum ThreadActivity: String, Sendable {
  /// Waiting for an approval or an answer from you.
  case needsYou
  case working
  case failed
  case idle
}

public struct ThreadSummary: Identifiable, Hashable, Sendable {
  public var id: ThreadRef { ref }
  public let ref: ThreadRef
  public var projectRef: ProjectRef?
  public var projectTitle: String?
  public var title: String
  public var activity: ThreadActivity
  /// Latest status line or message preview.
  public var preview: String?
  /// When the step `preview` names ("Running a command") started; nil when it names none.
  public var stepStartedAt: Date?
  public var updatedAt: Date
  public var activityAt: Date
  public var identity: ThreadIdentity
  public var waitsOnUser: Bool
  /// Its last run finished, as opposed to a thread nothing has run in yet.
  public var isDone = false
  /// What it is waiting on other than the person ("Waiting for CI"); it counts as working.
  public var waitReason: String?
  /// It waits for the person to allow access to apps, devices, machines or folders.
  public var asksForAccess = false
  /// When the current run started, for "2m" style elapsed labels.
  public var workStartedAt: Date?
  public var isPinned: Bool
  public var isResolved: Bool
  public var isUnread: Bool
  /// A coordinator started it: its project lists it, the recents leave it
  /// out, as the desktop's chats do.
  public var isCoordinatorWorker = false
  /// The model's options and the thread's values, for the composer's options menu.
  public var traits: ModelTraits?
  /// The models it can switch to from that menu, from its machine's catalog.
  public var modelChoices: [ModelChoice] = []
  /// The model it runs on, as its machine records it.
  public var modelSelection: ModelSelection?
  /// That selection's own name and provider. `identity` may name a model
  /// still running instead.
  public var modelSelectionIdentity: ThreadIdentity?
  /// When its latest run started, so a phone can tell a queued run has begun.
  public var latestRunStartedAt: Date?
  /// Its access level, for the same menu.
  public var runtimeMode: RuntimeModeChoice?
  public var machineLabel: String
  public var machineOnline: Bool
  /// The machine is still on its first attempt; see `MachineSummary.isSettling`.
  public var machineSettling: Bool = false
  public var planProgress: PlanProgress?
  /// Where the thread lives and runs, by machine nickname, and whether its
  /// state is unknown because that machine is unreachable.
  public var placement: ThreadPlacement

  public init(ref: ThreadRef, projectRef: ProjectRef? = nil, projectTitle: String? = nil, title: String, activity: ThreadActivity, preview: String? = nil, updatedAt: Date, workStartedAt: Date? = nil, isPinned: Bool = false, isResolved: Bool = false, isUnread: Bool = false, machineLabel: String, machineOnline: Bool, planProgress: PlanProgress? = nil, placement: ThreadPlacement? = nil, activityAt: Date? = nil, identity: ThreadIdentity = .unknown, waitsOnUser: Bool = false) {
    self.ref = ref
    self.projectRef = projectRef
    self.projectTitle = projectTitle
    self.title = title
    self.activity = activity
    self.preview = preview
    self.updatedAt = updatedAt
    self.activityAt = activityAt ?? updatedAt
    self.identity = identity
    self.waitsOnUser = waitsOnUser
    self.workStartedAt = workStartedAt
    self.isPinned = isPinned
    self.isResolved = isResolved
    self.isUnread = isUnread
    self.machineLabel = machineLabel
    self.machineOnline = machineOnline
    self.planProgress = planProgress
    self.placement = placement ?? ThreadPlacement(owner: MachineNickname.shortName(machineLabel))
  }

  /// Its machine is unreachable, so its activity is the last known one.
  public var isUnknown: Bool { placement.unknown != nil }

  /// Its machine is unreachable and past its first attempt, so rows say offline.
  public var showsMachineOffline: Bool { !machineOnline && !machineSettling }
}

public struct PlanProgress: Hashable, Sendable {
  public var completed: Int
  public var total: Int
  public init(completed: Int, total: Int) {
    self.completed = completed
    self.total = total
  }
}

public enum ThreadAction: Sendable, Hashable {
  case pin, unpin, resolve, unresolve, archive, delete, markUnread
  case rename(String)
  /// Takes effect on the next turn, without stopping work in progress.
  case setRuntimeMode(RuntimeModeChoice)
}

// MARK: - Transcript

public struct TodoStep: Hashable, Sendable, Identifiable {
  public enum Status: String, Sendable { case pending, running, completed }
  public let id: String
  public var text: String
  public var status: Status
  public init(id: String, text: String, status: Status) {
    self.id = id
    self.text = text
    self.status = status
  }
}

public enum ToolStatus: String, Sendable { case running, completed, failed }

/// Where a message you sent stands.
public enum UserMessageState: String, Hashable, Sendable {
  /// The machine has it and its run started or finished.
  case sent
  /// On its way to the machine.
  case sending
  /// Waits for the active run to finish.
  case queued
  /// Queued behind a stop or a restart; it runs once the queue is resumed.
  case held
}

public struct TranscriptRow: Identifiable, Hashable, Sendable {
  public enum Kind: Hashable, Sendable {
    case user(text: String, state: UserMessageState = .sent, attachments: [TranscriptAttachment] = [])
    case assistant(markdown: String, streaming: Bool)
    /// `seconds` is how long a settled thought took; nil when it was not measured.
    case reasoning(text: String, streaming: Bool, seconds: Int? = nil)
    /// A command, file change, search or other tool call.
    case tool(title: String, detail: String?, symbol: String, status: ToolStatus)
    case plan(steps: [TodoStep])
    case proposedPlan(markdown: String)
    /// `kind` is the wire request kind ("command", "file-change"); `options` are
    /// the provider's choices, empty for the default accept and decline.
    case approval(requestId: String, prompt: String, resolved: Bool, kind: String? = nil, options: [ApprovalChoice] = [])
    case question(requestId: String, prompt: String, resolved: Bool)
    /// The agent asks to use apps, devices, machines or folders. One answer covers them all.
    case access(AccessRequestRow)
    case subagent(title: String, child: ThreadRef?, isRunning: Bool = false)
    case error(message: String, isUsageLimit: Bool = false, resetAt: String? = nil)
    case notice(text: String)
    /// A turn's folded steps: "Worked · Ran 3 commands". Tap to open them.
    case fold(label: String, summary: String?, failures: Int, expanded: Bool, running: Bool)
  }

  public let id: String
  public var kind: Kind
  var coordinatorReceipt: CoordinatorReceipt?
  var agentAttention: String?
  public var questions: [UserInputQuestion] = []

  public init(id: String, kind: Kind) {
    self.id = id
    self.kind = kind
  }
}

extension TranscriptRow {
  /// A subagent still at work. Most have no thread in the lists, so the row carries this itself.
  public var isRunningSubagent: Bool {
    if case .subagent(_, _, isRunning: true) = kind { true } else { false }
  }
}

public enum ApprovalDecision: String, Sendable { case approve, approveForSession, approveAlways, deny, cancel }

/// An access request card: what the agent asks to use and where the answer stands.
public struct AccessRequestRow: Hashable, Sendable {
  public enum State: String, Hashable, Sendable {
    case pending, allowedInThread, allowedOnMachine, denied, ended
  }

  public struct Subject: Hashable, Sendable, Identifiable {
    public var id: String { key }
    /// `app`, `device`, `machine` or `folder`; kept open for newer servers.
    public var kind: String
    public var key: String
    public var label: String
    public var detail: String
    public var hostLabel: String?
    /// `ios` or `android`, for a device.
    public var platform: String?
    /// The subject's own PNG icon, when the server sent one.
    public var iconPNG: Data?

    public init(kind: String, key: String, label: String, detail: String, hostLabel: String? = nil, platform: String? = nil, iconPNG: Data? = nil) {
      self.kind = kind
      self.key = key
      self.label = label
      self.detail = detail
      self.hostLabel = hostLabel
      self.platform = platform
      self.iconPNG = iconPNG
    }
  }

  /// The thread that holds the turn item; the answer is addressed to it.
  public var threadId: String
  public var itemId: String
  public var title: String
  public var reason: String
  public var subjects: [Subject]
  public var state: State
  /// Inherited from the thread this one was forked from: it is answered
  /// there, so this chat shows a line instead of the card.
  public var isInherited: Bool

  public init(threadId: String, itemId: String, title: String, reason: String, subjects: [Subject], state: State, isInherited: Bool = false) {
    self.threadId = threadId
    self.itemId = itemId
    self.title = title
    self.reason = reason
    self.subjects = subjects
    self.state = state
    self.isInherited = isInherited
  }

  public var isPending: Bool { state == .pending }

  /// Waiting for an answer in this chat; an inherited request waits in the original thread.
  public var awaitsAnswerHere: Bool { isPending && !isInherited }

  var copyNames: [AccessRequestCopy.SubjectName] { subjects.map { .init(kind: $0.kind, label: $0.label) } }

  /// "Claude wants to use Notes"; "The agent wants …" without a name.
  public func headline(agent: String?) -> String { AccessRequestCopy.headline(agentLabel: agent, subjects: copyNames) }

  /// What Allow lets the agent do, in one line.
  public var note: String { AccessRequestCopy.note(copyNames) }

  /// The pill on a subject's chip.
  public func tag(for subject: Subject) -> String {
    AccessRequestCopy.subjectTag(.init(kind: subject.kind, label: subject.label))
  }
}

/// How long an Allow on an access request lasts.
public enum AccessScope: String, Hashable, Sendable, CaseIterable {
  /// This thread only.
  case thread
  /// Every thread on this machine, until taken back in Settings.
  case machine
}

/// The answer to an access request card.
public enum AccessAnswer: Hashable, Sendable {
  case allow(AccessScope)
  case deny
}

/// One choice a provider offers on an approval, with its own label.
public struct ApprovalChoice: Hashable, Sendable {
  public var decision: ApprovalDecision
  public var label: String
  public var warning: String?

  public init(decision: ApprovalDecision, label: String, warning: String? = nil) {
    self.decision = decision
    self.label = label
    self.warning = warning
  }
}

/// One open conversation. The engine keeps it current while the view is visible.
@MainActor @Observable
public final class ChatSession: Identifiable {
  public nonisolated let id: ChatTarget
  public var title: String
  /// e.g. "Coordinator · M4" or "Thread · 2 artifacts"
  public var subtitle: String
  /// A thread's project, as the engine knows it: set even for a subagent's
  /// child or an archived thread, which are in no project list.
  public var projectTitle: String?
  public var rows: [TranscriptRow] = []
  /// True from the moment the first cached or live data arrives.
  public var isLoaded = false
  var history = HistoryPosition()
  public var historyPin: String? { history.turnStart }
  public var historyGeneration: UUID { history.generation }
  public var historyCursor: String? { history.cursor }
  public internal(set) var loadingEarlier = false
  public internal(set) var earlierError: String?
  /// Content came from the disk cache and is not live yet. Stop and queue stay disabled.
  public var isStale = false
  public var isRunning = false
  public var queuedCount = 0
  var suggestion = ComposerSuggestion()
  /// The completed run’s suggestion until a new message is sent.
  public var promptSuggestion: String? { suggestion.visible }
  public var plan: PlanProgress?
  public var machineLabel: String
  public var machineOnline: Bool
  /// The machine is still on its first attempt; see `MachineSummary.isSettling`.
  public var machineSettling = false
  /// When set, the composer is disabled and shows this reason.
  public var sendBlockedReason: String?
  /// Team rules pause this chat's machine, or it runs above a limit.
  public var teamRulesNotice: ChatTeamRulesNotice?
  public var machineLastSeenAt: Date?
  public var coordinatorModel: String?
  public var canEditCoordinatorModel = false
  /// Last send error, shown inline above the composer.
  public var lastError: String?
  /// The conversation could not be loaded; `AppEngine.reload` tries again.
  public var loadError: String?
  /// Opening this chat may create the project's coordinator thread.
  public var startsCoordinator = true

  /// The line under a thread's title. A chat with Persi stays on the machine it was started on, so it names that machine.
  public static func threadSubtitle(_ projectTitle: String, machine: String, isPersonal: Bool) -> String {
    isPersonal && !machine.isEmpty ? "\(projectTitle) · \(machine)" : projectTitle
  }

  public init(id: ChatTarget, title: String, subtitle: String, machineLabel: String, machineOnline: Bool) {
    self.id = id
    self.title = title
    self.subtitle = subtitle
    self.machineLabel = machineLabel
    self.machineOnline = machineOnline
  }

  /// The machine is unreachable and past its first attempt, so the chat says offline.
  public var showsMachineOffline: Bool { !machineOnline && !machineSettling }

  /// A run is in progress right now. A transcript cached mid-run is not live,
  /// so it shows as settled: no live row and no typing dots until the machine answers.
  public var showsRunning: Bool { isRunning && !isStale }
}

// MARK: - Settings

public struct ProjectSettingsDraft: Hashable, Sendable {
  public var title: String
  public var goal: String
  public var instructions: String
  public var paused: Bool
  public var archived: Bool
  public var coordinatorChoices: [ModelChoice] = []
  public var savedCoordinatorSelection: ModelSelection?
  public var inheritedCoordinatorSelection: ModelSelection?
  public var pickedCoordinatorSelection: ModelSelection?

  public var selectedChoice: ModelChoice? {
    guard let selection = coordinatorSelection else { return nil }
    return coordinatorChoices.first { $0.matches(selection) }
  }

  public mutating func pickCoordinatorModel(_ choice: ModelChoice) {
    guard selectedChoice?.id != choice.id else { return }
    pickedCoordinatorSelection = (savedCoordinatorSelection ?? inheritedCoordinatorSelection).map(choice.matches) == true ? nil : choice.selection
  }

  /// Name of the saved coordinator model, including a model no longer listed.
  public var coordinatorModel: String?
  /// Optimistic-concurrency revision from the last read.
  public var revision: Int
  /// A newly chosen icon; nil leaves the project's icon as it is.
  public var icon: ProjectIcon?

  public init(title: String, goal: String, instructions: String, paused: Bool, archived: Bool, coordinatorModel: String?, revision: Int, icon: ProjectIcon? = nil) {
    self.icon = icon
    self.title = title
    self.goal = goal
    self.instructions = instructions
    self.paused = paused
    self.archived = archived
    self.coordinatorModel = coordinatorModel
    self.revision = revision
  }
}

public enum AppearancePreference: String, Sendable, CaseIterable, Codable {
  case system, light, dark
  public var label: String {
    switch self {
    case .system: "System"
    case .light: "Light"
    case .dark: "Dark"
    }
  }
}

public enum RuntimeModeChoice: String, Sendable, CaseIterable {
  case approvalRequired = "approval-required"
  case autoAcceptEdits = "auto-accept-edits"
  case auto
  case fullAccess = "full-access"

  public var label: String {
    switch self {
    case .approvalRequired: "Ask before changes"
    case .autoAcceptEdits: "Accept edits"
    case .auto: "Auto"
    case .fullAccess: "Full access"
    }
  }
}

/// Settings that live on one machine's server.
public struct MachineSettings: Hashable, Sendable {
  public var defaultRuntimeMode: RuntimeModeChoice?
  public var defaultModel: String?
  public init(defaultRuntimeMode: RuntimeModeChoice?, defaultModel: String?) {
    self.defaultRuntimeMode = defaultRuntimeMode
    self.defaultModel = defaultModel
  }
}

// MARK: - Engine

/// Everything that talks to machines. Methods throw `ServerError`-style errors
/// with user-readable `localizedDescription`.
@MainActor
public protocol AppEngine: AnyObject {
  /// Called once. The engine keeps `model` current from then on.
  func start(model: AppModel)
  /// The app came to the foreground or went to the background.
  func setActive(_ active: Bool)

  func pair(link: String) async throws -> MachineSummary
  /// "Pair again" on a known machine: a link to another machine fails before
  /// its one-time code is spent.
  func pair(link: String, expectedEnvironmentId: String?) async throws -> MachineSummary
  func removeMachine(id: String)
  /// Tries again now, closing a live connection first.
  func reconnect(machineId: String)
  func setConnectionEnabled(_ enabled: Bool, machineId: String) async throws
  /// Skips the rest of a dropped connection's backoff. A live connection,
  /// an attempt in flight and pairings that need the person are left alone.
  func wake(machineId: String)

  /// Opens a live conversation. The engine fills and updates the session until `close`.
  func open(_ session: ChatSession)
  func close(_ session: ChatSession)
  /// Loads an open conversation again after `loadError`.
  func reload(_ session: ChatSession)
  func loadEarlier(_ session: ChatSession) async
  func send(_ text: String, images: [OutgoingImage], to target: ChatTarget) async throws
  /// Sends with the model and options for this message, as the desktop's composer does.
  func send(_ text: String, images: [OutgoingImage], modelSelection: ModelSelection?, to target: ChatTarget) async throws
  /// Sends one utterance under the caller's own id: the same id again, after
  /// an answer that never arrived, runs once on the machine.
  func send(_ text: String, utterance id: String, to target: ChatTarget) async throws
  /// Sends words said aloud (1886): alone with `spoken.origin` to a machine
  /// that reports `spokenCoordinatorSend`, else with the written note. Under
  /// the caller's id when there is one, as above.
  func send(_ text: String, utterance id: String?, spoken: SpokenSend, to target: ChatTarget) async throws
  /// Where to fetch an attachment shown in the transcript. Nil when it cannot be shown.
  func attachmentURL(_ attachment: TranscriptAttachment, on environmentId: String) async throws -> URL?
  /// A signed URL for a file on the machine of `target`, by absolute path. Nil when it cannot be shown.
  /// `thumbnail` asks for a downscaled copy of a picture; a machine that cannot resize serves the file.
  func hostFileURL(path: String, thumbnail: Bool, for target: ChatTarget) async throws -> URL?
  /// Every thread each machine holds, for resolving links. Nil to use the model's lists.
  func threadLinkMachines() -> [ThreadLinkResolver.Machine]?
  func archivedThreadLinkMachines() async -> [ThreadLinkResolver.Machine]
  /// Threads whose messages match a finder query, from every machine that
  /// can answer. Best effort: a machine that cannot answer adds nothing.
  func searchThreadContent(_ query: String) async -> [ThreadContentMatch]
  /// Stops the active run and holds the queue.
  func stop(_ target: ChatTarget) async throws
  func answerQuestions(_ answers: [String: UserInputAnswer], requestId: String, in target: ChatTarget) async throws
  func respond(to requestId: String, in target: ChatTarget, decision: ApprovalDecision) async throws
  /// Answers an access request card with `access.answerRequest`.
  func answerAccess(_ request: AccessRequestRow, in target: ChatTarget, answer: AccessAnswer) async throws

  func perform(_ action: ThreadAction, on thread: ThreadRef) async throws
  func previewPersonalContinuation(_ route: PersonalContinuationRoute) async throws -> PersonalContinuationPreview
  func sendPersonalContinuation(_ route: PersonalContinuationRoute, preview: PersonalContinuationPreview, requestId: String) async throws -> PersonalContinuationReceipt
  func handoffOptions(for thread: ThreadRef) async throws -> HandoffOptions
  func checkHandoff(_ thread: ThreadRef, destination: HandoffDestination) async throws -> HandoffCheck
  func continueThread(_ thread: ThreadRef, destination: HandoffDestination) async throws -> ThreadRef
  func incrementProgress(for target: ChatTarget) async throws -> IncrementRead
  func setupAide() async throws -> ProjectRef
  /// Makes `seat` the machine a linked Persi opens on from this phone; nil
  /// goes back to automatic. It moves no chat and changes no machine.
  func chooseAideSeat(_ seat: ProjectRef?, link: String)

  func coordinatorSettings(_ project: ProjectRef) -> ProjectSettingsDraft?
  func reloadCoordinatorSettings(_ project: ProjectRef) async throws -> ProjectSettingsDraft
  func saveCoordinatorModel(_ draft: ProjectSettingsDraft, for project: ProjectRef) async throws
  func loadProjectSettings(_ project: ProjectRef) async throws -> ProjectSettingsDraft
  func saveProjectSettings(_ draft: ProjectSettingsDraft, for project: ProjectRef) async throws
  func loadMachineSettings(_ machineId: String) async throws -> MachineSettings
  func saveMachineSettings(_ settings: MachineSettings, for machineId: String) async throws
  /// Gives a project its own reply style on its machine. Throws, never a
  /// silent no-op, when the machine cannot take the change.
  func setReplyStyle(_ style: ReplyStyle, for project: ProjectRef) async throws
  /// The thread a chat shows: the thread itself, or a project's coordinator thread.
  func shownThread(for target: ChatTarget) -> ThreadRef?

  /// Signs in to Persi Connect and adds the account's computers.
  func connectSignIn(with method: ConnectSignInMethod) async throws
  /// Signs out and forgets the computers that came from the account.
  func connectSignOut() async
  /// Deletes the Persi account, then signs out.
  func connectDeleteAccount() async throws
  /// Lists the account's computers again.
  func connectRefresh() async
  /// Hands over the APNs device token so the relay can send notifications.
  func connectSetPushToken(_ token: Data)
  /// The account's phones, this one first.
  func connectPhones() async throws -> [ConnectPhone]
  /// Removes a phone from the account. Removing this phone signs it out.
  func connectRemovePhone(_ phoneId: String) async throws

  /// A fresh ticket for watching a device on a machine's device hub. Each
  /// (re)connect of the viewer asks again; a ticket lives five minutes.
  func deviceHubAccess(machineId: String, hostId: String) async throws -> DeviceHubAccess

  /// Who waits to use this machine, when this phone may let them in.
  func allowDeviceListing(machineId: String) async -> AllowDeviceListing
  /// Tries a code the person typed from another device's screen.
  func allowDevice(code: String, machineId: String) async -> AllowDeviceOutcome
}

extension AppEngine {
  public func loadEarlier(_ session: ChatSession) async {}
  public func chooseAideSeat(_ seat: ProjectRef?, link: String) {}
  public func coordinatorSettings(_ project: ProjectRef) -> ProjectSettingsDraft? { nil }
  public func reloadCoordinatorSettings(_ project: ProjectRef) async throws -> ProjectSettingsDraft {
    try await loadProjectSettings(project)
  }
  public func saveCoordinatorModel(_ draft: ProjectSettingsDraft, for project: ProjectRef) async throws {
    try await saveProjectSettings(draft, for: project)
  }

  public func send(_ text: String, to target: ChatTarget) async throws {
    try await send(text, images: [], to: target)
  }

  public func send(_ text: String, images: [OutgoingImage], modelSelection: ModelSelection?, to target: ChatTarget) async throws {
    try await send(text, images: images, to: target)
  }

  public func attachmentURL(_ attachment: TranscriptAttachment, on environmentId: String) async throws -> URL? { nil }
  public func hostFileURL(path: String, thumbnail: Bool, for target: ChatTarget) async throws -> URL? { nil }
  public func hostFileURL(path: String, for target: ChatTarget) async throws -> URL? {
    try await hostFileURL(path: path, thumbnail: false, for: target)
  }

  public func threadLinkMachines() -> [ThreadLinkResolver.Machine]? { nil }
  public func archivedThreadLinkMachines() async -> [ThreadLinkResolver.Machine] { [] }
  public func searchThreadContent(_ query: String) async -> [ThreadContentMatch] { [] }

  public func incrementProgress(for target: ChatTarget) async throws -> IncrementRead {
    .unavailable("SpecWeave increment progress is unavailable in this connection.")
  }

  public func handoffOptions(for thread: ThreadRef) async throws -> HandoffOptions {
    throw SyncError.sendBlocked("Handoff is unavailable on this machine.")
  }
  public func checkHandoff(_ thread: ThreadRef, destination: HandoffDestination) async throws -> HandoffCheck {
    throw SyncError.sendBlocked("Handoff is unavailable on this machine.")
  }
  public func continueThread(_ thread: ThreadRef, destination: HandoffDestination) async throws -> ThreadRef {
    throw SyncError.sendBlocked("Handoff is unavailable on this machine.")
  }

  public func pair(link: String, expectedEnvironmentId: String?) async throws -> MachineSummary {
    try await pair(link: link)
  }

  public func wake(machineId: String) {
    reconnect(machineId: machineId)
  }

  public func reload(_ session: ChatSession) {
    close(session)
    open(session)
  }

  public func setReplyStyle(_ style: ReplyStyle, for project: ProjectRef) async throws {
    throw SyncError.sendBlocked(MachineReplyStyles.updateNeededReason)
  }

  public func shownThread(for target: ChatTarget) -> ThreadRef? {
    switch target {
    case let .thread(ref): ref
    case let .aide(p), let .project(p): ThreadRef(environmentId: p.environmentId, threadId: ProjectShell.defaultCoordinatorThreadId(projectId: p.projectId))
    }
  }

  public func allowDeviceListing(machineId: String) async -> AllowDeviceListing { .unavailable }
  public func allowDevice(code: String, machineId: String) async -> AllowDeviceOutcome { .noLongerAllowed }

  public func connectSignIn(with method: ConnectSignInMethod) async throws {}
  public func connectSignOut() async {}
  public func connectDeleteAccount() async throws {}
  public func connectRefresh() async {}
  public func connectSetPushToken(_ token: Data) {}
  public func connectPhones() async throws -> [ConnectPhone] { [] }
  public func connectRemovePhone(_ phoneId: String) async throws {}

  public func deviceHubAccess(machineId: String, hostId: String) async throws -> DeviceHubAccess {
    throw SyncError.sendBlocked(MachineDevices.unsupportedMessage)
  }
}

/// Everything the UI shows outside an open conversation.
@MainActor @Observable
public final class AppModel {
  public var machines: [MachineSummary] = []
  /// Every known machine's color by environment id, also one this phone is not paired with.
  public var machineColors: [String: MachineColor] = [:]
  /// The personal assistant project, if one exists on any machine.
  public var aide: ProjectSummary?
  /// Persi's rows, `aide` first: one for the seats machines linked, whose
  /// members are those seats, then one per assistant that is not linked.
  public var aideSeats: [ProjectSummary] = []
  /// The machine chosen on this phone for each linked Persi, by link id.
  /// Absent means automatic.
  public var aideSeatPicks: [String: ProjectRef] = [:]
  /// Whether Persi is shown: true when any machine's settings turn it on.
  /// While false, `aide` is nil and Persi's chats are left out of every list.
  public var aideEnabled = false
  /// Code projects across machines, pinned first, then by title.
  public var projects: [ProjectSummary] = []
  /// Threads by project.
  public var threadsByProject: [ProjectRef: [ThreadSummary]] = [:]
  /// Most recent top-level threads across machines, pinned first.
  public var recentThreads: [ThreadSummary] = []
  /// True until every enabled machine has answered once (or failed).
  public var isLoading = true
  /// False while a paired machine's projects and threads have not arrived
  /// yet, so a missing Persi or project may only be missing for now.
  public var allShellsLoaded = true
  /// Machines whose live projects and threads have not arrived, enabled or
  /// not: a thread missing from one of them may only be missing for now.
  public var unloadedShells: Set<String> = []
  /// Persi Connect, nil when this build has no Connect configuration.
  public var connect: ConnectState?
  /// How machines name this phone in their approval dialogs and device lists
  /// (1406). The short ID is the four characters they show beside it; nil
  /// until this build can work it out.
  public var thisPhoneName: String?
  public var thisPhoneShortID: String?
  /// Open simulators and emulators by machine; missing until a machine answers.
  public var devices: [String: MachineDevices] = [:]
  public var appearance: AppearancePreference {
    didSet { defaults.set(appearance.rawValue, forKey: "appearance") }
  }
  /// How much of a thread's work the transcript shows: the default for every
  /// thread on this phone. A thread can have its own, in `threadTimelineDetails`.
  public var timelineDetail: TimelineDetail {
    didSet { defaults.set(timelineDetail.rawValue, forKey: TimelineDetail.defaultsKey) }
  }
  /// Threads with their own Show level, kept on this phone.
  public var threadTimelineDetails: ThreadDetailStore {
    didSet { threadTimelineDetails.save(to: defaults) }
  }
  /// Each machine's reply style and its projects' own, by environment id.
  /// Missing until a machine's settings arrive.
  public var replyStyles: [String: MachineReplyStyles] = [:]

  @ObservationIgnored public let engine: AppEngine
  @ObservationIgnored let personalRequests: PersonalContinuationRequests
  @ObservationIgnored private let defaults: UserDefaults
  @ObservationIgnored private var sessions: [ChatTarget: ChatSession] = [:]
  @ObservationIgnored private var sessionViewers: [ChatTarget: Int] = [:]

  public init(engine: AppEngine, defaults: UserDefaults = .standard) {
    self.engine = engine
    self.defaults = defaults
    self.personalRequests = PersonalContinuationRequests(defaults: defaults)
    self.appearance = defaults.string(forKey: "appearance").flatMap(AppearancePreference.init) ?? .system
    self.timelineDetail = TimelineDetail.stored(in: defaults)
    self.threadTimelineDetails = ThreadDetailStore.stored(in: defaults)
    engine.start(model: self)
  }

  // MARK: Show and replies

  /// The thread a chat shows, whose own Show level it uses.
  public func shownThread(for target: ChatTarget) -> ThreadRef? { engine.shownThread(for: target) }

  private var detailChoice: TimelineDetailChoice {
    get { TimelineDetailChoice(phoneDefault: timelineDetail, threads: threadTimelineDetails) }
    set {
      if timelineDetail != newValue.phoneDefault { timelineDetail = newValue.phoneDefault }
      if threadTimelineDetails != newValue.threads { threadTimelineDetails = newValue.threads }
    }
  }

  /// The level a chat shows: its thread's own, else the phone's default.
  public func timelineDetail(for target: ChatTarget) -> TimelineDetail {
    detailChoice.resolved(for: shownThread(for: target))
  }

  /// Whether a Show choice in this chat changes only its thread or every thread.
  public func timelineDetailScope(for target: ChatTarget) -> TimelineDetailScope {
    detailChoice.scope(for: shownThread(for: target))
  }

  /// A level chosen in a chat's menu, under the scope the menu shows.
  public func chooseTimelineDetail(_ detail: TimelineDetail, scope: TimelineDetailScope, in target: ChatTarget) {
    detailChoice = detailChoice.choosing(detail, scope: scope, for: shownThread(for: target))
  }

  /// "Every thread" drops the chat's own level; "This thread" pins the one it shows.
  public func chooseTimelineDetailScope(_ scope: TimelineDetailScope, in target: ChatTarget) {
    detailChoice = detailChoice.changingScope(to: scope, for: shownThread(for: target))
  }

  /// The project whose reply style a chat follows: Persi's or a project's
  /// coordinator, or the project a thread belongs to.
  public func replyStyleProject(for target: ChatTarget) -> ProjectRef? {
    switch target {
    case let .aide(p), let .project(p): p
    case let .thread(ref): thread(ref)?.projectRef
    }
  }

  /// The reply style a chat's project uses; nil when its machine's value is unknown.
  public func replyStyle(for target: ChatTarget) -> ReplyStyleState? {
    guard let project = replyStyleProject(for: target) else { return nil }
    return replyStyles[project.environmentId]?.state(forProject: project.projectId)
  }

  public var pinnedProjects: [ProjectSummary] { projects.filter { $0.isPinned && !$0.archived && !$0.isAutomated } }
  public var otherProjects: [ProjectSummary] { projects.filter { !$0.isPinned && !$0.archived && !$0.isAutomated } }
  /// Projects checks and agents made for themselves, listed apart under "Automated".
  public var automatedProjects: [ProjectSummary] { projects.filter { $0.isAutomated && !$0.archived } }

  public var archivedProjects: [ProjectSummary] { projects.filter(\.archived) }

  public func machine(_ id: String) -> MachineSummary? { machines.first { $0.id == id } }

  /// Whether a project is a machine's Persi: a row, or a seat of a linked one.
  public func isAideSeat(_ ref: ProjectRef) -> Bool {
    aide?.contains(ref) == true || aideSeats.contains { $0.contains(ref) }
  }

  /// The project row for a project or any machine's copy of it.
  public func project(_ ref: ProjectRef) -> ProjectSummary? {
    if aide?.ref == ref { return aide }
    if let seat = aideSeats.first(where: { $0.ref == ref }) { return seat }
    if let seat = ([aide].compactMap(\.self) + aideSeats).first(where: { $0.contains(ref) }) { return seat }
    return projects.first { $0.ref == ref } ?? projects.first { $0.contains(ref) }
  }

  public func threads(in project: ProjectRef) -> [ThreadSummary] {
    threadsByProject[project] ?? self.project(project).flatMap { threadsByProject[$0.ref] } ?? []
  }

  /// The devices a thread has open on its machine.
  public func deviceSessions(for thread: ThreadRef) -> [DeviceSessionSummary] {
    devices[thread.environmentId]?.sessions(forThread: thread.threadId) ?? []
  }

  public func thread(_ ref: ThreadRef) -> ThreadSummary? {
    for list in threadsByProject.values { if let t = list.first(where: { $0.ref == ref }) { return t } }
    return recentThreads.first { $0.ref == ref }
  }

  /// A view showing a chat calls this on appear. The same chat can be on
  /// screen twice (the root and a pushed copy), and SwiftUI may run one's
  /// disappear after the other's appear, so viewers are counted.
  /// `startingCoordinator` is false where the chat appears without being asked
  /// for: the project's coordinator is then created by a send, not by looking.
  public func openSession(_ session: ChatSession, startingCoordinator: Bool = true) {
    if startingCoordinator || sessionViewers[session.id] == nil { session.startsCoordinator = startingCoordinator }
    sessionViewers[session.id, default: 0] += 1
    engine.open(session)
    clearDeliveredNotifications(for: session.id)
  }

  /// Removes the thread's notifications from Notification Center: called when
  /// the person opens it, answers it or resolves it.
  public func clearDeliveredNotifications(for target: ChatTarget) {
    let thread: ThreadRef?
    if case let .thread(ref) = target { thread = ref } else { thread = shownThread(for: target) }
    guard let thread else { return }
    Task { await DeliveredNotifications.clear(thread) }
  }

  /// The engine stops following a chat only when its last viewer goes.
  public func closeSession(_ session: ChatSession) {
    let remaining = (sessionViewers[session.id] ?? 1) - 1
    sessionViewers[session.id] = remaining > 0 ? remaining : nil
    if remaining <= 0 { engine.close(session) }
  }

  /// A watch send can target a closed chat. Leave unseen chats unallocated.
  func cachedSession(for target: ChatTarget) -> ChatSession? { sessions[target] }

  /// The shared session for a target; views call `openSession` on appear.
  public func session(for target: ChatTarget) -> ChatSession {
    if let s = sessions[target] { return s }
    let s: ChatSession
    switch target {
    case let .aide(p), let .project(p):
      let summary = project(p)
      let machine = machine(p.environmentId)
      s = ChatSession(id: target, title: summary?.title ?? "Project", subtitle: "Coordinator · \(machine?.displayName ?? "machine")", machineLabel: machine?.displayName ?? "", machineOnline: machine?.status.isOnline ?? false)
    case let .thread(t):
      let summary = thread(t)
      let machine = machine(t.environmentId)
      s = ChatSession(id: target, title: summary?.title ?? "Thread", subtitle: ChatSession.threadSubtitle(summary?.projectTitle ?? "Thread", machine: machine?.displayName ?? "", isPersonal: summary?.projectRef.flatMap { project($0) }?.kind == .personal), machineLabel: machine?.displayName ?? "", machineOnline: machine?.status.isOnline ?? false)
      s.projectTitle = summary?.projectTitle
    }
    sessions[target] = s
    return s
  }
}

extension AppModel {
  /// "This phone: iPhone 16 Pro · ID 7KQ2", so the owner can match this phone
  /// to the row a machine shows in its approval dialog (1406).
  public var thisPhoneLine: String? {
    guard let name = thisPhoneName?.trimmingCharacters(in: .whitespacesAndNewlines), !name.isEmpty else { return nil }
    guard let id = thisPhoneShortID, !id.isEmpty else { return "This phone: \(name)" }
    return "This phone: \(name) · ID \(id)"
  }

  /// Every machine still waiting to let this phone in, `first` on top. A machine
  /// leaves the list only once it connects or is switched off on this phone.
  public func machinesAwaitingApproval(first: String? = nil) -> [MachineSummary] {
    let waiting = machines.filter { $0.deviceApprovalCode != nil && !$0.isDisconnected && !$0.status.isOnline }
    return waiting.filter { $0.id == first } + waiting.filter { $0.id != first }
  }
}
