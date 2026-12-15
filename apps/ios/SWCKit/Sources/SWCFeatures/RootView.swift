import SwiftUI
import SWCSync
import Weave

/// The whole app, on the model it was given or, until the person leaves it,
/// on sample data they chose to explore before pairing a machine.
public struct RootView: View {
  let model: AppModel
  @State private var sample: AppModel?

  public init(model: AppModel) {
    self.model = model
  }

  public var body: some View {
    if let sample {
      AppScreens(model: sample)
        .environment(\.sampleData, SampleDataMode(isActive: true, exit: { leaveSample() }))
        .transition(.opacity)
    } else {
      AppScreens(model: model)
        .environment(\.sampleData, SampleDataMode(isActive: false, enter: { exploreSample() }))
        .transition(.opacity)
    }
  }

  private func exploreSample() {
    withAnimation(.easeInOut(duration: 0.25)) { sample = AppBootstrap.makeSampleModel(beside: model) }
  }

  private func leaveSample() {
    guard let current = sample else { return }
    withAnimation(.easeInOut(duration: 0.25)) {
      sample = nil
    } completion: {
      AppBootstrap.release(current)
    }
  }
}

/// Drawer, main navigation stack, sheets and toasts for one model.
private struct AppScreens: View {
  let model: AppModel
  @State private var router: AppRouter
  @State private var keyboardInset: CGFloat = 0
  @Environment(\.sampleData) private var sampleData
  @Environment(\.headerTopPadding) private var headerTopPadding

  init(model: AppModel) {
    self.model = model
    self._router = State(initialValue: AppBootstrap.router(for: model))
  }

  var body: some View {
    // The sample data bar sits above everything, drawer included, so the
    // screens below it start under it.
    VStack(spacing: 0) {
      if sampleData.isActive { SampleDataBar(onExit: sampleData.exit) }
      ApprovalCodesBlock(placement: .screen)
      WaitingDeviceLinks()
      screens
    }
    .sheet(item: $router.sheet) { sheet in
      SheetHost(sheet: sheet)
        .environment(model)
        .environment(router)
        .environment(router.main)
    }
    // A sheet covers this overlay, so while one is up the sheet shows the toast.
    .weaveToast(Binding(get: { router.sheet == nil ? router.toast : nil }, set: { router.toast = $0 }))
    .linkedMachinesPrompt()
    .environment(model)
    .environment(router)
    .environment(router.main)
    .weaveTheme(appearance: currentAppearance.rawValue)
    .task(id: launchKey) {
      router.applyLaunchRoute(in: model)
      router.applyRestore(in: model)
      router.settleAideSeat(in: model)
    }
    // A linked Persi's open chat stays on the seat it shows (see `settleAideSeat`).
    .onChange(of: model.aideSeats) { router.settleAideSeat(in: model) }
    .onChange(of: router.main.path) { router.pinAideSeatBesideThread(in: model) }
    .onChange(of: router.root) { router.pinAideSeatBesideThread(in: model) }
  }

  /// The drawer and the main stack. At regular width with room for both,
  /// the drawer becomes a persistent column holding the native sidebar;
  /// otherwise it is the modal drawer. The main stack is the same subtree in
  /// both, so a fold or rotation keeps its navigation, draft, focus and
  /// scroll. The drawer clips the main screen to its own frame, so it fills
  /// the space and the stack is inset by the real safe area (keyboard
  /// included). The canvas behind the stack then reaches under the status bar
  /// and home indicator, and the stack's frame never overlaps an unsafe area.
  private var screens: some View {
    @Bindable var router = router
    @Bindable var main = router.main
    return GeometryReader { proxy in
      let insets = EdgeInsets(
        top: proxy.safeAreaInsets.top, leading: proxy.safeAreaInsets.leading,
        bottom: max(proxy.safeAreaInsets.bottom, keyboardInset), trailing: proxy.safeAreaInsets.trailing
      )
      let chatColumn = router.besideCoordinator(in: model) != nil
      DrawerContainer(isOpen: $router.isDrawerOpen, isCollapsed: $router.isSidebarCollapsed, isChatColumn: chatColumn, isContentCollapsed: router.showsColumnOnly(in: model), edgeSwipeEnabled: main.path.isEmpty && !model.machines.isEmpty, sceneInsets: insets) {
        NavigationColumn()
      } content: {
        NavigationStack(path: $main.path) {
          RootContent()
            .hiddenUnderDrawer()
            .navigationDestination(for: Route.self) { RouteDestination(route: $0).hiddenUnderDrawer() }
        }
        .background(Color.weave.canvas)
      }
      .environment(\.headerTopPadding, insets.hasStatusRail ? WeaveSize.statusRailHeaderTop : headerTopPadding)
      .background { KeyboardInsetReader { keyboardInset = $0 } }
      .ignoresSafeArea()
    }
  }

