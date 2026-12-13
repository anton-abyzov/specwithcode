package com.specwithcode.android.push

import com.google.firebase.messaging.FirebaseMessagingService
import com.google.firebase.messaging.RemoteMessage
import com.specwithcode.android.SpecWithCodeApp
import com.specwithcode.sync.connectAlertAccount
import com.specwithcode.sync.connectSetPushToken
import com.specwithcode.sync.connectAlertStillCurrent
import kotlinx.coroutines.runBlocking

/** Receives agent alerts and new push tokens from Firebase. */
class SpecWithCodeMessagingService : FirebaseMessagingService() {
    private val engine get() = (application as SpecWithCodeApp).graph.liveEngine

    override fun onNewToken(token: String) {
        if (AgentAlerts.allowed(this)) engine.connectSetPushToken(token)
    }

    override fun onMessageReceived(message: RemoteMessage) {
        // Runs on Firebase's worker thread, which allows a short wait. The account id is kept
        // across restarts; no one signed in means no alert.
        val connect = engine.connect ?: return
        val account = runBlocking { engine.connectAlertAccount() } ?: return
        val stillCurrent = { engine.connectAlertStillCurrent(account) }
        AgentAlerts.handle(this, message.data, connect.deviceId, account.userId, stillCurrent = stillCurrent)
        // The same push carries the ongoing activity card, whether or not it had an alert to show.
        if (AgentActivityRules.isForThisPhone(message.data, connect.deviceId, account.userId, System.currentTimeMillis())) {
            AgentActivity.handle(this, message.data, stillCurrent = stillCurrent)
        }
    }
}
