package com.specwithcode.android.ui.home

import androidx.activity.compose.BackHandler
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.text.KeyboardOptions
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.filled.Clear
import androidx.compose.material.icons.filled.Search
import androidx.compose.material3.Icon
import androidx.compose.material3.IconButton
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.OutlinedTextField
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.setValue
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.Stable
import androidx.compose.runtime.mutableStateMapOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.saveable.listSaver
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.focus.FocusRequester
import androidx.compose.ui.focus.focusRequester
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.heading
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.input.ImeAction
import androidx.compose.ui.text.style.TextOverflow
import com.specwithcode.android.ui.components.ProjectAvatar
import com.specwithcode.android.ui.theme.Weave
import com.specwithcode.android.ui.theme.WeaveSize
import com.specwithcode.android.ui.theme.WeaveSpacing
import com.specwithcode.sync.AppState
import com.specwithcode.sync.ChatTarget
import com.specwithcode.sync.ProjectKind
import com.specwithcode.sync.ProjectRef
import com.specwithcode.sync.ProjectSummary
import com.specwithcode.sync.sharedProjectBadge

/**
 * What the drawer and the sidebar remember across a fold, a rotation or a switch between the two:
 * which projects are open, and the search in progress.
 */
@Stable
class SidebarState(expanded: Map<String, Boolean> = emptyMap(), searching: Boolean = false, query: String = "") {
    private val open = mutableStateMapOf<String, Boolean>().apply { putAll(expanded) }
    var searching by mutableStateOf(searching)
    var query by mutableStateOf(query)

    /** Whether [project]'s threads show; a project that needs you starts open. */
    fun isExpanded(project: ProjectRef, needsYou: Boolean): Boolean = open[key(project)] ?: needsYou

    fun setExpanded(project: ProjectRef, expanded: Boolean) {
        open[key(project)] = expanded
    }

    fun closeSearch() {
        searching = false
        query = ""
    }

    private fun key(project: ProjectRef) = "${project.environmentId}/${project.projectId}"

    companion object {
        val Saver = listSaver<SidebarState, Any>(
            save = { listOf(HashMap(it.open), it.searching, it.query) },
            restore = {
                @Suppress("UNCHECKED_CAST")
                SidebarState(it[0] as Map<String, Boolean>, it[1] as Boolean, it[2] as String)
            },
        )
    }
}

@Composable
fun rememberSidebarState(): SidebarState = rememberSaveable(saver = SidebarState.Saver) { SidebarState() }

/** Where the sidebar's rows lead. */
class SidebarActions(
    val onOpen: (ChatTarget) -> Unit,
    val onNewThread: (ProjectRef) -> Unit,
    val onProjectThreads: (ProjectRef) -> Unit,
    val onEditProject: ((ProjectRef) -> Unit)?,
)

/**
 * Projects and their threads: the phone's drawer and the wide screen's sidebar. Percy, then
 * pinned, other and automated projects, each with its threads; the search button swaps the list
 * for search over projects and threads.
 */
@Composable
fun ProjectSidebar(state: AppState, sidebar: SidebarState, actions: SidebarActions, host: RowActionHost?, modifier: Modifier = Modifier) {
    val overview = remember(state) { OverviewUi.from(state) }
    BackHandler(enabled = sidebar.searching) { sidebar.closeSearch() }
    Column(modifier.fillMaxSize()) {
        if (sidebar.searching) {
            SidebarSearch(state, sidebar, actions, host)
        } else {
            Row(
                Modifier.fillMaxWidth().padding(start = WeaveSpacing.s4, end = WeaveSpacing.s2, top = WeaveSpacing.s4),
                verticalAlignment = Alignment.CenterVertically,
            ) {
                Text("Projects", style = MaterialTheme.typography.titleLarge, modifier = Modifier.weight(1f).semantics { heading() })
                IconButton(onClick = { sidebar.searching = true }, modifier = Modifier.testTag("drawer.search")) {
                    Icon(Icons.Filled.Search, contentDescription = "Search projects and threads")
                }
            }
            ProjectList(state, overview, sidebar, actions, host)
        }
    }
}

