import Foundation
import SWCTransport
import SWCWire

extension LiveEngine {
  // MARK: - Pairing

  public func pair(link: String) async throws -> MachineSummary {
    try await pair(link: link, expectedEnvironmentId: nil)
  }

  /// With `expectedEnvironmentId` ("Pair again" on a known machine), a link to
  /// any other machine fails before its one-time code is spent.
  public func pair(link: String, expectedEnvironmentId: String?) async throws -> MachineSummary {
    let pairing = MachinePairing(http: http, credentials: credentials, registry: registry)
    let result: PairingResult
    do {
      result = try await pairing.pair(link: link, clientLabel: options.clientLabel(), expectedEnvironmentId: expectedEnvironmentId)
    } catch {
      throw SyncError.wrap(error)
    }
    let env = result.record.environmentId
    let entry = await adopt(result)
    if let fleetCache { await fleetCache.undismiss(env) }
    // A new machine paired by hand lists its projects; pairing a known one
    // again ("Pair again" on a worker) keeps its place.
    if expectedEnvironmentId == nil { await markHome(env) }
    publishNow()

    // Give the new connection a moment so the summary shows it online.
    let deadline = ContinuousClock.now + options.socketWait
    let settled: Set<MachineConnection.State> = [.connected, .needsRepair, .unsupported]
    while ContinuousClock.now < deadline, machines[env] === entry, !settled.contains(entry.status.state) {
      try? await Task.sleep(for: .milliseconds(100))
    }
    return summary(entry)
  }

  /// Takes a new or renewed pairing into the machine list.
  func adopt(_ result: PairingResult, resumeConnection: Bool = true) async -> MachineEntry {
    if let existing = machines[result.record.environmentId] {
      var record = result.record
      if !resumeConnection { record.enabled = existing.record.enabled }
      existing.record = record
      existing.permissions = result.credential.permissions
      existing.tokenDaysLeft = result.credential.daysLeft()
      await existing.connection.update(record)
      await existing.connection.reconnect()
      return existing
    }
    return addMachine(result.record, credential: result.credential)
  }

  /// A removed machine is not paired again from another machine's fleet.
  public func removeMachine(id: String) {
    guard let entry = machines.removeValue(forKey: id) else { return }
    if let fleetCache { Task { await fleetCache.dismiss(id) } }
    fleetHome.remove(id)
    machineOrder.removeAll { $0 == id }
    entry.cancel()
    entry.socket = nil
    let connection = entry.connection
    let registry = self.registry
    Task {
      await connection.setActive(false)
      _ = try? await registry.remove(id)
    }
    do {
      try credentials.remove(for: id)
    } catch {
      Self.log.error("Could not remove the token for \(id, privacy: .public): \(String(describing: error), privacy: .public)")
    }
    for controller in controllers.values where controller.environmentId == id {
      controller.task?.cancel()
      controller.task = nil
      refreshMeta(controller)
    }
    // Thread state of the removed machine is never resumed.
    retainedOrder.removeAll { target in
      guard target.environmentId == id else { return false }
      retainedThreads[target] = nil
      return true
    }
    publishNow()
  }

  /// Pause locally without deleting tokens, routes, cached conversations or drafts.
  public func setConnectionEnabled(_ enabled: Bool, machineId: String) async throws {
    guard let entry = machines[machineId] else { throw SyncError.unknownMachine }
    guard connectionChanges.insert(machineId).inserted else {
      throw SyncError.sendBlocked("The connection is changing. Try again in a moment.")
    }
    defer { connectionChanges.remove(machineId) }
    guard try await registry.update(machineId, { $0.enabled = enabled }) != nil,
          machines[machineId] === entry else { throw SyncError.unknownMachine }
    if !enabled {
      if entry.isOnline { markSeen(entry) }
      entry.socket = nil
      entry.configTask?.cancel()
      entry.shellTask?.cancel()
      entry.settingsTask?.cancel()
      entry.deviceTask?.cancel()
      for controller in controllers.values where controller.environmentId == machineId {
        controller.task?.cancel()
        controller.task = nil
      }
    }
    // Only this field belongs to this operation. Discovery may have added routes
    // while persistence was suspended.
    entry.record.enabled = enabled
    entry.answered = true
    entry.isSynchronized = false
    // Turned back on, it reads "Connecting" through its first attempt; turned
    // off, it has no grace.
    if active { startConnectingGrace(entry) } else { entry.settlingUntil = nil }
    scheduleGraceExpiry()
    publishNow()
    await entry.connection.update(entry.record)
    if enabled { await entry.connection.reconnect() }
  }

