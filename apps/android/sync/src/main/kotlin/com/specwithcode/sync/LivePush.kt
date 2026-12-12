package com.specwithcode.sync

import com.specwithcode.transport.Base64Url
import com.specwithcode.transport.ConnectDeviceRegistration
import com.specwithcode.wire.WireJson
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.async
import kotlinx.coroutines.withTimeoutOrNull
import kotlinx.coroutines.launch
import kotlinx.coroutines.sync.Mutex
import kotlinx.coroutines.sync.withLock
import kotlinx.coroutines.withContext
import kotlinx.serialization.json.JsonPrimitive
import kotlinx.serialization.json.jsonObject
import java.util.logging.Level
import kotlin.coroutines.cancellation.CancellationException

/** This phone as the relay's registration describes it. Port of the iPhone's `ConnectDevice`. */
data class ConnectDevice(
    /** The phone's name, e.g. "Pixel 9". */
    val label: String,
    val androidApiLevel: Int = 26,
    val appVersion: String? = null,
    /** The application id; the relay sends it to FCM as `restricted_package_name`. */
    val bundleId: String? = null,
    /** The hardware model shown in "Your phones". */
    val model: String? = null,
    /** False in builds without a Firebase configuration: they register without a token. */
    val canReceivePushes: Boolean = false,
    /** Shared by every install on this phone; groups rows in "Your phones". Null when unknown. */
    val phoneIdentity: String? = null,
)

/**
 * Keeps the signed-in account's id across app restarts, so a push that wakes the app can be
 * checked without asking the network. Not a secret; kept out of backups by the app.
 */
interface ConnectSubjectStore {
    fun read(): String?
    fun write(subject: String?)
}

class InMemoryConnectSubjectStore : ConnectSubjectStore {
    @Volatile private var value: String? = null
    override fun read(): String? = value
    override fun write(subject: String?) {
        value = subject
    }
}

/** The account an alert may be shown for, and the session it belongs to. */
data class AlertAccount(val userId: String, internal val generation: Long)

/** Push registration state of one Connect runtime. Read and written under [lock]. */
class PushRegistrationState {
    internal val lock = Mutex()

    /** Held while a refresh applies its results and while a sign-out starts a new session generation. */
    internal val applyLock = Mutex()

    /** Changes at every sign-out; results from an older session are dropped. */
    @Volatile internal var generation: Long = 0

    /**
     * The app has said what the token is (or that notifications are off). Until then a token on
     * the relay is left alone: a process the system started for a push has not asked yet.
     */
    @Volatile internal var tokenKnown: Boolean = false

    /** Whether the relay may hold a push token for this phone; null when this process doesn't know. */
    @Volatile internal var tokenOnRelay: Boolean? = null

    /** The person wants the ongoing agent activity card; the relay sends it only when asked. */
    @Volatile internal var activityEnabled: Boolean = true

    /** The FCM token, once the system handed one over and notifications are allowed. */
    @Volatile internal var token: String? = null

    /** The account and token state of the registration the relay accepted. */
    @Volatile internal var registered: String? = null

    /** The relay already dropped this phone's registration (removed phone, deleted account). */
    @Volatile internal var relayDropped: Boolean = false

    /** Set from unregistration until the session is gone, so nothing registers in between. */
    @Volatile internal var signingOut: Boolean = false

    /** The signed-in account's id (the session JWT's `sub`), once read. */
    @Volatile var userId: String? = null
        internal set
}

/** Reads the subject of a JWT without checking it: the phone only needs to know whose it is. */
internal object ConnectJwt {
    fun subject(token: String): String? {
        val payload = token.split('.').getOrNull(1) ?: return null
        val json = Base64Url.decode(payload)?.decodeToString() ?: return null
        val sub = runCatching { WireJson.parseToJsonElement(json).jsonObject["sub"] }.getOrNull()
        return (sub as? JsonPrimitive)?.takeIf { it.isString }?.content?.takeIf { it.isNotEmpty() }
    }
}

/**
 * The account and push token state of a registration; a new token, or the first one, registers
 * again.
 */
internal fun registrationKey(userId: String, pushToken: String?, activity: Boolean = false): String =
    "$userId|" + (pushToken?.let { "push:$it" } ?: "none") + if (pushToken != null && activity) "|activity" else ""

/**
 * Whether the relay sends the ongoing agent activity card (`liveActivitiesEnabled`). Off keeps
 * alerts; a change registers again.
 */
fun LiveEngine.connectSetActivityEnabled(enabled: Boolean) {
    val runtime = connect ?: return
    if (runtime.push.activityEnabled == enabled) return
    runtime.push.activityEnabled = enabled
    scope.launch { connectRegisterThisPhone() }
}

/** The push token from the system, or null when notifications are off. Registers again. */
fun LiveEngine.connectSetPushToken(token: String?) {
    val runtime = connect ?: return
    runtime.push.token = token?.trim()?.takeIf { it.isNotEmpty() }
    runtime.push.tokenKnown = true
    scope.launch { connectRegisterThisPhone() }
}

/**
 * Registers this phone with the relay whenever it is signed in, so it is listed in "Your phones"
 * and can be removed even without notifications. The token is added once the system hands one
 * over; a build that cannot receive pushes, or a person who declined them, registers without.
 * Calls run one at a time and each reads the token when it starts, so a registration without a
 * token never lands after the one that carries it.
 */
