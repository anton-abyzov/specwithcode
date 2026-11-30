package com.specwithcode.sync

import com.specwithcode.sync.TranscriptRow.Kind
import java.io.File
import java.util.Base64

/**
 * Sample replies and files for the `artifacts` scenario, ported from the iPhone's
 * `FixtureArtifacts.swift` and extended for Android: Mermaid diagrams (flowchart, sequence, gantt,
 * pie), a table, a picture embedded by host path, a picture named only by path (the thumbnail
 * fallback), a thread link, enough earlier history that the transcript pages, and the files a
 * reply hands over (a report, notes, a page, a sheet, an SVG, a whiteboard and a PDF) for the file
 * viewer. The files are written to a temporary folder ([folder]) and served from there as `file:`
 * URLs; nothing touches a network.
 */
object FixtureArtifacts {
    /** Where a reply says the files are, as a machine would write the paths. */
    const val HOST_FOLDER = "/Users/sample/project/.specweave/reports/threads"

    const val PICTURE_NAME = "release-checks.png"
    const val SCREENSHOT_NAME = "chat-screenshot.png"
    const val REPORT_NAME = "2026-11-28-android-rendering-review.md"
    const val NOTES_NAME = "notes.md"
    const val PAGE_NAME = "release-dashboard.html"
    const val SHEET_NAME = "release-checks.csv"
    const val SVG_NAME = "release-flow.svg"
    const val BOARD_NAME = "release-plan.excalidraw"
    const val PDF_NAME = "release-checklist.pdf"

    /** Earlier exchanges before the artifacts, so the transcript holds more rows than one page shows. */
    const val EARLIER_PAIRS = 80

    val rows: List<Kind> by lazy {
        val earlier = (1..EARLIER_PAIRS).flatMap { day ->
            listOf(Kind.User("Earlier check-in $day"), Kind.Assistant("Check-in $day: nothing needs you.", streaming = false))
        }
        earlier + artifacts
    }

    private val artifacts: List<Kind> = listOf(
        Kind.Notice("Sample conversation · no live machine or provider"),
        Kind.User("How does a release reach the phone?"),
        Kind.Assistant(
            """
            Here is the release path, from merge to the store.

            ```mermaid
            flowchart TD
              A[PR merged] --> B{CI green?}
              B -- yes --> C[Request release]
              B -- no --> D[Fix and push]
              D --> B
              C --> E[Desktop update]
              C --> F[Phone build]
              F --> G[Store review]
            ```

            And who talks to whom while a build ships:

            ```mermaid
            sequenceDiagram
              participant Dev as Coordinator
              participant CI as GitHub Actions
              participant Store as Play Console
              Dev->>CI: Merge and tag
              CI-->>Dev: Checks passed
              Dev->>Store: Upload build 5
              Store-->>Dev: Processing done
            ```
            """.trimIndent(),
            streaming = false,
        ),
        Kind.User("And the schedule?"),
        Kind.Assistant(
            """
            The release schedule, then where the checks ran.

            ```mermaid
            gantt
              title Release plan
              dateFormat YYYY-MM-DD
              section Build
              Plan :a1, 2026-11-01, 5d
              Build :a2, after a1, 12d
              section Ship
              Review :b1, after a2, 4d
              Ship :b2, after b1, 2d
            ```

            Checks by platform:

            ```mermaid
            pie title Checks by platform
              "Android" : 40
              "macOS" : 25
              "Linux" : 15
              "Windows" : 12
              "Web" : 8
            ```
            """.trimIndent(),
            streaming = false,
        ),
        Kind.User("Which checks ran, and how did they go?"),
        Kind.Assistant(
            """
            | Check | Platform | Result | Notes |
            |---|---|---|---|
            | Unit tests | Android | Passed | `./gradlew test`, 412 tests |
            | Markdown parser | Android | Passed | tables, pictures, diagrams |
            | Mermaid offline | Android | Passed | flowchart, sequence, gantt, pie |
            | Real-device launch | Android | **Pending** | Waiting for the owner |

            ![Checks by day]($HOST_FOLDER/$PICTURE_NAME)

            The release itself is tracked in [Release 3.1 checklist](studio://thread/t-release).
            """.trimIndent(),
            streaming = false,
        ),
        Kind.User("Did you take a screenshot?"),
        Kind.Assistant(
            "Yes. Saved it to `$HOST_FOLDER/$SCREENSHOT_NAME` and the review to [the report]($HOST_FOLDER/$REPORT_NAME).",
            streaming = false,
        ),
        Kind.User("Send me the report and the files."),
        Kind.Assistant(
            """
            Saved the review and the files it refers to:

            - Report: [Android rendering review]($HOST_FOLDER/$REPORT_NAME)
            - Dashboard: [$PAGE_NAME]($HOST_FOLDER/$PAGE_NAME)
            - Checks: [$SHEET_NAME]($HOST_FOLDER/$SHEET_NAME)
            - Diagram: [$SVG_NAME]($HOST_FOLDER/$SVG_NAME)
            - Whiteboard: [$BOARD_NAME]($HOST_FOLDER/$BOARD_NAME)
            - Checklist: [$PDF_NAME]($HOST_FOLDER/$PDF_NAME)
            - Notes: `$HOST_FOLDER/$NOTES_NAME`
            """.trimIndent(),
            streaming = false,
        ),
    )

