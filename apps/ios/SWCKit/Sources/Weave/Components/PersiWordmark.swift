import SwiftUI

/// The Persi wordmark: "per", a gold slash, "si" in gold. The asset has a light
/// and a dark appearance, so it follows the app's colour scheme.
public struct PersiWordmark: View {
  let height: CGFloat

  public init(height: CGFloat = 22) { self.height = height }

  public var body: some View {
    Image("persi-wordmark", bundle: .module)
      .resizable()
      .scaledToFit()
      .frame(height: height)
      .accessibilityLabel("Persi")
  }
}

#Preview {
  PersiWordmark(height: 44)
}
