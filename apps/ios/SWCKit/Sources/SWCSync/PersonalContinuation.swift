import CryptoKit
import Foundation
import SWCWire

/// Resolved from the current chat, including the exact coordinator a main chat is showing.
public struct PersonalContinuationRoute: Equatable, Sendable {
  let target: ChatTarget
  let source: ProjectRef
  let thread: ThreadRef
  let destination: ProjectRef
  let linkId: String

  func plan(digest: String) -> PersonalContinuationPlan {
    PersonalContinuationPlan(sourceEnvironmentId: source.environmentId, sourceProjectId: source.projectId,
      threadId: thread.threadId, targetEnvironmentId: destination.environmentId,
      targetProjectId: destination.projectId, linkId: linkId, digest: digest)
  }
}

struct PersonalContinuationPlan: Codable, Equatable, Sendable {
  let sourceEnvironmentId, sourceProjectId, threadId, targetEnvironmentId, targetProjectId, linkId, digest: String

  /// Same UTF-8 JSON array as the servers. Slashes in IDs stay unescaped.
  func hash(requestId: String? = nil) throws -> String {
    var parts = [sourceEnvironmentId, sourceProjectId, threadId, targetEnvironmentId, targetProjectId, linkId, digest]
    if let requestId { parts.append(requestId) }
    let encoder = JSONEncoder()
    encoder.outputFormatting = [.withoutEscapingSlashes]
    return SHA256.hash(data: try encoder.encode(parts)).map { String(format: "%02x", $0) }.joined()
  }

  func expectedThread(requestId: String) throws -> ThreadRef {
    ThreadRef(environmentId: targetEnvironmentId, threadId: "persi-" + (try hash(requestId: requestId)))
  }

  static func validDigest(_ value: String) -> Bool {
    value.utf8.count == 64 && value.utf8.allSatisfy { (48...57).contains($0) || (97...102).contains($0) }
  }
}

public struct PersonalContinuationPreview: Decodable, Sendable {
  let plan: PersonalContinuationPlan
  public let messageCount, attachmentCount, skippedCount: Int

  func validate(_ route: PersonalContinuationRoute) throws {
    guard plan == route.plan(digest: plan.digest), PersonalContinuationPlan.validDigest(plan.digest),
          !plan.linkId.isEmpty, !plan.threadId.isEmpty, min(messageCount, attachmentCount, skippedCount) >= 0 else {
      throw changedConversation
    }
  }
}

public struct PersonalContinuationReceipt: Decodable, Sendable {
  let environmentId, threadId: String
  public let reused: Bool

  public var ref: ThreadRef { ThreadRef(environmentId: environmentId, threadId: threadId) }
}

private let changedConversation = SyncError.sendBlocked("This conversation or its linked machines changed. Check the machines again.")

/// A lost response may outlive the sheet or the app. Persist only the request UUID
/// under a hash of the exact snapshot. Never store the permit or message contents.
@MainActor final class PersonalContinuationRequests {
  private let defaults: UserDefaults

  init(defaults: UserDefaults) { self.defaults = defaults }

  func begin(_ plan: PersonalContinuationPlan) throws -> String {
    let key = "pendingPersonalContinuation." + (try plan.hash())
    if let value = defaults.string(forKey: key), UUID(uuidString: value) != nil { return value }
    let id = UUID().uuidString.lowercased()
    defaults.set(id, forKey: key)
    return id
  }

  func finish(_ plan: PersonalContinuationPlan, requestId: String) throws {
    let key = "pendingPersonalContinuation." + (try plan.hash())
    if defaults.string(forKey: key) == requestId { defaults.removeObject(forKey: key) }
  }
}

extension AppModel {
  public func personalDestinations(for target: ChatTarget) -> [ProjectMember] {
    guard let source = replyStyleProject(for: target), let row = project(source),
      row.isLinkedAide, !row.archived, row.members.contains(where: { $0.ref == source && $0.isLinked })
    else { return [] }
    return row.members.filter { $0.ref.environmentId != source.environmentId && $0.isLinked }
  }

  func personalRoute(for target: ChatTarget, to destination: ProjectRef) throws -> PersonalContinuationRoute {
    guard let source = replyStyleProject(for: target), let thread = shownThread(for: target),
      thread.environmentId == source.environmentId, let linkId = project(source)?.logicalProjectId,
      let peer = personalDestinations(for: target).first(where: { $0.ref == destination }) else {
      throw changedConversation
    }
    for ref in [source, destination] {
      guard let seat = machine(ref.environmentId) else { throw SyncError.unknownMachine }
      guard seat.status.isOnline, ref != destination || peer.machineOnline else {
        throw SyncError.machineOffline(label: seat.displayName)
      }
    }
    return PersonalContinuationRoute(target: target, source: source, thread: thread, destination: destination, linkId: linkId)
  }

