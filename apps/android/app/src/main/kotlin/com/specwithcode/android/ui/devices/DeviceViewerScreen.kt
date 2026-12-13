package com.specwithcode.android.ui.devices

import android.annotation.SuppressLint
import android.app.Activity
import android.content.Context
import android.content.ContextWrapper
import android.os.Handler
import android.os.Looper
import android.webkit.ConsoleMessage
import android.webkit.JavascriptInterface
import android.webkit.RenderProcessGoneDetail
import android.webkit.WebResourceError
import android.webkit.WebResourceRequest
import android.webkit.WebSettings
import android.webkit.WebChromeClient
import android.webkit.WebView
import android.webkit.WebViewClient
import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.WindowInsets
import androidx.compose.foundation.layout.WindowInsetsSides
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.only
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.safeDrawing
import androidx.compose.foundation.layout.windowInsetsPadding
import androidx.compose.foundation.text.selection.SelectionContainer
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.automirrored.filled.ArrowBack
import androidx.compose.material.icons.filled.Close
import androidx.compose.material.icons.filled.Home
import androidx.compose.material.icons.filled.KeyboardArrowDown
import androidx.compose.material.icons.filled.KeyboardArrowUp
import androidx.compose.material.icons.automirrored.filled.List
import androidx.compose.material.icons.filled.MoreVert
import androidx.compose.material.icons.filled.Refresh
import androidx.compose.material3.CircularProgressIndicator
import androidx.compose.material3.DropdownMenu
import androidx.compose.material3.DropdownMenuItem
import androidx.compose.material3.HorizontalDivider
import androidx.compose.material3.Icon
import androidx.compose.material3.IconButton
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.OutlinedButton
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.DisposableEffect
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.key
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberUpdatedState
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.Brush
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.platform.LocalView
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.viewinterop.AndroidView
import androidx.core.view.WindowCompat
import androidx.core.view.WindowInsetsCompat
import androidx.core.view.WindowInsetsControllerCompat
import androidx.lifecycle.Lifecycle
import androidx.lifecycle.LifecycleEventObserver
import androidx.lifecycle.compose.LocalLifecycleOwner
import com.specwithcode.android.ui.chat.readable
import com.specwithcode.android.ui.theme.Weave
import com.specwithcode.android.ui.theme.WeaveSpacing
import com.specwithcode.android.ui.theme.WeaveTheme
import com.specwithcode.sync.AppEngine
import com.specwithcode.sync.AppState
import com.specwithcode.sync.AppearancePreference
import com.specwithcode.sync.DeviceSupport
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.delay

/**
 * A simulator or emulator on a machine, streamed full screen. Touches on the stream reach the
 * device; the bar on top closes the viewer and presses hardware buttons. Port of the iPhone's
 * `DeviceViewerScreen`. [key] is the device's `DeviceSessionSummary.id`, so the viewer follows the
 * device across state updates.
 */
