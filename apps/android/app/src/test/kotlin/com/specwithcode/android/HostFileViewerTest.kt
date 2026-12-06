package com.specwithcode.android

import androidx.compose.ui.text.LinkAnnotation
import com.specwithcode.android.ui.components.MarkdownLinks
import com.specwithcode.android.ui.components.inlineString
import com.specwithcode.android.ui.components.markdown.HostFileLink
import com.specwithcode.android.ui.components.markdown.MarkdownDocument
import com.specwithcode.android.ui.components.markdown.MarkdownProperty
import com.specwithcode.android.ui.components.markdown.MarkdownProperty.Value.Chips
import com.specwithcode.android.ui.components.markdown.MarkdownProperty.Value.Text
import com.specwithcode.android.ui.components.markdown.MarkdownThreadLink
import com.specwithcode.android.ui.components.markdown.isIdentifier
import com.specwithcode.android.ui.files.CsvTable
import com.specwithcode.android.ui.files.ExcalidrawColor
import com.specwithcode.android.ui.files.ExcalidrawScene
import com.specwithcode.android.ui.files.HostFileError
import com.specwithcode.android.ui.files.HostFileFetch
import com.specwithcode.android.ui.files.HostFileSource
import com.specwithcode.android.ui.files.HostFileState
import com.specwithcode.android.ui.files.HostPage
import com.specwithcode.android.ui.files.HostPageRules
import com.specwithcode.android.ui.files.csvColumnWidths
import com.specwithcode.android.ui.files.folderOf
import com.specwithcode.android.ui.files.load
import com.specwithcode.android.ui.files.readable
import com.specwithcode.android.ui.theme.WeaveColors
import com.specwithcode.sync.FixtureArtifacts
import kotlinx.coroutines.test.runTest
import okhttp3.mockwebserver.MockResponse
import okhttp3.mockwebserver.MockWebServer
import okio.Buffer
import org.junit.Test
import java.io.File
import java.nio.file.Files
import java.time.ZoneId
import java.util.Locale
import kotlin.test.assertContains
import kotlin.test.assertEquals
import kotlin.test.assertFailsWith
import kotlin.test.assertFalse
import kotlin.test.assertIs
import kotlin.test.assertNotNull
import kotlin.test.assertNull
import kotlin.test.assertTrue

class HostFileViewerTest {
    private val utc = ZoneId.of("UTC")
    private val us = Locale.US

    // Markdown documents, mirroring reportDocument.test.ts and MarkdownDocumentTests.swift

    private val research = listOf(
        "---",
        "title: Project joining, folder handoff and machine pairing",
        "date: October 19, 2026",
        "source: anton-abyzov/specwithcode origin/main 8358add5d9 (read-only checkout ~/Projects/github/studio-live-activity-base)",
        "installed: M4 1.0.54, M3 1.0.53",
        "status: research and design only, nothing implemented",
        "---",
        "",
        "# Project joining, folder handoff and machine pairing",
        "",
        "**Verdict.** Build three things.",
        "",
        "## 1. The session",
        "",
        "| Field | Value |",
        "|---|---|",
        "| App | Claude desktop |",
    ).joinToString("\n")

    @Test fun frontmatterBecomesTitleAndPropertiesAndTheBodyStaysAsWritten() {
        val document = MarkdownDocument.parse(research, us, utc)
        assertEquals("Project joining, folder handoff and machine pairing", document.title)
        assertEquals(
            listOf(
                MarkdownProperty("Date", Text("October 19, 2026")),
                MarkdownProperty("Source", Text("anton-abyzov/specwithcode origin/main 8358add5d9 (read-only checkout ~/Projects/github/studio-live-activity-base)")),
                MarkdownProperty("Installed", Text("M4 1.0.54, M3 1.0.53")),
                MarkdownProperty("Status", Text("research and design only, nothing implemented")),
            ),
            document.properties,
        )
        assertEquals("**Verdict.** Build three things.\n\n## 1. The session\n\n| Field | Value |\n|---|---|\n| App | Claude desktop |", document.body)
    }

