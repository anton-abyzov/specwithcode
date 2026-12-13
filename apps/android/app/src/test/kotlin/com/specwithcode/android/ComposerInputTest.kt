package com.specwithcode.android

import androidx.lifecycle.ViewModelProvider
import androidx.lifecycle.ViewModelStore
import androidx.lifecycle.viewmodel.initializer
import androidx.lifecycle.viewmodel.viewModelFactory
import com.specwithcode.android.app.attachments.PhotoAttachmentException
import com.specwithcode.android.app.attachments.PhotoSizing
import com.specwithcode.android.ui.chat.ChatViewModel
import com.specwithcode.android.ui.chat.DictationError
import com.specwithcode.android.ui.chat.FieldDraftSync
import com.specwithcode.android.ui.chat.SpeechDictation
import com.specwithcode.android.ui.chat.SpeechEngine
import com.specwithcode.android.ui.chat.SpeechEvent
import com.specwithcode.sync.AppModel
import com.specwithcode.sync.ChatTarget
import com.specwithcode.sync.FixtureEngine
import com.specwithcode.sync.FixtureScenario
import com.specwithcode.sync.OutgoingImage
import com.specwithcode.sync.PhotoLimits
import com.specwithcode.sync.ThreadRef
import com.specwithcode.sync.TranscriptRow.Kind
import com.specwithcode.sync.UserMessageState
import kotlinx.coroutines.CompletableDeferred
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.ExperimentalCoroutinesApi
import kotlinx.coroutines.test.StandardTestDispatcher
import kotlinx.coroutines.test.TestScope
import kotlinx.coroutines.test.advanceUntilIdle
import kotlinx.coroutines.test.resetMain
import kotlinx.coroutines.test.runCurrent
import kotlinx.coroutines.test.runTest
import kotlinx.coroutines.test.setMain
import org.junit.After
import org.junit.Before
import org.junit.Test
import kotlin.test.assertEquals
import kotlin.test.assertFalse
import kotlin.test.assertNull
import kotlin.test.assertTrue

/** The composer's photos and mic, through the chat view model on sample data. */
@OptIn(ExperimentalCoroutinesApi::class)
class ComposerInputTest {
    private val dispatcher = StandardTestDispatcher()
    private val studio = "env-studio-mac"
    private val handoff = ChatTarget.Thread(ThreadRef(studio, "t-handoff"))
    private val store = ViewModelStore()

    @Before fun setUp() = Dispatchers.setMain(dispatcher)

    @After fun tearDown() {
        store.clear()
        Dispatchers.resetMain()
    }

    private class FakeSpeech(private val failure: Exception? = null) : SpeechEngine {
        var handler: ((SpeechEvent) -> Unit)? = null
        var stopped = false

        override suspend fun start(language: String, onEvent: (SpeechEvent) -> Unit) {
            failure?.let { throw it }
            handler = onEvent
        }

        override fun stop() {
            stopped = true
        }
    }

    private fun TestScope.chat(target: ChatTarget = handoff, speech: SpeechEngine = FakeSpeech()): Pair<ChatViewModel, FixtureEngine> {
        val engine = FixtureEngine(FixtureScenario.Default, aideEnabled = true, scope = this)
        engine.latencyMs = 0
        engine.streamDelayMs = 0
        val model = AppModel(engine)
        val vm = ViewModelProvider.create(store, viewModelFactory { initializer { ChatViewModel(model, target, speech = { speech }) } })[ChatViewModel::class]
        return vm to engine
    }

    private fun photo(id: String, size: Int = 3) = OutgoingImage(id, "photo-1-$id.jpg", ByteArray(size) { 1 }, byteArrayOf(7))

    private fun ready(image: OutgoingImage): suspend (Int) -> OutgoingImage = { image }

    @Test fun pickedPhotosWaitAboveTheComposerAndCanBeRemoved() = runTest(dispatcher) {
        val (vm, _) = chat()
        advanceUntilIdle()
        val gate = CompletableDeferred<Unit>()
        val indexes = mutableListOf<Int>()
        vm.addPhotos(
            listOf(
                { index -> indexes += index; photo("a") },
                { index -> indexes += index; gate.await(); photo("b") },
            ),
        )
        runCurrent()
        // The second is still being prepared: Send waits for it.
        assertEquals(listOf("a"), vm.ui.value.photos.map { it.id })
        assertEquals(1, vm.ui.value.preparingPhotos)
        assertFalse(vm.ui.value.canSend)
        gate.complete(Unit)
        advanceUntilIdle()
        assertEquals(listOf("a", "b"), vm.ui.value.photos.map { it.id })
        assertEquals(listOf(1, 2), indexes)
        assertTrue(vm.ui.value.canSend, "Photos alone can be sent")
        vm.removePhoto("a")
        advanceUntilIdle()
        assertEquals(listOf("b"), vm.ui.value.photos.map { it.id })
    }