@Composable
fun DeviceViewerScreen(machineId: String, key: String, state: AppState, engine: AppEngine, onClose: () -> Unit) {
    val context = LocalContext.current
    val page = remember { PageRef() }
    val viewer = remember { DeviceViewerState { script -> page.view?.evaluateJavascript(script, null) } }
    val script = remember { DeviceStreamAssets.script(context) }

    val liveSession = state.devices[machineId]?.sessions?.firstOrNull { it.id == key }
    var lastSession by remember { mutableStateOf(liveSession) }
    LaunchedEffect(liveSession) { if (liveSession != null) lastSession = liveSession }
    val session = liveSession ?: lastSession
    val deviceClosed = lastSession != null && liveSession == null && state.devices[machineId]?.support == DeviceSupport.Available
    val closedMessage = "This device is no longer open on ${state.machine(machineId)?.displayName ?: "the computer"}."
    val current by rememberUpdatedState(Triple(session, deviceClosed, closedMessage))

    LaunchedEffect(deviceClosed) { if (deviceClosed) viewer.fail(closedMessage) }

    // The device list may arrive after the viewer opens (a restored app, a reconnect): until the
    // machine has answered, wait for it rather than call the device closed.
    val support = state.devices[machineId]?.support
    val listKnown = support != null && support != DeviceSupport.Loading
    LaunchedEffect(viewer.attempt, session == null, listKnown) {
        viewer.beginAttempt()
        val (target, closed, message) = current
        if (target == null && !listKnown) return@LaunchedEffect
        if (target == null || closed) {
            viewer.accessError = support?.message ?: message
            return@LaunchedEffect
        }
        if (script == null) {
            viewer.accessError = DeviceViewerState.MISSING_MESSAGE
            return@LaunchedEffect
        }
        try {
            viewer.access = engine.deviceHubAccess(machineId, target.hostId)
        } catch (e: CancellationException) {
            throw e
        } catch (e: Exception) {
            viewer.accessError = e.readable()
        }
    }
    LaunchedEffect(viewer.attempt, viewer.started, viewer.access != null, viewer.paused) {
        if (viewer.started || viewer.access == null || viewer.paused) return@LaunchedEffect
        delay(DeviceViewerState.START_TIMEOUT_MS)
        viewer.startTimedOut()
    }
    LaunchedEffect(viewer.status) {
        if (viewer.status != DeviceStreamMessage.Status.Streaming) return@LaunchedEffect
        delay(DeviceViewerState.HIDE_CONTROLS_MS)
        if (viewer.status == DeviceStreamMessage.Status.Streaming) viewer.controlsVisible = false
    }

    // Streams don't survive the background; come back with a fresh ticket.
    val lifecycle = LocalLifecycleOwner.current.lifecycle
    DisposableEffect(lifecycle) {
        val observer = LifecycleEventObserver { _, event ->
            when (event) {
                Lifecycle.Event.ON_STOP -> viewer.background()
                Lifecycle.Event.ON_START -> viewer.foreground()
                else -> Unit
            }
        }
        lifecycle.addObserver(observer)
        onDispose {
            lifecycle.removeObserver(observer)
            viewer.stop()
        }
    }
    ImmersiveWhileShown()

    WeaveTheme(AppearancePreference.Dark) {
        val colors = Weave.colors
        Box(Modifier.fillMaxSize().background(colors.sunken).testTag("device.viewer")) {
            val access = viewer.access
            if (session != null && access != null && script != null && viewer.showsPage) {
                val html = remember(access, session.deviceId, session.isAndroid) {
                    DeviceStreamDocument.html(DeviceStreamDocument.configuration(access, session), script)
                }
                key(viewer.attempt) {
                    DeviceStreamView(
                        html = html,
                        page = page,
                        onMessage = viewer::received,
                        onProcessGone = viewer::processTerminated,
                        modifier = Modifier.fillMaxSize().testTag("device.stream").semantics {
                            contentDescription = if (session.isAndroid) "Android Emulator screen" else "iOS Simulator screen"
                        },
                    )
                }
            }
            if (viewer.status != DeviceStreamMessage.Status.Streaming || access == null) {
                StatusOverlay(viewer.accessError ?: viewer.streamError, onReconnect = viewer::reconnect)
            }
            Column(Modifier.fillMaxWidth()) {
                if (viewer.controlsVisible) {
                    ControlBar(
                        name = session?.name ?: "Device",
                        detail = session?.detail.orEmpty(),
                        isAndroid = session?.isAndroid == true,
                        inputConnected = viewer.inputConnected,
                        onClose = onClose,
                        onCommand = viewer::command,
                        onReconnect = viewer::reconnect,
                        onHide = { viewer.controlsVisible = false },
                    )
                } else {
                    Box(Modifier.fillMaxWidth().windowInsetsPadding(WindowInsets.safeDrawing.only(WindowInsetsSides.Top)), contentAlignment = Alignment.TopCenter) {
                        IconButton(onClick = { viewer.controlsVisible = true }, modifier = Modifier.testTag("device.showControls")) {
                            Icon(Icons.Filled.KeyboardArrowDown, contentDescription = "Show device controls", tint = colors.muted)
                        }
                    }
                }
            }
        }
    }
}

