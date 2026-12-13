import SwiftUI
import SWCSync

/// Keep the refresh deadline across navigation and foreground transitions.
struct WaitingDeviceLinks: View {
  @Environment(AppModel.self) private var model
  @Environment(AppRouter.self) private var router
  @Environment(\.scenePhase) private var phase
  @State private var nextCheck: [String: ContinuousClock.Instant] = [:]
  @State private var waiting: [String: Set<String>] = [:]
  @ScaledMetric private var maxListHeight: CGFloat = 136

  private var eligible: [String] {
    guard phase == .active, router.main.path.isEmpty, router.sheet == nil else { return [] }
    return model.machines.filter { $0.status.isOnline && $0.deviceApprovalCode == nil }.map(\.id)
  }

  var body: some View {
    let ids = eligible
    let machines = ids.filter { waiting[$0]?.isEmpty == false }.compactMap { model.machine($0) }
    VStack(spacing: 0) {
      if !machines.isEmpty {
        VStack(alignment: .leading, spacing: 0) {
          Label("Device requests", systemImage: "desktopcomputer")
            .accessibilityAddTraits(.isHeader)
            .font(.caption.weight(.semibold))
            .foregroundStyle(.secondary)
            .padding(.leading, 12)
            .padding(.top, 8)
          if machines.count > 2 {
            ScrollView { rows(machines) }.frame(height: maxListHeight)
          } else {
            rows(machines)
          }
        }
        .background(.thinMaterial, in: RoundedRectangle(cornerRadius: 14))
        .padding(.horizontal, 12)
        .padding(.vertical, 4)
      }
    }
    .task(id: ids) {
      guard !ids.isEmpty else { return }
      while !Task.isCancelled {
        for id in ids {
          guard !Task.isCancelled else { return }
          if let deadline = nextCheck[id], deadline > .now { continue }
          nextCheck[id] = .now + .seconds(60)
          let listing = await model.engine.allowDeviceListing(machineId: id)
          guard !Task.isCancelled else { return }
          if case let .ready(devices) = listing {
            let current = Set(devices.filter { !$0.isExpired(at: .now) }.map(\.id))
            let hidden = dismissed(on: id)
            let remaining = hidden.intersection(current)
            if remaining != hidden { saveDismissed(remaining, on: id) }
            waiting[id] = current.subtracting(remaining)
          } else {
            waiting[id] = nil
          }
        }
        if let next = ids.compactMap({ nextCheck[$0] }).min() {
          try? await ContinuousClock().sleep(until: next)
        }
      }
    }
  }

  private func rows(_ machines: [MachineSummary]) -> some View {
    VStack(spacing: 0) {
      ForEach(machines) { machine in
        if machine.id != machines.first?.id { Divider().padding(.leading, 12) }
        HStack(spacing: 0) {
          Button {
            router.push(.allowDevice(machine.id))
          } label: {
            HStack(spacing: 6) {
              if let color = machine.color { MachineMark.Swatch(color: color) }
              ViewThatFits(in: .horizontal) {
                HStack(spacing: 6) { hostLabels(machine) }
                VStack(alignment: .leading, spacing: 1) { hostLabels(machine) }
              }
              Spacer(minLength: 4)
              Text("Review").font(.subheadline.weight(.medium))
              Image(systemName: "chevron.right").font(.caption.weight(.semibold))
            }
            .padding(.leading, 12)
            .frame(minHeight: 44)
            .contentShape(Rectangle())
          }
          .buttonStyle(.borderless)
          .accessibilityLabel("Review device requests on \(machine.displayName)")
          .accessibilityValue(platform(machine) ?? "")
          Button {
            let listed = waiting.removeValue(forKey: machine.id) ?? []
            saveDismissed(dismissed(on: machine.id).union(listed), on: machine.id)
          } label: {
            Image(systemName: "xmark.circle.fill")
              .symbolRenderingMode(.hierarchical)
              .foregroundStyle(.secondary)
              .frame(width: 44, height: 44)
              .contentShape(Rectangle())
          }
          .buttonStyle(.plain)
          .accessibilityLabel("Dismiss device requests on \(machine.displayName)")
        }
      }
    }
  }

  @ViewBuilder private func hostLabels(_ machine: MachineSummary) -> some View {
    Text(machine.displayName).font(.subheadline.weight(.semibold)).foregroundStyle(.primary)
    if let platform = platform(machine) {
      Text(platform).font(.caption).foregroundStyle(.secondary)
    }
  }

  private func platform(_ machine: MachineSummary) -> String? {
    guard let os = machine.platform?.components(separatedBy: " · ").first,
      !os.isEmpty, os != "unknown" else { return nil }
    return os
  }

  private func dismissed(on id: String) -> Set<String> {
    Set(UserDefaults.standard.stringArray(forKey: "swc.waitingDevice.dismissed." + id) ?? [])
  }

  private func saveDismissed(_ ids: Set<String>, on machine: String) {
    let key = "swc.waitingDevice.dismissed." + machine
    if ids.isEmpty { UserDefaults.standard.removeObject(forKey: key) }
    else { UserDefaults.standard.set(Array(ids), forKey: key) }
  }
}
