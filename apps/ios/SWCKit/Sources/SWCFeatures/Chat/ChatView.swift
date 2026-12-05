import Observation
import SwiftUI
import SWCSync
import SWCWire
import Weave

private nonisolated struct BesideCoordinatorKey: EnvironmentKey {
  static let defaultValue = false
}

extension EnvironmentValues {
  /// This chat is the coordinator in the wide column, beside its thread.
  nonisolated var isBesideCoordinator: Bool {
    get { self[BesideCoordinatorKey.self] }
    set { self[BesideCoordinatorKey.self] = newValue }
  }
}

/// A conversation with Percy, a project coordinator or a thread.
struct ChatView: View {
  let target: ChatTarget
  var isPushed = false
  @Environment(AppModel.self) private var model

  var body: some View {
    ChatScreen(target: target, session: model.session(for: target), isPushed: isPushed)
      .id(target)
  }
}

private struct ChatScreen: View {
  let target: ChatTarget
  let session: ChatSession
  let isPushed: Bool

  @Environment(AppModel.self) private var model
  @Environment(AppRouter.self) private var router
  @Environment(StackNavigator.self) private var nav
  @Environment(\.dismiss) private var dismiss
  @Environment(\.scenePhase) private var scenePhase
  @Environment(\.isNavigationSidebarVisible) private var sidebarVisible
  @Environment(\.isWideLayout) private var wide
  @Environment(\.layoutClass) private var layoutClass
  @Environment(\.isBesideCoordinator) private var isBesideCoordinator
  @Environment(\.verticalSizeClass) private var verticalSizeClass

  @FocusState private var composerFocused: Bool
  @State private var position = ScrollPosition(edge: .bottom)
  @State private var isNearBottom = true
  @State private var busyRequests: Set<String> = []
  @State private var renaming = false
  @State private var renameText = ""
  @State private var confirmArchive = false
  @State private var openingLink: Task<Void, Never>?
  @State private var confirmDelete = false
  @State private var showingHandoff = false
  @State private var showingIncrement = false
  @State private var savingModel = false
  @State private var showingModelPicker = false
  @State private var deviceViewer: DeviceViewerRoute?
  /// A file a reply linked to, open in the viewer.
  @State private var hostFile: HostFileRoute?
  @State private var railWidth: CGFloat = 0
  /// The chat's height between its safe areas; shrinks while the keyboard is up.
  @State private var availableHeight: CGFloat = 0
  @State private var increment: IncrementProgress?
  /// How many of the newest transcript rows are laid out; "Show earlier"
  /// adds more.
  @State private var rowLimit = TranscriptWindow.step
  /// The composer's mic; words land in the draft unsent.
  @State private var dictation = SpeechDictation()
  @State private var composerSelection: TextSelection?
  @AppStorage(AppDefaults.dictationLanguage) private var dictationLanguage = ""
  @State private var choosingAttachment = false
  /// Turn folds the person opened, by fold row id.
  @State private var expandedFolds: Set<String> = []
  /// O(1) cache for `TranscriptFolding.rows` keyed by `session.rowsRevision`, detail, running state and expanded folds.
  @State private var foldCache = TranscriptFoldCache()

  /// A thread's thinking rows carry its provider's mark; a coordinator chat has no single provider.
  private var thinkingBrand: String? {
    guard case let .thread(ref) = target else { return nil }
    return model.thread(ref)?.identity.providerBrand
  }

  /// The agent's name for an access request's headline; a coordinator chat has no single agent.
  private var agentName: String? {
    guard case let .thread(ref) = target else { return nil }
    return model.thread(ref)?.identity.agentName
  }

  /// Access requests waiting for an answer in this chat, oldest first.
  /// Inherited ones are answered in the thread that asked.
  private var pendingAccesses: [AccessRequestRow] {
    session.rows.compactMap { row in
      if case let .access(request) = row.kind, request.awaitsAnswerHere { request } else { nil }
    }
  }

  /// The newest access request still waiting; it is answered above the
  /// composer, and answering it brings up the next.
  private var pendingAccess: AccessRequestRow? { pendingAccesses.last }

  /// The access card's tallest: under half the room between the header and
  /// the keyboard, so a long reason or many subjects scroll inside it.
  private var accessCardMaxHeight: CGFloat? {
    availableHeight > 0 ? availableHeight * 0.45 : nil
  }

  var body: some View {
    transcript
      // Over the transcript, not in the bar under it: the bar's height is
      // the transcript's inset, so a button there would move what it measures.
      .overlay(alignment: .bottom) { scrollToLatest }
      .edgeBar(.bottom) { composerArea }
      .screenChrome { header }
      .overlay(alignment: .bottomTrailing) { rail }
      // Whole points only, so a sub-point change never starts another pass.
      .onGeometryChange(for: CGFloat.self) { $0.safeAreaInsets.trailing.rounded() } action: { railWidth = $0 }
      .onGeometryChange(for: CGFloat.self) { max(0, $0.size.height - $0.safeAreaInsets.top - $0.safeAreaInsets.bottom).rounded() } action: { availableHeight = $0 }
      .sheet(isPresented: $showingHandoff) {
        if let thread = target.threadRef {
          HandoffSheet(thread: thread) { next in nav.push(.chat(.thread(next))) }
        }
      }
      .sheet(isPresented: $showingIncrement) { IncrementSheet(target: target) }
      .sheet(isPresented: $showingModelPicker) {
        if let project = target.projectRef {
          CoordinatorPicker(project: project, saving: $savingModel, session: session)
        } else {
          ModelPickerSheet(
            models: threadSummary?.modelChoices ?? [],
            selectedId: chosenModelId,
            unlisted: unlistedModels,
            onDropPick: dropModelPick,
            machine: target.threadRef.flatMap { model.machine($0.environmentId)?.displayName },
            onPick: setModel
          )
        }
      }
      .sheet(item: $hostFile) { file in
        HostFileViewer(file: file, target: target) { url in
          hostFile = nil
          openThreadLink(url, markdown: nil)
        }
          .presentationDragIndicator(.visible)
      }
      .environment(\.markdownImageLoader, imageLoader)
      .deviceViewer($deviceViewer)
      .task(id: router.pendingDeviceViewer) {
        // A launch route opens the viewer once this thread is on screen.
        guard let pending = router.pendingDeviceViewer, pending.machineId == target.threadRef?.environmentId else { return }
        router.pendingDeviceViewer = nil
        deviceViewer = pending
      }
      .task(id: incrementKey) { await loadIncrement() }
      .onAppear { model.openSession(session, startingCoordinator: !isBesideCoordinator) }
      .onDisappear {
        openingLink?.cancel()
        // Navigation must not restore a keyboard over a hidden safe-area bar.
        // The draft belongs to the router and survives losing focus.
        composerFocused = false
        dictation.stop()
        model.closeSession(session)
        // A sent model only bridges the queue while this chat watches it;
        // reopened, the thread's own selection is the truth.
        router.sentModels[target] = nil
      }
      .onChange(of: scenePhase) { _, phase in
        if phase == .background { router.sentModels[target] = nil }
      }
      .task(id: router.pendingComposerFocus) {
        guard router.pendingComposerFocus == target else { return }
        // Let the drawer finish closing before the keyboard comes up.
        try? await Task.sleep(for: .milliseconds(350))
        guard !Task.isCancelled else { return }
        router.pendingComposerFocus = nil
        composerFocused = true
      }
      .alert("Rename thread", isPresented: $renaming) {
        TextField("Name", text: $renameText)
        Button("Rename") {
          let name = renameText.trimmingCharacters(in: .whitespacesAndNewlines)
          if let thread = target.threadRef, !name.isEmpty { perform(.rename(name), on: thread) }
        }
        Button("Cancel", role: .cancel) {}
      }
      .alert("Archive this thread?", isPresented: $confirmArchive) {
        Button("Archive thread") { if let thread = target.threadRef { perform(.archive, on: thread) } }
        Button("Cancel", role: .cancel) {}
      } message: {
        Text("It leaves your lists. You can find it again in SpecWithCode on \(session.machineLabel).")
      }
      .alert("Delete this thread?", isPresented: $confirmDelete) {
        Button("Delete thread", role: .destructive) { if let thread = target.threadRef { perform(.delete, on: thread) } }
        Button("Cancel", role: .cancel) {}
      } message: {
        Text("This removes the thread and its history from \(session.machineLabel). It can't be undone.")
      }
  }

