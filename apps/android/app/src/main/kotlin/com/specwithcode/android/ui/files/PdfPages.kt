package com.specwithcode.android.ui.files

import android.graphics.Bitmap
import android.graphics.pdf.PdfRenderer
import android.os.ParcelFileDescriptor
import androidx.compose.foundation.Image
import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.BoxWithConstraints
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.aspectRatio
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.asImageBitmap
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.semantics
import com.specwithcode.android.ui.theme.Weave
import com.specwithcode.android.ui.theme.WeaveRadius
import com.specwithcode.android.ui.theme.WeaveSpacing
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.ExperimentalCoroutinesApi
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.NonCancellable
import kotlinx.coroutines.sync.Mutex
import kotlinx.coroutines.sync.withLock
import kotlinx.coroutines.withContext
import java.io.File

/**
 * An open PDF. [PdfRenderer] allows one open page at a time and is not thread-safe, so every use
 * goes through [lock] on one thread.
 */
class PdfDocument private constructor(private val descriptor: ParcelFileDescriptor, private val renderer: PdfRenderer) {
    val pageCount: Int get() = renderer.pageCount
    private val lock = Mutex()
    @Volatile private var closed = false

    /** Page sizes in points, read once. */
    val pageSizes: List<Pair<Int, Int>> = (0 until renderer.pageCount).map { index ->
        renderer.openPage(index).use { it.width to it.height }
    }

    /** One page drawn [width] pixels wide on white, or null once the document is closed. */
    suspend fun render(index: Int, width: Int): Bitmap? = lock.withLock {
        withContext(pdfThread) {
            if (closed) return@withContext null
            renderer.openPage(index).use { page ->
                val w = width.coerceIn(1, 2_400)
                val h = (w.toLong() * page.height / maxOf(1, page.width)).toInt().coerceIn(1, 4_800)
                val bitmap = Bitmap.createBitmap(w, h, Bitmap.Config.ARGB_8888)
                bitmap.eraseColor(android.graphics.Color.WHITE)
                page.render(bitmap, null, null, PdfRenderer.Page.RENDER_MODE_FOR_DISPLAY)
                bitmap
            }
        }
    }

    suspend fun close() = lock.withLock {
        withContext(pdfThread + NonCancellable) { release() }
    }

    /** Closes the renderer and its file once; callers hold the lock or own the only reference. */
    @Synchronized
    private fun release() {
        if (closed) return
        closed = true
        runCatching { renderer.close() }
        runCatching { descriptor.close() }
    }

    companion object {
        @OptIn(ExperimentalCoroutinesApi::class)
        private val pdfThread = Dispatchers.IO.limitedParallelism(1)

        /**
         * Opens [file]; throws when it is not a PDF the platform can read. Opening never stops
         * halfway, and a caller cancelled meanwhile gets a cancellation with the document closed,
         * so nothing it opened is lost on the way back.
         */
        suspend fun open(file: File): PdfDocument {
            var opened: PdfDocument? = null
            try {
                withContext(pdfThread + NonCancellable) { opened = create(file) }
            } catch (cancelled: CancellationException) {
                opened?.release()
                throw cancelled
            }
            return checkNotNull(opened)
        }

        private fun create(file: File): PdfDocument {
            val descriptor = ParcelFileDescriptor.open(file, ParcelFileDescriptor.MODE_READ_ONLY)
            var renderer: PdfRenderer? = null
            try {
                renderer = PdfRenderer(descriptor)
                return PdfDocument(descriptor, renderer)
            } catch (error: Exception) {
                // A renderer that opened but could not read its pages is closed with its file.
                runCatching { renderer?.close() }
                runCatching { descriptor.close() }
                throw HostFileError("This PDF couldn't be read.")
            }
        }
    }
}

/** A PDF page by page, each as wide as the screen, on the viewer's canvas. */
@Composable
fun PdfPages(document: PdfDocument, contentPadding: PaddingValues, modifier: Modifier = Modifier) {
    BoxWithConstraints(modifier.background(Weave.colors.sunken)) {
        val widthPx = with(LocalDensity.current) { (maxWidth - WeaveSpacing.s4 * 2).roundToPx() }
        LazyColumn(
            Modifier.fillMaxSize().testTag("hostFile.pdf"),
            contentPadding = contentPadding,
            verticalArrangement = Arrangement.spacedBy(WeaveSpacing.s3),
            horizontalAlignment = Alignment.CenterHorizontally,
        ) {
            items(document.pageCount) { index ->
                val (w, h) = document.pageSizes[index]
                var bitmap by remember(index, widthPx) { mutableStateOf<Bitmap?>(null) }
                LaunchedEffect(index, widthPx) { bitmap = document.render(index, widthPx) }
                Box(
                    Modifier
                        .fillMaxWidth()
                        .aspectRatio(w.toFloat() / maxOf(1, h))
                        .clip(RoundedCornerShape(WeaveRadius.xs))
                        .background(androidx.compose.ui.graphics.Color.White)
                        .semantics { contentDescription = "Page ${index + 1} of ${document.pageCount}" }
                        .testTag("hostFile.pdf.page"),
                ) {
                    bitmap?.let { Image(it.asImageBitmap(), contentDescription = null, modifier = Modifier.fillMaxSize()) }
                }
            }
            if (document.pageCount == 0) {
                item { Text("This PDF has no pages.", style = MaterialTheme.typography.bodyMedium, color = Weave.colors.muted) }
            }
        }
    }
}
