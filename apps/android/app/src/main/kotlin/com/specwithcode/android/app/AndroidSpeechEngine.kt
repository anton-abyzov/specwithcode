package com.specwithcode.android.app

import android.Manifest
import android.annotation.SuppressLint
import android.content.Context
import android.content.Intent
import android.content.pm.PackageManager
import android.os.Build
import android.os.Bundle
import android.os.Handler
import android.os.Looper
import android.os.SystemClock
import android.speech.RecognitionListener
import android.speech.RecognizerIntent
import android.speech.SpeechRecognizer
import androidx.core.content.ContextCompat
import com.specwithcode.android.ui.chat.DictationError
import com.specwithcode.android.ui.chat.SpeechEngine
import com.specwithcode.android.ui.chat.SpeechEvent
import java.util.Locale

/**
 * Android's recognizer fed from the microphone. Recognition stays on the phone when it offers an
 * on-device recognizer (Android 12 and newer), so no audio leaves it; otherwise the system
 * recognizer runs with offline preferred.
 *
 * The recognizer ends after each utterance or a stretch of silence; the mic keeps listening into
 * a new one until [stop], as on the iPhone. Everything here runs on the main thread, which
 * [SpeechRecognizer] requires.
 */
class AndroidSpeechEngine(private val context: Context) : SpeechEngine {
    private val main = Handler(Looper.getMainLooper())
    private var recognizer: SpeechRecognizer? = null
    private var onEvent: ((SpeechEvent) -> Unit)? = null
    private var language = ""
    private var onDevice = false
    private var listening = false

    /** When the current listening began, to tell an instant error from silence. */
    private var startedAt = 0L

    /** Errors in a row that came at once: a recognizer that cannot listen at all, as on a phone without a mic. */
    private var quickFailures = 0

    override suspend fun start(language: String, onEvent: (SpeechEvent) -> Unit) {
        if (ContextCompat.checkSelfPermission(context, Manifest.permission.RECORD_AUDIO) != PackageManager.PERMISSION_GRANTED) {
            throw DictationError.MicrophoneDenied
        }
        onDevice = Build.VERSION.SDK_INT >= Build.VERSION_CODES.S && SpeechRecognizer.isOnDeviceRecognitionAvailable(context)
        if (!onDevice && !SpeechRecognizer.isRecognitionAvailable(context)) throw DictationError.Unavailable
        this.language = language
        this.onEvent = onEvent
        listening = true
        quickFailures = 0
        create()
        listen()
    }

    override fun stop() {
        listening = false
        onEvent = null
        main.removeCallbacksAndMessages(null)
        recognizer?.let {
            it.cancel()
            it.destroy()
        }
        recognizer = null
    }

    private fun create() {
        recognizer?.destroy()
        val created = if (onDevice && Build.VERSION.SDK_INT >= Build.VERSION_CODES.S) {
            SpeechRecognizer.createOnDeviceSpeechRecognizer(context)
        } else {
            SpeechRecognizer.createSpeechRecognizer(context)
        }
        created.setRecognitionListener(listener)
        recognizer = created
    }

    private fun listen() {
        val recognizer = recognizer ?: return
        val intent = Intent(RecognizerIntent.ACTION_RECOGNIZE_SPEECH)
            .putExtra(RecognizerIntent.EXTRA_LANGUAGE_MODEL, RecognizerIntent.LANGUAGE_MODEL_FREE_FORM)
            .putExtra(RecognizerIntent.EXTRA_PARTIAL_RESULTS, true)
            .putExtra(RecognizerIntent.EXTRA_PREFER_OFFLINE, true)
            .putExtra(RecognizerIntent.EXTRA_CALLING_PACKAGE, context.packageName)
        if (language.isNotEmpty()) intent.putExtra(RecognizerIntent.EXTRA_LANGUAGE, language)
        startedAt = SystemClock.elapsedRealtime()
        recognizer.startListening(intent)
    }

