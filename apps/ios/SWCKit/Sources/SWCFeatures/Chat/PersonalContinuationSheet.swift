import SwiftUI
import SWCSync
import Weave

struct PersonalContinuationButton: View {
  let action: () -> Void

  var body: some View {
    Button("Continue on another machine…", systemImage: "laptopcomputer.and.arrow.down", action: action)
      .accessibilityIdentifier("personal.continue")
  }
}

/// A personal copy keeps both chats writable. The server moves the selected
/// history between the two machines. Only the editable draft lives on this phone.
struct PersonalContinuationSheet: View {
  let target: ChatTarget
  let session: ChatSession
  let onContinue: (ThreadRef) -> Void

  @Environment(AppModel.self) private var model
  @Environment(AppRouter.self) private var router
  @Environment(\.dismiss) private var dismiss
  @State private var selection: Selection?
  @State private var progress: String?
  @State private var problem: String?

  private struct Selection {
    let peer: ProjectMember
    let preview: PersonalContinuationPreview
    let draft: PersonalConversationDraft
  }

  private var source: String {
    model.machine(target.environmentId)?.displayName ?? session.machineLabel
  }

  private var unavailable: String? {
    if !session.machineOnline { return "Reconnect \(source) to copy this conversation." }
    if let reason = session.sendBlockedReason { return reason }
    if !session.isLoaded || session.isStale { return "Wait for this conversation to reconnect and try again." }
    if session.isRunning || session.queuedCount > 0 { return "Wait for the current reply and queued messages to finish." }
    if router.pendingPhotoBatches[target, default: 0] > 0 { return "Wait for your photos to finish preparing." }
    return nil
  }

  var body: some View {
    NavigationStack {
      List {
        Section {
          Label("Original stays on \(source)", systemImage: "bubble.left.and.bubble.right")
            .font(.headline)
          Text("Continue in a new topic. Both conversations stay available. Nothing sends until you tap Send.")
            .font(.subheadline)
        }
        if let unavailable {
          Section { Label(unavailable, systemImage: "exclamationmark.circle") }
        } else if let selection {
          confirmation(selection)
        } else {
          destinations
        }
        if let progress { ProgressView(progress) }
        if let problem {
          Section("Couldn’t continue") {
            Text(problem)
            Text("Check that both machines are online, updated and signed in as the owner. Choose the same machine to retry.")
              .font(.footnote).foregroundStyle(.secondary)
          }
        }
      }
      .disabled(progress != nil)
      .navigationTitle("Continue on another machine")
      #if os(iOS)
      .navigationBarTitleDisplayMode(.inline)
      #endif
      .toolbar {
        ToolbarItem(placement: .cancellationAction) {
          Button("Cancel") { dismiss() }.disabled(progress != nil)
        }
      }
      .interactiveDismissDisabled(progress != nil)
    }
  }

  private var destinations: some View {
    let peers = model.personalDestinations(for: target)
    return Section("Choose a machine") {
      if peers.isEmpty {
        Text("Turn on Persi on another machine in Settings › Persi, then reopen this conversation.")
      }
      ForEach(peers) { peer in
        let online = peer.machineOnline && model.machine(peer.ref.environmentId)?.status.isOnline == true
        Button {
          run("Checking \(peer.machineLabel)…") {
            let draft = try readDraft(target)
            let preview = try await model.previewPersonalConversation(target, to: peer.ref)
            selection = Selection(peer: peer, preview: preview, draft: draft)
          }
        } label: {
          HStack {
            MachineBadge(status: online ? .online : .offline, label: peer.machineLabel)
            Spacer()
            if online {
              Image(systemName: "chevron.right").font(.footnote).foregroundStyle(.secondary)
            } else {
              Text("Offline").font(.subheadline)
            }
          }
        }
        .disabled(!online)
        .accessibilityLabel(online ? "Check \(peer.machineLabel)" : "\(peer.machineLabel) is offline")
        .accessibilityIdentifier("personal.machine.\(peer.ref.environmentId)")
        if !online { Text("Reconnect \(peer.machineLabel) to continue there.").font(.footnote) }
      }
    }
  }

  @ViewBuilder private func confirmation(_ selection: Selection) -> some View {
    let preview = selection.preview
    let name = selection.peer.machineLabel
    Section("New topic on \(name)") {
      LabeledContent("Messages", value: String(preview.messageCount))
      LabeledContent("Sent attachments", value: String(preview.attachmentCount))
      if preview.skippedCount > 0 {
        LabeledContent("Items staying on \(source)", value: String(preview.skippedCount))
      }
      if !selection.draft.isEmpty {
        Text("Your draft and any photos will be editable here and in the new topic.")
      }
      Text("Replies may contain private information.").font(.subheadline.weight(.medium))
      Text("The next reply uses the model, connected accounts and permissions on \(name). Local files, tool activity and pending requests stay on \(source).")
        .font(.subheadline)
    }
    Section {
      Button("Continue on \(name)") { confirm(selection) }
        .accessibilityIdentifier("personal.confirm")
      Button("Choose another machine") { self.selection = nil }
    }
  }

  private func readDraft(_ chat: ChatTarget) throws -> PersonalConversationDraft {
    try PersonalConversationDraft(text: router.drafts[chat] ?? "", photos: router.attachmentDrafts[chat] ?? [],
      preparingPhotos: router.pendingPhotoBatches[chat, default: 0] > 0)
  }

  private func confirm(_ selection: Selection) {
    run("Copying to \(selection.peer.machineLabel)…") {
      guard try readDraft(target) == selection.draft else {
        throw SyncError.sendBlocked("Your draft changed. Check the new draft before continuing.")
      }
      let receipt = try await model.continuePersonalConversation(target, to: selection.peer.ref, preview: selection.preview)
      let next = receipt.ref
      let destination = ChatTarget.thread(next)
      if !selection.draft.isEmpty && receipt.reused {
        router.toast = WeaveToastMessage("Existing topic reopened. Your original draft stayed in this chat.", kind: .info)
      } else if !selection.draft.isEmpty {
        do {
          guard router.lastSendIds[destination] == nil, router.modelDrafts[destination] == nil,
                router.optionDrafts[destination]?.isEmpty != false else { throw SyncError.requestGone }
          let copied = try selection.draft.copyIfUnchanged(current: readDraft(target), destination: readDraft(destination))
          router.drafts[destination] = copied.text
          router.attachmentDrafts[destination] = copied.photos
        } catch {
          router.toast = WeaveToastMessage("Topic created. The original draft stayed on \(source) because a draft changed.", kind: .info)
        }
      }
      dismiss()
      onContinue(next)
    }
  }

  private func run(_ message: String, _ action: @escaping @MainActor () async throws -> Void) {
    guard progress == nil else { return }
    problem = nil
    progress = message
    Task { @MainActor in
      defer { progress = nil }
      do { try await action() }
      catch {
        selection = nil
        problem = error.localizedDescription
      }
    }
  }
}
