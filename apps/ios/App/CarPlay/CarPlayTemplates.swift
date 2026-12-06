import CarPlay
import SWCVoice
import UIKit

/// Builds `CPTemplate`s from the planner's plain values and applies its
/// changes. Holds no rules of its own: they are all in `CarPlayTemplatePlanner`.
@available(iOS 26.4, *)
@MainActor
final class CarPlayTemplates {
  private let interface: CPInterfaceController
  private let onTalk: () -> Void
  private var rootList: CPListTemplate?
  private var voice: CPVoiceControlTemplate?

  init(interface: CPInterfaceController, onTalk: @escaping () -> Void) {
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
        interface.setRootTemplate(template, animated: false, completion: nil)
      case let .updateRoot(list):
        rootList?.updateSections([section(list)])
      case let .presentVoiceControl(control):
        let template = CPVoiceControlTemplate(voiceControlStates: control.states.map(state))
        voice = template
        interface.presentTemplate(template, animated: true, completion: nil)
        template.activateVoiceControlState(withIdentifier: control.active)
      case let .activateVoiceState(id):
        voice?.activateVoiceControlState(withIdentifier: id)
      case .dismissVoiceControl:
        guard voice != nil else { continue }
        voice = nil
        interface.dismissTemplate(animated: true, completion: nil)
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
