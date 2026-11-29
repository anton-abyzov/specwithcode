package com.specwithcode.android.ui.linked

import android.content.Context
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.widthIn
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.filled.ArrowDropDown
import androidx.compose.material.icons.filled.Check
import androidx.compose.material.icons.filled.Warning
import androidx.compose.material3.AlertDialog
import androidx.compose.material3.DropdownMenu
import androidx.compose.material3.DropdownMenuItem
import androidx.compose.material3.Icon
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberUpdatedState
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import com.specwithcode.android.ui.components.Banner
import com.specwithcode.android.ui.components.DetailRow
import com.specwithcode.android.ui.components.GroupedCard
import com.specwithcode.android.ui.components.RowDivider
import com.specwithcode.android.ui.components.StatusDot
import com.specwithcode.android.ui.components.Tone
import com.specwithcode.android.ui.theme.Weave
import com.specwithcode.android.ui.theme.WeaveSpacing
import com.specwithcode.sync.AppEngine
import com.specwithcode.sync.AppState
import com.specwithcode.sync.LinkedProjectEngine
import com.specwithcode.sync.LinkedProjectResolver
import com.specwithcode.sync.ProjectKind
import com.specwithcode.sync.ProjectMember
import com.specwithcode.sync.ProjectRef
import java.time.Instant
import kotlinx.coroutines.delay
import kotlinx.coroutines.launch

/** Project settings > Machines: each machine that has the project, as equals. Takes no space for one machine. */
@Composable
fun LinkedProjectMachinesCard(project: ProjectRef, state: AppState, engine: AppEngine, modifier: Modifier = Modifier) {
    val linked = remember(project, engine) { LinkedProjectState(project, engine) }
    val scope = rememberCoroutineScope()
    var turningOn by remember(project) { mutableStateOf(false) }
    val copies = linked.copies(state)
    if (!LinkedProjectResolver.showsMachinesCard(copies, state.project(project))) return
    val latest by rememberUpdatedState(state)
    LaunchedEffect(linked) {
        while (true) {
            linked.refresh(latest)
            delay(LinkedProjectState.REFRESH_MILLIS)
        }
    }
    val coordinator = LinkedProjectResolver.coordinator(copies)
    Column(modifier.testTag("linked.machines"), verticalArrangement = Arrangement.spacedBy(WeaveSpacing.s2)) {
        GroupedCard(title = "Machines") {
            var first = true
            fun divider() = if (first) { first = false; false } else true
            val line = linked.unreachableLine(copies)
            val problem = LinkedProjectResolver.coordinatorProblem(copies)
            if (line != null) {
                val switchedOff = coordinator?.machineSwitchedOff == true
                divider()
                DetailRow(line, subtitle = if (switchedOff) null else problem, icon = Icons.Filled.Warning, iconTint = Weave.colors.warn, tag = "linked.unreachable")
            } else if (problem != null) {
                divider()
                DetailRow(problem, icon = Icons.Filled.Warning, iconTint = Weave.colors.warn)
            }
            linked.rows(copies).forEach { row ->
                if (divider()) RowDivider()
                val copy = row.copy
                DetailRow(
                    copy.machineLabel,
                    subtitle = LinkedProjectResolver.roleText(row.role),
                    trailingText = when {
                        copy.machineSwitchedOff -> "Off"
                        copy.machineOnline -> "Online"
                        copy.machineSettled -> "Offline"
                        else -> "Connecting"
                    },
                    tag = "linked.copy.${copy.ref.environmentId}",
                    trailing = { StatusDot(if (copy.machineOnline) Tone.Pass else Tone.Neutral) },
                )
            }
            val off = LinkedProjectResolver.switchedOffMachines(copies)
            if (off.isNotEmpty()) {
                if (divider()) RowDivider()
                DetailRow(
                    if (off.size == 1) "${off[0].machineLabel} is switched off on this phone" else "${off.size} linked machines are switched off",
                    trailingText = if (turningOn) "Turning on" else "Turn all on",
                    enabled = !turningOn,
                    tag = "linked.turnOn",
                ) {
                    turningOn = true
                    scope.launch {
                        LinkedProjectState.turnOn(off, engine)?.let { linked.message = it to true }
                        turningOn = false
                    }
                }
            }
        }
        Text(
            "Each machine has the project's files and runs its own coordinator.",
            style = MaterialTheme.typography.bodySmall,
            color = Weave.colors.muted,
            modifier = Modifier.padding(horizontal = WeaveSpacing.s4),
        )
        linked.message?.let { (text, isError) ->
            Banner(text, if (isError) Tone.Fail else Tone.Pass, actionLabel = "Dismiss", onAction = { linked.message = null })
        }
    }
}

