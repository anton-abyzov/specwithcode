import Observation
import SwiftUI
import SWCSync
import SWCWire
import Weave

/// A screen pushed onto a navigation stack.
public nonisolated enum Route: Hashable, Codable, Sendable {
  case chat(ChatTarget)
  case overview(ProjectRef)
  case machines
  case allowDevice(String)
  case machine(String)
  case pair
  /// "Add a device or machine": a phone or a computer on the same account.
  case addDevice
  /// "Pair again" for a known machine: a link to any other machine is refused.
  case repair(String)
}

/// A sheet presented over the main screen.
nonisolated enum SheetRoute: Hashable, Identifiable, Sendable {
  case globalSettings
  case projectSettings(ProjectRef)
  case threadInfo(ThreadRef)

  var id: Self { self }
}

/// Which halves of the wide layout show: the column alone, both, or the
/// screen beside the column alone.
nonisolated enum WidePanes: String, CaseIterable, Sendable {
  case column, both, detail
}

/// A row of the expanded sidebar. Chats replace the root of the main stack;
/// a machine replaces the whole stack with its detail screen.
nonisolated enum SidebarItem: Hashable, Sendable {
  case chat(ChatTarget)
  case machine(String)
}

/// The path of one navigation stack. The main screen and the settings sheet
/// each have their own; views push through whichever is in the environment.
@Observable
final class StackNavigator {
  var path: [Route] = [] {
    didSet { if path != oldValue { onChange?() } }
  }
  /// Called after the path changes, by a push, a pop or the stack's own back swipe.
  @ObservationIgnored var onChange: (() -> Void)?

  func push(_ route: Route) { path.append(route) }

  func pop() {
    if !path.isEmpty { path.removeLast() }
  }
}

/// App-wide navigation state: the chat at the root of the main stack, the
/// drawer, sheets, toasts and composer drafts.
@Observable
final class AppRouter {
  let main = StackNavigator()
  /// The chat at the root of the main stack. nil means the default landing.
  var root: ChatTarget? {
    didSet { if root != oldValue { navigated() } }
  }
  /// Remembers the root and its thread across launches. nil in tests and
  /// sample data, so they never write it.
  @ObservationIgnored let lastOpenedStore: LastOpenedStore?
  /// The default for each project. Sample data keeps its choices in memory.
  @ObservationIgnored let coordinatorPicks: CoordinatorPickStore?
  private var samplePicks: [String: ProjectRef] = [:]
  /// The model the router belongs to, read for the default landing when a
  /// thread opened over it is saved.
  @ObservationIgnored weak var model: AppModel?
  /// Where the "Allow this phone" block keeps its Hide (1447). In memory
  /// until the app's live engine swaps in the one on disk.
  @ObservationIgnored var approvalHides = ApprovalBlockHideStore(defaults: nil)
  /// `-SWCApprovalBlock hidden|confirm`, applied once the block first shows, for screenshots.
  @ObservationIgnored var approvalLaunchState: ApprovalLaunchState?
  /// The chat a cold start opens again once the model can back it. Any
  /// navigation, link or launch route before then wins.
  var pendingRestore: LastOpened?
  @ObservationIgnored private var isRestoring = false

  private func draftsChanged(_ old: [ChatTarget: String]) {
    guard draftStore != nil else { return }
    for target in Set(old.keys).union(drafts.keys) where old[target] != drafts[target] {
      recentDraftTargets.removeAll { $0 == target }
      if let text = drafts[target], !text.isEmpty { recentDraftTargets.insert(target, at: 0) }
    }
    draftSave?.cancel()
    draftSave = Task { @MainActor [weak self] in
      try? await Task.sleep(for: .milliseconds(300))
      guard !Task.isCancelled else { return }
      self?.saveDrafts()
    }
  }

  /// Restores saved drafts. The store is set after them, so restoring writes nothing.
  func restoreDrafts(from store: ComposerDraftStore) {
    let saved = store.load()
    drafts = saved.drafts
    recentDraftTargets = saved.recent
    draftStore = store
  }

  /// Writes pending drafts now, as the app leaves the foreground. Drafts of
  /// machines no longer paired are forgotten, in memory and on disk.
  func saveDrafts() {
    guard let draftStore else { return }
    // An empty list may only mean the machines are still loading: keep everything then.
    if let model, !model.isLoading, !model.machines.isEmpty {
      let paired = Set(model.machines.map(\.id))
      let unpaired = drafts.keys.filter { !paired.contains($0.environmentId) }
      // Removing them schedules a save, written just below.
      for target in unpaired { drafts[target] = nil }
    }
    let pending = draftSave != nil
    draftSave?.cancel()
    draftSave = nil
    guard pending || drafts.count != savedDraftCount else { return }
    draftStore.save(drafts, recent: recentDraftTargets)
    savedDraftCount = drafts.count
  }