  // MARK: - Persi

  /// Creates Persi only once every paired machine is online with its projects
  /// listed: a machine that has not answered may already hold Persi, and a
  /// second one would split the conversation. Every client looks for Persi on
  /// the lowest environment id first, so that is where it goes.
  /// While Persi is turned off it is never created, even by an old route.
  /// Machines can disagree on the switch, so it goes to the lowest id whose
  /// own setting has Persi on; a machine whose settings have not arrived yet
  /// makes this wait rather than refuse.
  public func chooseAideSeat(_ seat: ProjectRef?, link: String) {
    var choice = aideSeats.choice
    choice.picks[link] = seat
    aideSeats.save(choice)
    publishNow()
  }

  public func setupAide() async throws -> ProjectRef {
    if model?.aideEnabled == true, let aide = model?.aide { return aide.ref }
    let enabled = machines.values.filter(\.record.enabled).sorted { $0.environmentId < $1.environmentId }
    let settled = enabled.allSatisfy { $0.settings != nil }
    if settled, !enabled.contains(where: { $0.settings?.aideEnabled == true }) { throw SyncError.aideDisabled }
    guard enabled.contains(where: \.isOnline) else { throw SyncError.noMachineConnected }
    guard settled, enabled.allSatisfy({ $0.isOnline && $0.snapshot != nil }) else { throw SyncError.machinesNotLoaded }
    let nicknames = fleetNicknames
    let targetId = try AideSetting.target(enabled.map { aideMachine($0, nicknames: nicknames) }, readOnlyReason: Self.readOnlyReason)
    guard let entry = machines[targetId] else { throw SyncError.unknownMachine }
    let input = CreateNewProjectInput(name: "Persi", kind: .personal)
    let result = try await withRetry(entry.environmentId) { socket in
      try await Self.decode(CreateNewProjectResult.self, from: socket.call(tag: RpcMethod.createNewProject.rawValue, payload: JSONValue.from(input)))
    }
    return ProjectRef(environmentId: entry.environmentId, projectId: result.projectId)
  }

  // MARK: - Project settings

  public func loadProjectSettings(_ project: ProjectRef) async throws -> ProjectSettingsDraft {
    guard let entry = machines[project.environmentId] else { throw SyncError.unknownMachine }
    let input = WorkspaceReadInput(projectId: project.projectId)
    let result = try await withRetry(project.environmentId) { socket in
      try await Self.decode(WorkspaceReadResult.self, from: socket.call(tag: RpcMethod.workspaceRead.rawValue, payload: JSONValue.from(input)))
    }
    return settingsDraft(result.settings, shell: entry.project(project.projectId), on: entry)
  }

  /// An explicit refresh must also refresh the provider catalog. A
  /// workspace read alone cannot recover from an empty startup catalog.
  public func reloadCoordinatorSettings(_ project: ProjectRef) async throws -> ProjectSettingsDraft {
    guard let entry = machines[project.environmentId] else { throw SyncError.unknownMachine }
    if entry.canOperate {
      try await withRetry(project.environmentId) { socket in
        let generation = entry.catalogGeneration
        let value = try await socket.call(tag: RpcMethod.serverGetConfig.rawValue)
        let config = try await Self.decode(ServerConfig.self, from: value)
        guard entry.socket === socket, entry.catalogGeneration == generation else { return }
        applyCatalog(config, on: entry)
      }
    }
    return try await loadProjectSettings(project)
  }

  private func applyCatalog(_ config: ServerConfig, on entry: MachineEntry) {
    let changed = entry.config?.providers != config.providers
    entry.catalogGeneration += 1
    entry.config = config
    teamRulesChanged(entry, config.teamRules)
    if changed { schedulePublish() }
  }

