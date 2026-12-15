import SwiftUI
import SWCWire
import SWCVoice
import SWCSync
import Weave

/// App settings: machines, per-machine defaults, appearance and about.
struct GlobalSettingsSheet: View {
  @State private var nav = StackNavigator()

  var body: some View {
    @Bindable var nav = nav
    NavigationStack(path: $nav.path) {
      GlobalSettingsRoot()
        .navigationDestination(for: Route.self) { RouteDestination(route: $0) }
    }
    .environment(nav)
  }
}

private struct GlobalSettingsRoot: View {
  @Environment(AppModel.self) private var model
  @Environment(AppRouter.self) private var router
  @Environment(StackNavigator.self) private var nav
  @Environment(\.openURL) private var openURL
  @AppStorage(AppDefaults.deviceLabel) private var deviceLabel = ""
  @AppStorage(AppDefaults.dictationLanguage) private var dictationLanguage = ""

  var body: some View {
    ScrollView {
      VStack(alignment: .leading, spacing: WeaveSpacing.s6) {
        if let connect = model.connect {
          ConnectAccountCard(state: connect)
          if connect.isSignedIn { ConnectPhonesCard(state: connect) }
        }
        machines
        if !model.machines.isEmpty { MachineDefaultsCard() }
        ForEach(machinesWithRules) { machine in
          TeamRulesCard(rules: machine.teamRules, machineName: model.machines.count > 1 ? machine.displayName : nil)
        }
        appearance
        conversations
        dictationSection
        VoiceSettingsCard(source: VoiceTalk.machineRoute(model).map { RpcVoiceStatusSource(rpc: $0) }, lockedChanged: { VoiceTalk.shared.prepareLocked(model) })
        deviceName
        about
      }
      .padding(.horizontal, WeaveSpacing.gutter)
      .padding(.top, WeaveSpacing.s4)
      .padding(.bottom, WeaveSpacing.s8)
    }
    .screenChrome {
      ScreenHeader {
        CloseButton()
      } center: {
        HeaderTitle(title: "Settings")
      } trailing: {
        EmptyView()
      }
    }
  }

  private var machinesWithRules: [MachineSummary] { model.machines.filter { $0.teamRules != nil } }

  private var machines: some View {
    GroupedCard(label: "Machines", separatorInset: 56) {
      ForEach(model.machines) { machine in
        WeaveRow(machine.displayName, subtitle: machine.statusLabel, showsChevron: true, action: { nav.push(.machine(machine.id)) }) {
          MachineBadge(status: machine.displayStatus, size: 18)
            .frame(width: 28)
            .accessibilityHidden(true)
        } trailing: {
          EmptyView()
        }
      }
      WeaveRow(model.connect == nil ? "Pair a machine" : "Add a device or machine", symbol: "plus", showsChevron: true) { nav.push(model.connect == nil ? .pair : .addDevice) }
    }
  }

  private var appearance: some View {
    VStack(alignment: .leading, spacing: WeaveSpacing.s2) {
      FieldLabel("Appearance")
      AppearancePicker(selection: Binding(
        get: { (router.appearanceOverride ?? model.appearance).rawValue },
        set: { value in
          router.appearanceOverride = nil
          model.appearance = AppearancePreference(rawValue: value) ?? .system
        }
      ))
      GroupedCard {
        WeaveToggleRow(
          "Coordinator beside threads",
          subtitle: "On an unfolded iPhone Duo or a wide window, keep the project's coordinator on the left while a thread is open.",
          symbol: "rectangle.split.2x1",
          isOn: Binding(get: { router.showsCoordinatorBeside }, set: { router.showsCoordinatorBeside = $0 })
        )
      }
    }
  }