  init(lastOpenedStore: LastOpenedStore? = nil, coordinatorPicks: CoordinatorPickStore? = nil, model: AppModel? = nil) {
    self.lastOpenedStore = lastOpenedStore
    self.coordinatorPicks = coordinatorPicks
    self.model = model
    main.onChange = { [weak self] in self?.navigated() }
  }
  var isDrawerOpen = false {
    didSet { if !isDrawerOpen { isDrawerSearching = false } }
  }
  /// The person hid the wide layout's navigation column. Remembered across
  /// launches, as in the iPad and desktop apps.
  var isSidebarCollapsed = AppRouter.savedSidebarCollapsed() {
    didSet {
      UserDefaults.standard.set(isSidebarCollapsed, forKey: AppRouter.sidebarCollapsedKey)
      if isSidebarCollapsed { isDetailCollapsed = false }
    }
  }
  static let sidebarCollapsedKey = "swc.sidebarCollapsed"
  static let panesMigratedKey = "swc.panesMigrated"
  /// Before the coordinator stayed in the column, hiding the column hid only
  /// the project list. That choice would now hide the coordinator, so the
  /// layout starts split once.
  private static func savedSidebarCollapsed() -> Bool {
    let defaults = UserDefaults.standard
    if !defaults.bool(forKey: panesMigratedKey) {
      defaults.set(true, forKey: panesMigratedKey)
      defaults.set(false, forKey: sidebarCollapsedKey)
    }
    return defaults.bool(forKey: sidebarCollapsedKey)
  }
  /// The person gave the coordinator column the whole width. Remembered, and
  /// ended by opening a thread, which needs the screen beside it.
  var isDetailCollapsed = UserDefaults.standard.bool(forKey: AppRouter.detailCollapsedKey) {
    didSet { UserDefaults.standard.set(isDetailCollapsed, forKey: AppRouter.detailCollapsedKey) }
  }
  static let detailCollapsedKey = "swc.detailCollapsed"
  /// The thread on screen when the coordinator took the whole width. Any
  /// other thread arriving, by a link or a launch route, shows beside it.
  private var collapsedBeside: SidebarItem?
  /// The pane switch's choice, over the two remembered flags.
  var widePanes: WidePanes {
    get { isSidebarCollapsed ? .detail : isDetailCollapsed ? .column : .both }
    set {
      isSidebarCollapsed = newValue == .detail
      isDetailCollapsed = newValue == .column
    }
  }

  /// The coordinator column takes the whole width: chosen, still the same
  /// screen beside it, and a coordinator in the column.
  func showsColumnOnly(in model: AppModel) -> Bool {
    guard isDetailCollapsed, besideCoordinator(in: model) != nil else { return false }
    return showsThreadsBeside(in: model) || (collapsedBeside != nil && collapsedBeside == sidebarSelection(in: model))
  }

  /// Picks the panes from the switch.
  func choosePanes(_ panes: WidePanes, in model: AppModel) {
    collapsedBeside = panes == .column ? sidebarSelection(in: model) : nil
    widePanes = panes
  }
  /// Beside an open thread, the wide column holds the thread's coordinator
  /// rather than the project's threads. The person's last choice stays.
  var showsCoordinatorBeside = UserDefaults.standard.object(forKey: AppRouter.coordinatorBesideKey) == nil
    || UserDefaults.standard.bool(forKey: AppRouter.coordinatorBesideKey) {
    didSet { UserDefaults.standard.set(showsCoordinatorBeside, forKey: AppRouter.coordinatorBesideKey) }
  }
  static let coordinatorBesideKey = "swc.coordinatorBeside"
  /// The machine picked in the column's switcher. It changes only the column,
  /// so the thread beside it stays open.
  var chosenCoordinator: ProjectRef?
  /// The person went back to all projects. Opening a chat ends it, so the
  /// column and the screen beside it are always about the same project.
  var sidebarShowsAllProjects = false
  /// The machine chip chosen in the wide list; nil shows every machine.
  var sidebarMachine: String?
  /// The thread a link opened directly. Nothing opened it, so the root chat
  /// says nothing about whose coordinator belongs beside it.
  private var linkedThread: ThreadRef?
  /// Search replaces the drawer list. Closing the drawer ends it.
  var isDrawerSearching = false
  /// The drawer leaves the view tree when it closes; where its list was
  /// scrolled and which parts were unfolded live here, so opening it again
  /// shows the list as it was left instead of folded at the top.
  var drawerFolds = DrawerFolds()
  @ObservationIgnored var drawerScrollOffset: CGFloat = 0
  var sheet: SheetRoute?
  var toast: WeaveToastMessage?
  /// Unsent composer text per conversation. Saved shortly after each change when
  /// the router has a draft store, so it survives the app being ended.
  var drafts: [ChatTarget: String] = [:] {
    didSet { draftsChanged(oldValue) }
  }
  /// nil in tests and sample data, so they never write drafts to disk.
  @ObservationIgnored var draftStore: ComposerDraftStore?
  @ObservationIgnored private var draftSave: Task<Void, Never>?
  @ObservationIgnored private var recentDraftTargets: [ChatTarget] = []
  @ObservationIgnored private var savedDraftCount = -1
  /// Pictures waiting in each chat's composer. They survive leaving the chat, as text does.
  var attachmentDrafts: [ChatTarget: [OutgoingImage]] = [:]
  /// Model options chosen in each chat's composer, sent with its next message.
  var optionDrafts: [ChatTarget: [ModelOption]] = [:]
  /// A model picked in each chat's composer, sent with its next message.
  var modelDrafts: [ChatTarget: ModelSelection] = [:]
  /// Every model picked in each chat, newest first, for their names
  /// and logos once the machine stops listing them.
  var pickedModels: [ChatTarget: [ModelChoice]] = [:]
  /// A model each chat sent that its thread does not run on yet (a queued
  /// message switches it when its run starts), so later messages keep it.
  var sentModels: [ChatTarget: SentModel] = [:]
  /// The latest send from each chat, so a failed earlier send does not put
  /// its drafts back over a later one.
  var lastSendIds: [ChatTarget: UUID] = [:]
  private(set) var pendingPhotoBatches: [ChatTarget: Int] = [:]

