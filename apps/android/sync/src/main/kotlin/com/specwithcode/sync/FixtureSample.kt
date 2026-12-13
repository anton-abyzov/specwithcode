package com.specwithcode.sync

import com.specwithcode.sync.TranscriptRow.Kind
import com.specwithcode.wire.ModelOption
import com.specwithcode.wire.ModelSelection
import java.time.Instant

/** Sample machines, projects, threads and transcripts for [FixtureEngine]. Shared with the iOS app. */
internal object FixtureSample {
    val modelChoices: List<ModelChoice> get() = FixtureModels.choices

    const val STUDIO = "env-studio-mac"
    const val BUILD_BOX = "env-build-box"
    const val TRAVEL = "env-travel-laptop"

    val specweave = ProjectRef(STUDIO, "specweave")
    val verified = ProjectRef(STUDIO, "verified-skill")
    val recipes = ProjectRef(BUILD_BOX, "recipe-app")
    val docs = ProjectRef(TRAVEL, "docs-site")

    val machines: List<MachineSummary> = listOf(
        MachineSummary(STUDIO, "Office Mac", MachineStatus.Connected, "macOS · arm64", "0.42.1", "https://studio-mac.local:3773", 24),
        MachineSummary(BUILD_BOX, "Build box", MachineStatus.Connected, "Linux · x64", "0.42.1", "https://build-box.local:3773", 3),
        MachineSummary(TRAVEL, "Travel laptop", MachineStatus.Offline, "macOS · arm64", "0.41.0", "http://192.168.1.24:3773", 12),
    )

    val aide = ProjectSummary(
        ref = ProjectRef(STUDIO, "aide"),
        title = "Persi",
        icon = ProjectIcon.Symbol("concierge-bell", "violet"),
        kind = ProjectKind.Personal,
        machineLabel = "Office Mac",
        machineOnline = true,
    )

    val projects: List<ProjectSummary> = listOf(
        ProjectSummary(specweave, "SpecWeave", ProjectIcon.Symbol("dna", "amber"), machineLabel = "Office Mac", machineOnline = true, isPinned = true),
        // Linked across three machines, so rows show more than one.
        ProjectSummary(
            verified, "Verified Skill", ProjectIcon.Symbol("shield-check", "green"), machineLabel = "Office Mac", machineOnline = true, isPinned = true,
            members = listOf(
                ProjectMember(verified, "Office Mac", machineOnline = true, isCoordinator = true),
                ProjectMember(ProjectRef(BUILD_BOX, "verified-skill"), "Build box", machineOnline = true),
                ProjectMember(ProjectRef(TRAVEL, "verified-skill"), "Travel laptop", machineOnline = false),
            ),
        ),
        ProjectSummary(recipes, "Recipe app", ProjectIcon.Symbol("utensils", "orange"), machineLabel = "Build box", machineOnline = true),
        ProjectSummary(docs, "Docs site", ProjectIcon.Symbol("book-open", "blue"), machineLabel = "Travel laptop", machineOnline = false),
    )

    private val claude = ThreadIdentity("Claude Code", "Opus 5.5", "claude", "claude")

