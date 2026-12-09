import SwiftUI

/// Persi's colors on the watch, from the Weave dark tokens and the app icon's tile.
enum WatchTheme {
  static let panel = Color(red: 0x20 / 255, green: 0x1c / 255, blue: 0x29 / 255)
  static let control = Color(red: 0x2b / 255, green: 0x26 / 255, blue: 0x36 / 255)
  static let ink = Color(red: 0xf3 / 255, green: 0xef / 255, blue: 0xf9 / 255)
  static let muted = Color(red: 0xa6 / 255, green: 0x9f / 255, blue: 0xb2 / 255)
  static let iris = Color(red: 0xa8 / 255, green: 0x8c / 255, blue: 0xf6 / 255)
  static let warn = Color(red: 0xe8 / 255, green: 0xab / 255, blue: 0x3e / 255)
  /// Selection, check marks and highlights; never status.
  static let gold = Color(red: 0xff / 255, green: 0xc2 / 255, blue: 0x4d / 255)
  static let pass = Color(red: 0x5c / 255, green: 0xc6 / 255, blue: 0x8d / 255)
  static let end = Color(red: 0xb4 / 255, green: 0x23 / 255, blue: 0x2c / 255)
  /// The app icon's tile, top left to bottom right.
  static let tileColors = [Color(red: 0x8e / 255, green: 0x72 / 255, blue: 0xe6 / 255), Color(red: 0x5e / 255, green: 0x3f / 255, blue: 0xb6 / 255), Color(red: 0x28 / 255, green: 0x10 / 255, blue: 0x6a / 255)]
  static let tile = LinearGradient(colors: tileColors, startPoint: .topLeading, endPoint: .bottomTrailing)
}