  /// Beside a thread, another machine's coordinator replaces only this column.
  private func showOrchestrator(_ ref: ProjectRef) {
    router.carryDraft(from: target, to: .project(ref))
    router.chooseCoordinator(ref, besideThread: isBesideCoordinator, in: model)
  }

  // MARK: Transcript

  /// The rows at this chat's Show level (its thread's own, else the phone's
  /// default): Results only and Folded steps fold each turn's steps behind one
  /// row; Everything shows them all. A transcript cached mid-run shows settled.
  private var visibleRows: [TranscriptRow] {
    foldCache.rows(
      source: session.rows,
      revision: session.rowsRevision,
      detail: model.timelineDetail(for: target),
      isRunning: session.showsRunning,
      expandedFolds: expandedFolds
    )
  }

  private var transcript: some View {
    ScrollView {
      LazyVStack(alignment: .leading, spacing: WeaveSpacing.s4) {
        if case let .project(project) = target {
          LinkedCoordinatorBanner(project: project, coveredMachine: connectionNotice?.coveredMachine)
        }
        if !session.isLoaded {
          if showsOfflineTranscript {
            offlineTranscript
          } else {
            ProgressView()
              .frame(maxWidth: .infinity)
              .padding(.top, WeaveSpacing.s8)
              .accessibilityLabel("Loading messages")
            recoveryButton
          }
        } else if session.rows.isEmpty {
          if let error = session.loadError {
            loadFailedTranscript(error)
          } else {
            emptyTranscript
          }
        }
        let window = TranscriptWindow.shown(visibleRows, limit: rowLimit)
        if window.hidden > 0 || session.hasMoreHistory {
          if session.isLoadingHistory {
            HStack(spacing: WeaveSpacing.s2) {
              ProgressView()
                .controlSize(.small)
              Text("Loading earlier messages…")
                .font(.weave(.callout))
                .foregroundStyle(Color.weave.muted)
            }
            .frame(maxWidth: .infinity, minHeight: WeaveSize.minTap)
            .accessibilityIdentifier("chat.loadingEarlier")
          } else {
            Button("Show earlier messages") {
              if window.hidden > 0 {
                var change = Transaction()
                change.disablesAnimations = true
                withTransaction(change) { rowLimit += TranscriptWindow.step }
              } else if session.hasMoreHistory {
                var change = Transaction()
                change.disablesAnimations = true
                withTransaction(change) { rowLimit += TranscriptWindow.step }
                model.loadOlderHistory(session)
              }
            }
            .font(.weave(.callout))
            .foregroundStyle(Color.weave.muted)
            .buttonStyle(.plain)
            .frame(maxWidth: .infinity, minHeight: WeaveSize.minTap)
            .contentShape(Rectangle())
            .accessibilityHint(window.hidden > 0 ? "\(window.hidden) earlier messages" : "Load earlier messages from machine")
            .accessibilityIdentifier("chat.showEarlier")
          }
          if let historyError = session.historyError {
            Text(historyError)
              .font(.weave(.caption))
              .foregroundStyle(Color.weave.fail)
              .frame(maxWidth: .infinity)
          }
        }
        ForEach(window.rows) { row in
          TranscriptRowView(
            row: row,
            busyRequests: busyRequests,
            thinkingBrand: thinkingBrand,
            changeModel: changeModelAction,
            onDecision: { requestId, decision in respond(requestId, decision) },
            onAccess: { request, answer in answerAccess(request, answer) },
            onOpenThread: { router.pushThread($0, on: nav, in: model) },
            onOpenLink: { openThreadLink($0, in: row) },
            environmentId: target.environmentId,
            machineLabel: session.machineLabel.isEmpty ? nil : session.machineLabel,
            onToggleFold: { id in
              if expandedFolds.contains(id) { expandedFolds.remove(id) } else { expandedFolds.insert(id) }
            }
          )
          .id(row.id)
        }
        if showsTyping {
          TypingIndicator()
            .padding(.leading, WeaveSpacing.contentInset - WeaveSpacing.gutter)
            .id(Self.typingId)
        }
      }
      // Not containerRelativeFrame: on iPhone Duo it resolves against the scene,
      // so the transcript, header and composer spill past the chat column.
      // A readable column, centered, once the detail is wider than that.
      .frame(maxWidth: WeaveSize.readableColumn, alignment: .leading)
      .frame(maxWidth: .infinity)
      .padding(.horizontal, WeaveSpacing.gutter)
      .padding(.top, WeaveSpacing.s4)
      .padding(.bottom, WeaveSpacing.s4)
    }
    .scrollPosition($position)
    .defaultScrollAnchor(session.rows.isEmpty ? .top : .bottom)
    .scrollDismissesKeyboard(.interactively)
    // A tap on the conversation puts the keyboard away, even when there is
    // too little to scroll.
    .simultaneousGesture(TapGesture().onEnded { if composerFocused { composerFocused = false } })
    // How far the newest line is below the screen, in 10 pt steps, from
    // what is visible above the composer, so nothing the composer shows or
    // hides moves it. The button comes past 200 pt and goes under 80, so a
    // reply resting near either edge never flips it back and forth.
    .onScrollGeometryChange(for: CGFloat.self) { geometry in
      let visibleBottom = geometry.visibleRect.maxY - geometry.contentInsets.bottom
      return (max(0, geometry.contentSize.height - visibleBottom) / 10).rounded() * 10
    } action: { _, distance in
      if isNearBottom, distance > 200 { isNearBottom = false }
      else if !isNearBottom, distance < 80 { isNearBottom = true }
    }
    .onChange(of: threadSummary?.modelSelection) {
      // The thread's model changed: a sent model is now either applied or overruled.
      router.sentModels[target] = nil
    }
    .onChange(of: tailSignature) {
      guard isNearBottom else { return }
      withAnimation(.easeOut(duration: 0.2)) { position.scrollTo(edge: .bottom) }
    }
  }

  private static let typingId = "typing-indicator"

  /// Back to the newest line, once the reader is well above it.
  @ViewBuilder private var scrollToLatest: some View {
    HStack {
      Spacer()
      if !isNearBottom {
        WeaveIconButton("arrow.down", label: "Scroll to latest") {
          withAnimation(.easeOut(duration: 0.25)) { position.scrollTo(edge: .bottom) }
        }
        .transition(.opacity)
      }
    }
    .frame(maxWidth: WeaveSize.readableColumn)
    .frame(maxWidth: .infinity)
    .padding(.horizontal, WeaveSpacing.gutter)
    .padding(.bottom, WeaveSpacing.s2)
    .animation(.snappy, value: isNearBottom)
  }

  /// A new conversation: the spark and a serif question, as in Claude.
  private var emptyTranscript: some View {
    VStack(spacing: WeaveSpacing.s4) {
      WeaveSpark(size: 52)
      Text(emptyTitle)
        .font(.system(size: 28, weight: .regular, design: .serif))
        .foregroundStyle(Color.weave.ink)
        .multilineTextAlignment(.center)
        .fixedSize(horizontal: false, vertical: true)
        .accessibilityAddTraits(.isHeader)
      Text(emptyMessage)
        .weaveFont(.callout)
        .foregroundStyle(Color.weave.muted)
        .multilineTextAlignment(.center)
        .frame(maxWidth: 420)
        .fixedSize(horizontal: false, vertical: true)
    }
    .frame(maxWidth: .infinity)
    .padding(.horizontal, WeaveSpacing.s6)
    .padding(.top, WeaveSpacing.s8 * 3)
  }

  private var machineLabel: String { session.machineLabel.isEmpty ? "This machine" : session.machineLabel }

  /// The machine answered, but not with this conversation.
  @ViewBuilder private func loadFailedTranscript(_ error: String) -> some View {
    if CoordinatorRecovery.limitMessage(error, limited: false, resetAt: nil) != nil {
      ChatErrorBanner(message: error, changeModel: changeModelAction)
    } else {
      transcriptPlaceholder(
        title: "Couldn't load messages",
        message: error,
        actionTitle: "Try again",
        action: { model.engine.reload(session) }
      )
    }
  }

