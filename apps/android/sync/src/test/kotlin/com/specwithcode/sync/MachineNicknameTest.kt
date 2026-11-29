package com.specwithcode.sync

import com.specwithcode.wire.MachineNicknameEntry
import kotlin.test.Test
import kotlin.test.assertEquals
import kotlin.test.assertNull

class MachineNicknameTest {
    @Test fun theNewestStampWinsAcrossMachines() {
        val merged = MachineNickname.merge(
            listOf(
                mapOf("env-1" to MachineNicknameEntry("Old", "2026-11-01T00:00:00.000Z")),
                mapOf("env-1" to MachineNicknameEntry("New", "2026-11-02T00:00:00.000Z"), "env-2" to MachineNicknameEntry("Minis", "2026-11-01T00:00:00.000Z")),
            ),
        )
        assertEquals(mapOf("env-1" to "New", "env-2" to "Minis"), merged)
    }

    @Test fun equalStampsKeepTheGreaterNameSoEveryDeviceAgrees() {
        val stamp = "2026-11-01T00:00:00.000Z"
        val one = MachineNickname.merge(listOf(mapOf("e" to MachineNicknameEntry("Alpha", stamp)), mapOf("e" to MachineNicknameEntry("Beta", stamp))))
        val other = MachineNickname.merge(listOf(mapOf("e" to MachineNicknameEntry("Beta", stamp)), mapOf("e" to MachineNicknameEntry("Alpha", stamp))))
        assertEquals("Beta", one["e"])
        assertEquals(one, other)
    }

    @Test fun anUnreadableStampLosesToAnyRealOne() {
        val merged = MachineNickname.merge(
            listOf(mapOf("e" to MachineNicknameEntry("Real", "2020-01-01T00:00:00.000Z")), mapOf("e" to MachineNicknameEntry("Junk", "not a date"))),
        )
        assertEquals("Real", merged["e"])
    }

    @Test fun resolveUsesTheNicknameThenTheShortNameThenTheId() {
        assertEquals("Studio", MachineNickname.resolve("e", "Sam's MacBook M4MAX", mapOf("e" to "  Studio ")))
        assertEquals("MacBook M4MAX", MachineNickname.resolve("e", "Sam's MacBook M4MAX"))
        // An empty nickname is a reset to the default name.
        assertEquals("MacBook M4MAX", MachineNickname.resolve("e", "Sam's MacBook M4MAX", mapOf("e" to "")))
        assertEquals("e", MachineNickname.resolve("e", " "))
        assertNull(MachineNickname.known("e", ""))
    }

    @Test fun normalizeCollapsesSpacesAndKeepsSixteenUnitsWithoutSplittingACharacter() {
        assertEquals("Build box", MachineNickname.normalize("  Build \n  box "))
        assertEquals("abcdefghijklmnop", MachineNickname.normalize("abcdefghijklmnopqrstuvwxyz"))
        // Fifteen letters and an emoji (two UTF-16 units) is seventeen: the emoji is dropped whole.
        assertEquals("abcdefghijklmno", MachineNickname.normalize("abcdefghijklmno🚀"))
    }
}
