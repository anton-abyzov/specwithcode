package com.specwithcode.sync

import com.specwithcode.transport.ConnectAuthorizer
import com.specwithcode.transport.call
import com.specwithcode.wire.CreateNewProjectInput
import com.specwithcode.wire.CreateNewProjectResult
import com.specwithcode.wire.EmptyInput
import com.specwithcode.wire.ModelSelection
import com.specwithcode.wire.Nullable
import com.specwithcode.wire.ProjectIconOverride
import com.specwithcode.wire.ProjectUpdateCommand
import com.specwithcode.wire.ProjectShell
import com.specwithcode.wire.RpcMethod
import com.specwithcode.wire.ServerError
import com.specwithcode.wire.ServerSettings
import com.specwithcode.wire.WorkspaceKind
import com.specwithcode.wire.WorkspacePatch
import com.specwithcode.wire.WorkspaceReadInput
import com.specwithcode.wire.WorkspaceReadResult
import com.specwithcode.wire.get
import com.specwithcode.wire.stringValue
import kotlinx.coroutines.withContext

// Project settings, machine settings and Persi setup on the live engine. Port of the iOS
// `LiveEngine+Settings`: every call reuses an RPC the desktop app already makes.

internal const val READ_ONLY_REASON = "This phone's pairing can only read. Pair again from SpecWithCode on your computer to make changes."

/**
 * The token in use may operate the machine (`orchestration:operate`). A token that lists no
 * permissions predates them and may; a Connect route is the account's own machine.
 */
internal fun LiveEngine.canOperate(entry: LiveEngine.MachineEntry): Boolean {
    val route = entry.connection.status.value.route ?: entry.record.rankedRoutes.firstOrNull() ?: return entry.viaConnect
    if (route.issuer == ConnectAuthorizer.ISSUER) return true
    val permissions = runCatching { credentials.credential(route, entry.environmentId) }.getOrNull()?.permissions ?: return true
    return permissions.isEmpty() || "orchestration:operate" in permissions
}

/** `projects.workspaceRead`: the project's goal, instructions and switches, with its revision. */
internal suspend fun LiveEngine.readProjectSettings(project: ProjectRef): ProjectSettingsDraft {
    val entry = withContext(engineDispatcher) { machines[project.environmentId] } ?: throw SyncError.UnknownMachine
    val result = sessions.withRetry(project.environmentId) { socket ->
        socket.call(RpcMethod.WorkspaceRead, WorkspaceReadInput(project.projectId), WorkspaceReadInput.serializer(), WorkspaceReadResult.serializer())
    }
    return withContext(engineDispatcher) {
        val settings = result.settings
        val shell = entry.project(project.projectId)
        val saved = settings.coordinatorModelSelection?.let { choice(it, entry) }
        ProjectSettingsDraft(
            title = shell?.displayTitle.orEmpty(),
            goal = settings.goal,
            instructions = settings.instructions,
            paused = settings.paused,
            archived = settings.archived,
            coordinatorModel = saved?.label,
            revision = settings.revision,
            coordinatorChoices = if (canOperate(entry)) coordinatorChoices(entry, saved) else emptyList(),
            savedCoordinator = saved,
        )
    }
}

/** `projects.mutate` with `project.update`. A stale revision reports the latest settings instead of overwriting. */
internal suspend fun LiveEngine.writeProjectSettings(draft: ProjectSettingsDraft, project: ProjectRef) {
    val (current, allowed) = withContext(engineDispatcher) {
        val entry = machines[project.environmentId] ?: throw SyncError.UnknownMachine
        entry.project(project.projectId)?.displayTitle to canOperate(entry)
    }
    if (!allowed) throw SyncError.SendBlocked(READ_ONLY_REASON)
    val title = draft.title.trim()
    if (title.isEmpty()) throw SyncError.EmptyTitle
    val picked = draft.pickedCoordinator?.takeIf { it != draft.savedCoordinator }
    val command = ProjectUpdateCommand(
        commandId = newId(),
        projectId = project.projectId,
        title = title.takeIf { it != current },
        workspaceSettings = WorkspacePatch(
            expectedRevision = draft.revision,
            goal = draft.goal,
            instructions = draft.instructions,
            coordinatorModelSelection = picked?.let { Nullable.of(ModelSelection(it.instanceId, it.model)) },
            paused = draft.paused,
            archived = draft.archived,
        ),
        projectIcon = draft.icon?.let(::iconOverride),
    )
    try {
        sessions.withRetry(project.environmentId) { socket ->
            socket.call(RpcMethod.ProjectsMutate, command, ProjectUpdateCommand.serializer(), ProjectShell.serializer())
        }
    } catch (e: SyncError) {
        if (!isRevisionConflict(e)) throw e
        val latest = runCatching { readProjectSettings(project) }.getOrNull()
        throw SyncError.ProjectConflict(latest)
    }
}