    fun threads(now: Instant): List<ThreadSummary> {
        fun ago(minutes: Double): Instant = now.minusMillis((minutes * 60_000).toLong())
        fun thread(
            id: String, project: ProjectRef, projectTitle: String, machine: String, title: String, activity: ThreadActivity, preview: String,
            updated: Double, started: Double? = null, pinned: Boolean = false, resolved: Boolean = false, unread: Boolean = false,
            plan: Pair<Int, Int>? = null,
        ): ThreadSummary {
            val identity = when (id) {
                "t-handoff" -> ThreadIdentity("Codex", "GPT-6.1 Sol", "openai", "openai")
                "t-ledger" -> ThreadIdentity("GitHub Copilot", "Opus 5.5", "copilot", "claude")
                else -> claude
            }
            val selection = when (id) {
                "t-handoff" -> ModelSelection("codex", "gpt-6.1-sol")
                "t-ledger" -> ModelSelection("acpRegistry_copilot", "claude-opus-5-5")
                else -> ModelSelection("claudeAgent", "claude-opus-5-5", listOf(ModelOption("effort", ModelOption.Value.Text("high"))))
            }
            val summary = ThreadSummary(
                ref = ThreadRef(project.environmentId, id),
                projectRef = project,
                projectTitle = projectTitle,
                title = title,
                activity = activity,
                preview = preview,
                updatedAt = ago(updated),
                workStartedAt = started?.let(::ago),
                isPinned = pinned,
                isResolved = resolved,
                isUnread = unread,
                machineLabel = machine,
                machineOnline = project.environmentId != TRAVEL,
                planProgress = plan?.let { PlanProgress(it.first, it.second) },
                identity = identity,
                isDone = activity == ThreadActivity.Idle,
                modelSelection = selection,
                runtimeMode = RuntimeModeChoice.ApprovalRequired,
                latestRunStartedAt = started?.let(::ago),
            )
            // Handed to the build box, so the project's threads span two machines.
            return if (id == "t-flaky") summary.copy(placement = summary.placement.copy(runsOn = "Build box")) else summary
        }
        val sw = "SpecWeave"
        val vs = "Verified Skill"
        val ra = "Recipe app"
        val ds = "Docs site"
        return listOf(
            thread("t-release", specweave, sw, "Office Mac", "Release 3.1 checklist", ThreadActivity.NeedsYou, "Wants to run npm publish --tag next", 1.0, 9.0, unread = true, plan = 3 to 5),
            thread("t-handoff", specweave, sw, "Office Mac", "Write handoff docs for cross-tool pickup", ThreadActivity.Working, "Editing docs/handoff.md", 0.5, 2.0, plan = 2 to 5),
            thread("t-ledger", specweave, sw, "Office Mac", "Fix ledger merge conflicts", ThreadActivity.Working, "Running the ledger tests", 3.0, 14.0, plan = 3 to 4),
            thread("t-flaky", specweave, sw, "Office Mac", "Investigate flaky end-to-end run", ThreadActivity.Failed, "npm test exited with code 1 in 3 files", 40.0),
            thread("t-verify-gate", specweave, sw, "Office Mac", "Add verify gate to CI", ThreadActivity.Idle, "PR #42 open; waiting for checks", 120.0, pinned = true),
            thread("t-changelog", specweave, sw, "Office Mac", "Draft changelog for 3.0.24", ThreadActivity.Idle, "Changelog merged in #39", 1440.0, resolved = true),
            thread("t-ranking", verified, vs, "Office Mac", "Improve skill search ranking", ThreadActivity.Working, "Comparing ranking results", 2.0, 6.0, plan = 1 to 3),
            thread("t-dedupe", verified, vs, "Office Mac", "Deduplicate skill imports", ThreadActivity.Idle, "Tests pass; ready to merge", 25.0, unread = true),
            thread("t-crawler", verified, vs, "Office Mac", "Crawler retry backoff", ThreadActivity.Idle, "Shipped in 1.4.2", 4320.0, resolved = true),
            thread("t-offline", recipes, ra, "Build box", "Offline mode for saved recipes", ThreadActivity.Working, "Writing the sync queue", 4.0, 48.0, plan = 4 to 6),
            thread("t-onboarding", recipes, ra, "Build box", "Polish onboarding screens", ThreadActivity.Idle, "Screenshots attached for review", 300.0),
            thread("t-images", recipes, ra, "Build box", "Shrink the image cache", ThreadActivity.Idle, "Cache now capped at 200 MB", 1500.0),
            thread("t-search-index", docs, ds, "Travel laptop", "Rebuild the search index", ThreadActivity.Idle, "Index rebuilt; 1,284 pages", 2880.0),
            thread("t-links", docs, ds, "Travel laptop", "Fix broken links after the move", ThreadActivity.Idle, "12 links fixed; 3 need a decision", 5760.0),
        )
    }