  /// The machine is down and nothing has loaded: a spinner would spin until
  /// it comes back, so say so instead.
  private var showsOfflineTranscript: Bool {
    guard !session.isLoaded, session.rows.isEmpty else { return false }
    if let status = model.machine(target.environmentId)?.status { return !status.isOnline && !status.isConnecting }
    return !session.machineOnline
  }

  @ViewBuilder private var offlineTranscript: some View {
    let machineId = target.environmentId
    if let machine = model.machine(machineId) {
      if let code = machine.deviceApprovalCode, !machine.isDisconnected {
        approvalTranscript(machine, code: code)
      } else if let other = reachableOrchestrator, machine.canRetryConnection {
        transcriptPlaceholder(
          title: "Machine unavailable",
          message: asleepMessage,
          actionTitle: "Continue on \(other.machineLabel)'s coordinator",
          action: { showOrchestrator(other.ref) }
        )
      } else {
        transcriptPlaceholder(
          title: machine.recoveryTitle,
          message: target.projectRef != nil && machine.canRetryConnection && !machine.needsSignIn && machine.teamRulesRefusal == nil && !machine.isRefusingSignIns ? asleepMessage : machine.recoveryMessage,
          actionTitle: model.connect != nil && (!machine.viaConnect || machine.needsSignIn) ? "SpecWithCode Connect" : machine.canRetryConnection ? "Reconnect" : nil,
          action: model.connect != nil && (!machine.viaConnect || machine.needsSignIn)
            ? { router.sheet = .globalSettings }
            : machine.canRetryConnection ? { model.engine.reconnect(machineId: machineId) } : nil
        )
      }
      if machine.deviceApprovalCode == nil || machine.isDisconnected { recoveryButton }
    } else {
      transcriptPlaceholder(title: "Machine unavailable", message: "Choose a machine or pair again.")
      WeaveButton("Machines", kind: .secondary) { nav.push(.machines) }
    }
  }

  /// One steady view while machines wait for their owner to allow this phone:
  /// a row per waiting machine with its latest code, and no Reconnect, since
  /// the phone keeps asking by itself (1408; the list and phone line are 1406).
  private func approvalTranscript(_ machine: MachineSummary, code: String) -> some View {
    let waiting = model.machinesAwaitingApproval(first: machine.id)
    return VStack(spacing: WeaveSpacing.s3) {
      Text(machine.approvalTitle)
        .weaveFont(.title)
        .foregroundStyle(Color.weave.ink)
        .multilineTextAlignment(.center)
        .fixedSize(horizontal: false, vertical: true)
        .accessibilityAddTraits(.isHeader)
      approvalRow(machine, code: code)
      let others = waiting.filter { $0.id != machine.id }
      if !others.isEmpty { approvalOthers(others) }
      HStack(spacing: WeaveSpacing.s2) {
        ProgressView().controlSize(.small)
        Text(machine.approvalProgress)
          .weaveFont(.caption)
          .foregroundStyle(Color.weave.muted)
          .multilineTextAlignment(.center)
      }
      if let line = model.thisPhoneLine {
        Text(line)
          .weaveFont(.caption)
          .foregroundStyle(Color.weave.muted)
          .accessibilityIdentifier("chat.approval-this-phone")
      }
      if let other = reachableOrchestrator {
        WeaveButton("Continue on \(other.machineLabel)'s coordinator", kind: .secondary) { showOrchestrator(other.ref) }
          .padding(.top, WeaveSpacing.s2)
      }
      recoveryButton
    }
    .frame(maxWidth: .infinity)
    .padding(.horizontal, WeaveSpacing.s6)
    .padding(.top, WeaveSpacing.s8 * 3)
    .accessibilityIdentifier("chat.approval-wait")
  }

  /// Other machines waiting for this phone, smaller than this chat's code so
  /// it is clear which code goes where: "linux-mini  BWQ35F" per row (1406).
  private func approvalOthers(_ others: [MachineSummary]) -> some View {
    VStack(spacing: 0) {
      Text(MachineSummary.approvalOthersHeader)
        .weaveFont(.caption)
        .foregroundStyle(Color.weave.muted)
        .multilineTextAlignment(.center)
        .fixedSize(horizontal: false, vertical: true)
      ForEach(others) { other in
        if let code = other.deviceApprovalCode {
          Button { WeaveClipboard.copyAnnounced(code) } label: {
            VStack(spacing: 2) {
              HStack(spacing: WeaveSpacing.s2) {
                Text(other.displayName)
                  .weaveFont(.callout)
                  .foregroundStyle(Color.weave.muted)
                Text(code)
                  .font(Font.weave(.headline).monospaced())
                  .tracking(2)
                  .foregroundStyle(other.approvalReachable ? Color.weave.ink : Color.weave.muted)
                Image(systemName: "doc.on.doc")
                  .font(.weave(.caption))
                  .foregroundStyle(Color.weave.muted)
                  .accessibilityHidden(true)
              }
              if !other.approvalReachable {
                Text(other.approvalUnreachableNote)
                  .weaveFont(.footnote)
                  .foregroundStyle(Color.weave.muted)
              }
            }
            .frame(maxWidth: .infinity, minHeight: WeaveSize.minTap)
            .contentShape(Rectangle())
          }
          .buttonStyle(.plain)
          .accessibilityLabel("\(other.displayName) code \(code.map(String.init).joined(separator: " ")). Copy\(other.approvalReachable ? "" : ". \(other.approvalUnreachableNote)")")
          .accessibilityIdentifier("chat.approval-code.\(other.id)")
        }
      }
    }
    .padding(.top, WeaveSpacing.s2)
  }

  /// "Open SpecWithCode on m1 and type this code:" over the code, which copies on tap.
  private func approvalRow(_ machine: MachineSummary, code: String) -> some View {
    VStack(spacing: WeaveSpacing.s1) {
      Text(machine.approvalInstruction)
        .weaveFont(.callout)
        .foregroundStyle(Color.weave.muted)
        .multilineTextAlignment(.center)
        .fixedSize(horizontal: false, vertical: true)
      Button { WeaveClipboard.copyAnnounced(code) } label: {
        HStack(spacing: WeaveSpacing.s2) {
          Text(code)
            .font(Font.weave(.display).monospaced())
            .tracking(4)
            .foregroundStyle(Color.weave.ink)
          Image(systemName: "doc.on.doc")
            .foregroundStyle(Color.weave.muted)
            .accessibilityHidden(true)
        }
      }
      .buttonStyle(.plain)
      .accessibilityLabel("\(machine.displayName) code \(code.map(String.init).joined(separator: " ")). Copy")
      .accessibilityIdentifier("chat.approval-code.\(machine.id)")
      if !machine.approvalReachable {
        Text(machine.approvalUnreachableNote)
          .weaveFont(.caption)
          .foregroundStyle(Color.weave.muted)
      }
    }
    .padding(.vertical, WeaveSpacing.s1)
  }

  private var recoveryButton: some View {
    WeaveButton("Connection options", systemImage: "laptopcomputer", kind: .secondary) {
      nav.push(.machine(target.environmentId))
    }
    .frame(maxWidth: .infinity)
    .accessibilityIdentifier("chat.connection-options-body")
  }

  /// This chat's machine while it waits for its owner to allow this phone.
  private var approvalMachine: MachineSummary? {
    guard let machine = model.machine(target.environmentId), machine.deviceApprovalCode != nil, !machine.isDisconnected, !machine.status.isOnline else { return nil }
    return machine
  }

  /// Another machine's copy of this project whose orchestrator is reachable.
  private var reachableOrchestrator: ProjectMember? {
    guard case let .project(ref) = target else { return nil }
    return model.project(ref)?.members.first { $0.ref != ref && $0.machineOnline }
  }

  private func transcriptPlaceholder(title: String, message: String, actionTitle: String? = nil, action: (() -> Void)? = nil) -> some View {
    VStack(spacing: WeaveSpacing.s3) {
      Text(title)
        .weaveFont(.title)
        .foregroundStyle(Color.weave.ink)
        .multilineTextAlignment(.center)
        .fixedSize(horizontal: false, vertical: true)
        .accessibilityAddTraits(.isHeader)
      Text(message)
        .weaveFont(.callout)
        .foregroundStyle(Color.weave.muted)
        .multilineTextAlignment(.center)
        .fixedSize(horizontal: false, vertical: true)
      if let actionTitle, let action {
        WeaveButton(actionTitle, kind: .secondary, action: action)
          .padding(.top, WeaveSpacing.s2)
      }
    }
    .frame(maxWidth: .infinity)
    .padding(.horizontal, WeaveSpacing.s6)
    .padding(.top, WeaveSpacing.s8 * 3)
  }

