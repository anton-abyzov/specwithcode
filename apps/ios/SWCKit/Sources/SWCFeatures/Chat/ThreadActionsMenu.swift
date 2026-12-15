import SwiftUI
import SWCSync
import Weave

/// What a thread's "…" menu can ask its chat to do.
enum ThreadMenuAction {
  case handoff, continuePersonal, copyId, rename, archive, delete
  case perform(ThreadAction)
}

/// The "…" menu in a thread's header. Its own view with equal inputs skipping
/// the body: a menu rebuilt while it is open loses its scroll position, and
/// the chat around it redraws as a reply streams.
struct ThreadActionsMenu: View, Equatable {
  let thread: ThreadRef
  let isPinned: Bool
  let isResolved: Bool
  /// Project handoff and a personal copy have separate paths.
  let offersHandoff: Bool
  let onAction: (ThreadMenuAction) -> Void

  nonisolated static func == (a: ThreadActionsMenu, b: ThreadActionsMenu) -> Bool {
    a.thread == b.thread && a.isPinned == b.isPinned && a.isResolved == b.isResolved && a.offersHandoff == b.offersHandoff
  }

  var body: some View {
    Menu {
      if offersHandoff {
        Button("Check handoff options…", systemImage: "arrow.right.arrow.left") { onAction(.handoff) }
          .accessibilityIdentifier("thread.handoff")
      } else {
        PersonalContinuationButton { onAction(.continuePersonal) }
      }
      ChatDetailMenuSections(target: .thread(thread))
      Section {
        Button(isPinned ? "Unpin" : "Pin", systemImage: isPinned ? "pin.slash" : "pin") {
          onAction(.perform(isPinned ? .unpin : .pin))
        }
      }
      Section {
        Button("Copy ID", systemImage: "doc.on.doc") { onAction(.copyId) }
      }
      Section {
        Button("Rename…", systemImage: "pencil") { onAction(.rename) }
        Button(isResolved ? "Reopen" : "Resolve", systemImage: isResolved ? "arrow.uturn.backward.circle" : "checkmark.circle") {
          onAction(.perform(isResolved ? .unresolve : .resolve))
        }
        Button("Mark unread", systemImage: "envelope.badge") { onAction(.perform(.markUnread)) }
      }
      Section {
        Button("Archive", systemImage: "archivebox") { onAction(.archive) }
        Button("Delete", systemImage: "trash", role: .destructive) { onAction(.delete) }
      }
    } label: {
      Image(systemName: "ellipsis")
        .font(.system(size: 17, weight: .semibold))
        .foregroundStyle(Color.weave.ink)
        .frame(width: WeaveSize.minTap, height: WeaveSize.minTap)
        .contentShape(Rectangle())
    }
    .menuIndicator(.hidden)
    .buttonStyle(.plain)
    .accessibilityLabel("Thread actions")
  }
}

/// Keep machine details available next to the action on a personal topic.
struct ThreadMachineControl: View {
  let ref: ThreadRef
  let session: ChatSession
  let usesRail: Bool
  let personal: Bool
  let onContinue: () -> Void
  @Environment(AppModel.self) private var model
  @Environment(StackNavigator.self) private var nav
  @Environment(\.layoutClass) private var layoutClass

  var body: some View {
    let machine = model.machine(ref.environmentId)
    let status = machine?.status.weaveStatus ?? (session.machineOnline ? .online : .offline)
    let name = machine?.displayName ?? session.machineLabel
    let badge = MachineBadge(status: status, label: name.isEmpty ? nil : name, size: 17,
      showsIcon: !usesRail && layoutClass >= .large, lineLimit: 1)
      .minimumScaleFactor(usesRail ? 0.6 : 1)
      .frame(maxWidth: usesRail ? WeaveSize.minTap - 4 : WeaveSize.machineNameMaxWidth)
      .padding(.horizontal, usesRail || name.isEmpty ? 0 : WeaveSpacing.s2)
      .frame(minWidth: WeaveSize.minTap, minHeight: WeaveSize.minTap)
      .contentShape(Rectangle())
    Group {
      if personal && session.machineOnline {
        Menu {
          PersonalContinuationButton(action: onContinue)
          Button("Machine details", systemImage: "laptopcomputer") { nav.push(.machine(ref.environmentId)) }
        } label: { badge }
        .menuIndicator(.hidden)
        .accessibilityHint("Continue on another machine or show machine details")
      } else {
        Button { nav.push(.machine(ref.environmentId)) } label: { badge }
          .accessibilityHint("Shows the machine")
      }
    }
    .buttonStyle(PressableStyle())
    .accessibilityLabel(session.machineOnline ? "\(session.machineLabel), \(status.label)" : "Connection options")
    .accessibilityIdentifier(session.machineOnline ? "chat.machine" : "chat.connection-options")
  }
}
