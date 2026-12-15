import SwiftUI
import SWCSync
import SWCVoice
import Weave

/// The side drawer: Persi, projects, recent threads, machines, settings and a
/// new chat button.
struct DrawerView: View {
  @Environment(AppModel.self) private var model
  @Environment(AppRouter.self) private var router
  @State private var scrollPosition = ScrollPosition(edge: .top)
  @State private var awaitingScrollLayout = true
  @State private var settingUpAide = false

  private static let collapsedProjectCount = 6
  private static let recentCount = 8

  var body: some View {
    @Bindable var router = router
    VStack(spacing: 0) {
      header
      if router.isDrawerSearching {
        DrawerSearchView(isPresented: $router.isDrawerSearching)
      } else {
        ScrollView {
          VStack(alignment: .leading, spacing: 0) {
            aideRow
            projectsSection
            recentsSection
            machinesSection
          }
          .padding(.bottom, 112)
        }
        .scrollIndicators(.hidden)
        // Opening the drawer again shows the list where it was left.
        .scrollPosition($scrollPosition)
        .onScrollGeometryChange(for: CGFloat?.self, of: { geometry in
          guard geometry.containerSize.height > 0, geometry.contentSize.height > 0 else { return nil }
          return max(0, geometry.contentOffset.y + geometry.contentInsets.top)
        }) { _, offset in
          guard let offset else { return }
          if awaitingScrollLayout {
            awaitingScrollLayout = false
            if router.drawerScrollOffset > 0 {
              scrollPosition.scrollTo(y: router.drawerScrollOffset)
              return
            }
          }
          router.drawerScrollOffset = offset
        }
        .onDisappear { awaitingScrollLayout = true }
        .overlay(alignment: .bottom) { bottomBar }
      }
    }
    .foregroundStyle(Color.weave.ink)
  }

  // MARK: Header

  private var header: some View {
    HStack(spacing: WeaveSpacing.s2) {
      WeaveLogo(size: 30)
        .accessibilityHidden(true)
      PersiWordmark(height: 22)
        .accessibilityAddTraits(.isHeader)
      Spacer(minLength: 0)
      if !router.isDrawerSearching {
        WeaveIconButton("magnifyingglass", label: "Search projects and threads") {
          withAnimation(.snappy) { router.isDrawerSearching = true }
        }
      }
    }
    .padding(.horizontal, WeaveSpacing.gutter)
    .padding(.top, WeaveSpacing.s2)
    .padding(.bottom, WeaveSpacing.s2)
  }

  // MARK: Persi

  @ViewBuilder private var aideRow: some View {
    // Persi stays hidden, set-up offer included, until its switch is on.
    if !model.aideEnabled {
      EmptyView()
    } else if let aide = model.aide, !aide.archived {
      // One row for the Persi machines linked, then one per assistant that is not linked.
      ForEach(model.aideSeats.isEmpty ? [aide] : model.aideSeats, id: \.ref) { seat in
        aideSeatRow(seat)
      }
    } else if model.allMachinesLoaded {
      // Only once every machine has answered: an offline one may hold Persi.
      WeaveRow("Set up Persi", subtitle: "Your personal assistant", action: setUpAide) {
        ProjectAvatar(icon: .mark(.lavender), title: "Persi", size: 24, style: .plain)
          .frame(width: 28)
          .accessibilityHidden(true)
      } trailing: {
        if settingUpAide {
          ProgressView().controlSize(.small)
        } else {
          Image(systemName: "plus")
            .font(.system(size: 15, weight: .medium))
            .foregroundStyle(Color.weave.muted)
            .accessibilityHidden(true)
        }
      }
      .disabled(settingUpAide)
    } else if !model.machines.isEmpty, !model.isLoading, model.aide == nil {
      HStack(spacing: WeaveSpacing.s3) {
        ProjectAvatar(icon: .mark(.lavender), title: "Persi", size: 24, style: .plain)
          .frame(width: 28)
          .opacity(0.5)
          .accessibilityHidden(true)
        Text("Persi appears when your machines reconnect")
          .weaveFont(.callout)
          .foregroundStyle(Color.weave.muted)
          .frame(maxWidth: .infinity, alignment: .leading)
      }
      .padding(WeaveRowInsets.standard)
      .frame(minHeight: 52)
      .accessibilityElement(children: .combine)
    }
  }

