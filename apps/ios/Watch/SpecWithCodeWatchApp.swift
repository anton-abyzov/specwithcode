import SwiftUI
import SWCWatchCore

@main
struct SpecWithCodeWatchApp: App {
  @State private var store: WatchStore

  init() {
    let launch = WatchLaunch.current
    let store: WatchStore
    if let fixture = launch.fixture {
      // Sample data keeps its own settings, so a capture never changes real ones.
      let defaults = UserDefaults(suiteName: "swc-watch-fixture") ?? .standard
      defaults.removePersistentDomain(forName: "swc-watch-fixture")
      let settings = WatchSettings(defaults: defaults)
      if fixture == .reply { settings.speaksReplies = false }
      store = WatchStore(link: FixtureLink(fixture: fixture), speaker: SilentSpeaker(holds: fixture == .talking), settings: settings, listensByItself: false, isStill: fixture != .demo)
    } else {
      store = WatchStore(link: LivePhoneLink(), speaker: SystemSpeaker(), settings: WatchSettings(), recorder: MicrophoneRecorder(), listensByItself: launch.say == nil && launch.sayAudio == nil)
    }
    _store = State(initialValue: store)
  }

  var body: some Scene {
    WindowGroup {
      RootView(store: store)
        .onOpenURL { store.handle(url: $0) }
        .task {
          store.start()
          await open(WatchLaunch.current)
        }
    }
  }

  /// Opens the screen a launch argument names.
  private func open(_ launch: WatchLaunch) async {
    if launch.say != nil || launch.sayAudio != nil { store.sayOnceReachable(launch.say, audio: launch.sayAudio, language: launch.language) }
    guard let fixture = launch.fixture else { return }
    switch fixture {
    case .home, .empty, .looking:
      break
    case .settings:
      store.showsSettings = true
    case .voices:
      store.showsSettings = true
      try? await Task.sleep(for: .milliseconds(400))
      store.showsVoices = true
    case .ready:
      store.talk()
    case .listening:
      store.talk()
      try? await Task.sleep(for: .milliseconds(300))
      store.showListening()
    case .heard:
      store.talk()
      try? await Task.sleep(for: .milliseconds(300))
      store.heard("ask field notes app to publish spec weave 3.1")
    case .demo:
      await playDemo()
    case .thinking, .talking, .reply:
      store.talk()
      await store.say("What is running?")
    case .approval, .details, .question:
      if let waiting = store.snapshot.needsYou.first { store.open(waiting) }
    case .phoneOnly:
      if let waiting = store.snapshot.needsYou.dropFirst().first { store.open(waiting) }
    }
  }
}

extension SpecWithCodeWatchApp {
  /// Home, a spoken request, the answer, then an approval, with nobody tapping.
  private func playDemo() async {
    func pause(_ seconds: Double) async { try? await Task.sleep(for: .milliseconds(Int(seconds * 1000))) }
    await pause(2)
    store.talk()
    await pause(1.6)
    store.heard("ask field notes app to publish spec weave 3.1")
    await pause(2.5)
    await store.sendHeard()
    await pause(5)
    store.end()
    await pause(1.2)
    if let waiting = store.snapshot.needsYou.first { store.open(waiting) }
    await pause(4.5)
    if let approval = store.session?.state.conversation?.approval, let approve = approval.choices.first {
      await store.answer(approve, to: approval)
    }
  }
}

struct RootView: View {
  let store: WatchStore
  @Environment(\.scenePhase) private var phase
  @Environment(\.isLuminanceReduced) private var dimmed

  var body: some View {
    @Bindable var store = store
    NavigationStack {
      HomeView(store: store)
        .navigationDestination(item: $store.session) { session in
          SessionView(store: store, session: session)
        }
    }
    .sheet(isPresented: $store.showsSettings) {
      SettingsView(store: store)
    }
    .tint(WatchTheme.iris)
    .onChange(of: phase == .active && !dimmed, initial: true) { _, value in store.isInFront = value }
  }
}
