package com.specwithcode.android.push

import com.google.firebase.messaging.FirebaseMessagingService
import com.google.firebase.messaging.RemoteMessage
import com.specwithcode.android.SpecWithCodeApp
import com.specwithcode.sync.connectAlertAccount
import com.specwithcode.sync.connectSetPushToken
import kotlinx.coroutines.runBlocking
import kotlinx.coroutines.withTimeoutOrNull

/** Receives agent alerts and new push tokens from Firebase. */
class SpecWithCodeMessagingService : FirebaseMessagingService() {
    private val engine get() = (application as SpecWithCodeApp).graph.liveEngine

    override fun onNewToken(token: String) {
        if (AgentAlerts.allowed(this)) engine.connectSetPushToken(token)
    }

    override fun onMessageReceived(message: RemoteMessage) {
        // Runs on Firebase's worker thread, which allows a short wait. The account is read from
        // the saved session when this process just started; no one signed in means no alert.
        val connect = engine.connect ?: return
        val userId = runBlocking { withTimeoutOrNull(ACCOUNT_WAIT_MILLIS) { engine.connectAlertAccount() } } ?: return
        AgentAlerts.handle(this, message.data, connect.deviceId, userId)
    }

    private companion object {
        const val ACCOUNT_WAIT_MILLIS = 5_000L
    }
}
