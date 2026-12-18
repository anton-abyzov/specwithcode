import Foundation
import Testing
import SWCWire
@testable import SWCSync

@Suite struct ActivityTests {
  @Test func idleByDefault() throws {
    #expect(ShellSummaries.activity(try TestData.thread()) == .idle)
  }

  @Test func pendingRequestNeedsYou() throws {
    var thread = try TestData.thread()
    thread.status = .failed
    thread.pendingRuntimeRequest = PendingRuntimeRequestSummary(id: "req_1", kind: .command, createdAt: Date())
    #expect(ShellSummaries.activity(thread) == .needsYou)
  }

  @Test(arguments: [ThreadStatus.preparing, .queued, .starting, .running, .waiting])
  func workingStatuses(_ status: ThreadStatus) throws {
    var thread = try TestData.thread()
    thread.status = status
    #expect(ShellSummaries.activity(thread) == .working)
  }

  @Test func activityRunStatusCountsAsWorking() throws {
    var thread = try TestData.thread()
    thread.activityRunStatus = .queued
    #expect(ShellSummaries.activity(thread) == .working)
    thread.activityRunStatus = .completed
    #expect(ShellSummaries.activity(thread) == .idle)
  }

  @Test func onlyFreshRequestsReopenResolvedRows() throws {
    var thread = try TestData.thread()
    let at = Date(timeIntervalSince1970: 20)
    thread.settledOverride = .settled
    thread.settledAt = at
    func row() -> ThreadSummary {
      ShellSummaries.threadSummary(thread, environmentId: "env", projectTitle: nil, machineLabel: "Mac", machineOnline: true)
    }
    thread.pendingRuntimeRequest = PendingRuntimeRequestSummary(id: "old", kind: .userInput, createdAt: at)
    #expect(row().isResolved)
    #expect(!row().needsAttention)
    thread.pendingRuntimeRequest = PendingRuntimeRequestSummary(id: "new", kind: .userInput, createdAt: at.addingTimeInterval(1))
    #expect(!row().isResolved)
    #expect(row().needsAttention)
    // A server update may restore a card long after the question was asked.
    let json = #"{"id":"update-reopen:1","kind":"user_input","createdAt":"1970-01-01T00:00:31.000Z","reopenedFromAskedAt":"1970-01-01T00:00:10.000Z"}"#
    thread.pendingRuntimeRequest = try WireCoding.decoder.decode(PendingRuntimeRequestSummary.self, from: Data(json.utf8))
    #expect(thread.pendingRuntimeRequest?.reopenedFromAskedAt == Date(timeIntervalSince1970: 10))
    #expect(!row().needsAttention)
    thread.pendingRuntimeRequest?.reopenedFromAskedAt = nil
    #expect(!row().needsAttention)
    thread.pendingRuntimeRequest?.reopenedFromAskedAt = at.addingTimeInterval(1)
    #expect(row().needsAttention)
  }

  @Test func aToolCallIsNotAnApprovalAndDoesNotHideAPlan() throws {
    var thread = try TestData.thread()
    thread.pendingRuntimeRequest = PendingRuntimeRequestSummary(id: "call", kind: .dynamicToolCall, createdAt: Date())
    #expect(ShellSummaries.activity(thread) == .idle)
    thread.hasActionableProposedPlan = true
    #expect(ShellSummaries.activity(thread) == .needsYou)
    #expect(ShellSummaries.preview(thread) == "Plan ready")
  }

  @Test func usageStopsRespectTheExecutingMachineParentAndResolution() throws {
    var thread = try TestData.thread()
    thread.status = .failed
    thread.lastErrorClass = .usageLimit
    thread.executionMachineId = "here"
    func row(_ machine: String) -> ThreadSummary {
      ShellSummaries.threadSummary(thread, environmentId: machine, projectTitle: nil, machineLabel: machine, machineOnline: true)
    }
    #expect(!row("elsewhere").waitsOnUser)
    thread.lastError = "   "
    #expect(row("here").preview == "Usage limit reached")
    thread.settledOverride = .settled
    thread.settledAt = Date(timeIntervalSince1970: 20)
    thread.latestRunCompletedAt = Date(timeIntervalSince1970: 10)
    #expect(!row("here").waitsOnUser)
    thread.latestRunCompletedAt = Date(timeIntervalSince1970: 30)
    #expect(row("here").waitsOnUser)
    #expect(!row("here").isResolved)
    thread.lineage = ThreadLineage(parentThreadId: "lead", relationshipToParent: .subagent, rootThreadId: "lead")
    #expect(!row("here").waitsOnUser)
  }

  @Test func soleNoBlockerStatementNeverTriggersNeedsYouOrHidesBackgroundWait() throws {
    var thread = try TestData.thread()
    thread.status = .completed
    thread.reportedBlocker = "none requiring Anton’s action."
    thread.pendingBackgroundTasks = [
      PendingBackgroundTask(taskId: "bg:review", kind: .subagent)
    ]
    let row = ShellSummaries.threadSummary(
      thread, environmentId: "env", projectTitle: nil, machineLabel: "M5", machineOnline: true
    )
    #expect(!row.needsAttention)
    #expect(!row.waitsOnUser)
    #expect(row.activity == .idle)
    #expect(row.waitReason == "Waiting for subagents")
    #expect(row.preview == "Waiting for subagents")

    // Increment 1925 PR #1782 multi-sentence no-user-action report keeps background CI wait.
    thread.reportedBlocker = "No user action needed. Merge and live verification remain pending. Continuous camera streaming and independent foreground control remain unsupported."
    thread.pendingBackgroundTasks = [
      PendingBackgroundTask(taskId: "pull-request-watch:github.com/anton-abyzov/persi#1782", kind: .monitor)
    ]
    let prRow = ShellSummaries.threadSummary(
      thread, environmentId: "env", projectTitle: nil, machineLabel: "M5", machineOnline: true
    )
    #expect(!prRow.needsAttention)
    #expect(!prRow.waitsOnUser)
    #expect(prRow.activity == .idle)
    #expect(prRow.waitReason == "Waiting for background work")
    #expect(prRow.preview == "Waiting for background work")

    // Genuine blockers (including take-backs and flattened multi-item asks) still require attention.
    for blocker in [
      "none requiring Anton’s action, except the signing key.",
      "None for now. On M5: approve the redirect URI.",
      "None for now. On M5, reconnect the Work drive for Unreal Engine testing.",
      "None for now. Apple notarization key expired.",
      "none for now; Apple notarization key expired",
      "No user action needed; Apple notarization key expired",
      "No user action needed. On M5, reconnect the Work drive.",
      "No user action needed, except approving the Stripe live key.",
      "no action needed from CI. Anton needs to sign in on M5.",
    ] {
      thread.reportedBlocker = blocker
      let realRow = ShellSummaries.threadSummary(
        thread, environmentId: "env", projectTitle: nil, machineLabel: "M5", machineOnline: true
      )
      #expect(realRow.needsAttention)
      #expect(realRow.preview == "Reply needed")
    }
  }

  @Test func failedStatus() throws {
    var thread = try TestData.thread()
    thread.status = .failed
    #expect(ShellSummaries.activity(thread) == .failed)
  }

  @Test func unreadWhenTheLatestRunFinishedAfterTheVisit() throws {
    var thread = try TestData.thread()
    thread.latestRunCompletedAt = TestData.date("2026-10-18T06:10:00.000Z")
    #expect(!thread.isUnread)
    thread.lastVisitedAt = TestData.date("2026-10-18T06:05:00.000Z")
    #expect(thread.isUnread)
    thread.lastVisitedAt = TestData.date("2026-10-18T06:10:00.000Z")
    #expect(!thread.isUnread)
  }

  @Test func settledOverrideWinsOverSettledAt() throws {
    var thread = try TestData.thread()
    #expect(!thread.isSettled)
    thread.settledAt = TestData.date("2026-10-18T06:10:00.000Z")
    #expect(thread.isSettled)
    thread.settledOverride = .active
    #expect(!thread.isSettled)
    thread.settledAt = nil
    thread.settledOverride = .settled
    #expect(thread.isSettled)
  }

  @Test func summaryCarriesTheDerivedFlags() throws {
    var thread = try TestData.thread(title: "  ")
    thread.status = .running
    thread.activityRunStartedAt = TestData.date("2026-10-18T06:00:00.000Z")
    thread.pinnedAt = TestData.date("2026-10-18T06:00:00.000Z")
    thread.settledOverride = .settled
    thread.planProgress = ThreadPlanProgress(completed: 1, total: 3)
    let summary = ShellSummaries.threadSummary(thread, environmentId: "env", projectTitle: "SpecWeave", machineLabel: "M4", machineOnline: true)
    #expect(summary.title == "New thread")
    #expect(summary.activity == .working)
    #expect(summary.workStartedAt == TestData.date("2026-10-18T06:00:00.000Z"))
    #expect(summary.isPinned)
    #expect(summary.isResolved)
    #expect(summary.planProgress == PlanProgress(completed: 1, total: 3))

    thread.status = .idle
    thread.planProgress = ThreadPlanProgress(completed: 0, total: 0)
    let idle = ShellSummaries.threadSummary(thread, environmentId: "env", projectTitle: nil, machineLabel: "M4", machineOnline: true)
    #expect(idle.workStartedAt == nil)
    #expect(idle.planProgress == nil)
    #expect(!idle.isDone)

    thread.status = .completed
    let done = ShellSummaries.threadSummary(thread, environmentId: "env", projectTitle: nil, machineLabel: "M4", machineOnline: true)
    #expect(done.activity == .idle)
    #expect(done.isDone)
  }

  @Test func countsAreSaidOneWay() {
    #expect(needsYouLabel(1) == "1 needs you")
    #expect(needsYouLabel(2) == "2 need you")
  }