  /// The shell already carries the revision and model. The machine list and
  /// picker can open without waiting for a separate workspace round trip.
  public func coordinatorSettings(_ project: ProjectRef) -> ProjectSettingsDraft? {
    guard let entry = machines[project.environmentId], let shell = entry.project(project.projectId),
          let settings = shell.workspaceSettings, entry.config != nil else { return nil }
    return settingsDraft(settings, shell: shell, on: entry)
  }

  private func settingsDraft(_ settings: ProjectWorkspaceSettings, shell: ProjectShell?, on entry: MachineEntry) -> ProjectSettingsDraft {
    var draft = ProjectSettingsDraft(
      title: shell?.displayTitle ?? "",
      goal: settings.goal,
      instructions: settings.instructions,
      paused: settings.paused,
      archived: settings.archived,
      coordinatorModel: settings.coordinatorModelSelection.map { modelName($0, on: entry) },
      revision: settings.revision
    )
    draft.savedCoordinatorSelection = settings.coordinatorModelSelection
    if settings.coordinatorModelSelection == nil, let shell {
      draft.inheritedCoordinatorSelection = entry.inheritedCoordinatorModel(for: shell)
    }
    if entry.canOperate {
      draft.coordinatorChoices = ModelChoice.coordinators(providers: entry.config?.providers ?? [])
    }
    return draft
  }

  public func saveProjectSettings(_ draft: ProjectSettingsDraft, for project: ProjectRef) async throws {
    guard let entry = machines[project.environmentId] else { throw SyncError.unknownMachine }
    guard entry.canOperate else { throw SyncError.sendBlocked(Self.readOnlyReason) }
    let title = draft.title.trimmingCharacters(in: .whitespacesAndNewlines)
    guard !title.isEmpty else { throw SyncError.emptyTitle }
    let current = entry.project(project.projectId)?.displayTitle
    let command = ProjectUpdateCommand(
      commandId: Self.newId(),
      projectId: project.projectId,
      title: title == current ? nil : title,
      workspaceSettings: WorkspacePatch(
        expectedRevision: draft.revision,
        goal: draft.goal,
        instructions: draft.instructions,
        coordinatorModelSelection: draft.pickedCoordinatorSelection.map(Nullable.value),
        paused: draft.paused,
        archived: draft.archived
      ),
      projectIcon: draft.icon.map(Self.iconOverride)
    )
    try await updateSettings(command, for: project)
  }

  public func saveCoordinatorModel(_ draft: ProjectSettingsDraft, for project: ProjectRef) async throws {
    guard let entry = machines[project.environmentId] else { throw SyncError.unknownMachine }
    guard entry.isOnline else { throw SyncError.machineOffline(label: displayName(entry)) }
    guard entry.canOperate else { throw SyncError.sendBlocked(Self.readOnlyReason) }
    guard let selection = draft.pickedCoordinatorSelection else { return }
    let command = ProjectUpdateCommand(
      commandId: Self.newId(), projectId: project.projectId,
      workspaceSettings: WorkspacePatch(expectedRevision: draft.revision, coordinatorModelSelection: .value(selection))
    )
    try await updateSettings(command, for: project)
  }

  private func updateSettings(_ command: ProjectUpdateCommand, for project: ProjectRef) async throws {
    let payload = try JSONValue.from(command)
    do {
      let reply = try await withRetry(project.environmentId) { socket in
        try await socket.call(tag: RpcMethod.projectsMutate.rawValue, payload: payload)
      }
      if command.workspaceSettings?.coordinatorModelSelection != nil,
         reply["id"]?.stringValue == project.projectId, let value = reply["workspaceSettings"],
         let settings = try? await Self.decode(ProjectWorkspaceSettings.self, from: value),
         let entry = machines[project.environmentId],
         (entry.project(project.projectId)?.workspaceSettings?.revision ?? -1) < settings.revision,
         (entry.confirmedSettings[project.projectId]?.revision ?? -1) < settings.revision {
        entry.confirmedSettings[project.projectId] = settings
        entry.reconcileConfirmedSettings(for: project.projectId)
        schedulePublish()
      }
    } catch let error as SyncError where Self.isRevisionConflict(error) {
      let latest = try? await loadProjectSettings(project)
      throw SyncError.projectConflict(latest: latest)
    }
  }

