import SwiftUI
import SWCWatchCore

struct SettingsView: View {
  let store: WatchStore

  var body: some View {
    @Bindable var settings = store.settings
    @Bindable var store = store
    NavigationStack {
      List {
        Section("Persi's voice") {
          Button { store.showsVoices = true } label: {
            HStack {
              VStack(alignment: .leading, spacing: 1) {
                Text(chosenVoice?.name ?? "Default")
                Text(chosenVoice?.provider ?? "Your computer's voice")
                  .font(.caption2)
                  .foregroundStyle(WatchTheme.muted)
              }
              Spacer()
              Image(systemName: "chevron.right").font(.footnote).foregroundStyle(WatchTheme.muted)
            }
          }
          .accessibilityIdentifier("watch-voice")
        }
        NavigationLink("Sound check") { WatchSoundCheck() }
        NavigationLink("Record a memo") { MemoView() }
        Section("Talk to") {
          if store.snapshot.coordinators.isEmpty {
            Text(store.snapshot.emptyReason ?? "No project to talk to yet.").font(.footnote).foregroundStyle(WatchTheme.muted)
          }
          ForEach(store.snapshot.coordinators) { coordinator in
            Button {
              settings.coordinatorId = coordinator.id
            } label: {
              HStack {
                VStack(alignment: .leading, spacing: 1) {
                  Text(coordinator.title)
                  Text(coordinator.online ? coordinator.machine : "\(coordinator.machine) · offline")
                    .font(.caption2)
                    .foregroundStyle(WatchTheme.muted)
                }
                Spacer()
                if coordinator.id == store.coordinator?.id {
                  Image(systemName: "checkmark").foregroundStyle(WatchTheme.gold)
                }
              }
            }
          }
        }
        Section("Voice") {
          Toggle("Speak replies", isOn: $settings.speaksReplies)
          Toggle("Short answers", isOn: $settings.shortAnswers)
          Toggle("Hands-free", isOn: $settings.handsFree)
          Toggle("Send after 3 seconds", isOn: $settings.sendsAfterPause)
          Toggle("Listen through iPhone", isOn: $settings.listensThroughPhone)
          if settings.listensThroughPhone {
            Picker("Language", selection: $settings.language) {
              Text("iPhone's").tag(String?.none)
              Text("English").tag(String?.some("en-US"))
              Text("Русский").tag(String?.some("ru-RU"))
            }
          }
          Picker("Speed", selection: $settings.rate) {
            ForEach(SpeechRate.allCases) { Text($0.label).tag($0) }
          }
        }
        Section("On this watch") {
          Label(store.phoneAnswered ? "iPhone connected" : PhoneLinkCopy.looking, systemImage: store.phoneAnswered ? "iphone" : "iphone.slash")
            .foregroundStyle(store.phoneAnswered ? WatchTheme.pass : WatchTheme.warn)
          Label(machines, systemImage: "desktopcomputer")
          Text(store.snapshot.machinesOnline == 0
               ? "Live Talk needs one Mac running Persi. When your iPhone is locked, voice can connect separately. Sound check only needs your iPhone."
               : "The watch works through Persi on your iPhone and keeps no sign-in of its own.")
            .font(.caption2)
            .foregroundStyle(WatchTheme.muted)
        }
      }
      .navigationTitle("Settings")
      .navigationDestination(isPresented: $store.showsVoices) { VoicePickerView(store: store) }
      .task { await store.refresh() }
    }
  }

  private var chosenVoice: WatchVoice? {
    store.snapshot.voices?.first { $0.id == store.snapshot.voiceId }
  }

  private var machines: String {
    let total = store.snapshot.machinesTotal
    if total == 0 { return "No computers" }
    return "\(store.snapshot.machinesOnline) of \(total) computer\(total == 1 ? "" : "s") online"
  }
}

/// Persi's live voice (1705 AC-05): ElevenLabs voices first, then GPT-Live's.
struct VoicePickerView: View {
  let store: WatchStore

  var body: some View {
    List {
      let voices = store.snapshot.voices ?? []
      if voices.isEmpty {
        Text("Default voice. Your computer lists more once live voice is set up.")
          .font(.footnote)
          .foregroundStyle(WatchTheme.muted)
      }
      ForEach(["ElevenLabs", "GPT-Live"], id: \.self) { provider in
        let group = voices.filter { $0.provider == provider }
        if !group.isEmpty {
          Section(provider) {
            ForEach(group) { voice in
              Button {
                Task { await store.chooseVoice(voice.id) }
              } label: {
                HStack {
                  VStack(alignment: .leading, spacing: 1) {
                    Text(voice.name)
                    if let detail = voice.detail {
                      Text(detail).font(.caption2).foregroundStyle(WatchTheme.muted).lineLimit(2)
                    }
                  }
                  Spacer()
                  if voice.id == store.snapshot.voiceId {
                    Image(systemName: "checkmark").foregroundStyle(WatchTheme.gold)
                  }
                }
              }
              .accessibilityIdentifier("watch-voice-\(voice.id)")
            }
          }
        }
      }
      if let problem = store.voiceProblem {
        Text(problem).font(.caption2).foregroundStyle(WatchTheme.warn)
      }
      Text("Live with Persi speaks in this voice on this watch and your iPhone.")
        .font(.caption2)
        .foregroundStyle(WatchTheme.muted)
    }
    .navigationTitle("Voice")
  }
}