  private var emptyTitle: String {
    switch target {
    case .aide: "What should we build?"
    case .project: session.title
    case .thread: "No messages yet"
    }
  }

  private var emptyMessage: String {
    switch target {
    case .aide: "Ask a question or tell Percy what to start on your machines."
    case .project: "Tell the coordinator what to work on. It plans the work and starts threads."
    case .thread: "Messages you send here go to this thread on \(session.machineLabel)."
    }
  }

  /// Typing dots while a run is active and no reply is streaming yet; never
  /// over a transcript cached mid-run.
  private var showsTyping: Bool {
    guard session.showsRunning else { return false }
    if case let .assistant(_, streaming) = session.rows.last?.kind, streaming { return false }
    return true
  }

  /// Changes whenever the bottom of the transcript changes.
  private var tailSignature: String {
    var length = 0
    if let last = session.rows.last {
      switch last.kind {
      case let .assistant(markdown, _): length = markdown.count
      case let .reasoning(text, _, _): length = text.count
      case let .plan(steps): length = steps.filter { $0.status == .completed }.count
      default: length = 0
      }
    }
    return "\(session.rows.count)-\(session.rows.last?.id ?? "")-\(length)-\(showsTyping)"
  }

  // MARK: Header

  @ViewBuilder private var header: some View {
    if isBesideCoordinator {
      ColumnHeader {
        ColumnActions()
      } modeTrailing: {
        if case let .project(project) = target, OrchestratorSwitcher.choices(model.project(project)?.members ?? [], current: project).count > 1 {
          OrchestratorSwitcher(current: project)
            .weaveGlass(in: Capsule(), interactive: true)
        }
        if session.showsMachineOffline {
          WeaveIconButton("laptopcomputer", label: "Connection options") {
            nav.push(.machine(target.environmentId))
          }
          .accessibilityIdentifier("chat.connection-options")
        }
        switch target {
        case let .aide(ref), let .project(ref):
          ChatShowMenuButton(target: target)
            .weaveGlass(in: Capsule(), interactive: true)
          WeaveIconButton("gearshape", label: "Project settings") { router.sheet = .projectSettings(LinkedProjectState.settingsTarget(ref, in: model)) }
            .accessibilityIdentifier("column.project-settings")
        case .thread:
          EmptyView()
        }
      }
    } else {
      // Below a Plus or Pro Max (iPhone SE, mini, 16e, 16, 17, Pro) the Threads
      // label gives its width to the title, so the title and subtitle fit.
      // Chosen from the column's width class, never by measuring the header:
      // a label that widened the header it was measured from kept itself on.
      header(threadsLabel: layoutClass >= .large)
    }
  }

  private func header(threadsLabel: Bool) -> some View {
    // Beside the sidebar the title leads the detail column, as on iPad.
    ScreenHeader(alignment: target.threadRef == nil && !sidebarVisible ? .center : .leading) {
      if isPushed {
        // A hidden column must come back from any thread, not only the root chat.
        if !sidebarVisible, !isBesideCoordinator, wide {
          HStack(spacing: WeaveSpacing.s2) {
            BackButton()
            MenuButton()
          }
        } else {
          BackButton()
        }
      } else if !sidebarVisible {
        MenuButton()
      } else if !isBesideCoordinator, target.threadRef != nil, let coordinator = router.besideCoordinator(in: model) {
        // The coordinator stays in the column; this returns the screen to its threads.
        Button {
          withAnimation(.snappy) { router.open(coordinator) }
        } label: {
          Label("Threads", systemImage: "chevron.left")
            .font(.weave(.callout, weight: .semibold))
            .foregroundStyle(Color.weave.ink)
            .padding(.horizontal, WeaveSpacing.s3)
            .frame(minHeight: WeaveSize.minTap)
            .contentShape(Rectangle())
        }
        .buttonStyle(PressableStyle())
        .weaveGlass(in: Capsule(), interactive: true)
        .accessibilityLabel("Back to threads")
        .accessibilityIdentifier("chat.back-to-threads")
      }
    } center: {
      titleCapsule
    } trailing: {
      if session.showsMachineOffline && target.threadRef == nil {
        HStack(spacing: WeaveSpacing.s2) {
          ChatShowMenuButton(target: target)
            .weaveGlass(in: Capsule(), interactive: true)
          WeaveIconButton("laptopcomputer", label: "Connection options") {
            nav.push(.machine(target.environmentId))
          }
          .accessibilityIdentifier("chat.connection-options")
        }
      } else {
        switch target {
        case let .aide(project), let .project(project):
          let needsYou = model.threads(in: project).contains { $0.needsAttention }
          // The personal assistant says topics; a project says threads.
          let listName = model.project(project)?.kind == .personal ? "Topics" : "Threads"
          // One glass capsule: the machine this coordinator runs on, a
          // hairline, the project's threads, which the list beside it
          // already shows on a wide screen, then Show, since a coordinator
          // has no thread menu to hold it.
          let switches: Bool = {
            guard case .project = target else { return false }
            return OrchestratorSwitcher.choices(model.project(project)?.members ?? [], current: project).count > 1
          }()
          let showsThreads = !threadsOnScreen(project)
          HStack(spacing: 0) {
            if switches {
              OrchestratorSwitcher(current: project)
              if showsThreads {
                Rectangle()
                  .fill(Color.weave.line)
                  .frame(width: WeaveSize.hairline, height: 20)
                  .accessibilityHidden(true)
              }
            }
            if showsThreads {
              Button {
                showThreads(of: project)
              } label: {
                Label(listName, systemImage: "bubble.left.and.bubble.right")
                  .labelStyle(ThreadsLabelStyle(showsTitle: threadsLabel))
                  .font(.weave(.callout, weight: .semibold))
                  .foregroundStyle(needsYou ? Color.weave.warn : Color.weave.ink)
                  .padding(.horizontal, WeaveSpacing.s3)
                  .frame(minHeight: WeaveSize.minTap)
                  .contentShape(Rectangle())
              }
              .buttonStyle(PressableStyle())
              .accessibilityLabel(listName)
              .accessibilityIdentifier("chat.threads")
            }
            if switches || showsThreads {
              Rectangle()
                .fill(Color.weave.line)
                .frame(width: WeaveSize.hairline, height: 20)
                .accessibilityHidden(true)
            }
            ChatShowMenuButton(target: target)
          }
          .weaveGlass(in: Capsule(), interactive: true)
        case let .thread(thread):
          if !usesRail { threadControls(thread) }
        }
      }
    }
  }

  private var isAide: Bool {
    if case .aide = target { return true }
    return false
  }

  /// The list beside this coordinator already holds its threads. Percy's
  /// threads are in every level of the list, so it counts once the list shows.
  private func threadsOnScreen(_ project: ProjectRef) -> Bool {
    guard sidebarVisible, !router.showsColumnOnly(in: model) else { return false }
    return router.sidebarScope(in: model) == model.project(project)?.ref
  }

  /// On a wide screen the threads come up beside the coordinator; on a
  /// phone they are their own screen.
  private func showThreads(of project: ProjectRef) {
    guard wide else {
      nav.push(.overview(project))
      return
    }
    withAnimation(.snappy) {
      router.isSidebarCollapsed = false
      if router.showsColumnOnly(in: model) { router.choosePanes(.both, in: model) }
      router.sidebarShowsAllProjects = false
      if isAide {
        // Kept beside the column, Percy's threads come up next to it;
        // otherwise they open in its place.
        if !router.showsThreadsBeside(in: model) { nav.push(.overview(project)) }
      } else if let row = model.project(project)?.ref {
        router.showProject(row, in: model)
      }
    }
  }

  /// Beside the list, a thread's controls move into the status rail of an
  /// unfolded iPhone Duo, on the centre of its clock and Wi-Fi. They sit at the
  /// rail's foot: the system's own icons run down from the top, and on a phone
  /// with a call, a recording or a Focus on they reach well past the clock.
  private var usesRail: Bool {
    sidebarVisible && !isBesideCoordinator && target.threadRef != nil && railWidth >= WeaveSize.statusRailMinWidth
  }

