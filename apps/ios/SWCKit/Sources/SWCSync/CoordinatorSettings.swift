import Foundation
import SWCWire

extension MachineEntry {
  /// Keep an acknowledged edit visible through unrelated shell updates.
  /// The stream takes over as soon as its revision catches up or the
  /// project disappears. Never synthesize a revision on the client.
  /// A mutation confirms only its project. Only a fresh shell snapshot
  /// can retire the pending updates for other projects on this machine.
  func reconcileConfirmedSettings(for projectId: String? = nil) {
    guard snapshot != nil, !confirmedSettings.isEmpty else { return }
    for (id, settings) in confirmedSettings where projectId == nil || projectId == id {
      guard let index = snapshot?.projects.firstIndex(where: { $0.id == id && $0.deletedAt == nil }),
            (snapshot?.projects[index].workspaceSettings?.revision ?? -1) < settings.revision else {
        confirmedSettings[id] = nil
        continue
      }
      snapshot?.projects[index].workspaceSettings = settings
    }
  }

  /// A saved choice takes priority over this fallback. Do not guess a
  /// provider when only the host can resolve the remaining defaults.
  func inheritedCoordinatorModel(for project: ProjectShell) -> ModelSelection? {
    let threads = (snapshot ?? cachedSnapshot)?.threads
    let thread = threads?.first { $0.id == project.coordinatorThreadId && $0.projectId == project.id }
    return thread?.modelSelection ?? project.defaultModelSelection
  }
}

extension ModelChoice {
  /// An omitted tool flag is allowed by coordinatorSelectionProblem.
  static func coordinators(providers: [ServerProviderSummary]) -> [ModelChoice] {
    available(providers: providers.map { provider in
      var ready = provider
      ready.models.removeAll { $0.toolCalls == false }
      return ready
    }, current: nil)
  }
}

extension ProjectSettingsDraft {
  public var coordinatorSelection: ModelSelection? {
    pickedCoordinatorSelection ?? savedCoordinatorSelection ?? inheritedCoordinatorSelection
  }

  /// A reload replaces the revision and catalog, but keeps a pending choice
  /// until the user saves or cancels. A lost success response can mean the
  /// server has already applied the edit.
  public mutating func restoreCoordinatorEdit(_ edit: ModelSelection?) {
    guard let edit else { return }
    pickedCoordinatorSelection = ModelChoice.sameSelection(edit, savedCoordinatorSelection ?? inheritedCoordinatorSelection) ? nil : edit
  }

  public mutating func setCoordinatorOption(_ id: String, to value: ModelOption.Value) {
    guard let selection = coordinatorSelection, let traits = selectedChoice?.traits(for: selection) else { return }
    restoreCoordinatorEdit(traits.setting(id, to: value).selection)
  }

  /// Keep effort beside the model. Long provider option lists can push
  /// the machine picker below the bottom of a short sheet on an open Duo.
  public var coordinatorControlGroups: (primary: [ModelTraits.Control], additional: [ModelTraits.Control]) {
    var controls = coordinatorControls
    guard controls.count > 2 else { return (controls, []) }
    guard let effort = CoordinatorEffort.index(in: controls) else { return ([], controls) }
    let primary = controls.remove(at: effort)
    return ([primary], controls)
  }

  /// Mirror coordinatorRunSelection for display. Never write a display
  /// default or an effort cap back over the person's other saved options.
  public var coordinatorControls: [ModelTraits.Control] {
    guard let selection = coordinatorSelection, let traits = selectedChoice?.traits(for: selection) else { return [] }
    var controls = traits.controls
    if let index = controls.firstIndex(where: { $0.id == "thinking" }),
       case .toggle = controls[index].kind, selection.option("thinking") == nil {
      controls[index].kind = .toggle(current: true)
    }
    guard let index = CoordinatorEffort.index(in: controls),
          case let .select(choices, current) = controls[index].kind else { return controls }
    let allowed = choices.filter { CoordinatorEffort.rank($0) <= 4 }
    let levels = allowed.isEmpty ? choices : allowed
    let value: String?
    if case let .string(saved)? = selection.option(controls[index].id) {
      value = levels.contains { $0.id == saved } ? saved : levels.max { CoordinatorEffort.rank($0) < CoordinatorEffort.rank($1) }?.id
    } else {
      value = levels.first { CoordinatorEffort.rank($0) == 3 }?.id ?? levels.first { $0.id == current }?.id
    }
    controls[index].kind = .select(choices: levels, current: value)
    return controls
  }
}

/// The provider-specific effort ladder in shared/effortLevel.ts.
private enum CoordinatorEffort {
  static let ids: Set<String> = ["effort", "reasoning", "reasoningeffort", "thinking", "thinkinglevel", "thoughtlevel", "variant"]
  static func key(_ text: String) -> String { text.lowercased().filter { $0.isLetter || $0.isNumber } }

  static func rank(_ choice: ModelTraits.Choice) -> Int {
    for text in [choice.id, choice.label] {
      switch key(text) {
      case "off", "none", "no", "disabled", "disable", "zero": return 0
      case "minimal", "min", "minimum", "lowest", "verylow": return 1
      case "low": return 2
      case "medium", "med", "mid", "moderate", "normal", "balanced", "standard": return 3
      case "high": return 4
      case "xhigh", "extrahigh", "xhi", "veryhigh", "superhigh", "max", "maximum", "highest", "ultra": return 5
      default: continue
      }
    }
    return Int.max
  }

  static func index(in controls: [ModelTraits.Control]) -> Int? {
    let candidates = controls.indices.filter { i in
      guard case let .select(choices, _) = controls[i].kind else { return false }
      return choices.contains { rank($0) != Int.max }
    }
    return candidates.first { ids.contains(key(controls[$0].id)) } ?? candidates.first { i in
      ["effort", "reasoning", "thinking", "thought"].contains { controls[i].label.lowercased().contains($0) }
    }
  }
}