  /// The wire form of a chosen icon; `.none` clears it back to the default.
  static func iconOverride(_ icon: ProjectIcon) -> Nullable<ProjectIconOverride> {
    switch icon {
    case let .symbol(name, color): .value(.lucide(name: name, color: color ?? "gray"))
    case let .emoji(emoji): .value(.emoji(emoji))
    case let .monogram(text, color): .value(.monogram(text: text, color: color ?? "gray"))
    case .none: .null
    }
  }

  /// The project changed since its settings were read.
  static func isRevisionConflict(_ error: SyncError) -> Bool {
    guard let server = error.serverError else { return false }
    switch server.kind {
    case let .projectWorkspace(code):
      return code == "conflict"
    case .projectMutation:
      if server.raw["cause"]?["reason"]?.stringValue == "settings_conflict" { return true }
      let message = server.message.lowercased()
      return message.contains("changed elsewhere") || message.contains("conflict")
    default:
      return false
    }
  }

  // MARK: - Machine settings

  public func loadMachineSettings(_ machineId: String) async throws -> MachineSettings {
    guard let entry = machines[machineId] else { throw SyncError.unknownMachine }
    let settings = try await withRetry(machineId) { socket in
      try await Self.decode(ServerSettings.self, from: socket.call(tag: RpcMethod.serverGetSettings.rawValue))
    }
    settingsChanged(entry, settings)
    return machineSettings(settings, on: entry)
  }

  public func saveMachineSettings(_ settings: MachineSettings, for machineId: String) async throws {
    guard let entry = machines[machineId] else { throw SyncError.unknownMachine }
    guard entry.canOperate else { throw SyncError.sendBlocked(Self.readOnlyReason) }
    // Only the runtime mode is editable on the phone.
    guard let mode = settings.defaultRuntimeMode else { return }
    let input = UpdateServerSettingsInput(patch: ServerSettingsPatch(defaultRuntimeMode: RuntimeMode(rawValue: mode.rawValue)))
    let updated = try await withRetry(machineId) { socket in
      try await Self.decode(ServerSettings.self, from: socket.call(tag: RpcMethod.serverUpdateSettings.rawValue, payload: JSONValue.from(input)))
    }
    settingsChanged(entry, updated)
  }

  // MARK: - Reply style

  /// Gives the project its own reply style with a per-key edit, so no other
  /// project setting changes. Only a server reporting the capability saves it.
  public func setReplyStyle(_ style: ReplyStyle, for project: ProjectRef) async throws {
    guard let entry = machines[project.environmentId] else { throw SyncError.unknownMachine }
    guard entry.isOnline else { throw SyncError.sendBlocked(MachineReplyStyles.offlineReason) }
    guard canWriteReplyStyle(entry) else { throw SyncError.sendBlocked(Self.readOnlyReason) }
    guard supportsProjectOverrideChanges(entry) else { throw SyncError.sendBlocked(MachineReplyStyles.updateNeededReason) }
    let input = UpdateServerSettingsInput(patch: MachineReplyStyles.patch(style, forProject: project.projectId))
    let updated = try await withRetry(project.environmentId) { socket in
      try await Self.decode(ServerSettings.self, from: socket.call(tag: RpcMethod.serverUpdateSettings.rawValue, payload: JSONValue.from(input)))
    }
    settingsChanged(entry, updated)
    publishNow()
  }

  public func shownThread(for target: ChatTarget) -> ThreadRef? {
    switch target {
    case let .thread(ref):
      return ref
    case let .aide(p), let .project(p):
      let id = machines[p.environmentId].flatMap { threadId(for: target, entry: $0) }
        ?? ProjectShell.defaultCoordinatorThreadId(projectId: p.projectId)
      return ThreadRef(environmentId: p.environmentId, threadId: id)
    }
  }

  func supportsProjectOverrideChanges(_ entry: MachineEntry) -> Bool {
    entry.config?.environment.capabilities.has("projectSettingsOverrideChanges") ?? false
  }

  private func canWriteReplyStyle(_ entry: MachineEntry) -> Bool {
    let scopes = entry.permissions ?? []
    return entry.canOperate && (scopes.isEmpty || scopes.contains("settings:write"))
  }

