package com.specwithcode.android.ui.chat

import android.content.Intent
import android.graphics.BitmapFactory
import android.util.LruCache
import android.widget.Toast
import androidx.compose.foundation.Image
import androidx.compose.foundation.background
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.filled.Close
import androidx.compose.material3.CircularProgressIndicator
import androidx.compose.material3.Icon
import androidx.compose.material3.IconButton
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.setValue
import androidx.compose.runtime.staticCompositionLocalOf
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.ImageBitmap
import androidx.compose.ui.graphics.asImageBitmap
import androidx.compose.ui.layout.ContentScale
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.unit.dp
import androidx.compose.ui.window.Dialog
import androidx.compose.ui.window.DialogProperties
import androidx.core.net.toUri
import com.specwithcode.android.ui.theme.Weave
import com.specwithcode.android.ui.theme.WeaveRadius
import com.specwithcode.android.ui.theme.WeaveSize
import com.specwithcode.android.ui.theme.WeaveSpacing
import com.specwithcode.sync.PhotoLimits
import com.specwithcode.sync.TranscriptAttachment
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.launch
import kotlinx.coroutines.withContext
import java.io.ByteArrayOutputStream
import java.net.HttpURLConnection
import java.net.URL

/** Where a chat's attachments come from: a URL the machine signs, and whether it is reachable now. */
class AttachmentSource(val url: suspend (TranscriptAttachment) -> String?, val online: Boolean)

internal val LocalAttachmentSource = staticCompositionLocalOf<AttachmentSource?> { null }

/** Lets the rows inside [content] load their attachments from this chat's machine. */
@Composable
fun ProvideAttachmentSource(url: suspend (TranscriptAttachment) -> String?, online: Boolean, content: @Composable () -> Unit) {
    val source = remember(url, online) { AttachmentSource(url, online) }
    CompositionLocalProvider(LocalAttachmentSource provides source, content = content)
}

/** Pictures and files on a user message: the local preview while sending, then the machine's copy. */
@Composable
internal fun MessageAttachments(attachments: List<TranscriptAttachment>) {
    Column(
        Modifier.fillMaxWidth().padding(start = 56.dp, bottom = WeaveSpacing.s1),
        horizontalAlignment = Alignment.End,
        verticalArrangement = Arrangement.spacedBy(WeaveSpacing.s2),
    ) {
        for (attachment in attachments) {
            if (attachment.isImage) MessageImage(attachment) else MessageFile(attachment)
        }
    }
}

/** Fetched picture bytes by attachment id, so scrolling back does not ask the machine again. */
private object AttachmentBytes {
    private val cache = object : LruCache<String, ByteArray>(32 * 1024 * 1024) {
        override fun sizeOf(key: String, value: ByteArray): Int = value.size
    }

    operator fun get(id: String): ByteArray? = cache.get(id)

    operator fun set(id: String, bytes: ByteArray) {
        cache.put(id, bytes)
    }
}

/** Downloads a signed attachment URL; the URL itself is the credential, so no header is sent. */
private suspend fun download(url: String): ByteArray? = withContext(Dispatchers.IO) {
    runCatching {
        val connection = URL(url).openConnection() as HttpURLConnection
        connection.connectTimeout = 15_000
        connection.readTimeout = 30_000
        connection.instanceFollowRedirects = false
        try {
            if (connection.responseCode !in 200..299) return@runCatching null
            connection.inputStream.use { input ->
                val out = ByteArrayOutputStream()
                val buffer = ByteArray(64 * 1024)
                while (true) {
                    val read = input.read(buffer)
                    if (read < 0) break
                    out.write(buffer, 0, read)
                    // A message's picture is at most the send limit; anything bigger is not one.
                    if (out.size() > PhotoLimits.MAXIMUM_BYTES * 2) return@runCatching null
                }
                out.toByteArray()
            }
        } finally {
            connection.disconnect()
        }
    }.getOrNull()
}

/** The thumbnail of [bytes], decoded in full, or null when they are not a picture after all. */
private suspend fun thumbnailOf(bytes: ByteArray): ImageBitmap? = withContext(Dispatchers.Default) { decodeScaled(bytes, THUMBNAIL_PIXELS) }

private const val THUMBNAIL_PIXELS = 660

/** Decodes [bytes] with its long side near [maxPixels], to keep big pictures out of memory. */
internal fun decodeScaled(bytes: ByteArray, maxPixels: Int): ImageBitmap? = runCatching {
    val bounds = BitmapFactory.Options().apply { inJustDecodeBounds = true }
    BitmapFactory.decodeByteArray(bytes, 0, bytes.size, bounds)
    if (bounds.outWidth <= 0 || bounds.outHeight <= 0) return@runCatching null
    var sample = 1
    while (maxOf(bounds.outWidth, bounds.outHeight) / (sample * 2) >= maxPixels) sample *= 2
    BitmapFactory.decodeByteArray(bytes, 0, bytes.size, BitmapFactory.Options().apply { inSampleSize = sample })?.asImageBitmap()
}.getOrNull()

