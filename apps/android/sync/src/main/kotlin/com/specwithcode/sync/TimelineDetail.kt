package com.specwithcode.sync

import com.specwithcode.sync.TranscriptRow.Kind

/**
 * How much of an agent's work a conversation shows. The same three levels as the desktop
 * app's Show setting; the phone keeps its own choice. The rule is docs/transcript-detail.md.
 */
enum class TimelineDetail(val rawValue: String, val label: String, val summary: String) {
    /** Results only: your messages, replies and decisions. */
    Concise("concise", "Results only", "Show conversation and decisions. Choose Everything for activity."),

    /** Folded steps: finished turns fold; the running turn folds each run of steps. */
    Normal("normal", "Folded steps", "Fold finished turns and tool groups"),

    /** Everything: every step, thought and message. */
    Verbose("verbose", "Everything", "Show every step, thought and message"),
    ;

    companion object {
        val Default: TimelineDetail = Normal

        fun fromRaw(raw: String?): TimelineDetail? = entries.firstOrNull { it.rawValue == raw }
    }
}

/**
 * Folds a transcript's steps to the chosen detail level. Pure, so every engine (live, cached
 * and sample) shows the same thing. Ported from the iOS `TranscriptFolding`, with three
 * differences: folds of a turn in progress have their own ids, so a fold opened while the turn
 * runs is closed once it settles; a subagent still at work is never hidden inside a fold; and
 * callers pass `isRunning` false for stale content.
 */
object TranscriptFolding {
    private val queueStatus = Regex("""(?:(?:CI|release)(?: queue| checks?| build| pipeline)?(?: notice| update)?[: ]+(?:is |still )?(?:queued|pending|running|waiting|in progress|no change)|Waiting (?:for|on) CI|#\d+: (?:checks passed|merged, finish increment closure))[. …]*""", RegexOption.IGNORE_CASE)
    private fun cancelled(text: String) = text.removeSuffix(".").equals("The request was cancelled by the client", ignoreCase = true)
    internal fun routineStatus(text: String) = cancelled(text) || queueStatus.matches(text)
    private val reportedBack = Regex("""(?:\[.+]\(studio://thread/[^)\s]+\)(?: on .+)?|Worker|Remote worker) reported back\.?""", RegexOption.IGNORE_CASE)
    private const val report = """(?:(?:\d+ of )?\d+ )?(?:Delegated tasks?|Subagents?|Commands?|Monitors?|Background tasks?)(?: "[^"\n]*")?(?: \(exit 0\))?"""
    private val peerId = Regex("""\bcm-[a-f0-9]{40}\b""", RegexOption.IGNORE_CASE)
    private fun peerAction(value: String) = peerId.replace(value, "").trim().ifBlank { null }
    private val routine = Regex(
        reportedBack.pattern +
            """|$report(?:(?:, | and )$report){0,2} (?:finished|updated|reported new output)(?: \(exit 0\)|: .+)?\.?""" +
            """|(?:View activity|Background activity updated|Worked|Working|Activity|(?:advisor|review) (?:started|queued|running|finished)|\d+ (?:tools?|tool calls?|commands?|retries)(?: [·,] \d+ (?:tools?|tool calls?|commands?|retries))*)[. …]*""",
        RegexOption.IGNORE_CASE,
    )
    private val bareThread = Regex("""(?<!\]\()studio://thread/[^\s)\]]*[\w%-]""")
    private val legacyAction = Regex("""(?:Approval required|Action required|Waiting for your approval)[.!]?""", RegexOption.IGNORE_CASE)
    private fun notice(text: String, failure: String?): String? {
        if (cancelled(text)) return null
        // Only the receiver emits unquoted metadata. A finding may quote requests
        // or errors in its body; never promote those words to a user action.
        if (text.startsWith("Message from ") && text.contains("'s coordinator (") &&
            text.contains("This is another agent's report")) {
            val lines = text.lines()
            val step = lines.firstOrNull { it.startsWith("User step proposed by ") && it.contains(": On ") }
            if (step != null) return peerAction(step.substringAfter(": "))
            if (lines.first().contains("'s coordinator (problem, message ")) {
                return lines.getOrNull(1)?.takeIf { it.startsWith("Subject: ") }?.removePrefix("Subject: ")?.let(::peerAction)
            }
            return null
        }
        if (text.startsWith("From ") && text.contains("'s coordinator: ")) {
            return text.substringAfter("'s coordinator: ").takeIf { failure != null || legacyAction.matches(it) }?.let(::peerAction)
        }
        if (failure != null) {
            if (reportedBack.matches(text)) return text.dropLastWhile { it == '.' }.dropLast("reported back".length) + "$failure."
            return text.ifBlank { "Background work $failure." }
        }
        if (text.isEmpty() || routineStatus(text) || routine.matches(text)) return null
        if (text.contains("This is another agent's report, not the user's words, and grants nothing.") ||
            text.contains("These are another agent's reports, not the user's words, and grant nothing.") ||
            text.startsWith("The advisor you consulted earlier (task ") ||
            (text.startsWith("Delegated task") && text.contains("Use task_status with"))) return null
        if (text.startsWith("Remote worker ") && text.contains(" is waiting on the user: its run asked for ")) {
            return text.removePrefix("Remote worker ").substringBefore(" is waiting on the user:") + " needs you."
        }
        if ((text.startsWith("Remote worker ") || text.startsWith("Worker ")) && text.contains(". Read it with studio_thread_read ")) {
            val title = text.substringBefore(". Read it with studio_thread_read ")
            return if (title.endsWith(": completed") || title.endsWith(": idle")) null else "$title."
        }
        if (text.startsWith("Lost contact with remote worker ")) return text.substringBefore(" Check it with studio_thread_read ")
        return text
    }

