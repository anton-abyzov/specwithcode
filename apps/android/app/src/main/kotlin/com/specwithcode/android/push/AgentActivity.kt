package com.specwithcode.android.push

import android.app.NotificationChannel
import android.app.NotificationManager
import android.app.PendingIntent
import android.content.BroadcastReceiver
import android.content.Context
import android.content.Intent
import android.graphics.Typeface
import android.text.SpannableStringBuilder
import android.text.Spanned
import android.text.style.ForegroundColorSpan
import android.text.style.StyleSpan
import androidx.core.app.NotificationCompat
import androidx.core.app.NotificationManagerCompat
import androidx.core.content.ContextCompat
import androidx.core.content.edit
import com.specwithcode.android.R

/**
 * The ongoing agent activity card the relay sends with each push (`activity_*` keys): one
 * notification that lists the working threads and what needs you. Port of the Expo app's native
 * notification module; [AgentActivityRules] decides, this posts.
 */
object AgentActivity {
    const val CHANNEL_ID = "agent-activity"
    private const val PREFS = "agent_activity"
    private const val TAG = "agent-activity"
    private const val ID = 73001
    private const val EXTRA_REQUEST_PROMOTED_ONGOING = "android.requestPromotedOngoing"

    /** `Notification.EXTRA_SHORT_CRITICAL_TEXT`: the status bar chip of a promoted card. */
    private const val EXTRA_SHORT_CRITICAL_TEXT = "android.shortCriticalText"

    /** Whether the person wants the card (Settings). On by default, as in the Expo app. */
    fun enabled(context: Context): Boolean = prefs(context).getBoolean("enabled", true)

    /**
     * Turns the card on or off. Under the same lock as [handle], so a push in flight never posts
     * after the switch went off; switching it on again forgets an earlier dismissal.
     */
    @Synchronized
    fun setEnabled(context: Context, enabled: Boolean) {
        prefs(context).edit(commit = true) { putBoolean("enabled", enabled) }
        if (enabled) save(context, memory(context).copy(dismissed = false)) else cancel(context)
    }

    fun ensureChannel(context: Context) {
        val manager = context.getSystemService(NotificationManager::class.java) ?: return
        if (manager.getNotificationChannel(CHANNEL_ID) != null) return
        manager.createNotificationChannel(
            NotificationChannel(CHANNEL_ID, "Agent activity", NotificationManager.IMPORTANCE_LOW).apply {
                description = "What your agents are working on, updated as they go."
                setShowBadge(false)
            },
        )
    }

    /** Applies one push that already passed [AgentActivityRules.isForThisPhone]. */
    @Synchronized
    fun handle(context: Context, data: Map<String, String>, stillCurrent: () -> Boolean = { true }, nowMillis: Long = System.currentTimeMillis()) {
        // Checked under the lock and before anything is saved: a push for an account that signed
        // out meanwhile must not write its state back after reset() cleared it.
        if (!stillCurrent()) return
        val (decision, memory) = AgentActivityRules.decide(data, memory(context), enabled(context), nowMillis)
        save(context, memory)
        when (decision) {
            ActivityDecision.Ignore, ActivityDecision.KeepDismissed -> Unit
            ActivityDecision.Cancel -> cancel(context)
            is ActivityDecision.Show -> if (AgentAlerts.allowed(context)) show(context, decision.card, decision.remainingMillis)
        }
    }

    /** The person swiped the card away or pressed Dismiss: it stays away until a new run starts. */
    @Synchronized
    fun dismiss(context: Context) {
        save(context, memory(context).copy(dismissed = true))
        cancel(context)
    }

    /** Forgets everything, e.g. when the account signs out: the card names its threads. */
    @Synchronized
    fun reset(context: Context) {
        val enabled = enabled(context)
        prefs(context).edit { clear(); putBoolean("enabled", enabled) }
        cancel(context)
    }

    private fun cancel(context: Context) = NotificationManagerCompat.from(context).cancel(TAG, ID)

