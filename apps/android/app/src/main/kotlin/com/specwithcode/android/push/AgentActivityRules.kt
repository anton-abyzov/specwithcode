package com.specwithcode.android.push

import kotlin.math.abs

/** One thread on the activity card: its status label, title and project, in the relay's order. */
data class ActivityRow(val status: String, val title: String, val project: String)

/**
 * One entry per relay phase. Labels and tones match the relay's row wording, the web sidebar and
 * the iPhone's Live Activity. Port of the Expo app's `AgentActivityPresentation.kt`.
 */
enum class ActivityPhase(val status: String, val heading: String, val chip: String, val action: String, val tone: Tone) {
    Starting("Connecting", "Starting", "Working", "Open", Tone.Working),
    Running("Working", "Working", "Working", "Open", Tone.Working),
    Approval("Approval", "Approval needed", "Approve", "Approve", Tone.Attention),
    Input("Input", "Question for you", "Answer", "Answer", Tone.Input),
    Stale("Waiting", "Waiting for an update", "Waiting", "Open", Tone.Waiting),
    Completed("Done", "Finished", "Done", "Open", Tone.Done),
    Failed("Failed", "Failed", "Failed", "Open", Tone.Failed),
    ;

    enum class Tone { Working, Attention, Input, Waiting, Done, Failed }

    val needsUser: Boolean get() = this == Approval || this == Input
    val finished: Boolean get() = this == Completed || this == Failed

    companion object {
        fun forStatus(status: String): ActivityPhase? = entries.firstOrNull { it.status == status }

        fun forWire(value: String?): ActivityPhase? = when (value) {
            "starting" -> Starting
            "running" -> Running
            "waiting_for_approval" -> Approval
            "waiting_for_input" -> Input
            "stale" -> Stale
            "completed" -> Completed
            "failed" -> Failed
            else -> null
        }
    }
}

/** What the ongoing card says, built from one relay payload. */
data class ActivityCard(
    val rows: List<ActivityRow>,
    val phase: ActivityPhase?,
    /** The card's title: what needs you, or the thread when there is one. */
    val summary: String,
    /** The project and count line under it, for several threads. */
    val subText: String?,
    /** The collapsed and expanded text without colour: one status line per thread. */
    val body: String,
    /** The status bar chip while active, e.g. "3 live" or "Approve". */
    val chip: String?,
    /** The button that opens the thread while active. */
    val action: String?,
    val active: Boolean,
    /** The thread a tap opens, or null for home. */
    val thread: AlertThread?,
)

/** The card's saved state between pushes: what arrived last and whether the person dismissed it. */
data class ActivityMemory(val lastUpdate: Long = 0, val lastActive: Boolean = false, val dismissed: Boolean = false)

/** What to do with the card after a push. */
sealed interface ActivityDecision {
    /** An older update that arrived late: change nothing. */
    data object Ignore : ActivityDecision
    data object Cancel : ActivityDecision
    data object KeepDismissed : ActivityDecision
    data class Show(val card: ActivityCard, val remainingMillis: Long) : ActivityDecision
}

/**
 * Whether a relay push is for this phone, and what the activity card shows. Pure, so it is unit
 * tested; [AgentActivity] posts the result.
 */
object AgentActivityRules {
    /** A running card without its own expiry lasts this long. */
    const val RUNNING_LIFETIME_MILLIS = 2 * 60 * 60 * 1000L

    /** No card outlives this, whatever the payload says. */
    const val MAX_LIFETIME_MILLIS = 24 * 60 * 60 * 1000L

    /**
     * The push names this install and the signed-in account (`user_hash`), and is fresh. Shared
     * by the alert and the card.
     */
    fun isForThisPhone(data: Map<String, String>, deviceId: String, userId: String, nowMillis: Long): Boolean {
        if (data["studio_kind"] != AgentAlertRules.KIND) return false
        if (data["device_id"] != deviceId) return false
        if (data["user_hash"] != AgentAlertRules.userHash(userId, deviceId)) return false
        val updated = data["updated_at"]?.toLongOrNull() ?: return false
        return abs(nowMillis - updated) <= AgentAlertRules.FRESHNESS_MILLIS
    }

    /** The relay orders rows and their link together; the client never reorders them. */
    fun rows(data: Map<String, String>): List<ActivityRow> = (0..4).mapNotNull { index ->
        val parts = data["activity_line_$index"]?.split('\t', limit = 3) ?: return@mapNotNull null
        if (parts.size != 3 || parts[1].isBlank()) null else ActivityRow(parts[0].take(40), parts[1].take(120), parts[2].take(120))
    }

