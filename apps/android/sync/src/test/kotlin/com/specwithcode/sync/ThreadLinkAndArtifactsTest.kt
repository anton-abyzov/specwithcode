package com.specwithcode.sync

import com.specwithcode.sync.ThreadLinkResolver.Machine
import com.specwithcode.sync.ThreadLinkResolver.Resolution
import com.specwithcode.sync.ThreadLinkResolver.Thread
import com.specwithcode.sync.TranscriptRow.Kind
import kotlinx.coroutines.test.TestScope
import kotlinx.coroutines.test.runTest
import org.junit.Test
import java.io.File
import java.net.URI
import kotlin.test.assertEquals
import kotlin.test.assertFailsWith
import kotlin.test.assertNotNull
import kotlin.test.assertNull
import kotlin.test.assertTrue

class ThreadLinkAndArtifactsTest {
    private val local = Machine("env-a", listOf(Thread("t1", "Fix login", false), Thread("gone", "Old", true), Thread("dup1", "Same", false)))
    private val remote = Machine("env-b", listOf(Thread("w1", "Worker", false), Thread("dup2", "Same", false), Thread("tomb", "Tomb", true)))

    private fun resolve(candidates: List<String>, environmentId: String? = null, titles: List<String> = candidates, machines: List<Machine> = listOf(local, remote)) =
        ThreadLinkResolver.resolve(candidates, environmentId, titles, origin = "env-a", machines = machines)

    @Test fun resolvesByIdLocalFirstThenOtherMachines() {
        assertEquals(Resolution.Found(ThreadRef("env-a", "t1")), resolve(listOf("t1")))
        // A coordinator's worker on another machine, linked bare.
        assertEquals(Resolution.Found(ThreadRef("env-b", "w1")), resolve(listOf("w1")))
        assertEquals(Resolution.Deleted, resolve(listOf("gone")))
        assertEquals(Resolution.Deleted, resolve(listOf("tomb")))
    }

    @Test fun titlesCountOnlyWhenOneThreadHasThem() {
        assertEquals(Resolution.Found(ThreadRef("env-a", "t1")), resolve(listOf("Fix login")))
        // "Same" is on both machines: local wins before the fleet-wide search.
        assertEquals(Resolution.Found(ThreadRef("env-a", "dup1")), resolve(listOf("Same")))
        assertEquals(Resolution.Missing, resolve(listOf("Nothing")))
    }

    @Test fun aNamedMachineIsNeverLeft() {
        assertEquals(Resolution.Missing, resolve(listOf("t1"), environmentId = "env-b"))
        assertEquals(Resolution.UnpairedMachine, resolve(listOf("t1"), environmentId = "6f1c1a52-9b7e-4d55-8f0e-0c3b1f2a9d11"))
        // A first segment that is not a machine ID is a title with a slash.
        assertEquals(Resolution.Missing, resolve(listOf("x"), environmentId = "release", titles = listOf("release/x")))
    }

    @Test fun unloadedMachinesStillLoad() {
        val loading = Machine("env-c", null)
        assertEquals(Resolution.StillLoading, resolve(listOf("nope"), machines = listOf(local, loading)))
        // The origin machine has not answered: open the link and let the chat show its state.
        assertEquals(Resolution.Found(ThreadRef("env-a", "nope")), resolve(listOf("nope"), machines = listOf(Machine("env-a", null))))
    }

    private fun TestScope.make(scenario: FixtureScenario): Pair<AppModel, FixtureEngine> {
        val engine = FixtureEngine(scenario, scope = this)
        engine.latencyMs = 0
        engine.streamDelayMs = 0
        return AppModel(engine) to engine
    }

    @Test fun appModelOpensThreadLinksFromTheSampleLists() = runTest {
        val (model, _) = make(FixtureScenario.Default)
        assertEquals(ThreadRef("env-studio-mac", "t-release"), model.openThreadLink("t-release", null, origin = "env-build-box"))
        assertEquals(ThreadRef("env-studio-mac", "t-release"), model.openThreadLink("nope", null, label = "Release 3.1 checklist", origin = "env-studio-mac"))
        val error = assertFailsWith<SyncError.SendBlocked> { model.openThreadLink("nope", null, origin = "env-studio-mac") }
        assertTrue(error.reason.startsWith("This thread is not available"))
    }

    @Test fun artifactsScenarioShowsDiagramsTablePicturesAndALongHistory() = runTest {
        val (model, engine) = make(FixtureScenario.Artifacts)
        val session = model.session(ChatTarget.Thread(ThreadRef("env-studio-mac", "t-verify-gate")))
        engine.open(session)
        val markdown = session.rows.mapNotNull { (it.kind as? Kind.Assistant)?.markdown }
        assertTrue(session.rows.size > 150, "More rows than one transcript page")
        assertEquals(4, markdown.sumOf { Regex("```mermaid").findAll(it).count() })
        assertTrue(markdown.any { "|---|" in it })
        assertTrue(markdown.any { "![Checks by day](${FixtureArtifacts.HOST_FOLDER}/${FixtureArtifacts.PICTURE_NAME})" in it })
        assertTrue(markdown.any { "](studio://thread/t-release)" in it })

        val url = assertNotNull(engine.hostFileURL("${FixtureArtifacts.HOST_FOLDER}/${FixtureArtifacts.PICTURE_NAME}", thumbnail = false, session.id))
        val bytes = File(URI(url)).readBytes()
        assertEquals(listOf(0x89, 'P'.code, 'N'.code, 'G'.code), bytes.take(4).map { it.toInt() and 0xFF })
        assertNull(engine.hostFileURL("/etc/passwd.png", thumbnail = false, session.id))
        assertNotNull(engine.hostFileURL("${FixtureArtifacts.HOST_FOLDER}/${FixtureArtifacts.REPORT_NAME}", thumbnail = false, session.id))
        assertNull(engine.hostFileURL("${FixtureArtifacts.HOST_FOLDER}/missing.md", thumbnail = false, session.id))
        assertNull(engine.hostFileURL("/elsewhere/${FixtureArtifacts.REPORT_NAME}", thumbnail = false, session.id))
    }
}