  func replyStyles(_ entry: MachineEntry) -> MachineReplyStyles? {
    guard let settings = entry.settings else { return nil }
    var styles = MachineReplyStyles.read(
      settings, canOperate: entry.isOnline && canWriteReplyStyle(entry),
      perKeyProjectChanges: supportsProjectOverrideChanges(entry)
    )
    if !entry.isOnline { styles.readOnlyReason = MachineReplyStyles.offlineReason }
    return styles
  }

  func settingsChanged(_ entry: MachineEntry, _ settings: ServerSettings) {
    guard machines[entry.environmentId] === entry else { return }
    adopt(settings, for: entry)
    schedulePublish()
  }

  /// Takes the machine's settings from this socket. `getConfig`, the settings
  /// stream and its first snapshot can arrive out of order, so machine names
  /// and colors each keep their newest by their own stamps. The first answer on
  /// a socket replaces what an earlier one or the last launch left, except a
  /// newer color of a machine it still names.
  func adopt(_ settings: ServerSettings, for entry: MachineEntry) {
    var settings = settings
    if entry.settingsAreLive, let current = entry.settings {
      settings.machineNicknames = MachineNickname.mergeEntries([current.machineNicknames, settings.machineNicknames])
    } else {
      let known = entry.settings?.machineNicknames ?? entry.cachedNicknames ?? [:]
      settings.machineNicknames = MachineNickname.keepingColors(of: known, in: settings.machineNicknames)
    }
    entry.settings = settings
    entry.settingsAreLive = true
    rememberSettings(entry)
  }

  func teamRulesChanged(_ entry: MachineEntry, _ rules: TeamRulesSummary?) {
    guard machines[entry.environmentId] === entry, entry.teamRules != rules else { return }
    entry.teamRules = rules
    for controller in controllers.values where controller.environmentId == entry.environmentId {
      refreshMeta(controller)
    }
    schedulePublish()
  }

  /// Follows the machine's settings on this socket, so a rename made on any
  /// machine shows at once. A failed stream on an open socket subscribes again
  /// with backoff; a closed socket leaves it to the next one.
  func watchSettings(_ entry: MachineEntry, _ socket: RpcSocket) async {
    var failures = 0
    while !Task.isCancelled {
      let stream = await socket.stream(tag: RpcMethod.subscribeServerConfig.rawValue, payload: .object([:]))
      do {
        for try await chunk in stream {
          failures = 0
          for value in chunk.values {
            let item = try? await Self.decode(ServerConfigStreamItem.self, from: value)
            guard machines[entry.environmentId] === entry, entry.socket === socket else { return }
            switch item {
            case let .snapshot(config)?:
              if let settings = config.settings { settingsChanged(entry, settings) }
              applyCatalog(config, on: entry)
            case let .settingsUpdated(settings)?:
              settingsChanged(entry, settings)
            case let .providerStatuses(providers, teamRules)?:
              if var config = entry.config {
                config.providers = providers
                config.teamRules = teamRules
                applyCatalog(config, on: entry)
              } else {
                teamRulesChanged(entry, teamRules)
              }
            case .other?, nil:
              break
            }
          }
          chunk.ack()
        }
        // The server never ends this stream; one that does has nothing to follow.
        return
      } catch is CancellationError {
        return
      } catch let error as ServerError {
        if case .authorization = error.kind { return }
        Self.log.error("Settings subscription failed on \(entry.environmentId, privacy: .public): \(error.message, privacy: .public)")
      } catch {
        return
      }
      guard !Task.isCancelled, machines[entry.environmentId] === entry, entry.socket === socket, !(await socket.isClosed) else { return }
      try? await Task.sleep(for: resubscribeDelay(afterFailures: failures))
      failures += 1
    }
  }

  func machineSettings(_ settings: ServerSettings, on entry: MachineEntry) -> MachineSettings {
    MachineSettings(
      defaultRuntimeMode: settings.defaultRuntimeMode.flatMap { RuntimeModeChoice(rawValue: $0.rawValue) },
      defaultModel: settings.defaultModelSelection.map { modelName($0, on: entry) }
    )
  }

  func modelName(_ selection: ModelSelection, on entry: MachineEntry) -> String {
    entry.config?.provider(selection.instanceId)?.modelName(selection.model) ?? selection.model
  }
}