    @Test fun savedReportQuotedValuesListsAndKeysReadAsProperties() {
        val document = MarkdownDocument.parse(
            """
            ---
            title: "Review of PR 877, Suggestion clipboard fix"
            threadTitle: "Review PR 877"
            savedAt: "2026-11-24T16:16:00.739Z"
            head: afa860030f
            areas: [Mermaid, "Reports"]
            owners:
              - Ada
              - 'Persi'
            verdict: ship once the PR Gate runs for real (undraft); no code fix required
            ---

            # PR 877 review at `afa86003`

            ## Verdict
            """.trimIndent(),
            us,
            utc,
        )
        assertEquals("Review of PR 877, Suggestion clipboard fix", document.title)
        assertEquals(listOf("Thread title", "Saved at", "Head", "Areas", "Owners", "Verdict"), document.properties.map { it.label })
        assertEquals(Chips(listOf("Mermaid", "Reports")), document.properties[3].value)
        assertEquals(Chips(listOf("Ada", "Persi")), document.properties[4].value)
        assertTrue(document.body.startsWith("# PR 877 review at `afa86003`"))
    }

    @Test fun theOpeningHeadingNamesThePageAndOneThatDiffersStays() {
        val notes = MarkdownDocument.parse("---\ndate: today\n---\n\n# Notes\n\nBody.")
        assertEquals("Notes", notes.title)
        assertEquals("Body.", notes.body)
        val differs = MarkdownDocument.parse("---\ntitle: A\n---\n\n# B\n\nBody.")
        assertEquals("A", differs.title)
        assertEquals(emptyList(), differs.properties)
        assertEquals("# B\n\nBody.", differs.body)
        // A file with no frontmatter takes its opening heading as the page title.
        val page = MarkdownDocument.page("# Notes\n\nShort notes.\n\n---\n\nA rule stays.")
        assertEquals("Notes", page.title)
        assertEquals("Short notes.\n\n---\n\nA rule stays.", page.body)
    }

    @Test fun richFrontmatterShowsAsYaml() {
        assertEquals(
            MarkdownDocument(null, emptyList(), "~~~~yaml\nmeta:\n  nested: 1\n~~~~\n\nBody."),
            MarkdownDocument.parse("---\nmeta:\n  nested: 1\n---\n\nBody."),
        )
    }

    @Test fun titlesKeepTheirOwnCharacters() {
        assertEquals("The my_module API for Vec<T>", MarkdownDocument.parse("---\ndate: x\n---\n\n# The my_module API for Vec<T>\n\nBody.").title)
        assertEquals("Learn C#", MarkdownDocument.parse("---\ndate: x\n---\n\n# Learn C#\n\nBody.").title)
        assertEquals("Closed", MarkdownDocument.parse("---\ndate: x\n---\n\n# Closed ##\n\nBody.").title)
        val styled = MarkdownDocument.parse("---\ntitle: snake_case_name\n---\n\n# **The** `snake_case_name`\n\nBody.")
        assertEquals("snake_case_name", styled.title)
        assertEquals("# **The** `snake_case_name`\n\nBody.", styled.body)
        assertEquals("snake_case_name", MarkdownDocument.parse("---\ntitle: \"`snake_case_name`\"\n---\n\nBody.").title)
    }

    @Test fun anIndentedCodeBlockOpeningTheBodyKeepsItsIndent() {
        assertEquals("    indented code\n    more", MarkdownDocument.parse("---\ndate: x\n---\n\n    indented code\n    more\n").body)
    }

    @Test fun rulesAroundProseAndFilesWithoutFrontmatterStayAsWritten() {
        for (text in listOf(
            "---\n\nNote: draft only\n\n---\n\n# Real\n\nText",
            "---\n\nJust an intro\n\n---",
            "---\nJust an intro\n---\n",
            "# Title\n\n---\n\nBody.\n",
        )) {
            assertEquals(MarkdownDocument(null, emptyList(), text), MarkdownDocument.parse(text))
        }
    }

    @Test fun keysReadAsWords() {
        assertEquals("Thread title", MarkdownDocument.humanized("threadTitle"))
        assertEquals("Saved at", MarkdownDocument.humanized("saved_at"))
        assertEquals("Head sha", MarkdownDocument.humanized("head-sha"))
        assertEquals("Head SHA", MarkdownDocument.humanized("headSHA"))
        assertEquals("Review cycle", MarkdownDocument.humanized("review_cycle"))
        assertEquals("URL", MarkdownDocument.humanized("URL"))
        assertEquals("Status", MarkdownDocument.humanized("status"))
    }

