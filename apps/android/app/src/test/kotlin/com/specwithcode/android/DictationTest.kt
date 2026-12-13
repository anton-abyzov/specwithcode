package com.specwithcode.android

import com.specwithcode.android.ui.chat.DictationDraft
import com.specwithcode.android.ui.chat.DictationError
import com.specwithcode.android.ui.chat.DictationText
import com.specwithcode.android.ui.chat.SpeechDictation
import com.specwithcode.android.ui.chat.SpeechEngine
import com.specwithcode.android.ui.chat.SpeechEvent
import kotlinx.coroutines.ExperimentalCoroutinesApi
import kotlinx.coroutines.test.TestScope
import kotlinx.coroutines.test.advanceTimeBy
import kotlinx.coroutines.test.runCurrent
import kotlinx.coroutines.test.runTest
import org.junit.Test
import kotlin.test.assertEquals
import kotlin.test.assertFalse
import kotlin.test.assertNull
import kotlin.test.assertTrue

/** The iPhone's `DictationTests`, case for case, against a fake recognizer. */
@OptIn(ExperimentalCoroutinesApi::class)
class DictationTest {
    private class FakeSpeech(private val failure: Exception? = null) : SpeechEngine {
        var handler: ((SpeechEvent) -> Unit)? = null
        var starts = 0
        var stopped = false
        var language: String? = null

        override suspend fun start(language: String, onEvent: (SpeechEvent) -> Unit) {
            failure?.let { throw it }
            this.language = language
            handler = onEvent
            starts += 1
        }

        fun emit(event: SpeechEvent) = handler?.invoke(event)
        fun partial(text: String) = emit(SpeechEvent.Partial(text))
        fun final(text: String) = emit(SpeechEvent.Final(text))

        override fun stop() {
            stopped = true
        }
    }

    private class Box(var text: String) {
        val draft = DictationDraft({ text }, { text = it })
    }

    private fun TestScope.listening(initial: String, cursor: Int? = null): Triple<FakeSpeech, SpeechDictation, Box> {
        val engine = FakeSpeech()
        val box = Box(initial)
        val dictation = SpeechDictation(backgroundScope) { engine }
        dictation.start("", box.draft, cursor)
        runCurrent()
        assertEquals(1, engine.starts)
        return Triple(engine, dictation, box)
    }

    @Test fun phrasesLandOneSpaceApart() {
        assertEquals("hello there", DictationText.insert("hello there", ""))
        assertEquals("Fix the build next", DictationText.insert("next", "Fix the build"))
        assertEquals("Fix the build next", DictationText.insert("next", "Fix the build "))
        assertEquals("Fix it, then ship", DictationText.insert(", then ship", "Fix it"))
        assertEquals("Keep", DictationText.insert("  ", "Keep"))
    }

    @Test fun partialWordsReplaceThemselvesAndFinalOnesStay() = runTest {
        val (engine, dictation, box) = listening("Status:")
        engine.partial("all")
        engine.partial("all green")
        assertEquals("Status: all green", box.text)
        engine.final("all green.")
        engine.partial("ship")
        assertEquals("Status: all green. ship", box.text)
        assertEquals(SpeechDictation.Phase.Listening, dictation.phase.value)
        dictation.toggle("", box.draft)
        assertEquals(SpeechDictation.Phase.Idle, dictation.phase.value)
        assertTrue(engine.stopped)
        engine.partial("ignored")
        assertEquals("Status: all green. ship", box.text)
    }

    @Test fun aPauseNeverErasesWhatWasSaid() = runTest {
        val (engine, dictation, box) = listening("Notes:")
        engine.partial("I want to")
        engine.partial("I want to fix the build")
        engine.partial("and")
        engine.partial("and then ship it")
        assertEquals("Notes: I want to fix the build and then ship it", box.text)
        engine.partial("Okay")
        assertEquals("Notes: I want to fix the build and then ship it Okay", box.text)
        engine.final("Okay.")
        engine.partial("Okay")
        engine.partial("Okay so next")
        assertEquals("Notes: I want to fix the build and then ship it Okay. Okay so next", box.text)
        engine.partial("Okay so next I want to")
        engine.partial("I think")
        assertEquals("Notes: I want to fix the build and then ship it Okay. Okay so next I want to I think", box.text)
        dictation.stop()
    }