  /// The language the composer's mic hears. Kept on this phone, like the
  /// same setting on each computer.
  private var dictationSection: some View {
    GroupedCard(label: "Dictation", footer: "Tap the mic in any chat. Words appear in the message unsent. Recognition stays on this iPhone when your language allows. Keyboard dictation, Wispr Flow included, works too.") {
      WeaveRow("Language", stacksTrailing: true) {
        WeaveRowSymbol("mic")
      } trailing: {
        Menu {
          Picker("Language", selection: $dictationLanguage) {
            ForEach(DictationText.languages, id: \.value) { Text($0.label).tag($0.value) }
          }
        } label: {
          HStack(spacing: WeaveSpacing.s1) {
            Text(DictationText.label(dictationLanguage)).lineLimit(1)
            Image(systemName: "chevron.up.chevron.down")
              .font(.system(size: 12, weight: .medium))
              .accessibilityHidden(true)
          }
          .font(.weave(.body))
          .foregroundStyle(Color.weave.muted)
          .frame(minHeight: WeaveSize.minTap)
          .contentShape(Rectangle())
        }
        .accessibilityLabel("Dictation language, \(DictationText.label(dictationLanguage))")
      }
    }
  }

  /// Show: how much of a thread's work the transcript shows. The default for
  /// every thread on this phone, apart from the same setting on each computer;
  /// a thread can have its own from its menu.
  private var conversations: some View {
    GroupedCard(label: "Conversations", footer: model.timelineDetail.summary + ". The default for every thread on this phone; a thread can have its own from its menu. Tap a turn's folded row to see its steps.") {
      WeaveRow("Show", stacksTrailing: true) {
        WeaveRowSymbol("list.bullet.indent")
      } trailing: {
        Menu {
          Picker("Show", selection: Binding(get: { model.timelineDetail }, set: { model.timelineDetail = $0 })) {
            ForEach(TimelineDetail.allCases) { Text($0.label).tag($0) }
          }
        } label: {
          HStack(spacing: WeaveSpacing.s1) {
            Text(model.timelineDetail.label).lineLimit(1)
            Image(systemName: "chevron.up.chevron.down")
              .font(.system(size: 12, weight: .medium))
              .accessibilityHidden(true)
          }
          .font(.weave(.body))
          .foregroundStyle(Color.weave.muted)
          .frame(minHeight: WeaveSize.minTap)
          .contentShape(Rectangle())
        }
        .accessibilityLabel("Show, \(model.timelineDetail.label)")
      }
    }
  }

  /// Without a name here computers see only "iPhone", since iOS gives apps
  /// the name the person gave the phone only with a special entitlement.
  private var deviceName: some View {
    VStack(alignment: .leading, spacing: WeaveSpacing.s2) {
      WeaveTextField("My iPhone", text: $deviceLabel, label: "Name of this iPhone")
        .nameInput()
      Text("Your computers list this phone by this name. It applies the next time this app opens.")
        .font(.weave(.caption))
        .foregroundStyle(Color.weave.muted)
        .padding(.horizontal, WeaveSpacing.s4)
        .fixedSize(horizontal: false, vertical: true)
    }
  }

  private var about: some View {
    GroupedCard(label: "About", footer: aboutFooter) {
      WeaveRow("This iPhone", symbol: "iphone", trailingText: Self.thisPhone)
      WeaveRow("Version", symbol: "info.circle", trailingText: Self.version)
      WeaveRow("Privacy policy", subtitle: model.connect == nil ? "Nothing goes through a Persi server." : nil, symbol: "hand.raised", showsChevron: true) {
        openURL(AppLinks.privacyPolicy)
      }
      .accessibilityHint("Opens the privacy policy in Safari")
    }
  }

  private var aboutFooter: String {
    guard model.connect != nil else {
      return "Your phone talks straight to the machines you pair. They pass your messages to the AI tools you set up on them."
    }
    return "Persi Connect signs you in and finds your Macs. Your threads travel over an encrypted connection to your Mac, which passes your messages to the AI tools you set up on it."
  }

  private static var thisPhone: String {
    let device = ConnectDevice.current()
    return "\(device.model ?? "iPhone") · iOS \(device.iosMajorVersion)"
  }

  private static var version: String {
    let info = Bundle.main.infoDictionary
    let short = info?["CFBundleShortVersionString"] as? String ?? "0.1.0"
    let build = info?["CFBundleVersion"] as? String
    return build.map { "\(short) (\($0))" } ?? short
  }
}

