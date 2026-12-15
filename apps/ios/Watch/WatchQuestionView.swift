import SwiftUI
import SWCWatchCore

struct WatchQuestionView: View {
  let store: WatchStore
  let session: WatchSessionModel
  let card: WatchApproval
  let questions: [WatchQuestion]
  @State private var page = 0
  @State private var selections: [String: [String]] = [:]
  @State private var custom: [String: String] = [:]
  @State private var showsDetails = false
  @State private var sent = false
  private var question: WatchQuestion { questions[min(page, questions.count - 1)] }

  var body: some View {
    ScrollViewReader { proxy in
      ScrollView {
        VStack(alignment: .leading, spacing: 8) {
          ViewThatFits(in: .horizontal) {
            HStack {
              pageLabel
              Spacer(minLength: 4)
              detailsButton
            }
            VStack(alignment: .leading) { pageLabel; detailsButton }
          }
          .id("top")
          Text(question.question).font(.headline).fixedSize(horizontal: false, vertical: true)
          if question.multiSelect == true { Text("Choose any that apply").font(.caption) }
          // By position: two options may carry the same answer value.
          ForEach(Array(question.options.enumerated()), id: \.offset) { _, option in
            let selected = chosen(for: question).contains(option.answerValue) && custom[question.id, default: ""].isEmpty
            Button {
              choose(option.answerValue)
            } label: {
              HStack(alignment: .firstTextBaseline, spacing: 7) {
                Image(systemName: selected ? "checkmark.circle.fill" : "circle")
                  .foregroundStyle(selected ? WatchTheme.gold : WatchTheme.muted)
                VStack(alignment: .leading, spacing: 3) {
                  Text(option.label).font(.body.weight(.medium))
                  if option.recommended == true { Text("Recommended").font(.caption2).foregroundStyle(WatchTheme.gold) }
                }
              }
              .fixedSize(horizontal: false, vertical: true)
              .frame(maxWidth: .infinity, minHeight: 44, alignment: .leading)
              .padding(.horizontal, 8)
              .background(WatchTheme.panel, in: RoundedRectangle(cornerRadius: 12))
              .contentShape(Rectangle())
            }
            .buttonStyle(.plain)
            .accessibilityAddTraits(selected ? .isSelected : [])
          }
          if question.allowCustomAnswer != false {
            TextField("Your answer", text: Binding(get: { custom[question.id, default: ""] }, set: {
              custom[question.id] = $0
              if !$0.isEmpty { selections[question.id] = [] }
            })).frame(minHeight: 44)
          }
          if let problem = session.state.problem { Text(problem).font(.footnote).foregroundStyle(WatchTheme.warn) }
          Button {
            if page + 1 < questions.count { page += 1 }
            else { Task { sent = await store.answerQuestions(answers, card: card) } }
          } label: {
            Text(sent ? "Answer sent" : page + 1 < questions.count ? "Next" : "Send answer")
              .frame(maxWidth: .infinity, minHeight: 44)
          }
          .buttonStyle(.borderedProminent).tint(WatchTheme.iris)
          .disabled(answer(for: question) == nil || (page + 1 == questions.count && !card.accepts(answers)))
          if page > 0 { Button("Previous question") { page -= 1 } }
          Button("Close") { store.end() }
        }
        .padding(.horizontal, 4)
        .disabled(session.isAnswering || sent)
      }
      .onChange(of: page) { proxy.scrollTo("top", anchor: .top) }
    }
    .sheet(isPresented: $showsDetails) {
      ScrollView {
        VStack(alignment: .leading, spacing: 12) {
          Text(question.header.isEmpty ? "Question details" : question.header).font(.headline)
          Text(question.question).font(.body)
          ForEach(Array(question.options.enumerated()), id: \.offset) { _, option in
            VStack(alignment: .leading, spacing: 3) {
              Text(option.label).font(.headline)
              if !option.description.isEmpty { Text(option.description).font(.body) }
            }
          }
          Button("Done") { showsDetails = false }.frame(maxWidth: .infinity, minHeight: 44)
        }
        .padding(.horizontal, 5)
        .fixedSize(horizontal: false, vertical: true)
        .frame(maxWidth: .infinity, alignment: .leading)
      }
    }
  }

  private var pageLabel: some View {
    Text(questions.count > 1 ? "Question \(page + 1)/\(questions.count)" : "Question")
      .font(.caption.weight(.semibold))
      .foregroundStyle(WatchTheme.iris)
      .fixedSize()
  }

  private var detailsButton: some View {
    Button { showsDetails = true } label: {
      Label("Details", systemImage: "text.alignleft")
        .font(.caption.weight(.medium)).fixedSize()
        .frame(minHeight: 44)
    }
    .buttonStyle(.plain)
    .accessibilityLabel("Show details")
  }

  /// What the card shows ticked, what a tap changes and what Send answer
  /// sends: the person's own picks once they tapped or typed, the card's
  /// opening ticks until then.
  private func chosen(for question: WatchQuestion) -> [String] {
    selections[question.id] ?? question.openingChoices
  }

  private func choose(_ value: String) {
    custom[question.id] = nil
    var selected = chosen(for: question)
    if question.multiSelect != true { selected = [value] }
    else if selected.contains(value) { selected.removeAll { $0 == value } }
    else { selected.append(value) }
    selections[question.id] = selected
  }

  private func answer(for question: WatchQuestion) -> WatchAnswer? {
    let text = custom[question.id, default: ""].trimmingCharacters(in: .whitespacesAndNewlines)
    if !text.isEmpty { return .text(text) }
    let selected = chosen(for: question)
    if question.multiSelect == true { return selected.isEmpty && question.required != false ? nil : .choices(selected) }
    return selected.first.map { .text($0) }
  }

  private var answers: [String: WatchAnswer] {
    var result: [String: WatchAnswer] = [:]
    for question in questions { result[question.id] = answer(for: question) }
    return result
  }
}
