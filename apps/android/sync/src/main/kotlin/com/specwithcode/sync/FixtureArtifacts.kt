package com.specwithcode.sync

import com.specwithcode.sync.TranscriptRow.Kind
import java.io.File
import java.util.Base64

/**
 * Sample replies and files for the `artifacts` scenario, ported from the iPhone's
 * `FixtureArtifacts.swift` and extended for Android: Mermaid diagrams (flowchart, sequence, gantt,
 * pie), a table, a picture embedded by host path, a picture named only by path (the thumbnail
 * fallback), a thread link, and enough earlier history that the transcript pages. The picture is
 * written to a temporary folder and served from there as a `file:` URL; nothing touches a network.
 */
object FixtureArtifacts {
    /** Where a reply says the files are, as a machine would write the paths. */
    const val HOST_FOLDER = "/Users/sample/project/.specweave/reports/threads"

    const val PICTURE_NAME = "release-checks.png"
    const val SCREENSHOT_NAME = "chat-screenshot.png"
    const val REPORT_NAME = "2026-11-28-android-rendering-review.md"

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
    )

    private const val PICTURE_PNG =
        "iVBORw0KGgoAAAANSUhEUgAAAPAAAAB4CAIAAABD1OhwAAADhklEQVR42u3d527UQBiG0VwfPdSE9F4JhB7K/dJ7TWGw8Wrt9bIbl7GExBk9F/Dq0/k/E3vPw61nv0rtPi12kvbkZGe4g5Ptg+OBHh9vlTvaenS0Weph2kbaYd6Dw/VS95N+rpW6l7ba60fa3bSVUvtpy/vf8+70Wsr7tnQ7bbHYXq+Fva95t3rN99tN+pI0V2yn12za57TtvJl+W1mfbvbbzJvu9XF6I28qaz3vxvqHXmt517NWk973u5a1knd15V3a8kBXspay3mZdTlocaDLtzeTCQJeS5ou9TrqYNDfQhaTZpFfFzifNlHp57ma5s0nTWS/6nZkqNwE00EADDTTQQAMNNNBAAw000EADDTTQQAMNNNBAAw000EADDTTQQAMNNNBAAw000EADDTTQQAMNNNBAAw000EADDTTQQAMNNNBAAw000EADDTTQQAMNNNBAAw000EADDTTQQAMNNNBAAw000EADDTTQQAMNNNBAAw000EADDTTQQAMNNNBAAw000EADDTTQQAMNNNBAAw000EADDTTQQAMN9L8IOvx5QHcNOrsz0B2CDoUHdHegi3cGuhPQYegB3QXo4TsDHRl0GPGAjgt61J2BjgY6jH1AxwI9/s5ARwAdKjyg24OucmegW4EOlR/QbUBXvzPQDUGHmg/oZqDr3hno2qBDowd0XdDN7gx0DdChxQO6Oug2dwa6EujQ+gFdBXT7OwN9CugQ6QE9HnSsOwM9EnSI+oAeBTrunYH+C+jQwQN6GHQXdwZ6AHTo7AFdBN3dnYEGGmiggQYaaKCBBhpooIEGGmiggQYaaKCBBhpooIEGGmiggQYaaKCBBhpooIEGGmiggQb63wWdjQa6a9DZZqA7BF0cDXR3oIubge4E9PBooLsAPbwZ6MigR40GOi7oUZuBjgZ6/GigY4EevxnoCKCrjAa6Pegqm4FuBbr6aKDbgK6+GeiGoOuOBroZ6Lqbga4NutlooOuCbrYZ6Bqg24wGujroNpuBrgS6/Wigq4BuvxnoU0DHGg30eNCxNgM9EnTc0UCPAh13M9D+KfTXt7++gQYaaKCBBhpooIEGGmiggQYaaKCBBhpooIEGGmiggQYaaKCBBhpooIEGGmiggQYaaKCBBhpooIEGGmiggQYaaKCBBhpooIEGGmiggQYaaKCBBhpooIEGGmiggQYaaKCBBhpooP8H0L8BhIZXVnvbuEMAAAAASUVORK5CYII="

    /** The local copy of a picture a reply names, written on first use, as a `file:` URL. Null for other files. */
    fun localURL(hostPath: String): String? {
        val name = hostPath.substringAfterLast('/')
        if (hostPath != "$HOST_FOLDER/$name" || (name != PICTURE_NAME && name != SCREENSHOT_NAME)) return null
        return runCatching {
            val folder = File(System.getProperty("java.io.tmpdir"), "swc-fixture-artifacts").apply { mkdirs() }
            val file = File(folder, name)
            if (!file.isFile) file.writeBytes(Base64.getDecoder().decode(PICTURE_PNG))
            file.toURI().toString()
        }.getOrNull()
    }
}
