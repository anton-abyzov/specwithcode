package com.specwithcode.android

import androidx.lifecycle.ViewModelProvider
import androidx.lifecycle.ViewModelStore
import androidx.lifecycle.viewmodel.initializer
import androidx.lifecycle.viewmodel.viewModelFactory
import com.specwithcode.android.app.AppSessionHolder
import com.specwithcode.android.app.AppViewModel
import com.specwithcode.android.app.ConnectSignIn
import com.specwithcode.android.app.InMemorySettingsStore
import com.specwithcode.android.app.PendingLiveEngine
import com.specwithcode.android.ui.connect.AllowDeviceController
import com.specwithcode.sync.AllowDeviceListing
import com.specwithcode.sync.AllowDeviceOutcome
import com.specwithcode.sync.AppEngine
import com.specwithcode.sync.WaitingDevice
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.ExperimentalCoroutinesApi
import kotlinx.coroutines.test.StandardTestDispatcher
import kotlinx.coroutines.test.advanceUntilIdle
import kotlinx.coroutines.test.resetMain
import kotlinx.coroutines.test.runTest
import kotlinx.coroutines.test.setMain
import org.junit.After
import org.junit.Before
import org.junit.Test
import kotlin.test.assertEquals
import kotlin.test.assertFalse
import kotlin.test.assertNull
import kotlin.test.assertTrue

@OptIn(ExperimentalCoroutinesApi::class)
class ConnectUiTest {
    private val dispatcher = StandardTestDispatcher()
    private val store = ViewModelStore()

    @Before fun setUp() = Dispatchers.setMain(dispatcher)

    @After fun tearDown() {
        store.clear()
        Dispatchers.resetMain()
    }

    /** Answers the card's two calls from scripted lists; everything else is the pending engine. */
    private class AllowEngine(private val inner: PendingLiveEngine = PendingLiveEngine()) : AppEngine by inner {
        var listing: AllowDeviceListing = AllowDeviceListing.Ready(listOf(WaitingDevice("r1", "iPad", "7KQ2")))
        var outcome: AllowDeviceOutcome = AllowDeviceOutcome.Allowed("iPad", "7KQ2")
        val approved = mutableListOf<String>()
        var listings = 0

        override suspend fun allowDeviceListing(machineId: String): AllowDeviceListing {
            listings++
            return listing
        }

        override suspend fun allowDevice(code: String, machineId: String): AllowDeviceOutcome {
            approved += code
            return outcome
        }
    }

    @Test fun theCodeBoxKeepsSixCapitalsAndDigits() = runTest(dispatcher) {
        val controller = AllowDeviceController(AllowEngine(), "env-1", CoroutineScope(dispatcher))
        controller.type("bw q-3_5f9z")
        assertEquals("BWQ35F", controller.state.value.code)
        controller.type("ä1")
        assertEquals("1", controller.state.value.code)
    }

    @Test fun allowSendsTheCodeOnceReadyAndClearsItOnSuccess() = runTest(dispatcher) {
        val engine = AllowEngine()
        val controller = AllowDeviceController(engine, "env-1", CoroutineScope(dispatcher))
        controller.type("BWQ35F")
        // Nothing listed yet: the card shows nothing and Allow does nothing.
        assertNull(controller.state.value.waiting)
        controller.submit(online = true)
        advanceUntilIdle()
        assertTrue(engine.approved.isEmpty())

        assertTrue(controller.refresh())
        assertEquals(listOf(WaitingDevice("r1", "iPad", "7KQ2")), controller.state.value.waiting)
        controller.submit(online = false)
        advanceUntilIdle()
        assertTrue(engine.approved.isEmpty())
        controller.submit(online = true)
        advanceUntilIdle()
        assertEquals(listOf("BWQ35F"), engine.approved)
        assertEquals(AllowDeviceOutcome.Allowed("iPad", "7KQ2"), controller.state.value.outcome)
        assertEquals("Allowed iPad · 7KQ2", controller.state.value.outcome!!.message("M4"))
        assertEquals("", controller.state.value.code)

        // A wrong code stays in the box; typing again clears the message.
        engine.outcome = AllowDeviceOutcome.WrongCode
        controller.type("AAAAAA")
        controller.submit(online = true)
        advanceUntilIdle()
        assertEquals("AAAAAA", controller.state.value.code)
        assertEquals(AllowDeviceOutcome.WrongCode, controller.state.value.outcome)
        controller.type("AAAAAB")
        assertNull(controller.state.value.outcome)
    }

    @Test fun losingTheRightOrWaitingHereHidesTheCard() = runTest(dispatcher) {
        val engine = AllowEngine()
        val controller = AllowDeviceController(engine, "env-1", CoroutineScope(dispatcher))
        controller.refresh()
        engine.outcome = AllowDeviceOutcome.NoLongerAllowed
        controller.type("BWQ35F")
        controller.submit(online = true)
        advanceUntilIdle()
        assertNull(controller.state.value.waiting)
        assertEquals("", controller.state.value.code)

        engine.listing = AllowDeviceListing.WaitingHere
        // This phone itself waits there: stop asking, since asking would renew that wait.
        assertFalse(controller.refresh())
        assertNull(controller.state.value.waiting)

        engine.listing = AllowDeviceListing.Unreachable
        controller.refresh()
        assertTrue(controller.state.value.unreachable)
    }

    /** A signed-in account whose deletion succeeds or fails on demand. */
    private class FakeConnect : ConnectSignIn {
        @Volatile override var isSignedIn = true
        var failWith: String? = null
        override val accountLabel: String get() = "person@example.com"

        override suspend fun signIn(): Result<Unit> = Result.success(Unit)

        override suspend fun signOut() {
            isSignedIn = false
        }

        override suspend fun deleteAccount(): Result<Unit> {
            failWith?.let { return Result.failure(IllegalStateException(it)) }
            isSignedIn = false
            return Result.success(Unit)
        }
    }

    @Test fun deletingTheAccountSignsOutOrSaysWhyNot() = runTest(dispatcher) {
        val settings = InMemorySettingsStore()
        val holder = AppSessionHolder(settings, scopeFactory = { CoroutineScope(dispatcher) }, fixtureDelays = false)
        val connect = FakeConnect()
        val app = ViewModelProvider.create(store, viewModelFactory { initializer { AppViewModel(holder, settings, connect, io = dispatcher) } })[AppViewModel::class]
        advanceUntilIdle()
        assertTrue(app.signIn.value.signedIn)
        assertEquals("person@example.com", app.signIn.value.accountLabel)

        connect.failWith = "Your sign-in expired. Sign in again."
        var result: String? = "unset"
        app.deleteAccount { result = it }
        advanceUntilIdle()
        assertEquals("Your sign-in expired. Sign in again.", result)
        assertTrue(app.signIn.value.signedIn)
        assertFalse(app.signIn.value.busy)

        connect.failWith = null
        app.deleteAccount { result = it }
        advanceUntilIdle()
        assertNull(result)
        assertFalse(app.signIn.value.signedIn)
        assertNull(app.signIn.value.accountLabel)
    }
}