@Composable
private fun ControlBar(
    name: String,
    detail: String,
    isAndroid: Boolean,
    inputConnected: Boolean,
    onClose: () -> Unit,
    onCommand: (DeviceCommand) -> Unit,
    onReconnect: () -> Unit,
    onHide: () -> Unit,
) {
    val colors = Weave.colors
    var menu by remember { mutableStateOf(false) }
    // Keeps the name readable over a light device screen.
    val shade = Brush.verticalGradient(0f to colors.sunken.copy(alpha = 0.75f), 0.8f to colors.sunken.copy(alpha = 0.65f), 1f to Color.Transparent)
    Row(
        Modifier
            .fillMaxWidth()
            .background(shade)
            .windowInsetsPadding(WindowInsets.safeDrawing.only(WindowInsetsSides.Top + WindowInsetsSides.Horizontal))
            .padding(horizontal = WeaveSpacing.s2)
            .padding(top = WeaveSpacing.s1, bottom = WeaveSpacing.s4)
            .testTag("device.controls"),
        verticalAlignment = Alignment.CenterVertically,
        horizontalArrangement = Arrangement.spacedBy(WeaveSpacing.s1),
    ) {
        IconButton(onClick = onClose, modifier = Modifier.testTag("device.close")) {
            Icon(Icons.Filled.Close, contentDescription = "Close", tint = colors.ink)
        }
        Column(Modifier.weight(1f).semantics(mergeDescendants = true) {}) {
            Text(name, style = MaterialTheme.typography.titleMedium, color = colors.ink, maxLines = 1, overflow = TextOverflow.Ellipsis)
            if (detail.isNotEmpty()) {
                Text(detail, style = MaterialTheme.typography.bodySmall, color = colors.ink.copy(alpha = 0.8f), maxLines = 1, overflow = TextOverflow.Ellipsis)
            }
        }
        IconButton(onClick = { onCommand(DeviceCommand.Home) }, enabled = inputConnected, modifier = Modifier.testTag("device.home")) {
            Icon(Icons.Filled.Home, contentDescription = "Home", tint = if (inputConnected) colors.ink else colors.muted)
        }
        Box {
            IconButton(onClick = { menu = true }, modifier = Modifier.testTag("device.more")) {
                Icon(Icons.Filled.MoreVert, contentDescription = "More device controls", tint = colors.ink)
            }
            DropdownMenu(expanded = menu, onDismissRequest = { menu = false }) {
                fun item(label: String, tag: String, enabled: Boolean = true, icon: @Composable (() -> Unit)? = null, action: () -> Unit) = @Composable {
                    DropdownMenuItem(
                        text = { Text(label) }, leadingIcon = icon, enabled = enabled, modifier = Modifier.testTag(tag),
                        onClick = { menu = false; action() },
                    )
                }
                // Android rotates from its own tools; the stream turns only the iOS Simulator.
                if (!isAndroid) item("Rotate", "device.menu.rotate", inputConnected) { onCommand(DeviceCommand.Rotate) }()
                item("App switcher", "device.menu.appSwitcher", inputConnected, { Icon(Icons.AutoMirrored.Filled.List, null) }) { onCommand(DeviceCommand.AppSwitcher) }()
                if (isAndroid) item("Back", "device.menu.back", inputConnected, { Icon(Icons.AutoMirrored.Filled.ArrowBack, null) }) { onCommand(DeviceCommand.Back) }()
                HorizontalDivider()
                item("Reconnect", "device.menu.reconnect", icon = { Icon(Icons.Filled.Refresh, null) }, action = onReconnect)()
                item("Hide controls", "device.menu.hide", icon = { Icon(Icons.Filled.KeyboardArrowUp, null) }, action = onHide)()
            }
        }
    }
}

@Composable
private fun StatusOverlay(message: String?, onReconnect: () -> Unit) {
    val colors = Weave.colors
    Column(
        Modifier.fillMaxSize().background(colors.sunken).padding(horizontal = WeaveSpacing.s8).testTag("device.status"),
        verticalArrangement = Arrangement.spacedBy(WeaveSpacing.s4, Alignment.CenterVertically),
        horizontalAlignment = Alignment.CenterHorizontally,
    ) {
        if (message != null) {
            SelectionContainer {
                Text(message, style = MaterialTheme.typography.bodyMedium, color = colors.muted, textAlign = TextAlign.Center, modifier = Modifier.testTag("device.message"))
            }
            OutlinedButton(onClick = onReconnect, modifier = Modifier.testTag("device.reconnect")) {
                Icon(Icons.Filled.Refresh, contentDescription = null)
                Text("Reconnect", Modifier.padding(start = WeaveSpacing.s2))
            }
        } else {
            CircularProgressIndicator(color = colors.muted)
            Text("Connecting to device…", style = MaterialTheme.typography.bodyMedium, color = colors.muted)
        }
    }
}

/** Hides the status and navigation bars while the viewer is up; a swipe from the edge shows them for a moment. */
@Composable
private fun ImmersiveWhileShown() {
    val view = LocalView.current
    val activity = LocalContext.current.findActivity()
    DisposableEffect(activity) {
        val window = activity?.window ?: return@DisposableEffect onDispose {}
        val controller = WindowCompat.getInsetsController(window, view)
        val behavior = controller.systemBarsBehavior
        controller.systemBarsBehavior = WindowInsetsControllerCompat.BEHAVIOR_SHOW_TRANSIENT_BARS_BY_SWIPE
        controller.hide(WindowInsetsCompat.Type.systemBars())
        onDispose {
            controller.show(WindowInsetsCompat.Type.systemBars())
            controller.systemBarsBehavior = behavior
        }
    }
}

