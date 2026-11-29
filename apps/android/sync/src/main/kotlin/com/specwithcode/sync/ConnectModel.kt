package com.specwithcode.sync

import com.specwithcode.transport.ConnectDeviceApproval
import com.specwithcode.transport.ConnectError
import com.specwithcode.transport.TransportException
import java.time.Duration
import java.time.Instant

// SpecWithCode Connect's account pieces the screens show: the account's phones, devices waiting
// for this machine's approval, and this phone waiting for a machine's. Port of the iPhone's
// `Connect.swift`, `AllowDevice.swift` and `MachineRecovery.swift`.

/** One phone on the signed-in Connect account. */
data class ConnectPhone(
    /** The phone's device id. */
    val id: String,
    val label: String,
    val platform: String = "android",
    val model: String? = null,
    val appVersion: String? = null,
    val iosMajorVersion: Int? = null,
    val androidApiLevel: Int? = null,
    val isDevBuild: Boolean = false,
    /** Null when the relay sent a time the app could not read. */
    val lastSeen: Instant? = null,
    /** The phone running this app. */
    val isThisPhone: Boolean = false,
) {
    /** The chosen name, else the model: a phone's own name usually reads just "iPhone". */
    val title: String
        get() {
            val generic = label == "iPhone" || label == model
            if (!generic) return label
            return knownModel ?: label
        }

    /** The model; old iPhone builds could only report "iPhone". */
    private val knownModel: String? get() = model?.takeIf { it.isNotBlank() && it != "iPhone" }

    /** "Android 15" or "iOS 27", when known. */
    val systemVersion: String?
        get() = when {
            androidApiLevel != null -> androidVersionName(androidApiLevel)
            iosMajorVersion != null -> "iOS $iosMajorVersion"
            else -> null
        }

    /** "Pixel 9 · Android 15 · App 0.2.2 · Seen 2 hr ago". This phone is in use, so no time. */
    fun settingsSubtitle(now: Instant = Instant.now()): String? {
        val parts = mutableListOf<String>()
        knownModel?.let { if (it != title) parts += it }
        systemVersion?.let { parts += it }
        appVersion?.let { parts += if (isDevBuild) "App $it (dev build)" else "App $it" }
        if (!isThisPhone) lastSeen?.let { seen ->
            val text = relativeTime(seen, now)
            parts += if (text == "just now") "Seen just now" else "Seen $text"
        }
        return parts.takeIf { it.isNotEmpty() }?.joinToString(" · ")
    }

    val isAndroid: Boolean get() = platform == "android"

    companion object {
        /** This phone first, then the most recently seen, otherwise in the relay's order. */
        fun ordered(phones: List<ConnectPhone>): List<ConnectPhone> = phones.withIndex().sortedWith { a, b ->
            when {
                a.value.isThisPhone != b.value.isThisPhone -> if (a.value.isThisPhone) -1 else 1
                a.value.lastSeen != null && b.value.lastSeen != null && a.value.lastSeen != b.value.lastSeen ->
                    b.value.lastSeen!!.compareTo(a.value.lastSeen)
                a.value.lastSeen != null && b.value.lastSeen == null -> -1
                a.value.lastSeen == null && b.value.lastSeen != null -> 1
                else -> a.index.compareTo(b.index)
            }
        }.map { it.value }

        /** The marketing version of an Android API level, as Settings > About phone shows it. */
        fun androidVersionName(apiLevel: Int): String = when (apiLevel) {
            in 37..Int.MAX_VALUE -> "Android ${apiLevel - 20}"
            36 -> "Android 16"
            35 -> "Android 15"
            34 -> "Android 14"
            33 -> "Android 13"
            32 -> "Android 12L"
            31 -> "Android 12"
            30 -> "Android 11"
            29 -> "Android 10"
            28 -> "Android 9"
            27 -> "Android 8.1"
            26 -> "Android 8"
            else -> "Android (API $apiLevel)"
        }

        const val REMOVE_FOOTER = "A removed phone signs out and can't reach your computers until it signs in again."

        fun confirmTitle(phone: ConnectPhone): String = if (phone.isThisPhone) "Remove this phone?" else "Remove ${phone.title}?"

        fun confirmMessage(phone: ConnectPhone): String = if (phone.isThisPhone) {
            "This signs this phone out of SpecWithCode Connect. It forgets the computers it reached through your account; computers you paired with a link or QR code stay."
        } else {
            "${phone.title} stops getting notifications and signs out. It can't reach your computers until it signs in again."
        }
    }
}

/** "just now", "5 min ago", "2 hr ago", "3 days ago". */
fun relativeTime(date: Instant, now: Instant = Instant.now()): String {
    val seconds = Duration.between(date, now).seconds
    return when {
        seconds < 60 -> "just now"
        seconds < 3_600 -> "${seconds / 60} min ago"
        seconds < 86_400 -> "${seconds / 3_600} hr ago"
        seconds < 2 * 86_400 -> "1 day ago"
        else -> "${seconds / 86_400} days ago"
    }
}

/**
 * A device waiting for this machine's approval. It carries no code: the person reads that off
 * the waiting device and types it here.
 */
data class WaitingDevice(val id: String, val label: String, val shortId: String? = null, val expiresAt: Instant? = null) {
    fun isExpired(now: Instant): Boolean = expiresAt?.let { !it.isAfter(now) } ?: false
}

sealed interface AllowDeviceListing {
    /** This phone may not approve here, or the machine has no such list: show nothing. */
    data object Unavailable : AllowDeviceListing

