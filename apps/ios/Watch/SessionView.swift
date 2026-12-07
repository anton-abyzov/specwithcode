import SwiftUI
import SWCWatchCore

struct SessionView: View {
  let store: WatchStore
  let session: WatchSessionModel
  @State private var showsReply = false
  @Environment(\.accessibilityReduceMotion) private var reduceMotion

  private var state: SessionState { session.state }

  var body: some View {
    ZStack {
      Color.black.ignoresSafeArea()
      if let approval = state.conversation?.approval {
        ApprovalCardView(store: store, session: session, approval: approval)
          .transition(.move(edge: .bottom).combined(with: .opacity))
      } else if let draft = state.draft {
        HeardView(store: store, session: session, words: draft)
          .transition(.move(edge: .bottom).combined(with: .opacity))
      } else {
        conversation
          .transition(.opacity)
      }
    }
    .animation(reduceMotion ? nil : .spring(duration: 0.35), value: state.phase)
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
    .task(id: session.answeredQuestionId) {
      guard session.answeredQuestionId != nil else { return }
      try? await Task.sleep(for: .seconds(4))
      if !Task.isCancelled { session.answeredQuestionId = nil }
    }
    .onChange(of: session.listenRequests) {
      let current = session
      Dictation.present { words in
        if store.session === current { store.heard(words) }
      }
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
        StateMark(phase: state.phase, size: 58, frozenAt: store.isStill ? 0.6 : nil, level: store.recorder.level)
      }
      .buttonStyle(.plain)
      .accessibilityLabel(markLabel)
      Text(session.isRecognizing ? "Recognizing" : state.phase.label)
        .font(.headline)
        .foregroundStyle(WatchTheme.ink)
        .contentTransition(.opacity)
        .accessibilityIdentifier("session-phase")
      caption
      Spacer(minLength: 44)
    }
    .padding(.horizontal, 6)
  }

  private var markLabel: String {
    switch state.phase {
    case .talking: "Stop talking"
    case .listening: "Stop listening"
    case .thinking: "Thinking"
    default: "Speak"
    }
  }

  /// One line under the state: a problem, the reply, or the connection.
  @ViewBuilder private var caption: some View {
    if session.answeredQuestionId != nil {
      Label("Answer sent", systemImage: "checkmark.circle.fill")
        .font(.footnote.weight(.medium)).foregroundStyle(WatchTheme.pass)
    } else if !store.isReachable {
      Text(PhoneLinkCopy.looking).font(.caption2).foregroundStyle(WatchTheme.warn)
    } else if let problem = state.problem {
      Text(problem).font(.caption2).foregroundStyle(WatchTheme.warn).lineLimit(3).multilineTextAlignment(.center)
        .fixedSize(horizontal: false, vertical: true)
        .accessibilityIdentifier("session-problem")
    } else if state.isOffline {
      Text(PhoneLinkCopy.offline).font(.caption2).foregroundStyle(WatchTheme.warn).lineLimit(3).multilineTextAlignment(.center)
        .fixedSize(horizontal: false, vertical: true)
        .accessibilityIdentifier("session-offline")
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
      if session.isRecognizing {
        Button { store.useWatchDictation(session) } label: {
          Label("Use Watch dictation", systemImage: "text.bubble")
            .font(.caption2)
        }
        .accessibilityIdentifier("retry-watch-dictation")
      } else if store.recordsVoice(session) {
        // Records here; the iPhone turns it into words. Tap again to finish.
        Button { store.tapMicrophone() } label: {
          Image(systemName: state.phase == .listening ? "stop.fill" : "mic.fill")
            .font(.title3)
            .foregroundStyle(WatchTheme.ink)
            .frame(width: 44, height: 44)
            .background(state.phase == .listening ? WatchTheme.iris : WatchTheme.control, in: Circle())
        }
        .buttonStyle(.plain)
        .accessibilityLabel(state.phase == .listening ? "Stop listening" : "Speak")
        .accessibilityIdentifier("speak")
      } else {
        TextFieldLink(prompt: Text("Say something")) {
          Image(systemName: "mic.fill")
            .font(.title3)
            .foregroundStyle(WatchTheme.ink)
            .frame(width: 44, height: 44)
            .background(WatchTheme.control, in: Circle())
        } onSubmit: { words in
          if store.session === session { store.heard(words) }
        }
        .buttonStyle(.plain)
        // Dictating again: the words on screen must not send behind the sheet.
        .simultaneousGesture(TapGesture().onEnded { store.holdHeard() })
        .accessibilityLabel("Speak")
        .accessibilityIdentifier("speak")
      }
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