private tailrec fun Context.findActivity(): Activity? = when (this) {
    is Activity -> this
    is ContextWrapper -> baseContext.findActivity()
    else -> null
}

/** The page's WebView, so the viewer's buttons can reach it. */
private class PageRef {
    var view: WebView? = null
}

/** The bundled stream transport, from `scripts/generate-device-stream.mjs`. */
object DeviceStreamAssets {
    @Volatile private var cached: String? = null

    fun script(context: Context): String? = cached ?: runCatching {
        context.assets.open(DeviceStreamDocument.SCRIPT_ASSET).bufferedReader().use { it.readText() }
    }.getOrNull()?.also { cached = it }
}

/** The one call the page can make. Runs on a WebView binder thread. */
private class StreamBridge(private val deliver: (String) -> Unit) {
    @JavascriptInterface
    fun postMessage(body: String?) {
        if (body != null) deliver(body)
    }
}

/** The page that runs the shared stream transport. */
@SuppressLint("SetJavaScriptEnabled", "JavascriptInterface")
@Composable
private fun DeviceStreamView(
    html: String,
    page: PageRef,
    onMessage: (DeviceStreamMessage) -> Unit,
    onProcessGone: () -> Unit,
    modifier: Modifier = Modifier,
) {
    val deliver by rememberUpdatedState(onMessage)
    val gone by rememberUpdatedState(onProcessGone)
    // Set false once this page is released or its process died; late bridge calls are dropped.
    val life = remember { object { @Volatile var alive = true; var crashed = false } }
    AndroidView(
        modifier = modifier,
        factory = { context ->
            WebView(context).apply {
                setBackgroundColor(android.graphics.Color.TRANSPARENT)
                isVerticalScrollBarEnabled = false
                isHorizontalScrollBarEnabled = false
                overScrollMode = WebView.OVER_SCROLL_NEVER
                settings.apply {
                    javaScriptEnabled = true
                    domStorageEnabled = true
                    mediaPlaybackRequiresUserGesture = false
                    // The page is a local document reaching the machine's hub over its own address, as the Expo app's WebView does.
                    mixedContentMode = WebSettings.MIXED_CONTENT_ALWAYS_ALLOW
                    allowFileAccess = false
                    allowContentAccess = false
                    setSupportZoom(false)
                    builtInZoomControls = false
                    setSupportMultipleWindows(false)
                }
                val main = Handler(Looper.getMainLooper())
                addJavascriptInterface(
                    StreamBridge { body ->
                        main.post { if (life.alive) DeviceStreamMessage.parse(body)?.let { deliver(it) } }
                    },
                    DeviceStreamDocument.BRIDGE,
                )
                // Console output, including the browser's own failed-connection lines that quote the
                // ticket in the URL, stays out of logcat.
                webChromeClient = object : WebChromeClient() {
                    override fun onConsoleMessage(message: ConsoleMessage): Boolean = true
                }
                webViewClient = object : WebViewClient() {
                    // Only the document itself loads in the frame; the stream opens its own connections.
                    override fun shouldOverrideUrlLoading(view: WebView, request: WebResourceRequest): Boolean = true

                    override fun onReceivedError(view: WebView, request: WebResourceRequest, error: WebResourceError) {
                        if (request.isForMainFrame && life.alive) {
                            deliver(DeviceStreamMessage.StatusChanged(DeviceStreamMessage.Status.Error, DeviceViewerState.LOAD_FAILED_MESSAGE))
                        }
                    }

                    override fun onRenderProcessGone(view: WebView, detail: RenderProcessGoneDetail): Boolean {
                        // Handled: the app stays up, and this view is dropped for a new one.
                        if (life.alive) {
                            life.alive = false
                            life.crashed = true
                            if (page.view === view) page.view = null
                            gone()
                        }
                        return true
                    }
                }
                page.view = this
                loadDataWithBaseURL(DeviceStreamDocument.BASE_URL, html, "text/html", "utf-8", null)
            }
        },
        onRelease = { view ->
            life.alive = false
            if (page.view === view) page.view = null
            if (!life.crashed) view.evaluateJavascript(DeviceStreamDocument.STOP_SCRIPT, null)
            view.removeJavascriptInterface(DeviceStreamDocument.BRIDGE)
            view.stopLoading()
            view.destroy()
        },
    )
}