  func beginPhotoBatch(for target: ChatTarget) {
    pendingPhotoBatches[target, default: 0] += 1
  }

  func finishPhotoBatch(for target: ChatTarget) {
    let count = pendingPhotoBatches[target, default: 0]
    pendingPhotoBatches[target] = count > 1 ? count - 1 : nil
  }

  /// A pairing link from a deep link, picked up by the pairing screen.
  var pairPrefill: String?
  /// Set by a launch argument; cleared when the person picks an appearance.
  var appearanceOverride: AppearancePreference?
  /// Waits until the model has data, then opens the screen.
  var pendingLaunchRoute: LaunchRoute?
  /// The chat whose composer takes focus when it appears.
  var pendingComposerFocus: ChatTarget?
  /// A device viewer a launch argument opens over its thread.
  var pendingDeviceViewer: DeviceViewerRoute?

  /// Shows a chat at the root of the main stack and closes the drawer.
  func open(_ target: ChatTarget) {
    openExact(remembered(target))
  }

  func openExact(_ target: ChatTarget) {
    sidebarShowsAllProjects = false
    linkedThread = nil
    if target.threadRef == nil { chosenCoordinator = nil } else { isDetailCollapsed = false }
    root = target
    main.path = []
    isDrawerOpen = false
  }

  /// A project opened by its row shows the machine picked last time, as on
  /// the desktop; a copy opened by name stays that copy.
  private func remembered(_ target: ChatTarget) -> ChatTarget {
    guard case let .project(ref) = target, let model, let project = model.project(ref),
          project.ref == ref, let pick = defaultCoordinator(for: project) else { return target }
    return .project(pick)
  }

  func defaultCoordinator(for project: ProjectSummary) -> ProjectRef? {
    // A linked Persi's choice lives with the seat the phone talks to, so the
    // row, a restore and a new chat all follow it (see `AideLink.talkSeat`).
    if project.isLinkedAide {
      guard let ref = project.logicalProjectId.flatMap({ model?.aideSeatPicks[$0] }), project.contains(ref) else { return nil }
      return ref
    }
    if let coordinatorPicks { return coordinatorPicks.pick(for: project) }
    guard let ref = samplePicks[CoordinatorPickStore.projectKey(project)], project.contains(ref) else { return nil }
    return ref
  }

  func clearCoordinatorDefault(for project: ProjectSummary) {
    if project.isLinkedAide, let link = project.logicalProjectId {
      model?.engine.chooseAideSeat(nil, link: link)
      return
    }
    coordinatorPicks?.clear(for: project)
    samplePicks[CoordinatorPickStore.projectKey(project)] = nil
  }

  /// Explicitly make this the default and show it now.
  func chooseCoordinator(_ ref: ProjectRef, besideThread: Bool, in model: AppModel) {
    guard let project = model.project(ref),
          project.members.contains(where: { $0.ref == ref && !$0.isUnreached }) else { return }
    if project.isLinkedAide, let link = project.logicalProjectId { model.engine.chooseAideSeat(ref, link: link) }
    else if let coordinatorPicks { coordinatorPicks.save(ref, for: project) }
    else { samplePicks[CoordinatorPickStore.projectKey(project)] = ref }
    viewCoordinator(ref, besideThread: besideThread)
  }