  @ViewBuilder private var rail: some View {
    if usesRail, let thread = target.threadRef {
      VStack(spacing: 0) { threadControlButtons(thread) }
        .padding(.vertical, 2)
        .weaveGlass(in: Capsule(), interactive: true)
        .padding(.bottom, WeaveSpacing.s4)
        .padding(.trailing, railWidth / 2 + WeaveSize.statusRailCenterOffset - WeaveSize.minTap / 2)
        .ignoresSafeArea(.container, edges: .trailing)
        .accessibilityIdentifier("chat.rail")
    }
  }

  @ViewBuilder private var titleCapsule: some View {
    switch target {
    case let .aide(ref), let .project(ref):
      let project = model.project(ref)
      let kind = ChatKindLine.make(for: target, machine: session.machineLabel, in: model)
      TitleCapsule(
        title: project?.title ?? session.title,
        subtitle: kind?.text ?? session.subtitle,
        compactSubtitle: kind?.shortText,
        subtitleSymbol: kind?.symbol,
        hint: "Opens project settings",
        action: { router.sheet = .projectSettings(LinkedProjectState.settingsTarget(ref, in: model)) }
      ) {
        ProjectAvatar(icon: project?.icon.avatarIcon ?? .none, title: project?.title ?? session.title, size: WeaveSize.titleTile)
      }
    case let .thread(ref):
      let coordinator = router.coordinator(returningFrom: ref, in: model)
      // Beside the list the machine control moves to the Duo's status rail,
      // under the system's own indicators, so the line names the machine.
      let kind = ChatKindLine.make(for: target, machine: session.machineLabel, projectTitle: session.projectTitle, coordinator: coordinator, namesMachine: usesRail, in: model)
      TitleCapsule(
        title: model.thread(ref)?.title ?? session.title,
        subtitle: kind?.text ?? session.subtitle,
        compactSubtitle: kind?.shortText,
        subtitleSymbol: kind?.symbol,
        subtitleLink: coordinatorLink(from: ref, hint: kind?.coordinatorHint),
        isPlain: sidebarVisible,
        hint: "Shows thread details",
        action: { router.sheet = .threadInfo(ref) }
      )
    }
  }

  /// "Thread in specweave" opens the project's coordinator, when it has one;
  /// the hint is only set then.
  private func coordinatorLink(from ref: ThreadRef, hint: String?) -> TitleCapsuleLink? {
    guard let hint else { return nil }
    return TitleCapsuleLink(hint: hint, identifier: "chat.kind") {
      withAnimation(.snappy) { router.returnToCoordinator(from: ref, on: nav, wide: wide, in: model) }
    }
  }

  private func threadControls(_ ref: ThreadRef) -> some View {
    HStack(spacing: 0) { threadControlButtons(ref) }
      .padding(.horizontal, 2)
      .weaveGlass(in: Capsule(), interactive: true)
  }

  @ViewBuilder private func threadControlButtons(_ ref: ThreadRef) -> some View {
    let summary = model.thread(ref)
    let machine = model.machine(ref.environmentId)
    let status = machine?.status.weaveStatus ?? (session.machineOnline ? .online : .offline)
    let name = machine?.displayName ?? session.machineLabel
    deviceButton(ref)
    Button {
      nav.push(.machine(ref.environmentId))
    } label: {
      // The name says which machine runs the thread; the glyph joins it only where the header
      // has room. In the narrow status rail the name shrinks to fit the rail's width.
      MachineBadge(
        status: status,
        label: name.isEmpty ? nil : name,
        size: 17,
        showsIcon: !usesRail && layoutClass >= .large,
        lineLimit: 1
      )
      .minimumScaleFactor(usesRail ? 0.6 : 1)
      .frame(maxWidth: usesRail ? WeaveSize.minTap - 4 : WeaveSize.machineNameMaxWidth)
      .padding(.horizontal, usesRail || name.isEmpty ? 0 : WeaveSpacing.s2)
      .frame(minWidth: WeaveSize.minTap, minHeight: WeaveSize.minTap)
      .contentShape(Rectangle())
    }
    .buttonStyle(PressableStyle())
    .accessibilityLabel(session.machineOnline ? "\(session.machineLabel), \(status.label)" : "Connection options")
    .accessibilityHint("Shows the machine")
    .accessibilityIdentifier(session.machineOnline ? "chat.machine" : "chat.connection-options")

    ThreadActionsMenu(
      thread: ref,
      isPinned: summary?.isPinned ?? false,
      isResolved: summary?.isResolved ?? false,
      offersHandoff: summary?.projectRef.flatMap({ model.project($0) })?.kind != .personal
    ) { threadMenuAction($0, on: ref) }
    .equatable()
  }

  /// Opens the simulator or emulator this thread has open; a menu when it has several.
  @ViewBuilder private func deviceButton(_ ref: ThreadRef) -> some View {
    let sessions = model.deviceSessions(for: ref)
    let label = Image(systemName: sessions.first?.isAndroid == true && sessions.count == 1 ? "candybarphone" : "iphone")
      .font(.system(size: 17, weight: .semibold))
      .foregroundStyle(Color.weave.ink)
      .frame(width: WeaveSize.minTap, height: WeaveSize.minTap)
      .contentShape(Rectangle())
    if sessions.count == 1, let session = sessions.first {
      Button {
        deviceViewer = DeviceViewerRoute(machineId: ref.environmentId, key: session.id)
      } label: { label }
        .buttonStyle(PressableStyle())
        .accessibilityLabel("Device, \(session.name)")
        .accessibilityHint("Shows the device this thread opened")
        .accessibilityIdentifier("thread.device")
    } else if sessions.count > 1 {
      Menu {
        ForEach(sessions) { session in
          Button {
            deviceViewer = DeviceViewerRoute(machineId: ref.environmentId, key: session.id)
          } label: {
            Label(session.detail.isEmpty ? session.name : "\(session.name) · \(session.detail)", systemImage: session.isAndroid ? "candybarphone" : "iphone")
          }
        }
      } label: { label }
        .menuIndicator(.hidden)
        .buttonStyle(.plain)
        .accessibilityLabel("Devices, \(sessions.count)")
        .accessibilityIdentifier("thread.device")
    }
  }

  private func threadMenuAction(_ action: ThreadMenuAction, on ref: ThreadRef) {
    switch action {
    case .handoff: showingHandoff = true
    case .copyId:
      WeaveClipboard.copy(ref.threadId)
      router.toast = WeaveToastMessage("Copied", kind: .pass, systemImage: "doc.on.doc")
    case .rename:
      renameText = model.thread(ref)?.title ?? session.title
      renaming = true
    case .archive: confirmArchive = true
    case .delete: confirmDelete = true
    case let .perform(action): perform(action, on: ref)
    }
  }

  // MARK: Composer

  /// Landscape phones are short: notices take fewer lines, and while typing
  /// the increment row steps aside so the transcript stays in view.
  private var isShort: Bool { verticalSizeClass == .compact }

  /// Agents at work under this chat: a coordinator's threads, a thread's subagents.
  private var workingAgents: Int {
    switch target {
    case let .aide(project), let .project(project):
      return model.threads(in: project).count { $0.activity == .working }
    case .thread:
      return session.rows.count(where: \.isRunningSubagent)
    }
  }

  private func openAgents() {
    switch target {
    case let .aide(project), let .project(project):
      if isBesideCoordinator, router.showsThreadsBeside(in: model) {
        // The threads are already beside this coordinator; make sure they show.
        if router.showsColumnOnly(in: model) { withAnimation(.snappy) { router.choosePanes(.both, in: model) } }
      } else if isBesideCoordinator {
        withAnimation(.snappy) { router.showsCoordinatorBeside = false }
      } else {
        nav.push(.overview(project))
      }
    case .thread:
      if let first = session.rows.first(where: \.isRunningSubagent) {
        reveal(first.id)
        withAnimation(.easeOut(duration: 0.25)) { position.scrollTo(id: first.id) }
      }
    }
  }

