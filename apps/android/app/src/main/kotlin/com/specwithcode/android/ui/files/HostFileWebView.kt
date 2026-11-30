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
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableIntStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberUpdatedState
import androidx.compose.runtime.setValue
import androidx.compose.ui.Modifier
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
 * and no permission prompts. It cannot leave itself: a tapped web, mail or phone link opens in the
 * system, anything else does nothing.
 */
@SuppressLint("SetJavaScriptEnabled")
@Composable
fun HostFileWebView(page: HostPage, onFailure: (String) -> Unit, onLoaded: () -> Unit, modifier: Modifier = Modifier) {
    val failure by rememberUpdatedState(onFailure)
    val loaded by rememberUpdatedState(onLoaded)
    // A web view whose page process died cannot be used again: a new one takes its place.
    var generation by remember { mutableIntStateOf(0) }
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
                            if (HostPageRules.opensOutside(url, start, request.hasGesture())) {
                                runCatching {
                                    context.startActivity(
                                        Intent(Intent.ACTION_VIEW, Uri.parse(url))
                                            .addCategory(Intent.CATEGORY_BROWSABLE)
                                            .addFlags(Intent.FLAG_ACTIVITY_NEW_TASK),
                                    )
                                }
                            }
                            return true
                        }

                        // A form post or a script's navigation skips the call above: the main frame
                        // gets nothing but the page itself. The page's own pictures, styles and
                        // scripts load as they do on the iPhone; frames and posts do not.
                        override fun shouldInterceptRequest(view: WebView, request: WebResourceRequest): WebResourceResponse? {
                            val url = request.url?.toString().orEmpty()
                            if (request.isForMainFrame) return if (isPage(url)) null else blocked()
                            return if (HostPageRules.allowsSubresource(request.method, request.requestHeaders)) null else blocked()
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
     * A request the page makes for itself: a GET for a picture, style, script or font. A form post
     * and a frame's document are refused, so opening a page cannot submit anything or embed another site.
     */
    fun allowsSubresource(method: String?, headers: Map<String, String>?): Boolean {
        if (!method.equals("GET", ignoreCase = true)) return false
        val lower = headers.orEmpty().mapKeys { it.key.lowercase() }
        if (lower["sec-fetch-dest"]?.lowercase() in setOf("iframe", "frame", "document", "embed", "object")) return false
        return lower["accept"]?.lowercase()?.startsWith("text/html") != true
    }

    /**
     * A link the reader tapped. Android cannot tell a link tap from a script run by a tap, so only
     * web, mail and phone addresses on another host leave, and only to a browsable app.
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