    @Test fun aThreadIdAndItsTitleBecomeOneLinkAndDatesReadAsWords() {
        val fields = listOf(
            MarkdownProperty("Thread", Text("thread:delegated-task:command%3Amcp%3Aa1")),
            MarkdownProperty("Thread title", Text("Review PR 877")),
            MarkdownProperty("Saved at", Text("2026-11-24T16:16:00.739Z")),
            MarkdownProperty("Date", Text("2026-11-24")),
            MarkdownProperty("Head", Text("afa860030f")),
        )
        val shaped = MarkdownDocument.shaped(fields, us, utc)
        assertEquals(listOf("Thread", "Saved at", "Date", "Head"), shaped.map { it.label })
        val link = (shaped[0].value as Text).markdown
        assertTrue(link.startsWith("[Review PR 877](studio://thread/"), link)
        val url = link.substringAfter("(").removeSuffix(")")
        assertContains(assertNotNull(MarkdownThreadLink.route(url)).threadIds, "thread:delegated-task:command%3Amcp%3Aa1")
        assertEquals(Text("November 24, 2026 at 4:16 PM"), shaped[1].value)
        assertEquals(Text("November 24, 2026"), shaped[2].value)
        assertEquals(Text("afa860030f"), shaped[3].value)
    }

    @Test fun valuesThatOnlyLookLikeDatesOrIdsStayAsWritten() {
        assertEquals("2026-02-31", MarkdownDocument.readableDate("2026-02-31", us, utc))
        assertEquals("2026-11-24 release", MarkdownDocument.readableDate("2026-11-24 release", us, utc))
        assertEquals("v2026-11-24", MarkdownDocument.readableDate("v2026-11-24", us, utc))
        assertEquals("2026-02-31T10:00:00Z", MarkdownDocument.readableDate("2026-02-31T10:00:00Z", us, utc))
        assertEquals("November 24, 2026 at 6:16 PM", MarkdownDocument.readableDate("2026-11-24T16:16+0000", us, ZoneId.of("Europe/Kyiv")))
        for (value in listOf("the review one", "general-discussion", "1498-iphone-rendering", "https://example.com/t/1", "thread:", "handoff:")) {
            assertEquals(listOf(MarkdownProperty("Thread", Text(value))), MarkdownDocument.shaped(listOf(MarkdownProperty("Thread", Text(value))), us, utc))
        }
        val uuid = "0f9c2b9e-5a51-4c55-9d1e-7b2f1d1e2a3b"
        assertEquals(
            listOf(MarkdownProperty("Thread", Text("[Open thread](studio://thread/$uuid)"))),
            MarkdownDocument.shaped(listOf(MarkdownProperty("Thread", Text(uuid))), us, utc),
        )
        // A thread continued on another machine carries a `handoff:` ID.
        val continued = MarkdownDocument.shaped(
            listOf(MarkdownProperty("Thread", Text("handoff:9f2c41d07ab3")), MarkdownProperty("Thread title", Text("Ship build 57"))),
            us,
            utc,
        )
        assertEquals(listOf(MarkdownProperty("Thread", Text("[Ship build 57](studio://thread/handoff%3A9f2c41d07ab3)"))), continued)
        assertContains(assertNotNull(MarkdownThreadLink.route("studio://thread/handoff%3A9f2c41d07ab3")).threadIds, "handoff:9f2c41d07ab3")
        // A title with brackets cannot break the link.
        assertEquals("[a b c](studio://thread/thread%3Ax%28y%29)", MarkdownDocument.threadLink("thread:x(y)", "a[b]c"))
        assertFalse(isIdentifier("[ReviewPR877clipboardfix](studio://thread/thread%3Aabc)"))
        assertTrue(isIdentifier("afa860030f4789c75f5319252ee4aac1d4f2357a"))
    }

    @Test fun theSampleReportReadsAsADocument() {
        val document = MarkdownDocument.page(FixtureArtifacts.REPORT, us, utc)
        assertEquals("Android rendering review", document.title)
        assertEquals(listOf("Thread", "Saved at", "Reviewer", "Date", "Status", "Areas"), document.properties.map { it.label })
        assertEquals(Text("[Release 3.1 checklist](studio://thread/thread%3Asample-review-1563)"), document.properties[0].value)
        assertEquals(Text("November 28, 2026"), document.properties[3].value)
        val notes = MarkdownDocument.page(FixtureArtifacts.NOTES)
        assertEquals("Notes", notes.title)
    }

    // Links in reports and replies

