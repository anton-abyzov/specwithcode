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
      store = WatchStore(link: FixtureLink(fixture: fixture), speaker: SilentSpeaker(holds: fixture == .talking), settings: settings, listensByItself: false)
    } else {
      store = WatchStore(link: LivePhoneLink(), speaker: SystemSpeaker(), settings: WatchSettings(), listensByItself: launch.say == nil)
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
    if let words = launch.say { store.sayOnceReachable(words) }
    guard let fixture = launch.fixture else { return }
    switch fixture {
    case .home, .empty, .looking:
      break
    case .settings:
      store.showsSettings = true
    case .ready:
      store.talk()
    case .thinking, .talking, .reply:
      store.talk()
      await store.say("What is running?")
    case .approval, .details:
      if let waiting = store.snapshot.needsYou.first { store.open(waiting) }
    case .phoneOnly:
      if let waiting = store.snapshot.needsYou.dropFirst().first { store.open(waiting) }
    }
  }
}

struct RootView: View {
  let store: WatchStore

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
  }
}