  private func aideSeatRow(_ seat: ProjectSummary) -> some View {
    // Its row opens the seat the phone talks to, on whichever seat the chat was.
    let target = ChatTarget.aide(seat.ref)
    return HStack(spacing: 0) {
      aideSeatLink(seat, target: target)
      // The Talk button sits beside the row, never inside its button, and
      // only on the Persi that voice talks to (the phone's own Persi).
      if seat.ref == model.aide?.ref {
        voiceMenu
        talkButton.padding(.trailing, WeaveSpacing.s2)
      }
    }
  }

  private func aideSeatLink(_ seat: ProjectSummary, target: ChatTarget) -> some View {
    WeaveRow(seat.aideRowTitle, subtitle: seat.aideRowSubtitle, titleLineLimit: 1, action: { router.open(target) }) {
      ProjectAvatar(icon: seat.avatarIcon, title: seat.title, size: 24, style: .plain)
        .frame(width: 28)
        .accessibilityHidden(true)
    } trailing: {
      ProjectStatusGlyphs(project: seat)
    }
    .accessibilityValue(ProjectStatusGlyphs.spoken(seat))
    .accessibilityIdentifier("drawer.percy.\(seat.ref.environmentId)")
    .drawerSelection(router.main.path.isEmpty && router.showsAide(seat, in: model))
  }

  /// Persi's voice, one tap from Talk (1886 AC-13). It says when the last
  /// session spoke in another voice than the one chosen.
  @ViewBuilder private var voiceMenu: some View {
    let settings = VoiceSettings.shared
    let talk = VoiceTalk.shared
    if settings.engine == .gptLive, !settings.voices.isEmpty {
      Menu {
        if let used = talk.voiceSubstitute {
          Section("Last talk used \(used). \(settings.liveVoiceLabel) is not on the computer that answered.") {}
        }
        Picker("Persi's voice", selection: Bindable(settings).liveVoiceId) {
          ForEach(LiveVoicePicker.sections(settings.voices), id: \.title) { section in
            Section(section.title) {
              ForEach(section.voices) { voice in
                LiveVoicePicker.label(voice).tag(Optional(voice.id))
              }
            }
          }
        }
      } label: {
        Image(systemName: talk.voiceSubstitute == nil ? "person.wave.2" : "exclamationmark.bubble")
          .font(.system(size: 14, weight: .medium))
          .foregroundStyle(talk.voiceSubstitute == nil ? Color.weave.muted : Color.weave.warn)
          .frame(width: 32, height: 32)
          .contentShape(Rectangle())
      }
      .accessibilityLabel(talk.voiceSubstitute.map { "Persi's voice, \(settings.liveVoiceLabel). Last talk used \($0)." } ?? "Persi's voice, \(settings.liveVoiceLabel)")
      .accessibilityIdentifier("drawer.percy.voice")
    }
  }

  /// Talk to Persi by voice (1690). Its value is the turn's phase, spoken by VoiceOver.
  private var talkButton: some View {
    let talk = VoiceTalk.shared
    let active = talk.isRunning
    return Button {
      Task { await talk.talk(model: model) }
    } label: {
      Image(systemName: active ? "waveform" : "mic")
        .font(.system(size: 15, weight: .medium))
        .foregroundStyle(active ? Color.weave.iris : Color.weave.muted)
        .symbolEffect(.variableColor.iterative, isActive: active && talk.phase == .listening)
        .frame(width: 32, height: 32)
        .contentShape(Rectangle())
    }
    .buttonStyle(.plain)
    .accessibilityLabel("Talk to Persi")
    .accessibilityValue(active ? talk.phase.label : "")
    .accessibilityIdentifier("drawer.percy.talk")
  }

  private func setUpAide() {
    settingUpAide = true
    Task {
      do {
        let ref = try await model.engine.setupAide()
        router.open(.aide(ref))
      } catch {
        router.showError(error)
      }
      settingUpAide = false
    }
  }

  // MARK: Projects