  /// Persi's seats are `.aide` chats, never projects: a project target for
  /// one is in no list and would fall back to the landing.
  func viewCoordinator(_ ref: ProjectRef, besideThread: Bool) {
    let aide = model?.isAideSeat(ref) == true
    // An offline seat has no chat to show. Store the seat that answers, so
    // the chat does not jump to the first one when its machine is back.
    let ref = aide ? model?.project(ref)?.aideSeat(showing: ref) ?? ref : ref
    guard besideThread else { return openExact(aide ? .aide(ref) : .project(ref)) }
    chosenCoordinator = ref
    if aide {
      // Persi behind the thread is the screen shown on folding, as below.
      if let model, case let .aide(current)? = landing(in: model), model.project(current)?.contains(ref) == true {
        root = .aide(ref)
      }
      return
    }
    // A project behind the thread is also the screen shown on folding.
    // Change only that root. Never pop or replace the adjacent thread.
    if let model, case let .project(current)? = landing(in: model), model.project(current)?.contains(ref) == true {
      root = .project(ref)
    }
  }

  /// Pushes a screen onto the main stack and closes the drawer.
  func push(_ route: Route) {
    if case let .chat(target) = route {
      sidebarShowsAllProjects = false
      if target.threadRef != nil { isDetailCollapsed = false }
    }
    main.path.append(route)
    isDrawerOpen = false
  }

  /// The sidebar row of the screen that is showing, if it has one.
  func sidebarSelection(in model: AppModel) -> SidebarItem? {
    if main.path.isEmpty { return landing(in: model).map(SidebarItem.chat) }
    if main.path.count == 1, case let .machine(id) = main.path[0] { return .machine(id) }
    if case let .chat(target)? = main.path.last { return .chat(target) }
    return nil
  }

  /// The coordinator beside the thread on screen. A subagent's child or an
  /// archived thread is in no list, so the walk falls back to the chat it was
  /// opened from. A screen that is not about a project, or a link with no
  /// opener, ends the walk with no coordinator.
  func openThreadCoordinator(in model: AppModel) -> ChatTarget? {
    guard case .chat(.thread)? = sidebarSelection(in: model) else { return nil }
    for route in main.path.reversed() {
      switch route {
      case let .chat(target):
        if let coordinator = coordinator(openedFrom: target, in: model) { return coordinator }
      case let .overview(ref):
        return coordinator(openedFrom: model.isAideSeat(ref) ? .aide(ref) : .project(ref), in: model)
      default:
        return nil
      }
    }
    if let linkedThread, main.path.first == .chat(.thread(linkedThread)) { return nil }
    return landing(in: model).flatMap { coordinator(openedFrom: $0, in: model) }
  }

  private func coordinator(openedFrom target: ChatTarget, in model: AppModel) -> ChatTarget? {
    switch target {
    case let .thread(ref):
      return coordinator(ofThread: ref, in: model)
    case let .project(ref):
      if let chosen = chosenCoordinator, model.project(ref)?.contains(chosen) == true { return .project(chosen) }
      return target
    case let .aide(ref):
      return model.project(ref).map { aideChat(of: $0) } ?? target
    }
  }

  /// Persi's chat for a row: the seat already at the root when it is one of
  /// the row's and still reachable, else the seat the phone talks to.
  private func aideChat(of row: ProjectSummary) -> ChatTarget {
    // A seat viewed from the switcher beside a thread stays beside it.
    if let chosen = chosenCoordinator, row.contains(chosen) { return .aide(row.aideSeat(showing: chosen)) }
    if case let .aide(shown)? = root, row.contains(shown) { return .aide(row.aideSeat(showing: shown)) }
    return .aide(row.ref)
  }

  /// Whether Persi's row is the chat at the root, on whichever of its seats.
  func showsAide(_ row: ProjectSummary, in model: AppModel) -> Bool {
    guard case let .aide(shown)? = landing(in: model) else { return false }
    return row.contains(shown)
  }

  /// Persi for Persi's threads; otherwise the machine picked in the switcher, the
  /// project's active coordinator, or the thread's own machine. A group's
  /// leading copy is not used: it follows activity, so the chat could change
  /// machines under someone typing.
  private func coordinator(ofThread ref: ThreadRef, in model: AppModel) -> ChatTarget? {
    guard let projectRef = model.thread(ref)?.projectRef,
          let project = model.project(projectRef),
          !project.archived else { return nil }
    if model.isAideSeat(project.ref) { return aideChat(of: project) }
    if let chosen = chosenCoordinator, project.contains(chosen) { return .project(chosen) }
    if case let .project(chosen)? = root, project.contains(chosen) { return .project(chosen) }
    if let pick = defaultCoordinator(for: project) { return .project(pick) }
    if let active = project.members.first(where: \.isCoordinator) { return .project(active.ref) }
    return .project(projectRef)
  }

