package com.specwithcode.android.ui.components.markdown

import android.annotation.SuppressLint
import android.content.Context
import android.graphics.Color
import android.os.Looper
import android.view.View
import android.webkit.RenderProcessGoneDetail
import android.webkit.WebResourceRequest
import android.webkit.WebResourceResponse
import android.webkit.WebSettings
import android.webkit.WebView
import android.webkit.WebViewClient
import kotlinx.coroutines.CompletableDeferred
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.CoroutineStart
import kotlinx.coroutines.Deferred
import kotlinx.coroutines.SupervisorJob
import kotlinx.coroutines.async
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.delay
import kotlinx.coroutines.sync.Mutex
import kotlinx.coroutines.sync.withLock
import kotlinx.coroutines.withContext
import kotlinx.coroutines.withTimeoutOrNull
import java.io.ByteArrayInputStream

/**
 * Lays Mermaid diagrams out one at a time in one shared off-screen WebView and keeps the
 * results, so a transcript that recomposes rows never lays one out twice. Ported from the
 * iPhone's `MermaidRenderer`.
 *
 * The page runs JavaScript (Mermaid needs it) but loads nothing: network loads are blocked, every
 * request is answered empty, file and content access are off, the page has a `default-src 'none'`
 * policy and no JavaScript interface is exposed, so the page cannot message the app. A diagram
 * whose page dies gets one more try on a fresh page; a second loss or a timeout fails without
 * being kept, so it draws when shown again.
 */
class MermaidRenderer private constructor(private val context: Context) {
    private data class Key(val source: String, val dark: Boolean)

    /** How one try at a layout ended. */
    private sealed interface Attempt {
        data class Done(val outcome: MermaidOutcome) : Attempt
        data object Lost : Attempt
        data object TimedOut : Attempt
    }

    private val cache = object : LinkedHashMap<Key, MermaidOutcome>(16, 0.75f, true) {
        override fun removeEldestEntry(eldest: MutableMap.MutableEntry<Key, MermaidOutcome>?) = size > CACHE_LIMIT
    }
    private val queue = Mutex()
    private val scope = CoroutineScope(SupervisorJob() + Dispatchers.Main.immediate)
    private val inflight = mutableMapOf<Key, Deferred<MermaidOutcome>>()
    private var webView: WebView? = null
    private var loaded = false
    private var lost: CompletableDeferred<Unit>? = null
    private var library: String? = null
    private var counter = 0

    /** A finished result, without waiting. Main thread. */
    fun cached(source: String, dark: Boolean): MermaidOutcome? = cache[Key(source, dark)]

    /**
     * The diagram for [source]. The layout belongs to the renderer, not the caller: a row that
     * scrolls away stops waiting, but the page finishes (or times out) and the result is
     * collected and kept, so nothing is left behind in the page and the next caller gets it.
     */
    suspend fun render(source: String, dark: Boolean): MermaidOutcome = withContext(Dispatchers.Main.immediate) {
        val key = Key(source, dark)
        cache[key]?.let { return@withContext it }
        // Lazy, so the job is in the map before it can run (and finish) inline.
        val running = inflight[key] ?: scope.async(start = CoroutineStart.LAZY) {
            try {
                queue.withLock {
                    cache[key] ?: perform(key).let { (outcome, keep) ->
                        if (keep) cache[key] = outcome
                        outcome
                    }
                }
            } finally {
                inflight.remove(key)
            }
        }.also {
            inflight[key] = it
            it.start()
        }
        running.await()
    }

    /** The outcome and whether it may be kept (a diagram or Mermaid's own error). */
    private suspend fun perform(key: Key): Pair<MermaidOutcome, Boolean> {
        if (key.source.length > MermaidConfig.MAX_SOURCE) return MermaidOutcome.Failure("This diagram is too long to draw here.") to true
        repeat(2) { round ->
            val page = ensureLoaded()
            if (page == null) {
                if (round == 0) return@repeat
                return MermaidOutcome.Failure("The diagram renderer couldn't start.") to false
            }
            when (val attempt = evaluate(key, page)) {
                is Attempt.Done -> return attempt.outcome to true
                Attempt.TimedOut -> {
                    recycle()
                    return MermaidOutcome.Failure("The diagram took too long to draw.") to false
                }
                Attempt.Lost -> {
                    recycle()
                    if (round == 1) return MermaidOutcome.Failure("The diagram renderer stopped.") to false
                }
            }
        }
        return MermaidOutcome.Failure("The diagram renderer stopped.") to false
    }

    /** One layout. Ends with the page's answer, with the page's death, or after [RENDER_TIMEOUT_MS]. */
    private suspend fun evaluate(key: Key, page: WebView): Attempt {
        counter += 1
        val id = counter
        val gone = lost ?: return Attempt.Lost
        page.evaluateJavascript(MermaidConfig.startCall(id, key.source, key.dark), null)
        val result = withTimeoutOrNull(RENDER_TIMEOUT_MS) {
            while (true) {
                if (gone.isCompleted) return@withTimeoutOrNull Attempt.Lost
                val raw = CompletableDeferred<String?>()
                page.evaluateJavascript(MermaidConfig.collectCall(id)) { raw.complete(it) }
                val value = withTimeoutOrNull(POLL_ANSWER_MS) { raw.await() }
                if (gone.isCompleted) return@withTimeoutOrNull Attempt.Lost
                MermaidConfig.parseCollected(value)?.let { return@withTimeoutOrNull Attempt.Done(it) }
                delay(POLL_INTERVAL_MS)
            }
            @Suppress("UNREACHABLE_CODE")
            null
        }
        return result ?: Attempt.TimedOut
    }

