package com.specwithcode.sync

import com.specwithcode.transport.ConnectError
import com.specwithcode.transport.TransportException
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.NonCancellable
import kotlinx.coroutines.sync.withLock
import kotlinx.coroutines.withContext
import java.time.Instant
import java.util.logging.Level
import kotlin.coroutines.cancellation.CancellationException

// "Your phones" and account deletion. Port of the iPhone's `LiveEngine+Connect.swift`.

/** The phones on the signed-in Connect account, this phone first. */
suspend fun LiveEngine.connectPhonesOnAccount(): List<ConnectPhone> {
    val runtime = connect ?: return emptyList()
    val records = try {
        withContext(Dispatchers.IO) { runtime.relay.phones() }
    } catch (e: CancellationException) {
        throw e
    } catch (e: Exception) {
        connectHandleRemoval(e)
        throw SyncError.wrap(e)
    }
    return ConnectPhone.ordered(
        records.map { record ->
            ConnectPhone(
                id = record.deviceId,
                label = record.label,
                platform = record.platform,
                model = record.model,
                appVersion = record.appVersion,
                iosMajorVersion = record.iosMajorVersion,
                androidApiLevel = record.androidApiLevel,
                isDevBuild = record.bundleId?.endsWith(".dev") == true,
                lastSeen = runCatching { Instant.parse(record.lastSeenAt) }.getOrNull(),
                isThisPhone = record.current || record.deviceId == runtime.deviceId,
            )
        },
    )
}

/** Removes a phone from the account. Removing this phone signs it out here too. */
suspend fun LiveEngine.connectRemovePhoneFromAccount(phoneId: String) {
    val runtime = connect ?: return
    val result = try {
        withContext(Dispatchers.IO) { runtime.relay.removePhone(phoneId) }
    } catch (e: CancellationException) {
        throw e
    } catch (e: Exception) {
        connectHandleRemoval(e)
        throw SyncError.wrap(e)
    }
    // The relay already ended this phone's session and push registration.
    if (result.current || phoneId == runtime.deviceId) {
        // The relay already removed it: finish here even if the screen that asked goes away.
        withContext(NonCancellable) {
            connectForgetRegistration()
            connectSignOut()
        }
    }
}

/**
 * Deletes the Connect account: the relay unlinks the machines and drops every phone's push
 * registration, then this phone signs out and forgets what Connect gave it. A failure keeps
 * the person signed in and shows the relay's reason.
 */
suspend fun LiveEngine.connectDeleteThisAccount() {
    val runtime = connect ?: throw SyncError.SendBlocked("SpecWithCode Connect is not set up in this build.")
    try {
        val result = withContext(Dispatchers.IO) { runtime.relay.deleteAccount() }
        syncLog.log(Level.INFO, "Account deleted; ${result.environmentCount} computers unlinked")
    } catch (e: CancellationException) {
        throw e
    } catch (e: Exception) {
        throw SyncError.wrap(e)
    }
    // The account is gone: finish here even if the screen that asked goes away.
    withContext(NonCancellable) {
        connectForgetRegistration()
        connectSignOut()
        connectForgetAccountMachines()
    }
}

/**
 * After the account is gone: a computer known only through it is removed from this phone, and
 * one paired directly keeps its pairing (sign-out already dropped its Connect route). Port of the
 * iPhone's `forgetConnect`.
 */
internal suspend fun LiveEngine.connectForgetAccountMachines() {
    val ids = runCatching { registry.all() }.getOrDefault(emptyList()).filter { it.connectRoute != null }.map { it.environmentId }
    withContext(engineDispatcher) {
        for (id in ids) {
            // The same per-machine order as Remove and pairing; no removal mark is left, so a
            // later account can link this computer again.
            bumpPairingGeneration(id)
            machineLock(id).withLock {
                val record = runCatching { registry.machine(id) }.getOrNull() ?: return@withLock
                if (record.connectRoute == null) return@withLock
                if (record.routes.isEmpty()) {
                    machines.remove(id)?.close()
                    runCatching { registry.remove(id) }
                    runCatching { credentials.remove(id) }
                    sessions.machineRemoved(id)
                    return@withLock
                }
                val saved = runCatching { registry.update(id) { it.copy(connectRoute = null) } }.getOrNull() ?: return@withLock
                machines[id]?.let { entry ->
                    entry.record = saved.copy(enabled = entry.record.enabled)
                    entry.connection.update(entry.record)
                }
            }
        }
        publish()
    }
}

/** The relay refused this phone because it was removed from the account: sign out here too. */
internal suspend fun LiveEngine.connectHandleRemoval(error: Throwable) {
    val runtime = connect ?: return
    val removed = when (error) {
        is ConnectError -> error.isDeviceRemoved
        is TransportException.Connect -> error.error.isDeviceRemoved
        else -> false
    }
    if (!removed || !runtime.isSignedIn()) return
    syncLog.log(Level.INFO, "This phone was removed from the Connect account; signing out")
    withContext(NonCancellable) {
        connectForgetRegistration()
        connectSignOut()
    }
}
