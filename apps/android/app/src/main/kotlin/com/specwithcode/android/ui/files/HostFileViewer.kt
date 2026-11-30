package com.specwithcode.android.ui.files

import android.content.Intent
import androidx.compose.foundation.background
import androidx.compose.foundation.horizontalScroll
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.WindowInsets
import androidx.compose.foundation.layout.asPaddingValues
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.navigationBars
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.statusBarsPadding
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.text.selection.SelectionContainer
import androidx.compose.foundation.verticalScroll
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.filled.Close
import androidx.compose.material.icons.filled.MoreVert
import androidx.compose.material.icons.filled.Share
import androidx.compose.material.icons.filled.Warning
import androidx.compose.material3.CircularProgressIndicator
import androidx.compose.material3.DropdownMenu
import androidx.compose.material3.DropdownMenuItem
import androidx.compose.material3.HorizontalDivider
import androidx.compose.material3.Icon
import androidx.compose.material3.IconButton
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.foundation.focusGroup
import androidx.compose.ui.focus.focusProperties
import androidx.compose.runtime.Composable
import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.key
import androidx.compose.runtime.mutableFloatStateOf
import androidx.compose.runtime.mutableIntStateOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberUpdatedState
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clipToBounds
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.graphics.graphicsLayer
import androidx.compose.ui.input.pointer.pointerInput
import androidx.compose.ui.layout.ContentScale
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.semantics.clearAndSetSemantics
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import androidx.compose.ui.window.Dialog
import androidx.compose.ui.window.DialogProperties
import androidx.compose.foundation.gestures.detectTransformGestures
import coil3.compose.SubcomposeAsyncImage
import com.specwithcode.android.ui.components.MarkdownLinks
import com.specwithcode.android.ui.components.markdown.HostFileLink
import com.specwithcode.android.ui.components.markdown.LocalMarkdownImageLoader
import com.specwithcode.android.ui.components.markdown.MarkdownDocumentView
import com.specwithcode.android.ui.components.markdown.MarkdownImageLoader
import com.specwithcode.android.ui.components.markdown.MermaidSvgView
import com.specwithcode.android.ui.components.markdown.copyText
import com.specwithcode.android.ui.theme.Weave
import com.specwithcode.android.ui.theme.WeaveCodeStyle
import com.specwithcode.android.ui.theme.WeaveSpacing
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.awaitCancellation
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.currentCoroutineContext
import kotlinx.coroutines.isActive
import kotlinx.coroutines.launch
import kotlinx.serialization.json.Json
import kotlinx.serialization.json.JsonElement
import java.io.File
import java.util.UUID

/**
 * Where a viewer gets its files.
 *
 * @param url A URL the conversation's machine signs for a path, or null when that machine is not connected.
 * @param fixtureFolder The sample data's folder, the only place a `file:` URL may point; null on live machines.
 * @param cacheFolder Where a PDF is downloaded while it is open.
 */
class HostFileSource(
    val url: suspend (path: String) -> String?,
    val fixtureFolder: File?,
    val cacheFolder: File,
) {
    val fetch = HostFileFetch(fixtureFolder)
}

/**
 * The host file viewer: one full-screen window holding the open files as a stack. A file linked
 * from inside a report opens on top; Close or Back returns to the file below, which keeps its
 * place. A thread link in a report closes the viewer and hands the link to the chat.
 */
@Composable
fun HostFileViewerHost(
    stack: List<String>,
    source: HostFileSource,
    imageLoader: MarkdownImageLoader?,
    onPush: (String) -> Unit,
    onPop: () -> Unit,
    onOpenThread: (url: String, label: String?) -> Unit,
) {
    if (stack.isEmpty()) return
    Dialog(onDismissRequest = onPop, properties = DialogProperties(usePlatformDefaultWidth = false, decorFitsSystemWindows = false)) {
        CompositionLocalProvider(LocalMarkdownImageLoader provides imageLoader) {
            Box(Modifier.fillMaxSize()) {
                stack.forEachIndexed { index, path ->
                    key(index, path) {
                        // Lower files stay composed so they keep their place; only the top one takes touches.
                        HostFileViewer(
                            path = path,
                            source = source,
                            onClose = onPop,
                            onOpenFile = onPush,
                            onOpenThread = onOpenThread,
                            modifier = Modifier
                                .fillMaxSize()
                                .then(
                                    if (index == stack.lastIndex) {
                                        Modifier.pointerInput(Unit) { awaitPointerEventScope { while (true) awaitPointerEvent() } }
                                    } else {
                                        // Hidden from TalkBack and closed to keyboard focus too, so
                                        // nothing underneath can be activated.
                                        Modifier
                                            .clearAndSetSemantics {}
                                            .focusProperties { onEnter = { cancelFocusChange() } }
                                            .focusGroup()
                                    },
                                ),
                        )
                    }
                }
            }
        }
    }
}