/** "<machine> unreachable · last synced <time>" above a linked project's chat while its coordinator's machine is unreachable. */
@Composable
fun LinkedCoordinatorBanner(project: ProjectRef, state: AppState, engine: AppEngine, onMachines: (ProjectRef) -> Unit, modifier: Modifier = Modifier) {
    val linked = remember(project, engine) { LinkedProjectState(project, engine) }
    val line = linked.unreachableLine(linked.copies(state)) ?: return
    // Each refresh reads the newest machines, so a copy that reconnects is asked too.
    val latest by rememberUpdatedState(state)
    LaunchedEffect(linked) {
        while (true) {
            linked.refresh(latest)
            delay(LinkedProjectState.REFRESH_MILLIS)
        }
    }
    Banner(
        line, Tone.Warn, modifier.testTag("linked.banner"),
        actionLabel = "Machines",
        onAction = { onMachines(LinkedProjectState.settingsTarget(project, engine, state)) },
    )
}

/**
 * Asks once per linked project to turn on its machines switched off on this phone, when the project
 * opens. The project is remembered only once the person answers.
 */
@Composable
fun LinkedMachinesPrompt(project: ProjectRef, state: AppState, engine: AppEngine, onFailure: (String) -> Unit) {
    val linkedEngine = engine as? LinkedProjectEngine ?: return
    val summary = state.project(project)
    if (summary?.kind == ProjectKind.Personal) return
    val context = LocalContext.current
    val memory = remember { LinkedMachinesPromptMemory(context.getSharedPreferences(PROMPT_PREFS, Context.MODE_PRIVATE)) }
    var answered by remember(project) { mutableStateOf(false) }
    val scope = rememberCoroutineScope()
    val copies = linkedEngine.linkedCopies(project, state)
    val key = LinkedProjectResolver.projectKey(copies, project)
    if (answered || !LinkedProjectResolver.shouldPromptSwitchedOff(key, copies, memory.asked())) return
    val machines = LinkedProjectResolver.switchedOffMachines(copies)
    fun answer() {
        memory.remember(key)
        answered = true
    }
    AlertDialog(
        onDismissRequest = ::answer,
        title = { Text(LinkedProjectResolver.switchedOffPromptTitle(machines)) },
        text = { Text(LinkedProjectResolver.switchedOffPromptMessage(machines, summary?.title ?: "this project")) },
        confirmButton = {
            TextButton(onClick = {
                answer()
                scope.launch { LinkedProjectState.turnOn(machines, engine)?.let(onFailure) }
            }, modifier = Modifier.testTag("linked.prompt.turnOn")) { Text("Turn on") }
        },
        dismissButton = { TextButton(onClick = ::answer) { Text("Not now") } },
    )
}

private const val PROMPT_PREFS = "linked-projects"