/// The default approval mode for new threads on one machine.
private struct MachineDefaultsCard: View {
  @Environment(AppModel.self) private var model
  @State private var selectedMachine: String?
  @State private var settings: MachineSettings?
  @State private var loading = false
  @State private var error: String?

  private var machineId: String? { selectedMachine ?? model.machines.first(where: { $0.status.isOnline })?.id ?? model.machines.first?.id }
  private var machine: MachineSummary? { machineId.flatMap { model.machine($0) } }
  private var rules: TeamRulesInfo? { machine?.teamRules }
  /// Who locks the picker, when the rules narrow it.
  private var modeLock: String? { rules.flatMap { $0.limitsModes ? $0.setByLabel : nil } }
  private var modes: [RuntimeModeChoice] { rules?.allowedModes ?? RuntimeModeChoice.allCases }

  /// What new threads really start with: a default above the limit is lowered to it.
  private func shownMode(_ settings: MachineSettings) -> RuntimeModeChoice {
    let mode = settings.defaultRuntimeMode ?? .approvalRequired
    return rules?.clamped(mode) ?? mode
  }

  var body: some View {
    GroupedCard(label: "Defaults", footer: footer, separatorInset: 56) {
      if model.machines.count > 1 {
        WeaveRow("Machine", stacksTrailing: true) {
          WeaveRowSymbol("laptopcomputer")
        } trailing: {
          Menu {
            Picker("Machine", selection: Binding(get: { machineId ?? "" }, set: { selectedMachine = $0 })) {
              ForEach(model.machines) { Text($0.displayName).tag($0.id) }
            }
          } label: {
            menuLabel(machine?.displayName ?? "Choose")
          }
          .accessibilityLabel("Machine, \(machine?.displayName ?? "none")")
        }
      }
      WeaveRow("New threads", subtitle: modeLock, stacksTrailing: true) {
        WeaveRowSymbol("hand.raised")
      } trailing: {
        if loading {
          ProgressView().controlSize(.small)
        } else if let settings {
          Menu {
            Picker("Approval mode", selection: Binding(
              get: { shownMode(settings) },
              set: { save(mode: $0) }
            )) {
              ForEach(modes, id: \.self) { Text($0.label).tag($0) }
            }
          } label: {
            menuLabel(shownMode(settings).label)
          }
          .accessibilityLabel("Approval mode for new threads, \(shownMode(settings).label)")
        } else {
          WeaveRowTrailingText("Unavailable")
        }
      }
    }
    .task(id: machineId) { await load() }
  }

  private var footer: String {
    if let error { return error }
    return "Used when a thread starts on \(machine?.displayName ?? "this machine"). Changes go to that machine."
  }

  private func menuLabel(_ text: String) -> some View {
    HStack(spacing: WeaveSpacing.s1) {
      Text(text).lineLimit(1)
      Image(systemName: "chevron.up.chevron.down")
        .font(.system(size: 12, weight: .medium))
        .accessibilityHidden(true)
    }
    .font(.weave(.body))
    .foregroundStyle(Color.weave.muted)
    .frame(minHeight: WeaveSize.minTap)
    .contentShape(Rectangle())
  }

  private func load() async {
    guard let machineId else { return }
    loading = true
    error = nil
    do {
      settings = try await model.engine.loadMachineSettings(machineId)
    } catch {
      settings = nil
      self.error = error.localizedDescription
    }
    loading = false
  }

  private func save(mode: RuntimeModeChoice) {
    guard let machineId, var updated = settings else { return }
    let previous = settings
    updated.defaultRuntimeMode = mode
    settings = updated
    Task {
      do {
        try await model.engine.saveMachineSettings(updated, for: machineId)
        error = nil
      } catch {
        settings = previous
        self.error = error.localizedDescription
      }
    }
  }
}

/// The live voices grouped by who speaks them (1705 AC-04).
enum LiveVoicePicker {
  struct Group { var title: String; var voices: [LiveVoice] }