    @Test fun aReportsRelativeLinksOpenTheFilesBesideIt() {
        val report = "/Users/me/work/.specweave/reports/review.md"
        val text = """
            See [notes](notes.md), [spec](../increments/0042/spec.md#scope), [site](https://example.com), [top](#verdict), [abs](/tmp/a.md) and [img](./pic.png).
            ```
            [inside](notes.md)
            ```
            [above root](../../../../../../x.md) and [folder](My%20Notes/plan.md) and [titled](notes.md "Notes")
        """.trimIndent()
        val resolved = HostFileLink.resolvingRelativeLinks(text, report)
        assertContains(resolved, "[notes](/Users/me/work/.specweave/reports/notes.md)")
        assertContains(resolved, "[spec](/Users/me/work/.specweave/increments/0042/spec.md#scope)")
        assertContains(resolved, "[site](https://example.com)")
        assertContains(resolved, "[top](#verdict)")
        assertContains(resolved, "[abs](/tmp/a.md)")
        assertContains(resolved, "[img](/Users/me/work/.specweave/reports/pic.png)")
        assertContains(resolved, "```\n[inside](notes.md)\n```")
        assertContains(resolved, "[above root](../../../../../../x.md)")
        assertContains(resolved, "[folder](/Users/me/work/.specweave/reports/My%20Notes/plan.md)")
        assertContains(resolved, "[titled](/Users/me/work/.specweave/reports/notes.md \"Notes\")")
        // A folder name with a literal percent sign keeps it.
        assertEquals("[n](/tmp/100%25 done/notes.md)".replace(" ", "%20"), HostFileLink.resolvingRelativeLinks("[n](notes.md)", "/tmp/100% done/r.md"))
        assertEquals("/tmp/100% done/notes.md", HostFileLink.pathForTarget("/tmp/100%25%20done/notes.md"))
        assertEquals("/Users/me/work/.specweave/reports/My Notes/plan.md", HostFileLink.pathForTarget("/Users/me/work/.specweave/reports/My%20Notes/plan.md"))
    }

    @Test fun backtickedHostPathsAreTappableOnlyWithAFileHandler() {
        val opened = mutableListOf<String>()
        val links = MarkdownLinks(onOpenFile = { opened += it })
        val text = "Saved to `/Users/me/report.md`, see `npm test` and `/etc/thing` and `../up/a.md`."
        val styled = inlineString(text, WeaveColors.Light, links)
        val annotations = styled.getLinkAnnotations(0, styled.length)
        assertEquals(1, annotations.size)
        val clickable = assertIs<LinkAnnotation.Clickable>(annotations[0].item)
        clickable.linkInteractionListener!!.onClick(clickable)
        assertEquals(listOf("/Users/me/report.md"), opened)
        assertTrue(inlineString(text, WeaveColors.Light).getLinkAnnotations(0, styled.length).isEmpty())
        // A linked file opens too; a relative one stays text.
        val linked = inlineString("[r](/Users/me/report.md) and [x](notes.md)", WeaveColors.Light, links)
        assertEquals(1, linked.getLinkAnnotations(0, linked.length).size)
    }

    @Test fun aThreadLinkCarriesTheLabelTheReaderTapped() {
        val opened = mutableListOf<Pair<String, String?>>()
        val links = MarkdownLinks(onOpenThread = { url, label -> opened += url to label })
        // A titled link and a stale ID used twice: each tap names its own label.
        val text = "[First](studio://thread/old \"A title\") then [Second](studio://thread/old) and <studio://thread/old>"
        val styled = inlineString(text, WeaveColors.Light, links)
        styled.getLinkAnnotations(0, styled.length).forEach { range ->
            val clickable = assertIs<LinkAnnotation.Clickable>(range.item)
            clickable.linkInteractionListener!!.onClick(clickable)
        }
        assertEquals("First", opened.first().second)
        assertEquals("studio://thread/old", opened.first().first)
        assertEquals("Second", opened[1].second)
        // A bare link has no label of its own.
        if (opened.size > 2) assertEquals(null, opened[2].second)
    }

    // Sheets

    @Test fun csvParsesQuotedFieldsAndPadsRows() {
        val table = CsvTable.parse("\uFEFFName,Note,Count\n\"Smith, J\",\"said \"\"hi\"\"\n twice\",3\r\nShort\r\n\nLast,,10\n")
        assertEquals(listOf("Name", "Note", "Count"), table.header)
        assertEquals(
            listOf(listOf("Smith, J", "said \"hi\"\n twice", "3"), listOf("Short", "", ""), listOf("Last", "", "10")),
            table.rows,
        )
        assertFalse(table.truncated)
        assertTrue(table.isNumeric(2))
        assertFalse(table.isNumeric(0))
        assertEquals(listOf(listOf("a", "b")), CsvTable.parse("x\ty\na\tb", separator = '\t').rows)
    }