  /// The coordinator a thread's "Thread in …" line goes back to: the one the
  /// walk from the open thread finds, which is the one beside it on a wide
  /// screen; otherwise the project's coordinator by the rules above, so a
  /// linked project opens its active copy even on another machine.
  func coordinator(returningFrom ref: ThreadRef, in model: AppModel) -> ChatTarget? {
    if sidebarSelection(in: model) == .chat(.thread(ref)), let open = openThreadCoordinator(in: model) { return open }
    return coordinator(ofThread: ref, in: model)
  }

  /// Shows the coordinator a thread came from. On a wide screen it is
  /// already in the column beside the thread: the column comes back if hidden
  /// and its composer takes focus. Otherwise the stack goes back to it if it is underneath, or
  /// it opens at the root.
  func returnToCoordinator(from ref: ThreadRef, on nav: StackNavigator, wide: Bool, in model: AppModel) {
    guard let coordinator = coordinator(returningFrom: ref, in: model) else { return }
    if wide, nav === main, besideCoordinator(in: model) == coordinator {
      if widePanes == .detail { choosePanes(.both, in: model) }
      pendingComposerFocus = coordinator
      return
    }
    if let index = nav.path.lastIndex(of: .chat(coordinator)) {
      nav.path.removeSubrange((index + 1)...)
      return
    }
    if nav === main, !main.path.isEmpty, (root ?? landing(in: model)) == coordinator {
      main.path = []
      return
    }
    openExact(coordinator)
  }

  /// Opens a thread from a chat, unless it is already the one on screen: a
  /// coordinator's transcript now sits beside the threads it links to.
  func pushThread(_ ref: ThreadRef, on nav: StackNavigator, in model: AppModel) {
    if nav === main, sidebarSelection(in: model) == .chat(.thread(ref)) { return }
    if nav === main {
      sidebarShowsAllProjects = false
      isDetailCollapsed = false
    }
    nav.push(.chat(.thread(ref)))
  }

  /// The coordinator the wide column shows right now; nil shows the project list.
  /// It stays on the left whether or not one of its threads is open.
  func besideCoordinator(in model: AppModel) -> ChatTarget? {
    guard showsCoordinatorBeside, !sidebarShowsAllProjects, !isDrawerSearching else { return nil }
    return openThreadCoordinator(in: model) ?? landingCoordinator(in: model)
  }

  /// With no thread open, the coordinator on screen moves into the column, so
  /// the screen beside it holds its threads.
  func landingCoordinator(in model: AppModel) -> ChatTarget? {
    guard main.path.isEmpty, let landing = landing(in: model), landing.threadRef == nil else { return nil }
    return coordinator(openedFrom: landing, in: model)
  }

  /// The screen beside the column lists the coordinator's threads.
  func showsThreadsBeside(in model: AppModel) -> Bool {
    besideCoordinator(in: model) != nil && landingCoordinator(in: model) != nil
  }

  /// The project the wide list is scoped to; nil shows every project. A screen
  /// that belongs to no project, or a thread in no list, keeps the scope of the
  /// chat it was opened from.
  func sidebarScope(in model: AppModel) -> ProjectRef? {
    guard !sidebarShowsAllProjects else { return nil }
    if let project = followedProject(in: model) { return project }
    // Persi's own chat shows the whole tree, except beside Persi's
    // coordinator: there the screen holds Persi's own threads.
    if showsCoordinatorBeside, !isDrawerSearching, case let .aide(ref)? = landingCoordinator(in: model) { return model.project(ref)?.ref ?? ref }
    return nil
  }

  /// The project of the chat on screen.
  func followedProject(in model: AppModel) -> ProjectRef? {
    for route in main.path.reversed() {
      switch route {
      case let .chat(.thread(thread)):
        if let project = model.thread(thread)?.projectRef { return listScope(of: project, aideThreads: true, in: model) }
      case .chat(.aide):
        return nil
      case let .chat(.project(project)), let .overview(project):
        return listScope(of: project, in: model)
      default:
        continue
      }
    }
    switch landing(in: model) {
    case let .project(project)?: return listScope(of: project, in: model)
    case let .thread(thread)?: return model.thread(thread)?.projectRef.flatMap { listScope(of: $0, aideThreads: true, in: model) }
    case .aide?, nil: return nil
    }
  }

  /// The row a project's chats scope the list to. Persi's own chat is the
  /// home screen and keeps the whole tree; one of its threads lists Persi's
  /// threads, as a project's thread lists the project's.
  private func listScope(of project: ProjectRef, aideThreads: Bool = false, in model: AppModel) -> ProjectRef? {
    guard let row = model.project(project) else { return nil }
    if model.isAideSeat(row.ref), !aideThreads { return nil }
    return row.ref
  }