    fun card(data: Map<String, String>, active: Boolean): ActivityCard {
        val rows = rows(data)
        val hero = rows.firstOrNull()
        val phase = ActivityPhase.forWire(data["activity_phase"]?.takeIf { it.isNotBlank() })
            ?: hero?.let { ActivityPhase.forStatus(it.status) }
        val activeCount = data["activity_active_count"]?.toIntOrNull()?.coerceAtLeast(0)
            ?: rows.count { ActivityPhase.forStatus(it.status)?.finished != true }
        val attentionCount = data["activity_attention_count"]?.toIntOrNull()?.coerceAtLeast(0)
            ?: rows.count { ActivityPhase.forStatus(it.status)?.needsUser == true }
        val failedCount = rows.count { it.status == ActivityPhase.Failed.status }
        val threadCount = activeCount + rows.count { ActivityPhase.forStatus(it.status)?.finished == true }
        val singleProject = rows.map { it.project }.distinct().size == 1
        val summary = when {
            hero == null -> data["activity_title"]?.takeIf { it.isNotBlank() }?.take(120) ?: "Agent activity"
            rows.size == 1 -> hero.title
            attentionCount == 1 -> "1 needs you"
            attentionCount > 1 -> "$attentionCount need you"
            activeCount > 0 && failedCount > 0 -> "$failedCount failed"
            activeCount > 0 -> "$activeCount working"
            failedCount > 0 -> "Finished, $failedCount failed"
            else -> "All finished"
        }
        val subText = if (rows.size > 1) {
            listOfNotNull(
                hero!!.project.takeIf { singleProject && it.isNotBlank() },
                if (activeCount > 0) "$activeCount active" else "$threadCount threads",
            ).joinToString(" · ")
        } else {
            null
        }
        val body = when {
            hero == null -> (0..4).mapNotNull { data["activity_line_$it"]?.take(300) }.takeIf { it.isNotEmpty() }?.joinToString("\n")
                ?: data["activity_body"].orEmpty().take(240)
            // The title already names the thread; its line gives the status and project.
            rows.size == 1 -> "${hero.status} ${hero.project}".trim()
            else -> rows.joinToString("\n") { row ->
                val trailing = row.project.takeUnless { singleProject }.orEmpty()
                "${row.status} ${row.title}" + if (trailing.isNotBlank()) " · $trailing" else ""
            }
        }
        val chip = when {
            !active -> null
            phase == null -> data["activity_chip"]?.takeIf { it.isNotBlank() }?.take(7) ?: "Active"
            phase == ActivityPhase.Running && activeCount > 1 -> "${if (activeCount > 9) "9+" else activeCount} live"
            else -> phase.chip
        }
        return ActivityCard(
            rows = rows,
            phase = phase,
            summary = summary,
            subText = subText,
            body = body,
            chip = chip,
            action = if (active) phase?.action ?: "Open" else null,
            active = active,
            thread = AgentAlertRules.thread(data["activity_path"]),
        )
    }

    /**
     * The card after a push, as the Expo module's `updateActivity`: a late update changes nothing;
     * an expired state or the switch off removes the card; dismissing it lasts until a new run
     * starts. Expiry is absolute, so a replay never extends a finished card.
     */
    fun decide(data: Map<String, String>, memory: ActivityMemory, enabled: Boolean, nowMillis: Long): Pair<ActivityDecision, ActivityMemory> {
        val updatedAt = data["updated_at"]?.toLongOrNull() ?: return ActivityDecision.Ignore to memory
        if (updatedAt < memory.lastUpdate) return ActivityDecision.Ignore to memory
        val active = data["active"] == "true"
        val expiresAt = data["activity_expires_at"]?.toLongOrNull() ?: if (active) updatedAt + RUNNING_LIFETIME_MILLIS else 0L
        val remaining = (expiresAt - nowMillis).coerceAtMost(MAX_LIFETIME_MILLIS)
        var next = memory.copy(lastUpdate = updatedAt, lastActive = active)
        if (remaining <= 0 || !enabled) return ActivityDecision.Cancel to next.copy(dismissed = false)
        if (active && !memory.lastActive) next = next.copy(dismissed = false)
        if (next.dismissed) return ActivityDecision.KeepDismissed to next
        return ActivityDecision.Show(card(data, active), remaining) to next
    }
}