    private const val PICTURE_PNG =
        "iVBORw0KGgoAAAANSUhEUgAAAPAAAAB4CAIAAABD1OhwAAADhklEQVR42u3d527UQBiG0VwfPdSE9F4JhB7K/dJ7TWGw8Wrt9bIbl7GExBk9F/Dq0/k/E3vPw61nv0rtPi12kvbkZGe4g5Ptg+OBHh9vlTvaenS0Weph2kbaYd6Dw/VS95N+rpW6l7ba60fa3bSVUvtpy/vf8+70Wsr7tnQ7bbHYXq+Fva95t3rN99tN+pI0V2yn12za57TtvJl+W1mfbvbbzJvu9XF6I28qaz3vxvqHXmt517NWk973u5a1knd15V3a8kBXspay3mZdTlocaDLtzeTCQJeS5ou9TrqYNDfQhaTZpFfFzifNlHp57ma5s0nTWS/6nZkqNwE00EADDTTQQAMNNNBAAw000EADDTTQQAMNNNBAAw000EADDTTQQAMNNNBAAw000EADDTTQQAMNNNBAAw000EADDTTQQAMNNNBAAw000EADDTTQQAMNNNBAAw000EADDTTQQAMNNNBAAw000EADDTTQQAMNNNBAAw000EADDTTQQAMNNNBAAw000EADDTTQQAMNNNBAAw000EADDTTQQAMN9L8IOvx5QHcNOrsz0B2CDoUHdHegi3cGuhPQYegB3QXo4TsDHRl0GPGAjgt61J2BjgY6jH1AxwI9/s5ARwAdKjyg24OucmegW4EOlR/QbUBXvzPQDUGHmg/oZqDr3hno2qBDowd0XdDN7gx0DdChxQO6Oug2dwa6EujQ+gFdBXT7OwN9CugQ6QE9HnSsOwM9EnSI+oAeBTrunYH+C+jQwQN6GHQXdwZ6AHTo7AFdBN3dnYEGGmiggQYaaKCBBhpooIEGGmiggQYaaKCBBhpooIEGGmiggQYaaKCBBhpooIEGGmiggQb63wWdjQa6a9DZZqA7BF0cDXR3oIubge4E9PBooLsAPbwZ6MigR40GOi7oUZuBjgZ6/GigY4EevxnoCKCrjAa6Pegqm4FuBbr6aKDbgK6+GeiGoOuOBroZ6Lqbga4NutlooOuCbrYZ6Bqg24wGujroNpuBrgS6/Wigq4BuvxnoU0DHGg30eNCxNgM9EnTc0UCPAh13M9D+KfTXt7++gQYaaKCBBhpooIEGGmiggQYaaKCBBhpooIEGGmiggQYaaKCBBhpooIEGGmiggQYaaKCBBhpooIEGGmiggQYaaKCBBhpooIEGGmiggQYaaKCBBhpooIEGGmiggQYaaKCBBhpooP8H0L8BhIZXVnvbuEMAAAAASUVORK5CYII="

    /** Where the sample files are written; the file viewer reads `file:` URLs only inside it. */
    fun folder(): File = File(System.getProperty("java.io.tmpdir"), "swc-fixture-artifacts")

    /** The local copy of a file a reply names, written on first use, as a `file:` URL. Null for other paths. */
    fun localURL(hostPath: String): String? {
        val name = hostPath.substringAfterLast('/')
        if (hostPath != "$HOST_FOLDER/$name") return null
        val bytes = files[name] ?: return null
        return runCatching {
            val folder = folder().apply { mkdirs() }
            val file = File(folder, name)
            if (!file.isFile || file.length() != bytes.size.toLong()) file.writeBytes(bytes)
            file.toURI().toString()
        }.getOrNull()
    }

    private val files: Map<String, ByteArray> by lazy {
        val png = Base64.getDecoder().decode(PICTURE_PNG)
        mapOf(
            PICTURE_NAME to png,
            SCREENSHOT_NAME to png,
            REPORT_NAME to REPORT.toByteArray(),
            NOTES_NAME to NOTES.toByteArray(),
            PAGE_NAME to PAGE.toByteArray(),
            SHEET_NAME to SHEET.toByteArray(),
            SVG_NAME to SVG.toByteArray(),
            BOARD_NAME to BOARD.toByteArray(),
            PDF_NAME to samplePdf(),
        )
    }