  static func sections(_ voices: [LiveVoice]) -> [Group] {
    let eleven = voices.filter { $0.provider == .elevenLabs }
    let gpt = voices.filter { $0.provider == .gptLive }
    return [Group(title: "ElevenLabs", voices: eleven), Group(title: "GPT-Live", voices: gpt)].filter { !$0.voices.isEmpty }
  }

  @ViewBuilder static func label(_ voice: LiveVoice) -> some View {
    if let description = voice.description {
      Text(voice.name) + Text("  \(description)").foregroundStyle(.secondary)
    } else {
      Text(voice.name)
    }
  }
}

/// Voice with Persi on this phone and in the car (1690 AC-08): the engine,
/// what GPT-Live sends where, this month's spend and the locked-phone switch.
struct VoiceSettingsCard: View {
  @Environment(AppModel.self) private var model
  @State private var settings = VoiceSettings.shared
  @State private var sampleReplyRpc = SampleReplyVoiceRpc()
  @State private var request = 0
  @State private var checking = false
  @State private var guidance: String?
  @State private var showGuidance = false
  var source: (any VoiceStatusSource)?
  /// Mints the voice login when "Talk while locked" goes on, drops it when off.
  var lockedChanged: () -> Void = {}

  var body: some View {
    GroupedCard(label: "Voice", footer: VoiceSettings.consentLine) {
      WeaveRow("Engine", stacksTrailing: true) {
        WeaveRowSymbol("waveform")
      } trailing: {
        Menu {
          Picker("Engine", selection: $settings.engine) {
            ForEach(VoiceEngineChoice.allCases) { Text($0.label).tag($0) }
          }
        } label: {
          HStack(spacing: WeaveSpacing.s1) {
            Text(settings.engine.label).lineLimit(1)
            Image(systemName: "chevron.up.chevron.down")
              .font(.system(size: 12, weight: .medium))
              .accessibilityHidden(true)
          }
          .font(.weave(.body))
          .foregroundStyle(Color.weave.muted)
          .frame(minHeight: WeaveSize.minTap)
          .contentShape(Rectangle())
        }
        .disabled(!settings.gptLiveReady)
        .accessibilityLabel("Voice engine, \(settings.engine.label)")
        .accessibilityIdentifier("settings.voice.engine")
      }
      WeaveRow("Persi's voice", stacksTrailing: true) {
        WeaveRowSymbol("person.wave.2")
      } trailing: {
        Menu {
          Picker("Persi's voice", selection: $settings.liveVoiceId) {
            ForEach(LiveVoicePicker.sections(settings.voices), id: \.title) { section in
              Section(section.title) {
                ForEach(section.voices) { voice in
                  LiveVoicePicker.label(voice).tag(Optional(voice.id))
                }
              }
            }
          }
        } label: {
          HStack(spacing: WeaveSpacing.s1) {
            Text(settings.liveVoiceLabel).lineLimit(1)
            Image(systemName: "chevron.up.chevron.down")
              .font(.system(size: 12, weight: .medium))
              .accessibilityHidden(true)
          }
          .font(.weave(.body))
          .foregroundStyle(Color.weave.muted)
          .frame(minHeight: WeaveSize.minTap)
          .contentShape(Rectangle())
        }
        .disabled(settings.voices.isEmpty || !settings.gptLiveReady)
        .accessibilityLabel("Persi's voice, \(settings.liveVoiceLabel)")
        .accessibilityIdentifier("settings.voice.liveVoice")
      }
      if let id = model.aide?.ref.environmentId, let machine = model.machine(id), let rpc = replyRpc {
        ReplyVoiceRow(machine: machine, rpc: rpc).id(id)
      }
      WeaveRow("GPT-Live spend", subtitle: settings.spend?.label ?? VoiceSettings.noSpend, symbol: "dollarsign.circle")
        .accessibilityIdentifier("settings.voice.spend")
      WeaveToggleRow(
        "Transcribe with ElevenLabs",
        subtitle: [VoiceSettings.scribeLine, settings.scribeAvailable ? nil : VoiceSettings.scribeMissingLine]
          .compactMap { $0 }.joined(separator: "\n"),
        symbol: "text.bubble",
        isOn: $settings.transcribeWithElevenLabs
      )
      .accessibilityIdentifier("settings.voice.scribe")
      WeaveToggleRow(
        "Talk while locked",
        subtitle: [checking ? "Checking your Mac…" : nil, VoiceSettings.lockedSubtitle, VoiceSettings.watchPauseLine]
          .compactMap { $0 }.joined(separator: "\n"),
        symbol: "iphone",
        isOn: Binding(get: { settings.worksWhenLocked }, set: { wanted in
          guidance = nil
          if !wanted {
            settings.worksWhenLocked = false
          } else if !checking {
            checking = true
            request += 1
          }
        })
      )
      .accessibilityIdentifier("settings.voice.locked")
    }
    .task(id: request) {
      guard checking else {
        await settings.refresh(from: source)
        return
      }
      defer { checking = false }
      await VoiceTalk.shared.pickVoiceMachine(model)
      guard !Task.isCancelled else { return }
      let host = VoiceTalk.voiceMachine(model, locked: false)
      let current = VoiceTalk.machineRoute(model).map { RpcVoiceStatusSource(rpc: $0) }
      let result = await settings.enableLockedVoice(from: current) {
        // A previously selected Mac can still be the locked route while offline.
        host != nil && host == VoiceTalk.voiceMachine(model, locked: false)
          && host == VoiceTalk.voiceMachine(model, locked: true)
      }
      guard !Task.isCancelled else { return }
      if result != .allowed {
        guidance = result.guidance
        showGuidance = true
      }
    }
    .alert("Talk while locked", isPresented: $showGuidance) {
      Button("OK", role: .cancel) {}
    } message: {
      Text(guidance ?? "")
    }
    .onChange(of: settings.worksWhenLocked) { lockedChanged() }
  }

