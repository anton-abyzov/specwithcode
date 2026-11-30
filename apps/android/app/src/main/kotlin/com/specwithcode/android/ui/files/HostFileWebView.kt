package com.specwithcode.android.ui.files

import android.annotation.SuppressLint
import android.content.Intent
import android.graphics.Color
import android.net.Uri
import android.view.ViewGroup
import android.webkit.CookieManager
import android.webkit.RenderProcessGoneDetail
import android.webkit.WebResourceError
import android.webkit.WebResourceRequest
import android.webkit.WebResourceResponse
import android.webkit.WebSettings
import android.webkit.WebView
import android.webkit.WebViewClient
import androidx.compose.material3.AlertDialog
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableIntStateOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberUpdatedState
import androidx.compose.runtime.setValue
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.viewinterop.AndroidView
import java.io.ByteArrayInputStream

/** What a page view shows: a page by its signed URL, or a sample page's own HTML. */
sealed interface HostPage {
    data class Remote(val url: String) : HostPage
    data class Inline(val html: String) : HostPage
}

/**
 * An HTML page from the conversation's machine, the iPhone's `HostFileWebView`. The page runs its
 * own scripts but has no bridge to the app, no file or content access, no storage, no new windows
 * and no permission prompts. It loads nothing from other hosts and cannot leave itself: a tapped
 * web, mail or phone link asks before it opens in the system, anything else does nothing.
 */
@SuppressLint("SetJavaScriptEnabled")
@Composable
fun HostFileWebView(page: HostPage, onFailure: (String) -> Unit, onLoaded: () -> Unit, modifier: Modifier = Modifier) {
    val failure by rememberUpdatedState(onFailure)
    val loaded by rememberUpdatedState(onLoaded)
    // A web view whose page process died cannot be used again: a new one takes its place.
    var generation by remember { mutableIntStateOf(0) }
    // A link the reader tapped, waiting for them to confirm it may leave the app.
    var outside by remember(page) { mutableStateOf<String?>(null) }
    outside?.let { url ->
        val context = LocalContext.current
        AlertDialog(
            onDismissRequest = { outside = null },
            title = { Text("Open this link?") },
            text = { Text(url, maxLines = 4, overflow = TextOverflow.Ellipsis) },
            confirmButton = {
                TextButton(
                    onClick = {
                        outside = null
                        runCatching {
                            context.startActivity(
                                Intent(Intent.ACTION_VIEW, Uri.parse(url))
                                    .addCategory(Intent.CATEGORY_BROWSABLE)
                                    .addFlags(Intent.FLAG_ACTIVITY_NEW_TASK),
                            )
                        }
                    },
                    modifier = Modifier.testTag("hostFile.page.openOutside"),
                ) { Text("Open") }
            },
            dismissButton = { TextButton(onClick = { outside = null }) { Text("Cancel") } },
        )
    }
    androidx.compose.runtime.key(page, generation) {
        AndroidView(
            modifier = modifier,
            factory = { context ->
                WebView(context).apply {
                    layoutParams = ViewGroup.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.MATCH_PARENT)
                    settings.lockDownPage()
                    setBackgroundColor(Color.TRANSPARENT)
                    CookieManager.getInstance().setAcceptThirdPartyCookies(this, false)
                    val start = when (page) {
                        is HostPage.Remote -> page.url
                        // `loadDataWithBaseURL(null, …)` gives the page an opaque origin at about:blank.
                        is HostPage.Inline -> "about:blank"
                    }
                    // The page itself: its URL, or for a sample page the data the app loaded.
                    fun isPage(url: String) = HostPageRules.sameDocument(url, start) || (page is HostPage.Inline && url.startsWith("data:text/html"))
                    webViewClient = object : WebViewClient() {
                        override fun shouldOverrideUrlLoading(view: WebView, request: WebResourceRequest): Boolean {
                            // A frame inside the page never navigates on its own.
                            if (!request.isForMainFrame) return true
                            val url = request.url?.toString().orEmpty()
                            if (isPage(url)) return false
                            // Android cannot tell a link tap from a script run by a tap, so the
                            // reader confirms before anything leaves the app.
                            if (HostPageRules.opensOutside(url, start, request.hasGesture())) outside = url
                            return true
                        }

                        // A form post or a script's navigation skips the call above: the main frame
                        // gets nothing but a GET of the page itself. Everything else the page asks
                        // for comes from its own host, so opening it contacts no one else.
                        override fun shouldInterceptRequest(view: WebView, request: WebResourceRequest): WebResourceResponse? {
                            val url = request.url?.toString().orEmpty()
                            if (request.isForMainFrame) {
                                return if (isPage(url) && request.method.equals("GET", ignoreCase = true)) null else blocked()
                            }
                            return if (HostPageRules.allowsSubresource(url, start, request.method, request.requestHeaders)) null else blocked()
                        }

                        override fun onReceivedHttpError(view: WebView, request: WebResourceRequest, response: WebResourceResponse) {
                            if (request.isForMainFrame && response.statusCode >= 400) failure(HostFileError.Missing.message.orEmpty())
                        }

                        override fun onReceivedError(view: WebView, request: WebResourceRequest, error: WebResourceError) {
                            if (request.isForMainFrame && isPage(request.url?.toString().orEmpty())) {
                                failure("This file couldn't be opened: ${error.description}")
                            }
                        }

                        override fun onPageFinished(view: WebView, url: String?) {
                            loaded()
                        }

                        override fun onRenderProcessGone(view: WebView, detail: RenderProcessGoneDetail?): Boolean {
                            generation += 1
                            return true
                        }
                    }
                    when (page) {
                        is HostPage.Remote -> loadUrl(page.url)
                        is HostPage.Inline -> loadDataWithBaseURL(null, page.html, "text/html", "utf-8", null)
                    }
                }
            },
            onRelease = { view ->
                view.stopLoading()
                view.destroy()
            },
        )
    }
}