  @ViewBuilder private var projectsSection: some View {
    let projects = model.pinnedProjects + model.otherProjects
    let automated = model.automatedProjects
    let archived = model.archivedProjects
    if !projects.isEmpty || !automated.isEmpty || !archived.isEmpty {
      DrawerSectionLabel("Projects")
      let visible = router.drawerFolds.allProjects ? projects : Array(projects.prefix(Self.collapsedProjectCount))
      let shared = Self.sharedTitles(projects + automated + archived)
      ForEach(visible, id: \.rowKey) { project in projectRow(project, shared: shared) }
      if projects.count > Self.collapsedProjectCount {
        foldButton(router.drawerFolds.allProjects ? "Show less" : "Show all \(projects.count)", open: router.drawerFolds.allProjects) {
          router.drawerFolds.allProjects.toggle()
        }
      }
      if !automated.isEmpty {
        // Checks and agents make these for themselves; they stay folded until asked for.
        let open = router.drawerFolds.automated || automated.contains { isSelected(.project($0.ref)) }
        foldButton(open ? "Hide automated" : "Automated (\(automated.count))", open: open) {
          router.drawerFolds.automated = !open
        }
        if open {
          ForEach(automated, id: \.rowKey) { project in projectRow(project, shared: shared) }
        }
      }
      if !archived.isEmpty {
        let open = router.drawerFolds.archived || archived.contains { isSelected(.project($0.ref)) }
        foldButton(open ? "Hide archived" : "Archived (\(archived.count))", open: open) {
          router.drawerFolds.archived = !open
        }
        if open {
          ForEach(archived, id: \.rowKey) { project in projectRow(project, shared: shared) }
        }
      }
    }
  }

  private func projectRow(_ project: ProjectSummary, shared: Set<String>) -> some View {
    let target = ChatTarget.project(project.ref)
    // With more than one machine, every row says which ones it is on;
    // otherwise the name only tells apart projects with the same name.
    let machines = model.machines.count > 1 ? model.machines(of: project) : []
    let subtitle = machines.isEmpty
      ? (shared.contains(project.title.lowercased()) ? project.machineLabel : nil)
      : machines.map(\.name).joined(separator: " · ")
    let styled = machines.isEmpty
      ? MachineMark.text(project.machineLabel, model.machineColors[project.ref.environmentId])
      : MachineMark.joined(machines.map { MachineMark.text($0.name, $0.color) })
    return WeaveRow(project.title, subtitle: subtitle, styledSubtitle: styled, titleLineLimit: 1, subtitleLineLimit: machines.count > 1 ? 2 : 1, action: { router.open(target) }) {
      ProjectAvatar(icon: project.avatarIcon, title: project.title, size: 24, style: .plain)
        .frame(width: 28)
        .accessibilityHidden(true)
    } trailing: {
      ProjectStatusGlyphs(project: project)
    }
    // The subtitle already reads the names; the value adds which are offline.
    .accessibilityValue((machines.filter { $0.status == .offline }.map { "\($0.name) offline" } + [ProjectStatusGlyphs.spoken(project)]).filter { !$0.isEmpty }.joined(separator: ", "))
    .drawerSelection(isSelected(target))
    .projectRowActions(project)
  }

  private func foldButton(_ title: String, open: Bool, toggle: @escaping () -> Void) -> some View {
    Button {
      withAnimation(.snappy) { toggle() }
    } label: {
      HStack(spacing: WeaveSpacing.s1) {
        Text(title)
        Image(systemName: open ? "chevron.up" : "chevron.down")
          .font(.system(size: 12, weight: .semibold))
          .accessibilityHidden(true)
      }
      .font(.weave(.callout))
      .foregroundStyle(Color.weave.muted)
      .padding(.horizontal, WeaveSpacing.s4)
      .frame(minHeight: WeaveSize.minTap)
      .contentShape(Rectangle())
    }
    .buttonStyle(.plain)
    .accessibilityAddTraits(.isButton)
  }

  static func sharedTitles(_ projects: [ProjectSummary]) -> Set<String> {
    let counts = Dictionary(grouping: projects) { $0.title.lowercased() }
    return Set(counts.filter { $0.value.count > 1 }.keys)
  }

  // MARK: Recents

