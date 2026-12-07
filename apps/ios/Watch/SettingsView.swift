import SwiftUI
import SWCWatchCore

struct SettingsView: View {
  let store: WatchStore

  var body: some View {
    @Bindable var settings = store.settings
    NavigationStack {
      List {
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
                  Image(systemName: "checkmark").foregroundStyle(WatchTheme.iris)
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
          Text("The watch works through SpecWithCode on your iPhone and keeps no sign-in of its own.")
            .font(.caption2)
            .foregroundStyle(WatchTheme.muted)
        }
      }
      .navigationTitle("Settings")
      .task { await store.refresh() }
    }
  }

  private var machines: String {
    let total = store.snapshot.machinesTotal
    if total == 0 { return "No computers" }
    return "\(store.snapshot.machinesOnline) of \(total) computer\(total == 1 ? "" : "s") online"
  }
}