    @Test fun csvNumbersAreWhatSwiftReadsAsNumbers() {
        for (value in listOf("12", "-3.5", "1e3", ".5", "1,200", "45%")) {
            assertTrue(CsvTable(listOf("n"), listOf(listOf(value)), false).isNumeric(0), value)
        }
        for (value in listOf("12d", "5f", " 7", "0x1F", "1.2.3", "Passed")) {
            assertFalse(CsvTable(listOf("n"), listOf(listOf(value)), false).isNumeric(0), value)
        }
    }

    @Test fun oneRaggedRowCannotWidenEveryRow() {
        val wide = (1..5_000).joinToString(",") { "c$it" }
        val table = CsvTable.parse("a,b\n$wide\n1,2")
        assertEquals(listOf("1", "2"), table.rows.last().take(2))
        assertEquals(CsvTable.MAX_COLUMNS, table.header.size)
        assertTrue(table.rows.all { it.size == CsvTable.MAX_COLUMNS })
        assertTrue(table.truncated)
    }

    @Test fun csvKeepsAtMostTheRowLimit() {
        val text = (0..30).joinToString("\n") { "row$it,$it" }
        val table = CsvTable.parse(text, maxRows = 10)
        assertEquals(10, table.rows.size)
        assertTrue(table.truncated)
        assertEquals(listOf("row0", "0"), table.header)
        val sample = CsvTable.parse(FixtureArtifacts.SHEET)
        assertEquals(listOf("Check", "Platform", "Result", "Duration", "Notes"), sample.header)
        assertEquals(7, sample.rows.size)
        assertEquals("./gradlew test, 412 tests", sample.rows[0][4])
        assertEquals(5, csvColumnWidths(sample).size)
    }

    // Whiteboards

    @Test fun excalidrawDecodesLiveElementsAndSkipsTheRest() {
        val scene = assertNotNull(ExcalidrawScene.decode(FixtureArtifacts.BOARD))
        assertEquals(10, scene.elements.size)
        assertEquals("#ffffff", scene.background)
        val arrow = scene.elements.first { it.kind == ExcalidrawScene.Element.Kind.Arrow }
        assertTrue(arrow.endArrow)
        assertFalse(arrow.startArrow)
        assertEquals(2, arrow.points.size)
        assertTrue(scene.elements.first().rounded)
        assertEquals("Plan in spec.md", scene.elements[1].text)
        val bounds = assertNotNull(scene.bounds)
        assertTrue(bounds.minX < 40 && bounds.maxX > 780 && bounds.maxY > 255)
        assertNull(ExcalidrawScene.decode("not json"))
        assertNull(ExcalidrawScene.decode("{\"type\":\"excalidraw\"}"))
        val odd = assertNotNull(ExcalidrawScene.decode("""{"elements":[{"type":"image"},{"type":"frame"},{"type":"text","text":"x","opacity":250,"strokeWidth":0}]}"""))
        assertEquals(1, odd.elements.size)
        assertEquals(1.0, odd.elements[0].opacity)
        assertEquals(0.5, odd.elements[0].strokeWidth)
    }

    @Test fun excalidrawCapsElementsAndPoints() {
        val many = (1..(ExcalidrawScene.MAX_ELEMENTS + 50)).joinToString(",") { """{"type":"rectangle","x":$it,"y":0,"width":1,"height":1}""" }
        assertEquals(ExcalidrawScene.MAX_ELEMENTS, assertNotNull(ExcalidrawScene.decode("""{"elements":[$many]}""")).elements.size)
        val points = (1..60_000).joinToString(",") { "[$it,0]" }
        val heavy = """{"elements":[{"type":"freedraw","points":[$points]},{"type":"line","points":[$points]}]}"""
        // The second drawing would pass the point budget, so it is left out.
        assertEquals(1, assertNotNull(ExcalidrawScene.decode(heavy)).elements.size)
    }