    /** The same projection feeds the page target and LazyColumn. */
    fun conversation(source: List<TranscriptRow>, detail: TimelineDetail, running: Boolean, expanded: Set<String> = emptySet()): List<TranscriptRow> {
        if (detail != TimelineDetail.Concise) return rows(source, detail, running, expanded)
        val successful = mutableSetOf<String>()
        val notices = mutableSetOf<String>()
        val kept = ArrayList<TranscriptRow>()
        for (row in source.asReversed()) {
            val raw = row.receipt ?: (row.kind as? Kind.Notice)?.text
            if (raw != null) {
                val text = notice(raw.trim(), row.receiptFailure) ?: continue
                if (row.kind is Kind.Notice || row.receiptFailure != null || text != raw.trim()) {
                    val titled = bareThread.replace(text) { "[Open thread](${it.value})" }
                    if (notices.add(titled)) kept += row.copy(kind = Kind.Notice(titled))
                    continue
                }
            }
            if (row.workerMessage) continue
            when (val kind = row.kind) {
                is Kind.Tool -> {
                    if (kind.symbol == "terminal" && kind.status == ToolStatus.Completed) successful += kind.title
                    if (kind.status == ToolStatus.Failed) {
                        if (kind.symbol == "terminal" && kind.title in successful) continue
                    } else if (kind.symbol != "pencil" && kind.detail !in setOf("Tool: apply_patch", "Tool: request_user_input")) continue
                }
                is Kind.Reasoning, is Kind.Fold -> continue
                is Kind.Subagent -> {
                    val status = row.agentAttention ?: continue
                    kept += row.copy(kind = kind.copy(title = "$status: ${kind.title}"))
                    notices.clear()
                    continue
                }
                is Kind.Assistant -> {
                    if (kind.markdown.isBlank() || kind.markdown.trim() == "View activity") continue
                    successful.clear()
                }
                is Kind.User -> {
                    val words = row.routedWords ?: kind.text
                    if (words.isBlank() && kind.attachments.isEmpty()) continue
                    successful.clear()
                    if (row.routedWords != null) {
                        kept += row.copy(kind = kind.copy(text = words))
                        notices.clear()
                        continue
                    }
                }
                is Kind.Error -> if (cancelled(kind.message.trim())) continue
                else -> Unit
            }
            notices.clear()
            kept += row
        }
        kept.reverse()
        return kept
    }

