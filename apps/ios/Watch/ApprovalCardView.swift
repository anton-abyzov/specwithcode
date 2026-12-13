import SwiftUI
import SWCWatchCore

/// A request that waits on the person: what is asked, its details, the choices.
struct ApprovalCardView: View {
  let store: WatchStore
  let session: WatchSessionModel
  let approval: WatchApproval
  @State private var showsDetails: Bool

  init(store: WatchStore, session: WatchSessionModel, approval: WatchApproval, showsDetails: Bool = false) {
    self.store = store
    self.session = session
    self.approval = approval
    _showsDetails = State(initialValue: showsDetails || WatchLaunch.current.showsDetails)
  }

  var body: some View {
    Group {
      if let questions = approval.questions, !questions.isEmpty {
        WatchQuestionView(store: store, session: session, card: approval, questions: questions)
          .id(approval.requestId)
      } else {
        approvalView
      }
    }
  }

  private var approvalView: some View {
    ScrollView {
      VStack(alignment: .leading, spacing: 8) {
        VStack(alignment: .leading, spacing: 6) {
          Label(approval.title, systemImage: "hand.raised.fill")
            .font(.caption.weight(.semibold))
            .foregroundStyle(WatchTheme.warn)
          Text(approval.summary)
            .font(.system(.body, design: approval.answersOnWatch ? .monospaced : .default))
            .foregroundStyle(WatchTheme.ink)
            .lineLimit(4)
          Text(session.title)
            .font(.caption2)
            .foregroundStyle(WatchTheme.muted)
            .lineLimit(1)
          Button("Show details") { showsDetails = true }
            .font(.footnote.weight(.medium))
            .frame(minHeight: 44)
            .buttonStyle(.plain)
            .foregroundStyle(WatchTheme.iris)
            .accessibilityIdentifier("show-details")
        }
        .frame(maxWidth: .infinity, alignment: .leading)
        .padding(10)
        .background(WatchTheme.panel, in: RoundedRectangle(cornerRadius: 16, style: .continuous))

        if let problem = session.state.problem {
          Text(problem).font(.caption2).foregroundStyle(WatchTheme.warn)
        }
        if approval.answersOnWatch {
          ForEach(approval.choices) { choice in
            Button {
              Task { await store.answer(choice, to: approval) }
            } label: {
              VStack(spacing: 1) {
                Text(choice.label).font(.headline)
                if let warning = choice.warning {
                  Text(warning).font(.caption2).lineLimit(2).multilineTextAlignment(.center)
                }
              }
              .foregroundStyle(choice.isDeny ? WatchTheme.ink : .white)
              .frame(maxWidth: .infinity, minHeight: 40)
              .background {
                if choice.isDeny { Capsule().fill(WatchTheme.control) } else { Capsule().fill(WatchTheme.tile) }
              }
            }
            .buttonStyle(.plain)
            .disabled(session.isAnswering)
            .accessibilityIdentifier("choice-\(choice.decision)")
          }
        } else {
          Label("Answer on iPhone", systemImage: "iphone")
            .font(.footnote)
            .foregroundStyle(WatchTheme.muted)
            .frame(maxWidth: .infinity)
            .padding(.vertical, 6)
        }
        Button("Close") { store.end() }
          .font(.footnote)
          .buttonStyle(.plain)
          .foregroundStyle(WatchTheme.muted)
          .frame(maxWidth: .infinity)
          .padding(.top, 2)
      }
      .padding(.horizontal, 2)
      .opacity(session.isAnswering ? 0.6 : 1)
    }
    .sheet(isPresented: $showsDetails) {
      ScrollView {
        VStack(alignment: .leading, spacing: 6) {
          Text(approval.title).font(.caption.weight(.semibold)).foregroundStyle(WatchTheme.warn)
          Text(approval.details)
            .font(.body)
            .fixedSize(horizontal: false, vertical: true)
            .foregroundStyle(WatchTheme.ink)
        }
        .frame(maxWidth: .infinity, alignment: .leading)
        .padding(.horizontal, 4)
      }
    }
  }
}