    fun goal(projectId: String): String = when (projectId) {
        "specweave" -> "Plan work in a spec, let any tool do it, and keep the record in git. Ship small releases often and keep the docs current."
        "verified-skill" -> "Make it easy to find skills that are safe to install, and show why each one can be trusted."
        "recipe-app" -> "A recipe app that works offline and makes weekly meal planning quick."
        "docs-site" -> "Clear, searchable docs for every release."
        "aide" -> "Help with anything across my machines, and start work in the right project."
        else -> ""
    }

    fun steps(progress: PlanProgress): List<TodoStep> {
        val names = listOf(
            "Read the open increment", "Write the failing test", "Make the change", "Run the full test suite", "Update the docs", "Open a pull request",
        )
        return (0 until progress.total).map { i ->
            val status = when {
                i < progress.completed -> TodoStep.Status.Completed
                i == progress.completed -> TodoStep.Status.Running
                else -> TodoStep.Status.Pending
            }
            TodoStep("s$i", names[i % names.size], status)
        }
    }

    val aideTranscript: List<Kind> = listOf(
        Kind.User("Good morning. What needs me today?"),
        Kind.Assistant(
            """
            Good morning. Here's where things stand across your machines.

            **Needs you**
            - *Release 3.1 checklist* in SpecWeave wants approval to publish to npm.

            **Working**
            - *Write handoff docs for cross-tool pickup* (2 of 5 tasks)
            - *Fix ledger merge conflicts* (3 of 4 tasks)
            - *Offline mode for saved recipes* on Build box

            **Heads up**
            - The pairing for Build box expires in 3 days.
            - Travel laptop has been offline since yesterday.
            """.trimIndent(),
            streaming = false,
        ),
        Kind.User("Remind me to check the release after lunch."),
        Kind.Assistant("Done. I'll bring it up at 1:00 PM.", streaming = false),
    )

    /** Sixty check-ins, oldest first: the oldest message is "Start of history" and every tenth reply links to the release notes. */
    val longAideTranscript: List<Kind> by lazy {
        val rows = mutableListOf<Kind>(Kind.User("Start of history"), Kind.Assistant("Noted. This is where our chat begins.", streaming = false))
        for (day in 1..60) {
            rows += Kind.User("Check-in $day: anything new?")
            var reply = "Check-in $day: two threads moved forward and nothing needs you."
            if (day % 10 == 0) reply += "\n\nThe [release notes](https://spec-weave.com/docs/whats-new) list what shipped this week."
            rows += Kind.Assistant(reply, streaming = false)
        }
        // A long report from another machine, collapsed behind Show more.
        rows += Kind.User("What did ministorm report?")
        val report = StringBuilder("## Ministorm report\n\n")
        for (section in 1..24) {
            report.append("### Step $section\n\nRoot `/home/dev/projects/fleet` on branch `feature/handoff`, HEAD `73b0efcc9a873ff24ad2490b5dfe20810d8929f3`. ")
            report.append("Nested package `console-ui` verified with `npm run i18n-audit && vitest run`.\n\n- Checkpoint marker M4-CONTEXT-$section\n- No installs, builds or writes\n\n")
        }
        rows += Kind.Assistant(report.toString(), streaming = false)
        rows
    }

