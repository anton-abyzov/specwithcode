package com.specwithcode.android

import androidx.lifecycle.ViewModel
import androidx.lifecycle.ViewModelProvider
import androidx.lifecycle.ViewModelStore
import androidx.lifecycle.viewmodel.initializer
import androidx.lifecycle.viewmodel.viewModelFactory
import com.specwithcode.android.ui.chat.ChatViewModel
import com.specwithcode.sync.AppModel
import com.specwithcode.sync.ChatTarget
import com.specwithcode.sync.FixtureEngine
import com.specwithcode.sync.FixtureScenario
import com.specwithcode.sync.ThreadRef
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
import kotlin.test.assertSame
import kotlin.test.assertTrue

@OptIn(ExperimentalCoroutinesApi::class)
class ChatFoldMemoTest {
    private val dispatcher = StandardTestDispatcher()
    private val store = ViewModelStore()

    @Before fun setUp() = Dispatchers.setMain(dispatcher)

    @After fun tearDown() {
        store.clear()
        Dispatchers.resetMain()
    }

    @Test
    fun typingInComposerReusesMemoizedFoldedRows() = runTest(dispatcher) {
        val engine = FixtureEngine(FixtureScenario.Default, aideEnabled = true, scope = this).apply {
            latencyMs = 0
            streamDelayMs = 0
        }
        val model = AppModel(engine)
        val target = ChatTarget.Thread(ThreadRef("env-studio-mac", "t-release"))
        val vm = ViewModelProvider.create(store, viewModelFactory {
            initializer { ChatViewModel(model, target) }
        })[ChatViewModel::class]
        advanceUntilIdle()

        val initialRows = vm.ui.value.rows
        assertTrue(initialRows.isNotEmpty())

        vm.setDraft("Hello world")
        advanceUntilIdle()
        assertEquals("Hello world", vm.ui.value.draft)
        assertSame(initialRows, vm.ui.value.rows, "Draft edits must not refold identical source rows")
    }
}