  public func previewPersonalConversation(_ target: ChatTarget, to destination: ProjectRef) async throws -> PersonalContinuationPreview {
    let route = try personalRoute(for: target, to: destination)
    let preview = try await engine.previewPersonalContinuation(route)
    try preview.validate(personalRoute(for: target, to: destination))
    return preview
  }

  public func continuePersonalConversation(_ target: ChatTarget, to destination: ProjectRef,
                                           preview: PersonalContinuationPreview) async throws -> PersonalContinuationReceipt {
    let route = try personalRoute(for: target, to: destination)
    try preview.validate(route)
    let id = try personalRequests.begin(preview.plan)
    let expected = try preview.plan.expectedThread(requestId: id)
    let alreadyKnown = thread(expected) != nil
    let result = try await engine.sendPersonalContinuation(route, preview: preview, requestId: id)
    guard result.ref == expected, result.threadId != route.thread.threadId else {
      throw SyncError.sendBlocked("Could not verify the new topic. Check both machines and try again.")
    }
    try preview.validate(personalRoute(for: target, to: destination))
    try personalRequests.finish(preview.plan, requestId: id)
    return PersonalContinuationReceipt(environmentId: result.environmentId, threadId: result.threadId,
      reused: alreadyKnown || result.reused)
  }
}

extension AppEngine {
  public func previewPersonalContinuation(_ route: PersonalContinuationRoute) async throws -> PersonalContinuationPreview {
    throw SyncError.sendBlocked("Update Persi on both machines to continue this conversation.")
  }

  public func sendPersonalContinuation(_ route: PersonalContinuationRoute, preview: PersonalContinuationPreview, requestId: String) async throws -> PersonalContinuationReceipt {
    throw SyncError.sendBlocked("Update Persi on both machines to continue this conversation.")
  }
}

extension LiveEngine {
  /// The merged row can contain cached seats. Require two live, reciprocal
  /// memberships here. Both servers separately authorize the owner's session.
  private func validatePersonalRoute(_ route: PersonalContinuationRoute) throws {
    guard route.source.environmentId != route.destination.environmentId,
          route.thread == shownThread(for: route.target) else { throw changedConversation }
    for ref in [route.source, route.destination] {
      guard let entry = machines[ref.environmentId] else { throw SyncError.unknownMachine }
      guard entry.isOnline else { throw SyncError.machineOffline(label: entry.label) }
      guard entry.canOperate else { throw SyncError.sendBlocked("Connect as the owner on both machines and try again.") }
      guard let seat = entry.project(ref.projectId), seat.isPersonal, seat.deletedAt == nil,
        seat.workspaceSettings?.archived == false, let link = seat.workspaceSettings?.logicalProject,
        link.id == route.linkId else { throw changedConversation }
      for member in [route.source, route.destination] {
        let named = link.members.filter { $0.environmentId == member.environmentId }
        guard named.count == 1, named.first?.projectId == member.projectId else { throw changedConversation }
      }
      if ref == route.source {
        let shell = entry.thread(route.thread.threadId)
        switch route.target {
        case .thread:
          guard shell?.projectId == seat.id else { throw changedConversation }
        case .aide, .project:
          guard seat.coordinatorThreadId == route.thread.threadId else { throw changedConversation }
        }
        guard shell?.deletedAt == nil, shell?.archivedAt == nil else { throw changedConversation }
        if shell?.activeRunId != nil { throw SyncError.sendBlocked("Wait for the current reply to finish and try again.") }
      }
    }
  }

  public func previewPersonalContinuation(_ route: PersonalContinuationRoute) async throws -> PersonalContinuationPreview {
    do {
      try validatePersonalRoute(route)
      let socket = try await awaitSocket(route.source.environmentId)
      let preview = try await Self.decode(PersonalContinuationPreview.self, from: socket.call(
        tag: "personalLink.previewContinuation",
        payload: .object(["threadId": .string(route.thread.threadId), "targetEnvironmentId": .string(route.destination.environmentId)])))
      try preview.validate(route)
      return preview
    } catch { throw SyncError.wrap(error) }
  }