  private var replyRpc: (any VoiceRpc)? {
    if let sample = model.engine as? FixtureEngine, sample.scenario == .default { return sampleReplyRpc }
    return VoiceTalk.machineRoute(model)
  }
}

private struct ReplyVoiceRow: View {
  let machine: MachineSummary
  let rpc: any VoiceRpc
  @State private var showing = false

  var body: some View {
    WeaveRow("ElevenLabs voice for replies", subtitle: machine.displayName, symbol: "waveform", showsChevron: true) {
      showing = true
    }
    .disabled(!machine.status.isOnline)
    .accessibilityIdentifier("settings.voice.elevenLabsReplies")
    .sheet(isPresented: $showing) {
      ReplyVoiceEditor(machineName: machine.displayName, rpc: rpc)
    }
  }
}

private struct ReplyVoiceEditor: View {
  let machineName: String
  let rpc: any VoiceRpc
  @Environment(\.dismiss) private var dismiss
  @Environment(\.scenePhase) private var scenePhase
  @State private var saved: ReplyVoiceSettings?
  @State private var choices: [LiveVoice] = []
  @State private var key = ""
  @State private var busy = false
  @State private var error: String?

  var body: some View {
    NavigationStack {
      Form {
        if let saved {
          Section(machineName) {
            Picker("Reply voice", selection: Binding(get: { saved.provider }, set: { submit(.provider($0)) })) {
              Text("Built-in").tag("local")
              Text("ElevenLabs").tag("elevenlabs")
            }
            if saved.hasKey {
              Picker("ElevenLabs voice", selection: Binding(get: { saved.elevenLabsVoiceId }, set: { submit(.voice($0)) })) {
                Text("Default").tag("")
                if !saved.elevenLabsVoiceId.isEmpty, !choices.contains(where: { ReplyVoicePreferences.accountVoiceId($0) == saved.elevenLabsVoiceId }) {
                  Text("Current voice").tag(saved.elevenLabsVoiceId)
                }
                ForEach(choices) { voice in
                  if let id = ReplyVoicePreferences.accountVoiceId(voice) { LiveVoicePicker.label(voice).tag(id) }
                }
              }
            }
          }
          Section("ElevenLabs API key") {
            if saved.hasKey { Label("Saved", systemImage: "checkmark") }
            SecureField(saved.hasKey ? "Replacement key" : "API key", text: $key)
              .autocorrectionDisabled()
              #if os(iOS)
              .textInputAutocapitalization(.never)
              #endif
            Button(saved.hasKey ? "Replace key" : "Add key") {
              let value = key.trimmingCharacters(in: .whitespacesAndNewlines)
              key = ""
              submit(.key(value))
            }
            .disabled(key.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty)
            if saved.hasKey {
              Button("Remove key", role: .destructive) { key = ""; submit(.key("")) }
            }
          }
        } else if error == nil {
          ProgressView()
        }
        if let error {
          Text(error)
          Button("Reload settings") { Task { await load() } }
        }
      }
      .disabled(busy)
      .navigationTitle("ElevenLabs voice for replies")
      #if os(iOS)
      .navigationBarTitleDisplayMode(.inline)
      #endif
      .toolbar { Button("Done") { dismiss() } }
      .task { await load() }
      .onChange(of: scenePhase) { if scenePhase != .active { key = "" } }
      .onDisappear { key = "" }
    }
  }