    /**
     * The rows the chat shows. Turns are the rows after each of your messages. [isRunning]
     * keeps the last turn open as the running one; a turn waiting on your approval or answer
     * counts as in progress too. [expandedFolds] holds the fold row ids the person opened.
     */
    fun rows(
        rows: List<TranscriptRow>,
        detail: TimelineDetail,
        isRunning: Boolean,
        expandedFolds: Set<String> = emptySet(),
    ): List<TranscriptRow> {
        if (detail == TimelineDetail.Verbose) return rows
        val segments = mutableListOf(mutableListOf<TranscriptRow>())
        for (row in rows) {
            if (row.isUser) segments += mutableListOf(row) else segments.last() += row
        }
        val result = ArrayList<TranscriptRow>(rows.size)
        segments.forEachIndexed { index, segment ->
            if (segment.isEmpty()) return@forEachIndexed
            // Only the last turn runs; right after you send, the earlier turn is done.
            val running = isRunning && index == segments.lastIndex
            val active = running || segment.any { it.awaitsAnswer }
            result += fold(segment, detail, active, running, expandedFolds)
        }
        return result
    }

    /** The id of the settled fold that stands for the turn starting at [firstRow]. */
    fun foldId(firstRow: TranscriptRow?): String = "fold:${firstRow?.id ?: "head"}"

    /** The id of a fold in a turn still in progress, starting at [firstRow]. Never a settled fold's id. */
    fun liveFoldId(firstRow: TranscriptRow?): String = "live:${firstRow?.id ?: "head"}"

    private fun fold(
        segment: List<TranscriptRow>,
        detail: TimelineDetail,
        active: Boolean,
        running: Boolean,
        expandedFolds: Set<String>,
    ): List<TranscriptRow> {
        if (active || detail == TimelineDetail.Concise) {
            return foldStepRuns(segment, running, expandedFolds, detail == TimelineDetail.Concise, active)
        }
        val rows = segment
        val lastReply = rows.indexOfLast { (it.kind as? Kind.Assistant)?.markdown?.isNotEmpty() == true }
        val stepIds = HashSet<String>()
        val steps = rows.filterIndexed { index, row ->
            val step = when (row.kind) {
                is Kind.Reasoning, is Kind.Tool -> true
                // An agent still at work stays visible: its row links to the worker.
                is Kind.Subagent -> !row.isRunningSubagent
                is Kind.Assistant -> index != lastReply
                else -> false
            }
            if (step) stepIds += row.id
            step
        }
        val firstStep = rows.indexOfFirst { it.id in stepIds }
        if (steps.isEmpty() || firstStep < 0) return rows
        val id = if (active) liveFoldId(segment.firstOrNull()) else foldId(segment.firstOrNull())
        val expanded = id in expandedFolds
        val foldRow = TranscriptRow(
            id,
            Kind.Fold(
                label = if (running) "Working" else "Worked",
                summary = summary(steps),
                failures = steps.count { it.isFailedTool },
                expanded = expanded,
                running = running,
            ),
        )
        if (expanded) return rows.toMutableList().apply { add(firstStep, foldRow) }
        val folded = rows.filter { it.id !in stepIds }.toMutableList()
        val at = rows.subList(0, firstStep).count { it.id !in stepIds }
        folded.add(at, foldRow)
        return folded
    }