    val REPORT = """
        ---
        title: "Android rendering review"
        thread: "thread:sample-review-1563"
        threadTitle: "Review Android rendering"
        savedAt: "2026-11-28T14:05:00.000Z"
        reviewer: Sample reviewer
        date: 2026-11-28
        status: ship
        areas: [Mermaid, Reports, Sheets, Whiteboards]
        ---

        # Android rendering review

        Diagrams, reports and files now read cleanly on Android. Two small follow-ups remain; neither blocks the release.

        ## Verdict

        Ship it. Every artifact type opens, fits the screen and follows dark mode. Details are in the [release notes](notes.md), the [checks sheet](./release-checks.csv) and [the dashboard](release-dashboard.html). The release itself is tracked in [Release 3.1 checklist](studio://thread/t-release).

        ## What changed

        | Area | Before | After |
        |---|---|---|
        | Mermaid | Raw code block | Diagram, zoomable |
        | Reports | Plain text link | Title, properties, body |
        | Sheets | Plain text link | Table with a header row |
        | Whiteboards | Plain text link | Drawing, zoomable |

        ## Checks

        1. `./gradlew test` passed.
        2. Emulator screenshots in light and dark.
        3. Real-device launch is still pending.

        > The Play Store submission waits for a launch on a real phone.

        - [x] Port the frontmatter parser
        - [x] Render Mermaid offline
        - [ ] Launch on the owner's phone
    """.trimIndent()

    val NOTES = """
        # Notes

        Short notes with no frontmatter. The opening heading becomes the title.

        ---

        A rule between paragraphs stays a rule.
    """.trimIndent()

    val PAGE = """
        <!doctype html>
        <html lang="en">
        <head>
        <meta charset="utf-8">
        <meta name="viewport" content="width=device-width, initial-scale=1">
        <title>Release dashboard</title>
        <style>
          :root { color-scheme: light dark; font-family: system-ui, sans-serif; }
          body { margin: 0; padding: 20px; background: Canvas; color: CanvasText; }
          h1 { font-size: 22px; margin: 0 0 4px; }
          p { color: GrayText; margin: 0 0 16px; }
          .grid { display: grid; grid-template-columns: repeat(auto-fit, minmax(140px, 1fr)); gap: 12px; }
          .card { border: 1px solid rgba(128, 128, 128, 0.3); border-radius: 12px; padding: 14px; }
          .label { font-size: 12px; color: GrayText; }
          .value { font-size: 24px; font-weight: 600; margin-top: 4px; }
        </style>
        </head>
        <body>
        <h1>Release dashboard</h1>
        <p>Build 5 · November 28, 2026</p>
        <div class="grid">
          <div class="card"><div class="label">Checks</div><div class="value">42 / 42</div></div>
          <div class="card"><div class="label">Crash-free</div><div class="value">99.8%</div></div>
          <div class="card"><div class="label">Testers</div><div class="value">12</div></div>
          <div class="card"><div class="label">Review</div><div class="value">Pending</div></div>
        </div>
        <p><a href="https://example.com/release">Release notes on the web</a></p>
        </body>
        </html>
    """.trimIndent()

    val SHEET = """
        Check,Platform,Result,Duration,Notes
        Unit tests,Android,Passed,2m 14s,"./gradlew test, 412 tests"
        Markdown rendering,Android,Passed,48s,
        Mermaid offline,Android,Passed,12s,"flowchart, sequence, gantt, pie"
        Server build,macOS,Passed,1m 03s,
        Web build,macOS,Passed,1m 41s,"vite, 2.1 MB"
        Brand audit,macOS,Passed,9s,
        Real-device launch,Android,Pending,,Waiting for the owner
    """.trimIndent()

    val SVG = """
        <svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 640 220" width="640" height="220">
          <rect width="640" height="220" fill="#f7f7fb"/>
          <g font-family="sans-serif" font-size="16" text-anchor="middle">
            <rect x="20" y="80" width="160" height="60" rx="12" fill="#e8e6ff" stroke="#5b4cf0"/>
            <text x="100" y="116">Merge</text>
            <rect x="240" y="80" width="160" height="60" rx="12" fill="#e8e6ff" stroke="#5b4cf0"/>
            <text x="320" y="116">Build</text>
            <rect x="460" y="80" width="160" height="60" rx="12" fill="#e8e6ff" stroke="#5b4cf0"/>
            <text x="540" y="116">Ship</text>
            <path d="M180 110 H240 M400 110 H460" stroke="#5b4cf0" stroke-width="2"/>
          </g>
        </svg>
    """.trimIndent()