  private var composerArea: some View {
    VStack(spacing: WeaveSpacing.s2) {
      if sidebarVisible || isBesideCoordinator, !(isShort && composerFocused), workingAgents > 0 {
        Button(action: openAgents) {
          Label(workingAgents == 1 ? "1 agent" : "\(workingAgents) agents", systemImage: "person.2")
            .font(.weave(.caption, weight: .medium))
            .foregroundStyle(Color.weave.muted)
            .padding(.horizontal, WeaveSpacing.s3)
            .frame(minHeight: 32)
            .weaveGlass(in: Capsule(), interactive: true)
            .contentShape(Capsule())
        }
        .buttonStyle(PressableStyle())
        .frame(minHeight: WeaveSize.minTap)
        .accessibilityLabel(workingAgents == 1 ? "1 agent working" : "\(workingAgents) agents working")
        .accessibilityIdentifier("chat.agents")
      }
      // Only a worker thread with a bound SpecWeave increment shows it; a
      // coordinator or Percy chat never does.
      if !(isShort && composerFocused), increment != nil || session.plan != nil || showsModelOptions {
        HStack {
          if let increment {
            TaskProgressPill(settled: increment.settledCount, total: increment.tasks.count) { showingIncrement = true }
              .accessibilityIdentifier("chat.increment")
              .transition(.opacity.combined(with: .scale(scale: 0.9)))
          }
          if showsModelOptions {
            ModelOptionsMenu(
              model: session.coordinatorModel ?? chosenModelName ?? "Model",
              brand: chosenBrand,
              traits: chosenTraits,
              runtimeMode: threadSummary?.runtimeMode,
              canChooseModel: session.canEditCoordinatorModel || canChooseModel,
              hasPendingChanges: !(router.optionDrafts[target] ?? []).isEmpty || router.modelDrafts[target] != nil,
              hasPendingModel: router.modelDrafts[target] != nil,
              onSet: setOption,
              onChooseModel: { showingModelPicker = true },
              onAccess: setAccess
            )
            .equatable()
            .layoutPriority(-1)
          }
          Spacer(minLength: 0)
          if let plan = session.plan {
            Button { scrollToPlan() } label: {
              Text("Provider checklist · \(plan.completed)/\(plan.total)")
                .font(.weave(.caption))
                .frame(minHeight: WeaveSize.minTap)
                .contentShape(Rectangle())
            }
              .transition(.opacity.combined(with: .scale(scale: 0.9)))
          }
        }
      }
      if let notice = connectionNotice {
        Banner(notice.message, kind: notice.kind, actionTitle: notice.action == nil ? nil : notice.actionTitle, action: notice.action, lineLimit: isShort ? 2 : nil)
      }
      if let notice = session.teamRulesNotice {
        Banner(notice.message, title: notice.title, kind: .warn, actionTitle: notice.switchTitle, action: notice.switchTo == nil ? nil : { lowerMode(notice) }, lineLimit: isShort ? 2 : nil)
      }
      if let error = session.lastError {
        ChatErrorBanner(message: error, changeModel: changeModelAction, dismiss: { session.lastError = nil })
      }
      if let error = dictation.error {
        Banner(error, kind: .fail, onDismiss: { dictation.clearError() })
      }
      if let request = pendingAccess {
        request.card(agent: agentName, style: .composer, isBusy: busyRequests.contains(request.itemId), maxHeight: accessCardMaxHeight, waitingCount: pendingAccesses.count, machine: session.machineLabel.isEmpty ? nil : session.machineLabel) { answer in
          answerAccess(request, answer)
        }
        .id(request.itemId)
        .transition(.move(edge: .bottom).combined(with: .opacity))
      }
      if !pendingImages.isEmpty || photosPending {
        ComposerAttachmentStrip(images: pendingImages, isLoading: photosPending) { image in
          router.attachmentDrafts[target]?.removeAll { $0.id == image.id }
        }
      }
      ComposerBar(
        text: draft,
        selection: $composerSelection,
        isRunning: session.showsRunning,
        placeholder: session.showsRunning ? nil : placeholder,
        blockedReason: savingModel ? "Saving model…" : session.machineOnline ? (session.sendBlockedReason ?? (photosPending ? "Preparing photos…" : nil)) : session.machineSettling ? "Connecting…" : approvalMachine?.approvalComposerLine ?? "Machine unavailable. Your draft is kept.",
        hasAttachments: !pendingImages.isEmpty,
        // Set only from a thread's runs, so chats without runs offer none.
        suggestion: session.isStale ? nil : session.promptSuggestion,
        focus: $composerFocused,
        onSend: { send() },
        onStop: session.isStale ? nil : { stop() },
        onMic: { dictation.toggle(language: dictationLanguage, draft: draft, cursor: DictationText.cursor(composerSelection, in: draft.wrappedValue)) },
        isDictating: dictation.isActive,
        onAcceptSuggestion: { draft.wrappedValue = $0 }
      )
      .attachmentControl {
        WeaveIconButton("plus", label: "Attach", style: .sunken, size: WeaveSize.innerControl) {
          choosingAttachment = true
        }
        .attachmentPickers(isChoosing: $choosingAttachment, onLoading: { loading in
          if loading { router.beginPhotoBatch(for: target) }
          else { router.finishPhotoBatch(for: target) }
        }) { addPhotos($0, failed: $1) }
      }
    }
    .frame(maxWidth: WeaveSize.readableColumn)
    .frame(maxWidth: .infinity)
    .padding(.horizontal, WeaveSpacing.gutter)
    .padding(.top, WeaveSpacing.s2)
    // Sits right on the home indicator area; leaves a gap above the keyboard.
    .padding(.bottom, composerFocused ? WeaveSpacing.s2 : 0)
    .animation(.snappy, value: session.plan)
    .animation(.snappy, value: increment)
    .animation(.snappy, value: session.lastError)
    .animation(.snappy, value: pendingAccess?.itemId)
    .animation(.snappy, value: composerFocused)
  }

  /// Reads the linked SpecWeave increment when the chat opens and again
  /// when a run ends, never on a timer.
  private var incrementKey: String { "\(target)-\(session.isRunning)-\(session.machineOnline)" }

  private func loadIncrement() async {
    guard ChatKindLine.showsIncrement(target) else { increment = nil; return }
    guard session.machineOnline, !session.isRunning || increment == nil else { return }
    // A failed read keeps what is shown; a read that finds no binding clears it.
    switch try? await model.engine.incrementProgress(for: target) {
    case let .bound(progress)?: increment = progress
    case .unbound?: increment = nil
    default: break
    }
  }

  private var placeholder: String {
    switch target {
    case .aide: "Ask Percy anything…"
    case let .project(project):
      // With a thread from another machine beside it, say whose coordinator this is.
      if isBesideCoordinator, OrchestratorSwitcher.choices(model.project(project)?.members ?? [], current: project).count > 1, !session.machineLabel.isEmpty {
        "Message the coordinator on \(session.machineLabel)…"
      } else {
        "Message the coordinator…"
      }
    case .thread: sidebarVisible && !session.machineLabel.isEmpty ? "Work on \(session.machineLabel)" : "Message…"
    }
  }

  private struct ConnectionNotice {
    let message: String
    let kind: WeaveNoticeKind
    var coveredMachine: String? = nil
    var actionTitle = "Reconnect"
    let action: (() -> Void)?
  }

  private var connectionNotice: ConnectionNotice? {
    let label = machineLabel
    let machineId = target.environmentId
    // Still on its first attempt: the machine badge says "Connecting"; no warning yet.
    if session.machineSettling { return nil }
    if !session.machineOnline {
      // The transcript itself says the machine is offline and offers Reconnect.
      if showsOfflineTranscript { return nil }
      if let machine = approvalMachine, let code = machine.deviceApprovalCode {
        // One action fits the banner: the way to keep working wins; the
        // toolbar's laptop button still opens Connection options.
        if let other = reachableOrchestrator {
          return ConnectionNotice(message: "\(machine.approvalBanner(code: code)) \(other.machineLabel)'s coordinator is available.", kind: .info, actionTitle: "Continue on \(other.machineLabel)'s coordinator", action: { showOrchestrator(other.ref) })
        }
        return ConnectionNotice(message: machine.approvalBanner(code: code), kind: .info, actionTitle: "Connection options", action: { nav.push(.machine(machineId)) })
      }
      if let machine = model.machine(machineId), machine.isDisconnected || !machine.canRetryConnection {
        return ConnectionNotice(message: machine.recoveryTitle, kind: .info, actionTitle: "Connection options", action: { nav.push(.machine(machineId)) })
      }
      // The composer already explains a blocked send; the banner adds the way
      // out, and only mentions saved messages when there are some.
      let message: String
      if target.projectRef != nil { message = asleepMessage }
      else if session.rows.isEmpty { message = "\(label) is offline." }
      else { message = session.sendBlockedReason == nil ? "\(label) is offline. Showing saved messages." : "Showing saved messages." }
      if let other = reachableOrchestrator {
        return ConnectionNotice(message: message, kind: .warn, coveredMachine: machineId, actionTitle: "Continue on \(other.machineLabel)'s coordinator", action: { showOrchestrator(other.ref) })
      }
      return ConnectionNotice(message: message, kind: .warn, action: { model.engine.reconnect(machineId: machineId) })
    }
    if session.isStale {
      return ConnectionNotice(message: "Showing saved messages. Live updates resume when \(label) reconnects.", kind: .info, action: nil)
    }
    return nil
  }

