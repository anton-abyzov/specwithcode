package com.specwithcode.android.push

import com.google.firebase.messaging.FirebaseMessagingService
import com.google.firebase.messaging.RemoteMessage
import com.specwithcode.android.SpecWithCodeApp
import com.specwithcode.sync.connectSetPushToken

/** Receives agent alerts and new push tokens from Firebase. */
class SpecWithCodeMessagingService : FirebaseMessagingService() {
    private val engine get() = (application as SpecWithCodeApp).graph.liveEngine

    override fun onNewToken(token: String) {
        if (AgentAlerts.allowed(this)) engine.connectSetPushToken(token)
    }

    override fun onMessageReceived(message: RemoteMessage) {
        val connect = engine.connect ?: return
        AgentAlerts.handle(this, message.data, connect.deviceId, connect.push.userId)
    }
}