    val BOARD = """
        {
          "type": "excalidraw",
          "version": 2,
          "source": "https://excalidraw.com",
          "elements": [
            {"id":"r1","type":"rectangle","x":40,"y":40,"width":220,"height":90,"angle":0,"strokeColor":"#1e1e1e","backgroundColor":"#a5d8ff","fillStyle":"solid","strokeWidth":2,"roundness":{"type":3},"isDeleted":false,"opacity":100},
            {"id":"t1","type":"text","x":80,"y":72,"width":140,"height":25,"angle":0,"strokeColor":"#1e1e1e","backgroundColor":"transparent","text":"Plan in spec.md","fontSize":20,"fontFamily":1,"textAlign":"center","isDeleted":false,"opacity":100},
            {"id":"d1","type":"diamond","x":340,"y":25,"width":180,"height":120,"angle":0,"strokeColor":"#1e1e1e","backgroundColor":"#ffec99","fillStyle":"solid","strokeWidth":2,"isDeleted":false,"opacity":100},
            {"id":"t2","type":"text","x":385,"y":72,"width":90,"height":25,"angle":0,"strokeColor":"#1e1e1e","backgroundColor":"transparent","text":"Review","fontSize":20,"fontFamily":1,"textAlign":"center","isDeleted":false,"opacity":100},
            {"id":"e1","type":"ellipse","x":600,"y":40,"width":180,"height":90,"angle":0,"strokeColor":"#1e1e1e","backgroundColor":"#b2f2bb","fillStyle":"solid","strokeWidth":2,"isDeleted":false,"opacity":100},
            {"id":"t3","type":"text","x":655,"y":72,"width":70,"height":25,"angle":0,"strokeColor":"#1e1e1e","backgroundColor":"transparent","text":"Ship","fontSize":20,"fontFamily":1,"textAlign":"center","isDeleted":false,"opacity":100},
            {"id":"a1","type":"arrow","x":260,"y":85,"width":80,"height":0,"angle":0,"strokeColor":"#1e1e1e","backgroundColor":"transparent","strokeWidth":2,"points":[[0,0],[80,0]],"endArrowhead":"arrow","isDeleted":false,"opacity":100},
            {"id":"a2","type":"arrow","x":520,"y":85,"width":80,"height":0,"angle":0,"strokeColor":"#1e1e1e","backgroundColor":"transparent","strokeWidth":2,"points":[[0,0],[80,0]],"endArrowhead":"arrow","isDeleted":false,"opacity":100},
            {"id":"f1","type":"freedraw","x":420,"y":190,"width":120,"height":30,"angle":0,"strokeColor":"#e03131","backgroundColor":"transparent","strokeWidth":2,"points":[[0,10],[20,0],[40,20],[60,5],[80,25],[100,8],[120,18]],"isDeleted":false,"opacity":100},
            {"id":"t4","type":"text","x":300,"y":230,"width":360,"height":25,"angle":0,"strokeColor":"#e03131","backgroundColor":"transparent","text":"Hand off if the track runs out","fontSize":18,"fontFamily":1,"textAlign":"center","isDeleted":false,"opacity":100},
            {"id":"gone","type":"rectangle","x":0,"y":0,"width":10,"height":10,"isDeleted":true}
          ],
          "appState": {"viewBackgroundColor": "#ffffff"},
          "files": {}
        }
    """.trimIndent()

    /** A two-page PDF with a text line per page, its cross-reference offsets worked out as it is written. */
    fun samplePdf(): ByteArray {
        fun page(text: String) = "BT /F1 24 Tf 72 700 Td ($text) Tj ET"
        val streams = listOf(page("Release checklist, page 1"), page("Release checklist, page 2"))
        val objects = listOf(
            "<< /Type /Catalog /Pages 2 0 R >>",
            "<< /Type /Pages /Kids [3 0 R 5 0 R] /Count 2 >>",
            "<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Contents 4 0 R /Resources << /Font << /F1 7 0 R >> >> >>",
            "<< /Length ${streams[0].length} >>\nstream\n${streams[0]}\nendstream",
            "<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Contents 6 0 R /Resources << /Font << /F1 7 0 R >> >> >>",
            "<< /Length ${streams[1].length} >>\nstream\n${streams[1]}\nendstream",
            "<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>",
        )
        val out = StringBuilder("%PDF-1.4\n")
        val offsets = objects.mapIndexed { index, body ->
            val offset = out.length
            out.append("${index + 1} 0 obj\n$body\nendobj\n")
            offset
        }
        val xref = out.length
        out.append("xref\n0 ${objects.size + 1}\n0000000000 65535 f \n")
        offsets.forEach { out.append("%010d 00000 n \n".format(it)) }
        out.append("trailer\n<< /Size ${objects.size + 1} /Root 1 0 R >>\nstartxref\n$xref\n%%EOF\n")
        return out.toString().toByteArray(Charsets.US_ASCII)
    }
}