    private fun show(context: Context, card: ActivityCard, remainingMillis: Long) {
        ensureChannel(context)
        val dismiss = PendingIntent.getBroadcast(
            context, ID, Intent(context, AgentActivityDismissReceiver::class.java),
            PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE,
        )
        val open = PendingIntent.getActivity(
            context, ID, AgentAlerts.openIntent(context, card.thread),
            PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE,
        )
        val tint = card.phase?.let { ContextCompat.getColor(context, color(it.tone)) }
        // Tint the title only when it names an outcome or a request; "3 working" stays neutral.
        val tintTitle = tint != null && card.rows.size > 1 && card.phase != ActivityPhase.Running && card.phase != ActivityPhase.Starting
        val body = styledBody(context, card)
        val lineBreak = body.indexOf('\n')
        val builder = NotificationCompat.Builder(context, CHANNEL_ID)
            .setSmallIcon(R.drawable.ic_stat_notification)
            .setContentTitle(if (tintTitle) tinted(card.summary, tint!!) else card.summary)
            .setContentText(if (lineBreak >= 0) body.subSequence(0, lineBreak) else body)
            .setStyle(NotificationCompat.BigTextStyle().bigText(body))
            .setSubText(card.subText)
            .setOngoing(card.active)
            .setOnlyAlertOnce(true)
            .setSilent(true)
            .setShowWhen(false)
            .setTimeoutAfter(remainingMillis)
            .setCategory(NotificationCompat.CATEGORY_PROGRESS)
            // Live updates stay uncolorized so Android 16 may promote an active card
            // (`Notification.EXTRA_REQUEST_PROMOTED_ONGOING` and the chip text, set as extras on this core version).
            .setColorized(false)
            .addExtras(
                android.os.Bundle().apply {
                    putBoolean(EXTRA_REQUEST_PROMOTED_ONGOING, card.active)
                    card.chip?.let { putString(EXTRA_SHORT_CRITICAL_TEXT, it) }
                },
            )
            .setContentIntent(open)
            .setDeleteIntent(dismiss)
        if (tint != null) builder.setColor(tint)
        // A finished card swipes away and a tap opens the thread; buttons would repeat that.
        card.action?.let { action: String ->
            builder.addAction(0, action, open)
            builder.addAction(0, "Dismiss", dismiss)
        }
        try {
            NotificationManagerCompat.from(context).notify(TAG, ID, builder.build())
        } catch (_: SecurityException) {
            // Permission withdrawn between the check and the post.
        }
    }

    private fun styledBody(context: Context, card: ActivityCard): CharSequence {
        if (card.rows.isEmpty()) return card.body
        val single = card.rows.map { it.project }.distinct().size == 1
        val waiting = ContextCompat.getColor(context, R.color.agent_activity_waiting)
        return SpannableStringBuilder().apply {
            val rows = if (card.rows.size == 1) listOf(card.rows[0].copy(title = card.rows[0].project, project = "")) else card.rows
            rows.forEachIndexed { index, row ->
                if (index > 0) append("\n")
                val tone = ActivityPhase.forStatus(row.status)?.tone ?: ActivityPhase.Tone.Waiting
                append(tinted(row.status, ContextCompat.getColor(context, color(tone)), bold = true))
                append(" ").append(row.title)
                val trailing = if (card.rows.size == 1 || single) "" else row.project
                if (trailing.isNotBlank()) {
                    val start = length
                    append(" · ").append(trailing)
                    setSpan(ForegroundColorSpan(waiting), start, length, Spanned.SPAN_EXCLUSIVE_EXCLUSIVE)
                }
            }
        }
    }

    private fun tinted(text: String, color: Int, bold: Boolean = false) = SpannableStringBuilder(text).apply {
        setSpan(ForegroundColorSpan(color), 0, length, Spanned.SPAN_EXCLUSIVE_EXCLUSIVE)
        if (bold) setSpan(StyleSpan(Typeface.BOLD), 0, length, Spanned.SPAN_EXCLUSIVE_EXCLUSIVE)
    }

    private fun color(tone: ActivityPhase.Tone): Int = when (tone) {
        ActivityPhase.Tone.Working -> R.color.agent_activity_working
        ActivityPhase.Tone.Attention -> R.color.agent_activity_attention
        ActivityPhase.Tone.Input -> R.color.agent_activity_input
        ActivityPhase.Tone.Waiting -> R.color.agent_activity_waiting
        ActivityPhase.Tone.Done -> R.color.agent_activity_done
        ActivityPhase.Tone.Failed -> R.color.agent_activity_failed
    }

    private fun prefs(context: Context) = context.getSharedPreferences(PREFS, Context.MODE_PRIVATE)

    private fun memory(context: Context): ActivityMemory = prefs(context).let {
        ActivityMemory(it.getLong("lastUpdate", 0), it.getBoolean("lastActive", false), it.getBoolean("dismissed", false))
    }

    private fun save(context: Context, memory: ActivityMemory) = prefs(context).edit {
        putLong("lastUpdate", memory.lastUpdate)
        putBoolean("lastActive", memory.lastActive)
        putBoolean("dismissed", memory.dismissed)
    }
}

/** Dismiss on the card, and a swipe of it. */
class AgentActivityDismissReceiver : BroadcastReceiver() {
    override fun onReceive(context: Context, intent: Intent) = AgentActivity.dismiss(context)
}
