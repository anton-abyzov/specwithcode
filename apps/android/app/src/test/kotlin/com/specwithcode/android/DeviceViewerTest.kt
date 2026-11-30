package com.specwithcode.android

import com.specwithcode.android.ui.devices.DeviceCommand
import com.specwithcode.android.ui.devices.DeviceStreamDocument
import com.specwithcode.android.ui.devices.DeviceStreamMessage
import com.specwithcode.android.ui.devices.DeviceStreamMessage.Status
import com.specwithcode.android.ui.devices.DeviceViewerState
import com.specwithcode.android.ui.devices.deviceSubtitle
import com.specwithcode.sync.DeviceHubAccess
import com.specwithcode.sync.DeviceSessionSummary
import com.specwithcode.sync.FixtureEngine
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.serialization.json.Json
import kotlinx.serialization.json.jsonObject
import kotlinx.serialization.json.jsonPrimitive
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test

class DeviceViewerTest {
    private val session = DeviceSessionSummary("env-m4", "local", "439CE36F", isAndroid = false, name = "iPhone Duo")
    private val access = DeviceHubAccess(
        "http://mac:8319/api/device-hub", "ws://mac:8319/api/device-hub", mapOf("wsTicket" to "</script><b>", "hostId" to "local"),
    )

    @Test fun configurationCarriesAccessDeviceAndColors() {
        val obj = Json.parseToJsonElement(DeviceStreamDocument.configuration(access, session)).jsonObject
        assertEquals("ios", obj["platform"]!!.jsonPrimitive.content)
        assertEquals("439CE36F", obj["deviceId"]!!.jsonPrimitive.content)
        val colors = obj["colors"]!!.jsonObject
        assertEquals(setOf("background", "foreground", "muted", "buttonBackground", "buttonForeground", "buttonBorder"), colors.keys)
        assertTrue(colors.values.all { Regex("#[0-9A-F]{6}").matches(it.jsonPrimitive.content) })
        val hub = obj["access"]!!.jsonObject
        assertEquals("http://mac:8319/api/device-hub", hub["httpBase"]!!.jsonPrimitive.content)
        assertEquals(listOf("hostId", "wsTicket"), hub["query"]!!.jsonObject.keys.toList())
        assertEquals("android", Json.parseToJsonElement(DeviceStreamDocument.configuration(access, session.copy(isAndroid = true))).jsonObject["platform"]!!.jsonPrimitive.content)
    }

    @Test fun documentKeepsDataInsideItsScriptTag() {
        val hostile = session.copy(name = "</script><b>", deviceId = "</script><i>")
        val html = DeviceStreamDocument.html(DeviceStreamDocument.configuration(access, hostile), "var a='</SCRIPT>';var b='</script >';")
        // Exactly the one closing tag the document writes itself.
        assertEquals(2, html.split("</script>").size)
        assertTrue(html.substring(html.indexOf("</script", ignoreCase = true)).startsWith("</script></body></html>"))
        assertFalse(html.contains("<b>") || html.contains("<i>"))
        assertTrue(html.contains("\\u003c/script>\\u003cb>"))
        assertTrue(html.contains("<\\/SCRIPT>") && html.contains("<\\/script >"))
        assertTrue(html.contains("StudioDeviceStream.start({"))
        // The page reaches the app only through the bridge the WebView adds.
        assertTrue(html.contains("${DeviceStreamDocument.BRIDGE}.postMessage(String(m))"))
    }

    @Test fun parsesBridgeMessages() {
        assertEquals(DeviceStreamMessage.Unauthorized, DeviceStreamMessage.parse("""{"type":"unauthorized"}"""))
        assertEquals(DeviceStreamMessage.Retry, DeviceStreamMessage.parse("""{"type":"retry"}"""))
        assertEquals(DeviceStreamMessage.Input(true), DeviceStreamMessage.parse("""{"type":"input","connected":true}"""))
        assertEquals(DeviceStreamMessage.StatusChanged(Status.Streaming, null), DeviceStreamMessage.parse("""{"type":"status","status":"streaming"}"""))
        assertEquals(DeviceStreamMessage.StatusChanged(Status.Error, "No video"), DeviceStreamMessage.parse("""{"type":"status","status":"error","detail":"No video"}"""))
        assertNull(DeviceStreamMessage.parse("""{"type":"status","status":"paused"}"""))
        assertNull(DeviceStreamMessage.parse("""{"type":"status","status":"error","detail":3}"""))
        assertNull(DeviceStreamMessage.parse("""{"type":"input"}"""))
        assertNull(DeviceStreamMessage.parse("""{"type":"input","connected":"true"}"""))
        assertNull(DeviceStreamMessage.parse("not json"))
        assertNull(DeviceStreamMessage.parse("42"))
        assertNull(DeviceStreamMessage.parse(null))
    }

    @Test fun commandsCallTheTransport() {
        assertEquals("""window.StudioDeviceStream&&window.StudioDeviceStream.command("appSwitcher");""", DeviceStreamDocument.commandScript(DeviceCommand.AppSwitcher))
        assertEquals(listOf("home", "back", "appSwitcher", "rotate"), DeviceCommand.entries.map { it.rawValue })
    }

    private fun viewer(scripts: MutableList<String> = mutableListOf()) = DeviceViewerState { scripts += it }.apply { access = this@DeviceViewerTest.access }

