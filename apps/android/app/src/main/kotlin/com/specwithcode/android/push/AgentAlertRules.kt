package com.specwithcode.android.push

import java.net.URLDecoder
import java.security.MessageDigest
import kotlin.math.abs

/** One agent alert the relay sent, ready to show. */
data class AgentAlert(
    val id: String,
    val group: String?,
    val title: String,
    val body: String?,
    /** The thread to open on tap, or null for home. */
    val thread: AlertThread?,
)

data class AlertThread(val environmentId: String, val threadId: String)

/**
 * Decides whether a push the relay sent is an alert for this phone and this account, and what it
 * says. Port of the rules in the Expo app's notification module. Pure, so it is unit-tested.
 */
object AgentAlertRules {
    const val KIND = "agent_activity"

    /** Alerts older or newer than this are dropped: the agent has moved on. */
    const val FRESHNESS_MILLIS = 10 * 60 * 1000L

    /** How many alert ids are remembered to drop repeats. */
    const val HISTORY = 64

    fun userHash(userId: String, deviceId: String): String =
        MessageDigest.getInstance("SHA-256").digest("$userId:$deviceId".toByteArray()).joinToString("") { "%02x".format(it) }

    /**
     * The alert in [data], or null when it is not one, is for another phone or account, is stale,
     * or was already shown. [userId] is null until this phone read its account; then only the
     * device id is checked.
     */
    fun alert(
        data: Map<String, String>,
        deviceId: String,
        userId: String?,
        nowMillis: Long,
        seen: Collection<String>,
    ): AgentAlert? {
        if (data["studio_kind"] != KIND) return null
        if (data["device_id"] != deviceId) return null
        if (userId != null && data["user_hash"] != userHash(userId, deviceId)) return null
        val updated = data["updated_at"]?.toLongOrNull() ?: return null
        if (abs(nowMillis - updated) > FRESHNESS_MILLIS) return null
        val id = data["alert_id"]?.trim()?.takeIf { it.isNotEmpty() } ?: return null
        if (id in seen) return null
        val title = data["alert_title"]?.trim()?.takeIf { it.isNotEmpty() } ?: return null
        return AgentAlert(
            id = id,
            group = data["alert_group"]?.trim()?.takeIf { it.isNotEmpty() },
            title = title,
            body = data["alert_body"]?.trim()?.takeIf { it.isNotEmpty() },
            thread = thread(data["alert_path"]),
        )
    }

    /** `/threads/<env>/<thread>`, each part percent-encoded; anything else opens home. */
    fun thread(path: String?): AlertThread? {
        val parts = path?.substringBefore('?')?.split('/')?.filter { it.isNotEmpty() } ?: return null
        if (parts.size != 3 || parts[0] != "threads") return null
        val env = decode(parts[1]) ?: return null
        val thread = decode(parts[2]) ?: return null
        return AlertThread(env, thread)
    }

    /** The remembered ids with [id] added, oldest dropped past [HISTORY]. */
    fun remember(seen: List<String>, id: String): List<String> = (seen.filterNot { it == id } + id).takeLast(HISTORY)

    private fun decode(part: String): String? =
        runCatching { URLDecoder.decode(part.replace("+", "%2B"), Charsets.UTF_8) }.getOrNull()?.takeIf { it.isNotBlank() && '/' !in it }
}
