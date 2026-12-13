package com.specwithcode.android.ui.settings

import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.selection.toggleable
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Switch
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.semantics.Role
import com.specwithcode.android.push.AgentActivity
import com.specwithcode.android.ui.components.GroupedCard
import com.specwithcode.android.ui.theme.Weave
import com.specwithcode.android.ui.theme.WeaveSize
import com.specwithcode.android.ui.theme.WeaveSpacing
import com.specwithcode.sync.LiveEngine
import com.specwithcode.sync.connectSetActivityEnabled

/**
 * Settings > Notifications: whether the relay sends the ongoing agent activity card. Agent alerts
 * stay on either way; a change registers this phone again.
 */
@Composable
fun AgentActivityCard(engine: LiveEngine) {
    val context = LocalContext.current
    var enabled by remember { mutableStateOf(AgentActivity.enabled(context)) }
    GroupedCard(title = "Notifications") {
        Row(
            Modifier
                .fillMaxWidth()
                .heightIn(min = WeaveSize.minTap)
                .toggleable(value = enabled, role = Role.Switch) { on ->
                    enabled = on
                    AgentActivity.setEnabled(context, on)
                    engine.connectSetActivityEnabled(on)
                }
                .padding(horizontal = WeaveSpacing.s4, vertical = WeaveSpacing.s2)
                .testTag("settings.agentActivity"),
            verticalAlignment = Alignment.CenterVertically,
            horizontalArrangement = Arrangement.spacedBy(WeaveSpacing.s3),
        ) {
            Column(Modifier.weight(1f)) {
                Text("Ongoing agent activity", style = MaterialTheme.typography.bodyLarge)
                Text(
                    "One card that follows your working threads. Alerts when an agent needs you or finishes stay on.",
                    style = MaterialTheme.typography.bodySmall,
                    color = Weave.colors.muted,
                )
            }
            Switch(checked = enabled, onCheckedChange = null)
        }
    }
}
