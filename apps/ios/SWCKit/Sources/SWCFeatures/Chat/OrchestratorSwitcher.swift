import SwiftUI
import SWCSync
import Weave

/// A view switch is temporary. Only the default picker changes what the
/// project row opens. A separate project never appears as one of its members.
struct OrchestratorSwitcher: View {
  let current: ProjectRef
  let project: ProjectSummary
  let navigate: (CoordinatorDestination) -> Void

  @Environment(AppModel.self) private var model
  @Environment(AppRouter.self) private var router

  var body: some View {
    let members = Self.choices(project.members, current: current)
    let missing = project.linkedMachineIds.filter { id in !project.members.contains { $0.ref.environmentId == id } }
    let preferred = router.defaultCoordinator(for: project)
    let related = project.linkedAlternatives(to: current, in: model.projects)
    if members.count > 1 || !missing.isEmpty {
      Section {
        ForEach(members) { member in
          let name = Self.title(member, among: members)
          let status = Self.detail(member, approvalCode: model.machine(member.ref.environmentId)?.deviceApprovalCode)
          Button {
            if member.isUnreached { navigate(.connection(member.ref.environmentId)) }
            else if member.ref != current { navigate(.view(member.ref)) }
          } label: {
            HStack {
              Image(systemName: "laptopcomputer").foregroundStyle(Color.weave.muted)
              VStack(alignment: .leading) {
                Text(name).foregroundStyle(Color.weave.ink)
                Text(status).font(.weave(.caption)).foregroundStyle(Color.weave.muted)
              }
              Spacer()
              if member.ref == current {
                Image(systemName: "checkmark").foregroundStyle(Color.weave.iris)
              }
            }
            .frame(minHeight: WeaveSize.minTap)
            .contentShape(Rectangle())
          }
          .accessibilityLabel("View \(name), \(status)")
          .accessibilityAddTraits(member.ref == current ? .isSelected : [])
          .accessibilityIdentifier("coordinator.view.\(member.ref.environmentId)")
        }
        ForEach(missing, id: \.self) { id in
          let machine = model.machine(id)
          Button(machine?.displayName ?? "Unpaired machine · \(id.prefix(6))") {
            navigate(.connection(id))
          }
          .disabled(machine == nil)
        }
        if members.count > 1 {
          let automatic = "Automatic · \(project.machineLabel)"
          let saved = members.first { $0.ref == preferred }.map { Self.title($0, among: members) }
          CoordinatorMenu(title: "Default on this phone", value: saved ?? automatic) {
            Button { navigate(.automatic) } label: {
              if preferred == nil { Label(automatic, systemImage: "checkmark") }
              else { Text(automatic) }
            }
            ForEach(members) { member in
              let name = Self.title(member, among: members)
              Button { navigate(.makeDefault(member.ref)) } label: {
                if member.ref == preferred { Label(name, systemImage: "checkmark") }
                else { Text(name) }
              }
              .disabled(member.isUnreached)
            }
          }
          .accessibilityIdentifier("coordinator.default")
        }
      } header: {
        Text("View coordinator")
      } footer: {
        Text("Each machine has its own conversation. Switching keeps your threads and drafts in place.")
      }
    }
    if !related.isEmpty {
      Section {
        ForEach(related) { other in
          let destination = router.defaultCoordinator(for: other) ?? other.ref
          let name = other.members.first { $0.ref == destination }?.machineLabel ?? other.machineLabel
          Button {
            navigate(.linked(other.ref))
          } label: {
            VStack(alignment: .leading) {
              Text("Open \(other.title) on \(name)")
              Text(model.machines(of: other).map(\.name).joined(separator: " · "))
                .font(.weave(.caption)).foregroundStyle(Color.weave.muted)
            }
            .frame(minHeight: WeaveSize.minTap)
          }
          .accessibilityIdentifier("coordinator.open-linked")
        }
      } header: {
        Text("Linked project in this repository")
      } footer: {
        Text("This is a separate project. Opening it keeps both histories intact.")
      }
    }
  }

  /// One entry per folder on each machine: same-folder copies on one machine
  /// would otherwise list that machine twice, while separate checkouts of the
  /// repository each stay openable. Each entry is the viewed copy, else the
  /// coordinator copy, else a linked copy, else the lowest project id.
  static func choices(_ members: [ProjectMember], current: ProjectRef) -> [ProjectMember] {
    func rank(_ member: ProjectMember) -> Int {
      if member.ref == current { return 0 }
      if member.isCoordinator { return 1 }
      return member.isLinked ? 2 : 3
    }
    var best: [String: ProjectMember] = [:]
    for member in members {
      let place = "\(member.ref.environmentId)\n\(member.folder ?? "")"
      if let kept = best[place], (rank(kept), kept.ref.projectId) <= (rank(member), member.ref.projectId) { continue }
      best[place] = member
    }
    return best.values.sorted { a, b in
      let order = a.machineLabel.localizedStandardCompare(b.machineLabel)
      if order != .orderedSame { return order == .orderedAscending }
      return (a.ref.environmentId, a.folder ?? "", a.ref.projectId) < (b.ref.environmentId, b.folder ?? "", b.ref.projectId)
    }
  }

  /// The machine, and the folder's name when the machine holds several checkouts.
  static func title(_ member: ProjectMember, among choices: [ProjectMember]) -> String {
    let sameMachine = choices.filter { $0.ref.environmentId == member.ref.environmentId }
    guard sameMachine.count > 1, let folder = member.folder?.split(separator: "/").last else { return member.machineLabel }
    return "\(member.machineLabel) · \(folder)"
  }

  /// "Coordinator", "Offline · last seen 2:05 PM", or "Online".
  static func detail(_ member: ProjectMember, approvalCode: String? = nil, now: Date = .now) -> String {
    if member.isUnreached {
      if let approvalCode, !approvalCode.isEmpty {
        return "Waiting for approval · type \(approvalCode) on \(member.machineLabel)"
      }
      return member.machineSettling ? "Connecting" : "Not reached yet"
    }
    var parts: [String] = []
    if member.isCoordinator { parts.append("Coordinator") }
    if member.machineOnline {
      if parts.isEmpty { parts.append("Online") }
    } else if member.machineSettling {
      parts.append("Connecting")
    } else if let seen = member.lastSeenAt {
      parts.append("Offline · last seen \(ThreadPlacement.seenTime(seen.menuMinute, now: now.menuMinute, calendar: .current, locale: .current))")
    } else {
      parts.append("Offline")
    }
    return parts.joined(separator: " · ")
  }
}