private fun WebSettings.lockDownPage() {
    javaScriptEnabled = true
    allowFileAccess = false
    allowContentAccess = false
    domStorageEnabled = false
    @Suppress("DEPRECATION")
    databaseEnabled = false
    javaScriptCanOpenWindowsAutomatically = false
    setSupportMultipleWindows(false)
    setGeolocationEnabled(false)
    safeBrowsingEnabled = true
    mixedContentMode = WebSettings.MIXED_CONTENT_NEVER_ALLOW
    mediaPlaybackRequiresUserGesture = true
    cacheMode = WebSettings.LOAD_NO_CACHE
    setSupportZoom(true)
    builtInZoomControls = true
    displayZoomControls = false
    useWideViewPort = true
    loadWithOverviewMode = true
}

private fun blocked(): WebResourceResponse =
    WebResourceResponse("text/plain", "utf-8", 403, "Blocked", emptyMap(), ByteArrayInputStream(ByteArray(0)))

/** Where a page may go, kept apart from the view so it can be tested. */
object HostPageRules {
    private val outside = setOf("http", "https", "mailto", "tel")

    /** The file itself, or a jump to an anchor within it. */
    fun sameDocument(url: String, start: String): Boolean = url.substringBefore('#') == start.substringBefore('#')

    /**
     * A request the page makes for itself: a GET from the page's own host (scheme, host and port),
     * or inline `data:` and `blob:` content. Other hosts, form posts and frame documents are
     * refused, so opening a page cannot contact another site, submit anything or embed a page.
     * A sample page, loaded as data, may load nothing from the network.
     */
    fun allowsSubresource(url: String, start: String, method: String?, headers: Map<String, String>?): Boolean {
        if (!method.equals("GET", ignoreCase = true)) return false
        val lower = headers.orEmpty().mapKeys { it.key.lowercase() }
        if (lower["sec-fetch-dest"]?.lowercase() in setOf("iframe", "frame", "document", "embed", "object")) return false
        if (lower["accept"]?.lowercase()?.startsWith("text/html") == true) return false
        val scheme = url.substringBefore(':', "").lowercase()
        if (scheme == "data" || scheme == "blob") return true
        return sameOrigin(url, start)
    }

    /** Same scheme, host and port; `about:` and `data:` pages have no origin to share. */
    fun sameOrigin(url: String, start: String): Boolean {
        val a = runCatching { java.net.URI(url) }.getOrNull() ?: return false
        val b = runCatching { java.net.URI(start) }.getOrNull() ?: return false
        val scheme = a.scheme?.lowercase() ?: return false
        if (scheme !in setOf("http", "https") || !scheme.equals(b.scheme, ignoreCase = true)) return false
        val host = a.host ?: return false
        if (!host.equals(b.host, ignoreCase = true)) return false
        fun port(uri: java.net.URI) = if (uri.port >= 0) uri.port else if (uri.scheme.equals("https", true)) 443 else 80
        return port(a) == port(b)
    }

    /**
     * A link the reader may open outside: only after a tap, only web, mail and phone addresses on
     * another host, only to a browsable app, and only once the reader confirms.
     */
    fun opensOutside(url: String, start: String, gesture: Boolean): Boolean {
        if (!gesture) return false
        val target = runCatching { java.net.URI(url) }.getOrNull() ?: return false
        val scheme = target.scheme?.lowercase() ?: return false
        if (scheme !in outside) return false
        val startHost = runCatching { java.net.URI(start).host }.getOrNull()
        return target.host == null || !target.host.equals(startHost, ignoreCase = true)
    }
}