    @Test fun recordedPauseKeepsBothPhrasesWhenTheRecognizerSettlesEachPhrase() = runTest {
        val (engine, dictation, box) = listening("")
        val first = "I want to fix the build"
        for (text in listOf("I", "I want", "I want to", "I want to fix", "I want to fix the", first)) engine.partial(text)
        engine.final(first)
        for (text in listOf("And", "And then", "And then ship")) {
            engine.partial(text)
            assertEquals("$first $text", box.text)
        }
        engine.final("And then ship it")
        assertEquals("$first And then ship it", box.text)
        dictation.stop()
    }

    @Test fun recordedPauseKeepsBothPhrasesWhenTheRecognizerKeepsGoing() = runTest {
        val (engine, dictation, box) = listening("")
        val first = "I want to fix the build"
        for (text in listOf("I", "I want", "I want to", "I want to fix", "I want to fix the", first)) engine.partial(text)
        for (suffix in listOf(" and", " and then", " and then ship")) {
            engine.partial(first + suffix)
            assertEquals(first + suffix, box.text)
        }
        engine.final("$first and then ship it")
        assertEquals("$first and then ship it", box.text)
        dictation.stop()
    }

    @Test fun aSettledPhraseStaysWhenTheNextStartsEmpty() = runTest {
        val (engine, _, box) = listening("")
        engine.partial("Fix the build")
        engine.final("Fix the build.")
        engine.partial("Then")
        engine.partial("Then ship")
        assertEquals("Fix the build. Then ship", box.text)
        engine.final("Then ship.")
        engine.final("Then ship.")
        assertEquals("Fix the build. Then ship.", box.text)
    }

    @Test fun aSettledPhraseIsNotRepeatedWhenTheRecognizerRepeatsIt() = runTest {
        val (engine, _, box) = listening("")
        engine.final("Fix the build.")
        engine.partial("Fix the build. Then")
        engine.partial("Fix the build. Then ship")
        assertEquals("Fix the build. Then ship", box.text)
        engine.final("Fix the build. Then ship.")
        assertEquals("Fix the build. Then ship.", box.text)
    }

    @Test fun wordsGoInAtTheCursor() = runTest {
        val (engine, _, box) = listening("Fix later", cursor = 3)
        engine.partial("the")
        engine.partial("the build")
        assertEquals("Fix the build later", box.text)
        engine.final("the build")
        engine.partial("now")
        assertEquals("Fix the build now later", box.text)
    }

    @Test fun anEditWhileListeningIsKept() = runTest {
        val (engine, _, box) = listening("Hi")
        engine.partial("hello")
        assertEquals("Hi hello", box.text)
        box.text = "Hi hello, typed by hand"
        engine.partial("hello there")
        assertEquals("Hi hello, typed by hand there", box.text)
        box.text = ""
        engine.partial("hello there again")
        assertEquals("again", box.text)
    }

    @Test fun revisionsNeverWriteAPhraseTwice() = runTest {
        val (engine, _, box) = listening("")
        engine.partial("I paid twenty five dollars")
        engine.partial("I paid $25")
        assertEquals("I paid $25", box.text)
        engine.final("I paid $25.")
        engine.partial("I want to fix the bill")
        assertEquals("I paid $25. I want to fix the bill", box.text)
    }

    @Test fun aRevisedWordAfterAnEditIsNotRepeated() = runTest {
        val (engine, dictation, box) = listening("N:")
        engine.partial("I want to fix the bill")
        box.text += " (typed)"
        engine.partial("I want to fix the build please")
        assertEquals("N: I want to fix the bill (typed) please", box.text)
        dictation.stop()
    }

    @Test fun aSecondPartContinuesAfterTheFirst() = runTest {
        val (engine, dictation, box) = listening("Hello world", cursor = 5)
        engine.partial("big")
        assertEquals("Hello big world", box.text)
        dictation.stop()
        // The field's cursor still says 5: the words were written from outside it.
        dictation.toggle("", box.draft, cursor = 5)
        runCurrent()
        assertEquals(2, engine.starts)
        engine.partial("and")
        assertEquals("Hello big and world", box.text)
        dictation.stop()
    }

