package com.specwithcode.android.ui.components.markdown

import android.content.ClipData
import android.content.ClipboardManager
import android.content.Context
import android.graphics.Color
import android.view.ViewGroup
import android.webkit.RenderProcessGoneDetail
import android.webkit.WebResourceRequest
import android.webkit.WebResourceResponse
import android.webkit.WebView
import android.webkit.WebViewClient
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
import androidx.compose.foundation.horizontalScroll
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.BoxWithConstraints
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.statusBarsPadding
import androidx.compose.foundation.layout.navigationBarsPadding
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.text.selection.SelectionContainer
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.CircularProgressIndicator
import androidx.compose.material3.HorizontalDivider
import androidx.compose.material3.Icon
import androidx.compose.material3.IconButton
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.filled.Close
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableIntStateOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.unit.dp
import androidx.compose.ui.viewinterop.AndroidView
import androidx.compose.ui.window.Dialog
import androidx.compose.ui.window.DialogProperties
import com.specwithcode.android.ui.components.markdown.MermaidRenderer.Companion.blockAllButPage
import com.specwithcode.android.ui.components.markdown.MermaidRenderer.Companion.lockDown
import com.specwithcode.android.ui.theme.Weave
import com.specwithcode.android.ui.theme.WeaveCodeStyle
import com.specwithcode.android.ui.theme.WeaveRadius
import com.specwithcode.android.ui.theme.WeaveSize
import com.specwithcode.android.ui.theme.WeaveSpacing
import kotlinx.coroutines.delay

/**
 * A Mermaid diagram in a reply or a document: drawn to fit the width (down to half size, else at
 * 0.7 with sideways scroll), at most 520 dp tall. Tap for a full-screen view that zooms; the source
 * and a copy button are one tap away. A diagram Mermaid cannot draw shows its error and source.
 * Reusable outside the chat: give it the fence's source.
 */
@Composable
fun MermaidDiagramView(source: String, modifier: Modifier = Modifier) {
    val context = LocalContext.current
    val colors = Weave.colors
    val dark = colors.isDark
    val renderer = remember(context) { MermaidRenderer.get(context) }
    var outcome by remember(source, dark) { mutableStateOf(renderer.cached(source, dark)) }
    var showsSource by remember { mutableStateOf(false) }
    var expanded by remember { mutableStateOf(false) }
    var copied by remember { mutableStateOf(false) }
    LaunchedEffect(source, dark) {
        if (outcome == null) outcome = renderer.render(source, dark)
    }
    LaunchedEffect(copied) {
        if (copied) {
            delay(2_000)
            copied = false
        }
    }
    val current = outcome
    Column(
        modifier
            .fillMaxWidth()
            .clip(RoundedCornerShape(WeaveRadius.md))
            .background(colors.panel)
            .border(WeaveSize.hairline, colors.line, RoundedCornerShape(WeaveRadius.md))
            .testTag("markdown.mermaid"),
    ) {
        Row(Modifier.fillMaxWidth().padding(start = WeaveSpacing.s3), verticalAlignment = Alignment.CenterVertically) {
            Text("Diagram", style = MaterialTheme.typography.labelSmall, color = colors.muted)
            Spacer(Modifier.weight(1f))
            if (current is MermaidOutcome.Diagram) {
                HeaderButton(if (showsSource) "Diagram" else "Source", "mermaid.toggleSource") { showsSource = !showsSource }
                HeaderButton("Open", "mermaid.open") { expanded = true }
            }
            HeaderButton(if (copied) "Copied" else "Copy", "mermaid.copy") {
                copyText(context, "Diagram source", source)
                copied = true
            }
        }
        when {
            current is MermaidOutcome.Diagram && !showsSource -> DiagramPicture(current.diagram) { expanded = true }
            current is MermaidOutcome.Failure -> Column(
                Modifier.padding(start = WeaveSpacing.s3, end = WeaveSpacing.s3, bottom = WeaveSpacing.s3),
                verticalArrangement = Arrangement.spacedBy(WeaveSpacing.s2),
            ) {
                Text(
                    "Couldn't draw this diagram: ${current.message}",
                    style = MaterialTheme.typography.bodySmall,
                    color = colors.warn,
                    modifier = Modifier.testTag("mermaid.error"),
                )
                SourceText(source)
            }
            current is MermaidOutcome.Diagram -> Box(Modifier.padding(start = WeaveSpacing.s3, end = WeaveSpacing.s3, bottom = WeaveSpacing.s3)) {
                SourceText(source)
            }
            else -> Box(
                Modifier.fillMaxWidth().heightIn(min = 160.dp).semantics { contentDescription = "Drawing the diagram" },
                contentAlignment = Alignment.Center,
            ) { CircularProgressIndicator(Modifier.size(24.dp), strokeWidth = 2.dp) }
        }
    }
    if (expanded && current is MermaidOutcome.Diagram) {
        MermaidFullScreen(current.diagram, source) { expanded = false }
    }
}

