package com.specwithcode.sync

import com.specwithcode.transport.ConnectAuthorizer
import com.specwithcode.transport.ConnectConfig
import com.specwithcode.transport.ConnectEnvironment
import com.specwithcode.transport.ConnectError
import com.specwithcode.transport.CredentialStore
import com.specwithcode.transport.DpopKeyStore
import com.specwithcode.transport.HttpTransport
import com.specwithcode.transport.MachineRecord
import com.specwithcode.transport.MachineHttp
import com.specwithcode.transport.OkHttpTransport
import com.specwithcode.transport.RelayClient
import com.specwithcode.transport.TransportException
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.sync.withLock
import kotlinx.coroutines.withContext
import java.util.logging.Level
import kotlin.coroutines.cancellation.CancellationException

/**
 * The signed-in SpecWithCode Connect account. The app implements it with the hosted sign-in;
 * tests use a fake. [sessionToken] returns the short-lived relay JWT (template `studio-relay`).
 */
interface ConnectAccount {
    /** Whether a session is held. Read without network. */
    fun isSignedIn(): Boolean

    /** The signed-in person's email or name, when known. */
    fun accountLabel(): String? = null

    /** Opens the hosted sign-in. Throws when it fails or is cancelled. */
    suspend fun signIn()

    suspend fun signOut()

    /** A relay JWT for the current session; null when signed out. */
    suspend fun sessionToken(refresh: Boolean): String?
}

/** The pieces the engine needs to reach machines through the relay. */
class ConnectRuntime(
    val config: ConnectConfig,
    val account: ConnectAccount,
    keys: DpopKeyStore,
    credentials: CredentialStore,
    http: MachineHttp,
    /** Stable per install, so the relay can tell this phone apart and refuse it once removed. */
    val deviceId: String,
    clientLabel: String,
    transport: HttpTransport = OkHttpTransport(),
    /** What the relay is told about this phone for "Your phones" and notifications. */
    val device: ConnectDevice = ConnectDevice(label = clientLabel),
    /** The signed-in account's id, kept across restarts for checking pushes. */
    internal val subjects: ConnectSubjectStore = InMemoryConnectSubjectStore(),
    /** Runs after every sign-out, e.g. to clear the account's notifications. */
    private val onSignedOut: () -> Unit = {},
) {
    internal fun signedOut() = runCatching { onSignedOut() }
    val relay = RelayClient(config, { account.sessionToken(it) }, keys, transport, deviceId = deviceId)
    val authorizer = ConnectAuthorizer(relay, credentials, http, deviceId, clientLabel)

    // Reading the account touches encrypted storage, so it is not done here, where the engine
    // may be built on the main thread. LiveEngine.start reads it first, on the engine lane.
    private val signedIn = MutableStateFlow(false)

    /** Whether Connect is signed in, for the account screen. */
    val isSignedInFlow: StateFlow<Boolean> = signedIn.asStateFlow()

    fun isSignedIn(): Boolean = signedIn.value

    internal fun refreshSignedIn() {
        signedIn.value = account.isSignedIn()
    }

    /** Push registration state (`LivePush.kt`); guarded by [registration]. */
    val push = PushRegistrationState()
}

/** Signs in to Connect, then lists the account's machines and connects to them. */
suspend fun LiveEngine.connectSignIn() {
    val runtime = connect ?: throw SyncError.SendBlocked("SpecWithCode Connect is not set up in this build.")
    runtime.account.signIn()
    // Reading the account touches encrypted storage: never on the caller's (main) thread.
    withContext(Dispatchers.IO) {
        runtime.refreshSignedIn()
        runtime.relay.reset()
        refreshConnect(throwing = true)
    }
}

/**
 * Signs out of Connect and drops every Connect route and the session tokens bought through it.
 * Machines reached only through Connect stay listed and wait for a new sign-in; machines also
 * paired directly reconnect over their direct routes. Storage and Keystore work runs on
 * [Dispatchers.IO], so the screen calling it never blocks.
 */
