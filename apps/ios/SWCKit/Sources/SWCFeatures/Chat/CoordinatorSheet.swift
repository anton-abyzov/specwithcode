import SwiftUI
import SWCSync
import SWCWire
import Weave

/// Navigate after dismissal. Replacing the presenting chat inside the
/// button's action can leave the old sheet over the new conversation.
enum CoordinatorDestination {
  case view(ProjectRef), makeDefault(ProjectRef), automatic, connection(String), linked(ProjectRef)

  func open(from current: ProjectRef, beside: Bool, router: AppRouter, model: AppModel) {
    guard let row = model.project(current) else { return }
    switch self {
    case let .view(ref):
      if row.contains(ref) { router.viewCoordinator(ref, besideThread: beside) }
    case let .makeDefault(ref):
      if row.contains(ref) { router.chooseCoordinator(ref, besideThread: beside, in: model) }
    case .automatic:
      router.clearCoordinatorDefault(for: row)
      // A linked Persi's row leads with the seat automatic picks: read it again.
      router.viewCoordinator(model.project(current)?.ref ?? row.ref, besideThread: beside)
    case let .connection(id):
      router.push(.machine(id))
    case let .linked(ref):
      guard let other = row.linkedAlternatives(to: current, in: model.projects).first(where: { $0.contains(ref) }) else { return }
      router.open(.project(other.ref))
    }
  }
}

struct CoordinatorButton: View {
  let session: ChatSession
  let open: () -> Void

  var body: some View {
    let machine = session.machineLabel.isEmpty ? "Machine" : session.machineLabel
    let model = session.coordinatorModel ?? (session.machineOnline ? "Automatic" : "Unknown")
    Button(action: open) {
      HStack(spacing: WeaveSpacing.s2) {
        Image(systemName: "slider.horizontal.3")
        Text(machine).truncationMode(.middle)
          .layoutPriority(1)
        Divider().frame(height: 14)
        Text(model).truncationMode(.middle)
        Image(systemName: "chevron.down").font(.weave(.caption, weight: .semibold))
      }
      .lineLimit(1)
      .font(.weave(.callout, weight: .medium))
      .padding(.horizontal, WeaveSpacing.s3)
      .frame(minHeight: 32)
      .weaveGlass(in: Capsule(), interactive: true)
      .frame(minHeight: WeaveSize.minTap)
      .contentShape(Capsule())
    }
    .buttonStyle(PressableStyle())
    .accessibilityLabel("Coordinator on \(machine), \(model)")
    .accessibilityHint("Choose a machine, model or model options")
    .accessibilityIdentifier("chat.coordinator")
  }
}

struct CoordinatorSheet: View {
  let project: ProjectRef
  let session: ChatSession
  @Binding var saving: Bool
  @Binding var destination: CoordinatorDestination?
  @Environment(AppModel.self) private var model
  @Environment(\.dismiss) private var dismiss
  @State private var draft: ProjectSettingsDraft?
  @State private var pickingModel = false
  @State private var problem: String?
  @State private var loading = false
  @State private var needsReload = false

  private var dirty: Bool { draft?.pickedCoordinatorSelection != nil }
  private var editable: Bool { session.machineOnline && session.canEditCoordinatorModel }

  var body: some View {
    NavigationStack {
      List {
        Section {
          if let problem {
            Text(problem).foregroundStyle(Color.weave.fail)
            if editable {
              Button(dirty ? "Reload and keep edits" : "Reload") { Task { await load(fresh: true) } }
                .disabled(loading)
            }
          }
          if !editable {
            LabeledContent("Model", value: session.coordinatorModel ?? "Unknown")
            Text(session.machineOnline ? "This connection is read-only." : "Reconnect to change the model.")
              .foregroundStyle(Color.weave.muted)
          } else if let settings = draft {
            if dirty && settings.selectedChoice == nil {
              Text("This model is no longer available. Choose another model to save.")
                .foregroundStyle(Color.weave.fail)
            }
            Button { pickingModel = true } label: {
              HStack(spacing: WeaveSpacing.s3) {
                ProviderMark(settings.selectedChoice?.brand)
                VStack(alignment: .leading) {
                  let fallback = settings.pickedCoordinatorSelection?.model ?? settings.coordinatorModel ?? session.coordinatorModel
                  Text(settings.selectedChoice?.name ?? fallback ?? "Choose a model")
                    .foregroundStyle(Color.weave.ink)
                  Text(settings.selectedChoice?.provider ?? settings.coordinatorSelection?.instanceId ?? "Available providers")
                    .font(.weave(.caption)).foregroundStyle(Color.weave.muted)
                }
                Spacer()
                Image(systemName: "chevron.right").foregroundStyle(Color.weave.muted)
              }
              .frame(minHeight: WeaveSize.minTap)
              .contentShape(Rectangle())
            }
            .accessibilityIdentifier("coordinator.model")
            .disabled(settings.coordinatorChoices.isEmpty)
            if settings.coordinatorChoices.isEmpty {
              Text("No models are ready on this machine.")
              Button("Refresh models") { Task { await load(fresh: true) } }
            } else {
              CoordinatorOptions(settings: settings, compact: true) { id, value in
                draft?.setCoordinatorOption(id, to: value)
              }
            }
          } else if loading {
            ProgressView("Loading models")
          }
        } header: {
          Text("Model on \(session.machineLabel)")
        } footer: {
          if dirty { Text("Save or cancel your edits before switching machines.") }
          else if editable { Text("Changes apply to the next message on this machine.") }
        }
        if let row = model.project(project), Self.showsSwitcher(for: row) {
          OrchestratorSwitcher(current: project, project: row) { next in
            destination = next
            dismiss()
          }
          .disabled(dirty)
        }
      }
      .disabled(saving || (loading && draft != nil))
      .navigationTitle("Coordinator")
      #if os(iOS)
      .navigationBarTitleDisplayMode(.inline)
      #endif
      .toolbar {
        ToolbarItem(placement: .cancellationAction) {
          Button(dirty ? "Cancel" : "Done") { dismiss() }.disabled(saving)
        }
        ToolbarItem(placement: .confirmationAction) {
          if saving { ProgressView("Saving") }
          else if dirty {
            Button("Save") { save() }
              .disabled(!editable || needsReload || loading || draft?.selectedChoice == nil)
              .accessibilityIdentifier("coordinator.save")
          }
        }
      }
    }
    .interactiveDismissDisabled(saving || dirty)
    .task(id: editable) { if editable, draft == nil { await load(fresh: false) } }
    .sheet(isPresented: $pickingModel) {
      if let settings = draft {
        ModelPickerSheet(models: settings.coordinatorChoices, selectedId: settings.selectedChoice?.id, machine: session.machineLabel) {
          draft?.pickCoordinatorModel($0)
        }
      }
    }
  }