  @Test func onlyAnExplicitDependencyIsAWait() {
    #expect(ThreadAttention.reportWaitReason("Merged locally. Waiting for CI on the branch.") == "Waiting for CI")
    #expect(ThreadAttention.reportWaitReason("Blocked by the review from a teammate.") == "Waiting for review")
    #expect(ThreadAttention.reportWaitReason("Waiting on PR #12 to land.") == "Waiting for PR merge")
    #expect(ThreadAttention.reportWaitReason("Now waiting for subagents.") == "Waiting for subagents")
    #expect(ThreadAttention.reportWaitReason("Waiting for your decision on the tests.") == nil)
    #expect(ThreadAttention.reportWaitReason("Waiting for CI?") == nil)
    #expect(ThreadAttention.reportWaitReason("Pick a logo.") == nil)
    #expect(ThreadAttention.reportWaitReason("Waiting for CI.\n\nPick a logo.") == nil)
  }

  @Test func aLastMessageAskNeedsAReplyAndAWaitDoesNot() throws {
    var thread = try TestData.thread()
    thread.status = .completed
    func summary() -> ThreadSummary {
      ShellSummaries.threadSummary(thread, environmentId: "env", projectTitle: nil, machineLabel: "M4", machineOnline: true)
    }

    thread.reportedBlocker = "Pick a logo."
    #expect(summary().waitsOnUser)
    #expect(summary().preview == "Reply needed")
    #expect(summary().waitReason == nil)

    thread.reportedBlocker = "Waiting for CI."
    #expect(!summary().waitsOnUser)
    #expect(summary().waitReason == "Waiting for CI")
    #expect(summary().preview == "Waiting for CI")

    thread.reportedBlocker = nil
    thread.reportedWait = "Waiting for review"
    #expect(summary().waitReason == "Waiting for review")
    thread.status = .failed
    #expect(summary().waitReason == nil)
    #expect(summary().activity == .failed)
    thread.status = .completed
    thread.reportedWait = nil

    // A provider's subagent reports to its parent, not the person.
    thread.reportedBlocker = "Pick a logo."
    thread.lineage = ThreadLineage(parentThreadId: "parent", relationshipToParent: .subagent, rootThreadId: "parent")
    #expect(!summary().waitsOnUser)
    #expect(summary().preview != "Reply needed")
  }

