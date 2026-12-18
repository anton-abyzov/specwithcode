import Testing
import SWCWire
@testable import SWCSync

/// A coordinator's workers are listed under its project, as on the desktop;
/// a thread's own subagents stay inside that thread.
@Suite("Coordinator workers")
struct CoordinatorWorkerTests {
  private func child(_ id: String, parent: String) throws -> ThreadShell {
    var thread = try TestData.thread(id: id)
    thread.lineage = ThreadLineage(parentThreadId: parent, relationshipToParent: .subagent, rootThreadId: parent)
    return thread
  }

  @Test func aCoordinatorsWorkerIsListed() throws {
    let worker = try child("worker", parent: "project-coordinator:proj_1")
    #expect(ShellSummaries.isTopLevel(worker, coordinatorIds: []))
    #expect(ShellSummaries.isCoordinatorWorker(worker, coordinatorIds: []))
    let named = try child("named", parent: "coord-1")
    #expect(ShellSummaries.isTopLevel(named, coordinatorIds: ["coord-1"]))
  }

  @Test func aThreadsOwnSubagentIsNot() throws {
    let nested = try child("nested", parent: "thr_1")
    #expect(!ShellSummaries.isTopLevel(nested, coordinatorIds: ["coord-1"]))
    #expect(!ShellSummaries.isCoordinatorWorker(nested, coordinatorIds: ["coord-1"]))
    #expect(ShellSummaries.isTopLevel(try TestData.thread(), coordinatorIds: []))
  }

  @Test func aCoordinatorsAdvisorIsNot() throws {
    var advisor = try child("advisor", parent: "project-coordinator:proj_1")
    advisor.purpose = "advisor"
    #expect(advisor.isAdvisorThread)
    #expect(!ShellSummaries.isTopLevel(advisor, coordinatorIds: []))
    #expect(ThreadAttention.reportsToParentAgent(advisor))
  }

  @Test func nestedSubagentSuppressesLeadQuestionsUnreadablePagesAndPlans() throws {
    let now = try TestData.thread().updatedAt
    var nestedQuestion = try child("nested-q", parent: "worker_1")
    nestedQuestion.pendingRuntimeRequest = PendingRuntimeRequestSummary(
      id: "ask-user:nested:1",
      kind: .userInput,
      createdAt: now
    )
    #expect(ThreadAttention.personRequest(nestedQuestion) == nil)
    #expect(ShellSummaries.activity(nestedQuestion) != .needsYou)

    var nestedUnreadable = try child("nested-unreadable", parent: "worker_1")
    nestedUnreadable.pendingRuntimeRequest = PendingRuntimeRequestSummary(
      id: "payment:v1:" + String(repeating: "a", count: 64) + ":1",
      kind: .userInput,
      createdAt: now,
      unreadablePage: true
    )
    #expect(ThreadAttention.personRequest(nestedUnreadable) == nil)
    #expect(ShellSummaries.activity(nestedUnreadable) != .needsYou)

    var nestedPlan = try child("nested-plan", parent: "worker_1")
    nestedPlan.hasActionableProposedPlan = true
    #expect(ShellSummaries.activity(nestedPlan) != .needsYou)

    var nestedCheckout = try child("nested-checkout", parent: "worker_1")
    nestedCheckout.pendingRuntimeRequest = PendingRuntimeRequestSummary(
      id: "payment:v1:" + String(repeating: "b", count: 64) + ":1",
      kind: .userInput,
      createdAt: now
    )
    #expect(ThreadAttention.personRequest(nestedCheckout)?.id == nestedCheckout.pendingRuntimeRequest?.id)
    #expect(ShellSummaries.activity(nestedCheckout) == .needsYou)

    var nestedSecret = try child("nested-secret", parent: "worker_1")
    nestedSecret.pendingRuntimeRequest = PendingRuntimeRequestSummary(
      id: "turn-item:secret-request:worker:1",
      kind: .userInput,
      createdAt: now
    )
    #expect(ThreadAttention.personRequest(nestedSecret)?.id == nestedSecret.pendingRuntimeRequest?.id)

    var coordinatorWorker = try child("coord-worker", parent: "project-coordinator:proj_1")
    coordinatorWorker.pendingRuntimeRequest = PendingRuntimeRequestSummary(
      id: "ask-user:worker:1",
      kind: .userInput,
      createdAt: now
    )
    #expect(ThreadAttention.personRequest(coordinatorWorker)?.id == "ask-user:worker:1")
    #expect(ShellSummaries.activity(coordinatorWorker) == .needsYou)
  }

  @Test func customCoordinatorWorkerKeepsNeedsYouAndWaitsOnUser() throws {
    let now = try TestData.thread().updatedAt
    let customCoordinators: Set<String> = ["coord-custom-1"]

    var questionWorker = try child("custom-q", parent: "coord-custom-1")
    questionWorker.pendingRuntimeRequest = PendingRuntimeRequestSummary(
      id: "ask-user:custom:1",
      kind: .userInput,
      createdAt: now
    )
    let questionSummary = ShellSummaries.threadSummary(
      questionWorker,
      environmentId: "env",
      projectTitle: "Persi",
      machineLabel: "M5",
      machineOnline: true,
      coordinatorIds: customCoordinators
    )
    #expect(questionSummary.activity == .needsYou)
    #expect(questionSummary.preview == "Answer needed")

    var planWorker = try child("custom-plan", parent: "coord-custom-1")
    planWorker.hasActionableProposedPlan = true
    let planSummary = ShellSummaries.threadSummary(
      planWorker,
      environmentId: "env",
      projectTitle: "Persi",
      machineLabel: "M5",
      machineOnline: true,
      coordinatorIds: customCoordinators
    )
    #expect(planSummary.activity == .needsYou)
    #expect(planSummary.preview == "Plan ready")

    var blockerWorker = try child("custom-blocker", parent: "coord-custom-1")
    blockerWorker.reportedBlocker = "Pick which database host to target."
    let blockerSummary = ShellSummaries.threadSummary(
      blockerWorker,
      environmentId: "env",
      projectTitle: "Persi",
      machineLabel: "M5",
      machineOnline: true,
      coordinatorIds: customCoordinators
    )
    #expect(blockerSummary.waitsOnUser)

    var limitWorker = try child("custom-limit", parent: "coord-custom-1")
    limitWorker.status = .failed
    limitWorker.lastErrorClass = .usageLimit
    let limitSummary = ShellSummaries.threadSummary(
      limitWorker,
      environmentId: "env",
      projectTitle: "Persi",
      machineLabel: "M5",
      machineOnline: true,
      coordinatorIds: customCoordinators
    )
    #expect(limitSummary.waitsOnUser)
  }
}
