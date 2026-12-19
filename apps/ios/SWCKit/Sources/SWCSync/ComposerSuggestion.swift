import Foundation

/// Lives with the chat session, so reopening the composer cannot offer the
/// previous run's suggestion between sending a message and seeing its echo.
struct ComposerSuggestion: Equatable {
  private var runId: String?
  private var text: String?
  private var pending: Set<UUID> = []
  private var accepted = false

  var visible: String? { accepted || !pending.isEmpty ? nil : text }

  mutating func update(runId: String?, text: String?) {
    if self.runId != runId {
      self = ComposerSuggestion()
      self.runId = runId
    }
    self.text = text
  }

  mutating func begin(_ id: UUID) {
    guard runId != nil, !accepted else { return }
    pending.insert(id)
  }

  mutating func finish(_ id: UUID, accepted: Bool) {
    guard pending.remove(id) != nil else { return }
    if accepted { self.accepted = true }
  }
}
