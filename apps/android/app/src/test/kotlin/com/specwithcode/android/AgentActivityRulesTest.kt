package com.specwithcode.android

import com.specwithcode.android.push.ActivityDecision
import com.specwithcode.android.push.ActivityMemory
import com.specwithcode.android.push.ActivityPhase
import com.specwithcode.android.push.AgentActivityRules
import com.specwithcode.android.push.AgentAlertRules
import com.specwithcode.android.push.AlertThread
import org.junit.Test
import kotlin.test.assertEquals
import kotlin.test.assertFalse
import kotlin.test.assertIs
import kotlin.test.assertNull
import kotlin.test.assertTrue

/** The relay's activity card payloads, decided as the Expo app's native module decides them. */
class AgentActivityRulesTest {
    private val now = 1_800_000_000_000L
    private val device = "device-1"
    private val user = "user_1"

    private fun push(vararg extra: Pair<String, String>) = mapOf(
        "studio_kind" to "agent_activity",
        "device_id" to device,
        "user_hash" to AgentAlertRules.userHash(user, device),
        "updated_at" to now.toString(),
    ) + extra

    @Test fun onlyAFreshPushForThisPhoneAndAccountCounts() {
        assertTrue(AgentActivityRules.isForThisPhone(push(), device, user, now))
        assertFalse(AgentActivityRules.isForThisPhone(push(), "device-2", user, now))
        assertFalse(AgentActivityRules.isForThisPhone(push(), device, "user_2", now))
        assertFalse(AgentActivityRules.isForThisPhone(push("updated_at" to (now - 11 * 60_000).toString()), device, user, now))
        assertFalse(AgentActivityRules.isForThisPhone(push("studio_kind" to "other"), device, user, now))
    }

    @Test fun severalThreadsSayWhatNeedsYouAndListEveryThread() {
        val card = AgentActivityRules.card(
            push(
                "activity_phase" to "waiting_for_approval",
                "activity_line_0" to "Approval\tShip the login fix\tSpecWeave",
                "activity_line_1" to "Working\tWrite release notes\tSpecWeave",
                "activity_path" to "/threads/env-1/thr-1",
            ),
            active = true,
        )
        assertEquals(ActivityPhase.Approval, card.phase)
        assertEquals("1 needs you", card.summary)
        assertEquals("SpecWeave · 2 active", card.subText)
        assertEquals("Approval Ship the login fix\nWorking Write release notes", card.body)
        assertEquals("Approve", card.chip)
        assertEquals("Approve", card.action)
        assertEquals(AlertThread("env-1", "thr-1"), card.thread)
    }

    @Test fun oneThreadIsTheTitleAndSeveralRunningAreCounted() {
        val one = AgentActivityRules.card(push("activity_line_0" to "Working\tFix flaky test\tSpecWeave"), active = true)
        assertEquals("Fix flaky test", one.summary)
        assertEquals("Working SpecWeave", one.body)
        assertEquals("Working", one.chip)
        val many = AgentActivityRules.card(
            push(
                "activity_phase" to "running",
                "activity_active_count" to "12",
                "activity_line_0" to "Working\tA\tP1",
                "activity_line_1" to "Working\tB\tP2",
            ),
            active = true,
        )
        assertEquals("9+ live", many.chip)
        assertEquals("12 working", many.summary)
        assertEquals("Working A · P1\nWorking B · P2", many.body)
        // A finished card has no chip and no buttons.
        val done = AgentActivityRules.card(push("activity_line_0" to "Done\tA\tP1", "activity_line_1" to "Failed\tB\tP1"), active = false)
        assertEquals("Finished, 1 failed", done.summary)
        assertNull(done.chip)
        assertNull(done.action)
    }

    @Test fun malformedRowsAreSkippedAndAnOldRelayStillHasATitle() {
        val card = AgentActivityRules.card(push("activity_line_0" to "no tabs here", "activity_title" to "3 agents working"), active = true)
        assertEquals(emptyList(), card.rows)
        assertEquals("3 agents working", card.summary)
        assertEquals("no tabs here", card.body)
        assertEquals("Active", card.chip)
    }

    @Test fun aLateUpdateChangesNothing() {
        val memory = ActivityMemory(lastUpdate = now + 1, lastActive = true)
        val (decision, next) = AgentActivityRules.decide(push("active" to "true"), memory, enabled = true, nowMillis = now)
        assertEquals(ActivityDecision.Ignore, decision)
        assertEquals(memory, next)
    }

    @Test fun anActiveRunShowsUntilItsExpiryAndTheSwitchTurnsItOff() {
        val (shown, memory) = AgentActivityRules.decide(push("active" to "true"), ActivityMemory(), enabled = true, nowMillis = now)
        val show = assertIs<ActivityDecision.Show>(shown)
        assertEquals(AgentActivityRules.RUNNING_LIFETIME_MILLIS, show.remainingMillis)
        assertTrue(memory.lastActive)
        val (off, _) = AgentActivityRules.decide(push("active" to "true"), ActivityMemory(), enabled = false, nowMillis = now)
        assertEquals(ActivityDecision.Cancel, off)
        // A finished state without its own expiry is gone at once; a replay never extends it.
        val (finished, _) = AgentActivityRules.decide(push("active" to "false"), memory, enabled = true, nowMillis = now)
        assertEquals(ActivityDecision.Cancel, finished)
        val expiry = (now + 60_000).toString()
        val (kept, _) = AgentActivityRules.decide(push("active" to "false", "activity_expires_at" to expiry), memory, enabled = true, nowMillis = now)
        assertEquals(60_000, assertIs<ActivityDecision.Show>(kept).remainingMillis)
        val far = (now + 3 * AgentActivityRules.MAX_LIFETIME_MILLIS).toString()
        val (capped, _) = AgentActivityRules.decide(push("active" to "true", "activity_expires_at" to far), ActivityMemory(), enabled = true, nowMillis = now)
        assertEquals(AgentActivityRules.MAX_LIFETIME_MILLIS, assertIs<ActivityDecision.Show>(capped).remainingMillis)
    }

    @Test fun aDismissedCardStaysAwayUntilANewRunStarts() {
        val dismissed = ActivityMemory(lastUpdate = now - 1, lastActive = true, dismissed = true)
        val (same, stillDismissed) = AgentActivityRules.decide(push("active" to "true"), dismissed, enabled = true, nowMillis = now)
        assertEquals(ActivityDecision.KeepDismissed, same)
        assertTrue(stillDismissed.dismissed)
        // The run ends, then a new one starts: the card comes back.
        val idle = dismissed.copy(lastActive = false)
        val (again, rearmed) = AgentActivityRules.decide(push("active" to "true"), idle, enabled = true, nowMillis = now)
        assertIs<ActivityDecision.Show>(again)
        assertFalse(rearmed.dismissed)
    }
}
