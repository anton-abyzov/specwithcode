package com.specwithcode.android.push

import org.junit.Test
import kotlin.test.assertEquals
import kotlin.test.assertNotNull
import kotlin.test.assertNull

class AgentAlertRulesTest {
    private val now = 1_800_000_000_000L
    private val hash = AgentAlertRules.userHash("user_1", "dev-1")

    private fun data(vararg overrides: Pair<String, String?>): Map<String, String> {
        val base = mutableMapOf<String, String?>(
            "studio_kind" to "agent_activity",
            "device_id" to "dev-1",
            "user_hash" to hash,
            "updated_at" to now.toString(),
            "alert_id" to "a".repeat(64),
            "alert_group" to "env-1:thread-1",
            "alert_title" to "Needs your input",
            "alert_body" to "Fix the login test",
            "alert_path" to "/threads/env%201/thread-1",
        )
        overrides.forEach { (k, v) -> base[k] = v }
        @Suppress("UNCHECKED_CAST")
        return base.filterValues { it != null } as Map<String, String>
    }

    @Test fun userHashIsSha256OfUserAndDevice() {
        // printf 'user_1:dev-1' | shasum -a 256
        assertEquals("6cbaa8d673442fec5d140396e7af166ee35d6772dd358d364e7b2792fe07cb97", hash)
        // The relay's own vector, infra/relay/src/agentActivity/FcmDeliveries.test.ts.
        assertEquals("6d11cb8c16365bd4d82136aef4cf191f7fad3a12047924930a31230fd235adbc", AgentAlertRules.userHash("user", "phone"))
        assert(hash != AgentAlertRules.userHash("user_2", "dev-1"))
    }

    @Test fun aFreshAlertForThisPhoneIsShown() {
        val alert = assertNotNull(AgentAlertRules.alert(data(), "dev-1", "user_1", now, emptyList()))
        assertEquals("Needs your input", alert.title)
        assertEquals("Fix the login test", alert.body)
        assertEquals("env-1:thread-1", alert.group)
        assertEquals(AlertThread("env 1", "thread-1"), alert.thread)
    }

    @Test fun anotherPhoneOrAccountOrKindIsDropped() {
        assertNull(AgentAlertRules.alert(data("device_id" to "dev-2"), "dev-1", "user_1", now, emptyList()))
        assertNull(AgentAlertRules.alert(data("user_hash" to "0".repeat(64)), "dev-1", "user_1", now, emptyList()))
        assertNull(AgentAlertRules.alert(data("studio_kind" to "other"), "dev-1", "user_1", now, emptyList()))
        // Before the account is known only the device id is checked.
        assertNotNull(AgentAlertRules.alert(data("user_hash" to null), "dev-1", null, now, emptyList()))
        assertNull(AgentAlertRules.alert(data("user_hash" to null), "dev-1", "user_1", now, emptyList()))
    }

    @Test fun staleRepeatedOrTitlelessAlertsAreDropped() {
        val tenMinutes = AgentAlertRules.FRESHNESS_MILLIS
        assertNotNull(AgentAlertRules.alert(data("updated_at" to (now - tenMinutes).toString()), "dev-1", "user_1", now, emptyList()))
        assertNull(AgentAlertRules.alert(data("updated_at" to (now - tenMinutes - 1).toString()), "dev-1", "user_1", now, emptyList()))
        assertNull(AgentAlertRules.alert(data("updated_at" to (now + tenMinutes + 1).toString()), "dev-1", "user_1", now, emptyList()))
        assertNull(AgentAlertRules.alert(data("updated_at" to "soon"), "dev-1", "user_1", now, emptyList()))
        assertNull(AgentAlertRules.alert(data(), "dev-1", "user_1", now, listOf("a".repeat(64))))
        assertNull(AgentAlertRules.alert(data("alert_title" to " "), "dev-1", "user_1", now, emptyList()))
        assertNull(AgentAlertRules.alert(data("alert_id" to null), "dev-1", "user_1", now, emptyList()))
    }

    @Test fun onlyAThreadPathOpensAThread() {
        assertEquals(AlertThread("e", "t+1"), AgentAlertRules.thread("/threads/e/t%2B1"))
        assertEquals(AlertThread("e", "t+1"), AgentAlertRules.thread("/threads/e/t+1"))
        assertNull(AgentAlertRules.thread("/"))
        assertNull(AgentAlertRules.thread(null))
        assertNull(AgentAlertRules.thread("/threads/e"))
        assertNull(AgentAlertRules.thread("/projects/e/t"))
        assertNull(AgentAlertRules.thread("/threads/e/a%2Fb"))
    }

    @Test fun theHistoryKeepsTheLatest64() {
        var seen = emptyList<String>()
        repeat(70) { seen = AgentAlertRules.remember(seen, "id$it") }
        assertEquals(64, seen.size)
        assertEquals("id6", seen.first())
        assertEquals("id69", seen.last())
        assertEquals(listOf("id7", "id69", "id6").takeLast(1), AgentAlertRules.remember(seen, "id6").takeLast(1))
    }
}
