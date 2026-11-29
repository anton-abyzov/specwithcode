package com.specwithcode.android.ui.chat

import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Job
import kotlinx.coroutines.delay
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.launch
import kotlin.coroutines.cancellation.CancellationException

/**
 * Where dictated words go, as on the desktop and the iPhone: a phrase lands with one space
 * between it and the draft. Positions are UTF-16 offsets, the units of a text field's selection.
 */
object DictationText {
    private const val CLOSERS = ".,;:!?)"

    /** The draft with [phrase] appended, one space apart, none before punctuation. */
    fun insert(phrase: String, draft: String): String {
        val clean = phrase.trim()
        if (clean.isEmpty()) return draft
        val last = draft.lastOrNull() ?: return clean
        if (last.isWhitespace()) return draft + clean
        if (clean.first() in CLOSERS) return draft + clean
        return "$draft $clean"
    }

    /** [prefix], the words being heard, then [suffix], each one space apart. */
    fun compose(prefix: String, heard: String, suffix: String): String {
        val left = insert(heard, prefix)
        val first = suffix.firstOrNull() ?: return left
        val last = left.lastOrNull() ?: return left + suffix
        if (last.isWhitespace() || first.isWhitespace() || first in CLOSERS) return left + suffix
        return "$left $suffix"
    }

    /** The draft split at [cursor]; the end when the cursor is unknown or outside the draft. */
    fun split(draft: String, cursor: Int?): Pair<String, String> {
        if (cursor == null || cursor < 0 || cursor >= draft.length) return draft to ""
        // Never split a surrogate pair.
        val at = if (cursor > 0 && draft[cursor].isLowSurrogate() && draft[cursor - 1].isHighSurrogate()) cursor + 1 else cursor
        return draft.substring(0, at) to draft.substring(at)
    }

    /** Words compared without case or punctuation, as the recognizer revises them. */
    fun words(text: String): List<String> = text.lowercase().split { !isWordCharacter(it) }

    private inline fun String.split(isSeparator: (Char) -> Boolean): List<String> {
        val out = mutableListOf<String>()
        val current = StringBuilder()
        for (c in this) {
            if (isSeparator(c)) {
                if (current.isNotEmpty()) out += current.toString()
                current.clear()
            } else {
                current.append(c)
            }
        }
        if (current.isNotEmpty()) out += current.toString()
        return out
    }

    /**
     * What [text] adds after [heard] when the recognizer repeats words it already reported (case
     * and punctuation aside); null when it does not start with them. By default a phrase of one or
     * two words is never stripped: a new phrase can open with the same "Okay" by chance.
     */
    fun remainder(text: String, heard: String, minimumWords: Int = 3): String? {
        val expected = words(heard)
        if (expected.isEmpty() || expected.size < minimumWords) return null
        var index = 0
        for (word in expected) {
            while (index < text.length && !isWordCharacter(text[index])) index++
            var end = index
            while (end < text.length && isWordCharacter(text[end])) end++
            if (text.substring(index, end).lowercase() != word) return null
            index = end
        }
        // Punctuation after the repeated words closed the settled phrase, which is already in the draft.
        return text.substring(index).dropWhile { it.isWhitespace() || isPunctuation(it) }.trim(' ', '\t')
    }

    /** [text] without its first [count] words and the punctuation after them. */
    fun dropWords(text: String, count: Int): String {
        var index = 0
        repeat(count) {
            while (index < text.length && !isWordCharacter(text[index])) index++
            while (index < text.length && isWordCharacter(text[index])) index++
        }
        return text.substring(index).dropWhile { it.isWhitespace() || isPunctuation(it) }
    }

    private fun isWordCharacter(c: Char): Boolean = c.isLetterOrDigit() || c == '\''

    /** Unicode punctuation (the P categories), as Swift's `isPunctuation`; `$` is a symbol, not punctuation. */
    internal fun isPunctuation(c: Char): Boolean = when (Character.getType(c).toByte()) {
        Character.CONNECTOR_PUNCTUATION, Character.DASH_PUNCTUATION, Character.START_PUNCTUATION,
        Character.END_PUNCTUATION, Character.INITIAL_QUOTE_PUNCTUATION, Character.FINAL_QUOTE_PUNCTUATION,
        Character.OTHER_PUNCTUATION,
        -> true
        else -> false
    }

