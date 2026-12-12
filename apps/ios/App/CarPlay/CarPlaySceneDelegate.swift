import CarPlay
import Observation
import SWCFeatures
import SWCSync
import SWCVoice
import UIKit

/// The CarPlay voice-based conversation scene (1690 AC-05, AC-06). It shows
/// only after Apple grants the entitlement and the profile carries it. It
/// works on a cold launch with no phone window: `AppLaunch` has already made
/// the model, and the scene holds the engine up while the car is connected.
@available(iOS 26.4, *)
final class CarPlaySceneDelegate: UIResponder, CPTemplateApplicationSceneDelegate {
  private(set) var templates: CarPlayTemplates?
  private(set) var plan: CarPlayPlan?
  private var connected = false
  // Seams for CarPlaySceneTests; the car uses the defaults.
  var holds = EngineHolds.shared
  var voiceTalk = VoiceTalk.shared
  var model: @MainActor () -> AppModel? = { AppLaunch.model }

  func templateApplicationScene(_ scene: CPTemplateApplicationScene, didConnect interfaceController: CPInterfaceController) {
    MainActor.assumeIsolated { connect(interfaceController) }
  }

  func templateApplicationScene(_ scene: CPTemplateApplicationScene, didDisconnectInterfaceController interfaceController: CPInterfaceController) {
    MainActor.assumeIsolated { disconnect() }
  }

  @MainActor
  func connect(_ interface: any CarPlayInterface) {
    connected = true
    holds.hold("carplay")
    templates = CarPlayTemplates(interface: interface) { [weak self] in self?.talk() }
    refresh()
  }

  @MainActor
  func disconnect() {
    connected = false
    voiceTalk.stop()
    templates = nil
    plan = nil
    holds.release("carplay")
  }

  @MainActor
  private func talk() {
    guard let model = model() else { return }
    let talk = voiceTalk
    Task { await talk.talk(model: model, surface: .carplay) }
  }

  /// Re-plans on every change of the voice turn or Persi's availability.
  @MainActor
  private func refresh() {
    guard connected else { return }
    let input = withObservationTracking {
      Self.input(talk: voiceTalk, model: model())
    } onChange: { [weak self] in
      Task { @MainActor in self?.refresh() }
    }
    let next = CarPlayTemplatePlanner.plan(input)
    templates?.apply(CarPlayTemplatePlanner.changes(from: plan, to: next))
    plan = next
  }

  /// What the planner needs, read from the phone's voice turn and model.
  @MainActor
  static func input(talk: VoiceTalk, model: AppModel?) -> CarPlayVoiceInput {
    let percy = model.flatMap { $0.aideEnabled ? $0.aide : nil }
    let online = percy.flatMap { model?.machine($0.ref.environmentId) }?.status.isOnline ?? false
    return CarPlayVoiceInput(phase: talk.phase, turnRunning: talk.isRunning, percyReady: percy != nil, offline: percy != nil && !online)
  }
}