@Composable
private fun HeaderButton(label: String, tag: String, onClick: () -> Unit) {
    TextButton(onClick = onClick, modifier = Modifier.heightIn(min = WeaveSize.minTap).testTag(tag)) {
        Text(label, style = MaterialTheme.typography.labelMedium, color = Weave.colors.muted)
    }
}

@Composable
private fun SourceText(source: String) {
    SelectionContainer {
        Text(
            source,
            style = WeaveCodeStyle,
            color = Weave.colors.ink,
            softWrap = false,
            modifier = Modifier.horizontalScroll(rememberScrollState()).testTag("mermaid.source"),
        )
    }
}

/** The drawing at its scale; a tap opens it full screen. Taps never reach the web view. */
@Composable
private fun DiagramPicture(diagram: MermaidDiagram, onOpen: () -> Unit) {
    BoxWithConstraints(Modifier.fillMaxWidth().padding(bottom = WeaveSpacing.s3)) {
        val available = maxWidth.value - WeaveSpacing.s3.value * 2
        val scale = MermaidConfig.scale(diagram.width, diagram.height, available)
        val width = (diagram.width * scale).dp
        val height = (diagram.height * scale).dp
        val wide = available > 0 && width.value > available + 0.5f
        val picture = Modifier
            .semantics(mergeDescendants = true) { contentDescription = "Diagram. Opens full screen." }
            .clickable(role = Role.Button, onClickLabel = "Open diagram full screen", onClick = onOpen)
            .testTag(if (wide) "markdown.mermaid.wide" else "markdown.mermaid.picture")
        // The tap target sits above the web view, so the web view never sees a touch.
        val drawing = @Composable {
            Box(Modifier.size(width, height)) {
                MermaidSvgView(diagram.svg, zoomable = false, modifier = Modifier.matchParentSize())
                Box(picture.matchParentSize())
            }
        }
        if (wide) {
            Box(Modifier.horizontalScroll(rememberScrollState()).padding(horizontal = WeaveSpacing.s3)) { drawing() }
        } else {
            Box(Modifier.fillMaxWidth(), contentAlignment = Alignment.Center) { drawing() }
        }
    }
}

