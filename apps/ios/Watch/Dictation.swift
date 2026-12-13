import SwiftUI
import WatchKit

/// Opens the system's dictation sheet without a tap, where the system allows.
/// The microphone button always works; this only saves the tap.
@MainActor
enum Dictation {
  @discardableResult
  static func present(onText: @escaping @MainActor (String) -> Void) -> Bool {
    guard let controller = WKApplication.shared().visibleInterfaceController else { return false }
    controller.presentTextInputController(withSuggestions: nil, allowedInputMode: .plain) { results in
      let text = (results?.first as? String) ?? ""
      Task { @MainActor in
        if !text.isEmpty { onText(text) }
      }
    }
    return true
  }
}
