package com.specwithcode.sync

import com.specwithcode.wire.ModelSelection

/**
 * Everything that talks to machines. Suspending methods throw [SyncError] or other
 * exceptions whose `message` the UI can show as is.
 *
 * Two engines fill the model:
 * - [FixtureEngine]: sample data for previews, tests and screenshots. Nothing leaves the phone.
 * - [LiveEngine]: the port of the iOS `LiveEngine`. It holds one `MachineConnection` per
 *   paired machine from `:transport`, runs the shell and thread reducers, and writes results
 *   into [AppModel] and open [ChatSession]s exactly as [FixtureEngine] does.
 *
 * Calls arrive on the main thread. Engines must update [AppModel] and [ChatSession] from that
 * thread too.
 */
interface AppEngine {
    /** Called once. The engine keeps [model] current from then on. */
    fun start(model: AppModel)

    /** The app came to the foreground or went to the background. */
    fun setActive(active: Boolean)

    /** The phone's network changed: try dropped connections again now. */
    fun networkChanged() {}

    suspend fun pair(link: String): MachineSummary = pair(link, expectedEnvironmentId = null)

    /** "Pair again" on a known machine: a link to another machine fails before its one-time code is spent. */
    suspend fun pair(link: String, expectedEnvironmentId: String?): MachineSummary

    fun removeMachine(id: String)

    /** Tries again now, closing a live connection first. */
    fun reconnect(machineId: String)

    suspend fun setConnectionEnabled(enabled: Boolean, machineId: String)

    /** Skips the rest of a dropped connection's backoff. */
    fun wake(machineId: String) = reconnect(machineId)

    /** Opens a live conversation. The engine fills and updates the session until [close]. */
    fun open(session: ChatSession)

    fun close(session: ChatSession)

    /** Loads an open conversation again after a load error. */
    fun reload(session: ChatSession) {
        close(session)
        open(session)
    }

    suspend fun send(text: String, images: List<OutgoingImage> = emptyList(), target: ChatTarget)

    /**
     * An absolute URL for a message's attachment on [environmentId]'s machine, signed by it and on
     * the route in use; null when the machine is not reachable or the engine has no machines.
     */
    suspend fun attachmentURL(attachment: TranscriptAttachment, environmentId: String): String? = null

    /** Stops the active run and holds the queue. */
    suspend fun stop(target: ChatTarget)

    suspend fun respond(requestId: String, target: ChatTarget, decision: ApprovalDecision)

    /** Answers an access request card with `access.answerRequest`. */
    suspend fun answerAccess(request: AccessRequestRow, target: ChatTarget, answer: AccessAnswer)

    suspend fun perform(action: ThreadAction, thread: ThreadRef)

    /** Launches a thread with its first message (`thread.create`). Returns the new thread. */
    suspend fun startThread(request: NewThreadRequest): ThreadRef =
        throw SyncError.SendBlocked("Starting a thread from the phone isn't available yet.")

    suspend fun setupAide(): ProjectRef

    suspend fun loadProjectSettings(project: ProjectRef): ProjectSettingsDraft

    suspend fun saveProjectSettings(draft: ProjectSettingsDraft, project: ProjectRef)

    suspend fun loadMachineSettings(machineId: String): MachineSettings

    suspend fun saveMachineSettings(settings: MachineSettings, machineId: String)

    /**
     * Gives [project] its own reply style on its machine, with a per-key project override
     * change. Fails with a readable reason when the machine cannot take it; never a silent no-op.
     */
    suspend fun setReplyStyle(style: ReplyStyle, project: ProjectRef): Unit =
        throw SyncError.SendBlocked("Change how agents reply in SpecWithCode on your computer.")

    /**
     * Sends a message that also switches the thread to [modelSelection] (another model, or the
     * same model with other options) from this message on. Null sends as [send] does.
     */
    suspend fun send(text: String, images: List<OutgoingImage>, target: ChatTarget, modelSelection: ModelSelection?) {
        if (modelSelection != null) throw SyncError.SendBlocked("Switching models from this phone isn't available here.")
        send(text, images, target)
    }

