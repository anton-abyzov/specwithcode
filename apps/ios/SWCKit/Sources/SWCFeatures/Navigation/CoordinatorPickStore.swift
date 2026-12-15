import Foundation
import SWCSync

/// Which coordinator the project's row opens on this phone. A separate view
/// or a restored chat never changes this preference.
struct CoordinatorPickStore {
  static let key = "swc.coordinatorMachines"
  let defaults: UserDefaults

  init(defaults: UserDefaults = .standard) {
    self.defaults = defaults
  }

  /// The saved copy, while it is still one of the project's copies.
  func pick(for project: ProjectSummary) -> ProjectRef? {
    guard project.members.count > 1,
          let saved = picks()[Self.projectKey(project)],
          let ref = Self.ref(saved),
          project.contains(ref) else { return nil }
    return ref
  }

  func save(_ ref: ProjectRef, for project: ProjectSummary) {
    guard project.members.count > 1, project.contains(ref) else { return }
    var all = picks()
    all[Self.projectKey(project)] = "\(ref.environmentId)\n\(ref.projectId)"
    defaults.set(all, forKey: Self.key)
  }

  func clear(for project: ProjectSummary) {
    var all = picks()
    all[Self.projectKey(project)] = nil
    defaults.set(all, forKey: Self.key)
  }

  private func picks() -> [String: String] {
    defaults.dictionary(forKey: Self.key) as? [String: String] ?? [:]
  }

  /// The linked project, else the shared folder, else the row's own copy, so
  /// the same project keeps its pick whichever copy leads the row.
  static func projectKey(_ project: ProjectSummary) -> String {
    if let id = project.logicalProjectId { return "linked:\(id)" }
    if let folder = project.members.compactMap(\.folder).filter({ !$0.isEmpty }).min() { return "folder:\(folder)" }
    return "copy:\(project.ref.environmentId):\(project.ref.projectId)"
  }

  private static func ref(_ saved: String) -> ProjectRef? {
    let parts = saved.split(separator: "\n", maxSplits: 1).map(String.init)
    guard parts.count == 2 else { return nil }
    return ProjectRef(environmentId: parts[0], projectId: parts[1])
  }
}

extension ProjectSummary {
  /// Navigation only. These projects keep their own settings, drafts and history.
  func linkedAlternatives(to current: ProjectRef, in projects: [ProjectSummary]) -> [ProjectSummary] {
    guard logicalProjectId == nil, !isAutomated, !archived, let place = repositoryPlaces[current] else { return [] }
    return projects.filter { other in
      other.logicalProjectId != nil && !other.isAutomated && !other.archived &&
        other.members.contains { $0.isLinked && other.repositoryPlaces[$0.ref] == place }
    }
  }
}