  private func load() async {
    busy = true
    defer { busy = false }
    error = nil
    do {
      saved = try await ReplyVoicePreferences.load(rpc)
      await refreshChoices()
    } catch { self.error = "Could not read voice settings on \(machineName)." }
  }

  private func submit(_ edit: ReplyVoiceEdit) {
    guard !busy else { return }
    busy = true
    error = nil
    Task {
      defer { busy = false }
      do {
        saved = try await ReplyVoicePreferences.save(edit, on: rpc)
        if case .key = edit { await refreshChoices() }
      } catch { self.error = "Could not update voice settings on \(machineName). Reload to check what was saved." }
    }
  }

  private func refreshChoices() async {
    choices = []
    guard saved?.hasKey == true else { return }
    let status = await RpcVoiceStatusSource(rpc: rpc).voiceStatus()
    choices = status?.voices?.filter { ReplyVoicePreferences.accountVoiceId($0) != nil } ?? []
  }
}


/// Backs the default sample's settings editor. All changes last for the
/// view's lifetime and an entered key is reduced to its presence immediately.
@MainActor
private final class SampleReplyVoiceRpc: VoiceRpc {
  private var provider = "elevenlabs"
  private var voiceId = "sarah"
  private var hasKey = true

  func call(_ method: String, _ payload: JSONValue) async throws -> JSONValue {
    switch method {
    case VoiceMethod.status:
      let voices = hasKey ? [
        LiveVoice(id: "elevenlabs:sarah", name: "Sarah", provider: .elevenLabs),
        LiveVoice(id: "elevenlabs:george", name: "George", provider: .elevenLabs),
      ] : []
      return try .from(VoiceStatus(liveKeySaved: false, liveAvailable: false, lockedPhoneVoice: false, voices: voices))
    case RpcMethod.serverUpdateSettings.rawValue:
      let patch = payload["patch"]?["voice"]
      if let value = patch?["provider"]?.stringValue { provider = value }
      if let value = patch?["elevenLabsVoiceId"]?.stringValue { voiceId = value }
      if let value = patch?["elevenLabsApiKey"]?.stringValue { hasKey = !value.isEmpty }
    case RpcMethod.serverGetSettings.rawValue: break
    default: throw CocoaError(.featureUnsupported)
    }
    return .object(["voice": .object([
      "provider": .string(provider), "elevenLabsVoiceId": .string(voiceId), "elevenLabsApiKey": .string(hasKey ? "••••••" : ""),
    ])])
  }

  func stream(_ method: String, _ payload: JSONValue) async throws -> AsyncThrowingStream<JSONValue, Error> {
    throw CocoaError(.featureUnsupported)
  }
}