  private var draft: Binding<String> {
    Binding(
      get: { router.drafts[target] ?? "" },
      set: { router.drafts[target] = $0 }
    )
  }

  // MARK: Actions

  private var photosPending: Bool { router.pendingPhotoBatches[target, default: 0] > 0 }

  private var pendingImages: [OutgoingImage] { router.attachmentDrafts[target] ?? [] }

  /// Pictures in replies load from this conversation's machine and open in the file viewer.
  private var imageLoader: MarkdownImageLoader {
    let engine = model.engine
    let target = target
    return MarkdownImageLoader(
      connection: "\(target.environmentId)-\(model.machine(target.environmentId)?.status.isOnline == true)",
      url: { path, thumbnail in try? await engine.hostFileURL(path: path, thumbnail: thumbnail, for: target) },
      open: { path in hostFile = HostFileRoute(path: path) }
    )
  }

  private func openThreadLink(_ url: URL, in row: TranscriptRow) {
    let markdown: String? = switch row.kind {
    case let .user(text, _, _): text
    case let .assistant(text, _): text
    default: nil
    }
    openThreadLink(url, markdown: markdown)
  }

  private func openThreadLink(_ url: URL, markdown: String?) {
    if let path = HostFileLink.path(url) {
      hostFile = HostFileRoute(path: path)
      return
    }
    guard let route = MarkdownThreadLink.route(url) else {
      router.showError(SyncError.sendBlocked("This thread link is invalid."))
      return
    }
    let label = markdown.flatMap { MarkdownThreadLink.label(of: url, in: $0) }
    let origin = target.environmentId
    // The archived read can take a while: a new tap or leaving this chat replaces it.
    openingLink?.cancel()
    openingLink = Task {
      do {
        let thread = try await model.openThreadLink(threadId: route.threadId, environmentId: route.environmentId, threadIds: route.threadIds, title: route.title, label: label, from: origin)
        if !Task.isCancelled { router.pushThread(thread, on: nav, in: model) }
      } catch {
        if !Task.isCancelled { router.showError(error) }
      }
    }
  }

  private func addPhotos(_ photos: [Data], failed: Int) {
    if failed > 0 { session.lastError = failed == 1 ? "A photo could not be loaded. Try again." : "\(failed) photos could not be loaded. Try again." }
    guard !photos.isEmpty else { return }
    let target = target
    router.beginPhotoBatch(for: target)
    Task {
      defer { router.finishPhotoBatch(for: target) }
      let first = pendingImages.count
      let encoded = await Task.detached(priority: .userInitiated) {
        photos.enumerated().map { index, data in Result { try PhotoAttachmentEncoder.encode(data, index: first + index + 1) } }
      }.value
      for result in encoded {
        switch result {
        case let .success(image): router.attachmentDrafts[target, default: []].append(image)
        case let .failure(error): session.lastError = error.localizedDescription
        }
      }
    }
  }

  private func lowerMode(_ notice: ChatTeamRulesNotice) {
    guard let thread = notice.thread, let mode = notice.switchTo else { return }
    Task {
      do {
        try await model.engine.perform(.setRuntimeMode(mode), on: thread)
      } catch {
        session.lastError = error.localizedDescription
      }
    }
  }

  private var threadSummary: ThreadSummary? { target.threadRef.flatMap { model.thread($0) } }

  private var changeModelAction: (() -> Void)? {
    guard session.machineOnline, !savingModel, session.canEditCoordinatorModel || (canChooseModel && session.sendBlockedReason == nil) else { return nil }
    return { showingModelPicker = true }
  }

  private var asleepMessage: String {
    CoordinatorRecovery.asleep(machineLabel, lastSeen: session.machineLastSeenAt)
  }

  private var showsModelOptions: Bool {
    if target.projectRef != nil { return session.machineOnline && session.canEditCoordinatorModel && !savingModel }
    guard let thread = threadSummary, session.sendBlockedReason == nil else { return false }
    return thread.traits?.isEmpty == false || thread.runtimeMode != nil || canChooseModel
  }

  /// A model sent from here that the thread does not run on yet: a queued
  /// message switches the thread only when its run starts. Later messages keep
  /// naming it until the thread's own selection catches up.
  private var sentModel: ModelSelection? {
    guard let sent = router.sentModels[target],
          ModelChoice.sameSelection(threadSummary?.modelSelection, sent.threadWas),
          !Self.runStarted(threadSummary?.latestRunStartedAt, after: sent.runStartedBefore)
    else { return nil }
    return sent.selection
  }

  /// A run started after the send. A queued run counts as latest before it
  /// starts, with no start time, so only a later start time spends it.
  static func runStarted(_ latest: Date?, after before: Date?) -> Bool {
    guard let latest else { return false }
    guard let before else { return true }
    return latest > before
  }

  /// The selection the next message builds on, without this composer's
  /// unsent pick: a sent model still on its way, else the thread's own.
  private var baseSelection: ModelSelection? { sentModel ?? threadSummary?.modelSelection }

  /// The model the next message runs on: the unsent pick, else the base.
  private var nextSelection: ModelSelection? { router.modelDrafts[target] ?? baseSelection }

  private func choice(for selection: ModelSelection?) -> ModelChoice? {
    guard let selection else { return nil }
    return threadSummary?.modelChoices.first { $0.matches(selection) }
  }

  /// The options of the model the next message runs on. A picked or sent
  /// model shows its own (from its defaults); the thread's model shows the
  /// thread's values.
  private var baseTraits: ModelTraits? {
    if router.modelDrafts[target] == nil, sentModel == nil { return threadSummary?.traits }
    guard let selection = nextSelection else { return nil }
    return choice(for: selection)?.traits(for: selection)
  }

  /// Those options with the ones chosen here laid over them.
  private var chosenTraits: ModelTraits? {
    guard let traits = baseTraits else { return nil }
    return (router.optionDrafts[target] ?? []).reduce(traits) { $0.setting($1.id, to: $1.value) }
  }

  /// The model the chip names: the one the next message runs on. The
  /// thread's identity is the fallback; it may name a running fallback model.
  private var chosenModelName: String? {
    choice(for: nextSelection)?.name ?? unlistedModels.first(where: \.isPicked)?.name ?? threadSummary?.identity.model
  }

  /// The choice the menu checks.
  private var chosenModelId: String? { choice(for: nextSelection)?.id }

  /// The chip's logo: the picked model's provider's, which may have none.
  private var chosenBrand: String? {
    if let choice = choice(for: nextSelection) { return choice.brand }
    if let unlisted = unlistedModels.first(where: \.isPicked) { return unlisted.brand }
    return threadSummary?.identity.providerBrand
  }

  /// Models the machine no longer lists that Send still uses or goes back to.
  private var unlistedModels: [ModelPicker.Unlisted] {
    ModelPicker.unlisted(
      pick: router.modelDrafts[target], base: baseSelection, baseIsThreads: sentModel == nil,
      thread: threadSummary?.modelSelectionIdentity, remembered: router.pickedModels[target] ?? [], in: threadSummary?.modelChoices ?? []
    )
  }

  /// The unsent pick and its options go; the next message runs on the base.
  private func dropModelPick() {
    router.optionDrafts[target] = nil
    router.modelDrafts[target] = nil
  }