  @Test func previewFollowsActivity() throws {
    var thread = try TestData.thread()
    #expect(ShellSummaries.preview(thread) == nil)
    thread.latestVisibleMessage = LatestVisibleMessageSummary(id: "m", role: .assistant, text: "Line one\n\n  line two  ", updatedAt: Date())
    #expect(ShellSummaries.preview(thread) == "Line one line two")

    thread.status = .running
    thread.activeWork = ActiveWork(label: "npm test -- --run", startedAt: Date(), kind: .command)
    #expect(ShellSummaries.preview(thread) == "Running a command")
    // A machine that sends no kind: its fixed labels name it, a command line never shows.
    thread.activeWork = ActiveWork(label: "npm test -- --run", startedAt: Date())
    #expect(ShellSummaries.preview(thread) == "Using a tool")
    for (label, phrase) in [("another thread", "Waiting on another thread"), ("a delegated task", "Waiting on a delegated task"), ("a subagent", "Waiting on a subagent"), ("a tool", "Using a tool")] {
      #expect(ActiveWork(label: label, startedAt: Date()).phrase == phrase)
    }
    #expect(ActiveWork(label: "Explore", startedAt: Date(), kind: .subagent).phrase == "Waiting on a subagent")
    let newer = try WireCoding.decoder.decode(ActiveWork.self, from: Data(#"{"label":"a tool","startedAt":"2026-10-20T10:00:00.000Z","kind":"from-the-future"}"#.utf8))
    #expect(newer.kind == nil)
    let started = thread.activeWork?.startedAt
    #expect(ShellSummaries.threadSummary(thread, environmentId: "m", projectTitle: nil, machineLabel: "M", machineOnline: true).stepStartedAt == started)

    thread.pendingRuntimeRequest = PendingRuntimeRequestSummary(id: "r", kind: .command, createdAt: Date())
    #expect(ShellSummaries.preview(thread) == "Approval requested")
    thread.pendingRuntimeRequest = PendingRuntimeRequestSummary(id: "r", kind: .userInput, createdAt: Date())
    #expect(ShellSummaries.preview(thread) == "Answer needed")

    thread.pendingRuntimeRequest = nil
    thread.status = .failed
    thread.lastError = "Usage limit reached"
    #expect(ShellSummaries.preview(thread) == "Usage limit reached")
  }
}

@Suite struct ShellSummariesTests {
  func machine(_ env: String, threads: [ThreadShell], projects: [ProjectShell], order: SidebarProjectOrder? = nil) -> ShellSummaries.Machine {
    ShellSummaries.Machine(environmentId: env, label: env.uppercased(), online: true, snapshot: ShellSnapshot(threads: threads, projects: projects), projectOrder: order)
  }

  @Test func listsOnlyTopLevelThreads() throws {
    var custom = try TestData.project()
    custom.workspaceSettings?.coordinatorThreadId = "coord_custom"
    var subagent = try TestData.thread(id: "sub")
    subagent.lineage.relationshipToParent = .subagent
    var archived = try TestData.thread(id: "archived")
    archived.archivedAt = Date()
    let threads = try [
      TestData.thread(id: "thr_1"),
      TestData.thread(id: "project-coordinator:proj_1"),
      TestData.thread(id: "coord_custom"),
      subagent,
      archived,
    ]
    let output = ShellSummaries.build([machine("env", threads: threads, projects: [custom])])
    let ref = ProjectRef(environmentId: "env", projectId: "proj_1")
    #expect(output.threadsByProject[ref]?.map(\.ref.threadId) == ["thr_1"])
    #expect(output.recentThreads.map(\.ref.threadId) == ["thr_1"])
    #expect(output.projects.map(\.ref) == [ref])
  }

  @Test func scratchProjectIsNotARowButItsChatsAreRecent() throws {
    let scratch = try TestData.project(id: "scratch", title: "No project", root: "/base/scratch/")
    let code = try TestData.project(id: "code", title: "Live Demo", root: "/base/projects/live-demo")
    let threads = try [TestData.thread(id: "chat", projectId: "scratch"), TestData.thread(id: "work", projectId: "code")]
    var machine = machine("env", threads: threads, projects: [scratch, code])
    #expect(ShellSummaries.build([machine]).projects.count == 2)

    machine.scratchWorkspaceRoot = "/base/scratch"
    let output = ShellSummaries.build([machine])
    #expect(output.projects.map(\.ref.projectId) == ["code"])
    #expect(Set(output.recentThreads.map(\.ref.threadId)) == ["chat", "work"])
  }

  @Test func checkProjectsAreAutomatedAndUserProjectsAreNot() throws {
    let user = try TestData.project(id: "user", title: "EasyChamp", root: "/Users/x/Projects/sw-easychamp")
    let check = try TestData.project(id: "check", title: "Run shell acceptance 357", root: "/Users/x/.specwithcode/m4/scratch/run-shell/workspace")
    let proof = try TestData.project(id: "proof", title: "EasyChamp", root: "/Users/x/.local/share/specweave/fleet/handoff-proof/sw-easychamp")
    var kept = try TestData.project(id: "kept", title: "Fixture lab", root: "/Users/x/Projects/fixture-lab")
    kept.workspaceSettings?.origin = .user
    var flagged = try TestData.project(id: "flagged", title: "Flagged", root: "/Users/x/Projects/flagged")
    flagged.workspaceSettings?.origin = .automated
    let named = try TestData.project(id: "named", title: "Scratch notes", root: "/Users/x/.specwithcode/m4/projects/scratch-notes")
    let output = ShellSummaries.build([machine("env", threads: [], projects: [user, check, proof, kept, flagged, named])])
    let automated = Set(output.projects.filter(\.isAutomated).map(\.ref.projectId))
    #expect(automated == ["check", "proof", "flagged"])
  }

  @Test func archiveStateUsesEveryRealMemberIncludingCachedCopies() throws {
    let logical = LogicalProject(id: "logical:archive", title: "Linked", coordinatorId: "coordinator:archive", members: [])
    var first = try TestData.project(id: "first", title: "Linked", root: "/work/first")
    first.workspaceSettings?.logicalProject = logical
    first.workspaceSettings?.archived = true
    var second = try TestData.project(id: "second", title: "Linked", root: "/work/second")
    second.workspaceSettings?.logicalProject = logical
    var cached = machine("b", threads: [], projects: [second])
    cached.online = false
    let mixed = ShellSummaries.build([machine("a", threads: [], projects: [first]), cached])
    #expect(mixed.projects.count == 1)
    #expect(mixed.projects[0].archived == false)
    #expect(mixed.projects[0].members.count == 2)
    second.workspaceSettings?.archived = true
    cached.snapshot = ShellSnapshot(projects: [second])
    let archived = ShellSummaries.build([cached, machine("a", threads: [], projects: [first])])
    #expect(archived.projects.count == 1)
    #expect(archived.projects[0].archived)
  }

  @Test func linkedProjectIsAutomatedOnlyWhenEveryCopyIs() throws {
    let logical = LogicalProject(id: "logical:1", title: "EasyChamp", coordinatorId: "coordinator:logical:1", members: [])
    var mine = try TestData.project(id: "mine", title: "EasyChamp", root: "/Users/x/Projects/sw-easychamp")
    mine.workspaceSettings?.logicalProject = logical
    var copy = try TestData.project(id: "copy", title: "EasyChamp", root: "/Users/x/Projects/scratch/sw-easychamp")
    copy.workspaceSettings?.logicalProject = logical
    let output = ShellSummaries.build([
      machine("a", threads: [], projects: [mine]),
      machine("b", threads: [], projects: [copy]),
    ])
    #expect(output.projects.count == 1)
    #expect(output.projects.first?.isAutomated == false)
  }

  @Test func sameRepositoryOnSeveralMachinesIsOneRow() throws {
    // The October 21 drawer: EasyChamp four times on the M1, once on the M4, once on the M3.
    // The desktop sidebar groups by repository by default; the phone matches it.
    let repo = RepositoryIdentity(canonicalKey: "github.com/anton-abyzov/sw-easychamp")
    func easychamp(_ id: String, _ root: String) throws -> ProjectShell {
      try TestData.project(id: id, title: "EasyChamp", root: root, identity: repo)
    }
    let m1 = try [
      easychamp("m1-main", "/Users/anton/Projects/sw-easychamp"),
      easychamp("m1-main-dup", "/Users/anton/Projects/sw-easychamp/"),
      easychamp("m1-worktree", "/Users/anton/Projects/sw-easychamp-worktree"),
      easychamp("m1-copy", "/Users/anton/work/sw-easychamp"),
    ]
    let output = ShellSummaries.build([
      machine("m1", threads: [
        try TestData.thread(id: "t-main", projectId: "m1-main", updatedAt: "2026-10-21T10:00:00.000Z"),
        try TestData.thread(id: "t-worktree", projectId: "m1-worktree", updatedAt: "2026-10-21T11:00:00.000Z"),
      ], projects: m1),
      machine("m4", threads: [
        try TestData.thread(id: "t-m4", projectId: "m4-main", updatedAt: "2026-10-21T12:00:00.000Z"),
      ], projects: [try easychamp("m4-main", "/Users/you/Projects/sw-easychamp")]),
      machine("m3", threads: [], projects: [try easychamp("m3-main", "/Users/you/Projects/sw-easychamp")]),
    ])
    #expect(output.projects.count == 1)
    let row = try #require(output.projects.first)
    // The copy worked in most recently opens; every record stays reachable from the row.
    #expect(row.ref == ProjectRef(environmentId: "m4", projectId: "m4-main"))
    #expect(Set(row.members.map(\.ref.projectId)) == ["m1-main", "m1-main-dup", "m1-worktree", "m1-copy", "m4-main", "m3-main"])
    // None is linked, so the phone never offers a live move between them.
    #expect(row.members.allSatisfy { !$0.isLinked })
    #expect(Set(output.threadsByProject[row.ref]?.map(\.ref.threadId) ?? []) == ["t-main", "t-worktree", "t-m4"])
  }

  @Test func otherMachinesOwnProjectsStayOutAsOnTheDesktop() throws {
    // The October 31 drawer: greet-app on the M4, and three unlinked
    // greet-app records on the M1 worker, each its own linked project.
    func greet(_ id: String, _ root: String, title: String = "greet-app") throws -> ProjectShell {
      var project = try TestData.project(id: id, title: title, root: root)
      project.workspaceSettings?.logicalProject = LogicalProject(id: "logical:\(id)", title: title, coordinatorId: "coordinator:logical:\(id)", members: [])
      return project
    }
    let m4 = machine("m4", threads: [try TestData.thread(id: "t-m4", projectId: "m4-greet")], projects: [
      try greet("m4-greet", "/Users/anton/Projects/experiments/greet-app-demo"),
      try greet("m4-fleet", "/Users/anton/Projects/experiments/swc-demo-greet-fleet", title: "greet-fleet"),
    ])
    let m1 = machine("m1", threads: [try TestData.thread(id: "t-m1", projectId: "m1-greet")], projects: [
      try greet("m1-greet", "/Users/anton/Projects/experiments/greet-app-demo"),
      try greet("m1-worker", "/Users/anton/.specwithcode/m1/scratch/greet-app-demo-worker-20261030"),
      try greet("m1-copy", "/Users/anton/Projects/experiments/greet-app-demo-m1"),
      try greet("m1-fleet", "/Users/anton/Projects/experiments/swc-demo-greet-fleet", title: "greet-fleet"),
    ])
    // Without a home machine every machine is listed, as before.
    #expect(ShellSummaries.build([m4, m1]).projects.count == 6)

    let output = ShellSummaries.build([m4, m1], home: ["m4"])
    #expect(output.projects.map(\.title) == ["greet-app", "greet-fleet"])
    #expect(output.projects.allSatisfy { $0.ref.environmentId == "m4" })
    #expect(output.recentThreads.map(\.ref.threadId) == ["t-m4"])
    #expect(output.threadsByProject.keys.allSatisfy { $0.environmentId == "m4" })
  }

  @Test func machinesALinkedProjectNamesAreListedLikeTheDesktopCatalog() throws {
    let logical = LogicalProject(id: "logical:shared", title: "Shared", coordinatorId: "coordinator:shared", members: [
      LogicalProjectMember(environmentId: "m4", projectId: "home", coordinatorThreadId: "project-coordinator:home"),
      LogicalProjectMember(environmentId: "m1", projectId: "copy", coordinatorThreadId: "project-coordinator:copy"),
    ])
    var home = try TestData.project(id: "home", title: "Shared", root: "/work/shared")
    home.workspaceSettings?.logicalProject = logical
    var copy = try TestData.project(id: "copy", title: "Shared", root: "/work/shared")
    copy.workspaceSettings?.logicalProject = logical
    // The desktop loads the whole named machine, so its own projects show too.
    let own = try TestData.project(id: "own", title: "M1 only", root: "/work/m1-only")
    // A machine only the M1's projects name is reached through it.
    var handed = try TestData.project(id: "handed", title: "Handed", root: "/work/handed")
    handed.workspaceSettings?.coordinatorBinding = CoordinatorBinding(epoch: 1, state: .active, successor: LogicalProjectMember(environmentId: "m3", projectId: "next", coordinatorThreadId: "project-coordinator:next"))
    let next = try TestData.project(id: "next", title: "Next", root: "/work/next")
    let stray = try TestData.project(id: "stray", title: "Stray", root: "/work/stray")
    let machines = [
      machine("m4", threads: [], projects: [home]),
      machine("m1", threads: [], projects: [copy, own, handed]),
      machine("m3", threads: [], projects: [next]),
      machine("m2", threads: [], projects: [stray]),
    ]
    #expect(ShellSummaries.listedMachines(machines, home: ["m4"]) == ["m4", "m1", "m3"])
    let output = ShellSummaries.build(machines, home: ["m4"])
    #expect(output.projects.map(\.title) == ["Handed", "M1 only", "Next", "Shared"])
    #expect(output.projects.first { $0.title == "Shared" }?.members.count == 2)
    // A home machine the phone no longer knows lists every machine.
    #expect(ShellSummaries.listedMachines(machines, home: ["gone"]).count == 4)
  }

  @Test func aHandoffToAnUnlistedWorkerKeepsTheSourceCopyListed() throws {
    var source = try TestData.thread(id: "source", projectId: "home")
    source.movedTo = ThreadMoveLink(threadId: "copy", projectId: "worker-project", kind: "handoff", environmentId: "m1")
    let m4 = machine("m4", threads: [source], projects: [try TestData.project(id: "home", title: "Home", root: "/work/home")])
    let m1 = machine("m1", threads: [try TestData.thread(id: "copy", projectId: "worker-project")], projects: [try TestData.project(id: "worker-project", title: "Worker copy", root: "/work/worker")])
    let output = ShellSummaries.build([m4, m1], home: ["m4"])
    #expect(output.projects.map(\.title) == ["Home"])
    #expect(output.recentThreads.map(\.ref.threadId) == ["source"])

    // A move to another project happens only on a machine the desktop lists.
    var moved = source
    moved.movedTo?.kind = "project"
    let listed = ShellSummaries.build([machine("m4", threads: [moved], projects: m4.snapshot?.projects ?? []), m1], home: ["m4"])
    #expect(listed.projects.map(\.title) == ["Home", "Worker copy"])
    #expect(listed.recentThreads.contains { $0.ref.threadId == "copy" })
  }

  @Test func forkStaysApartFromTheRepositoryItForked() throws {
    // The server's shape: canonicalKey follows `upstream`, origin is the checkout's own remote.
    var fork = RepositoryIdentity(canonicalKey: "github.com/team/app")
    fork.origin = .init(canonicalKey: "github.com/me/app")
    var forkElsewhere = RepositoryIdentity(canonicalKey: "github.com/me/app")
    forkElsewhere.origin = nil
    let upstream = RepositoryIdentity(canonicalKey: "github.com/team/app")
    let a = try TestData.project(id: "fork", title: "App", root: "/Users/x/app", identity: fork)
    let b = try TestData.project(id: "fork-no-upstream", title: "App", root: "/Users/y/app", identity: forkElsewhere)
    let c = try TestData.project(id: "clone", title: "App", root: "/Users/z/app", identity: upstream)
    let output = ShellSummaries.build([machine("e1", threads: [], projects: [a, c]), machine("e2", threads: [], projects: [b])])
    // Both checkouts of the fork group, with or without an upstream remote; the plain clone stays apart.
    #expect(output.projects.count == 2)
    let forkRow = try #require(output.projects.first { $0.members.count == 2 })
    #expect(Set(forkRow.members.map(\.ref.projectId)) == ["fork", "fork-no-upstream"])
  }

  @Test func repositoryOriginDecodes() throws {
    let json = #"{"canonicalKey":"github.com/team/app","locator":{"source":"git-remote","remoteName":"upstream","remoteUrl":"git@github.com:team/app.git"},"origin":{"canonicalKey":"github.com/me/app","displayName":"me/app"}}"#
    let identity = try TestData.decode(RepositoryIdentity.self, json)
    #expect(identity.groupingKey == "github.com/me/app")
    #expect(identity.groupingDisplayName == "me/app")
    let plain = try TestData.decode(RepositoryIdentity.self, #"{"canonicalKey":"github.com/team/app","displayName":"team/app","origin":null}"#)
    #expect(plain.groupingKey == "github.com/team/app")
    #expect(plain.groupingDisplayName == "team/app")
  }

  @Test func archivedCopyNeverLeadsALiveRow() throws {
    let repo = RepositoryIdentity(canonicalKey: "github.com/x/app")
    var old = try TestData.project(id: "old", title: "App", root: "/Users/x/old-app", identity: repo)
    old.workspaceSettings?.archived = true
    let live = try TestData.project(id: "live", title: "App", root: "/Users/y/app", identity: repo)
    let output = ShellSummaries.build([
      machine("e1", threads: [try TestData.thread(id: "late", projectId: "old", updatedAt: "2026-10-21T12:00:00.000Z")], projects: [old]),
      machine("e2", threads: [try TestData.thread(id: "early", projectId: "live", updatedAt: "2026-10-21T10:00:00.000Z")], projects: [live]),
    ])
    let row = try #require(output.projects.first)
    #expect(output.projects.count == 1)
    #expect(row.ref.projectId == "live")
    #expect(row.archived == false)

    var gone = live
    gone.workspaceSettings?.archived = true
    let allArchived = ShellSummaries.build([machine("e1", threads: [], projects: [old]), machine("e2", threads: [], projects: [gone])])
    #expect(allArchived.projects.first?.archived == true)
  }

  @Test func mergedRowIsNamedAsOnDesktop() throws {
    var repo = RepositoryIdentity(canonicalKey: "github.com/x/mono", displayName: "x/mono", name: "mono")
    repo.rootPath = "/Users/x/mono"
    let web = try TestData.project(id: "web", title: "Web", root: "/Users/x/mono/apps/web", identity: repo)
    let api = try TestData.project(id: "api", title: "API", root: "/Users/x/mono/apps/api", identity: repo)
    // Two custom names: the repository's name, whichever copy was used last.
    for latest in ["web", "api"] {
      let output = ShellSummaries.build([machine("env", threads: [try TestData.thread(id: "t", projectId: latest)], projects: [web, api])])
      #expect(output.projects.map(\.title) == ["x/mono"])
    }
    // One renamed copy beside one with its folder's name keeps the custom name.
    let named = try TestData.project(id: "a", title: "EasyChamp", root: "/Users/a/sw-easychamp", identity: repo)
    let folderNamed = try TestData.project(id: "b", title: "sw-easychamp", root: "/Users/b/sw-easychamp", identity: repo)
    let output = ShellSummaries.build([machine("e1", threads: [], projects: [folderNamed]), machine("e2", threads: [], projects: [named])])
    #expect(output.projects.map(\.title) == ["EasyChamp"])
  }

  @Test func secondRegistrationOfALinkedFolderDoesNotPullInTheRepository() throws {
    let repo = RepositoryIdentity(canonicalKey: "github.com/x/app")
    let logical = LogicalProject(id: "logical:app", title: "App", coordinatorId: "coordinator:logical:app")
    var l1 = try TestData.project(id: "l1", title: "App", root: "/Users/x/app", identity: repo)
    l1.workspaceSettings?.logicalProject = logical
    var l2 = try TestData.project(id: "l2", title: "App", root: "/Users/y/app", identity: repo)
    l2.workspaceSettings?.logicalProject = logical
    let dup = try TestData.project(id: "dup", title: "App", root: "/Users/x/app/", identity: repo)
    let other = try TestData.project(id: "other", title: "App", root: "/Users/x/other-app", identity: repo)
    let far = try TestData.project(id: "far", title: "App", root: "/Users/z/app", identity: repo)
    let output = ShellSummaries.build([
      machine("e1", threads: [], projects: [l1, dup, other]),
      machine("e2", threads: [], projects: [l2]),
      machine("e3", threads: [], projects: [far]),
    ])
    let rows = output.projects.map { Set($0.members.map(\.ref.projectId)) }
    #expect(Set(rows) == [["l1", "l2", "dup"], ["other", "far"]])
  }

  @Test func differentRepositoriesWithOneNameStaySeparate() throws {
    let a = try TestData.project(id: "a", title: "App", root: "/Users/x/app", identity: TestData.identity)
    let b = try TestData.project(id: "b", title: "App", root: "/Users/y/app", identity: TestData.otherIdentity)
    let c = try TestData.project(id: "c", title: "App", root: "/Users/z/app")
    let output = ShellSummaries.build([machine("env", threads: [], projects: [a, b, c])])
    #expect(output.projects.count == 3)
  }

  @Test func duplicatesFixtureListsEachProjectOnce() {
    let titles = FixtureDuplicates.output(now: Date()).projects.map(\.title)
    #expect(titles.sorted() == ["Active check", "Archived check", "EasyChamp", "Notes", "SpecWeave"])
    let projects = FixtureDuplicates.output(now: Date()).projects
    #expect(projects.filter { $0.isAutomated && !$0.archived }.map(\.title) == ["Active check"])
    #expect(projects.filter(\.archived).map(\.title) == ["Archived check"])
  }

  @Test func sameFolderTwiceOnOneMachineIsOneRow() throws {
    let a = try TestData.project(id: "a", title: "Notes", root: "/Users/x/notes")
    let b = try TestData.project(id: "b", title: "notes", root: "/Users/x/notes/")
    let other = try TestData.project(id: "c", title: "Notes", root: "/Users/x/other-notes")
    let output = ShellSummaries.build([machine("env", threads: [], projects: [a, b, other])])
    // Without a repository, only the same folder merges; the same name elsewhere stays its own project.
    #expect(output.projects.count == 2)
  }

  @Test func foldersOfOneRepositoryShareARowAsOnDesktop() throws {
    var repo = RepositoryIdentity(canonicalKey: "github.com/x/mono")
    repo.rootPath = "/Users/x/mono"
    let web = try TestData.project(id: "web", title: "Web", root: "/Users/x/mono/apps/web", identity: repo)
    let api = try TestData.project(id: "api", title: "API", root: "/Users/x/mono/apps/api", identity: repo)
    let output = ShellSummaries.build([machine("env", threads: [], projects: [web, api])])
    #expect(output.projects.count == 1)
    #expect(output.projects.first?.members.count == 2)
  }

  @Test func linkedCopyStaysLinkedBesideAnUnlinkedCopy() throws {
    let repo = RepositoryIdentity(canonicalKey: "github.com/x/app")
    let logical = LogicalProject(id: "logical:app", title: "App", coordinatorId: "coordinator:logical:app")
    var a = try TestData.project(id: "a", title: "App", root: "/Users/x/app", identity: repo)
    a.workspaceSettings?.logicalProject = logical
    var b = try TestData.project(id: "b", title: "App", root: "/Users/y/app", identity: repo)
    b.workspaceSettings?.logicalProject = logical
    let stray = try TestData.project(id: "stray", title: "App", root: "/Users/z/app", identity: repo)
    let output = ShellSummaries.build([
      machine("e1", threads: [], projects: [a]),
      machine("e2", threads: [], projects: [b]),
      machine("e3", threads: [], projects: [stray]),
    ])
    // a and b merge through their linked project; the unlinked stray stays its own row, as on the desktop.
    #expect(output.projects.count == 2)
    let linkedProject = try #require(output.projects.first { $0.title == "App" && $0.members.count == 2 })
    let linked = Set(linkedProject.members.filter(\.isLinked).map(\.ref.environmentId))
    #expect(linked == ["e1", "e2"])
    let strayProject = try #require(output.projects.first { $0.ref.projectId == "stray" })
    #expect(strayProject.ref.environmentId == "e3")
  }

  @Test func rowLeadsWithALinkedCopyOverANewerUnlinkedOne() throws {
    let logical = LogicalProject(id: "logical:app", title: "App", coordinatorId: "coordinator:logical:app")
    var a = try TestData.project(id: "a", title: "App", root: "/Users/x/app")
    a.workspaceSettings?.logicalProject = logical
    var b = try TestData.project(id: "b", title: "App", root: "/Users/y/app")
    b.workspaceSettings?.logicalProject = logical
    let stray = try TestData.project(id: "stray", title: "App", root: "/Users/x/app/")
    let output = ShellSummaries.build([
      machine("e1", threads: [
        try TestData.thread(id: "t-a", projectId: "a", updatedAt: "2026-10-21T10:00:00.000Z"),
        try TestData.thread(id: "t-stray", projectId: "stray", updatedAt: "2026-10-21T12:00:00.000Z"),
      ], projects: [a, stray]),
      machine("e2", threads: [
        try TestData.thread(id: "t-b", projectId: "b", updatedAt: "2026-10-21T11:00:00.000Z"),
      ], projects: [b]),
    ])
    #expect(output.projects.count == 1)
    let row = try #require(output.projects.first)
    #expect(row.ref == ProjectRef(environmentId: "e2", projectId: "b"))
    #expect(row.members.count == 3)
    #expect(output.threadsByProject[row.ref]?.count == 3)
  }

  @Test func offlineLinkedCopyStillLeadsOverAnUnlinkedOne() throws {
    let logical = LogicalProject(id: "logical:app", title: "App", coordinatorId: "coordinator:logical:app")
    let stray = try TestData.project(id: "stray", title: "App", root: "/Users/x/app/")
    var a = try TestData.project(id: "a", title: "App", root: "/Users/x/app")
    a.workspaceSettings?.logicalProject = logical
    var b = try TestData.project(id: "b", title: "App", root: "/Users/y/app")
    b.workspaceSettings?.logicalProject = logical
    var e1 = machine("e1", threads: [], projects: [stray, a])
    e1.online = false
    var e2 = machine("e2", threads: [], projects: [b])
    e2.online = false
    let output = ShellSummaries.build([e1, e2])
    #expect(output.projects.count == 1)
    #expect(output.projects.first?.ref.projectId != "stray")
  }

  @Test func duplicatesFixtureMergesThreadsOfBothCopies() throws {
    let output = FixtureDuplicates.output(now: Date())
    let notes = try #require(output.projects.first { $0.title == "Notes" })
    #expect(output.threadsByProject[notes.ref]?.map(\.ref.threadId) == ["t-signup"])
  }

  @Test func checkCopiesOfARepositoryStayUnderAutomated() throws {
    let repo = RepositoryIdentity(canonicalKey: "github.com/x/app")
    let mine = try TestData.project(id: "mine", title: "App", root: "/Users/x/Projects/app", identity: repo)
    let proof = try TestData.project(id: "proof", title: "App", root: "/Users/x/.local/share/specweave/fleet/handoff-proof/app", identity: repo)
    let output = ShellSummaries.build([machine("env", threads: [], projects: [mine, proof])])
    #expect(output.projects.map(\.isAutomated).sorted { !$0 && $1 } == [false, true])
  }

  @Test func aideComesFromTheLowestEnvironmentId() throws {
    var personal = try TestData.project(id: "aide", title: "Persi")
    personal.workspaceSettings?.kind = .personal
    let output = ShellSummaries.build([
      machine("env_b", threads: [], projects: [personal, try TestData.project()]),
      machine("env_a", threads: [], projects: [personal]),
    ])
    #expect(output.aide?.ref == ProjectRef(environmentId: "env_a", projectId: "aide"))
    #expect(output.aide?.kind == .personal)
    #expect(output.projects.map(\.ref) == [ProjectRef(environmentId: "env_b", projectId: "proj_1")])
  }

  @Test func activeAideBeatsAnArchivedOneOnALowerEnvironment() throws {
    var personal = try TestData.project(id: "aide", title: "Persi")
    personal.workspaceSettings?.kind = .personal
    var archived = personal
    archived.workspaceSettings?.archived = true
    let output = ShellSummaries.build([
      machine("a", threads: [], projects: [archived]),
      machine("b", threads: [], projects: [personal]),
    ])
    #expect(output.aide?.ref.environmentId == "b")
    #expect(output.aide?.archived == false)

    // With no active one anywhere, the archived Persi is still returned.
    let only = ShellSummaries.build([machine("a", threads: [], projects: [archived])])
    #expect(only.aide?.ref == ProjectRef(environmentId: "a", projectId: "aide"))
    #expect(only.aide?.archived == true)
  }

  @Test func aideTurnedOffHidesAideAndItsChats() throws {
    var personal = try TestData.project(id: "aide", title: "Persi", root: "/aide")
    personal.workspaceSettings?.kind = .personal
    let code = try TestData.project(id: "proj_1", title: "Web", root: "/web")
    let machines = [machine("m4", threads: [
      try TestData.thread(id: "ask", projectId: "aide", updatedAt: "2026-10-21T12:00:00.000Z"),
      try TestData.thread(id: "work", projectId: "proj_1", updatedAt: "2026-10-21T10:00:00.000Z"),
    ], projects: [personal, code])]

    let shown = ShellSummaries.build(machines)
    #expect(shown.aide?.ref == ProjectRef(environmentId: "m4", projectId: "aide"))
    #expect(shown.recentThreads.map(\.ref.threadId) == ["ask", "work"])

    let hidden = ShellSummaries.build(machines, includeAide: false)
    #expect(hidden.aide == nil)
    #expect(hidden.projects.map(\.title) == ["Web"])
    #expect(hidden.recentThreads.map(\.ref.threadId) == ["work"])
    #expect(hidden.threadsByProject[ProjectRef(environmentId: "m4", projectId: "aide")] == nil)
    #expect(hidden.threadsByProject.values.joined().allSatisfy { $0.ref.threadId != "ask" })
  }

  @Test func everyListedMachinesPercyIsASeat() throws {
    // Anton, November 17, 2026: the phone showed only m1's Persi, with no way to open m4's.
    var personal = try TestData.project(id: "aide", title: "Persi", root: "/aide")
    personal.workspaceSettings?.kind = .personal
    let m1 = machine("m1", threads: [try TestData.thread(id: "m1-ask", projectId: "aide")], projects: [personal])
    let m4 = machine("m4", threads: [try TestData.thread(id: "m4-ask", projectId: "aide")], projects: [personal])
    let stranger = machine("other", threads: [try TestData.thread(id: "their-ask", projectId: "aide")], projects: [personal])

    let output = ShellSummaries.build([m4, m1, stranger], home: ["m1", "m4"])
    let m1Ref = ProjectRef(environmentId: "m1", projectId: "aide")
    let m4Ref = ProjectRef(environmentId: "m4", projectId: "aide")
    #expect(output.aide?.ref == m1Ref)
    #expect(output.aideSeats.map(\.ref) == [m1Ref, m4Ref])
    #expect(output.threadsByProject[m4Ref]?.map(\.ref.threadId) == ["m4-ask"])
    // A machine the phone does not list never offers its Persi.
    #expect(!output.aideSeats.contains { $0.ref.environmentId == "other" })
    #expect(!output.recentThreads.contains { $0.ref.threadId == "their-ask" })
  }

  @Test func aideOnAMachineTheDesktopDoesNotListIsStillFound() throws {
    // The #1123 regression: the phone's home is the M4, and Persi lives on the
    // M1, which no listed project links to. M1's own projects stay out.
    var personal = try TestData.project(id: "aide", title: "Persi", root: "/aide")
    personal.workspaceSettings?.kind = .personal
    let m4 = machine("m4", threads: [try TestData.thread(id: "work", projectId: "web")], projects: [try TestData.project(id: "web", title: "Web", root: "/web")])
    let m1 = machine("m1", threads: [
      try TestData.thread(id: "ask", projectId: "aide"),
      try TestData.thread(id: "stray-chat", projectId: "stray"),
    ], projects: [personal, try TestData.project(id: "stray", title: "Stray", root: "/stray")])

    let output = ShellSummaries.build([m4, m1], home: ["m4"])
    let aideRef = ProjectRef(environmentId: "m1", projectId: "aide")
    #expect(output.aide?.ref == aideRef)
    #expect(output.projects.map(\.title) == ["Web"])
    #expect(output.threadsByProject[aideRef]?.map(\.ref.threadId) == ["ask"])
    #expect(Set(output.recentThreads.map(\.ref.threadId)) == ["work", "ask"])

    // A listed machine's Persi wins over another machine's.
    var homeAide = personal
    homeAide.id = "home-aide"
    let m4WithAide = machine("m4", threads: [], projects: [homeAide])
    #expect(ShellSummaries.build([m4WithAide, m1], home: ["m4"]).aide?.ref == ProjectRef(environmentId: "m4", projectId: "home-aide"))

    // An active Persi elsewhere beats an archived one at home.
    homeAide.workspaceSettings?.archived = true
    let archivedHome = machine("m4", threads: [], projects: [homeAide])
    #expect(ShellSummaries.build([archivedHome, m1], home: ["m4"]).aide?.ref == aideRef)

    // Turned off, no machine's Persi is found.
    let off = ShellSummaries.build([m4, m1], home: ["m4"], includeAide: false)
    #expect(off.aide == nil)
    #expect(off.recentThreads.map(\.ref.threadId) == ["work"])
  }

  @Test func pinnedProjectsComeFirst() throws {
    let projects = try [
      TestData.project(id: "a", title: "Alpha", root: "/w/alpha"),
      TestData.project(id: "b", title: "Beta", root: "/w/beta/"),
      TestData.project(id: "c", title: "Gamma", root: "/w/gamma"),
    ]
    let order = SidebarProjectOrder(pinned: ["env:/w/beta"])
    let output = ShellSummaries.build([machine("env", threads: [], projects: projects, order: order)])
    #expect(output.projects.map(\.title) == ["Beta", "Alpha", "Gamma"])
    #expect(output.projects.map(\.isPinned) == [true, false, false])
  }

  @Test func projectsFollowTheDesktopsSavedOrder() throws {
    let projects = try [
      TestData.project(id: "a", title: "Alpha", root: "/w/alpha"),
      TestData.project(id: "b", title: "Beta", root: "/w/beta"),
      TestData.project(id: "c", title: "Gamma", root: "/w/gamma"),
      TestData.project(id: "d", title: "Delta", root: "/w/delta"),
      TestData.project(id: "n", title: "New", root: "/w/new"),
    ]
    let order = SidebarProjectOrder(
      pinned: ["env:/w/gamma", "env:/w/alpha"],
      unpinned: ["env:/w/delta", "env:/w/gone", "env:/w/beta"]
    )
    let output = ShellSummaries.build([machine("env", threads: [], projects: projects, order: order)])
    // Pinned in their order, then the project the order never saw, then the rest in order.
    #expect(output.projects.map(\.title) == ["Gamma", "Alpha", "New", "Delta", "Beta"])
    #expect(output.projects.map(\.isPinned) == [true, true, false, false, false])
  }

  @Test func theFirstHomeMachinesOrderWins() throws {
    let projects = try [
      TestData.project(id: "a", title: "Alpha", root: "/w/alpha"),
      TestData.project(id: "b", title: "Beta", root: "/w/beta"),
    ]
    let main = SidebarProjectOrder(unpinned: ["main:/w/beta", "main:/w/alpha"])
    let other = SidebarProjectOrder(unpinned: ["main:/w/alpha", "main:/w/beta"])
    // The worker sorts first by id; the main machine was paired first and is home.
    let output = ShellSummaries.build([
      machine("main", threads: [], projects: projects, order: main),
      machine("a-worker", threads: [], projects: [], order: other),
    ], home: ["main"])
    #expect(output.projects.map(\.title) == ["Beta", "Alpha"])
  }

  @Test func aMergedProjectTakesItsPlaceFromAnyMember() throws {
    var here = try TestData.project(id: "p1", title: "Shared", root: "/w/shared")
    here.workspaceSettings?.logicalProject = LogicalProject(id: "lp", title: "Shared", coordinatorId: "c")
    var there = try TestData.project(id: "p2", title: "Shared", root: "/x/shared")
    there.workspaceSettings?.logicalProject = LogicalProject(id: "lp", title: "Shared", coordinatorId: "c")
    let solo = try TestData.project(id: "s", title: "Solo", root: "/w/solo")
    let order = SidebarProjectOrder(unpinned: ["env:/w/solo", "logical-project:lp"])
    let output = ShellSummaries.build([
      machine("env", threads: [], projects: [here, solo], order: order),
      machine("env2", threads: [], projects: [there]),
    ])
    #expect(output.projects.map(\.title) == ["Solo", "Shared"])
  }

  @Test func aLinkedProjectIsPlacedByItsLogicalKeyOnly() throws {
    let identity = RepositoryIdentity(canonicalKey: "github.com/example/repo")
    var linked = try TestData.project(id: "l", title: "Linked", root: "/w/linked", identity: identity)
    linked.workspaceSettings?.logicalProject = LogicalProject(id: "lp", title: "Linked", coordinatorId: "c")
    let checkout = try TestData.project(id: "u", title: "Checkout", root: "/w/checkout", identity: identity)
    let other = try TestData.project(id: "o", title: "Other", root: "/w/other")
    // The repository key belongs to the unlinked checkout's row, and it is pinned.
    let order = SidebarProjectOrder(pinned: ["github.com/example/repo"], unpinned: ["env:/w/other", "logical-project:lp"])
    let output = ShellSummaries.build([machine("env", threads: [], projects: [linked, checkout, other], order: order)])
    #expect(output.projects.map(\.title) == ["Checkout", "Other", "Linked"])
    #expect(output.projects.map(\.isPinned) == [true, false, false])
  }

  @Test func pinsComeFromTheSameOrderAsThePlaces() throws {
    let projects = try [
      TestData.project(id: "a", title: "Alpha", root: "/w/alpha"),
      TestData.project(id: "b", title: "Beta", root: "/w/beta"),
    ]
    let main = SidebarProjectOrder(unpinned: ["main:/w/beta", "main:/w/alpha"])
    let worker = SidebarProjectOrder(pinned: ["main:/w/alpha"])
    let output = ShellSummaries.build([
      machine("main", threads: [], projects: projects, order: main),
      machine("worker", threads: [], projects: [], order: worker),
    ], home: ["main"])
    #expect(output.projects.map(\.title) == ["Beta", "Alpha"])
    #expect(output.projects.allSatisfy { !$0.isPinned })
  }

  @Test func subfolderKeysUseTheOriginKeyToo() throws {
    var identity = RepositoryIdentity(canonicalKey: "github.com/fork/repo")
    identity.rootPath = "/w/repo"
    identity.origin = RepositoryIdentity.Origin(canonicalKey: "github.com/upstream/repo")
    let project = try TestData.project(id: "p", root: "/w/repo/app", identity: identity)
    #expect(ProjectPinning.projectKeys(project, environmentId: "env").contains("github.com/upstream/repo::app"))
  }

  @Test func ranksMatchPinnedMembers() {
    let order = SidebarProjectOrder(pinned: ["old-key", "other"], unpinned: ["k2"], pinnedMembers: ["old-key": ["env:p"]])
    #expect(ProjectOrdering.rank(keys: ["k1"], members: ["env:p"], in: order) == ProjectOrdering.Rank(pinned: 0))
    #expect(ProjectOrdering.rank(keys: ["k2"], members: [], in: order) == ProjectOrdering.Rank(unpinned: 0))
    #expect(ProjectOrdering.rank(keys: ["k2"], members: [], in: nil) == ProjectOrdering.Rank())
    #expect(ProjectOrdering.precedes(nil, ProjectOrdering.Rank(unpinned: 0), pinned: false) == true)
    #expect(ProjectOrdering.precedes(nil, ProjectOrdering.Rank(pinned: 0), pinned: true) == false)
    #expect(ProjectOrdering.precedes(nil, nil, pinned: true) == nil)
  }

  @Test func pinMatchingFollowsTheWebKeys() throws {
    var logical = try TestData.project(id: "l", root: "/w/logical")
    logical.workspaceSettings?.logicalProject = LogicalProject(id: "lp1", title: "Logical", coordinatorId: "c")
    let repo = try TestData.project(id: "r", root: "/w/repo/packages/app", identity: {
      var identity = RepositoryIdentity(canonicalKey: "github.com/example/repo")
      identity.rootPath = "/w/repo"
      return identity
    }())
    let member = try TestData.project(id: "m", root: "/w/member")
    let unpinned = try TestData.project(id: "u", root: "/w/other")
    let orders = [SidebarProjectOrder(
      pinned: ["logical-project:lp1", "github.com/example/repo::packages/app", "group-key"],
      pinnedMembers: ["group-key": ["env:m"]]
    )]
    #expect(ProjectPinning.isPinned(logical, environmentId: "env", orders: orders))
    #expect(ProjectPinning.isPinned(repo, environmentId: "env", orders: orders))
    #expect(ProjectPinning.isPinned(member, environmentId: "env", orders: orders))
    #expect(!ProjectPinning.isPinned(unpinned, environmentId: "env", orders: orders))
    #expect(!ProjectPinning.isPinned(member, environmentId: "env", orders: []))
  }

  @Test func normalizesPaths() {
    #expect(ProjectPinning.normalizePath(" /w/beta/ ") == "/w/beta")
    #expect(ProjectPinning.normalizePath("/") == "/")
    #expect(ProjectPinning.normalizePath("C:/Users/X/") == "c:\\users\\x")
    #expect(ProjectPinning.normalizePath("C:\\") == "c:\\")
  }

  @Test func recentKeepsThirtyByStableActivityRatherThanPinnedOrStreamTime() throws {
    var threads = try (0..<35).map { index in
      try TestData.thread(id: "t\(index)", updatedAt: String(format: "2026-10-18T06:%02d:00.000Z", index))
    }
    for index in threads.indices {
      threads[index].latestUserMessageAt = threads[index].updatedAt
    }
    threads[0].pinnedAt = Date()
    let output = ShellSummaries.build([machine("env", threads: threads, projects: [try TestData.project()])])
    #expect(output.recentThreads.count == 30)
    #expect(output.recentThreads.first?.ref.threadId == "t34")
    #expect(output.recentThreads[1].ref.threadId == "t33")
    #expect(output.recentThreads.last?.ref.threadId == "t5")
  }

  @Test func projectCountsWorkAndUnread() throws {
    var working = try TestData.thread(id: "w")
    working.status = .running
    var waiting = try TestData.thread(id: "q")
    waiting.pendingRuntimeRequest = PendingRuntimeRequestSummary(id: "r", kind: .command, createdAt: Date())
    var unread = try TestData.thread(id: "u")
    unread.latestRunCompletedAt = TestData.date("2026-10-18T06:10:00.000Z")
    unread.lastVisitedAt = TestData.date("2026-10-18T06:00:00.000Z")
    let output = ShellSummaries.build([machine("env", threads: [working, waiting, unread], projects: [try TestData.project()])])
    let project = try #require(output.projects.first)
    #expect(project.workingCount == 2)
    #expect(project.hasUnread)
    #expect(project.machineLabel == "ENV")
  }

  @Test func machinesWithoutAShellContributeNothing() {
    let output = ShellSummaries.build([ShellSummaries.Machine(environmentId: "env", label: "M4", online: false, snapshot: nil)])
    #expect(output.aide == nil)
    #expect(output.projects.isEmpty)
    #expect(output.recentThreads.isEmpty)
  }
}

@Suite struct CoordinatorRoutingTests {
  @Test func usesTheStoredThread() throws {
    let project = try TestData.project()
    #expect(CoordinatorRouting.resolve(project) == .known("project-coordinator:proj_1"))
    var custom = project
    custom.workspaceSettings?.coordinatorThreadId = "thr_coord"
    #expect(CoordinatorRouting.resolve(custom) == .known("thr_coord"))
    #expect(CoordinatorRouting.threadId(for: custom, projectId: "proj_1") == "thr_coord")
  }

  @Test func fallsBackToTheDefaultIdAndAsksForAStart() throws {
    var project = try TestData.project(id: "p9")
    project.workspaceSettings?.coordinatorThreadId = nil
    #expect(CoordinatorRouting.resolve(project) == .needsStart(fallback: "project-coordinator:p9"))
    #expect(CoordinatorRouting.threadId(for: project, projectId: "p9") == "project-coordinator:p9")
    #expect(CoordinatorRouting.threadId(for: nil, projectId: "p7") == "project-coordinator:p7")
  }
}

@Suite struct AideSettingTests {
  typealias M = AideSetting.Machine

  @Test func anyMachineWithAideOnShowsIt() {
    #expect(AideSetting.visible([M(environmentId: "a", displayName: "A", aideEnabled: false), M(environmentId: "b", displayName: "B", aideEnabled: true)], previous: false))
    #expect(!AideSetting.visible([M(environmentId: "a", displayName: "A", aideEnabled: false)], previous: true))
    #expect(!AideSetting.visible([], previous: true))
    // A switched-off pairing has no say, even with Persi saved as on.
    #expect(!AideSetting.visible([M(environmentId: "a", displayName: "A", aideEnabled: false), M(environmentId: "b", displayName: "B", enabled: false, aideEnabled: nil, cachedAideEnabled: true)], previous: true))
  }

  @Test func coldStartUsesTheSavedSettingThenKeepsThePreviousAnswer() {
    // Saved on the phone, no live settings yet: Persi shows at once.
    #expect(AideSetting.visible([M(environmentId: "a", displayName: "A", aideEnabled: nil, cachedAideEnabled: true)], previous: false))
    // A live answer replaces the saved one.
    #expect(!AideSetting.visible([M(environmentId: "a", displayName: "A", aideEnabled: false, cachedAideEnabled: true)], previous: true))
    // Nothing known about a switched-on machine: the previous answer stands either way.
    let unknown = [M(environmentId: "a", displayName: "A", aideEnabled: false), M(environmentId: "b", displayName: "B", aideEnabled: nil)]
    #expect(AideSetting.visible(unknown, previous: true))
    #expect(!AideSetting.visible(unknown, previous: false))
    // A machine never reached, with nothing saved, has no say yet.
    #expect(!AideSetting.visible([M(environmentId: "a", displayName: "A", aideEnabled: false), M(environmentId: "b", displayName: "B", aideEnabled: nil, listed: false)], previous: true))
    // A switched-off pairing never answers, so it does not hold the answer.
    #expect(!AideSetting.visible([M(environmentId: "a", displayName: "A", aideEnabled: false), M(environmentId: "b", displayName: "B", enabled: false, aideEnabled: nil)], previous: true))
  }

  @Test func targetPrefersTheLowestIdWhenItHasAideOn() throws {
    let machines = [M(environmentId: "b", displayName: "B", aideEnabled: true), M(environmentId: "a", displayName: "A", aideEnabled: true)]
    #expect(try AideSetting.target(machines, readOnlyReason: "ro") == "a")
  }

  @Test func targetSkipsAMachineWhoseOwnSettingIsOff() throws {
    // The desktop wrote the switch only to the machine connected at the time.
    let machines = [M(environmentId: "a", displayName: "M4", aideEnabled: false), M(environmentId: "b", displayName: "Mac mini", aideEnabled: true)]
    #expect(try AideSetting.target(machines, readOnlyReason: "ro") == "b")
  }

  @Test func targetNamesTheMachineThatRefuses() {
    let machines = [M(environmentId: "b", displayName: "Mac mini", aideEnabled: false), M(environmentId: "a", displayName: "M4", aideEnabled: false)]
    #expect(throws: SyncError.aideDisabledOn(label: "M4")) { try AideSetting.target(machines, readOnlyReason: "ro") }
    #expect(SyncError.aideDisabledOn(label: "M4").localizedDescription == "Persi is turned off on M4. Turn it on in Settings there.")
    #expect(throws: SyncError.aideDisabled) { try AideSetting.target([], readOnlyReason: "ro") }
  }

  @Test func targetNeedsAnOperablePairingWithAideOn() throws {
    let readOnly = [M(environmentId: "a", displayName: "M4", aideEnabled: true, canOperate: false), M(environmentId: "b", displayName: "Mac mini", aideEnabled: false)]
    #expect(throws: SyncError.sendBlocked("ro")) { try AideSetting.target(readOnly, readOnlyReason: "ro") }
    let mixed = [M(environmentId: "a", displayName: "M4", aideEnabled: true, canOperate: false), M(environmentId: "b", displayName: "Mac mini", aideEnabled: true)]
    #expect(try AideSetting.target(mixed, readOnlyReason: "ro") == "b")
  }
}

/// One Persi for linked machines (1448 AC-14): two linked seats, on Studio
/// and Laptop, and an assistant on Desktop that never joined.
@Suite struct OnePercyTests {
  static let link = "percy-link"
  let studio = ProjectRef(environmentId: "env-a-studio", projectId: "percy")
  let laptop = ProjectRef(environmentId: "env-b-laptop", projectId: "percy")
  let desktop = ProjectRef(environmentId: "env-c-desktop", projectId: "assistant")

  /// A machine's assistant. `members` names the link's seats; fewer than two is no link.
  func assistant(_ ref: ProjectRef, members: [ProjectRef] = [], routineOwner: Bool? = nil, title: String = "Persi") throws -> ProjectShell {
    var project = try TestData.project(id: ref.projectId, title: "Assistant", root: "/assistant")
    project.workspaceSettings?.kind = .personal
    if !members.isEmpty {
      project.workspaceSettings?.logicalProject = LogicalProject(id: Self.link, title: title, coordinatorId: "c", members: members.map {
        LogicalProjectMember(environmentId: $0.environmentId, projectId: $0.projectId, coordinatorThreadId: "project-coordinator:\($0.projectId)")
      })
      project.workspaceSettings?.coordinatorBinding = CoordinatorBinding(epoch: 1, state: .active, routineOwner: routineOwner)
    }
    return project
  }

  func machine(_ ref: ProjectRef, _ label: String, _ project: ProjectShell?, threads: [ThreadShell] = [], online: Bool = true, settling: Bool = false) -> ShellSummaries.Machine {
    ShellSummaries.Machine(environmentId: ref.environmentId, label: label, online: online, settling: settling, snapshot: project.map { ShellSnapshot(threads: threads, projects: [$0]) })
  }

  func chat(_ id: String, _ ref: ProjectRef, at time: String) throws -> ThreadShell {
    try TestData.thread(id: id, projectId: ref.projectId, updatedAt: "2026-11-24T\(time):00.000Z")
  }

  /// Studio and Laptop linked, Desktop on its own; `runner` runs the routines.
  func fleet(runner: ProjectRef? = nil, offline: Set<String> = [], settling: Set<String> = []) throws -> [ShellSummaries.Machine] {
    let seats = [studio, laptop]
    func flag(_ ref: ProjectRef) -> Bool? { runner.map { $0 == ref } }
    func up(_ ref: ProjectRef) -> Bool { !offline.contains(ref.environmentId) && !settling.contains(ref.environmentId) }
    return [
      machine(studio, "Studio", try assistant(studio, members: seats, routineOwner: flag(studio)), threads: [try chat("s-old", studio, at: "08:00"), try chat("s-new", studio, at: "12:00")], online: up(studio), settling: settling.contains(studio.environmentId)),
      machine(laptop, "Laptop", try assistant(laptop, members: seats, routineOwner: flag(laptop)), threads: [try chat("l-mid", laptop, at: "10:00")], online: up(laptop), settling: settling.contains(laptop.environmentId)),
      machine(desktop, "Desktop", try assistant(desktop), threads: [try chat("d-own", desktop, at: "11:00")], online: up(desktop)),
    ]
  }

  @Test func linkedSeatsAreOneRowNamedByTheLink() throws {
    var machines = try fleet(runner: studio)
    machines[0].snapshot?.projects[0].workspaceSettings?.logicalProject?.title = "Our Persi"
    let output = ShellSummaries.build(machines)
    #expect(output.aideSeats.count == 2)
    let row = try #require(output.aideSeats.first)
    #expect(output.aide == row)
    #expect(row.isLinkedAide)
    #expect(row.logicalProjectId == Self.link)
    #expect(row.members.map(\.ref) == [studio, laptop])
    #expect(row.contains(laptop))
    // The link's name, and no machine name.
    #expect(row.aideRowTitle == "Our Persi")
    #expect(row.aideRowSubtitle == nil)
    #expect(row.aideOfflineLines.isEmpty)
  }

  @Test func legacyPersonalTitlesUseTheCurrentDefaultName() throws {
    var machines = try fleet(runner: studio)
    machines[0].snapshot?.projects[0].workspaceSettings?.logicalProject?.title = "Percy"
    let row = try #require(ShellSummaries.build(machines).aide)
    #expect(row.title == "Persi")
    #expect(row.aideRowTitle == "Persi")

    var personal = try assistant(desktop)
    personal.title = "Percy"
    #expect(personal.displayTitle == "Persi")
    personal.title = "Percy Notes"
    #expect(personal.displayTitle == "Percy Notes")
    let code = try TestData.project(id: "code", title: "Percy", root: "/code")
    #expect(code.displayTitle == "Percy")
  }

  @Test func theLinkedRowSumsItsSeatsCounts() throws {
    var machines = try fleet(runner: studio)
    machines[0].snapshot?.threads[0].status = .running
    machines[1].snapshot?.threads[0].status = .running
    machines[1].snapshot?.threads[0].latestRunCompletedAt = TestData.date("2026-11-24T10:00:00.000Z")
    machines[1].snapshot?.threads[0].lastVisitedAt = TestData.date("2026-11-24T09:00:00.000Z")
    let row = try #require(ShellSummaries.build(machines).aide)
    #expect(row.workingCount == 2)
    // Unread on Laptop shows on the row that opens Studio.
    #expect(row.ref == studio)
    #expect(row.hasUnread)
    // The assistant that never joined keeps its own count.
    #expect(ShellSummaries.build(machines).aideSeats.last?.workingCount == 0)
  }

  @Test func anAssistantThatDidNotJoinKeepsItsRowAndSaysSo() throws {
    let output = ShellSummaries.build(try fleet(runner: studio))
    let own = try #require(output.aideSeats.last)
    #expect(own.ref == desktop)
    #expect(!own.isLinkedAide)
    #expect(own.aideNotJoined)
    #expect(own.aideRowTitle == "Persi on Desktop")
    #expect(own.aideRowSubtitle == "not joined")
    #expect(output.threadsByProject[desktop]?.map(\.ref.threadId) == ["d-own"])
    // Its chats stay out of the linked Persi's list.
    #expect(output.threadsByProject[studio]?.contains { $0.ref.threadId == "d-own" } == false)
  }

  @Test func thePhoneTalksToTheRoutineRunnerWhileItIsOnline() throws {
    // Laptop runs the routines; the lowest environment id is Studio.
    let output = ShellSummaries.build(try fleet(runner: laptop))
    #expect(output.aide?.ref == laptop)
    #expect(output.aide?.members.map(\.ref) == [laptop, studio])
    #expect(output.aide?.members.first?.isCoordinator == true)
    #expect(output.aide?.machineOnline == true)
  }

  @Test func aDepartedSeatCannotClaimTheLinkedConversation() throws {
    var machines = try fleet()
    machines[2].snapshot?.projects[0] = try assistant(desktop, members: [studio, laptop, desktop], routineOwner: true)

    let output = ShellSummaries.build(machines)
    let linked = try #require(output.aide)
    #expect(linked.ref == studio)
    #expect(linked.members.map(\.ref) == [studio, laptop])
    #expect(output.aideSeats.map(\.ref) == [studio, desktop])
    #expect(output.aideSeats.last?.aideRowSubtitle == "not joined")
    #expect(output.threadsByProject[desktop]?.map(\.ref.threadId) == ["d-own"])
    #expect(output.threadsByProject[studio]?.contains { $0.ref.environmentId == desktop.environmentId } == false)
  }

  @Test func aReadOnlyRunnerYieldsToAnOnlineWritableSeat() throws {
    var machines = try fleet(runner: studio)
    machines[0].canOperate = false
    #expect(ShellSummaries.build(machines).aide?.ref == laptop)
    machines[1].canOperate = false
    #expect(ShellSummaries.build(machines).aide?.ref == studio)
  }

  @Test func aCachedOfflineSeatHasOnlyOnePlaceInTheDrawer() throws {
    var machines = try fleet(runner: studio, offline: [studio.environmentId, laptop.environmentId, desktop.environmentId])
    machines[1].snapshot?.projects[0].workspaceSettings?.logicalProject = nil
    let rows = ShellSummaries.build(machines).aideSeats
    #expect(rows.filter { $0.ref == laptop && $0.aideNotJoined }.count == 1)
    #expect(rows.first?.members.map(\.ref) == [studio])
  }

  @Test func withTheRunnerOfflineThePhoneTalksToTheFirstOnlineSeat() throws {
    let output = ShellSummaries.build(try fleet(runner: studio, offline: [studio.environmentId]))
    #expect(output.aide?.ref == laptop)
    #expect(output.aide?.machineOnline == true)
    // A runner still on its first attempt keeps the seat (1885): handing it
    // to Laptop for those seconds moved Persi twice on every launch.
    #expect(ShellSummaries.build(try fleet(runner: studio, settling: [studio.environmentId])).aide?.ref == studio)
  }

  @Test func withNoRunnerThePhoneTalksToTheFirstOnlineSeatByEnvironmentId() throws {
    // Servers from before routine runners send no flag.
    #expect(ShellSummaries.build(try fleet()).aide?.ref == studio)
    #expect(ShellSummaries.build(try fleet(offline: [studio.environmentId])).aide?.ref == laptop)
    // Machines arriving in another order change nothing.
    #expect(ShellSummaries.build(try fleet().reversed()).aide?.ref == studio)
    // Two seats that both claim the routines: the lower environment id.
    var both = try fleet(runner: laptop)
    both[0].snapshot?.projects[0].workspaceSettings?.coordinatorBinding?.routineOwner = true
    #expect(ShellSummaries.build(both).aide?.ref == studio)
  }

  @Test func withEverySeatOfflineTheRowStaysAndNothingIsSetUp() throws {
    let output = ShellSummaries.build(try fleet(runner: laptop, offline: [studio.environmentId, laptop.environmentId]))
    let row = try #require(output.aide)
    #expect(row.isLinkedAide)
    #expect(row.ref == laptop)
    #expect(!row.machineOnline)
    #expect(row.aideOfflineLines == ["Laptop is offline: its chats appear when it is back", "Studio is offline: its chats appear when it is back"])
    #expect(output.threadsByProject[laptop] == [])
  }

  @Test func theLinkedPercyListsEverySeatsChatsNewestFirstWithItsMachine() throws {
    let output = ShellSummaries.build(try fleet(runner: studio))
    let chats = try #require(output.threadsByProject[studio])
    #expect(chats.map(\.ref.threadId) == ["s-new", "l-mid", "s-old"])
    #expect(chats.map(\.placement.owner) == ["Studio", "Laptop", "Studio"])
    #expect(chats.map(\.machineLabel) == ["Studio", "Laptop", "Studio"])
    // A chat stays on the machine that owns it, whichever seat the row opens.
    #expect(chats.map(\.ref.environmentId) == [studio.environmentId, laptop.environmentId, studio.environmentId])
    #expect(chats.map(\.projectRef) == [studio, laptop, studio])
    #expect(output.threadsByProject[laptop] == chats)
    // Recents list each chat once.
    #expect(output.recentThreads.map(\.ref.threadId).sorted() == ["d-own", "l-mid", "s-new", "s-old"])
  }

  @Test func anOfflineSeatShowsOneQuietLineInsteadOfItsChats() throws {
    let output = ShellSummaries.build(try fleet(runner: studio, offline: [laptop.environmentId]))
    let row = try #require(output.aide)
    #expect(row.ref == studio)
    #expect(row.members.map(\.ref) == [studio, laptop])
    #expect(row.aideOfflineLines == ["Laptop is offline: its chats appear when it is back"])
    #expect(output.threadsByProject[studio]?.map(\.ref.threadId) == ["s-new", "s-old"])
    #expect(output.threadsByProject[laptop]?.map(\.ref.threadId) == ["s-new", "s-old"])

    // Still on its first attempt: its saved chats stay, and nothing says offline.
    let settling = ShellSummaries.build(try fleet(runner: studio, settling: [laptop.environmentId]))
    #expect(settling.aide?.aideOfflineLines == [])
    #expect(settling.threadsByProject[studio]?.map(\.ref.threadId) == ["s-new", "l-mid", "s-old"])
  }

  @Test func aLinkedSeatWhoseMachineNeverSentItsProjectsIsNamedAsAway() throws {
    var machines = try fleet(runner: studio)
    machines[1] = machine(laptop, "Laptop", nil, online: false)
    let row = try #require(ShellSummaries.build(machines).aide)
    #expect(row.members.map(\.ref) == [studio, laptop])
    #expect(row.aideOfflineLines == ["Laptop is offline: its chats appear when it is back"])

    // A machine the phone does not know is not called offline.
    let row2 = try #require(ShellSummaries.build([machines[0], machines[2]]).aide)
    #expect(row2.isLinkedAide)
    #expect(row2.members.map(\.ref) == [studio])
    #expect(row2.aideOfflineLines == [])
    #expect(row2.aideRowSubtitle == nil)

    // Online with its projects still on their way: neither a seat nor away.
    machines[1] = machine(laptop, "Laptop", nil, online: true)
    #expect(ShellSummaries.build(machines).aide?.members.map(\.ref) == [studio])
  }

  @Test func aSeatSavedBeforeItJoinedBelongsToTheLinkWhileItsMachineIsAway() throws {
    // The phone last saw Laptop before its assistant was linked.
    var machines = try fleet(runner: studio, offline: [laptop.environmentId])
    machines[1].snapshot?.projects[0].workspaceSettings?.logicalProject = nil
    let output = ShellSummaries.build(machines)
    #expect(output.aideSeats.map(\.ref) == [studio, desktop])
    #expect(output.aide?.members.map(\.ref) == [studio, laptop])
    // Back online and still not linked, it speaks for itself.
    machines[1].online = true
    #expect(ShellSummaries.build(machines).aideSeats.map(\.ref) == [studio, desktop, laptop])
  }

  @Test func aLinkedSeatOnAMachineTheDesktopDoesNotListJoinsTheRow() throws {
    // Home is a machine with no assistant; nothing it lists names the others.
    let home = ShellSummaries.Machine(environmentId: "env-0-home", label: "Home", online: true, snapshot: ShellSnapshot(threads: [], projects: [try TestData.project(id: "web", title: "Web", root: "/web")]))
    let output = ShellSummaries.build([home] + (try fleet(runner: laptop)), home: ["env-0-home"])
    #expect(output.aide?.ref == laptop)
    #expect(output.aideSeats.map(\.ref) == [laptop])
    #expect(output.threadsByProject[studio]?.map(\.ref.threadId) == ["s-new", "l-mid", "s-old"])
    #expect(Set(output.recentThreads.map(\.ref.threadId)) == ["s-new", "l-mid", "s-old"])
    #expect(output.projects.map(\.title) == ["Web"])
  }

  @Test func anArchivedSeatLeavesTheRowToTheLiveOnes() throws {
    var machines = try fleet(runner: studio)
    machines[0].snapshot?.projects[0].workspaceSettings?.archived = true
    let row = try #require(ShellSummaries.build(machines).aide)
    #expect(row.ref == laptop)
    #expect(!row.archived)
    #expect(row.members.map(\.ref) == [laptop])
    machines[1].snapshot?.projects[0].workspaceSettings?.archived = true
    // Every seat archived: the assistant that is not archived leads.
    let output = ShellSummaries.build(machines)
    #expect(output.aide?.ref == desktop)
    #expect(output.aideSeats.map(\.ref) == [desktop])
    #expect(output.aide?.aideNotJoined == false)
  }

  @Test func withNoLinkedSeatsEveryMachineKeepsItsRowAsBefore() throws {
    // Servers from before the link: no logical project on any assistant.
    func plain(_ list: [ShellSummaries.Machine]) -> [ShellSummaries.Machine] {
      list.map { machine in
        var machine = machine
        machine.snapshot?.projects[0].workspaceSettings?.logicalProject = nil
        machine.snapshot?.projects[0].workspaceSettings?.coordinatorBinding = nil
        return machine
      }
    }
    let before = ShellSummaries.build(plain(try fleet()))
    #expect(before.aide?.ref == studio)
    #expect(before.aideSeats.map(\.ref) == [studio, desktop, laptop])
    #expect(before.aideSeats.map(\.aideRowTitle) == ["Persi", "Persi", "Persi"])
    #expect(before.aideSeats.map(\.aideRowSubtitle) == ["Studio", "Desktop", "Laptop"])
    #expect(before.aideSeats.allSatisfy { !$0.isLinkedAide && !$0.aideNotJoined && $0.members.isEmpty && $0.logicalProjectId == nil && $0.aideOfflineLines.isEmpty })
    #expect(before.threadsByProject[studio]?.map(\.ref.threadId) == ["s-new", "s-old"])
    #expect(before.threadsByProject[laptop]?.map(\.ref.threadId) == ["l-mid"])

    // A logical project that lists one member, or none, is not a link either.
    var alone = plain(try fleet())
    alone[0].snapshot?.projects[0] = try assistant(studio, members: [studio], routineOwner: true)
    alone[1].snapshot?.projects[0].workspaceSettings?.logicalProject = LogicalProject(id: Self.link, title: "Persi", coordinatorId: "c")
    let single = ShellSummaries.build(alone)
    #expect(single.aideSeats.map(\.ref) == before.aideSeats.map(\.ref))
    #expect(single.aideSeats.map(\.aideRowSubtitle) == ["Studio", "Desktop", "Laptop"])
    #expect(single.aideSeats.allSatisfy { !$0.isLinkedAide && !$0.aideNotJoined && $0.members.isEmpty })
    #expect(single.threadsByProject[studio]?.map(\.ref.threadId) == ["s-new", "s-old"])
    #expect(single.threadsByProject[laptop]?.map(\.ref.threadId) == ["l-mid"])

    // An offline machine's assistant keeps its saved chats, as before.
    let away = ShellSummaries.build(plain(try fleet(offline: [laptop.environmentId])))
    #expect(away.threadsByProject[laptop]?.map(\.ref.threadId) == ["l-mid"])
  }

  @Test func anOpenChatStaysOnItsSeatWhileThatMachineIsReachable() throws {
    let row = try #require(ShellSummaries.build(try fleet(runner: studio)).aide)
    #expect(row.aideSeat(showing: nil) == studio)
    #expect(row.aideSeat(showing: laptop) == laptop)
    #expect(row.aideSeat(showing: desktop) == studio)
    // Its machine went offline: the chat moves to the seat the phone talks to.
    let away = try #require(ShellSummaries.build(try fleet(runner: laptop, offline: [laptop.environmentId])).aide)
    #expect(away.ref == studio)
    #expect(away.aideSeat(showing: laptop) == studio)
    // An assistant that is not linked has one seat.
    let own = try #require(ShellSummaries.build(try fleet()).aideSeats.last)
    #expect(own.aideSeat(showing: studio) == desktop)
  }

  @Test func percyTurnedOffHidesTheLinkedRowToo() throws {
    let hidden = ShellSummaries.build(try fleet(runner: studio), includeAide: false)
    #expect(hidden.aide == nil)
    #expect(hidden.aideSeats.isEmpty)
    #expect(hidden.recentThreads.isEmpty)
  }

  @Test func wordingSaysWhatAChatDoes() {
    #expect(AideLink.sameOnEachMachine == "Persi is the same on each machine where you turned it on. Choose Continue on another machine to copy a chat into a new topic.")
    #expect(AideLink.chatStaysOnItsMachine == "Use Continue on another machine to start a new topic with this history. The original stays here.")
  }
}
