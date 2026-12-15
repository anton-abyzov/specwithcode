import Testing
@testable import SWCFeatures
import SWCSync
import Weave

/// Persi shows its mark on the phone, as on the web (1885).
@MainActor
@Suite("Persi mark")
struct PersiMarkTests {
  private func summary(_ icon: ProjectIcon, kind: ProjectKind) -> ProjectSummary {
    ProjectSummary(ref: ProjectRef(environmentId: "env", projectId: "p"), title: "Persi", icon: icon, kind: kind, machineLabel: "Studio", machineOnline: true)
  }

  @Test func theAssistantsBellAndSparklesDrawAsTheMark() {
    #expect(summary(.symbol(name: "concierge-bell", color: "violet"), kind: .personal).avatarIcon == .mark(.lavender))
    #expect(summary(.symbol(name: "sparkles", color: "amber"), kind: .personal).avatarIcon == .mark(.gold))
    #expect(PersiMark.tone(forAssistantIcon: "Concierge-Bell") == .lavender)
  }

  @Test func anotherChosenIconKeepsItsGlyph() {
    #expect(summary(.symbol(name: "compass", color: "teal"), kind: .personal).avatarIcon == .lucide(name: "compass", tint: "teal"))
    #expect(summary(.emoji("🚀"), kind: .personal).avatarIcon == .emoji("🚀"))
    #expect(summary(.none, kind: .personal).avatarIcon == .none)
  }

  @Test func aProjectNeverShowsTheMark() {
    #expect(summary(.symbol(name: "sparkles", color: "amber"), kind: .code).avatarIcon == .lucide(name: "sparkles", tint: "amber"))
    #expect(summary(.symbol(name: "concierge-bell", color: "violet"), kind: .code).avatarIcon == .lucide(name: "concierge-bell", tint: "violet"))
    // A bell on a project is a plain bell, never the old person-with-a-check.
    #expect(WeaveLucide.systemName(for: "concierge-bell") == "bell")
  }
}