    @Test fun aPhotoThatCannotBeReadSaysSo() = runTest(dispatcher) {
        val (vm, _) = chat()
        advanceUntilIdle()
        vm.addPhotos(listOf({ _ -> throw PhotoAttachmentException(PhotoAttachmentException.UNREADABLE) }), failed = 0)
        advanceUntilIdle()
        assertEquals("This photo could not be read. Try another one.", vm.ui.value.notice)
        assertTrue(vm.ui.value.photos.isEmpty())
        assertEquals(0, vm.ui.value.preparingPhotos)
        vm.addPhotos(emptyList(), failed = 2)
        advanceUntilIdle()
        assertEquals("2 photos could not be loaded. Try again.", vm.ui.value.notice)
    }

    @Test fun sendingPhotosShowsThemOnTheMessageAndClearsTheStrip() = runTest(dispatcher) {
        val (vm, _) = chat()
        advanceUntilIdle()
        vm.addPhotos(listOf(ready(photo("a"))))
        vm.setDraft("Look at this")
        advanceUntilIdle()
        vm.send()
        advanceUntilIdle()
        assertTrue(vm.ui.value.photos.isEmpty())
        assertEquals("", vm.ui.value.draft)
        val sent = vm.ui.value.chat.rows.mapNotNull { it.kind as? Kind.User }.first { it.text == "Look at this" }
        assertEquals(listOf("photo-1-a.jpg"), sent.attachments.map { it.name })
        assertTrue(sent.attachments.single().preview!!.contentEquals(byteArrayOf(7)))
        assertTrue(sent.state == UserMessageState.Sent || sent.state == UserMessageState.Queued)
    }

    /** The view model reports the last field edit its draft includes; a send keeps it, so the field still takes the clear. */
    @Test fun theDraftCarriesTheLastFieldEdit() = runTest(dispatcher) {
        val (vm, _) = chat()
        advanceUntilIdle()
        vm.addPhotos(listOf(ready(photo("a"))))
        vm.setDraft("typed fast", 5)
        advanceUntilIdle()
        assertEquals(5L, vm.ui.value.draftEdit)
        vm.send()
        advanceUntilIdle()
        assertEquals("", vm.ui.value.draft)
        assertEquals(5L, vm.ui.value.draftEdit)
        val sync = FieldDraftSync(5)
        assertEquals("", sync.reconcile("typed fast", vm.ui.value.draft, vm.ui.value.draftEdit))
    }

    /** A dictation write collected before newer typing must not erase it (round 3 review). */
    @Test fun aLateDraftNeverErasesNewerTyping() {
        val sync = FieldDraftSync(1)
        // Dictation wrote "review the build" when the view model had seen edit 1.
        val late = "review the build" to 1L
        // Meanwhile the person typed "!" and then "?".
        val bang = sync.nextEdit()
        val question = sync.nextEdit()
        assertNull(sync.reconcile("review!?", late.first, late.second))
        // The echo of the first edit is stale too; the echo of the last one matches the field.
        assertNull(sync.reconcile("review!?", "review!", bang))
        assertNull(sync.reconcile("review!?", "review!?", question))
        // A later dictation write that includes the latest edit is shown.
        assertEquals("review!? ship it", sync.reconcile("review!?", "review!? ship it", question))
        // The same draft again changes nothing.
        assertNull(sync.reconcile("review!? ship it", "review!? ship it", question))
    }

    @Test fun aFailedSendPutsThePhotosAndTextBack() = runTest(dispatcher) {
        val (vm, _) = chat()
        advanceUntilIdle()
        val big = photo("big", size = PhotoLimits.MAXIMUM_BYTES)
        vm.addPhotos(listOf(ready(big), ready(photo("b2", size = PhotoLimits.MAXIMUM_BYTES)), ready(photo("b3", size = PhotoLimits.MAXIMUM_BYTES))))
        vm.setDraft("all three")
        advanceUntilIdle()
        vm.send()
        advanceUntilIdle()
        assertEquals(PhotoLimits.TOO_LARGE_TOGETHER, vm.ui.value.notice)
        assertEquals(listOf("big", "b2", "b3"), vm.ui.value.photos.map { it.id })
        assertEquals("all three", vm.ui.value.draft)
        vm.removePhoto("b3")
        vm.removePhoto("b2")
        advanceUntilIdle()
        vm.send()
        advanceUntilIdle()
        assertTrue(vm.ui.value.photos.isEmpty())
        assertNull(vm.ui.value.error)
    }

