package com.specwithcode.sync

import java.io.File
import java.nio.file.Files
import java.time.Instant
import kotlin.test.AfterTest
import kotlin.test.Test
import kotlin.test.assertEquals
import kotlin.test.assertFalse
import kotlin.test.assertNull
import kotlin.test.assertTrue

class FleetCacheTest {
    private val dir: File = Files.createTempDirectory("fleet-cache").toFile()

    @AfterTest fun cleanUp() {
        dir.deleteRecursively()
    }

    @Test fun everythingSurvivesANewInstance() {
        val seen = Instant.parse("2026-11-28T10:00:00Z")
        FleetCache(dir).apply {
            setLastSeen(seen, "env-1")
            saveSnapshot(TestData.shell(sequence = 5), "env-1")
            setLabels(mapOf("env-2" to "Minis"))
            addHome("env-1")
            setAideEnabled(true, "env-1")
        }
        val again = FleetCache(dir)
        val cached = again.cached("env-1")
        assertEquals(5, cached.snapshot?.snapshotSequence)
        assertEquals(seen, cached.lastSeenAt)
        assertEquals(true, cached.aideEnabled)
        assertEquals(mapOf("env-2" to "Minis"), again.labels())
        assertEquals(setOf("env-1"), again.savedHome())
    }

    @Test fun dismissingForgetsTheMachineAndPairingByHandUndoesIt() {
        val cache = FleetCache(dir)
        cache.setLastSeen(Instant.now(), "env-1")
        cache.saveSnapshot(TestData.shell(), "env-1")
        cache.addHome("env-1")
        cache.dismiss("env-1")
        assertTrue("env-1" in cache.dismissed())
        assertNull(cache.cached("env-1").snapshot)
        assertNull(cache.cached("env-1").lastSeenAt)
        assertFalse("env-1" in cache.home())
        // A thread list arriving after the removal is not kept.
        cache.saveSnapshot(TestData.shell(), "env-1")
        assertNull(cache.cached("env-1").snapshot)
        cache.undismiss("env-1")
        assertFalse("env-1" in FleetCache(dir).dismissed())
    }

    @Test fun homeIsUnsetUntilChosenAndABrokenFileReadsAsEmpty() {
        assertNull(FleetCache(dir).savedHome())
        File(dir, "fleet.json").apply { parentFile.mkdirs(); writeText("{not json") }
        val cache = FleetCache(dir)
        assertEquals(emptySet(), cache.dismissed())
        cache.setHome(setOf("env-9"))
        assertEquals(setOf("env-9"), FleetCache(dir).savedHome())
    }

    @Test fun anIdWithSlashesStaysInsideTheShellsFolder() {
        val cache = FleetCache(dir)
        cache.saveSnapshot(TestData.shell(), "../escape/env")
        assertEquals(1, File(dir, "shells").listFiles()?.size)
        assertFalse(File(dir.parentFile, "escape").exists())
    }
}