  @ViewBuilder private var recentsSection: some View {
    let grouped = RecentChatGroups(model.recentThreads)
    let visible = Set((router.drawerFolds.allRecents ? grouped.groups.flatMap(\.threads) : Array(grouped.groups.flatMap(\.threads).prefix(Self.recentCount))).map(\.ref))
    if !grouped.groups.isEmpty {
      DrawerSectionLabel("Recents", detail: model.staleMachines.isEmpty ? nil : "Updating")
      ForEach(grouped.groups, id: \.label) { group in
        let rows = group.threads.filter { visible.contains($0.ref) }
        if !rows.isEmpty {
          SectionHeader(group.label, count: rows.count)
            .padding(.horizontal, WeaveSpacing.s4)
          ForEach(rows) { thread in
            let target = ChatTarget.thread(thread.ref)
            WeaveRow(thread.title, subtitle: (thread.accessWaitLine ?? thread.identity.label) + "\n" + thread.placement.subtitle(), styledSubtitle: MachineMark.joined([Text(thread.accessWaitLine ?? thread.identity.label), MachineMark.subtitle(thread.placement)], separator: "\n"), titleLineLimit: 1, subtitleLineLimit: 3, action: { router.open(target) }) {
              ThreadIdentityMarks(identity: thread.identity)
            } trailing: {
              RecentThreadGlyph(thread: thread)
            }
            .accessibilityValue(RecentThreadGlyph.spoken(thread))
            .drawerSelection(isSelected(target))
            .threadRowActions(thread)
          }
        }
      }
      if model.recentThreads.count > Self.recentCount {
        foldButton(router.drawerFolds.allRecents ? "Show fewer chats" : "Show all \(model.recentThreads.count) chats", open: router.drawerFolds.allRecents) { router.drawerFolds.allRecents.toggle() }
      }
    }
  }

  // MARK: Machines

  @ViewBuilder private var machinesSection: some View {
    if !model.machines.isEmpty {
      DrawerSectionLabel("Machines")
      ForEach(model.machines) { machine in
        // The status goes under the name: beside it, the narrow drawer cut one or the other.
        WeaveRow(machine.displayName, subtitle: machine.statusLabel, titleLineLimit: 1, subtitleLineLimit: 2, action: { router.push(.machine(machine.id)) }) {
          MachineBadge(status: machine.displayStatus, size: 18)
            .frame(width: 28)
            .accessibilityHidden(true)
        } trailing: {
          EmptyView()
        }
        .accessibilityIdentifier("drawer.machine")
      }
    }
  }

  // MARK: Bottom bar

  private var bottomBar: some View {
    HStack(spacing: WeaveSpacing.s3) {
      WeaveIconButton("gearshape", label: "Settings", size: 48) {
        router.sheet = .globalSettings
      }
      Spacer(minLength: 0)
      Button(action: newChat) {
        Label("New chat", systemImage: "plus")
          .font(.weave(.headline, weight: .medium))
          .foregroundStyle(Color.weave.canvas)
          .lineLimit(1)
          .padding(.horizontal, WeaveSpacing.s4 + 2)
          .frame(minHeight: 48)
          .background(Color.weave.ink, in: Capsule())
          .contentShape(Capsule())
      }
      .buttonStyle(PressableStyle())
      .disabled(model.machines.isEmpty)
    }
    .dynamicTypeSize(...DynamicTypeSize.xxLarge)
    .padding(.horizontal, WeaveSpacing.gutter)
    .padding(.top, WeaveSpacing.s6)
    .padding(.bottom, WeaveSpacing.s2)
    .background {
      // Fades in over the top padding and is solid behind the buttons, so rows
      // scrolling underneath never show between them.
      VStack(spacing: 0) {
        LinearGradient(colors: [Color.weave.sunken.opacity(0), Color.weave.sunken], startPoint: .top, endPoint: .bottom)
          .frame(height: WeaveSpacing.s6)
        Color.weave.sunken
      }
      .ignoresSafeArea(edges: .bottom)
      .allowsHitTesting(false)
      .accessibilityHidden(true)
    }
  }

  private func newChat() { router.startNewChat(in: model) }

  private func isSelected(_ target: ChatTarget) -> Bool {
    router.main.path.isEmpty && router.landing(in: model) == target
  }
}

/// A drawer group label in sentence case, with an optional note after it.
struct DrawerSectionLabel: View {
  let title: String
  let detail: String?

  init(_ title: String, detail: String? = nil) {
    self.title = title
    self.detail = detail
  }

  var body: some View {
    Group {
      if let detail {
        HStack(spacing: WeaveSpacing.s2) {
          Text(title)
          Spacer(minLength: 0)
          HStack(spacing: WeaveSpacing.s1) {
            ProgressView()
              .controlSize(.mini)
            Text(detail)
              .font(.weave(.caption))
          }
        }
        .accessibilityElement(children: .ignore)
        .accessibilityLabel("\(title), \(detail)")
      } else {
        Text(title)
      }
    }
    .font(.weave(.callout))
    .foregroundStyle(Color.weave.muted)
    .padding(.horizontal, WeaveSpacing.s4)
    .padding(.top, WeaveSpacing.s6)
    .padding(.bottom, WeaveSpacing.s1)
    .frame(maxWidth: .infinity, alignment: .leading)
    .accessibilityAddTraits(.isHeader)
  }
}