  /// Whether there is another model to switch to, or a pick to take back.
  private var canChooseModel: Bool {
    let count = threadSummary?.modelChoices.count ?? 0
    return count > 1 || router.modelDrafts[target] != nil || (count == 1 && chosenModelId == nil)
  }

  private func setOption(_ id: String, _ value: ModelOption.Value) {
    var chosen = router.optionDrafts[target] ?? []
    chosen.removeAll { $0.id == id }
    // Back to the model's own value: nothing left to send.
    if baseTraits?.selection.option(id) != value { chosen.append(ModelOption(id: id, value: value)) }
    router.optionDrafts[target] = chosen.isEmpty ? nil : chosen
  }

  private func setModel(_ choice: ModelChoice) {
    guard choice.id != chosenModelId else { return }
    // Options belong to a model; a different model starts from its own.
    router.optionDrafts[target] = nil
    if let base = baseSelection, choice.matches(base) {
      router.modelDrafts[target] = nil
    } else if let own = threadSummary?.modelSelection, choice.matches(own) {
      // Back to the thread's own model while a sent one is on its way: keep its options.
      router.modelDrafts[target] = own
    } else {
      router.modelDrafts[target] = choice.selection
      router.pickedModels[target] = Array(([choice] + (router.pickedModels[target] ?? []).filter { $0.id != choice.id }).prefix(4))
    }
  }

  private func setAccess(_ mode: RuntimeModeChoice) {
    guard let thread = target.threadRef, threadSummary?.runtimeMode != mode else { return }
    Task {
      do {
        try await model.engine.perform(.setRuntimeMode(mode), on: thread)
      } catch {
        session.lastError = error.localizedDescription
      }
    }
  }

  private func send() {
    guard !savingModel, !photosPending else { return }
    dictation.stop()
    let original = router.drafts[target] ?? ""
    let text = original.trimmingCharacters(in: .whitespacesAndNewlines)
    let images = pendingImages
    guard !text.isEmpty || !images.isEmpty else { return }
    router.drafts[target] = ""
    router.attachmentDrafts[target] = nil
    let chosen = router.optionDrafts[target] ?? []
    let picked = router.modelDrafts[target]
    // A pick or a sent model still on its way is sent whole, whether or not
    // the catalog lists it right now; otherwise only changed options go.
    let modelBase = picked ?? sentModel
    let selection: ModelSelection? = if let modelBase {
      ModelTraits.merging(modelBase, with: chosen)
    } else {
      chosen.isEmpty ? nil : threadSummary?.traits.map { ModelTraits.merging($0.selection, with: chosen) }
    }
    if sentModel == nil { router.sentModels[target] = nil }
    let previousSent = router.sentModels[target]
    var sent: SentModel?
    if modelBase != nil, let selection {
      sent = SentModel(selection: selection, threadWas: threadSummary?.modelSelection, runStartedBefore: threadSummary?.latestRunStartedAt)
      router.sentModels[target] = sent
    }
    router.optionDrafts[target] = nil
    router.modelDrafts[target] = nil
    let sendId = UUID()
    router.lastSendIds[target] = sendId
    session.lastError = nil
    isNearBottom = true
    let target = target
    Task {
      do {
        try await model.engine.send(text, images: images, modelSelection: selection, to: target)
      } catch {
        // Only this send's own record is undone; a later send's stays.
        if let sent, router.sentModels[target]?.id == sent.id { router.sentModels[target] = previousSent }
        // A pick or options made while the send ran, or a later send, win over the failed ones.
        if router.lastSendIds[target] == sendId {
          if router.modelDrafts[target] == nil { router.modelDrafts[target] = picked }
          if router.optionDrafts[target] == nil, !chosen.isEmpty, router.modelDrafts[target] == picked { router.optionDrafts[target] = chosen }
        }
        // Whatever was added while the upload ran stays, after what failed to send.
        let added = router.drafts[target] ?? ""
        router.drafts[target] = added.isEmpty ? original : "\(original)\n\(added)"
        router.attachmentDrafts[target] = images + (router.attachmentDrafts[target] ?? [])
        session.lastError = error.localizedDescription
      }
    }
  }

  private func stop() {
    let target = target
    Task {
      do {
        try await model.engine.stop(target)
      } catch {
        session.lastError = error.localizedDescription
      }
    }
  }

  private func respond(_ requestId: String, _ decision: ApprovalDecision) {
    guard !busyRequests.contains(requestId) else { return }
    busyRequests.insert(requestId)
    let target = target
    Task {
      do {
        try await model.engine.respond(to: requestId, in: target, decision: decision)
      } catch {
        router.showError(error)
      }
      busyRequests.remove(requestId)
    }
  }

  private func answerAccess(_ request: AccessRequestRow, _ answer: AccessAnswer) {
    guard !busyRequests.contains(request.itemId) else { return }
    busyRequests.insert(request.itemId)
    let target = target
    Task {
      do {
        try await model.engine.answerAccess(request, in: target, answer: answer)
      } catch {
        router.showError(error)
      }
      busyRequests.remove(request.itemId)
    }
  }

  private func perform(_ action: ThreadAction, on thread: ThreadRef) {
    Task {
      do {
        try await model.engine.perform(action, on: thread)
        switch action {
        case .archive, .delete: leave()
        case .markUnread: router.toast = WeaveToastMessage("Marked unread", kind: .info, systemImage: "envelope.badge")
        case .resolve: router.toast = WeaveToastMessage("Resolved", kind: .pass)
        default: break
        }
      } catch {
        router.showError(error)
      }
    }
  }

  private func leave() {
    if isPushed {
      dismiss()
    } else {
      router.root = nil
    }
  }

  /// Lays out enough rows for `id` before scrolling to it.
  private func reveal(_ id: TranscriptRow.ID) {
    rowLimit = TranscriptWindow.limit(revealing: id, in: visibleRows, current: rowLimit)
  }

  private func scrollToPlan() {
    guard let row = session.rows.last(where: { if case .plan = $0.kind { true } else { false } }) else { return }
    reveal(row.id)
    withAnimation(.easeOut(duration: 0.3)) { position.scrollTo(id: row.id, anchor: .top) }
  }
}

/// Memoizes `TranscriptFolding.rows` across SwiftUI body evaluations so scrolling,
/// keyboard frames, and typing never re-fold the entire transcript. Large transcripts
/// fold off the main actor while keeping the prior rows visible until ready.
@Observable
@MainActor
private final class TranscriptFoldCache {
  private struct Key: Equatable, Sendable {
    let revision: Int
    let detail: TimelineDetail
    let isRunning: Bool
    let expandedFolds: Set<String>
  }

  /// Observed version counter incremented asynchronously when an off-main-actor fold finishes.
  private var publishedGeneration = 0

  @ObservationIgnored private var cachedKey: Key?
  @ObservationIgnored private var cachedRows: [TranscriptRow] = []
  @ObservationIgnored private var inFlightKey: Key?
  @ObservationIgnored private var foldTask: Task<Void, Never>?

  func rows(
    source: [TranscriptRow],
    revision: Int,
    detail: TimelineDetail,
    isRunning: Bool,
    expandedFolds: Set<String>
  ) -> [TranscriptRow] {
    _ = publishedGeneration
    let key = Key(revision: revision, detail: detail, isRunning: isRunning, expandedFolds: expandedFolds)
    if cachedKey == key {
      return cachedRows
    }
    if source.count <= 40 {
      foldTask?.cancel()
      foldTask = nil
      inFlightKey = nil
      let folded = TranscriptFolding.rows(source, detail: detail, isRunning: isRunning, expandedFolds: expandedFolds)
      cachedKey = key
      cachedRows = folded
      return folded
    }
    if inFlightKey != key {
      foldTask?.cancel()
      inFlightKey = key
      let snapshot = source
      foldTask = Task.detached(priority: .userInitiated) { [weak self] in
        let folded = TranscriptFolding.rows(snapshot, detail: detail, isRunning: isRunning, expandedFolds: expandedFolds)
        guard !Task.isCancelled else { return }
        await MainActor.run { [weak self] in
          guard let self, self.inFlightKey == key else { return }
          self.cachedKey = key
          self.cachedRows = folded
          self.inFlightKey = nil
          self.foldTask = nil
          self.publishedGeneration &+= 1
        }
      }
    }
    return cachedRows.isEmpty ? source : cachedRows
  }
}