    /** A small JPEG (a checklist card) for the sample photo on the release thread. */
    val samplePhotoJpeg: ByteArray by lazy {
        java.util.Base64.getDecoder().decode(
            "/9j/4AAQSkZJRgABAQAASABIAAD/4QBMRXhpZgAATU0AKgAAAAgAAYdpAAQAAAABAAAAGgAAAAAAA6ABAAMAAAABAAEAAKACAAQA" +
            "AAABAAAAYKADAAQAAAABAAAASAAAAAD/7QA4UGhvdG9zaG9wIDMuMAA4QklNBAQAAAAAAAA4QklNBCUAAAAAABDUHYzZjwCyBOmA" +
            "CZjs+EJ+/8AAEQgASABgAwEiAAIRAQMRAf/EAB8AAAEFAQEBAQEBAAAAAAAAAAABAgMEBQYHCAkKC//EALUQAAIBAwMCBAMFBQQE" +
            "AAABfQECAwAEEQUSITFBBhNRYQcicRQygZGhCCNCscEVUtHwJDNicoIJChYXGBkaJSYnKCkqNDU2Nzg5OkNERUZHSElKU1RVVldY" +
            "WVpjZGVmZ2hpanN0dXZ3eHl6g4SFhoeIiYqSk5SVlpeYmZqio6Slpqeoqaqys7S1tre4ubrCw8TFxsfIycrS09TV1tfY2drh4uPk" +
            "5ebn6Onq8fLz9PX29/j5+v/EAB8BAAMBAQEBAQEBAQEAAAAAAAABAgMEBQYHCAkKC//EALURAAIBAgQEAwQHBQQEAAECdwABAgMR" +
            "BAUhMQYSQVEHYXETIjKBCBRCkaGxwQkjM1LwFWJy0QoWJDThJfEXGBkaJicoKSo1Njc4OTpDREVGR0hJSlNUVVZXWFlaY2RlZmdo" +
            "aWpzdHV2d3h5eoKDhIWGh4iJipKTlJWWl5iZmqKjpKWmp6ipqrKztLW2t7i5usLDxMXGx8jJytLT1NXW19jZ2uLj5OXm5+jp6vLz" +
            "9PX29/j5+v/bAEMAAgICAgICBAICBAYEBAQGCAYGBgYICggICAgICgwKCgoKCgoMDAwMDAwMDA4ODg4ODhAQEBAQEhISEhISEhIS" +
            "Ev/bAEMBAwMDBQQFCAQECBMNCw0TExMTExMTExMTExMTExMTExMTExMTExMTExMTExMTExMTExMTExMTExMTExMTExMTE//dAAQA" +
            "Bv/aAAwDAQACEQMRAD8AwdvrUgX1qQJVy0srq+uo7GxieaaZwkccalmdmOFVVGSSTwAOSa/seU0ldnxUJFML2qTb616APhT8T/8A" +
            "oXNU/wDAOf8A+IqQfCr4nD/mXNU/8A5//iK4XmWG/wCfsfvR1xjLsefhfWpAvau/Hwr+JuP+Rc1T/wAA5/8A4ipB8K/ib/0Lmqf+" +
            "Ac3/AMRUvMsN/wA/Y/ejoipdjgNvrUgX1rvx8LPiYP8AmXdT/wDASb/4inj4W/EvH/Iu6n/4CTf/ABFQ8xw3/P2P3o6Y37HAhe1S" +
            "bfWu9Hwu+Jf/AELup/8AgJN/8RUg+F3xKH/Mvan/AOAk3/xNQ8xw3/P2P3o6It9jggvrUgXtWlqOk6no16+m6vby2lxFjfFMjI65" +
            "AYZVsEZBBHHQ1VC1uqiklKLumdEZH//Qoha9A+Fa4+J3hz/sKWf/AKPSuH2+td/8LFx8TfDn/YUs/wD0clf1vmMv9mq/4X+TPhaE" +
            "vfj6n7H6tqlhoelXOtapJ5VrZxPPM+C22ONSzHCgk4AJwAT6V4j/AMNQ/Av/AKDn/ktdf/Gq9u1bS7DXNKudF1SPzbW8ieCZMld0" +
            "cilWGVIIyCRkEH0rxH/hl74F/wDQD/8AJm6/+O1/NOU/2Tyy/tX2l+nJy2t58x9hW9tdeyt87h/w1D8C/wDoOf8Aktdf/GqP+Gof" +
            "gX/0HP8AyWuv/jVH/DL3wL/6Af8A5M3X/wAdo/4Ze+Bf/QD/APJm6/8Ajtet/wAYx/1Ef+UzL/av7v4h/wANQ/Av/oOf+S11/wDG" +
            "qP8AhqH4F/8AQc/8lrr/AONUf8MvfAv/AKAf/kzdf/HaP+GXvgX/ANAP/wAmbr/47R/xjH/UR/5TD/av7v4h/wANQ/Av/oOf+S11" +
            "/wDGq9f8L+KNC8aaFB4l8NT/AGmyud3lybWTdsYo3yuFYYZSOR+leQf8MvfAv/oB/wDkzdf/AB2vX/C/hfQvBehQeGvDUH2aytt3" +
            "lx7mfbvYu3zOWY5ZieT+leZmv9j+yX9l+15768/Ja1n/AC63vbytc0pe2v8AvbW8rn5oftHLn4z6yf8Ar3/9J4q8TC17l+0YM/GX" +
            "Wf8At3/9J4q8UC1+85C/+E7C/wCCH/pKIcveZ//RULXf/C1f+Ll+Hf8AsJ2n/o5K4gLXffC9f+Ll+Hf+wnaf+jkr+scwf+zVf8L/" +
            "ACZ+fYeXvx9Ufrl4s0L/AISjwtqfhrzfI/tG1mtfM27tnnIU3bcjOM5xkZ9a+Iv+GG/+po/8kv8A7or7d8Wf27/wi2p/8Iv/AMhP" +
            "7LN9k+7/AK/YfK+/8n38fe49eK+Iv+M6P8/2ZX4XwpiMfSpVFgMbToq6upuKb03V4s+wxcaba9pBy9A/4Yb/AOpo/wDJL/7oo/4Y" +
            "b/6mj/yS/wDuij/jOj/P9mUf8Z0f5/syvq/r+d/9DjD/APgUP/kDk9nQ/wCfMvx/zD/hhv8A6mj/AMkv/uij/hhv/qaP/JL/AO6K" +
            "P+M6P8/2ZR/xnR/n+zKPr+d/9DjD/wDgUP8A5APZ0P8AnzL8f8w/4Yb/AOpo/wDJL/7or69+F3gb/hW3gWx8Ffavtv2Lzf32zy93" +
            "mSvJ93c2MbsdT0zXyF/xnR/n+zK+vfhd/wAJ1/wgtj/wsv8A5Df737T/AKr/AJ6vs/1P7v8A1e37v485r5rinE5jVwsY47H0q0eZ" +
            "e7BxbTs9dIrTdb7tHVhI01J+zpuL8z8/P2iVz8ZNYP8A17/+k8VeLha9t/aHXPxi1j/t3/8ASeOvGQtfquRv/hOw3+CH/pKIlL3n" +
            "6n//0tELiu8+GC/8XJ8Pf9hO0/8ARyVxYWtLS9QvNG1K31fTX8u4tZUmifAO142DKcHIOCOhBFf1hioOrSnTju0196PzajU5ZKTP" +
            "2tor8th+0X8Zj/zGf/Je3/8AjVSD9or4yn/mMf8Akvb/APxqvxX/AIhvmP8Az8h98v8A5E+tWeUH0f4f5n6i0V+Xo/aJ+Mn/AEGP" +
            "/Je3/wDjVOH7Q/xjP/MY/wDJe3/+N0v+IcZj/wA/IffL/wCRNFnFF9H+H+Z+oFFfmGP2hvjEf+Yx/wCS9v8A/G6eP2hfjD/0GP8A" +
            "yXt//jdL/iHOYf8APyH3y/8AkS1mlJ9H/XzP05or8yB+0J8YT/zF/wDyXt//AI3Ug/aC+L5/5i//AJL2/wD8apf8Q7zD/n5D75f/" +
            "ACJazGm+j/r5kf7Qoz8YNX/7d/8A0njrxsLW94g1/V/FWsTa/r03n3dxt8x9qrnaoQcIABhQBwKyQtfrGXUJYbC0cNPeMYp22ukk" +
            "cjnzSckf/9PoQtSBKSpR1r+sWz8siwC1IFpKkqGzpixQvrUgWkqQdKhs6YsULUgX1pKkqLnTFihakC0g6VJUNnTFihfWpAtJUg6V" +
            "LZ0xZ//Z",
        )
    }

