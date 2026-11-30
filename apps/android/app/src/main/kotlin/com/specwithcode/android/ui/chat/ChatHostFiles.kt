package com.specwithcode.android.ui.chat

import androidx.compose.runtime.Composable
import androidx.compose.runtime.remember
import androidx.compose.ui.platform.LocalContext
import com.specwithcode.android.ui.components.markdown.MarkdownImageLoader
import com.specwithcode.android.ui.files.HostFileSource
import com.specwithcode.android.ui.files.HostFileViewerHost
import com.specwithcode.sync.FixtureArtifacts

/**
 * The file viewer over a chat: files a reply linked to, fetched through URLs this chat's machine
 * signs. Sample data reads its own files from its own folder; nothing else on the phone is read.
 * A thread link in a report closes the viewer and opens through [onOpenThreadLink].
 */
@Composable
fun ChatHostFiles(
    viewModel: ChatViewModel,
    stack: List<String>,
    imageLoader: MarkdownImageLoader,
    onChange: (List<String>) -> Unit,
    onOpenThreadLink: (url: String, markdown: String?) -> Unit,
) {
    if (stack.isEmpty()) return
    val context = LocalContext.current
    val source = remember(viewModel) {
        HostFileSource(
            url = { path -> viewModel.hostFileURL(path, thumbnail = false) },
            fixtureFolder = if (viewModel.isSample) FixtureArtifacts.folder() else null,
            cacheFolder = context.cacheDir,
        )
    }
    HostFileViewerHost(
        stack = stack,
        source = source,
        imageLoader = imageLoader,
        onPush = { path -> onChange(stack + path) },
        onPop = { onChange(stack.dropLast(1)) },
        onOpenThread = { url, markdown ->
            onChange(emptyList())
            onOpenThreadLink(url, markdown)
        },
    )
}
