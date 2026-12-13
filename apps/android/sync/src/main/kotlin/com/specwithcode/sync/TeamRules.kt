package com.specwithcode.sync

import com.specwithcode.wire.RuntimeMode
import com.specwithcode.wire.TeamRulesSummary

/** A machine's Team rules as screens read them. Null on a machine with no rules. Port of the iOS `TeamRulesInfo`. */
data class TeamRulesInfo(
    /** A broken rules file: agents are paused until it is fixed. */
    val isHold: Boolean,
    val owner: String?,
    val contact: String?,
    val ceiling: RuntimeModeChoice?,
    val issues: List<String>,
    /** What the rules limit, each only when they do. */
    val rows: List<Row>,
) {
    data class Row(val title: String, val value: String)

    /** The label a locked control shows. */
    val setByLabel: String get() = setByLabel(owner)

    /** Full access as a ceiling limits nothing, so it locks nothing. */
    val limitsModes: Boolean get() = ceiling != null && ceiling != RuntimeModeChoice.FullAccess

    /** The modes a picker may offer, narrowest first. */
    val allowedModes: List<RuntimeModeChoice>
        get() = ceiling?.let { limit -> RuntimeModeChoice.entries.filter { it.rank <= limit.rank } } ?: RuntimeModeChoice.entries

    /** The broadest allowed mode no wider than [mode]. */
    fun clamped(mode: RuntimeModeChoice): RuntimeModeChoice {
        val limit = ceiling ?: return mode
        return if (mode.rank > limit.rank) limit else mode
    }

    companion object {
        fun from(summary: TeamRulesSummary): TeamRulesInfo {
            val hold = summary.status == "hold"
            return TeamRulesInfo(
                isHold = hold,
                owner = summary.owner,
                contact = summary.contact,
                // A hold names no limits: the broken file cannot be trusted either way.
                ceiling = if (hold) null else summary.ceiling?.let { RuntimeModeChoice.fromRaw(it.rawValue) },
                issues = summary.issues ?: emptyList(),
                rows = if (hold) emptyList() else rows(summary),
            )
        }

        fun setByLabel(owner: String?): String = if (owner.isNullOrEmpty()) "Set by your team" else "Set by $owner"

        private fun rows(summary: TeamRulesSummary): List<Row> {
            val rows = mutableListOf<Row>()
            fun add(title: String, value: String?) {
                if (value != null) rows += Row(title, value)
            }
            fun listed(values: List<String>?): String? = values?.let { if (it.isEmpty()) "None" else it.joinToString(", ") }
            fun off(value: Boolean?): String? = if (value == false) "Off" else null
            fun mode(value: RuntimeMode?): String? = value?.let { RuntimeModeChoice.fromRaw(it.rawValue)?.label ?: it.rawValue }
            add("Broadest permission", mode(summary.ceiling))
            add("Routines", mode(summary.routinesCeiling))
            add("Approved providers", listed(summary.providers))
            add("Approved models", listed(summary.models))
            if (summary.ownsProviderLaunch == true || !summary.pinnedProviders.isNullOrEmpty()) add("Provider launch", "Set by the rules")
            add("Telemetry export", off(summary.telemetryExport))
            add("Phones", off(summary.reach?.phones))
            add("Persi Connect", off(summary.reach?.connect))
            when (summary.reach?.machines) {
                "none" -> add("Other machines", "Off")
                "same-rules" -> add("Other machines", "Same rules only")
            }
            add("Webhooks", off(summary.reach?.webhooks))
            add("Agent use of Chrome", off(summary.tools?.chrome))
            add("Agent use of this computer", off(summary.tools?.computerUse))
            add("Google accounts", off(summary.tools?.google))
            add("Telegram", off(summary.tools?.telegram))
            add("Slack", off(summary.tools?.slack))
            return rows
        }
    }
}

/** Narrowest first, the order the entries declare. */
val RuntimeModeChoice.rank: Int get() = ordinal