    /** The photo on the release thread's first message; its preview stands in for the machine's copy. */
    val samplePhoto: TranscriptAttachment
        get() = TranscriptAttachment("sample-photo-1", "release-checklist.jpg", "image/jpeg", isImage = true, preview = samplePhotoJpeg)

    val releaseTranscript: List<Kind> = listOf(
        Kind.User(
            "Prepare the 3.1 release. Run the full checks, update the changelog and publish to the next tag when everything passes.",
            attachments = listOf(samplePhoto),
        ),
        Kind.Reasoning(
            "The release script lives in scripts/release. Run the checks first, then bump the version and build the changelog from merged pull requests.",
            streaming = false,
            seconds = 14,
        ),
        Kind.Plan(
            listOf(
                TodoStep("r1", "Run the full test suite", TodoStep.Status.Completed),
                TodoStep("r2", "Update CHANGELOG.md", TodoStep.Status.Completed),
                TodoStep("r3", "Bump the version to 3.1.0", TodoStep.Status.Completed),
                TodoStep("r4", "Publish to npm with the next tag", TodoStep.Status.Running),
                TodoStep("r5", "Open the release pull request", TodoStep.Status.Pending),
            ),
        ),
        Kind.Tool("Ran npm test", "1,482 passed · 0 failed · 41.2s", "terminal", ToolStatus.Completed, WithheldOutput("t-release", "item-npm-test")),
        Kind.Tool("Edited CHANGELOG.md", "+38 −2", "pencil", ToolStatus.Completed),
        Kind.Tool("Ran npm version 3.1.0", "--no-git-tag-version", "terminal", ToolStatus.Completed),
        Kind.Subagent("Checked the docs for old version numbers", ThreadRef(STUDIO, "t-changelog")),
        Kind.Assistant(
            """
            ## Release 3.1 is ready to publish

            All checks passed on Office Mac. Here's what changed since 3.0.24.

            ### Highlights
            - **Verify gate.** `specweave verify` runs the project's build, test and lint commands and blocks completion when one fails.
            - **Cross-tool handoff.** `specweave handoff` writes a short note that any tool can pick up later.
            - **Faster pickup.** Starting a session reads only the open increment, so large projects start in under a second.

            ### Fixes
            1. Ledger merges keep every line from both sides.
            2. Task counters agree when fields share a line.
            3. The docs build no longer breaks on a bare `<digit` in MDX.

            ### Publish step
            This is what runs next:

            ```bash
            npm publish --tag next
            git tag v3.1.0
            git push origin v3.1.0
            ```

            The package is 1.8 MB with 214 files. Nothing from `.env` files or `.specweave/state` is included; I checked the tarball list.

            ### Checks
            | Check | Result | Time |
            | --- | --- | --- |
            | Unit tests | 1,482 passed | 41s |
            | Lint | Clean | 6s |
            | Docs build | Clean | 18s |
            | Package size | 1.8 MB | — |

            ### After publishing
            - Watch the release workflow until it's green.
            - Move the `latest` tag after a day on `next`.
            - Post the changelog link in the project notes.

            Say the word if you'd like a dry run first.
            """.trimIndent(),
            streaming = false,
        ),
        Kind.Approval("req-publish", "npm publish --tag next", resolved = false),
    )
}
