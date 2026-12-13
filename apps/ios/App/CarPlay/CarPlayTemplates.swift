import CarPlay
import SWCVoice
import UIKit

/// The part of `CPInterfaceController` the adapter drives, so tests can
/// record what a car would be shown without a CarPlay connection.
@available(iOS 26.4, *)
@MainActor
protocol CarPlayInterface: AnyObject {
  func setRoot(_ template: CPTemplate)
  func present(_ template: CPTemplate)
  func dismissTop()
}

@available(iOS 26.4, *)
extension CPInterfaceController: CarPlayInterface {
  func setRoot(_ template: CPTemplate) { setRootTemplate(template, animated: false, completion: nil) }
  func present(_ template: CPTemplate) { presentTemplate(template, animated: true, completion: nil) }
  func dismissTop() { dismissTemplate(animated: true, completion: nil) }
}

/// Builds `CPTemplate`s from the planner's plain values and applies its
/// changes. Holds no rules of its own: they are all in `CarPlayTemplatePlanner`.
@available(iOS 26.4, *)
@MainActor
final class CarPlayTemplates {
  private let interface: any CarPlayInterface
  private let onTalk: () -> Void
  private(set) var rootList: CPListTemplate?
  private(set) var voice: CPVoiceControlTemplate?

  init(interface: any CarPlayInterface, onTalk: @escaping () -> Void) {
    self.interface = interface
    self.onTalk = onTalk
  }

  func apply(_ changes: [CarPlayChange]) {
    for change in changes {
      switch change {
      case let .setRoot(node):
        guard case let .list(list) = node else { continue }
        let template = makeList(list)
        rootList = template
        interface.setRoot(template)
      case let .updateRoot(list):
        rootList?.updateSections([section(list)])
      case let .presentVoiceControl(control):
        let template = CPVoiceControlTemplate(voiceControlStates: control.states.map(state))
        voice = template
        interface.present(template)
        template.activateVoiceControlState(withIdentifier: control.active)
      case let .activateVoiceState(id):
        voice?.activateVoiceControlState(withIdentifier: id)
      case .dismissVoiceControl:
        guard voice != nil else { continue }
        voice = nil
        interface.dismissTop()
      }
    }
  }

  private func makeList(_ list: CarPlayList) -> CPListTemplate {
    let template = CPListTemplate(title: list.title, sections: [section(list)])
    template.tabImage = UIImage(systemName: "mic.fill")
    return template
  }

  private func section(_ list: CarPlayList) -> CPListSection {
    CPListSection(items: list.items.map(item))
  }

  private func item(_ spec: CarPlayItem) -> CPListItem {
    let item = CPListItem(text: spec.text, detailText: spec.detail, image: spec.symbol.flatMap { UIImage(systemName: $0) })
    switch spec.action {
    case .talk:
      item.handler = { [weak self] _, completion in
        self?.onTalk()
        completion()
      }
    case nil:
      item.isEnabled = false
    }
    return item
  }

  private func state(_ spec: CarPlayVoiceControl.State) -> CPVoiceControlState {
    CPVoiceControlState(identifier: spec.id, titleVariants: spec.titles, image: UIImage(systemName: spec.symbol), repeats: spec.repeats)
  }
}
