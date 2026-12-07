package com.specwithcode.android.ui.home

import androidx.compose.foundation.clickable
import androidx.compose.foundation.horizontalScroll
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.LazyListScope
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.text.KeyboardOptions
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.automirrored.filled.ArrowBack
import androidx.compose.material.icons.filled.Close
import androidx.compose.material.icons.filled.KeyboardArrowDown
import androidx.compose.material.icons.filled.KeyboardArrowUp
import androidx.compose.material.icons.filled.Search
import androidx.compose.material3.ExperimentalMaterial3Api
import androidx.compose.material3.FilterChip
import androidx.compose.material3.Icon
import androidx.compose.material3.IconButton
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.OutlinedTextField
import androidx.compose.material3.Scaffold
import androidx.compose.material3.Text
import androidx.compose.material3.TopAppBar
import androidx.compose.material3.TopAppBarDefaults
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.setValue
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.focus.FocusRequester
import androidx.compose.ui.focus.focusRequester
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.heading
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.semantics.stateDescription
import androidx.compose.ui.text.input.ImeAction
import com.specwithcode.android.ui.components.Banner
import com.specwithcode.android.ui.components.EmptyState
import com.specwithcode.android.ui.components.SectionLabel
import com.specwithcode.android.ui.components.Tone
import com.specwithcode.android.ui.theme.Weave
import com.specwithcode.android.ui.theme.WeaveSize
import com.specwithcode.android.ui.theme.WeaveSpacing
import com.specwithcode.sync.AppState
import com.specwithcode.sync.ProjectKind
import com.specwithcode.sync.ProjectRef
import com.specwithcode.sync.ThreadRef

/**
 * A project's threads grouped by what they need: Needs you, Working, Offline, Idle, and a folded
 * Resolved section. Search narrows them; a project on several machines can be narrowed to one.
 * Port of the iPhone's `ProjectOverviewView`.
 */
@OptIn(ExperimentalMaterial3Api::class)
@Composable
fun ProjectOverviewScreen(
    project: ProjectRef,
    state: AppState,
    host: RowActionHost?,
    onBack: () -> Unit,
    onOpenThread: (ThreadRef) -> Unit,
) {
    val summary = state.project(project)
    val isAssistant = summary?.kind == ProjectKind.Personal
    var searching by rememberSaveable { mutableStateOf(false) }
    var query by rememberSaveable { mutableStateOf("") }
    var showResolved by rememberSaveable { mutableStateOf(false) }
    var machine by rememberSaveable { mutableStateOf<String?>(null) }
    val all = state.threads(project)
    val machines = remember(state, summary, all) { summary?.let { state.threadMachines(it, all) } ?: emptyList() }
    val picked = machine?.takeIf { name -> machines.any { it.id == name } }
    val groups = remember(all, picked, query, searching) {
        ThreadGroups.of(picked?.let { name -> all.filter { it.runsOn(name) } } ?: all, if (searching) query else "")
    }
    val showsMachine = machines.size > 1
    val noun = if (isAssistant) "Topics" else "Threads"
    Scaffold(
        containerColor = Weave.colors.canvas,
        topBar = {
            TopAppBar(
                colors = TopAppBarDefaults.topAppBarColors(containerColor = Weave.colors.canvas),
                navigationIcon = {
                    IconButton(onClick = onBack, modifier = Modifier.testTag("overview.back")) {
                        Icon(Icons.AutoMirrored.Filled.ArrowBack, contentDescription = "Back")
                    }
                },
                title = {
                    androidx.compose.foundation.layout.Column {
                        Text(noun, style = MaterialTheme.typography.titleMedium)
                        summary?.title?.let { Text(it, style = MaterialTheme.typography.bodySmall, color = Weave.colors.muted) }
                    }
                },
                actions = {
                    IconButton(
                        onClick = {
                            searching = !searching
                            if (!searching) query = ""
                        },
                        modifier = Modifier.testTag("overview.search"),
                    ) {
                        Icon(
                            if (searching) Icons.Filled.Close else Icons.Filled.Search,
                            contentDescription = if (searching) "Close search" else "Search ${noun.lowercase()}",
                        )
                    }
                },
            )
        },
    ) { padding ->
        LazyColumn(
            Modifier.fillMaxSize().padding(padding).testTag("overview.list"),
            contentPadding = PaddingValues(start = WeaveSpacing.gutter, end = WeaveSpacing.gutter, bottom = WeaveSpacing.s8),
        ) {
            if (searching) {
                item("search") { OverviewSearchField(query, { query = it }, noun) }
            }
            if (showsMachine) {
                item("machines") {
                    Row(
                        Modifier.fillMaxWidth().horizontalScroll(rememberScrollState()).padding(vertical = WeaveSpacing.s1),
                        horizontalArrangement = Arrangement.spacedBy(WeaveSpacing.s2),
                    ) {
                        FilterChip(selected = picked == null, onClick = { machine = null }, label = { Text("All") }, modifier = Modifier.heightIn(min = WeaveSize.minTap).testTag("overview.machine.all"))
                        for (m in machines) {
                            FilterChip(
                                selected = picked == m.id,
                                onClick = { machine = if (picked == m.id) null else m.id },
                                label = { Text(m.name) },
                                modifier = Modifier.heightIn(min = WeaveSize.minTap).testTag("overview.machine.${m.name}")
                                    .semantics { stateDescription = if (m.online) "online" else "offline" },
                            )
                        }
                    }
                }
            }
            state.machine(project.environmentId)?.takeIf { it.isStale }?.let { stale ->
                item("stale") {
                    Banner("Catching up with ${stale.displayName}. $noun may be a little behind for a moment.", Tone.Neutral, Modifier.padding(vertical = WeaveSpacing.s2))
                }
            }
            if (groups.isEmpty) {
                item("empty") {
                    if (searching && query.isNotBlank()) {
                        EmptyState("No matches", "No ${if (isAssistant) "topic" else "thread"} matches “$query”.")
                    } else {
                        EmptyState(
                            if (isAssistant) "No topics yet" else "No threads yet",
                            if (isAssistant) "Topics you ask Persi for show up here." else "Threads this project starts show up here.",
                        )
                    }
                }
            } else {
                section("Needs you", groups.needsYou, host, showsMachine, onOpenThread)
                section("Working", groups.working, host, showsMachine, onOpenThread)
                section("Offline", groups.offline, host, showsMachine, onOpenThread)
                section("Idle", groups.idle, host, showsMachine, onOpenThread)
                if (groups.resolved.isNotEmpty()) {
                    val open = showResolved || searching
                    item("resolved.toggle") {
                        Row(
                            Modifier
                                .fillMaxWidth()
                                .heightIn(min = WeaveSize.minTap)
                                .clickable(role = Role.Button) { showResolved = !showResolved }
                                .padding(top = WeaveSpacing.s3)
                                .semantics(mergeDescendants = true) {
                                    heading()
                                    contentDescription = "Resolved, ${groups.resolved.size}"
                                    stateDescription = if (open) "Expanded" else "Collapsed"
                                }
                                .testTag("overview.resolved"),
                            verticalAlignment = Alignment.CenterVertically,
                        ) {
                            Text("Resolved (${groups.resolved.size})", style = MaterialTheme.typography.bodyMedium, color = Weave.colors.muted)
                            Icon(
                                if (open) Icons.Filled.KeyboardArrowUp else Icons.Filled.KeyboardArrowDown,
                                contentDescription = null,
                                tint = Weave.colors.muted,
                            )
                        }
                    }
                    if (open) {
                        items(groups.resolved, key = { "resolved/${it.ref.environmentId}/${it.ref.threadId}" }) { thread ->
                            OverviewRow(thread, host, showsMachine) { onOpenThread(thread.ref) }
                        }
                    }
                }
            }
        }
    }
}