/** The diagram on its own: pinch to zoom up to 8x and pan, the source a tap away. */
@Composable
private fun MermaidFullScreen(diagram: MermaidDiagram, source: String, onClose: () -> Unit) {
    val context = LocalContext.current
    val colors = Weave.colors
    var showsSource by remember { mutableStateOf(false) }
    Dialog(onDismissRequest = onClose, properties = DialogProperties(usePlatformDefaultWidth = false, decorFitsSystemWindows = false)) {
        Column(Modifier.fillMaxSize().background(colors.canvas).statusBarsPadding().navigationBarsPadding()) {
            Row(Modifier.fillMaxWidth().padding(start = WeaveSpacing.s4, end = WeaveSpacing.s2), verticalAlignment = Alignment.CenterVertically) {
                Text("Diagram", style = MaterialTheme.typography.titleMedium, color = colors.ink)
                Spacer(Modifier.weight(1f))
                HeaderButton(if (showsSource) "Diagram" else "Source", "mermaid.fullscreen.toggleSource") { showsSource = !showsSource }
                HeaderButton("Copy", "mermaid.fullscreen.copy") { copyText(context, "Diagram source", source) }
                IconButton(onClick = onClose, modifier = Modifier.testTag("mermaid.close")) {
                    Icon(Icons.Filled.Close, contentDescription = "Close", tint = colors.ink)
                }
            }
            HorizontalDivider(color = colors.line)
            if (showsSource) {
                SelectionContainer {
                    Text(
                        source,
                        style = WeaveCodeStyle,
                        color = colors.ink,
                        softWrap = false,
                        modifier = Modifier
                            .fillMaxSize()
                            .verticalScroll(rememberScrollState())
                            .horizontalScroll(rememberScrollState())
                            .padding(WeaveSpacing.s4),
                    )
                }
            } else {
                MermaidSvgView(
                    diagram.svg,
                    zoomable = true,
                    modifier = Modifier
                        .fillMaxSize()
                        .padding(WeaveSpacing.s2)
                        .semantics { contentDescription = "Diagram, pinch to zoom" }
                        .testTag("mermaid.fullscreen"),
                )
            }
        }
    }
}

/**
 * Shows one SVG in a web view that runs no JavaScript and loads nothing. A non-zoomable view
 * takes no touches, so taps and scrolls reach the composables around it. Reusable for any SVG
 * that must stay inert.
 */
@Composable
fun MermaidSvgView(svg: String, zoomable: Boolean, modifier: Modifier = Modifier) {
    // A web view whose page process died cannot be used again: a new one takes its place.
    var generation by remember { mutableIntStateOf(0) }
    androidx.compose.runtime.key(generation) {
        AndroidView(
            modifier = modifier,
            factory = { context ->
                WebView(context).apply {
                    layoutParams = ViewGroup.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.MATCH_PARENT)
                    settings.javaScriptEnabled = false
                    settings.lockDown()
                    settings.setSupportZoom(zoomable)
                    settings.builtInZoomControls = zoomable
                    settings.displayZoomControls = false
                    settings.useWideViewPort = zoomable
                    settings.loadWithOverviewMode = zoomable
                    setBackgroundColor(Color.TRANSPARENT)
                    isVerticalScrollBarEnabled = false
                    isHorizontalScrollBarEnabled = false
                    isLongClickable = false
                    setOnLongClickListener { true }
                    if (!zoomable) {
                        isClickable = false
                        isFocusable = false
                        setOnTouchListener { _, _ -> false }
                    }
                    webViewClient = object : WebViewClient() {
                        override fun shouldOverrideUrlLoading(view: WebView, request: WebResourceRequest): Boolean = true

                        override fun shouldInterceptRequest(view: WebView, request: WebResourceRequest): WebResourceResponse? = blockAllButPage(request)

                        override fun onRenderProcessGone(view: WebView, detail: RenderProcessGoneDetail?): Boolean {
                            generation += 1
                            return true
                        }
                    }
                    tag = svg
                    loadDataWithBaseURL(null, MermaidConfig.page(svg, zoomable), "text/html", "utf-8", null)
                }
            },
            update = { view ->
                if (view.tag != svg) {
                    view.tag = svg
                    view.loadDataWithBaseURL(null, MermaidConfig.page(svg, zoomable), "text/html", "utf-8", null)
                }
            },
            onRelease = { view -> view.destroy() },
        )
    }
}

/** Puts [text] on the clipboard under [label]. Android shows its own confirmation. */
fun copyText(context: Context, label: String, text: String) {
    context.getSystemService(ClipboardManager::class.java)?.setPrimaryClip(ClipData.newPlainText(label, text))
}