  public func sendPersonalContinuation(_ route: PersonalContinuationRoute, preview: PersonalContinuationPreview, requestId: String) async throws -> PersonalContinuationReceipt {
    struct Permission: Decodable, Sendable { let permit: String }
    do {
      try preview.validate(route)
      try validatePersonalRoute(route)
      let destination = try await awaitSocket(route.destination.environmentId)
      let plan = try JSONValue.from(preview.plan)
      let approval = try await Self.decode(Permission.self, from: destination.call(
        tag: "personalLink.prepareContinuation", payload: .object(["plan": plan, "requestId": .string(requestId)])))
      guard PersonalContinuationPlan.validDigest(approval.permit) else { throw SyncError.unreadableAnswer }
      let source = try await awaitSocket(route.source.environmentId)
      try validatePersonalRoute(route)
      try Task.checkCancellation()
      let result: PersonalContinuationReceipt
      do {
        result = try await Self.decode(PersonalContinuationReceipt.self, from: source.call(tag: "personalLink.sendContinuation",
          payload: .object(["plan": plan, "requestId": .string(requestId), "permit": .string(approval.permit)])))
      } catch let error as ServerError where error.kind == .other(tag: "PersonalLinkError") && error.raw["code"] == .string("not_found") {
        // Only a definitive send receipt for a removed topic retires a failed
        // attempt. Preview/prepare errors and uncertain sends retain its ID.
        try model?.personalRequests.finish(preview.plan, requestId: requestId)
        throw error
      }
      guard try result.ref == preview.plan.expectedThread(requestId: requestId) else { throw SyncError.unreadableAnswer }
      return result
    } catch { throw SyncError.wrap(error) }
  }
}

/// Drafts stay on the phone until Send. A new ID prevents a copied photo from
/// referring to a previous upload when the owner eventually sends the draft.
public struct PersonalConversationDraft: Equatable, Sendable {
  public let text: String
  public let photos: [OutgoingImage]
  public var isEmpty: Bool { text.isEmpty && photos.isEmpty }

  public init(text: String, photos: [OutgoingImage], preparingPhotos: Bool) throws {
    guard !preparingPhotos else { throw SyncError.sendBlocked("Wait for your photos to finish preparing, then try again.") }
    guard !PersonalDraftReferences.containsLocalReference(text) else {
      throw SyncError.sendBlocked("Your draft points to a local file. Remove the path or attach the photo, then try again.")
    }
    guard photos.allSatisfy({ !$0.data.isEmpty && $0.data.count <= PhotoAttachmentEncoder.maximumBytes }),
      photos.reduce(0, { $0 + $1.data.count }) <= PhotoAttachmentEncoder.maximumTotalBytes else {
      throw SyncError.sendBlocked("A draft photo is missing or too large. Remove it or choose a smaller photo and try again.")
    }
    self.text = text
    self.photos = photos
  }

  public func copyIfUnchanged(current: Self, destination: Self) throws -> Self {
    guard current == self, destination.isEmpty else {
      throw SyncError.sendBlocked("The new topic is ready. A draft changed, so both drafts stayed where they were.")
    }
    return try Self(text: text, photos: photos.map {
      OutgoingImage(id: UUID().uuidString, name: $0.name, data: $0.data, preview: $0.preview)
    }, preparingPhotos: false)
  }
}

/// Check both the written destinations and the text produced by Markdown.
/// Formatting can expose a path, while a link can hide one behind a label.
/// Only inspect the text. Do not open a URL or read a file during confirmation.
private enum PersonalDraftReferences {
  private static let localPath = #"(?i)(?:^|[\s(\[{"'`<>=:«“‘*_~|@])(?:[a-z]:[\\/]|\\\\|(?:~|\.{1,2})[\\/]|[\\/](?![\\/])[^\s`/\\<>]*(?:[\\/]|\.[\w-])|[\p{L}\p{M}\p{N}._%+-]+[\\/][^\s(\["'`<>=:«“‘*|@]*\.[a-z])"#
  private static let localScheme = #"(?i)\b(?:file|filesystem|blob|sandbox|attachments?|assets?|media-file|(?:studio|swc|persi|specwithcode|local|app)(?:-[\w-]+)?):(?=\S)"#
  private static let loopback = #"(?i)(?:^|[\s(<"'`])(?:https?:)?//(?:localhost|127(?:\.\d+){3}|0\.0\.0\.0|\[::1\])(?=[:/?#\s)]|$)"#
  private static let remote = #"(?i)(?:https?://|(?<![:/])//[\w-]+\.[\w-]+|(?:^|\s)(?:[\w-]+\.)+(?:com|org|net|io|dev|ai|app|co|sh|so|gg|me|xyz|tech|cloud|site|page|run|ly)/)[^\s<>"'`()]*"#
  private static let fileNameInCode = #"(?im)^\s*(?:/README\b|(?:GNUmakefile|Makefile|Dockerfile|README|LICENSE|NOTICE|CHANGELOG|CODEOWNERS)\b|[^\s/\\]+\.(?:mdx?|txt|pdf|html?|csv|log|png|jpe?g|gif|webp|svg|ico|mp4|mov|webm|mp3|wav|m4a|zip|docx|xlsx|pptx)(?:$|[:#?\s]))"#
  // Also guard HTML attributes and reference definitions that a parser can
  // leave untouched, including links whose target starts on the next line.
  private static let unsafeTarget = #"(?i)(?:\]\s*+\(\s*+<?+|\]:\s*+<?+|(?:^|[\s/"'])(?:href|(?:data-local-)?src|poster|datalocalsrc|xlink:href)\s*+=\s*+["']?+)(?!(?:https?://[^\s/\\<>]|//[\w-]+\.[\w-]+|mailto:|tel:|#))|(?:^|[\s/])srcset\s*=|:codex-(?:file-citation|artifact-template)\b"#