    @Test fun dictatedWordsLandInTheDraftAndSendingStopsTheMic() = runTest(dispatcher) {
        val speech = FakeSpeech()
        val (vm, _) = chat(speech = speech)
        advanceUntilIdle()
        vm.setDraft("Status:")
        vm.toggleDictation(cursor = null)
        runCurrent()
        assertEquals(SpeechDictation.Phase.Listening, vm.ui.value.dictation)
        assertTrue(vm.ui.value.isDictating)
        speech.handler!!(SpeechEvent.Partial("all green"))
        runCurrent()
        assertEquals("Status: all green", vm.ui.value.draft)
        vm.send()
        runCurrent()
        assertTrue(speech.stopped)
        assertFalse(vm.ui.value.isDictating)
        // A result that arrives after the send never brings words back.
        speech.handler!!(SpeechEvent.Partial("all green again"))
        advanceUntilIdle()
        assertEquals("", vm.ui.value.draft)
        assertTrue(vm.ui.value.chat.rows.any { (it.kind as? Kind.User)?.text == "Status: all green" })
    }

    @Test fun dictationGoesInAtTheCursor() = runTest(dispatcher) {
        val speech = FakeSpeech()
        val (vm, _) = chat(speech = speech)
        advanceUntilIdle()
        vm.setDraft("Fix later")
        vm.toggleDictation(cursor = 3)
        runCurrent()
        speech.handler!!(SpeechEvent.Final("the build"))
        runCurrent()
        assertEquals("Fix the build later", vm.ui.value.draft)
        vm.toggleDictation(cursor = 3)
        runCurrent()
        assertFalse(vm.ui.value.isDictating)
    }

    @Test fun aRefusedMicrophoneShowsTheDeniedStateWithSettings() = runTest(dispatcher) {
        val (vm, _) = chat()
        advanceUntilIdle()
        vm.dictationDenied()
        advanceUntilIdle()
        assertEquals(DictationError.MicrophoneDenied.message, vm.ui.value.notice)
        assertTrue(vm.ui.value.microphoneDenied)
        assertTrue(vm.ui.value.noticeDismissable)
        vm.dismissError()
        advanceUntilIdle()
        assertNull(vm.ui.value.notice)
        assertFalse(vm.ui.value.microphoneDenied)
    }

    @Test fun aRecognizerThatRefusesAtStartSaysWhy() = runTest(dispatcher) {
        val (vm, _) = chat(speech = FakeSpeech(failure = DictationError.MicrophoneDenied))
        advanceUntilIdle()
        vm.toggleDictation(null)
        advanceUntilIdle()
        assertTrue(vm.ui.value.microphoneDenied)
        assertFalse(vm.ui.value.isDictating)
    }

    @Test fun aPhoneWithoutARecognizerSaysDictationIsUnavailable() = runTest(dispatcher) {
        val (vm, _) = chat(speech = FakeSpeech(failure = DictationError.Unavailable))
        advanceUntilIdle()
        vm.toggleDictation(null)
        advanceUntilIdle()
        assertEquals("Dictation is not available on this phone.", vm.ui.value.notice)
        assertFalse(vm.ui.value.microphoneDenied)
    }

    @Test fun photoSizesFollowTheIphoneLadder() {
        assertEquals(listOf(2048 to 82, 2048 to 60, 1600 to 60, 1024 to 50), PhotoSizing.attempts)
        assertEquals(2048 to 1536, PhotoSizing.fit(4000, 3000, 2048))
        assertEquals(1536 to 2048, PhotoSizing.fit(3000, 4000, 2048))
        assertEquals(640 to 480, PhotoSizing.fit(640, 480, 2048), "Never enlarged")
        assertEquals(1, PhotoSizing.sampleSize(4000, 3000, 2048))
        assertEquals(4, PhotoSizing.sampleSize(12000, 3000, 2048))
        assertTrue(PhotoSizing.swapsSides(6))
        assertFalse(PhotoSizing.swapsSides(3))
        assertEquals("photo-1700000000-2-0a1b2c3d.jpg", PhotoSizing.name(1_700_000_000, 2, "0a1b2c3d4e5f"))
    }
}