  /// The machine chip in force: nil once its machine is gone or is the only one
  /// left, so no filter outlives the chips that clear it.
  func activeSidebarMachine(in model: AppModel) -> String? {
    guard let sidebarMachine, model.machines.count > 1, model.machine(sidebarMachine) != nil else { return nil }
    return sidebarMachine
  }

  /// The threads the wide list shows, by the last thing asked of them, so a
  /// status change or streamed update never moves a row. The machine chip
  /// belongs to the top level.
  func sidebarThreads(in model: AppModel) -> [ThreadSummary] {
    let scope = sidebarScope(in: model)
    let threads = scope.map { model.threads(in: $0) } ?? model.recentThreads
    let machine = scope == nil ? activeSidebarMachine(in: model) : nil
    return threads
      .filter { !$0.isResolved && (machine == nil || $0.ref.environmentId == machine) }
      .sorted {
        if $0.isPinned != $1.isPinned { return $0.isPinned }
        if $0.activityAt != $1.activityAt { return $0.activityAt > $1.activityAt }
        return ($0.ref.environmentId, $0.ref.threadId) < ($1.ref.environmentId, $1.ref.threadId)
      }
  }

  /// Goes into a project from the list. Its coordinator comes up beside it,
  /// unless one of its chats is already there.
  func showProject(_ project: ProjectRef, in model: AppModel) {
    sidebarShowsAllProjects = false
    guard followedProject(in: model) != project else { return }
    open(.project(project))
  }

  /// Shows a sidebar row in the detail column.
  func select(_ item: SidebarItem) {
    switch item {
    case let .chat(target): open(target)
    case let .machine(id):
      main.path = [.machine(id)]
      isDrawerOpen = false
    }
  }

  /// Opens Persi, or the composer of the current project when there is no
  /// Persi, with the composer focused.
  func startNewChat(in model: AppModel) {
    let target: ChatTarget?
    if let seat = openAideSeat(in: model) {
      // With a machine's Persi, or one of its threads, open, a new chat stays
      // with that Persi: on its machine, or for a linked one on the seat the
      // phone talks to.
      target = .aide(model.project(seat)?.ref ?? seat)
    } else if let aide = model.aide, !aide.archived {
      target = .aide(aide.ref)
    } else if let current = landing(in: model), current.projectRef != nil {
      target = current
    } else {
      target = model.projects.first(where: { !$0.archived && !$0.isAutomated }).map { .project($0.ref) }
    }
    guard let target else {
      isDrawerOpen = false
      return
    }
    pendingComposerFocus = target
    open(target)
  }

  func showError(_ error: any Error) {
    toast = WeaveToastMessage(error.localizedDescription, kind: .fail)
  }

  /// The live Persi seat the root chat belongs to: the seat itself or one of its threads.
  func openAideSeat(in model: AppModel) -> ProjectRef? {
    let ref: ProjectRef? = switch landing(in: model) {
    case let .aide(ref)?: ref
    case let .thread(thread)?: model.thread(thread)?.projectRef
    default: nil
    }
    guard let ref, model.isAideSeat(ref), model.project(ref)?.archived == false else { return nil }
    return ref
  }

  /// The chat to show at the root right now.
  func landing(in model: AppModel) -> ChatTarget? {
    if let root, Self.isValid(root, in: model) { return Self.onShownSeat(root, in: model) }
    // A saved chat shows as soon as it is in, whatever else is still loading;
    // until then the screen shows loading, not Persi.
    if let saved = pendingRestore, model.isLoading {
      if case let .thread(ref) = saved.root { return model.thread(ref) != nil ? saved.root : nil }
      return Self.isValid(saved.root, in: model) ? Self.onTalkSeat(saved.root, in: model) : nil
    }
    return Self.defaultLanding(aide: model.aide, projects: model.projects).map(remembered)
  }

  /// A linked Persi's open chat stays on the seat it shows while that machine
  /// is reachable, so it never changes machines under someone typing; once
  /// the machine is offline it moves to the seat the phone talks to.
  static func onShownSeat(_ target: ChatTarget, in model: AppModel) -> ChatTarget {
    guard case let .aide(ref) = target, let row = model.project(ref) else { return target }
    return .aide(row.aideSeat(showing: ref))
  }

  /// Persi opened afresh (a cold start, its row, a new chat) is on the seat
  /// the phone talks to, whichever seat was shown last.
  static func onTalkSeat(_ target: ChatTarget, in model: AppModel) -> ChatTarget {
    guard case let .aide(ref) = target, let row = model.project(ref), row.kind == .personal else { return target }
    return .aide(row.ref)
  }