    /** Android starts a fresh request per utterance; it never repeats what came before. */
    @Test fun aFreshRequestKeepsWordsSaidAgain() = runTest {
        val (engine, _, box) = listening("")
        engine.final("check the build")
        engine.emit(SpeechEvent.NewRequest)
        engine.partial("check the build again")
        assertEquals("check the build check the build again", box.text)
        engine.final("check the build again")
        engine.emit(SpeechEvent.NewRequest)
        engine.final("check the build again")
        assertEquals("check the build check the build again check the build again", box.text)
    }

    @Test fun wordsStillShowingWhenARequestEndsStay() = runTest {
        val (engine, _, box) = listening("")
        engine.partial("keep these words")
        // A recoverable error ended the request before it settled anything.
        engine.emit(SpeechEvent.NewRequest)
        engine.partial("next")
        assertEquals("keep these words next", box.text)
    }

    /** A silent retry is a boundary, not words: the text around a caret inside a word stays put. */
    @Test fun aSilentRetryLeavesTheDraftAlone() = runTest {
        val (engine, dictation, box) = listening("hello", cursor = 2)
        engine.emit(SpeechEvent.NewRequest)
        engine.emit(SpeechEvent.NewRequest)
        assertEquals("hello", box.text)
        engine.partial("big")
        assertEquals("he big llo", box.text)
        dictation.stop()
    }

    @Test fun silentRetriesDoNotKeepTheMicOn() = runTest {
        val engine = FakeSpeech()
        val box = Box("")
        val dictation = SpeechDictation(backgroundScope, silenceLimitMillis = 150) { engine }
        dictation.start("", box.draft)
        runCurrent()
        repeat(4) {
            advanceTimeBy(40)
            engine.emit(SpeechEvent.NewRequest)
        }
        advanceTimeBy(20)
        runCurrent()
        assertEquals(SpeechDictation.Phase.Idle, dictation.phase.value)
        assertTrue(engine.stopped)
    }

    /** A result that adds no words, repeated or settling what shows already, does not keep the mic on. */
    @Test fun repeatedResultsDoNotKeepTheMicOn() = runTest {
        val engine = FakeSpeech()
        val box = Box("")
        val dictation = SpeechDictation(backgroundScope, silenceLimitMillis = 150) { engine }
        dictation.start("", box.draft)
        runCurrent()
        engine.partial("review the build")
        repeat(3) {
            advanceTimeBy(40)
            engine.partial("review the build")
        }
        engine.final("review the build")
        advanceTimeBy(40)
        runCurrent()
        assertEquals(SpeechDictation.Phase.Idle, dictation.phase.value)
        assertEquals("review the build", box.text)
    }

    /** Capitals and punctuation in the final result show, but do not count as new words. */
    @Test fun aReformattedFinalDoesNotKeepTheMicOn() = runTest {
        val engine = FakeSpeech()
        val box = Box("")
        val dictation = SpeechDictation(backgroundScope, silenceLimitMillis = 150) { engine }
        dictation.start("", box.draft)
        runCurrent()
        engine.partial("review the build")
        advanceTimeBy(120)
        engine.final("Review the build.")
        assertEquals("Review the build.", box.text)
        engine.emit(SpeechEvent.NewRequest)
        advanceTimeBy(40)
        runCurrent()
        assertEquals(SpeechDictation.Phase.Idle, dictation.phase.value)
    }

    @Test fun aRestartWithoutTheEndMarkKeepsTheEarlierPhrase() = runTest {
        val (engine, _, box) = listening("")
        engine.partial("I want to fix the build")
        engine.partial("I")
        engine.partial("I think")
        assertEquals("I want to fix the build I think", box.text)
    }

    @Test fun aStoppedSessionsLateResultIsDropped() = runTest {
        val (engine, dictation, box) = listening("")
        val late = engine.handler
        dictation.stop()
        dictation.start("", box.draft)
        runCurrent()
        assertEquals(2, engine.starts)
        late?.invoke(SpeechEvent.Final("stale words"))
        assertEquals("", box.text)
        dictation.stop()
    }