    /**
     * The recognizer began a new phrase instead of revising the one it was hearing. When in doubt
     * it says restart: writing a phrase twice can be fixed by hand, erasing what was said cannot.
     * A revision keeps the opening word and most of the length, or keeps the closing word.
     */
    fun isRestart(previous: String, next: String): Boolean {
        val before = words(previous)
        val after = words(next)
        if (before.size < 2 || after.isEmpty() || after.size >= before.size) return false
        if (after.last() == before.last()) return false
        return before.first() != after.first() || after.size * 2 <= before.size
    }
}

/** What the recognizer reports: words so far, then the settled phrase. */
sealed interface SpeechEvent {
    data class Partial(val text: String) : SpeechEvent
    data class Final(val text: String) : SpeechEvent
    data class Failed(val message: String) : SpeechEvent

    /**
     * The recognizer began a fresh request, which never repeats what earlier requests heard
     * (Android starts one per utterance). Words still showing as heard stay in the draft.
     */
    data object NewRequest : SpeechEvent
}

/** Turns speech into text. The app uses Android's recognizer; tests use a fake. Called on the main thread. */
interface SpeechEngine {
    /** Starts listening in [language] (a BCP 47 tag, "" for the phone's language). Throws [DictationError] when it cannot. */
    suspend fun start(language: String, onEvent: (SpeechEvent) -> Unit)

    fun stop()
}

/** Builds without a recognizer, and the default for tests that never dictate. */
object UnavailableSpeechEngine : SpeechEngine {
    override suspend fun start(language: String, onEvent: (SpeechEvent) -> Unit) = throw DictationError.Unavailable

    override fun stop() {}
}

/** Why dictation could not start, in words the composer shows. */
sealed class DictationError(message: String) : Exception(message) {
    data object MicrophoneDenied :
        DictationError("The microphone is off for SpecWithCode. Turn it on in Settings > Apps > SpecWithCode > Permissions.")
    data object Unavailable : DictationError("Dictation is not available on this phone.")
    data class Language(val name: String) : DictationError("Dictation in $name is not available on this phone.")
}

/** The draft dictation writes into. */
class DictationDraft(val read: () -> String, val write: (String) -> Unit)

/**
 * The composer's mic, ported from the iPhone's `SpeechDictation`. Words appear in the draft as
 * they are heard and stay there unsent. New words go in at the cursor (the end when it is
 * unknown) and never replace anything already in the draft: not the text typed before, not words
 * said before a pause, not edits made while listening. A forgotten mic turns itself off after
 * [silenceLimitMillis] without new words.
 */
