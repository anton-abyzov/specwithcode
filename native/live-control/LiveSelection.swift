import Foundation
import Darwin

/// The helper cannot name an endpoint, pass a key, or receive instructions.
enum LiveEngine: String, CaseIterable {
  case manual, typesafe, openrouter, openai, ollama

  var title: String {
    switch self {
    case .manual: return "Copy for any model"
    case .typesafe: return "Jev · TypeSafe"
    case .openrouter: return "Jev · OpenRouter"
    case .openai: return "OpenAI Decisions"
    case .ollama: return "Ollama · port 11434"
    }
  }

  var notice: String {
    switch self {
    case .manual: return "Copy the question here, then bring back one reply."
    case .ollama: return "Send once to your model on this Mac. Check its privacy settings."
    default: return "One paid API request. Your provider’s rates and privacy terms apply."
    }
  }
}

/// Only the request and the canonical entries displayed in the question are eligible.
/// The controller retains AX identities and discards them if the original revision expires.
struct LiveQuestion: Encodable {
  let engine: String
  let request: String
  let controls: [[String:String]]

  static func preview(_ text: String, choices: [LiveTarget]) -> String {
    guard let content = LiveResolver.reviewed(text, targets: choices) else { return "" }
    let lines = content.controls.compactMap { control -> String? in
      guard let name = control["name"], let id = control["id"] else { return nil }
      return "\(id)    \(name)"
    }
    return "Request\n\(content.request)\n\nTemporary ID    Control\n" + lines.joined(separator: "\n")
  }

  init?(engine: LiveEngine, text: String, choices: [LiveTarget], preview: String) {
    let displayed = Self.preview(text, choices: choices)
    guard engine != .manual, !displayed.isEmpty, displayed.utf8.elementsEqual(preview.utf8),
          let content = LiveResolver.reviewed(text, targets: choices) else { return nil }
    self.engine = engine.rawValue
    self.request = content.request
    self.controls = content.controls
  }
}

/// One local, inherited socket. stdin stays dedicated to parent death even during a slow call.
/// No notification, named socket, remote session, filesystem or clipboard is used here.
@MainActor
final class LiveSelection {
  private struct Request: Encodable { let n: Int; let question: LiveQuestion }
  private struct Reply: Decodable { let n: Int; let id: String? }
  private var descriptor: Int32
  private var source: DispatchSourceRead?
  private var received = Data()
  private var serial = 0
  private var pending: ((String?) -> Void)?
  private var timer: DispatchWorkItem?
  var available: Bool { descriptor >= 0 }

  init(descriptor: Int32 = ProcessInfo.processInfo.environment["PERSI_SELECTION_PIPE"] == "3" ? 3 : -1) {
    self.descriptor = descriptor
    var yes: Int32 = 1
    guard descriptor >= 0,
          setsockopt(descriptor, SOL_SOCKET, SO_NOSIGPIPE, &yes, socklen_t(MemoryLayout.size(ofValue: yes))) == 0
    else { self.descriptor = -1; return }
    let source = DispatchSource.makeReadSource(fileDescriptor: descriptor, queue: .main)
    self.source = source
    source.setEventHandler { [weak self] in self?.receive() }
    source.setCancelHandler { Darwin.close(descriptor) }
    source.resume()
  }

  private func write<Value: Encodable>(_ message: Value) -> Bool {
    guard available, var body = try? JSONEncoder().encode(message), body.count < 8192 else { return false }
    body.append(10)
    let count = body.count
    return body.withUnsafeBytes { bytes in
      Darwin.send(descriptor, bytes.baseAddress, count, MSG_DONTWAIT) == count
    }
  }

  func ask(_ question: LiveQuestion, completion: @escaping (String?) -> Void) {
    guard available, pending == nil else { completion(nil); return }
    serial += 1
    let n = serial
    pending = { id in
      guard let id, question.controls.contains(where: { $0["id"] == id }) else { completion(nil); return }
      completion(id)
    }
    guard write(Request(n: n, question: question)) else { disconnect(); return }
    let timeout = DispatchWorkItem { [weak self] in
      guard let self, self.serial == n, let callback = self.pending else { return }
      self.cancel()
      callback(nil)
    }
    timer = timeout
    DispatchQueue.main.asyncAfter(deadline: .now() + 3.2, execute: timeout)
  }

  func cancel() {
    guard pending != nil else { return }
    pending = nil
    timer?.cancel()
    timer = nil
    if !write(["cancel": serial]) { disconnect() }
  }

  private func disconnect() {
    descriptor = -1
    source?.cancel()
    source = nil
    received.removeAll()
    finish(nil)
  }

  private func finish(_ id: String?) {
    let callback = pending
    pending = nil
    timer?.cancel()
    timer = nil
    callback?(id)
  }

  private func receive() {
    guard available else { return }
    var bytes = [UInt8](repeating: 0, count: 512)
    let count = Darwin.recv(descriptor, &bytes, bytes.count, MSG_DONTWAIT)
    if count < 0 && (errno == EAGAIN || errno == EINTR) { return }
    guard count > 0 else { disconnect(); return }
    for byte in bytes.prefix(count) {
      guard received.count < 128 else { disconnect(); return }
      if byte != 10 { received.append(byte); continue }
      guard let reply = try? JSONDecoder().decode(Reply.self, from: received) else {
        disconnect()
        return
      }
      received.removeAll(keepingCapacity: true)
      if reply.n == serial { finish(reply.id) }
    }
  }
}