/** What a viewer shows for one file. */
sealed interface HostFileState {
    data object Loading : HostFileState
    data class Failed(val message: String) : HostFileState
    data class Page(val page: HostPage) : HostFileState
    data class Svg(val svg: String) : HostFileState
    data class Picture(val url: String) : HostFileState
    data class Pdf(val document: PdfDocument, val file: File) : HostFileState
    data class Markdown(val text: String) : HostFileState
    data class PlainText(val text: String) : HostFileState
    data class Sheet(val table: CsvTable) : HostFileState
    data class Whiteboard(val scene: ExcalidrawScene) : HostFileState
}

/**
 * Shows one file from the conversation's machine, ported from the iPhone's `HostFileViewer`:
 * pages in a locked-down web view, pictures zoomable, PDFs page by page, Markdown as a document,
 * sheets as a table, whiteboards drawn, other text monospaced.
 */
@Composable
fun HostFileViewer(
    path: String,
    source: HostFileSource,
    onClose: () -> Unit,
    onOpenFile: (String) -> Unit,
    /** A thread link, with the label the reader tapped so it can name the thread. */
    onOpenThread: (url: String, label: String?) -> Unit,
    modifier: Modifier = Modifier,
) {
    val colors = Weave.colors
    var attempt by remember { mutableIntStateOf(0) }
    var state by remember(path) { mutableStateOf<HostFileState>(HostFileState.Loading) }
    LaunchedEffect(path, attempt) {
        state = HostFileState.Loading
        val loaded = load(path, source)
        state = loaded
        // A downloaded PDF lives only while it is shown: this effect owns it from the moment it
        // loads, so a viewer closed before it ever draws still closes it.
        if (loaded is HostFileState.Pdf) {
            try {
                awaitCancellation()
            } finally {
                PdfCleanup.close(loaded.document, loaded.file)
            }
        }
    }
    val current = state
    Column(modifier.background(colors.canvas).testTag("hostFile.viewer")) {
        Header(path, onClose)
        HorizontalDivider(color = colors.line)
        val shown = current !is HostFileState.Loading && current !is HostFileState.Failed
        Box(Modifier.weight(1f).fillMaxWidth().then(if (shown) Modifier.testTag("hostFile.content") else Modifier), contentAlignment = Alignment.Center) {
            Content(current, path, onRetry = { attempt += 1 }, onFailure = { state = HostFileState.Failed(it) }, onOpenFile, onOpenThread)
        }
    }
}

@Composable
private fun Header(path: String, onClose: () -> Unit) {
    val colors = Weave.colors
    val context = LocalContext.current
    var menu by remember { mutableStateOf(false) }
    Row(
        Modifier.fillMaxWidth().statusBarsPadding().padding(start = WeaveSpacing.s4, end = WeaveSpacing.s1, top = WeaveSpacing.s1, bottom = WeaveSpacing.s1),
        verticalAlignment = Alignment.CenterVertically,
    ) {
        Column(Modifier.weight(1f), verticalArrangement = Arrangement.spacedBy(2.dp)) {
            Text(
                path.substringAfterLast('/'),
                style = MaterialTheme.typography.titleMedium,
                color = colors.ink,
                maxLines = 1,
                overflow = TextOverflow.MiddleEllipsis,
                modifier = Modifier.testTag("hostFile.name"),
            )
            // The folder, not the name again: the name is the line above.
            Text(
                folderOf(path),
                style = MaterialTheme.typography.labelSmall,
                color = colors.muted,
                maxLines = 1,
                overflow = TextOverflow.StartEllipsis,
                modifier = Modifier.testTag("hostFile.folder"),
            )
        }
        IconButton(
            onClick = {
                val send = Intent(Intent.ACTION_SEND).setType("text/plain").putExtra(Intent.EXTRA_TEXT, path)
                runCatching { context.startActivity(Intent.createChooser(send, null).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)) }
            },
            modifier = Modifier.testTag("hostFile.share"),
        ) { Icon(Icons.Filled.Share, contentDescription = "Share path", tint = colors.ink) }
        Box {
            IconButton(onClick = { menu = true }, modifier = Modifier.testTag("hostFile.more")) {
                Icon(Icons.Filled.MoreVert, contentDescription = "More", tint = colors.ink)
            }
            DropdownMenu(expanded = menu, onDismissRequest = { menu = false }) {
                DropdownMenuItem(
                    text = { Text("Copy path") },
                    onClick = {
                        menu = false
                        copyText(context, "File path", path)
                    },
                    modifier = Modifier.testTag("hostFile.copyPath"),
                )
            }
        }
        IconButton(onClick = onClose, modifier = Modifier.testTag("hostFile.close")) {
            Icon(Icons.Filled.Close, contentDescription = "Close", tint = colors.ink)
        }
    }
}

