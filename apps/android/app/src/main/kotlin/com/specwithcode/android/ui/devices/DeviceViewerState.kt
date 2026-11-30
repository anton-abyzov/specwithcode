package com.specwithcode.android.ui.devices

import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableIntStateOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.setValue
import com.specwithcode.sync.DeviceHubAccess

/**
 * What the device viewer shows and how it reacts to the page, apart from the WebView so it can be
 * tested. Same rules as the iPhone's `DeviceViewerScreen`.
 */
class DeviceViewerState(
    /** Runs a script in the current page, if there is one. */
    private val evaluate: (String) -> Unit = {},
) {
    /** Each value loads the page again with a fresh ticket. */
    var attempt by mutableIntStateOf(0)
        private set
    var access by mutableStateOf<DeviceHubAccess?>(null)
    var accessError by mutableStateOf<String?>(null)
    var status by mutableStateOf(DeviceStreamMessage.Status.Connecting)
        private set
    var streamError by mutableStateOf<String?>(null)
        private set

    /** The page reported in; from then on the shared transport owns its own timeouts. */
    var started by mutableStateOf(false)
        private set
    var inputConnected by mutableStateOf(false)
        private set
    var controlsVisible by mutableStateOf(true)

    /** The attempt whose page process died; its view must not be used again. */
    var deadAttempt by mutableIntStateOf(-1)
        private set

    /** In the background: no page exists, so nothing can start streaming until the app returns. */
    var paused by mutableStateOf(false)
        private set

    private var refusals = 0
    private var processRetried = false

    /**
     * Whether a page may exist: not in the background, not behind an error (it would keep the
     * old ticket streaming until the person reconnects) and not the attempt whose process died.
     */
    val showsPage: Boolean get() = !paused && streamError == null && deadAttempt != attempt

    /**
     * The app went to the background. The page is dropped rather than told to stop, since a page
     * still loading would ignore the stop and start streaming afterwards.
     */
    fun background() {
        stop()
        paused = true
        inputConnected = false
    }

    /** The app is back: streams don't survive the background, so load again with a fresh ticket. */
    fun foreground() {
        if (!paused) return
        paused = false
        if (streamError == null) reconnect()
    }

    /** Clears what the last attempt showed before a new ticket loads. */
    fun beginAttempt() {
        access = null
        accessError = null
        streamError = null
        status = DeviceStreamMessage.Status.Connecting
        started = false
        inputConnected = false
    }

    fun command(command: DeviceCommand) = evaluate(DeviceStreamDocument.commandScript(command))

    fun stop() = evaluate(DeviceStreamDocument.STOP_SCRIPT)

    fun received(message: DeviceStreamMessage) {
        if (streamError != null) return
        when (message) {
            DeviceStreamMessage.Unauthorized -> {
                // A refused ticket gets a fresh one; a machine that keeps refusing won't change its mind.
                refusals += 1
                if (refusals > MAX_REFUSALS) fail(REFUSED_MESSAGE) else nextAttempt()
            }
            DeviceStreamMessage.Retry -> {
                processRetried = false
                nextAttempt()
            }
            is DeviceStreamMessage.Input -> {
                inputConnected = message.connected
                // Only a working input socket proves the ticket is accepted; video alone can stream without it.
                if (message.connected) refusals = 0
            }
            is DeviceStreamMessage.StatusChanged -> {
                started = true
                if (message.status == DeviceStreamMessage.Status.Error) {
                    fail(message.detail ?: "Device stream failed.")
                } else {
                    status = message.status
                    if (message.status == DeviceStreamMessage.Status.Streaming) processRetried = false
                }
            }
        }
    }

    /** The page's process died. One reload, then give up. */
    fun processTerminated() {
        deadAttempt = attempt
        // After a failure the error stays up until the person reconnects.
        if (streamError != null) return
        inputConnected = false
        if (processRetried) {
            fail(STOPPED_MESSAGE)
        } else {
            processRetried = true
            nextAttempt()
        }
    }

    /** Nothing reported in [START_TIMEOUT_MS] after the page loaded. */
    fun startTimedOut() {
        if (!started && access != null) fail(START_FAILED_MESSAGE)
    }

    fun fail(message: String) {
        if (streamError != null) return
        stop()
        inputConnected = false
        streamError = message
        status = DeviceStreamMessage.Status.Error
        controlsVisible = true
    }

    fun reconnect() {
        refusals = 0
        processRetried = false
        nextAttempt()
    }

    /** A new attempt never reuses the last ticket: no page loads until a fresh one arrives. */
    private fun nextAttempt() {
        access = null
        attempt += 1
    }

    companion object {
        const val MAX_REFUSALS = 3
        const val START_TIMEOUT_MS = 15_000L
        const val HIDE_CONTROLS_MS = 4_000L
        const val REFUSED_MESSAGE = "This computer refused the device stream. Pair the phone again if this keeps happening."
        const val STOPPED_MESSAGE = "Device viewer stopped. Reconnect to try again."
        const val START_FAILED_MESSAGE = "Device viewer could not start. Reconnect to try again."
        const val LOAD_FAILED_MESSAGE = "Device viewer could not load. Reconnect to try again."
        const val MISSING_MESSAGE = "This build is missing the device viewer. Rebuild the app after running scripts/generate-device-stream.mjs."
    }
}