/** The rules behind the coordinator switcher, kept pure for tests. */
object OrchestratorChoices {
    /**
     * One entry per folder on each machine: the viewed copy, else the coordinator copy, else a
     * linked copy, else the lowest project id. Sorted by machine name.
     */
    fun choices(members: List<ProjectMember>, current: ProjectRef): List<ProjectMember> {
        fun rank(member: ProjectMember): Int = when {
            member.ref == current -> 0
            member.isCoordinator -> 1
            member.isLinked -> 2
            else -> 3
        }
        val best = LinkedHashMap<String, ProjectMember>()
        for (member in members) {
            val place = "${member.ref.environmentId}\n${member.folder.orEmpty()}"
            val kept = best[place]
            if (kept != null && compareValuesBy(kept, member, { rank(it) }, { it.ref.projectId }) <= 0) continue
            best[place] = member
        }
        return best.values.sortedWith(
            compareBy<ProjectMember, String>(String.CASE_INSENSITIVE_ORDER) { it.machineLabel }
                .thenBy { it.ref.environmentId }.thenBy { it.folder.orEmpty() }.thenBy { it.ref.projectId },
        )
    }

    /** The machine, and the folder's name when the machine holds several checkouts. */
    fun title(member: ProjectMember, among: List<ProjectMember>): String {
        val sameMachine = among.count { it.ref.environmentId == member.ref.environmentId }
        val folder = member.folder?.split('/')?.lastOrNull { it.isNotEmpty() }
        return if (sameMachine > 1 && folder != null) "${member.machineLabel} · $folder" else member.machineLabel
    }

    /** "Coordinator", "Offline · last seen 2:05 PM", or "Online". */
    fun detail(member: ProjectMember, now: Instant = Instant.now()): String {
        val parts = mutableListOf<String>()
        if (member.isCoordinator) parts += "Coordinator"
        when {
            member.machineOnline -> if (parts.isEmpty()) parts += "Online"
            member.lastSeenAt != null -> parts += "Offline · last seen ${LinkedProjectResolver.seenTime(member.lastSeenAt!!, now)}"
            else -> parts += "Offline"
        }
        return parts.joinToString(" · ")
    }
}

/**
 * Picks which machine's coordinator a project on several machines shows. Switching only changes
 * the view: messages then go to that machine's coordinator, and no thread moves.
 */
@Composable
fun OrchestratorSwitcher(current: ProjectRef, state: AppState, onChoose: (ProjectRef) -> Unit) {
    val members = OrchestratorChoices.choices(state.project(current)?.members ?: emptyList(), current)
    if (members.size < 2) return
    val viewing = members.firstOrNull { it.ref == current }
    val label = viewing?.machineLabel ?: "Machine"
    var open by remember { mutableStateOf(false) }
    Box {
        TextButton(
            onClick = { open = true },
            modifier = Modifier.testTag("orchestrator.switcher").semantics { contentDescription = "Viewing $label" },
        ) {
            Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(WeaveSpacing.s1)) {
                StatusDot(if (viewing?.machineOnline == false) Tone.Neutral else Tone.Pass)
                Text(label, maxLines = 1, overflow = TextOverflow.MiddleEllipsis, modifier = Modifier.widthIn(max = 120.dp),
                    color = if (viewing?.machineOnline == false) Weave.colors.muted else Weave.colors.ink)
                Icon(Icons.Filled.ArrowDropDown, contentDescription = null, tint = Weave.colors.muted)
            }
        }
        DropdownMenu(expanded = open, onDismissRequest = { open = false }) {
            Text("Coordinator runs on", style = MaterialTheme.typography.labelMedium, color = Weave.colors.muted,
                modifier = Modifier.padding(horizontal = WeaveSpacing.s4, vertical = WeaveSpacing.s2))
            members.forEach { member ->
                DropdownMenuItem(
                    text = {
                        Column {
                            Text(OrchestratorChoices.title(member, members))
                            Text(OrchestratorChoices.detail(member), style = MaterialTheme.typography.bodySmall, color = Weave.colors.muted)
                        }
                    },
                    leadingIcon = if (member.ref == current) ({ Icon(Icons.Filled.Check, contentDescription = "Viewing") }) else null,
                    modifier = Modifier.testTag("orchestrator.member.${member.ref.environmentId}"),
                    onClick = {
                        open = false
                        if (member.ref != current) onChoose(member.ref)
                    },
                )
            }
        }
    }
}