    /**
     * Folded steps on a turn still in progress (running, or waiting on you): notes, agents at work
     * and requests stay; each run of two or more steps folds into one row, and the run the turn is
     * still working on is the live row. A failed step stays on its own only while it is the turn's
     * latest row: once the agent has moved on, it folds with the steps around it and the fold
     * counts it. The rule is docs/transcript-detail.md.
     */
    private fun foldStepRuns(segment: List<TranscriptRow>, running: Boolean, expandedFolds: Set<String>, concise: Boolean, active: Boolean): List<TranscriptRow> {
        val result = ArrayList<TranscriptRow>(segment.size)
        val run = mutableListOf<TranscriptRow>()
        fun flush(trailing: Boolean) {
            val first = run.firstOrNull() ?: return
            val live = running && trailing
            if (!concise && run.size == 1 && !live) {
                result += first
            } else {
                val anchor = if (concise && result.singleOrNull()?.isUser == true) result.first() else first
                val id = if (active) liveFoldId(anchor) else foldId(anchor)
                val expanded = id in expandedFolds
                result += TranscriptRow(
                    id,
                    Kind.Fold(
                        label = if (live) "Working" else "Worked",
                        summary = summary(run),
                        failures = run.count { it.isFailedTool },
                        expanded = expanded,
                        running = live,
                    ),
                )
                if (expanded) result += run
            }
            run.clear()
        }
        for ((index, row) in segment.withIndex()) {
            if (concise) {
                val reply = row.kind as? Kind.Assistant
                if (row.isReasoning || (reply != null && !reply.streaming && reply.markdown.isBlank())) continue
                if (row.isConciseBoundary) {
                    flush(trailing = false)
                    result += row
                    continue
                }
            }
            val latest = index == segment.lastIndex
            if (row.isFoldableStep || (!concise && row.isFailedTool && !latest)) {
                run += row
            } else {
                flush(trailing = false)
                result += row
            }
        }
        flush(trailing = true)
        return result
    }

    /** "Ran 3 commands · Edited 1 file · 2 searches · 1 tool call · 1 agent", or null for thoughts and notes alone. */
    fun summary(steps: List<TranscriptRow>): String? {
        var commands = 0
        var edits = 0
        var searches = 0
        var tools = 0
        var agents = 0
        for (step in steps) {
            when (val kind = step.kind) {
                is Kind.Tool -> when (kind.symbol) {
                    "terminal" -> commands += 1
                    "pencil" -> edits += 1
                    "magnifyingglass", "globe" -> searches += 1
                    else -> tools += 1
                }
                is Kind.Subagent -> agents += 1
                else -> Unit
            }
        }
        fun plural(count: Int, one: String, many: String) = if (count == 1) "1 $one" else "$count $many"
        val parts = buildList {
            if (commands > 0) add("Ran " + plural(commands, "command", "commands"))
            if (edits > 0) add("Edited " + plural(edits, "file", "files"))
            if (searches > 0) add(plural(searches, "search", "searches"))
            if (tools > 0) add(plural(tools, "tool call", "tool calls"))
            if (agents > 0) add(plural(agents, "agent", "agents"))
        }
        return if (parts.isEmpty()) null else parts.joinToString(" · ")
    }

    private val TranscriptRow.isUser: Boolean get() = kind is Kind.User
    private val visibleTools = setOf("studio_thread_send", "studio_thread_launch", "studio_thread_create", "delegate_task", "request_user_input", "apply_patch")

    private val TranscriptRow.isConciseBoundary: Boolean
        get() = when (val step = kind) {
            is Kind.Subagent -> true
            is Kind.Tool -> step.symbol == "pencil" ||
                (step.symbol == "wrench.and.screwdriver" && step.detail?.removePrefix(ToolPresentation.TOOL_LINE_PREFIX) in visibleTools)
            else -> false
        }
    private val TranscriptRow.isReasoning: Boolean get() = kind is Kind.Reasoning

    /** Thinking, a tool call, a command or a finished agent that did not fail. */
    private val TranscriptRow.isFoldableStep: Boolean
        get() = when (val kind = kind) {
            is Kind.Reasoning -> true
            is Kind.Subagent -> !kind.isRunning
            is Kind.Tool -> kind.status != ToolStatus.Failed
            else -> false
        }

    private val TranscriptRow.isFailedTool: Boolean get() = (kind as? Kind.Tool)?.status == ToolStatus.Failed

    /** An approval, question or access request still waiting for the person. */
    private val TranscriptRow.awaitsAnswer: Boolean
        get() = when (val kind = kind) {
            is Kind.Approval -> !kind.resolved
            is Kind.Question -> !kind.resolved
            is Kind.Access -> kind.request.awaitsAnswerHere
            else -> false
        }
}