  /// A linked Persi beside an open thread keeps the seat it shows from the
  /// moment the thread opens, so a chosen machine coming back does not change
  /// the column under someone typing.
  func pinAideSeatBesideThread(in model: AppModel) {
    guard pendingRestore == nil, !model.isLoading else { return }
    let beside = openThreadCoordinator(in: model)
    if let chosen = chosenCoordinator {
      // The pin ends with the thread it was beside: once no thread is open,
      // or the open one is a project's, Persi opens on the seat it talks to.
      guard model.project(chosen)?.isLinkedAide == true else { return }
      let threadOpen = root?.threadRef != nil || main.path.contains { route in
        if case let .chat(target) = route { return target.threadRef != nil }
        return false
      }
      if case .project? = beside { chosenCoordinator = nil } else if !threadOpen { chosenCoordinator = nil }
      return
    }
    guard case let .aide(shown)? = beside, model.project(shown)?.isLinkedAide == true else { return }
    chosenCoordinator = shown
  }

  /// Makes the seat a linked Persi shows the root, so the chat stays on it
  /// when the seat the phone talks to changes while its own machine is still
  /// reachable. Called when Persi's rows change; never counts as navigating.
  func settleAideSeat(in model: AppModel) {
    pinAideSeatBesideThread(in: model)
    // A seat viewed beside a thread settles the same way: once its machine is
    // offline the column shows the seat that answers, and stays on it when
    // the first machine is back.
    if let chosen = chosenCoordinator, let row = model.project(chosen), row.isLinkedAide {
      let seat = row.aideSeat(showing: chosen)
      if seat != chosen { chosenCoordinator = seat }
    }
    guard pendingRestore == nil, !model.isLoading, case let .aide(shown)? = landing(in: model),
          root != .aide(shown), model.project(shown)?.isLinkedAide == true else { return }
    isRestoring = true
    root = .aide(shown)
    isRestoring = false
  }

  /// Persi when it exists, otherwise the first of the person's own projects.
  static func defaultLanding(aide: ProjectSummary?, projects: [ProjectSummary]) -> ChatTarget? {
    if let aide, !aide.archived { return .aide(aide.ref) }
    if let first = projects.first(where: { !$0.archived && !$0.isAutomated }) {
      // Only an automatic landing may prefer a linked project. A named
      // checkout, restored chat or thread always keeps its own destination.
      let linked = first.linkedAlternatives(to: first.ref, in: projects)
      if linked.count == 1, let preferred = linked.first, !first.isPinned, preferred.members.contains(where: \.isCoordinator) {
        return .project(preferred.ref)
      }
      return .project(first.ref)
    }
    return nil
  }

  static func isValid(_ target: ChatTarget, in model: AppModel) -> Bool {
    switch target {
    case let .aide(ref): model.project(ref).map { model.isAideSeat(ref) && !$0.archived } ?? false
    case let .project(ref): model.projects.contains { $0.contains(ref) && !$0.archived }
    case let .thread(ref): model.machine(ref.environmentId) != nil
    }
  }

  func handle(_ link: DeepLink) {
    dropPendingRestore()
    sheet = nil
    isDrawerOpen = false
    switch link {
    case let .pair(prefill):
      pairPrefill = prefill
      main.path = [.pair]
    case let .thread(ref):
      openLink(to: ref)
    case .talk:
      // A voice turn runs over whatever is on screen (AppBootstrap.handle).
      break
    }
  }

  private func openLink(to ref: ThreadRef) {
    sidebarShowsAllProjects = false
    linkedThread = ref
    main.path = [.chat(.thread(ref))]
  }

  /// Opens the launch-argument screen once the model can back it. Returns
  /// true when there is nothing left to do.
  @discardableResult
  func applyLaunchRoute(in model: AppModel) -> Bool {
    guard let route = pendingLaunchRoute else { return true }
    dropPendingRestore()
    switch route {
    case .settings:
      sheet = .globalSettings
    case .pair:
      main.path = [.pair]
    case .machines:
      guard !model.machines.isEmpty || !model.isLoading else { return false }
      main.path = [.machines]
    case .drawer, .search:
      guard !model.isLoading else { return false }
      if !model.machines.isEmpty {
        isDrawerOpen = true
        isDrawerSearching = route == .search
      }
    case .device:
      guard !model.isLoading else { return false }
      guard let (machineId, devices) = model.devices.first(where: { !$0.value.sessions.isEmpty }) else { return !model.devices.isEmpty }
      let session = devices.sessions[0]
      if let threadId = session.threadIds.first {
        openLink(to: ThreadRef(environmentId: machineId, threadId: threadId))
      }
      pendingDeviceViewer = DeviceViewerRoute(machineId: machineId, key: session.id)
    case .overview, .projectSettings, .thread, .coordinator, .orchestrator:
      guard !model.isLoading else { return false }
      let first = model.projects.first { !$0.archived && !$0.isAutomated }
      let project = first?.ref ?? model.aide?.ref
      switch route {
      case .overview:
        if let project { main.path = [.overview(project)] }
      case .projectSettings:
        if let project { sheet = .projectSettings(project) }
      // Switching orchestrators changes the root chat, as the switcher does.
      case .coordinator:
        if let first { open(.project(first.ref)) }
      case .orchestrator:
        if let first { open(.project(first.members.first { !$0.isCoordinator }?.ref ?? first.ref)) }
      default:
        let threads = model.recentThreads
        if let thread = threads.first(where: { $0.activity == .needsYou }) ?? threads.first {
          openLink(to: thread.ref)
        }
      }
    }
    pendingLaunchRoute = nil
    return true
  }