/// Working spinner, unread dot and offline ring for a project row.
struct ProjectStatusGlyphs: View {
  let project: ProjectSummary

  var body: some View {
    HStack(spacing: WeaveSpacing.s2) {
      if project.workingCount > 0 {
        ProgressView()
          .controlSize(.small)
          .tint(Color.weave.iris)
          .accessibilityHidden(true)
      }
      if project.hasUnread { UnreadDot() }
      if project.showsMachineOffline {
        StatusDot(.offline)
          .accessibilityHidden(true)
      }
    }
  }

  static func spoken(_ project: ProjectSummary) -> String {
    var parts: [String] = []
    if project.workingCount > 0 { parts.append("\(project.workingCount) working") }
    if project.hasUnread { parts.append("Unread") }
    if project.paused { parts.append("Paused") }
    if project.showsMachineOffline { parts.append("\(project.machineLabel) offline") }
    // A linked Persi's row names no machine, so speech says which seats are away.
    parts += project.aideOfflineLines.isEmpty || project.showsMachineOffline ? [] : project.members.filter(\.showsMachineOffline).map { "\($0.machineLabel) offline" }
    return parts.joined(separator: ", ")
  }
}

/// The leading icon and trailing status of a recent thread.
struct RecentThreadGlyph: View {
  let thread: ThreadSummary

  var body: some View {
    HStack(spacing: WeaveSpacing.s2) {
      if thread.isUnread, thread.displayActivity == .idle { UnreadDot() }
      switch thread.displayActivity {
      case .needsYou where thread.asksForAccess:
        Image(systemName: "hand.raised")
          .font(.system(size: 14, weight: .medium))
          .foregroundStyle(Color.weave.warn)
          .accessibilityHidden(true)
      case .needsYou: StatusDot(.needsYou).accessibilityHidden(true)
      case .working: StatusDot(.working).accessibilityHidden(true)
      case .failed:
        Image(systemName: "exclamationmark.triangle")
          .font(.system(size: 15, weight: .regular))
          .foregroundStyle(Color.weave.fail)
          .accessibilityHidden(true)
      case .idle: EmptyView()
      }
    }
  }

  static func symbol(for thread: ThreadSummary) -> String {
    if thread.isUnknown { return "questionmark.circle" }
    return switch thread.displayActivity {
    case .needsYou: "hand.raised"
    case .working: "ellipsis.bubble"
    case .failed: "exclamationmark.bubble"
    case .idle: thread.isPinned ? "pin" : "bubble.left"
    }
  }

  static func tint(for thread: ThreadSummary) -> Color? {
    thread.displayActivity == .idle ? Color.weave.muted : Color.weave.ink
  }

  static func spoken(_ thread: ThreadSummary) -> String {
    var parts = [thread.isResolved ? "Resolved" : thread.isUnknown ? "Unknown" : thread.displayActivity.label]
    if let wait = thread.accessWaitLine { parts.append(wait) }
    parts.append(ProjectOverviewView.spokenPlacement(thread.placement))
    if let project = thread.projectTitle { parts.append(project) }
    if thread.isUnread { parts.append("Unread") }
    if thread.isPinned { parts.append("Pinned") }
    return parts.joined(separator: ", ")
  }
}

extension View {
  /// Marks the drawer row of the screen that is showing.
  func drawerSelection(_ isSelected: Bool) -> some View {
    self
      .background {
        if isSelected {
          RoundedRectangle(cornerRadius: WeaveRadius.lg, style: .continuous)
            .fill(Color.weave.panel)
            .padding(.horizontal, WeaveSpacing.s2)
        }
      }
      .accessibilityAddTraits(isSelected ? .isSelected : [])
  }
}

extension ProjectSummary {
  /// A project row's identity in a list. A project on several machines is
  /// shown through one copy, and that copy changes as machines connect and
  /// threads update; keyed by it, the row was removed and inserted again under
  /// the person scrolling. The linked project's id stays the same while
  /// copies load; without one, the set of its copies does.
  var rowKey: AnyHashable {
    if let logicalProjectId { return AnyHashable("logical:\(logicalProjectId)") }
    return members.isEmpty ? AnyHashable(ref) : AnyHashable(Set(members.map(\.ref)))
  }
}
