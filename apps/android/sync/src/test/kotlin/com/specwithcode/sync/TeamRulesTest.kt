package com.specwithcode.sync

import com.specwithcode.wire.RuntimeMode
import com.specwithcode.wire.TeamRulesSummary
import kotlin.test.Test
import kotlin.test.assertEquals
import kotlin.test.assertFalse
import kotlin.test.assertTrue

class TeamRulesTest {
    @Test fun aCeilingLimitsModesAndClampsWiderOnes() {
        val rules = TeamRulesInfo.from(TeamRulesSummary(owner = "Acme IT", ceiling = RuntimeMode.AutoAcceptEdits))
        assertTrue(rules.limitsModes)
        assertEquals(listOf(RuntimeModeChoice.ApprovalRequired, RuntimeModeChoice.AutoAcceptEdits), rules.allowedModes)
        assertEquals(RuntimeModeChoice.AutoAcceptEdits, rules.clamped(RuntimeModeChoice.FullAccess))
        assertEquals(RuntimeModeChoice.ApprovalRequired, rules.clamped(RuntimeModeChoice.ApprovalRequired))
        assertEquals("Set by Acme IT", rules.setByLabel)
    }

    @Test fun fullAccessAsACeilingLocksNothing() {
        val rules = TeamRulesInfo.from(TeamRulesSummary(ceiling = RuntimeMode.FullAccess))
        assertFalse(rules.limitsModes)
        assertEquals(RuntimeModeChoice.entries, rules.allowedModes)
        assertEquals("Set by your team", rules.setByLabel)
    }

    @Test fun rowsListOnlyWhatTheRulesLimit() {
        val rules = TeamRulesInfo.from(
            TeamRulesSummary(
                ceiling = RuntimeMode.Auto,
                providers = listOf("claudeAgent", "codex"),
                models = emptyList(),
                ownsProviderLaunch = true,
                reach = TeamRulesSummary.Reach(phones = true, connect = false, machines = "same-rules"),
                tools = TeamRulesSummary.Tools(chrome = false),
            ),
        )
        assertEquals(
            listOf(
                TeamRulesInfo.Row("Broadest permission", "Auto"),
                TeamRulesInfo.Row("Approved providers", "claudeAgent, codex"),
                TeamRulesInfo.Row("Approved models", "None"),
                TeamRulesInfo.Row("Provider launch", "Set by the rules"),
                TeamRulesInfo.Row("SpecWithCode Connect", "Off"),
                TeamRulesInfo.Row("Other machines", "Same rules only"),
                TeamRulesInfo.Row("Agent use of Chrome", "Off"),
            ),
            rules.rows,
        )
    }

    @Test fun aHoldNamesNoLimits() {
        val rules = TeamRulesInfo.from(TeamRulesSummary(status = "hold", ceiling = RuntimeMode.ApprovalRequired, issues = listOf("Broken")))
        assertTrue(rules.isHold)
        assertEquals(null, rules.ceiling)
        assertTrue(rules.rows.isEmpty())
        assertEquals(listOf("Broken"), rules.issues)
    }
}