    /** The machine did not answer: keep what is on screen. */
    data object Unreachable : AllowDeviceListing

    /**
     * This phone's own Connect key waits here: show nothing and stop asking, since on an older
     * machine each request keeps that wait alive.
     */
    data object WaitingHere : AllowDeviceListing

    data class Ready(val devices: List<WaitingDevice>) : AllowDeviceListing

    companion object {
        /** What a failed request means for the card. It never touches the connection. */
        fun after(error: Throwable): AllowDeviceListing = when (error) {
            is TransportException.Unreachable, is TransportException.TimedOut, is TransportException.Closed -> Unreachable
            is TransportException.Http -> if (error.status >= 500 || error.status == 429) Unreachable else Unavailable
            is TransportException.AwaitingApproval -> WaitingHere
            is TransportException.Connect -> if (error.error.isOutage) Unreachable else Unavailable
            is TransportException -> Unavailable
            else -> Unreachable
        }

        /** The relay or the way to it failed; it did not say this phone lost a right. */
        private val ConnectError.isOutage: Boolean
            get() = when (this) {
                is ConnectError.Unreachable, is ConnectError.InvalidResponse -> true
                is ConnectError.Relay -> status >= 500 || status == 429
                is ConnectError.SignedOut -> false
            }
    }
}

sealed interface AllowDeviceOutcome {
    data class Allowed(val name: String, val shortId: String?) : AllowDeviceOutcome
    data object WrongCode : AllowDeviceOutcome
    data object Expired : AllowDeviceOutcome
    data object OwnCode : AllowDeviceOutcome
    data object Paused : AllowDeviceOutcome
    data object Unreachable : AllowDeviceOutcome

    /** This phone lost the right to approve: the card goes away. */
    data object NoLongerAllowed : AllowDeviceOutcome

    val isSuccess: Boolean get() = this is Allowed

    fun message(machine: String): String = when (this) {
        is Allowed -> "Allowed " + listOfNotNull(name, shortId).joinToString(" · ")
        WrongCode -> "That code doesn't match a waiting device. Check it and try again."
        Expired -> "That request expired. Ask the device for a new code."
        OwnCode -> "That is this phone's own code."
        Paused -> "Too many wrong codes. Try again in 10 minutes."
        Unreachable -> "Couldn't reach $machine"
        NoLongerAllowed -> "This phone can no longer allow devices on $machine."
    }

    companion object {
        /** What a failed approval means: only a network failure leaves the card up. */
        fun after(error: Throwable): AllowDeviceOutcome =
            if (AllowDeviceListing.after(error) == AllowDeviceListing.Unreachable) Unreachable else NoLongerAllowed

        /**
         * The server answers `not-found` alike for a wrong and an expired code, so the list read
         * right after tells them apart. Unknown list: say wrong code.
         */
        fun from(approval: ConnectDeviceApproval, waitingAfter: List<WaitingDevice>?, now: Instant): AllowDeviceOutcome =
            when (approval.status) {
                ConnectDeviceApproval.Status.Approved -> Allowed(approval.deviceLabel ?: "the device", approval.deviceShortId)
                ConnectDeviceApproval.Status.Own -> OwnCode
                ConnectDeviceApproval.Status.Paused -> Paused
                ConnectDeviceApproval.Status.NotFound ->
                    if (waitingAfter != null && waitingAfter.none { !it.isExpired(now) }) Expired else WrongCode
            }
    }
}

/** The one code box: uppercase, no spaces or dashes, six characters at most. */
object AllowDeviceCode {
    const val LENGTH = 6

    fun normalized(typed: String): String =
        typed.uppercase().filter { it in 'A'..'Z' || it in '0'..'9' }.take(LENGTH)
}

/** The "Allow this phone" block's words, as on the iPhone (`ApprovalBlock.swift`). */
object ApprovalBlock {
    const val SUBTITLE = "Type each code on its own machine."
    const val STOP_ASKING_TITLE = "Stop asking"
    const val STOP_ASKING_QUESTION = "Stop asking these machines?"
    const val STOP_ASKING_MESSAGE = "You can reconnect from each machine's page."

    /** "Allow this phone on m1", or "Allow this phone on 3 machines". */
    fun title(waiting: List<MachineSummary>): String =
        if (waiting.size == 1) "Allow this phone on ${waiting[0].displayName}" else "Allow this phone on ${waiting.size} machines"

    /** The one row the block keeps after Hide. */
    fun collapsedLine(count: Int): String =
        if (count == 1) "1 machine is waiting · Show codes" else "$count machines are waiting · Show codes"
}

/** This phone as a waiting machine's approval screen names it: "This phone: Pixel 9 · ID 7KQ2". */
fun thisPhoneLine(name: String?, shortId: String?): String? {
    val trimmed = name?.trim()?.takeIf { it.isNotEmpty() } ?: return null
    return if (shortId.isNullOrEmpty()) "This phone: $trimmed" else "This phone: $trimmed · ID $shortId"
}

/** Every machine still waiting to let this phone in, [first] on top. */
fun machinesAwaitingApproval(machines: List<MachineSummary>, first: String? = null): List<MachineSummary> {
    val waiting = machines.filter { it.deviceApprovalCode != null && !it.isDisconnected && it.status != MachineStatus.Connected }
    return waiting.sortedBy { if (it.id == first) 0 else 1 }
}

val MachineSummary.approvalUnreachableNote: String get() = "$displayName isn't reachable right now."
