package com.specwithcode.android.push

import android.Manifest
import android.app.NotificationChannel
import android.app.NotificationManager
import android.app.PendingIntent
import android.content.Context
import android.content.Intent
import android.content.pm.PackageManager
import android.net.Uri
import android.os.Build
import androidx.core.app.NotificationCompat
import androidx.core.app.NotificationManagerCompat
import androidx.core.content.ContextCompat
import androidx.core.content.edit
import androidx.core.net.toUri
import com.specwithcode.android.MainActivity
import com.specwithcode.android.R

/** The thread on screen while the app is in front, so its own alerts are not shown. */
object ForegroundThread {
    @Volatile var resumed: Boolean = false
    @Volatile var thread: AlertThread? = null

    fun isShowing(thread: AlertThread?): Boolean = resumed && thread != null && this.thread == thread
}

/** Shows agent alerts in the "Agent alerts" channel; tapping one opens its thread. */
object AgentAlerts {
    const val CHANNEL_ID = "agent-alerts"
    private const val PREFS = "agent_alerts"
    private const val SEEN = "seen"
    private const val SUMMARY_GROUP = "agent-alerts"
    private const val SUMMARY_ID = 1

    fun ensureChannel(context: Context) {
        val manager = context.getSystemService(NotificationManager::class.java) ?: return
        if (manager.getNotificationChannel(CHANNEL_ID) != null) return
        manager.createNotificationChannel(
            NotificationChannel(CHANNEL_ID, "Agent alerts", NotificationManager.IMPORTANCE_HIGH).apply {
                description = "When an agent needs you or finishes its work."
            },
        )
    }

    fun allowed(context: Context): Boolean =
        (Build.VERSION.SDK_INT < Build.VERSION_CODES.TIRAMISU ||
            ContextCompat.checkSelfPermission(context, Manifest.permission.POST_NOTIFICATIONS) == PackageManager.PERMISSION_GRANTED) &&
            NotificationManagerCompat.from(context).areNotificationsEnabled()

    /**
     * Shows the alert in [data] when the rules accept it. Returns the alert shown, if any.
     * [stillCurrent] is checked right before posting, under the same lock as [clearAll], so an
     * alert never shows after its account signed out.
     */
    @Synchronized
    fun handle(
        context: Context,
        data: Map<String, String>,
        deviceId: String,
        userId: String,
        stillCurrent: () -> Boolean = { true },
        nowMillis: Long = System.currentTimeMillis(),
    ): AgentAlert? {
        val prefs = context.getSharedPreferences(PREFS, Context.MODE_PRIVATE)
        val seen = prefs.getString(SEEN, null)?.split(',')?.filter { it.isNotEmpty() }.orEmpty()
        val alert = AgentAlertRules.alert(data, deviceId, userId, nowMillis, seen) ?: return null
        prefs.edit { putString(SEEN, AgentAlertRules.remember(seen, alert.id).joinToString(",")) }
        if (ForegroundThread.isShowing(alert.thread) || !allowed(context) || !stillCurrent()) return null
        show(context, alert)
        return alert
    }

    /** Removes every alert, e.g. when the account signs out: they name its threads. */
    @Synchronized
    fun clearAll(context: Context) {
        NotificationManagerCompat.from(context).cancelAll()
        AgentActivity.reset(context)
    }

    /** The intent a tap sends: the app's own thread link, or the app's home. */
    fun openIntent(context: Context, thread: AlertThread?): Intent =
        Intent(context, MainActivity::class.java).apply {
            action = Intent.ACTION_VIEW
            data = (thread?.let { "specwithcode://thread/${Uri.encode(it.environmentId)}/${Uri.encode(it.threadId)}" } ?: "specwithcode://home").toUri()
            flags = Intent.FLAG_ACTIVITY_NEW_TASK or Intent.FLAG_ACTIVITY_SINGLE_TOP or Intent.FLAG_ACTIVITY_CLEAR_TOP
        }

    private fun show(context: Context, alert: AgentAlert) {
        ensureChannel(context)
        val id = alert.id.hashCode()
        val tap = PendingIntent.getActivity(
            context,
            id,
            openIntent(context, alert.thread),
            PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE,
        )
        val notification = NotificationCompat.Builder(context, CHANNEL_ID)
            .setSmallIcon(R.drawable.ic_stat_notification)
            .setContentTitle(alert.title)
            .setContentText(alert.body)
            .setStyle(alert.body?.let { NotificationCompat.BigTextStyle().bigText(it) })
            .setCategory(NotificationCompat.CATEGORY_MESSAGE)
            .setPriority(NotificationCompat.PRIORITY_HIGH)
            .setAutoCancel(true)
            .setContentIntent(tap)
            .setGroup(SUMMARY_GROUP)
            .build()
        val summary = NotificationCompat.Builder(context, CHANNEL_ID)
            .setSmallIcon(R.drawable.ic_stat_notification)
            .setContentTitle("Agent alerts")
            .setGroup(SUMMARY_GROUP)
            .setGroupSummary(true)
            // Only the alert itself sounds; the summary opens home.
            .setGroupAlertBehavior(NotificationCompat.GROUP_ALERT_CHILDREN)
            .setContentIntent(
                PendingIntent.getActivity(context, SUMMARY_ID, openIntent(context, null), PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE),
            )
            .setAutoCancel(true)
            .build()
        val manager = NotificationManagerCompat.from(context)
        try {
            manager.notify(id, notification)
            manager.notify(SUMMARY_ID, summary)
        } catch (_: SecurityException) {
            // Permission withdrawn between the check and the post.
        }
    }
}