@Composable
private fun ProjectList(state: AppState, overview: OverviewUi, sidebar: SidebarState, actions: SidebarActions, host: RowActionHost?) {
    LazyColumn(
        Modifier.fillMaxSize().testTag("drawer.projects"),
        contentPadding = PaddingValues(start = WeaveSpacing.s3, end = WeaveSpacing.s3, bottom = WeaveSpacing.s4),
    ) {
        overview.aide?.let { aide ->
            item("aide") {
                ProjectRow(aide, expanded = null, onToggle = {}, onOpen = { actions.onOpen(ChatTarget.Aide(aide.project.ref)) }, tagPrefix = "drawer.project")
            }
        }
        fun group(title: String, sections: List<ProjectSection>) {
            if (sections.isEmpty()) return
            header(title)
            for (section in sections) {
                val ref = section.project.ref
                val isOpen = sidebar.isExpanded(ref, section.pendingCount > 0)
                item("p/${ref.environmentId}/${ref.projectId}") {
                    ProjectRow(
                        section,
                        expanded = isOpen,
                        onToggle = { sidebar.setExpanded(ref, !isOpen) },
                        onOpen = { actions.onOpen(ChatTarget.Project(ref)) },
                        tagPrefix = "drawer.project",
                        badge = state.sharedProjectBadge(section.project),
                        onThreads = { actions.onProjectThreads(ref) },
                        onEdit = actions.onEditProject?.let { edit -> { edit(ref) } },
                    )
                }
                if (isOpen) {
                    items(section.threads, key = { "t/${it.ref.environmentId}/${it.ref.threadId}" }) { thread ->
                        ActionThreadRow(thread, host, showProject = false, indent = true, tagPrefix = "drawer.thread") {
                            actions.onOpen(ChatTarget.Thread(thread.ref))
                        }
                    }
                    item("new/${ref.environmentId}/${ref.projectId}") {
                        Row {
                            TextButton(
                                onClick = { actions.onNewThread(ref) },
                                modifier = Modifier.padding(start = ThreadIndent).heightIn(min = WeaveSize.minTap),
                            ) { Text("New thread") }
                            TextButton(
                                onClick = { actions.onProjectThreads(ref) },
                                modifier = Modifier.heightIn(min = WeaveSize.minTap).testTag("drawer.allThreads.${ref.projectId}"),
                            ) { Text("All threads") }
                        }
                    }
                }
            }
        }
        group("Pinned", overview.pinned)
        group("Projects", overview.others)
        group("Automated", overview.automated)
    }
}

/** Search over projects and threads, in place of the list. Port of the iPhone's `DrawerSearchView`. */
@Composable
private fun SidebarSearch(state: AppState, sidebar: SidebarState, actions: SidebarActions, host: RowActionHost?) {
    val focus = remember { FocusRequester() }
    LaunchedEffect(Unit) { runCatching { focus.requestFocus() } }
    val results = remember(state, sidebar.query) { SearchResults.of(sidebar.query, state) }
    val colors = Weave.colors
    Row(
        Modifier.fillMaxWidth().padding(start = WeaveSpacing.s3, end = WeaveSpacing.s1, top = WeaveSpacing.s3, bottom = WeaveSpacing.s2),
        verticalAlignment = Alignment.CenterVertically,
    ) {
        OutlinedTextField(
            value = sidebar.query,
            onValueChange = { sidebar.query = it },
            placeholder = { Text("Search") },
            leadingIcon = { Icon(Icons.Filled.Search, contentDescription = null) },
            trailingIcon = if (sidebar.query.isNotEmpty()) {
                { IconButton(onClick = { sidebar.query = "" }) { Icon(Icons.Filled.Clear, contentDescription = "Clear search") } }
            } else null,
            singleLine = true,
            keyboardOptions = KeyboardOptions(imeAction = ImeAction.Search, autoCorrectEnabled = false),
            modifier = Modifier.weight(1f).focusRequester(focus).testTag("drawer.searchField").semantics { contentDescription = "Search projects and threads" },
        )
        TextButton(onClick = { sidebar.closeSearch() }, modifier = Modifier.heightIn(min = WeaveSize.minTap).testTag("drawer.searchCancel")) { Text("Cancel") }
    }
    LazyColumn(Modifier.fillMaxSize().testTag("drawer.searchResults"), contentPadding = PaddingValues(start = WeaveSpacing.s3, end = WeaveSpacing.s3, bottom = WeaveSpacing.s8)) {
        // Before anything is typed the prompt sits above every project; typing narrows the list.
        if (results.isEmpty || sidebar.query.isBlank()) {
            item("hint") {
                val text = if (sidebar.query.isBlank()) "Type a project or thread name." else "No matches for “${sidebar.query}”."
                Text(text, style = MaterialTheme.typography.bodyMedium, color = colors.muted, modifier = Modifier.padding(WeaveSpacing.s4).testTag("drawer.searchHint"))
            }
        }
        if (!results.isEmpty) {
            if (results.projects.isNotEmpty()) {
                header("Projects")
                items(results.projects, key = { "sp/${it.ref.environmentId}/${it.ref.projectId}" }) { project ->
                    SearchProjectRow(project) { actions.onOpen(if (project.kind == ProjectKind.Personal) ChatTarget.Aide(project.ref) else ChatTarget.Project(project.ref)) }
                }
            }
            if (results.threads.isNotEmpty()) {
                header("Threads")
                items(results.threads, key = { "st/${it.ref.environmentId}/${it.ref.threadId}" }) { thread ->
                    ActionThreadRow(thread, host, showProject = true, tagPrefix = "search.thread") { actions.onOpen(ChatTarget.Thread(thread.ref)) }
                }
            }
        }
    }
}

@Composable
private fun SearchProjectRow(project: ProjectSummary, onOpen: () -> Unit) {
    TextButton(
        onClick = onOpen,
        modifier = Modifier.fillMaxWidth().heightIn(min = WeaveSize.minTap).testTag("search.project.${project.ref.projectId}"),
    ) {
        Row(Modifier.fillMaxWidth(), verticalAlignment = Alignment.CenterVertically) {
            ProjectAvatar(project.icon, project.title)
            Column(Modifier.weight(1f).padding(start = WeaveSpacing.s3)) {
                Text(project.title, style = MaterialTheme.typography.bodyLarge, color = Weave.colors.ink, maxLines = 1, overflow = TextOverflow.Ellipsis)
                Text(project.machineLabel, style = MaterialTheme.typography.bodySmall, color = Weave.colors.muted, maxLines = 1)
            }
        }
    }
}