@Composable
private fun MessageImage(attachment: TranscriptAttachment) {
    val source = LocalAttachmentSource.current
    var bytes by remember(attachment.id) { mutableStateOf(attachment.preview ?: AttachmentBytes[attachment.id]) }
    var thumbnail by remember(attachment.id) { mutableStateOf<ImageBitmap?>(null) }
    var failed by remember(attachment.id) { mutableStateOf(false) }
    var enlarged by remember { mutableStateOf(false) }
    val online = source?.online == true
    // Keyed on the connection too, so a picture that failed loads after a reconnect.
    LaunchedEffect(attachment.id, online) {
        if (thumbnail != null) return@LaunchedEffect
        bytes?.let { known -> thumbnailOf(known)?.let { thumbnail = it; failed = false; return@LaunchedEffect } }
        if (source == null) {
            failed = true
            return@LaunchedEffect
        }
        failed = false
        val url = runCatching { source.url(attachment) }.getOrNull()
        val loaded = url?.let { download(it) }
        // Bytes that do not decode in full are a failed load, kept out of the cache so a
        // reconnect fetches them again.
        val picture = loaded?.let { thumbnailOf(it) }
        if (loaded != null && picture != null) {
            AttachmentBytes[attachment.id] = loaded
            bytes = loaded
            thumbnail = picture
        } else {
            failed = true
        }
    }
    Box(
        Modifier
            .size(220.dp, 165.dp)
            .clip(RoundedCornerShape(WeaveRadius.bubble))
            .background(Weave.colors.sunken)
            .clickable(enabled = thumbnail != null) { enlarged = true }
            .semantics { contentDescription = "Photo, ${attachment.name}" }
            .testTag("message.attachment"),
        contentAlignment = Alignment.Center,
    ) {
        val shown = thumbnail
        when {
            shown != null -> Image(shown, contentDescription = null, contentScale = ContentScale.Crop, modifier = Modifier.fillMaxSize())
            failed || !online -> Icon(ComposerIcons.Photo, contentDescription = null, tint = Weave.colors.muted)
            else -> CircularProgressIndicator(Modifier.size(24.dp), strokeWidth = 2.dp)
        }
    }
    if (enlarged) {
        bytes?.let { AttachmentImageViewer(attachment.name, it) { enlarged = false } }
    }
}

/** A message's picture on its own, full screen. */
@Composable
private fun AttachmentImageViewer(name: String, bytes: ByteArray, onClose: () -> Unit) {
    val picture = remember(bytes) { decodeScaled(bytes, 2048) }
    Dialog(onDismissRequest = onClose, properties = DialogProperties(usePlatformDefaultWidth = false)) {
        Box(Modifier.fillMaxSize().background(Color.Black).testTag("message.attachment.viewer")) {
            picture?.let {
                Image(
                    it,
                    contentDescription = "Photo, $name",
                    contentScale = ContentScale.Fit,
                    modifier = Modifier.fillMaxSize(),
                )
            }
            IconButton(
                onClick = onClose,
                modifier = Modifier.align(Alignment.TopEnd).padding(WeaveSpacing.s2).size(WeaveSize.minTap).testTag("message.attachment.close"),
            ) {
                Icon(Icons.Filled.Close, contentDescription = "Close", tint = Color.White)
            }
        }
    }
}

/** A non-image attachment. The machine serves it, and the phone's own viewer opens it. */
@Composable
private fun MessageFile(attachment: TranscriptAttachment) {
    val source = LocalAttachmentSource.current
    val context = LocalContext.current
    val scope = rememberCoroutineScope()
    var opening by remember { mutableStateOf(false) }
    Row(
        Modifier
            .heightIn(min = WeaveSize.minTap)
            .clickable(enabled = !opening) {
                opening = true
                scope.launch {
                    val url = runCatching { source?.url?.invoke(attachment) }.getOrNull()
                    opening = false
                    if (url == null) {
                        Toast.makeText(context, "This file is on a machine that isn't connected.", Toast.LENGTH_LONG).show()
                    } else {
                        runCatching { context.startActivity(Intent(Intent.ACTION_VIEW, url.toUri()).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)) }
                            .onFailure { Toast.makeText(context, "No app on this phone opens this file.", Toast.LENGTH_LONG).show() }
                    }
                }
            }
            .testTag("message.file"),
        verticalAlignment = Alignment.CenterVertically,
        horizontalArrangement = Arrangement.spacedBy(WeaveSpacing.s1),
    ) {
        Icon(ComposerIcons.File, contentDescription = null, tint = Weave.colors.muted, modifier = Modifier.size(18.dp))
        Text(attachment.name.ifEmpty { "File" }, style = MaterialTheme.typography.bodyMedium, color = Weave.colors.muted)
    }
}