/** The folder a path is in, or the path itself when it has none. */
fun folderOf(path: String): String {
    val slash = path.lastIndexOf('/')
    return if (slash <= 0) path else path.substring(0, slash)
}

@Composable
private fun Content(
    state: HostFileState,
    path: String,
    onRetry: () -> Unit,
    onFailure: (String) -> Unit,
    onOpenFile: (String) -> Unit,
    onOpenThread: (url: String, label: String?) -> Unit,
) {
    val colors = Weave.colors
    // Scrolling content runs to the bottom edge, its last line clear of the navigation bar.
    val bottom = WindowInsets.navigationBars.asPaddingValues().calculateBottomPadding()
    val name = path.substringAfterLast('/')
    when (state) {
        HostFileState.Loading -> CircularProgressIndicator(
            Modifier.size(28.dp).semantics { contentDescription = "Loading $name" }.testTag("hostFile.loading"),
            strokeWidth = 2.dp,
        )
        is HostFileState.Failed -> Column(
            Modifier.padding(WeaveSpacing.s6).testTag("hostFile.error"),
            horizontalAlignment = Alignment.CenterHorizontally,
            verticalArrangement = Arrangement.spacedBy(WeaveSpacing.s3),
        ) {
            Icon(Icons.Filled.Warning, contentDescription = null, tint = colors.muted, modifier = Modifier.size(32.dp))
            Text(state.message, style = MaterialTheme.typography.bodyMedium, color = colors.muted, textAlign = TextAlign.Center)
            TextButton(onClick = onRetry, modifier = Modifier.testTag("hostFile.retry")) { Text("Try again") }
        }
        is HostFileState.Page -> {
            var loaded by remember(state) { mutableStateOf(false) }
            // A web view can draw past its bounds; the header stays on top.
            Box(Modifier.fillMaxSize().clipToBounds()) {
                HostFileWebView(state.page, onFailure = onFailure, onLoaded = { loaded = true }, modifier = Modifier.fillMaxSize().testTag("hostFile.page"))
                if (loaded) Box(Modifier.size(1.dp).testTag("hostFile.page.loaded"))
            }
        }
        is HostFileState.Svg -> MermaidSvgView(
            state.svg,
            zoomable = true,
            modifier = Modifier
                .fillMaxSize()
                .clipToBounds()
                .padding(bottom = bottom)
                .semantics { contentDescription = "$name, pinch to zoom" }

                .testTag("hostFile.svg"),
        )
        is HostFileState.Picture -> ZoomablePicture(state.url, name, onFailure)
        is HostFileState.Pdf -> PdfPages(
            state.document,
            PaddingValues(start = WeaveSpacing.s4, end = WeaveSpacing.s4, top = WeaveSpacing.s4, bottom = WeaveSpacing.s4 + bottom),
            Modifier.fillMaxSize(),
        )
        is HostFileState.Markdown -> {
            val links = remember(onOpenFile, onOpenThread) { MarkdownLinks(onOpenThread = onOpenThread, onOpenFile = onOpenFile) }
            MarkdownDocumentView(
                state.text,
                links,
                PaddingValues(start = WeaveSpacing.s4, end = WeaveSpacing.s4, top = WeaveSpacing.s4, bottom = WeaveSpacing.s8 + bottom),
                Modifier.fillMaxSize().testTag("hostFile.markdown"),
            )
        }
        is HostFileState.Sheet -> CsvTableView(
            state.table,
            PaddingValues(bottom = WeaveSpacing.s8 + bottom),
            Modifier.fillMaxSize(),
        )
        is HostFileState.Whiteboard -> ExcalidrawView(state.scene, Modifier.fillMaxSize().testTag("hostFile.whiteboard"))
        is HostFileState.PlainText -> SelectionContainer(
            Modifier
                .fillMaxSize()
                .verticalScroll(rememberScrollState())
                .horizontalScroll(rememberScrollState())

                .testTag("hostFile.text"),
        ) {
            Text(state.text, style = WeaveCodeStyle, color = colors.ink, softWrap = false, modifier = Modifier.padding(start = WeaveSpacing.s4, end = WeaveSpacing.s4, top = WeaveSpacing.s4, bottom = WeaveSpacing.s4 + bottom))
        }
    }
}

