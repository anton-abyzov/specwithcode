package com.specwithcode.android

import androidx.lifecycle.ViewModelProvider
import androidx.lifecycle.ViewModelStore
import androidx.lifecycle.viewmodel.initializer
import androidx.lifecycle.viewmodel.viewModelFactory
import com.specwithcode.android.app.AppSessionHolder
import com.specwithcode.android.app.AppViewModel
import com.specwithcode.android.app.ConnectSignInUnavailable
import com.specwithcode.android.app.DeviceLabel
import com.specwithcode.android.app.DictationLanguages
import com.specwithcode.android.app.InMemorySettingsStore
import com.specwithcode.android.ui.chat.ChatViewModel
import com.specwithcode.android.ui.chat.SpeechEngine
import com.specwithcode.android.ui.chat.SpeechEvent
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
import org.junit.Assert.assertEquals
import org.junit.Before
import org.junit.Test

@OptIn(ExperimentalCoroutinesApi::class)
class PhoneSettingsTest {
    private val dispatcher = StandardTestDispatcher()
    private val store = ViewModelStore()

    @Before fun setUp() = Dispatchers.setMain(dispatcher)

    @After fun tearDown() {
        store.clear()
        Dispatchers.resetMain()
    }

    @Test fun deviceNamePrefersTheChosenNameThenTheModel() {
        assertEquals("Anton's Pixel", DeviceLabel.resolve("  Anton's Pixel ", "Pixel 9"))
        assertEquals("Pixel 9", DeviceLabel.resolve("   ", "Pixel 9"))
        assertEquals("Android phone", DeviceLabel.resolve(null, ""))
        assertEquals(DeviceLabel.MAXIMUM_LENGTH, DeviceLabel.resolve("x".repeat(80), null).length)
    }

    @Test fun languagesMatchTheIphoneList() {
        assertEquals(16, DictationLanguages.all.size)
        assertEquals("System", DictationLanguages.label(""))
        assertEquals("Ukrainian", DictationLanguages.label("uk-UA"))
        assertEquals("xx-YY", DictationLanguages.label("xx-YY"))
    }

    @Test fun settingsKeepTheNameAndLanguage() = runTest(dispatcher) {
        val settings = InMemorySettingsStore()
        val holder = AppSessionHolder(settings, scopeFactory = { kotlinx.coroutines.CoroutineScope(dispatcher) }, fixtureDelays = false)
        val app = ViewModelProvider.create(store, viewModelFactory { initializer { AppViewModel(holder, settings, ConnectSignInUnavailable(), io = dispatcher) } })[AppViewModel::class]
        app.setDeviceName(" Work phone ")
        app.setDictationLanguage("de-DE")
        assertEquals("Work phone", settings.deviceName)
        assertEquals("de-DE", settings.dictationLanguage)
        assertEquals("de-DE", app.phone.value.dictationLanguage)
    }

    private class RecordingSpeech : SpeechEngine {
        var language: String? = null

        override suspend fun start(language: String, onEvent: (SpeechEvent) -> Unit) {
            this.language = language
        }

        override fun stop() = Unit
    }

    @Test fun theMicListensInTheChosenLanguage() = runTest(dispatcher) {
        val engine = FixtureEngine(FixtureScenario.Default, aideEnabled = true, scope = this)
        engine.latencyMs = 0
        engine.streamDelayMs = 0
        val model = AppModel(engine)
        val speech = RecordingSpeech()
        var language = "ja-JP"
        val vm = ViewModelProvider.create(
            store,
            viewModelFactory { initializer { ChatViewModel(model, ChatTarget.Thread(ThreadRef("env-studio-mac", "t-handoff")), speech = { speech }, dictationLanguage = { language }) } },
        )[ChatViewModel::class]
        advanceUntilIdle()
        vm.toggleDictation(cursor = null)
        advanceUntilIdle()
        assertEquals("ja-JP", speech.language)
        vm.toggleDictation(cursor = null)
        advanceUntilIdle()
        language = ""
        vm.toggleDictation(cursor = null)
        advanceUntilIdle()
        assertEquals("", speech.language)
    }
}