private fun LazyListScope.section(
    title: String,
    threads: List<com.specwithcode.sync.ThreadSummary>,
    host: RowActionHost?,
    showsMachine: Boolean,
    onOpenThread: (ThreadRef) -> Unit,
) {
    if (threads.isEmpty()) return
    item("section/$title") {
        SectionLabel(
            "$title · ${threads.size}",
            Modifier.padding(top = WeaveSpacing.s4, bottom = WeaveSpacing.s1).testTag("overview.section.$title")
                .semantics { heading(); contentDescription = "$title, ${threads.size}" },
        )
    }
    items(threads, key = { "$title/${it.ref.environmentId}/${it.ref.threadId}" }) { thread ->
        OverviewRow(thread, host, showsMachine) { onOpenThread(thread.ref) }
    }
}

/** A thread in the overview: the drawer's row, with where it runs when that tells threads apart and how long ago it changed. */
@Composable
private fun OverviewRow(thread: com.specwithcode.sync.ThreadSummary, host: RowActionHost?, showsMachine: Boolean, onOpen: () -> Unit) {
    val note = thread.overviewNote(showsMachine)
    val shown = thread.copy(preview = listOfNotNull(note, thread.age()).joinToString(" · ").ifEmpty { null })
    ActionThreadRow(shown, host, showProject = false, tagPrefix = "overview.thread", onOpen = onOpen)
}

@Composable
private fun OverviewSearchField(query: String, onQuery: (String) -> Unit, noun: String) {
    val focus = remember { FocusRequester() }
    LaunchedEffect(Unit) { runCatching { focus.requestFocus() } }
    OutlinedTextField(
        value = query,
        onValueChange = onQuery,
        placeholder = { Text("Search ${noun.lowercase()}") },
        leadingIcon = { Icon(Icons.Filled.Search, contentDescription = null) },
        singleLine = true,
        keyboardOptions = KeyboardOptions(imeAction = ImeAction.Search, autoCorrectEnabled = false),
        modifier = Modifier.fillMaxWidth().padding(vertical = WeaveSpacing.s2).focusRequester(focus).testTag("overview.searchField"),
    )
}