    @Test fun excalidrawColoursInvertForDarkMode() {
        assertEquals(Triple(1.0, 1.0, 1.0), ExcalidrawColor.rgb("white"))
        assertEquals(Triple(1.0, 0.0, 0.0), ExcalidrawColor.rgb("#f00"))
        assertEquals(ExcalidrawColor.rgb("#a5d8ff"), ExcalidrawColor.rgb("#a5d8ffcc"))
        assertNull(ExcalidrawColor.rgb("transparent"))
        assertNull(ExcalidrawColor.rgb("#zzzzzz"))
        val ink = ExcalidrawColor.darkened(assertNotNull(ExcalidrawColor.rgb("#1e1e1e")))
        assertTrue(ink.first > 0.8, "dark ink turns light")
    }

    // Fetching

    @Test fun textFetchAsksForARangeAndCutsWhatTheServerOverSends() = runTest {
        MockWebServer().use { server ->
            server.enqueue(MockResponse().setResponseCode(206).setBody("hello"))
            server.enqueue(MockResponse().setResponseCode(200).setBody("x".repeat(40)))
            server.enqueue(MockResponse().setResponseCode(416))
            server.enqueue(MockResponse().setResponseCode(404))
            val fetch = HostFileFetch(fixtureFolder = null)
            val url = server.url("/file.md").toString()
            assertEquals("hello", fetch.text(url, limit = 10))
            assertEquals("bytes=0-10", server.takeRequest().getHeader("Range"))
            // A server that ignores the range: only the limit is kept, with a note.
            val cut = fetch.text(url, limit = 10)
            assertTrue(cut.startsWith("xxxxxxxxxx\n\n…"), cut)
            assertEquals("", fetch.text(url, limit = 10))
            assertFailsWith<HostFileError> { fetch.text(url, limit = 10) }
            assertNull(server.takeRequest().getHeader("Cookie"))
        }
    }

    @Test fun aPageIsFetchedFromItsSignedUrlAndNeverFollowsARedirect() = runTest {
        MockWebServer().use { machine ->
            MockWebServer().use { elsewhere ->
                machine.enqueue(MockResponse().setResponseCode(200).setBody("<p>Report</p>"))
                machine.enqueue(MockResponse().setResponseCode(302).setHeader("Location", elsewhere.url("/page.html")))
                machine.enqueue(MockResponse().setResponseCode(301).setHeader("Location", elsewhere.url("/notes.md")))
                val cache = Files.createTempDirectory("cache").toFile()
                val source = HostFileSource(url = { machine.url("/media$it?sig=1").toString() }, fixtureFolder = null, cacheFolder = cache)
                val page = assertIs<HostFileState.Page>(load("/r/report.html", source)).page
                assertEquals(HostPage.Remote(machine.url("/media/r/report.html?sig=1").toString(), "<p>Report</p>"), page)
                assertIs<HostFileState.Failed>(load("/r/moved.html", source))
                assertIs<HostFileState.Failed>(load("/r/notes.md", source))
                assertEquals(3, machine.requestCount)
                assertEquals(0, elsewhere.requestCount)
                cache.deleteRecursively()
            }
        }
    }

    @Test fun aFetchedPageIsServedWithItsWholePolicyInTheHeader() {
        val policy = HostPageRules.policy("https://machine.example:3773/media/abc?sig=1")
        val header = HostPageRules.headers(policy).getValue("Content-Security-Policy")
        assertEquals("$policy; sandbox allow-scripts", header)
        assertTrue(header.startsWith("default-src https://machine.example:3773 "), header)
        assertFalse(header.contains("$"), header)
    }

    @Test fun downloadsRefuseFilesPastTheLimit() = runTest {
        MockWebServer().use { server ->
            server.enqueue(MockResponse().setBody(Buffer().write(ByteArray(64))))
            server.enqueue(MockResponse().setBody(Buffer().write(ByteArray(8))))
            val folder = Files.createTempDirectory("pdf").toFile()
            val fetch = HostFileFetch(fixtureFolder = null)
            assertFailsWith<HostFileError> { fetch.download(server.url("/a.pdf").toString(), File(folder, "a.pdf"), limit = 16) }
            assertEquals(8, fetch.download(server.url("/b.pdf").toString(), File(folder, "b.pdf"), limit = 16).length())
            folder.deleteRecursively()
        }
    }