  /// Every project, and a Persi linked across machines. An assistant that
  /// is not linked lives on one machine: nothing to switch.
  static func showsSwitcher(for row: ProjectSummary) -> Bool {
    row.kind != .personal || row.isLinkedAide
  }

  private func load(fresh: Bool) async {
    guard !loading else { return }
    loading = true
    defer { loading = false }
    do {
      if !fresh, let current = model.engine.coordinatorSettings(project) { draft = current }
      else {
        var latest = try await model.engine.reloadCoordinatorSettings(project)
        latest.restoreCoordinatorEdit(draft?.pickedCoordinatorSelection)
        draft = latest
      }
      problem = nil
      needsReload = false
    } catch {
      problem = error.localizedDescription
    }
  }

  private func save() {
    guard let draft, draft.selectedChoice != nil, dirty, editable, !saving, !needsReload else { return }
    saving = true
    Task {
      defer { saving = false }
      do {
        try await model.engine.saveCoordinatorModel(draft, for: project)
        session.coordinatorModel = draft.selectedChoice?.name ?? draft.pickedCoordinatorSelection?.model
        dismiss()
      } catch SyncError.projectConflict {
        needsReload = true
        problem = "This project changed while you were editing. Reload to see the latest settings."
      } catch {
        problem = error.localizedDescription
      }
    }
  }
}

/// SwiftUI's menu picker in a list exposes the full row to VoiceOver,
/// but on the phone only the trailing value responds to a touch. Make
/// the label and the space between the two texts part of the menu too.
struct CoordinatorMenu<Content: View>: View {
  let title: String
  let value: String
  @ViewBuilder let content: () -> Content

  var body: some View {
    Menu {
      content()
    } label: {
      HStack(spacing: WeaveSpacing.s2) {
        Text(title).foregroundStyle(Color.weave.ink)
        Spacer(minLength: 0)
        Text(value).multilineTextAlignment(.trailing)
        Image(systemName: "chevron.up.chevron.down").font(.weave(.caption, weight: .semibold))
      }
      .frame(maxWidth: .infinity, minHeight: WeaveSize.minTap)
      .contentShape(Rectangle())
    }
    .accessibilityLabel(title)
    .accessibilityValue(value)
  }
}

struct CoordinatorOptions: View {
  let settings: ProjectSettingsDraft
  var compact = false
  let set: (String, ModelOption.Value) -> Void
  @State private var expanded = false

  var body: some View {
    if compact {
      let groups = settings.coordinatorControlGroups
      rows(groups.primary)
      if !groups.additional.isEmpty {
        Button {
          withAnimation(.snappy) { expanded.toggle() }
        } label: {
          HStack {
            Text("More model options")
            Spacer()
            Image(systemName: expanded ? "chevron.up" : "chevron.down")
          }
          .frame(minHeight: WeaveSize.minTap)
          .contentShape(Rectangle())
        }
        .accessibilityIdentifier("coordinator.more")
        .accessibilityValue(expanded ? "Expanded" : "Collapsed")
        if expanded { rows(groups.additional) }
      }
    } else {
      rows(settings.coordinatorControls)
    }
  }

  private func rows(_ controls: [ModelTraits.Control]) -> some View {
    ForEach(controls) { control in
      switch control.kind {
      case let .select(choices, current):
        let value = choices.first { $0.id == current }?.label ?? "Default"
        CoordinatorMenu(title: control.label, value: value) {
          ForEach(choices) { choice in
            Button { set(control.id, .string(choice.id)) } label: {
              if choice.id == current { Label(choice.label, systemImage: "checkmark") }
              else { Text(choice.label) }
            }
          }
        }
        .accessibilityIdentifier("coordinator.option.\(control.id)")
      case let .toggle(current):
        Toggle(control.label, isOn: Binding(get: { current == true }, set: { set(control.id, .bool($0)) }))
          .accessibilityIdentifier("coordinator.option.\(control.id)")
      }
    }
  }
}