  private var currentAppearance: AppearancePreference { router.appearanceOverride ?? model.appearance }

  /// Changes when the data a launch route or the last opened chat waits for arrives.
  private var launchKey: String {
    "\(model.isLoading)-\(model.machines.count)-\(model.projects.count)-\(model.recentThreads.count)-\(model.unloadedShells.count)"
  }
}

/// Navigation beside or over the main stack: the open thread's coordinator or
/// a native sidebar list in the persistent column, the phone drawer when it is
/// modal. The coordinator keeps the main stack's navigator from the
/// environment, so a thread it opens lands on the right.
private struct NavigationColumn: View {
  @Environment(\.isNavigationSidebarVisible) private var persistent
  @Environment(AppModel.self) private var model
  @Environment(AppRouter.self) private var router

  var body: some View {
    if persistent {
      if let coordinator = router.besideCoordinator(in: model) {
        NavigationStack {
          ChatView(target: coordinator)
            .environment(\.isBesideCoordinator, true)
            .fillsDrawerWidth()
        }
      } else {
        NavigationStack { SidebarView().fillsDrawerWidth() }
      }
    } else {
      DrawerView()
    }
  }
}

/// The screen at the root of the main stack. On a wide screen it is the
/// threads of the coordinator in the column, shown or hidden, so the
/// coordinator stays put while a thread opens and closes beside it.
private struct RootContent: View {
  @Environment(AppModel.self) private var model
  @Environment(AppRouter.self) private var router
  @Environment(\.isWideLayout) private var wide

  var body: some View {
    if model.machines.isEmpty {
      if model.isLoading { LoadingView() } else { PairWelcomeView() }
    } else if wide, router.showsThreadsBeside(in: model) {
      SidebarView()
        .environment(\.isThreadsPane, true)
    } else if let target = router.landing(in: model) {
      ChatView(target: target)
    } else if model.isLoading || model.machines.contains(where: \.isSettling) {
      // A machine still on its first attempt is connecting, not offline.
      LoadingView()
    } else if !model.allMachinesLoaded {
      // An offline machine may hold Persi and the projects.
      OfflineMachinesView()
    } else {
      SetUpAideView()
    }
  }
}

struct RouteDestination: View {
  let route: Route

  var body: some View {
    switch route {
    case let .chat(target): ChatView(target: target, isPushed: true)
    case let .overview(project): ProjectOverviewView(project: project)
    case .machines: MachinesView()
    case let .allowDevice(id): MachineDetailView(machineId: id, approvalFirst: true)
    case let .machine(id): MachineDetailView(machineId: id)
    case .pair: PairMachineView()
    case .addDevice: AddDeviceView()
    case let .repair(id): PairMachineView(expectedMachineId: id)
    }
  }
}

private struct SheetHost: View {
  let sheet: SheetRoute
  @Environment(AppModel.self) private var model
  @Environment(AppRouter.self) private var router

  var body: some View {
    let appearance = (router.appearanceOverride ?? model.appearance).rawValue
    // The block sits above the sheet's own header, which draws into the top
    // safe area, so an inset would cover its close button.
    VStack(spacing: 0) {
      ApprovalCodesBlock(placement: .sheet).weaveTheme(appearance: appearance)
      sheetContent(appearance: appearance)
    }
    .weaveToast(Binding(get: { router.toast }, set: { router.toast = $0 }))
  }