    @Test fun onlyTheSampleFolderIsReadFromThePhone() = runTest {
        val folder = Files.createTempDirectory("fixtures").toFile()
        val inside = File(folder, "notes.md").apply { writeText("# Notes") }
        val outside = Files.createTempFile("secret", ".md").toFile().apply { writeText("secret") }
        val fetch = HostFileFetch(fixtureFolder = folder)
        assertEquals("# Notes", fetch.text(inside.toURI().toString()))
        assertFailsWith<HostFileError> { fetch.text(outside.toURI().toString()) }
        assertFailsWith<HostFileError> { fetch.text("file://${folder.path}/../${outside.name}") }
        assertFailsWith<HostFileError> { HostFileFetch(fixtureFolder = null).text(inside.toURI().toString()) }
        assertFailsWith<HostFileError> { fetch.text("ftp://example.com/a.md") }
        folder.deleteRecursively()
        outside.delete()
    }

    @Test fun everySampleFileLoadsIntoItsView() = runTest {
        val cache = Files.createTempDirectory("cache").toFile()
        val source = HostFileSource(url = { FixtureArtifacts.localURL(it) }, fixtureFolder = FixtureArtifacts.folder(), cacheFolder = cache)
        fun path(name: String) = "${FixtureArtifacts.HOST_FOLDER}/$name"
        val report = assertIs<HostFileState.Markdown>(load(path(FixtureArtifacts.REPORT_NAME), source))
        // Relative links now name the files beside the report.
        assertContains(report.text, "[release notes](${FixtureArtifacts.HOST_FOLDER}/notes.md)")
        assertContains(report.text, "[checks sheet](${FixtureArtifacts.HOST_FOLDER}/release-checks.csv)")
        assertIs<HostFileState.Markdown>(load(path(FixtureArtifacts.NOTES_NAME), source))
        val page = assertIs<HostFileState.Page>(load(path(FixtureArtifacts.PAGE_NAME), source))
        assertContains(assertIs<HostPage.Inline>(page.page).html, "Release dashboard")
        assertIs<HostFileState.Sheet>(load(path(FixtureArtifacts.SHEET_NAME), source))
        assertContains(assertIs<HostFileState.Svg>(load(path(FixtureArtifacts.SVG_NAME), source)).svg, "<svg")
        assertIs<HostFileState.Whiteboard>(load(path(FixtureArtifacts.BOARD_NAME), source))
        assertIs<HostFileState.Picture>(load(path(FixtureArtifacts.PICTURE_NAME), source))
        // Not a viewable kind, not on the machine, and no machine.
        assertEquals("This kind of file can't be shown here.", assertIs<HostFileState.Failed>(load("/Users/sample/a.docx", source)).message)
        assertEquals("This file is on a machine that isn't connected.", assertIs<HostFileState.Failed>(load(path("missing.md"), source)).message)
        val offline = HostFileSource(url = { null }, fixtureFolder = null, cacheFolder = cache)
        assertEquals("This file is on a machine that isn't connected.", assertIs<HostFileState.Failed>(load(path("notes.md"), offline)).message)
        // A live machine never gets to name a local file.
        val hostile = HostFileSource(url = { File("/etc/hosts").toURI().toString() }, fixtureFolder = FixtureArtifacts.folder(), cacheFolder = cache)
        assertEquals(HostFileError.Missing.message, assertIs<HostFileState.Failed>(load("/etc/hosts.txt", hostile)).message)
        cache.deleteRecursively()
    }

    @Test fun theSamplePdfHasAValidCrossReference() {
        val pdf = String(FixtureArtifacts.samplePdf(), Charsets.US_ASCII)
        assertTrue(pdf.startsWith("%PDF-1.4\n") && pdf.endsWith("%%EOF\n"))
        val startxref = pdf.substringAfter("startxref\n").substringBefore('\n').toInt()
        assertTrue(pdf.substring(startxref).startsWith("xref\n0 8\n"))
        val offsets = pdf.substring(startxref).lines().drop(3).take(7).map { it.take(10).toInt() }
        offsets.forEachIndexed { index, offset -> assertTrue(pdf.substring(offset).startsWith("${index + 1} 0 obj"), "object ${index + 1}") }
    }

    // Pages