suspend fun LiveEngine.connectSignOut() {
    val runtime = connect ?: return
    var connectOnly = emptyList<String>()
    val directRecords = try {
        // Stops notifications to this phone while the session can still say so, after any
        // refresh still applying its results; none applies after this.
        connectBeforeSignOut()
        val alsoDirect = withContext(engineDispatcher) {
            val withConnect = machines.values.filter { it.record.connectRoute != null }
            connectOnly = withConnect.filter { it.viaConnect }.map { it.environmentId }
            withConnect.filter { !it.viaConnect }.map { it.environmentId }
        }
        withContext(Dispatchers.IO) {
            runCatching { runtime.account.signOut() }
            runtime.refreshSignedIn()
            runtime.authorizer.forget(connectOnly + alsoDirect)
            runtime.relay.reset()
            runtime.relay.keys.reset()
            // The next sign-in records the Connect route again (refreshConnect).
            alsoDirect.associateWith { id -> runCatching { registry.update(id) { it.copy(connectRoute = null) } }.getOrNull() }
        }
    } finally {
        connectAfterSignOut()
        runtime.signedOut()
    }
    withContext(engineDispatcher) {
        // The proof key is gone; the next sign-in makes a new one with its own short ID.
        thisPhoneShortId = null
        for (id in connectOnly) machines[id]?.connection?.setActive(false)
        for ((id, saved) in directRecords) {
            val entry = machines[id] ?: continue
            entry.record = saved ?: entry.record.copy(connectRoute = null)
            entry.connection.update(entry.record)
            // Drops the Connect socket; the next attempt uses the direct routes only.
            entry.connection.reconnect()
        }
        publish()
    }
}

/**
 * Lists the account's machines and adopts each one: the registry keeps its Connect route, and a
 * new machine gets a connection. Signed out, it does nothing.
 */
suspend fun LiveEngine.refreshConnect(throwing: Boolean = false) {
    val runtime = connect ?: return
    if (runtime.push.signingOut) return
    runtime.refreshSignedIn()
    if (!runtime.isSignedIn()) {
        connectFinishEndedSession()
        withContext(engineDispatcher) { publish() }
        return
    }
    val generation = runtime.push.generation
    val environments = try {
        runtime.relay.environments()
    } catch (e: CancellationException) {
        throw e
    } catch (e: Exception) {
        syncLog.log(Level.INFO, "Connect machine list failed: ${e.message}")
        if (e is ConnectError.SignedOut || (e is TransportException.Connect && e.error is ConnectError.SignedOut)) runtime.refreshSignedIn()
        // Removed on another phone, or the session was revoked: finish signing out here.
        connectHandleRemoval(e)
        if (!runtime.isSignedIn()) connectFinishEndedSession()
        if (throwing) throw SyncError.wrap(e)
        return
    }
    // A sign-out or account deletion since the list was asked for: its machines stay gone.
    runtime.push.applyLock.withLock {
        if (generation != runtime.push.generation || runtime.push.signingOut || !runtime.account.isSignedIn()) return
        applyConnectEnvironments(environments)
    }
    // A sign-in after a sign-out has a new proof key, so a new short ID.
    val shortId = loadThisPhoneShortId()
    withContext(engineDispatcher) {
        if (generation == runtime.push.generation) thisPhoneShortId = shortId
        publish()
    }
    // Listed in "Your phones" and, with a token, notified.
    connectRegisterThisPhone()
}

/**
 * The session ended without a sign-out here (this phone removed on another one, or the session
 * revoked): finish signing out so nothing of that account stays. Does nothing once done.
 */
internal suspend fun LiveEngine.connectFinishEndedSession() {
    val runtime = connect ?: return
    if (runtime.push.signingOut || (runtime.push.userId == null && runtime.subjects.read() == null)) return
    syncLog.log(Level.INFO, "The Connect session ended; signing out")
    connectSignOut()
}

private suspend fun LiveEngine.applyConnectEnvironments(environments: List<ConnectEnvironment>) {
    for (environment in environments) {
        val route = ConnectAuthorizer.route(environment.endpoint) ?: continue
        val id = environment.environmentId
        // Under the machine's lock, so a Remove in progress finishes first (and the machine then
        // comes back whole) instead of dropping the live entry after the registry kept it.
        withContext(engineDispatcher) {
            machineLock(id).withLock {
                val record = runCatching { registry.recordConnect(id, environment.label, route) }.getOrNull() ?: return@withLock
                adoptFromConnect(record)
            }
        }
    }
}

private suspend fun LiveEngine.adoptFromConnect(record: MachineRecord) {
    val existing = machines[record.environmentId]
    if (existing == null) {
        addMachine(record)
        // The registry record replaced any removal mark, so the cache keeps its threads again.
        undismiss(record.environmentId)
    } else {
        existing.record = record
        existing.connection.update(record)
        existing.connection.setActive(isActive && record.enabled)
    }
}