  @ViewBuilder private func sheetContent(appearance: String) -> some View {
    Group {
      switch sheet {
      case .globalSettings:
        GlobalSettingsSheet().weaveSheetStyle(appearance: appearance)
      case let .projectSettings(project):
        ProjectSettingsSheet(project: project).weaveSheetStyle(appearance: appearance)
      case let .threadInfo(thread):
        ThreadInfoSheet(thread: thread).weaveSheetStyle(appearance: appearance, detents: [.medium, .large])
      }
    }
  }
}

private struct LoadingView: View {
  @Environment(AppRouter.self) private var router
  @Environment(AppModel.self) private var model

  var body: some View {
    VStack(spacing: WeaveSpacing.s3) {
      ProgressView()
      Text("Connecting to your machines")
        .weaveFont(.callout)
        .foregroundStyle(Color.weave.muted)
      if model.connect != nil {
        WeaveButton("Persi Connect", kind: .secondary) { router.sheet = .globalSettings }
      }
      WeaveButton("Machines", kind: .secondary) { router.push(.machines) }
      WeaveButton("Settings", kind: .ghost) { router.sheet = .globalSettings }
    }
    .frame(maxWidth: .infinity, maxHeight: .infinity)
    .accessibilityElement(children: .combine)
    .screenBackground()
  }
}

/// Shown when machines are paired, none of them shows Persi or a project, and
/// at least one is offline, so they may be on that machine.
private struct OfflineMachinesView: View {
  @Environment(AppModel.self) private var model
  @Environment(AppRouter.self) private var router

  var body: some View {
    ScrollView {
      VStack(spacing: WeaveSpacing.s2) {
        EmptyState(
          systemName: "wifi.slash",
          title: title,
          message: "Persi and your projects appear when \(offline.count == 1 ? "it reconnects" : "they reconnect").",
          actionTitle: model.connect != nil ? "Persi Connect" : offline.contains(where: \.canRetryConnection) ? "Reconnect" : nil,
          action: model.connect != nil ? { router.sheet = .globalSettings } : reconnect
        )
        if model.connect != nil, offline.contains(where: \.canRetryConnection) {
          WeaveButton("Reconnect", kind: .secondary, action: reconnect)
        }
        WeaveButton("Machines", kind: .ghost) { router.push(.machines) }
      }
      .padding(.top, WeaveSpacing.s8 * 2)
      .frame(maxWidth: .infinity)
    }
    .screenChrome {
      ScreenHeader {
        MenuButton()
      } center: {
        HeaderTitle(title: "Persi")
      } trailing: {
        EmptyView()
      }
    }
  }

  private var offline: [MachineSummary] { model.machines.filter { !$0.status.isOnline } }

  private var title: String {
    if offline.count == 1 {
      return offline[0].recoveryTitle
    }
    return offline.count == model.machines.count ? "Your machines are offline" : "Some machines are offline"
  }

  private func reconnect() {
    for machine in offline where !machine.isDisconnected { model.engine.reconnect(machineId: machine.id) }
  }
}

/// Shown when every paired machine is online and none has Persi or a project yet.
private struct SetUpAideView: View {
  @Environment(AppModel.self) private var model
  @Environment(AppRouter.self) private var router
  @State private var working = false

  var body: some View {
    ScrollView {
      EmptyState(
        mark: .lavender,
        title: "Set up Persi",
        message: "Persi is your personal assistant. It answers questions and starts work in your projects on \(machineName).",
        actionTitle: working ? nil : "Set up Persi",
        action: working ? nil : { setUp() }
      )
      .padding(.top, WeaveSpacing.s8 * 2)
      .frame(maxWidth: .infinity)
      if working {
        ProgressView()
          .padding(.top, WeaveSpacing.s4)
          .accessibilityLabel("Setting up Persi")
      }
    }
    .screenChrome {
      ScreenHeader {
        MenuButton()
      } center: {
        HeaderTitle(title: "Persi")
      } trailing: {
        EmptyView()
      }
    }
  }

  /// Persi goes on the machine with the lowest environment id, the same one
  /// every client picks.
  private var machineName: String {
    model.machines.min { $0.id < $1.id }?.displayName ?? "your machine"
  }

  private func setUp() {
    working = true
    Task {
      do {
        let ref = try await model.engine.setupAide()
        router.open(.aide(ref))
      } catch {
        router.showError(error)
      }
      working = false
    }
  }
}
