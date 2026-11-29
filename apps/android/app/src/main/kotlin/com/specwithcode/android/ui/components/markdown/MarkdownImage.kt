package com.specwithcode.android.ui.components.markdown

import androidx.compose.foundation.background
import androidx.compose.foundation.clickable
import androidx.compose.foundation.gestures.detectTransformGestures
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.navigationBarsPadding
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.statusBarsPadding
import androidx.compose.foundation.layout.widthIn
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.filled.Close
import androidx.compose.material3.CircularProgressIndicator
import androidx.compose.material3.Icon
import androidx.compose.material3.IconButton
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableFloatStateOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.runtime.staticCompositionLocalOf
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.graphics.graphicsLayer
import androidx.compose.ui.input.pointer.pointerInput
import androidx.compose.ui.layout.ContentScale
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.unit.dp
import androidx.compose.ui.window.Dialog
import androidx.compose.ui.window.DialogProperties
import coil3.compose.SubcomposeAsyncImage
import com.specwithcode.android.ui.theme.Weave
import com.specwithcode.android.ui.theme.WeaveRadius
import com.specwithcode.android.ui.theme.WeaveSpacing

/**
 * How a chat loads pictures on its machine. The screen that knows the conversation provides it
 * through [LocalMarkdownImageLoader]; without one, a host picture reads as unavailable.
 *
 * @param connection Changes with the connection, so a picture that failed loads after a reconnect.
 * @param url A URL the machine signs for a picture by absolute path; `thumbnail` asks for a downscaled copy.
 */
class MarkdownImageLoader(
    val connection: String,
    val url: suspend (path: String, thumbnail: Boolean) -> String?,
)

val LocalMarkdownImageLoader = staticCompositionLocalOf<MarkdownImageLoader?> { null }

/**
 * One picture in a reply. A web picture loads directly; a host picture loads through a URL its
 * machine signs. A tap opens it full screen, inside the app. [isFallback] is for a picture the
 * reply only named: smaller, a thumbnail, and nothing at all when the machine cannot serve it.
 */
@Composable
fun MarkdownImageView(alt: String, source: MarkdownImageSource, modifier: Modifier = Modifier, isFallback: Boolean = false) {
    val loader = LocalMarkdownImageLoader.current
    val colors = Weave.colors
    var url by remember(source, loader?.connection) { mutableStateOf((source as? MarkdownImageSource.Web)?.url) }
    var failed by remember(source, loader?.connection) { mutableStateOf(false) }
    var expanded by remember { mutableStateOf(false) }
    LaunchedEffect(source, loader?.connection) {
        if (source is MarkdownImageSource.Host) {
            if (loader == null) {
                failed = true
                return@LaunchedEffect
            }
            val signed = runCatching { loader.url(source.path, isFallback) }.getOrNull()
            url = signed
            failed = signed == null
        }
    }
    if (failed && isFallback) return
    val maxHeight = if (isFallback) 220.dp else 420.dp
    val placeholderHeight = if (isFallback) 140.dp else 180.dp
    val shape = RoundedCornerShape(WeaveRadius.md)
    val label = if (alt.isEmpty()) "Image" else "Image, $alt"
    Column(modifier, verticalArrangement = Arrangement.spacedBy(WeaveSpacing.s1)) {
        val current = url
        when {
            failed -> Text(
                "Image unavailable",
                style = MaterialTheme.typography.bodyMedium,
                color = colors.muted,
                modifier = Modifier
                    .fillMaxWidth()
                    .clip(shape)
                    .background(colors.sunken)
                    .padding(WeaveSpacing.s3)
                    .semantics { contentDescription = "$label, unavailable" }
                    .testTag("markdown.image.unavailable"),
            )
            current == null -> Placeholder(placeholderHeight)
            else -> SubcomposeAsyncImage(
                model = current,
                contentDescription = label,
                contentScale = ContentScale.Fit,
                alignment = Alignment.CenterStart,
                loading = { Placeholder(placeholderHeight) },
                error = {
                    LaunchedEffect(Unit) { failed = true }
                    Placeholder(placeholderHeight, spinner = false)
                },
                modifier = Modifier
                    .widthIn(max = 520.dp)
                    .fillMaxWidth()
                    .heightIn(max = maxHeight)
                    .clip(shape)
                    .clickable(role = Role.Image, onClickLabel = "Open the image") { expanded = true }
                    .testTag(if (isFallback) "markdown.mediaFallback" else "markdown.image"),
            )
        }
        if (alt.isNotEmpty() && !isFallback) {
            Text(alt, style = MaterialTheme.typography.bodySmall, color = colors.muted)
        }
    }
    val current = url
    if (expanded && current != null) ImageFullScreen(current, label) { expanded = false }
}

@Composable
private fun Placeholder(height: androidx.compose.ui.unit.Dp, spinner: Boolean = true) {
    Box(
        Modifier.widthIn(max = 520.dp).fillMaxWidth().height(height).clip(RoundedCornerShape(WeaveRadius.md)).background(Weave.colors.sunken),
        contentAlignment = Alignment.Center,
    ) {
        if (spinner) CircularProgressIndicator(Modifier.size(24.dp), strokeWidth = 2.dp)
    }
}

/** The picture on its own: pinch to zoom up to 8x and drag to pan. */
@Composable
private fun ImageFullScreen(url: String, label: String, onClose: () -> Unit) {
    val colors = Weave.colors
    var scale by remember { mutableFloatStateOf(1f) }
    var offset by remember { mutableStateOf(Offset.Zero) }
    Dialog(onDismissRequest = onClose, properties = DialogProperties(usePlatformDefaultWidth = false, decorFitsSystemWindows = false)) {
        Column(Modifier.fillMaxSize().background(colors.canvas).statusBarsPadding().navigationBarsPadding()) {
            Row(Modifier.fillMaxWidth().padding(start = WeaveSpacing.s4, end = WeaveSpacing.s2), verticalAlignment = Alignment.CenterVertically) {
                Text("Image", style = MaterialTheme.typography.titleMedium, color = colors.ink)
                Spacer(Modifier.weight(1f))
                IconButton(onClick = onClose, modifier = Modifier.testTag("image.close")) {
                    Icon(Icons.Filled.Close, contentDescription = "Close", tint = colors.ink)
                }
            }
            Box(
                Modifier
                    .fillMaxSize()
                    .pointerInput(Unit) {
                        detectTransformGestures { _, pan, zoom, _ ->
                            scale = (scale * zoom).coerceIn(1f, 8f)
                            offset = if (scale == 1f) Offset.Zero else offset + pan
                        }
                    },
                contentAlignment = Alignment.Center,
            ) {
                SubcomposeAsyncImage(
                    model = url,
                    contentDescription = label,
                    contentScale = ContentScale.Fit,
                    modifier = Modifier
                        .fillMaxSize()
                        .graphicsLayer(scaleX = scale, scaleY = scale, translationX = offset.x, translationY = offset.y)
                        .testTag("image.fullscreen"),
                )
            }
        }
    }
}