    @Test fun theCursorSplitsTheDraft() {
        val text = "one two three"
        assertEquals("one two" to " three", DictationText.split(text, 7))
        assertEquals(text to "", DictationText.split(text, 99))
        assertEquals(text to "", DictationText.split(text, null))
        assertEquals("one two three", DictationText.compose("one", "two", "three"))
        assertEquals("one two, three", DictationText.compose("one", "two", ", three"))
        // A cursor inside an emoji's surrogate pair moves past it.
        assertEquals("a😀" to "b", DictationText.split("a😀b", 2))
    }

    @Test fun aRevisionIsNotARestart() {
        assertFalse(DictationText.isRestart("for the record", "4 the record"))
        assertFalse(DictationText.isRestart("I want", "I want to"))
        assertFalse(DictationText.isRestart("hey", "hay"))
        assertFalse(DictationText.isRestart("I want to fix the build", "I want to fix that"))
        assertFalse(DictationText.isRestart("I paid twenty five dollars", "I paid $25"))
        assertFalse(DictationText.isRestart("Their is a cat", "There's a cat"))
        assertTrue(DictationText.isRestart("fix the build", "then"))
        assertTrue(DictationText.isRestart("I want to fix it", "I think"))
        assertTrue(DictationText.isRestart("I want to fix the build", "I"))
        assertTrue(DictationText.isRestart("I want to fix the build", "And then ship"))
        assertEquals("Please", DictationText.dropWords("I want to fix the build. Please", 6))
        assertEquals("Then", DictationText.remainder("Fix the build. Then", "fix the build"))
        assertNull(DictationText.remainder("Fix it", "fix the build"))
        assertNull(DictationText.remainder("Okay so next", "Okay."))
        assertFalse(DictationText.isPunctuation('$'))
        assertTrue(DictationText.isPunctuation('.'))
    }

    @Test fun aForgottenMicStopsAfterSilence() = runTest {
        val engine = FakeSpeech()
        val box = Box("")
        val dictation = SpeechDictation(backgroundScope, silenceLimitMillis = 150) { engine }
        dictation.start("", box.draft)
        runCurrent()
        engine.partial("still talking")
        assertEquals(SpeechDictation.Phase.Listening, dictation.phase.value)
        advanceTimeBy(100)
        engine.partial("still talking more")
        advanceTimeBy(100)
        runCurrent()
        // New words pushed the stop back.
        assertEquals(SpeechDictation.Phase.Listening, dictation.phase.value)
        advanceTimeBy(100)
        runCurrent()
        assertEquals(SpeechDictation.Phase.Idle, dictation.phase.value)
        assertTrue(engine.stopped)
        assertEquals("still talking more", box.text)
    }

    @Test fun aRefusalShowsWhyAndStops() = runTest {
        val engine = FakeSpeech(failure = DictationError.MicrophoneDenied)
        val dictation = SpeechDictation(backgroundScope) { engine }
        dictation.start("", Box("").draft)
        runCurrent()
        assertTrue(dictation.error.value!!.contains("microphone is off"))
        assertTrue(dictation.deniedMicrophone)
        assertEquals(SpeechDictation.Phase.Idle, dictation.phase.value)
        dictation.clearError()
        assertNull(dictation.error.value)
        assertFalse(dictation.deniedMicrophone)
    }

    @Test fun aRecognizerFailureMidwayKeepsTheWordsAndSaysWhy() = runTest {
        val (engine, dictation, box) = listening("")
        engine.partial("keep these")
        engine.emit(SpeechEvent.Failed("The recognizer stopped."))
        assertEquals("keep these", box.text)
        assertEquals("The recognizer stopped.", dictation.error.value)
        assertEquals(SpeechDictation.Phase.Idle, dictation.phase.value)
    }

    @Test fun aRefusedPermissionShowsTheDeniedState() = runTest {
        val dictation = SpeechDictation(backgroundScope) { FakeSpeech() }
        dictation.denied()
        assertEquals(DictationError.MicrophoneDenied.message, dictation.error.value)
        assertTrue(dictation.deniedMicrophone)
    }
}