    /** Machines the thread can move to and why others cannot. Reading moves nothing. */
    suspend fun handoffOptions(thread: ThreadRef): HandoffOptions =
        throw SyncError.SendBlocked("Handoff is unavailable on this machine.")

    /** Checks one destination before continuing. It may prepare a checkpoint; it never moves the thread. */
    suspend fun checkHandoff(thread: ThreadRef, destination: HandoffDestination): HandoffCheck =
        throw SyncError.SendBlocked("Handoff is unavailable on this machine.")

    /** Hands the thread off and returns the continued thread. Throws [HandoffUncertain] when completion is unconfirmed. */
    suspend fun continueThread(thread: ThreadRef, destination: HandoffDestination): ThreadRef =
        throw SyncError.SendBlocked("Handoff is unavailable on this machine.")

    /** Forgets a handoff this phone holds in doubt. Sends nothing; the source's hold still guards the thread. */
    suspend fun forgetHandoff(thread: ThreadRef) {}

    /** The SpecWeave increment bound to a chat's thread, from its machine's ledger. */
    suspend fun incrementProgress(target: ChatTarget): IncrementRead =
        IncrementRead.Unavailable("SpecWeave increment progress is unavailable in this connection.")

    /** The full output the machine withheld from a tool row, with `orchestration.getTurnItem`. */
    suspend fun withheldOutput(target: ChatTarget, output: WithheldOutput): String =
        throw SyncError.SendBlocked("This output can't be loaded from this phone.")

    /**
     * An absolute URL the conversation's machine signs for a file a reply names by absolute
     * [path] (`assets.createUrl` with a `media-file` resource). [thumbnail] asks for a downscaled
     * copy of a picture. Null when the machine cannot serve it; the path never reaches the system.
     */
    suspend fun hostFileURL(path: String, thumbnail: Boolean, target: ChatTarget): String? = null

    /**
     * Each machine's whole thread list (subagents included) for `studio://thread/` links, or null
     * when the engine cannot say and the drawer's lists stand in.
     */
    suspend fun threadLinkMachines(): List<ThreadLinkResolver.Machine>? = null

    /**
     * Each online machine's archived threads, read only when a link names a thread the live lists
     * do not hold. A machine that cannot answer is left out.
     */
    suspend fun archivedThreadLinkMachines(): List<ThreadLinkResolver.Machine> = emptyList()

    /**
     * Asks the machine for the open chat's next older page of history, when [ChatState.hasMoreHistory]
     * says it has one. Engines that hold the whole thread do nothing.
     */
    fun loadEarlier(session: ChatSession) {}

    // SpecWithCode Connect account, phone approval and push. Engines without Connect keep the defaults.

    /** The phones on the signed-in Connect account, this phone first. */
    suspend fun connectPhones(): List<ConnectPhone> = emptyList()

    /** Removes a phone from the account; removing this phone signs it out. */
    suspend fun connectRemovePhone(phoneId: String) {}

    /** Deletes the Connect account, then signs out and forgets the machines reached through it. */
    suspend fun connectDeleteAccount(): Unit = throw SyncError.SendBlocked("SpecWithCode Connect is not set up in this build.")

    /** Devices waiting for [machineId] to approve them, when this phone may approve there. */
    suspend fun allowDeviceListing(machineId: String): AllowDeviceListing = AllowDeviceListing.Unavailable

    /** Approves the device showing [code] on [machineId]. The code is never logged or kept. */
    suspend fun allowDevice(code: String, machineId: String): AllowDeviceOutcome = AllowDeviceOutcome.NoLongerAllowed

    /**
     * A fresh ticket and hub address for the device viewer, for a device on [hostId] of
     * [machineId]. Throws with a readable message when the machine cannot show devices.
     */
    suspend fun deviceHubAccess(machineId: String, hostId: String): DeviceHubAccess =
        throw SyncError.SendBlocked("Devices can't be shown from this connection.")

    /**
     * The push token, once the system handed one over and notifications are allowed; null when
     * they are off. The engine registers this phone with the relay again.
     */
    fun setPushToken(token: String?) {}

    // Not ported yet from iOS (each keeps its iOS name so the port is a fill-in):
    // archivedThreadLinkMachines, connectSignIn / connectSignOut / connectPhones and the rest of
    // SpecWithCode Connect.
}
