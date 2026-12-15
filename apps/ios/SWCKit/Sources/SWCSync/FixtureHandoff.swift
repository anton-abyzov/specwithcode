import Foundation

extension FixtureEngine {
  public func handoffOptions(for thread: ThreadRef) async throws -> HandoffOptions {
    fixtureHandoffOptions(for: thread)
  }

  public func checkHandoff(_ thread: ThreadRef, destination: HandoffDestination) async throws -> HandoffCheck {
    HandoffCheck(allowed: fixtureHandoffOptions(for: thread).destinations.contains(destination), messages: ["Sample checks passed. A sample continuation will open on \(destination.name). No real provider runs in this preview."])
  }

  public func continueThread(_ thread: ThreadRef, destination: HandoffDestination) async throws -> ThreadRef {
    if ProcessInfo.processInfo.arguments.contains("-SWCHandoffUncertain") {
      throw HandoffUncertain(detail: "Sample: Minis did not answer…")
    }
    return try await simulateHandoff(thread, to: destination)
  }

  static func projectHandoffOptions(for thread: ThreadRef, model: AppModel?, fleet: Bool, continued: Bool) -> HandoffOptions {
    guard let model, let summary = model.thread(thread), fleet else {
      return HandoffOptions(badge: nil, destinations: [], notices: ["Sample data has no linked destination for this thread."])
    }
    if continued {
      return HandoffOptions(badge: "continued", destinations: [], notices: [LiveEngine.handedOffReason])
    }
    let candidates = model.machines.filter { $0.id != thread.environmentId }
    let destinations = candidates.filter { $0.status.isOnline }.map {
      HandoffDestination(id: $0.id, name: $0.label, usesReplica: !summary.machineOnline)
    }
    return HandoffOptions(badge: "ready", destinations: destinations,
      notices: ["Sample preview. No real machine or provider will run."] + candidates.filter { !$0.status.isOnline }.map { "\($0.label): offline or unreachable from this phone." })
  }

  static func projectHandoffRows(_ rows: [TranscriptRow], receipt: TranscriptRow) -> [TranscriptRow] {
    rows.map { original in
      var row = original
      switch row.kind {
      case let .approval(_, prompt, _, _, _), let .question(_, prompt, _):
        row.kind = .notice(text: "Previous machine request (historical): " + prompt)
      case let .access(request):
        row.kind = .notice(text: "Previous machine request (historical): " + request.title)
      case let .plan(steps):
        row.kind = .plan(steps: steps.map { step in
          var step = step
          if step.status == .running { step.status = .pending }
          return step
        })
      default: break
      }
      return row
    } + [receipt]
  }

  public func previewPersonalContinuation(_ route: PersonalContinuationRoute) async throws -> PersonalContinuationPreview {
    try personalSample(route).0
  }

  public func sendPersonalContinuation(_ route: PersonalContinuationRoute, preview: PersonalContinuationPreview, requestId: String) async throws -> PersonalContinuationReceipt {
    let (current, rows) = try personalSample(route)
    guard current.plan == preview.plan else { throw SyncError.sendBlocked("The sample conversation changed. Check it again.") }
    let next = try preview.plan.expectedThread(requestId: requestId)
    let reused = try recordPersonalSample(route, next: next, rows: rows)
    return PersonalContinuationReceipt(environmentId: next.environmentId, threadId: next.threadId, reused: reused)
  }
}