class SpeechDictation(
    private val scope: CoroutineScope,
    private val silenceLimitMillis: Long = 60_000,
    private val makeEngine: () -> SpeechEngine,
) {
    enum class Phase { Idle, Starting, Listening }

    private val _phase = MutableStateFlow(Phase.Idle)
    val phase: StateFlow<Phase> = _phase
    private val _error = MutableStateFlow<String?>(null)
    val error: StateFlow<String?> = _error

    /** The last start failed because the microphone permission is off. */
    var deniedMicrophone: Boolean = false
        private set

    private var engine: SpeechEngine? = null

    /** The draft before and after the words being heard; partial results replace only the phrase between them. */
    private var prefix: String? = null
    private var suffix = ""

    /** The phrase being heard, as written into the draft. */
    private var heard = ""

    /** The recognizer's last partial result, as it sent it. */
    private var lastPartial = ""

    /** What the recognizer had settled when it last finished a phrase. */
    private var settled = ""

    /** Whether the recognizer repeats [settled] at the start of later results; decided by the first result after it. */
    private var repeatsSettled: Boolean? = null

    /** Words at the start of later results that are already in the draft. */
    private var skipWords = 0

    /** Where the words went when the mic last stopped, so dictating in parts continues there. */
    private var resume: Triple<String, Int?, Int>? = null
    private var startCursor: Int? = null

    /** Counts mic sessions; results carry the one they belong to. */
    private var session = 0

    /** The draft as dictation last wrote it; anything else means the person edited it, and the edit wins. */
    private var written: String? = null
    private var silenceTimer: Job? = null

    val isActive: Boolean get() = _phase.value != Phase.Idle

    fun toggle(language: String, draft: DictationDraft, cursor: Int? = null) {
        if (isActive) stop() else start(language, draft, cursor)
    }

    fun start(language: String, draft: DictationDraft, cursor: Int? = null) {
        if (_phase.value != Phase.Idle) return
        _error.value = null
        deniedMicrophone = false
        _phase.value = Phase.Starting
        val current = draft.read()
        var at = cursor
        resume?.let { (text, resumeCursor, caret) -> if (text == current && resumeCursor == cursor) at = caret }
        startCursor = cursor
        val (left, right) = DictationText.split(current, at)
        prefix = left
        suffix = right
        heard = ""
        lastPartial = ""
        settled = ""
        repeatsSettled = null
        skipWords = 0
        written = current
        val engine = makeEngine()
        this.engine = engine
        session += 1
        val mine = session
        scope.launch {
            try {
                engine.start(language) { event ->
                    // A stopped session's last result must not land in the next one.
                    if (session == mine && this@SpeechDictation.engine != null) handle(event, draft)
                }
                if (this@SpeechDictation.engine === engine) {
                    if (_phase.value == Phase.Starting) _phase.value = Phase.Listening
                    restartSilenceTimer()
                }
            } catch (e: CancellationException) {
                throw e
            } catch (e: Exception) {
                if (this@SpeechDictation.engine === engine) {
                    fail(e.message ?: DictationError.Unavailable.message!!)
                    deniedMicrophone = e is DictationError.MicrophoneDenied
                }
            }
        }
    }

    fun stop() {
        val prefix = prefix
        val written = written
        if (prefix != null && written != null) {
            resume = Triple(written, startCursor, DictationText.insert(heard, prefix).length)
        }
        silenceTimer?.cancel()
        silenceTimer = null
        engine?.stop()
        engine = null
        this.prefix = null
        suffix = ""
        heard = ""
        this.written = null
        _phase.value = Phase.Idle
    }

    /** The microphone permission was refused before the recognizer started. */
    fun denied() {
        stop()
        deniedMicrophone = true
        _error.value = DictationError.MicrophoneDenied.message
    }

    fun clearError() {
        _error.value = null
        deniedMicrophone = false
    }

    /** New words push the automatic stop back; a repeated or reformatted result, or a new request with nothing heard, does not. */
    private fun restartSilenceTimer() {
        silenceTimer?.cancel()
        val current = engine ?: return
        silenceTimer = scope.launch {
            delay(silenceLimitMillis)
            if (engine === current) stop()
        }
    }

    private fun handle(event: SpeechEvent, draft: DictationDraft) {
        var prefix = prefix ?: return
        // Typed, pasted or keyboard-dictated while listening: keep the draft as it is now and add
        // later words at its end. The phrase being heard is in it.
        val now = draft.read()
        if (written != null && now != written) {
            prefix = now
            suffix = ""
            heard = ""
            if (lastPartial.isNotEmpty()) skipWords = DictationText.words(lastPartial).size
            lastPartial = ""
        }
        when (event) {
            is SpeechEvent.Partial -> {
                if (_phase.value == Phase.Starting) _phase.value = Phase.Listening
                // The recognizer started over after a pause: what it heard before stays.
                if (DictationText.isRestart(lastPartial, event.text)) {
                    prefix = DictationText.insert(heard, prefix)
                    settled = ""
                    repeatsSettled = null
                    skipWords = 0
                }
                lastPartial = event.text
                heard = newWords(event.text)
            }
            is SpeechEvent.Final -> {
                // The same settled text can arrive twice.
                if (!(lastPartial.isEmpty() && event.text == settled)) {
                    prefix = DictationText.insert(newWords(event.text), prefix)
                    settled = event.text
                    repeatsSettled = null
                    skipWords = 0
                    lastPartial = ""
                    heard = ""
                }
            }
            is SpeechEvent.Failed -> {
                fail(event.message)
                return
            }
            SpeechEvent.NewRequest -> {
                // A boundary, not words: settle what was heard and leave the draft as it is, so a
                // silent retry never touches the text around the cursor.
                this.prefix = DictationText.insert(heard, prefix)
                heard = ""
                lastPartial = ""
                settled = ""
                repeatsSettled = null
                skipWords = 0
                return
            }
        }
        this.prefix = prefix
        val next = DictationText.compose(prefix, heard, suffix)
        written = next
        if (next == now) return
        // Only new words push the stop back; a final that only fixes case or punctuation does not.
        if (DictationText.words(next) != DictationText.words(now)) restartSilenceTimer()
        draft.write(next)
    }

    /** The words of a result that are not in the draft yet. */
    private fun newWords(text: String): String {
        if (skipWords > 0) return DictationText.dropWords(text, skipWords)
        if (settled.isEmpty()) return text
        if (repeatsSettled == null) {
            repeatsSettled = DictationText.remainder(text, settled, minimumWords = 1) != null &&
                DictationText.words(text).size > DictationText.words(settled).size
        }
        if (repeatsSettled != true) return text
        return DictationText.remainder(text, settled, minimumWords = 1)
            ?: DictationText.dropWords(text, DictationText.words(settled).size)
    }

    private fun fail(message: String) {
        stop()
        _error.value = message
    }
}
