import SwiftUI
import SWCSync
import Weave

/// What a finder (the drawer's search, a project's thread search) knows
/// beyond its text: the machines' message matches for the query, and the mic.
///
/// Spoken words land in the editable field like typing, so they can be
/// corrected, and go through the same search. Dictation rewrites the query
/// many times a second; each machine is asked once the query has been still
/// for `settle`, and an answer for an older query is dropped. The mic never
/// opens a result or sends anything.
@MainActor
@Observable
final class FinderSearch {
  private(set) var content: [ThreadContentMatch] = []
  /// The query `content` answers.
  private(set) var answered = ""
  let dictation: SpeechDictation
  @ObservationIgnored private var pending: Task<Void, Never>?
  @ObservationIgnored private var asked = ""
  @ObservationIgnored private let settle: Duration

  init(settle: Duration = .milliseconds(350), dictation: SpeechDictation = SpeechDictation()) {
    self.settle = settle
    self.dictation = dictation
  }

  /// Call on every change of the field.
  func queryChanged(_ query: String, engine: AppEngine) {
    let trimmed = query.trimmingCharacters(in: .whitespacesAndNewlines)
    guard trimmed != asked else { return }
    asked = trimmed
    pending?.cancel()
    guard ThreadContentMatch.query(trimmed) != nil else {
      content = []
      answered = trimmed
      return
    }
    let settle = settle
    pending = Task { [weak self] in
      try? await Task.sleep(for: settle)
      guard !Task.isCancelled else { return }
      let matches = await engine.searchThreadContent(trimmed)
      guard !Task.isCancelled, let self, self.asked == trimmed else { return }
      self.content = matches
      self.answered = trimmed
    }
  }

  /// The mic button: listens into `query` at its end, or stops.
  func toggleMic(language: String, query: Binding<String>) {
    dictation.toggle(language: language, draft: query)
  }

  /// Closing the finder, opening a result or leaving the screen.
  func close() {
    dictation.stop()
    pending?.cancel()
    pending = nil
  }
}

/// The finder field's mic. Hidden where dictation cannot work is left to the
/// engine: a refusal shows its reason under the field and typing still works.
struct FinderMicButton: View {
  let finder: FinderSearch
  @Binding var query: String
  @AppStorage(AppDefaults.dictationLanguage) private var language = ""

  var body: some View {
    let active = finder.dictation.isActive
    Button {
      finder.toggleMic(language: language, query: $query)
    } label: {
      Image(systemName: active ? "mic.fill" : "mic")
        .font(.system(size: 15, weight: .medium))
        .foregroundStyle(active ? Color.weave.ink : Color.weave.muted)
        .frame(width: WeaveSize.minTap, height: WeaveSize.minTap)
        .contentShape(Rectangle())
    }
    .buttonStyle(.plain)
    .accessibilityLabel(active ? "Stop dictation" : "Dictate search")
    .accessibilityIdentifier("finder.mic")
  }
}

/// Why the mic stopped, under the field, dismissible.
struct FinderMicError: View {
  let finder: FinderSearch

  var body: some View {
    if let error = finder.dictation.error {
      Banner(error, kind: .fail, onDismiss: { finder.dictation.clearError() })
        .padding(.horizontal, WeaveSpacing.gutter)
        .padding(.bottom, WeaveSpacing.s2)
    }
  }
}