  private static func containsPath(_ text: String) -> Bool {
    if text.range(of: loopback, options: .regularExpression) != nil { return true }
    // A path or an encoded query inside an external URL stays remote.
    let prose = text.replacingOccurrences(of: remote, with: " ", options: .regularExpression)
    return prose.range(of: localPath, options: .regularExpression) != nil ||
      prose.range(of: localScheme, options: .regularExpression) != nil
  }

  private static func external(_ url: URL) -> Bool {
    switch url.scheme?.lowercased() {
    case "https", "http": return url.host?.isEmpty == false
    case "mailto", "tel": return true
    case nil: return url.absoluteString.hasPrefix("#") || url.host?.contains(".") == true
    default: return false
    }
  }

  private static func codeHasPath(_ text: String) -> Bool {
    if text.range(of: fileNameInCode, options: .regularExpression) != nil { return true }
    // The desktop file resolver reads a leading backslash as a root and
    // strips search and fragment suffixes before considering the file name.
    let candidate = text.trimmingCharacters(in: .whitespacesAndNewlines)
    guard candidate.range(of: remote, options: [.anchored, .regularExpression]) == nil else { return false }
    let path = candidate.prefix { $0 != "#" && $0 != "?" }
      .replacingOccurrences(of: "\\", with: "/")
    guard path.contains("/"), let name = path.split(separator: "/").last else { return false }
    if path.hasSuffix("/") || (path.hasPrefix("/") && path.dropFirst().contains("/")) { return true }
    return String(name).range(of: fileNameInCode, options: .regularExpression) != nil ||
      name.range(of: #"(?:\.[\w-]+|:\d+(?::\d+)?)$"#, options: .regularExpression) != nil
  }

  private static func markdownHasLocalTarget(_ text: String) -> Bool {
    guard text.range(of: unsafeTarget, options: .regularExpression) == nil,
          let parsed = try? AttributedString(markdown: text) else { return true }
    if containsPath(String(parsed.characters)) { return true }
    for run in parsed.runs {
      if let url = run.link, !external(url) { return true }
      if let url = run.imageURL, !external(url) { return true }
      let code = run.inlinePresentationIntent?.contains(.code) == true ||
        run.presentationIntent?.components.contains { component in
          if case .codeBlock = component.kind { return true }
          return false
        } == true
      if code, codeHasPath(String(parsed[run.range].characters)) {
        return true
      }
    }
    return false
  }

  private static func decoded(_ text: String) -> String {
    // Decode ASCII syntax independently, even next to a stray percent sign.
    // CommonMark handles named entities in ordinary prose, but not in code.
    // Keep encoded spaces in remote paths, queries and fragments out of the
    // next pass. Leave the authority intact so encoded loopback hosts fail.
    let protected = text.replacingOccurrences(
      of: #"(?i)((?:https?:)?//[\w.%:\[\]-]+[/?#])[^\s<>"'`()]*"#, with: "$1", options: .regularExpression)
    let syntax = protected.replacing(#/%([0-7][0-9a-fA-F])/#) { match in
      String(Unicode.Scalar(UInt8(match.1, radix: 16)!))
    }.replacing(#/&#(x[\da-fA-F]{1,6}|\d{1,7});/#.ignoresCase()) { match in
      let digits = match.1
      let hex = digits.first?.lowercased() == "x"
      guard let value = UInt32(hex ? digits.dropFirst() : digits, radix: hex ? 16 : 10),
            let scalar = Unicode.Scalar(value) else { return String(match.0) }
      return String(scalar)
    }
    let entities = ["sol": "/", "bsol": "\\", "colon": ":", "period": ".", "percnt": "%", "amp": "&"]
    return syntax.replacing(#/&([a-z]{2,8});/#.ignoresCase()) { match in
      entities[match.1.lowercased()] ?? String(match.0)
    }.replacingOccurrences(of: #"\\([/.:])"#, with: "$1", options: .regularExpression)
      .replacingOccurrences(of: #"[\x{200B}\x{2060}\x{FEFF}\x{00AD}]"#, with: "", options: .regularExpression)
  }

  static func containsLocalReference(_ text: String) -> Bool {
    guard !text.isEmpty else { return false }
    var candidate = text
    for _ in 0..<4 {
      if containsPath(candidate) || markdownHasLocalTarget(candidate) { return true }
      let next = decoded(candidate)
      if next == candidate { return false }
      candidate = next
    }
    return true
  }
}