    @Test fun refusedTicketsRetryThreeTimesThenFail() {
        val scripts = mutableListOf<String>()
        val viewer = viewer(scripts)
        repeat(3) { viewer.received(DeviceStreamMessage.Unauthorized) }
        assertEquals(3, viewer.attempt)
        assertNull(viewer.streamError)
        // A working input socket proves the ticket, so the count starts over.
        viewer.received(DeviceStreamMessage.Input(true))
        repeat(3) { viewer.received(DeviceStreamMessage.Unauthorized) }
        assertNull(viewer.streamError)
        viewer.received(DeviceStreamMessage.Unauthorized)
        assertEquals(DeviceViewerState.REFUSED_MESSAGE, viewer.streamError)
        assertEquals(6, viewer.attempt)
        assertEquals(listOf(DeviceStreamDocument.STOP_SCRIPT), scripts)
        // Nothing more happens until the person reconnects.
        viewer.received(DeviceStreamMessage.Retry)
        assertEquals(6, viewer.attempt)
    }

    @Test fun aDeadPageReloadsOnceThenGivesUp() {
        val viewer = viewer()
        viewer.processTerminated()
        assertEquals(1, viewer.attempt)
        assertEquals(0, viewer.deadAttempt)
        assertNull(viewer.streamError)
        viewer.processTerminated()
        assertEquals(DeviceViewerState.STOPPED_MESSAGE, viewer.streamError)
        assertEquals(1, viewer.deadAttempt)
        viewer.reconnect()
        assertEquals(2, viewer.attempt)
        viewer.beginAttempt()
        assertNull(viewer.streamError)
        // Streaming again earns another reload.
        viewer.received(DeviceStreamMessage.StatusChanged(Status.Streaming, null))
        viewer.processTerminated()
        assertNull(viewer.streamError)
    }

    @Test fun statusAndTimeouts() {
        val viewer = viewer()
        viewer.controlsVisible = false
        viewer.startTimedOut()
        assertEquals(DeviceViewerState.START_FAILED_MESSAGE, viewer.streamError)
        assertTrue(viewer.controlsVisible)

        val started = viewer()
        started.received(DeviceStreamMessage.StatusChanged(Status.Connecting, null))
        started.startTimedOut()
        assertNull(started.streamError)
        started.received(DeviceStreamMessage.StatusChanged(Status.Error, null))
        assertEquals("Device stream failed.", started.streamError)
        assertEquals(Status.Error, started.status)
    }

    @Test fun theBackgroundDropsThePageAndTheReturnLoadsAFreshOne() {
        val scripts = mutableListOf<String>()
        val viewer = viewer(scripts)
        viewer.received(DeviceStreamMessage.Input(true))
        viewer.background()
        assertTrue(viewer.paused)
        assertFalse(viewer.inputConnected)
        assertEquals(listOf(DeviceStreamDocument.STOP_SCRIPT), scripts)
        viewer.foreground()
        assertFalse(viewer.paused)
        assertEquals(1, viewer.attempt)
        // A return without a trip to the background changes nothing.
        viewer.foreground()
        assertEquals(1, viewer.attempt)
        // After a failure the message stays up; the person reconnects.
        viewer.fail("Nope")
        viewer.background()
        viewer.foreground()
        assertEquals(1, viewer.attempt)
        assertEquals("Nope", viewer.streamError)
    }

    @Test fun noPageStaysBehindAnErrorOrInTheBackground() {
        val viewer = viewer()
        assertTrue(viewer.showsPage)
        viewer.background()
        assertFalse(viewer.showsPage)
        viewer.foreground()
        assertTrue(viewer.showsPage)
        viewer.received(DeviceStreamMessage.StatusChanged(Status.Error, "Lost the stream"))
        assertFalse(viewer.showsPage)
        // Back from the background after the error: still no page with the old ticket.
        viewer.background()
        viewer.foreground()
        assertFalse(viewer.showsPage)
        viewer.reconnect()
        viewer.beginAttempt()
        assertTrue(viewer.showsPage)
        // A first crash reloads at once in a new page; a second one gives up and leaves none.
        viewer.processTerminated()
        assertTrue(viewer.showsPage)
        viewer.processTerminated()
        assertFalse(viewer.showsPage)
    }

    @Test fun aNewAttemptNeverReusesTheLastTicket() {
        val viewer = viewer()
        viewer.received(DeviceStreamMessage.Retry)
        assertNull(viewer.access)
        viewer.access = access
        viewer.background()
        viewer.foreground()
        assertNull(viewer.access)
        viewer.access = access
        viewer.received(DeviceStreamMessage.Unauthorized)
        assertNull(viewer.access)
    }

    @Test fun commandsReachThePage() {
        val scripts = mutableListOf<String>()
        viewer(scripts).command(DeviceCommand.Home)
        assertEquals(listOf(DeviceStreamDocument.commandScript(DeviceCommand.Home)), scripts)
    }

    @Test fun fixtureEmulatorIsNamedWithItsThreads() {
        val state = com.specwithcode.sync.AppModel(FixtureEngine(scope = CoroutineScope(Dispatchers.Unconfined))).value
        val (machineId, devices) = state.devices.entries.first { it.value.sessions.isNotEmpty() }
        val emulator = devices.sessions.first()
        assertTrue(emulator.isAndroid)
        val subtitle = state.deviceSubtitle(emulator, machineId)
        assertTrue(subtitle, subtitle.startsWith(emulator.detail))
        assertTrue(subtitle, emulator.threadIds.all { id -> state.thread(com.specwithcode.sync.ThreadRef(machineId, id))!!.title in subtitle })
    }
}