/** A picture fit to the screen: pinch to zoom up to 8x and drag to pan. */
@Composable
private fun ZoomablePicture(url: String, name: String, onFailure: (String) -> Unit) {
    val failure by rememberUpdatedState(onFailure)
    var scale by remember { mutableFloatStateOf(1f) }
    var offset by remember { mutableStateOf(Offset.Zero) }
    Box(
        Modifier
            .fillMaxSize()
            .pointerInput(Unit) {
                detectTransformGestures { _, pan, zoom, _ ->
                    scale = (scale * zoom).coerceIn(1f, 8f)
                    offset = if (scale == 1f) Offset.Zero else offset + pan
                }
            }
            ,
        contentAlignment = Alignment.Center,
    ) {
        SubcomposeAsyncImage(
            model = url,
            contentDescription = name,
            contentScale = ContentScale.Fit,
            loading = { CircularProgressIndicator(Modifier.size(28.dp), strokeWidth = 2.dp) },
            error = { LaunchedEffect(Unit) { failure("This picture couldn't be shown.") } },
            modifier = Modifier
                .fillMaxSize()
                .graphicsLayer(scaleX = scale, scaleY = scale, translationX = offset.x, translationY = offset.y)
                .testTag("hostFile.picture"),
        )
    }
}

/** Loads [path] for the viewer; never throws. */
internal suspend fun load(path: String, source: HostFileSource): HostFileState {
    val kind = HostFileLink.kind(path) ?: return HostFileState.Failed("This kind of file can't be shown here.")
    return try {
        val url = source.url(path) ?: return HostFileState.Failed("This file is on a machine that isn't connected.")
        val local = HostFileFetch.isFileUrl(url)
        if (local && source.fetch.fixtureFile(url) == null) throw HostFileError.Missing
        val extension = path.substringAfterLast('.').lowercase()
        when (kind) {
            HostFileLink.Kind.Page -> if (local) {
                HostFileState.Page(HostPage.Inline(source.fetch.text(url)))
            } else {
                // The app fetches the page itself so it can hand it over under its policy.
                HostFileState.Page(HostPage.Remote(url, source.fetch.text(url)))
            }
            HostFileLink.Kind.Image -> if (extension == "svg") HostFileState.Svg(source.fetch.text(url)) else HostFileState.Picture(url)
            HostFileLink.Kind.Pdf -> {
                val folder = File(source.cacheFolder, "host-files").apply { mkdirs() }
                val file = File(folder, "${UUID.randomUUID()}.pdf")
                // A download that fails, a file that is not a PDF and a viewer closed meanwhile
                // all leave nothing behind.
                val document = try {
                    source.fetch.download(url, file)
                    PdfDocument.open(file)
                } catch (error: Throwable) {
                    file.delete()
                    throw error
                }
                if (!currentCoroutineContext().isActive) {
                    PdfCleanup.close(document, file)
                    throw CancellationException("The viewer closed.")
                }
                HostFileState.Pdf(document, file)
            }
            HostFileLink.Kind.Markdown -> HostFileState.Markdown(HostFileLink.resolvingRelativeLinks(source.fetch.text(url), path))
            HostFileLink.Kind.Text -> HostFileState.PlainText(readable(source.fetch.text(url), path))
            HostFileLink.Kind.Sheet -> HostFileState.Sheet(CsvTable.parse(source.fetch.text(url), separator = if (extension == "tsv") '\t' else ','))
            HostFileLink.Kind.Whiteboard -> {
                val scene = ExcalidrawScene.decode(source.fetch.text(url, HostFileFetch.WHITEBOARD_LIMIT))
                    ?: return HostFileState.Failed("This whiteboard couldn't be read.")
                HostFileState.Whiteboard(scene)
            }
        }
    } catch (error: CancellationException) {
        throw error
    } catch (error: HostFileError) {
        HostFileState.Failed(error.message.orEmpty())
    } catch (error: Exception) {
        HostFileState.Failed("This file couldn't be opened: ${error.message ?: error.javaClass.simpleName}")
    }
}

private val prettyJson = Json { prettyPrint = true }

/** JSON is pretty-printed when it parses; everything else is shown as written. */
fun readable(text: String, path: String): String {
    if (!path.lowercase().endsWith(".json")) return text
    return runCatching { prettyJson.encodeToString(JsonElement.serializer(), Json.parseToJsonElement(text)) }.getOrDefault(text)
}

/** Closes a PDF and deletes its download, off the main thread. */
internal object PdfCleanup {
    fun close(document: PdfDocument, file: File) {
        CoroutineScope(Dispatchers.IO).launch {
            runCatching { document.close() }
            file.delete()
        }
    }
}