suspend fun LiveEngine.connectRegisterThisPhone() {
    val runtime = connect ?: return
    var failure: Exception? = null
    withContext(Dispatchers.IO) {
        runtime.push.lock.withLock {
            if (runtime.push.signingOut || !runtime.account.isSignedIn()) return@withLock
            val userId = runtime.push.userId ?: runCatching { runtime.account.sessionToken(false) }.getOrNull()
                ?.let(ConnectJwt::subject)?.also {
                    runtime.push.userId = it
                    runtime.subjects.write(it)
                }
                ?: return@withLock
            val device = runtime.device
            val token = runtime.push.token?.takeIf { device.canReceivePushes }
            val activity = token != null && runtime.push.activityEnabled
            val key = registrationKey(userId, token, activity)
            // The relay keeps an earlier token when a registration carries none. After the app
            // said notifications are off, a phone that may have one there (sent before, maybe by
            // an earlier process, maybe with its answer lost) is removed first. While the token
            // is not known yet, a registration without one leaves the relay's token in place.
            val hadToken = runtime.push.tokenOnRelay ?: device.canReceivePushes
            val clearFirst = token == null && runtime.push.tokenKnown && hadToken
            if (runtime.push.registered == key && !clearFirst) return@withLock
            if (clearFirst) {
                try {
                    runtime.relay.unregisterDevice(runtime.deviceId)
                    runtime.push.tokenOnRelay = false
                } catch (e: CancellationException) {
                    throw e
                } catch (e: Exception) {
                    syncLog.log(Level.INFO, "Clearing the push token failed: $e")
                    failure = e
                    return@withLock
                }
            }
            val registration = ConnectDeviceRegistration(
                deviceId = runtime.deviceId,
                label = device.label,
                androidApiLevel = device.androidApiLevel,
                preferences = ConnectDeviceRegistration.Preferences(notificationsEnabled = token != null, liveActivitiesEnabled = activity),
                appVersion = device.appVersion,
                pushToken = token,
                model = device.model,
                bundleId = device.bundleId,
                phoneIdentity = device.phoneIdentity,
            )
            // Counted as sent before it is: the relay may store it even if its answer is lost.
            if (token != null) runtime.push.tokenOnRelay = true
            try {
                runtime.relay.registerDevice(registration)
                runtime.push.registered = key
                runtime.push.relayDropped = false
            } catch (e: CancellationException) {
                throw e
            } catch (e: Exception) {
                syncLog.log(Level.INFO, "Device registration failed: $e")
                failure = e
            }
        }
    }
    // Outside the lock: signing out unregisters under it.
    failure?.let { connectHandleRemoval(it) }
}

/**
 * Stops notifications to this phone before the session goes away. Nothing registers again until
 * [connectAfterSignOut]. The relay is asked even when this process never registered, since an
 * earlier one may have.
 */
suspend fun LiveEngine.connectBeforeSignOut() {
    val runtime = connect ?: return
    // A refresh still applying finishes first; one after this drops its results.
    runtime.push.applyLock.withLock {
        runtime.push.signingOut = true
        runtime.push.generation++
    }
    withContext(Dispatchers.IO) {
        runtime.push.lock.withLock {
            runtime.push.signingOut = true
            // The next sign-in may be another account: read its id again.
            runtime.push.userId = null
            runtime.subjects.write(null)
            if (runtime.push.relayDropped) {
                runtime.push.registered = null
                return@withLock
            }
            try {
                runtime.relay.unregisterDevice(runtime.deviceId)
                runtime.push.tokenOnRelay = false
            } catch (e: CancellationException) {
                throw e
            } catch (e: Exception) {
                syncLog.log(Level.INFO, "Notification unregistration failed: $e")
            }
            runtime.push.registered = null
        }
    }
}

/** The session is gone: the next sign-in may register again. */
internal fun LiveEngine.connectAfterSignOut() {
    connect?.push?.signingOut = false
}

/** Forgets the registration without asking the relay, which already dropped it. */
internal suspend fun LiveEngine.connectForgetRegistration() {
    val runtime = connect ?: return
    runtime.push.lock.withLock {
        runtime.push.registered = null
        runtime.push.userId = null
        runtime.push.relayDropped = true
        runtime.push.tokenOnRelay = false
    }
}

/**
 * The account a push for this phone must name: the signed-in account's id, or null when no one
 * is signed in here, so no alert shows for an account that left.
 */
suspend fun LiveEngine.connectAlertAccount(timeoutMillis: Long = 5_000): AlertAccount? {
    val runtime = connect ?: return null
    val generation = runtime.push.generation
    if (runtime.push.signingOut || !runtime.account.isSignedIn()) return null
    val userId = runtime.push.userId ?: runtime.subjects.read() ?: run {
        // Only before the first registration ever saved it. The token request may hang on the
        // network, so it runs apart and this waits at most [timeoutMillis].
        val subject = scope.async(Dispatchers.IO) {
            runCatching { runtime.account.sessionToken(false) }.getOrNull()?.let(ConnectJwt::subject)
        }
        withTimeoutOrNull(timeoutMillis) { subject.await() }
    } ?: return null
    return AlertAccount(userId, generation)
}

/** Whether [account] is still the session signed in here: checked right before an alert shows. */
fun LiveEngine.connectAlertStillCurrent(account: AlertAccount): Boolean {
    val runtime = connect ?: return false
    return runtime.push.generation == account.generation && !runtime.push.signingOut && runtime.account.isSignedIn()
}
