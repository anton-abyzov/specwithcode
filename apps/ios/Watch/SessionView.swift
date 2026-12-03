import SwiftUI
import SWCWatchCore

struct SessionView: View {
  let store: WatchStore
  let session: WatchSessionModel
  @State private var showsReply = false

  private var state: SessionState { session.state }

  var body: some View {
    ZStack {
      Color.black.ignoresSafeArea()
      if let approval = state.conversation?.approval {
        ApprovalCardView(store: store, session: session, approval: approval)
      } else {
        conversation
      }
    }
    .overlay(alignment: .bottom) {
      if state.conversation?.approval == nil { controls }
    }
    .toolbar {
      ToolbarItem(placement: .topBarTrailing) {
        Button { store.showsSettings = true } label: { Image(systemName: "gearshape").foregroundStyle(WatchTheme.ink) }
          .tint(WatchTheme.control)
          .accessibilityLabel("Settings")
      }
    }
    .navigationBarBackButtonHidden()
    .onChange(of: session.listenRequests) {
      Dictation.present { words in Task { await store.say(words) } }
    }
    .sheet(isPresented: $showsReply) {
      ScrollView {
        Text(state.shownReply ?? "")
          .font(.body)
          .frame(maxWidth: .infinity, alignment: .leading)
          .padding(.horizontal, 4)
      }
    }
  }

  private var conversation: some View {
    VStack(spacing: 4) {
      Text(session.title)
        .font(.caption2)
        .foregroundStyle(WatchTheme.muted)
        .lineLimit(1)
      Button { store.tapMark() } label: {
        StateMark(phase: state.phase, size: 58, frozenAt: store.listensByItself ? nil : 0.6)
      }
      .buttonStyle(.plain)
      .accessibilityLabel(state.phase == .talking ? "Stop talking" : "Speak")
      Text(state.phase.label)
        .font(.headline)
        .foregroundStyle(WatchTheme.ink)
        .accessibilityIdentifier("session-phase")
      caption
      Spacer(minLength: 44)
    }
    .padding(.horizontal, 6)
  }

  /// One line under the state: a problem, the reply, or the connection.
  @ViewBuilder private var caption: some View {
    if !store.isReachable {
      Text(PhoneLinkCopy.looking).font(.caption2).foregroundStyle(WatchTheme.warn)
    } else if let problem = state.problem {
      Text(problem).font(.caption2).foregroundStyle(WatchTheme.warn).lineLimit(3).multilineTextAlignment(.center)
        .accessibilityIdentifier("session-problem")
    } else if let reply = state.shownReply, !reply.isEmpty, state.phase != .thinking {
      Button { showsReply = true } label: {
        Text(reply).font(.caption2).foregroundStyle(WatchTheme.muted).lineLimit(2).multilineTextAlignment(.center)
          .fixedSize(horizontal: false, vertical: true)
      }
      .buttonStyle(.plain)
      .accessibilityIdentifier("session-reply")
    } else if let said = state.said, state.phase == .thinking {
      Text("“\(said)”").font(.caption2).foregroundStyle(WatchTheme.muted).lineLimit(2).multilineTextAlignment(.center)
        .fixedSize(horizontal: false, vertical: true)
    }
  }

  private var controls: some View {
    HStack {
      TextFieldLink(prompt: Text("Say something")) {
        Image(systemName: "mic.fill")
          .font(.title3)
          .foregroundStyle(WatchTheme.ink)
          .frame(width: 44, height: 44)
          .background(WatchTheme.control, in: Circle())
      } onSubmit: { words in
        Task { await store.say(words) }
      }
      .buttonStyle(.plain)
      .accessibilityLabel("Speak")
      .accessibilityIdentifier("speak")
      Spacer()
      Button { store.end() } label: {
        Image(systemName: "xmark")
          .font(.title3.weight(.semibold))
          .foregroundStyle(.white)
          .frame(width: 44, height: 44)
          .background(WatchTheme.end, in: Circle())
      }
      .buttonStyle(.plain)
      .accessibilityLabel("End")
      .accessibilityIdentifier("end-session")
    }
    .padding(.horizontal, 10)
    .padding(.bottom, 2)
    .ignoresSafeArea(edges: .bottom)
  }
}
