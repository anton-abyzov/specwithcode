import Testing
import Weave

@Suite struct WeaveContrastTests {
  @Test func everyRequiredPairPasses() {
    let failures = WeaveContrast.allChecks().filter { !$0.passes }
    #expect(failures.isEmpty, "\(failures.map { "\($0.foreground) on \($0.background) \($0.appearance) high:\($0.increasedContrast) \($0.ratio) < \($0.minimum)" })")
  }

  @Test func goldPairsAreChecked() {
    let pairs = Set(WeaveContrast.allChecks().filter { $0.foreground == .gold || $0.foreground == .onGold }.map { "\($0.foreground)/\($0.background)" })
    #expect(pairs == ["gold/canvas", "gold/panel", "gold/sunken", "gold/irisTint", "gold/goldTint", "onGold/goldFill"])
  }
}