/** `server.getSettings`: the machine's own settings, read fresh. */
internal suspend fun LiveEngine.readMachineSettings(machineId: String): MachineSettings {
    val entry = withContext(engineDispatcher) { machines[machineId] } ?: throw SyncError.UnknownMachine
    val settings = sessions.withRetry(machineId) { socket ->
        socket.call(RpcMethod.ServerGetSettings, EmptyInput(), EmptyInput.serializer(), ServerSettings.serializer())
    }
    return withContext(engineDispatcher) {
        if (machines[machineId] === entry) {
            entry.config = entry.config?.copy(settings = settings)
            publish()
        }
        MachineSettings(
            defaultRuntimeMode = settings.defaultRuntimeMode?.let { RuntimeModeChoice.fromRaw(it.rawValue) },
            defaultModel = settings.defaultModelSelection?.model,
        )
    }
}

/**
 * Creates Persi only once every paired machine is online with its projects listed: a machine
 * that has not answered may already hold Persi. It goes to the lowest environment id whose own
 * setting has Persi on and whose pairing may operate it.
 */
internal suspend fun LiveEngine.createAide(): ProjectRef {
    val targetId = withContext(engineDispatcher) {
        val state = model.value
        state.aide?.takeIf { state.aideEnabled }?.let { return@withContext null to it.ref }
        val enabled = machines.values.filter { it.record.enabled }.sortedBy { it.environmentId }
        val settled = enabled.all { it.settings != null }
        if (settled && enabled.none { it.settings?.aideEnabled == true }) throw SyncError.AideDisabled
        if (enabled.none { it.online }) throw SyncError.NoMachineConnected
        if (!settled || !enabled.all { it.online && it.snapshot != null }) throw SyncError.MachinesNotLoaded
        val on = enabled.filter { it.settings?.aideEnabled == true }
        if (on.isEmpty()) {
            val refusing = enabled.firstOrNull { canOperate(it) } ?: enabled.firstOrNull()
            throw refusing?.let { SyncError.AideDisabledOn(displayName(it)) } ?: SyncError.AideDisabled
        }
        val target = on.firstOrNull { canOperate(it) } ?: throw SyncError.SendBlocked(READ_ONLY_REASON)
        target.environmentId to null
    }
    targetId.second?.let { return it }
    val environmentId = targetId.first!!
    val result = sessions.withRetry(environmentId) { socket ->
        socket.call(RpcMethod.CreateNewProject, CreateNewProjectInput("Persi", WorkspaceKind.Personal), CreateNewProjectInput.serializer(), CreateNewProjectResult.serializer())
    }
    return ProjectRef(environmentId, result.projectId)
}

/** A model's name as the machine labels it, for a coordinator chat's header. */
internal fun LiveEngine.modelName(selection: ModelSelection, entry: LiveEngine.MachineEntry): String = choice(selection, entry).label

/** The model a selection names, as the machine labels it. */
private fun choice(selection: ModelSelection, entry: LiveEngine.MachineEntry): ModelChoice {
    val provider = entry.config?.provider(selection.instanceId)
    val name = provider?.modelName(selection.model) ?: selection.model
    val providerName = provider?.let { it.displayName?.ifEmpty { null } ?: it.driver }
    return ModelChoice(selection.instanceId, providerName ?: selection.instanceId, selection.model, name)
}

/** The machine's ready models, with the saved one kept even when its provider is not ready. */
private fun coordinatorChoices(entry: LiveEngine.MachineEntry, saved: ModelChoice?): List<ModelChoice> {
    val ready = LiveEngine.modelChoices(entry.config)
    if (saved == null || ready.any { it.instanceId == saved.instanceId && it.model == saved.model }) return ready
    return listOf(saved) + ready
}

/** The wire form of a chosen icon; [ProjectIcon.None] clears it back to the default. */
internal fun iconOverride(icon: ProjectIcon): Nullable<ProjectIconOverride> = when (icon) {
    is ProjectIcon.Symbol -> Nullable.of(ProjectIconOverride.Lucide(icon.name, icon.color ?: "gray"))
    is ProjectIcon.Emoji -> Nullable.of(ProjectIconOverride.Emoji(icon.emoji))
    is ProjectIcon.Monogram -> Nullable.of(ProjectIconOverride.Monogram(icon.text, icon.color ?: "gray"))
    ProjectIcon.None -> Nullable.Null
}

/** The project changed since its settings were read. */
internal fun isRevisionConflict(error: SyncError): Boolean {
    val server = error.serverError ?: return false
    return when (val kind = server.kind) {
        is ServerError.Kind.ProjectWorkspace -> kind.code == "conflict"
        ServerError.Kind.ProjectMutation -> {
            if (server.raw["cause"]["reason"].stringValue == "settings_conflict") return true
            val message = server.message.lowercase()
            "changed elsewhere" in message || "conflict" in message
        }
        else -> false
    }
}
