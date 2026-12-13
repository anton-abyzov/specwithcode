package com.specwithcode.android.ui.settings

import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.padding
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.LocalUriHandler
import androidx.compose.ui.platform.testTag
import com.specwithcode.android.ui.components.DetailRow
import com.specwithcode.android.ui.components.GroupedCard
import com.specwithcode.android.ui.components.RowDivider
import com.specwithcode.android.ui.theme.Weave
import com.specwithcode.android.ui.theme.WeaveSpacing
import com.specwithcode.sync.TeamRulesInfo

/** What a machine's Team rules limit. Takes no space on a machine without rules. [machineName] names it where several are listed. */
@Composable
fun TeamRulesCard(rules: TeamRulesInfo?, modifier: Modifier = Modifier, machineName: String? = null) {
    rules ?: return
    val uriHandler = LocalUriHandler.current
    Column(modifier.testTag("teamRules.card"), verticalArrangement = Arrangement.spacedBy(WeaveSpacing.s2)) {
        GroupedCard(title = "Team rules") {
            if (rules.isHold) {
                val on = machineName?.let { "on $it" } ?: "on this machine"
                DetailRow(
                    "Agents are paused",
                    subtitle = "${rules.setByLabel}. The team rules file has an error, so no agent turn can start $on. Fixing the file resumes agents without a restart.",
                )
                rules.issues.forEach { issue ->
                    RowDivider()
                    DetailRow("Error", subtitle = issue)
                }
            } else {
                DetailRow(rules.setByLabel, subtitle = machineName)
                rules.rows.forEach { row ->
                    RowDivider()
                    DetailRow(row.title, trailingText = row.value)
                }
            }
            rules.contact?.let { contact ->
                RowDivider()
                // Rules files are admin text, so only an https address becomes a link.
                if (contact.lowercase().startsWith("https://")) {
                    DetailRow("Why this is locked", subtitle = contact, showsChevron = true, tag = "teamRules.contact") { uriHandler.openUri(contact) }
                } else {
                    DetailRow("Why this is locked", subtitle = contact)
                }
            }
        }
        if (!rules.isHold) {
            Text(
                "Your own choices come back if the rules are removed.",
                style = MaterialTheme.typography.bodySmall,
                color = Weave.colors.muted,
                modifier = Modifier.padding(horizontal = WeaveSpacing.s4),
            )
        }
    }
}