    private suspend fun ensureLoaded(): WebView? {
        webView?.takeIf { loaded }?.let { return it }
        val source = library ?: withContext(Dispatchers.IO) {
            runCatching { context.assets.open(MermaidConfig.LIBRARY_ASSET).bufferedReader().use { it.readText() } }.getOrNull()
        }?.also { library = it } ?: return null
        val finished = CompletableDeferred<Boolean>()
        val gone = CompletableDeferred<Unit>()
        val page = start(finished, gone)
        val ok = withTimeoutOrNull(LOAD_TIMEOUT_MS) { finished.await() } == true
        if (!ok || gone.isCompleted) {
            recycle()
            return null
        }
        // The library and the bootstrap go in after the blank page has loaded. A page that died
        // or never answered gives way, so the queue moves on.
        val ready = CompletableDeferred<String?>()
        page.evaluateJavascript("$source\n;${MermaidConfig.bootstrap}\n;typeof mermaid === 'object' && typeof window.__swcStart === 'function'") {
            ready.complete(it)
        }
        val answer = withTimeoutOrNull(LOAD_TIMEOUT_MS) { ready.await() }
        if (answer != "true" || gone.isCompleted) {
            recycle()
            return null
        }
        loaded = true
        return page
    }

    @SuppressLint("SetJavaScriptEnabled")
    private fun start(finished: CompletableDeferred<Boolean>, gone: CompletableDeferred<Unit>): WebView {
        check(Looper.myLooper() == Looper.getMainLooper())
        val view = WebView(context)
        view.settings.apply {
            javaScriptEnabled = true
            lockDown()
        }
        view.setBackgroundColor(Color.TRANSPARENT)
        view.webViewClient = object : WebViewClient() {
            override fun shouldOverrideUrlLoading(view: WebView, request: WebResourceRequest): Boolean = true

            override fun shouldInterceptRequest(view: WebView, request: WebResourceRequest): WebResourceResponse? = blockAllButPage(request)

            override fun onPageFinished(view: WebView, url: String?) {
                if (!finished.isCompleted) finished.complete(true)
            }

            override fun onRenderProcessGone(view: WebView, detail: RenderProcessGoneDetail?): Boolean {
                if (view === webView) {
                    gone.complete(Unit)
                    if (!finished.isCompleted) finished.complete(false)
                    // The diagram that was drawing tries again on a new page.
                    webView = null
                    loaded = false
                }
                view.destroy()
                return true
            }
        }
        // A real size: Mermaid measures text, and a zero-size page lays out nothing.
        val width = View.MeasureSpec.makeMeasureSpec(RENDER_WIDTH, View.MeasureSpec.EXACTLY)
        val height = View.MeasureSpec.makeMeasureSpec(RENDER_HEIGHT, View.MeasureSpec.EXACTLY)
        view.measure(width, height)
        view.layout(0, 0, RENDER_WIDTH, RENDER_HEIGHT)
        webView = view
        lost = gone
        loaded = false
        view.loadDataWithBaseURL(null, MermaidConfig.RENDERER_PAGE, "text/html", "utf-8", null)
        return view
    }

    /** Drops the page; the next diagram loads a new one. */
    private fun recycle() {
        webView?.let { page ->
            page.stopLoading()
            page.destroy()
        }
        webView = null
        loaded = false
        lost?.complete(Unit)
        lost = null
    }

    companion object {
        private const val CACHE_LIMIT = 80
        const val RENDER_TIMEOUT_MS = 12_000L
        const val LOAD_TIMEOUT_MS = 10_000L
        private const val POLL_INTERVAL_MS = 40L
        private const val POLL_ANSWER_MS = 2_000L
        private const val RENDER_WIDTH = 1024
        private const val RENDER_HEIGHT = 768

        @Volatile private var instance: MermaidRenderer? = null

        fun get(context: Context): MermaidRenderer =
            instance ?: synchronized(this) { instance ?: MermaidRenderer(context.applicationContext).also { instance = it } }

        /** Settings every Mermaid web view shares: no files, no network, no windows, no storage. */
        internal fun WebSettings.lockDown() {
            allowFileAccess = false
            allowContentAccess = false
            blockNetworkLoads = true
            blockNetworkImage = true
            domStorageEnabled = false
            javaScriptCanOpenWindowsAutomatically = false
            setSupportMultipleWindows(false)
            setGeolocationEnabled(false)
            safeBrowsingEnabled = false
            mediaPlaybackRequiresUserGesture = true
            cacheMode = WebSettings.LOAD_NO_CACHE
        }

        /**
         * Lets the page the app loaded itself through (an inline `data:` or `about:blank` main
         * frame) and answers every other request with nothing.
         */
        internal fun blockAllButPage(request: WebResourceRequest): WebResourceResponse? {
            val url = request.url?.toString().orEmpty()
            val ownPage = request.isForMainFrame && (url.startsWith("data:text/html") || url == "about:blank")
            return if (ownPage) null else emptyResponse()
        }

        /** The answer to every request a Mermaid page makes: nothing. */
        internal fun emptyResponse(): WebResourceResponse =
            WebResourceResponse("text/plain", "utf-8", 403, "Blocked", emptyMap(), ByteArrayInputStream(ByteArray(0)))
    }
}