    @Test fun pagesStayOnThemselvesAndOnlyTappedWebLinksLeave() {
        val start = "https://machine.example:3773/media/abc?sig=1"
        assertTrue(HostPageRules.sameDocument("$start#section", start))
        assertFalse(HostPageRules.sameDocument("https://machine.example:3773/media/other", start))
        assertTrue(HostPageRules.opensOutside("https://example.com/a", start, gesture = true))
        assertFalse(HostPageRules.opensOutside("https://example.com/a", start, gesture = false))
        assertTrue(HostPageRules.opensOutside("mailto:a@example.com", start, gesture = true))
        assertFalse(HostPageRules.opensOutside("intent://scan/#Intent;scheme=zxing;end", start, gesture = true))
        assertFalse(HostPageRules.opensOutside("javascript:alert(1)", start, gesture = true))
        assertFalse(HostPageRules.opensOutside("file:///data/data/x", start, gesture = true))
        // Another file on the machine needs its own signed URL; the page cannot open it.
        assertFalse(HostPageRules.opensOutside("https://machine.example:3773/media/other", start, gesture = true))
        assertTrue(HostPageRules.opensOutside("https://example.com/release", "about:blank", gesture = true))
    }

    @Test fun aPageLoadsOnlyItsOwnHostsPicturesAndNoFramesOrPosts() {
        val start = "https://machine.example:3773/media/abc?sig=1"
        val own = "https://machine.example:3773/media/logo.png"
        assertTrue(HostPageRules.allowsSubresource(own, start, "GET", mapOf("Accept" to "image/webp,*/*")))
        assertTrue(HostPageRules.allowsSubresource(own, start, "GET", null))
        assertTrue(HostPageRules.allowsSubresource("data:image/png;base64,AA==", start, "GET", null))
        // A script's background fetch to another host: empty destination, accepts anything.
        assertFalse(HostPageRules.allowsSubresource("https://tracker.example/beacon", start, "GET", mapOf("Accept" to "*/*")))
        assertFalse(HostPageRules.allowsSubresource("https://machine.example:9999/x.png", start, "GET", null))
        assertFalse(HostPageRules.allowsSubresource("http://machine.example:3773/x.png", start, "GET", null))
        // A sample page loaded as data has no host: nothing from the network.
        assertFalse(HostPageRules.allowsSubresource("https://example.com/x.png", "about:blank", "GET", null))
        assertFalse(HostPageRules.allowsSubresource(own, start, "POST", mapOf("Accept" to "*/*")))
        assertFalse(HostPageRules.allowsSubresource(own, start, "GET", mapOf("Accept" to "text/html,application/xhtml+xml")))
        assertFalse(HostPageRules.allowsSubresource(own, start, "GET", mapOf("Sec-Fetch-Dest" to "iframe")))
        assertTrue(HostPageRules.sameOrigin("https://Machine.example/a", "https://machine.example:443/b"))
        assertFalse(HostPageRules.sameOrigin("file:///etc/hosts", "file:///etc/x"))
    }

    @Test fun aPageRunsUnderAPolicyThatKeepsItOnItsOwnHost() {
        val policy = HostPageRules.policy("https://Machine.example:3773/media/abc?sig=1")
        assertContains(policy, "default-src https://machine.example:3773 data: blob:")
        assertContains(policy, "connect-src https://machine.example:3773 wss://machine.example:3773;")
        for (part in listOf("frame-src 'none'", "object-src 'none'", "form-action 'none'", "base-uri 'none'")) assertContains(policy, part)
        assertEquals("http://machine.example:80", HostPageRules.origin("http://machine.example/a"))
        // A sample page has no host: nothing from the network.
        assertContains(HostPageRules.policy(null), "connect-src 'none';")
        assertFalse(HostPageRules.policy(null).contains("http"))
        // The policy comes before anything the page runs, after its doctype.
        val meta = "<head><meta http-equiv=\"Content-Security-Policy\" content=\"a 'b'\"></head>"
        assertEquals("<!DOCTYPE html>$meta<script>x()</script>", HostPageRules.withPolicy("<!DOCTYPE html><script>x()</script>", "a 'b'"))
        assertEquals("$meta<!-- <head> --><head><title>t</title>", HostPageRules.withPolicy("<!-- <head> --><head><title>t</title>", "a 'b'"))
        assertEquals("$meta<p>", HostPageRules.withPolicy("\uFEFF<p>", "a 'b'"))
    }

    @Test fun headerAndTextHelpers() {
        assertEquals("/Users/me/reports", folderOf("/Users/me/reports/a.md"))
        assertEquals("/a.md", folderOf("/a.md"))
        assertEquals("{\n    \"a\": 1\n}", readable("{\"a\":1}", "/x/data.json"))
        assertEquals("{not json", readable("{not json", "/x/data.json"))
        assertEquals("{\"a\":1}", readable("{\"a\":1}", "/x/data.txt"))
    }
}