  // MARK: - Last opened

  /// The person or a link moved: a restore still waiting is dropped, and the
  /// new place is saved.
  private func navigated() {
    guard !isRestoring, lastOpenedStore != nil else { return }
    dropPendingRestore()
    saveLastOpened()
  }

  /// Writes only when a restore is waiting, so routers without one never
  /// invalidate the views that read it.
  private func dropPendingRestore() {
    if pendingRestore != nil { pendingRestore = nil }
  }

  /// The root chat and the thread on top of it. With no root, a thread on top
  /// is saved over the default landing it was opened from; the default landing
  /// alone is not saved, since a cold start lands there anyway. Nothing is
  /// written while a restore still waits, so it is never lost to a half-loaded
  /// screen.
  private func saveLastOpened() {
    guard let lastOpenedStore, pendingRestore == nil else { return }
    let thread = main.path.reversed().lazy.compactMap { route -> ThreadRef? in
      if case let .chat(.thread(ref)) = route { ref } else { nil }
    }.first
    if let root {
      lastOpenedStore.save(LastOpened(root: root, thread: thread))
    } else if let thread {
      let landing = model.flatMap { Self.defaultLanding(aide: $0.aide, projects: $0.projects) }
      lastOpenedStore.save(landing.map { LastOpened(root: $0, thread: thread) } ?? LastOpened(root: .thread(thread), thread: nil))
    } else {
      lastOpenedStore.save(nil)
    }
  }

  /// Opens the saved chat as soon as the model can back it, then the thread on
  /// top of it once that thread's machine can say whether it is still there.
  /// A chat or thread that is gone is forgotten, so the default landing shows;
  /// one whose machine's list has not arrived is kept for the next launch.
  /// Loading ending never strands a restore: a thread a machine has not
  /// listed yet opens by its ref, and its screen shows the machine's state.
  /// Returns true when there is nothing left to do.
  @discardableResult
  func applyRestore(in model: AppModel) -> Bool {
    guard let saved = pendingRestore else { return true }
    // The person opened the drawer or a sheet while the saved chat was
    // loading: they are choosing something else. Restoring now closed the
    // drawer under them and its list came back at the top.
    if isDrawerOpen || sheet != nil {
      pendingRestore = nil
      return true
    }
    if root != Self.onTalkSeat(saved.root, in: model) {
      switch Self.restoreState(of: saved.root, in: model) {
      case .waiting:
        return false
      case .gone:
        pendingRestore = nil
        let machine = saved.root.environmentId
        if model.machine(machine) == nil || !model.unloadedShells.contains(machine) { lastOpenedStore?.save(nil) }
        return true
      case .ready:
        isRestoring = true
        openExact(Self.onTalkSeat(saved.root, in: model))
        isRestoring = false
      }
    }
    if let thread = saved.thread, saved.root != .thread(thread) {
      switch model.threadExists(thread) {
      case nil where model.isLoading:
        return false
      case false?:
        break
      default:
        isRestoring = true
        pushThread(thread, on: main, in: model)
        isRestoring = false
      }
    }
    pendingRestore = nil
    saveLastOpened()
    return true
  }

  private enum RestoreState { case ready, waiting, gone }

  /// A saved project or Persi waits for loading to end; a saved thread, for its
  /// machine to say whether it is still there.
  private static func restoreState(of target: ChatTarget, in model: AppModel) -> RestoreState {
    if case let .thread(ref) = target {
      switch model.threadExists(ref) {
      case true?: return .ready
      case false?: return .gone
      case nil: return model.isLoading ? .waiting : .ready
      }
    }
    if isValid(target, in: model) { return .ready }
    return model.isLoading ? .waiting : .gone
  }
}

/// A model a chat sent, with the thread's selection and latest run start when
/// it did. It counts only while both are unchanged: once a queued run starts,
/// or anyone changes the thread's model, it is spent for good.
struct SentModel: Equatable {
  let id = UUID()
  var selection: ModelSelection
  var threadWas: ModelSelection?
  var runStartedBefore: Date?
}

/// The drawer's "Show all" and folded sections.
struct DrawerFolds: Equatable {
  var allProjects = false
  var allRecents = false
  var automated = false
  var archived = false
}
