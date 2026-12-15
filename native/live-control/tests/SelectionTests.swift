import Foundation
import Darwin

@main
struct SelectionTests {
  static let id = "ABCDEF123456"
  static let match = LiveTarget(id: id, name: "Zoom In", role: "AXButton", frame: .zero, canPress: true)
  static let text = "Make this easier to read"

  @MainActor static func main() async throws {
    let privateLabel = LiveTarget(id: "BBBBBBBBBBBB", name: "User document", role: "AXButton",
                                  frame: .zero, canPress: false)
    let choices = [match, privateLabel]
    let preview = LiveQuestion.preview(text, choices: choices)
    precondition(preview.contains(text) && preview.contains(id) && !preview.contains("PICK"))
    precondition(LiveQuestion(engine: .typesafe, text: text, choices: choices,
                              preview: LiveResolver.question(text, targets: choices)) == nil)
    let question = LiveQuestion(engine: .typesafe, text: text, choices: choices, preview: preview)!
    precondition(!preview.contains(privateLabel.name) && question.controls.count == 1)
    precondition(LiveQuestion(engine: .typesafe, text: text + " modified", choices: choices, preview: preview) == nil)
    precondition(LiveQuestion(engine: .manual, text: text, choices: choices, preview: preview) == nil)
    precondition(LiveQuestion(engine: .openai, text: text, choices: [privateLabel], preview: preview) == nil)
    var cycle = LiveCycle()
    cycle.begin(.preview, now: 0, choices: choices)
    precondition(cycle.sendOnce(now: 120) == nil)
    cycle.begin(.preview, now: 0, choices: choices)
    precondition(cycle.sendOnce(now: 119) == choices)
    let token = cycle.revision
    precondition(cycle.phase == .searching && !cycle.current(token, now: 120))
    precondition(cycle.consumePress(now: 119) == nil)
    precondition(cycle.sendOnce(now: 119) == nil)

    if CommandLine.arguments.contains("--inherited") {
      let pipe = LiveSelection()
      precondition(pipe.available)
      let result: String? = await withCheckedContinuation { c in
        pipe.ask(question) { c.resume(returning: $0) }
      }
      precondition(result == id)
      print("Verified returned ID \(result!) from \(question.controls.count) offered control. No action.")
      return
    }

    var fds: [Int32] = [-1, -1]
    precondition(socketpair(AF_UNIX, SOCK_STREAM, 0, &fds) == 0)
    let pipe = LiveSelection(descriptor: fds[0])
    precondition(pipe.available)
    let peer = FileHandle(fileDescriptor: fds[1], closeOnDealloc: true)
    pipe.ask(question) { _ in fatalError("Cancelled reply was delivered") }
    pipe.cancel()
    let first = String(decoding: peer.availableData, as: UTF8.self)
    precondition(first.contains(#""cancel":1"#) && first.contains(#""engine":"typesafe""#))
    precondition(!first.contains("privateLabel") && !first.contains(privateLabel.name))
    let answer: String? = try await withCheckedThrowingContinuation { continuation in
      pipe.ask(question) { continuation.resume(returning: $0) }
      let reply = "{\"n\":1,\"id\":\"\(id)\"}\n{\"n\":2,\"id\":\"BBBBBBBBBBBB\"}\n"
      do { try peer.write(contentsOf: Data(reply.utf8)) } catch { continuation.resume(throwing: error) }
    }
    precondition(answer == nil)
    let fresh: String? = await withCheckedContinuation { continuation in
      pipe.ask(question) { continuation.resume(returning: $0) }
      let reply = "{\"n\":3,\"id\":\"\(id)\"}\n"
      try! peer.write(contentsOf: Data(reply.utf8))
    }
    precondition(fresh == id)
    let broken: String? = await withCheckedContinuation { continuation in
      pipe.ask(question) { continuation.resume(returning: $0) }
      try! peer.write(contentsOf: Data(repeating: 97, count: 200))
    }
    precondition(broken == nil && !pipe.available)
    print("Native socket passed. Consent expiry, changed review, cancellation, stale and foreign IDs, valid selection and oversized reply.")
  }
}