    /** Listens again after a pause, unless stopped meanwhile, as a fresh request that repeats nothing. */
    private fun listenAgain(delayMillis: Long) {
        main.postDelayed({
            if (listening) {
                emit(SpeechEvent.NewRequest)
                listen()
            }
        }, delayMillis)
    }

    private fun emit(event: SpeechEvent) {
        onEvent?.invoke(event)
    }

    private fun fail(message: String) {
        val handler = onEvent
        stop()
        handler?.invoke(SpeechEvent.Failed(message))
    }

    private fun languageName(): String {
        val locale = if (language.isEmpty()) Locale.getDefault() else Locale.forLanguageTag(language)
        return locale.displayName.ifEmpty { language }
    }

    private val listener = object : RecognitionListener {
        override fun onReadyForSpeech(params: Bundle?) {}
        override fun onBeginningOfSpeech() {
            quickFailures = 0
        }
        override fun onRmsChanged(rmsdB: Float) {}
        override fun onBufferReceived(buffer: ByteArray?) {}
        override fun onEndOfSpeech() {}
        override fun onEvent(eventType: Int, params: Bundle?) {}

        override fun onPartialResults(partialResults: Bundle?) {
            if (!listening) return
            val text = partialResults.best() ?: return
            emit(SpeechEvent.Partial(text))
        }

        override fun onResults(results: Bundle?) {
            if (!listening) return
            quickFailures = 0
            results.best()?.let { emit(SpeechEvent.Final(it)) }
            listenAgain(0)
        }

        // The Android 11 and 12 error codes are compile-time constants, so older phones simply never send them.
        @SuppressLint("InlinedApi")
        override fun onError(error: Int) {
            if (!listening) return
            val quick = SystemClock.elapsedRealtime() - startedAt < QUICK_MILLIS
            when (error) {
                SpeechRecognizer.ERROR_INSUFFICIENT_PERMISSIONS -> fail(DictationError.MicrophoneDenied.message!!)
                SpeechRecognizer.ERROR_LANGUAGE_NOT_SUPPORTED, SpeechRecognizer.ERROR_LANGUAGE_UNAVAILABLE -> if (onDevice) {
                    // The phone's own recognizer lacks this language: the system one may have it.
                    onDevice = false
                    if (!SpeechRecognizer.isRecognitionAvailable(context)) {
                        fail(DictationError.Language(languageName()).message!!)
                    } else {
                        create()
                        listenAgain(0)
                    }
                } else {
                    fail(DictationError.Language(languageName()).message!!)
                }
                SpeechRecognizer.ERROR_AUDIO -> fail("The microphone could not be used. Try again.")
                SpeechRecognizer.ERROR_NETWORK, SpeechRecognizer.ERROR_NETWORK_TIMEOUT, SpeechRecognizer.ERROR_SERVER,
                SpeechRecognizer.ERROR_SERVER_DISCONNECTED, SpeechRecognizer.ERROR_TOO_MANY_REQUESTS,
                -> fail("Dictation needs a connection on this phone right now. Try again when it's back.")
                // Silence, nothing recognized, a busy or reset recognizer: listen again, unless it
                // keeps failing at once, which would only spin.
                else -> {
                    quickFailures = if (quick) quickFailures + 1 else 0
                    if (quickFailures >= MAX_QUICK_FAILURES) {
                        fail(DictationError.Unavailable.message!!)
                    } else {
                        if (error == SpeechRecognizer.ERROR_CLIENT || error == SpeechRecognizer.ERROR_RECOGNIZER_BUSY) create()
                        listenAgain(if (quick) RETRY_MILLIS * quickFailures else 0)
                    }
                }
            }
        }
    }

    private fun Bundle?.best(): String? =
        this?.getStringArrayList(SpeechRecognizer.RESULTS_RECOGNITION)?.firstOrNull()?.takeIf { it.isNotBlank() }

    private companion object {
        const val QUICK_MILLIS = 1_000L
        const val MAX_QUICK_FAILURES = 5
        const val RETRY_MILLIS = 300L
    }
}
