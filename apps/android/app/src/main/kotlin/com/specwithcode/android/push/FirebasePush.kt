package com.specwithcode.android.push

import android.content.Context
import com.google.firebase.FirebaseApp
import com.google.firebase.FirebaseOptions
import com.google.firebase.messaging.FirebaseMessaging
import com.specwithcode.android.BuildConfig
import com.specwithcode.sync.LiveEngine
import com.specwithcode.sync.connectSetActivityEnabled
import com.specwithcode.sync.connectSetPushToken
import java.util.logging.Level
import java.util.logging.Logger

/**
 * Firebase Cloud Messaging for agent alerts. Builds without the owner's Firebase configuration
 * never start Firebase: push is off and the phone registers without a token.
 */
object FirebasePush {
    private val log = Logger.getLogger("SpecWithCodePush")

    val configured: Boolean get() = BuildConfig.FIREBASE_APP_ID.isNotEmpty()

    /** Starts Firebase from the build's configuration. False when the build has none. */
    @Synchronized
    fun start(context: Context): Boolean {
        if (!configured) return false
        if (FirebaseApp.getApps(context).isNotEmpty()) return true
        val options = FirebaseOptions.Builder()
            .setApplicationId(BuildConfig.FIREBASE_APP_ID)
            .setApiKey(BuildConfig.FIREBASE_API_KEY)
            .setProjectId(BuildConfig.FIREBASE_PROJECT_ID)
            .setGcmSenderId(BuildConfig.FIREBASE_SENDER_ID)
            .build()
        return runCatching { FirebaseApp.initializeApp(context.applicationContext, options) }
            .onFailure { log.log(Level.WARNING, "Firebase did not start: $it") }
            .isSuccess
    }

    /**
     * Hands the engine the current token when notifications are allowed, or clears it when they
     * are not, so the relay stops sending to a phone that would not show them.
     */
    fun refresh(context: Context, engine: LiveEngine) {
        AgentAlerts.ensureChannel(context)
        AgentActivity.ensureChannel(context)
        engine.connectSetActivityEnabled(AgentActivity.enabled(context))
        if (!AgentAlerts.allowed(context) || !start(context)) {
            engine.connectSetPushToken(null)
            return
        }
        FirebaseMessaging.getInstance().token
            .addOnSuccessListener { engine.connectSetPushToken(it) }
            .addOnFailureListener { log.log(Level.INFO, "No push token: $it") }
    }
}
