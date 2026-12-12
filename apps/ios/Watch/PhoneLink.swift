import Foundation
import SWCWatchCore
import WatchConnectivity

/// How the watch reaches the iPhone app.
@MainActor
protocol PhoneLinking: AnyObject {
  var onPush: ((WatchPush) -> Void)? { get set }
  var onReachability: ((Bool) -> Void)? { get set }
  var isReachable: Bool { get }
  func start()
  func send(_ command: WatchCommand) async -> WatchReply
}

enum PhoneLinkCopy {
  static let looking = "Looking for iPhone…"
  static let outOfReach = "Your iPhone is out of reach. Bring it near and open Persi."
  static let noAnswer = "Your iPhone did not answer. Open Persi on it and try again."
  static let unconfirmed = "Your iPhone did not confirm. Say it again: it will not run twice."
  static let noListening = "This iPhone cannot recognize speech for the watch."
  static let allowSpeech = "Allow Speech Recognition for Persi on your iPhone, then try again."
  /// What an iPhone still on a SpecWithCode-named build sends for the same refusal.
  static let allowSpeechBeforePersi = "Allow Speech Recognition for SpecWithCode on your iPhone, then try again."
  static let offline = "That computer is offline. It will pick this up when it is back."
  static let noReplySeen = "No reply yet. Check the chat on your iPhone."
  static let stillWorking = "Still no reply. The watch stopped looking: check the chat on your iPhone."
}

/// WatchConnectivity. Commands need the iPhone in reach; the lists also arrive
/// through the application context, so Home has them when the app opens.
final class LivePhoneLink: NSObject, PhoneLinking, WCSessionDelegate {
  var onPush: ((WatchPush) -> Void)?
  var onReachability: ((Bool) -> Void)?
  private(set) var isReachable = false

  func start() {
    guard WCSession.isSupported() else { return }
    let session = WCSession.default
    session.delegate = self
    if session.activationState == .notActivated { session.activate() }
    updateReachability()
  }

  func send(_ command: WatchCommand) async -> WatchReply {
    let session = WCSession.default
    guard await Self.awaitActivation(session) else {
      return .refused("The watch is waiting for its iPhone session to start.")
    }
    updateReachability()
    // Ask WatchConnectivity to deliver once. A sampled reachability flag is
    // not a delivery result, and a Watch message can wake the iPhone app.
    let data = WatchCoding.encode(command)
    if case .transcribe = command {
      return await WatchRecognition.reply { finish in Self.sendData(data, finish: finish) }
    }
    return await Self.exchange(data)
  }

  nonisolated static func awaitActivation(_ session: WCSession) async -> Bool {
    let deadline = ContinuousClock.now + .seconds(4)
    while session.activationState != .activated && ContinuousClock.now < deadline {
      do { try await Task.sleep(for: .milliseconds(100)) }
      catch { return false }
    }
    return session.activationState == .activated
  }

  /// WatchConnectivity calls these handlers on its own queue, so they must
  /// not inherit the main actor.
  private nonisolated static func exchange(_ data: Data) async -> WatchReply {
    await withCheckedContinuation { continuation in
      sendData(data) { continuation.resume(returning: $0) }
    }
  }

  private nonisolated static func sendData(_ data: Data, finish: @escaping @Sendable (WatchReply) -> Void) {
    WCSession.default.sendMessageData(data) { answer in
      finish(WatchCoding.decode(WatchReply.self, from: answer) ?? .refused(PhoneLinkCopy.noAnswer))
    } errorHandler: { error in
      let failure = error as NSError
      let message = failure.domain == WCErrorDomain && failure.code == WCError.Code.notReachable.rawValue
        ? PhoneLinkCopy.outOfReach : failure.localizedDescription
      var refusal = WatchReply.refused(message)
      // A missing reply cannot establish whether the phone received a send.
      refusal.unsure = true
      finish(refusal)
    }
  }

  private func updateReachability() {
    let session = WCSession.default
    let reachable = session.activationState == .activated && session.isReachable
    guard reachable != isReachable else { return }
    isReachable = reachable
    onReachability?(reachable)
  }

  private func received(_ data: Data) {
    guard let push = WatchCoding.decode(WatchPush.self, from: data) else { return }
    onPush?(push)
  }

  nonisolated func session(_ session: WCSession, activationDidCompleteWith activationState: WCSessionActivationState, error: (any Error)?) {
    let context = session.receivedApplicationContext[WatchCoding.contextKey] as? Data
    Task { @MainActor in
      if let context { self.received(context) }
      self.updateReachability()
    }
  }

  nonisolated func session(_ session: WCSession, didFinish fileTransfer: WCSessionFileTransfer, error: (any Error)?) {
    guard fileTransfer.file.metadata?["persiMemo"] as? Bool == true else { return }
    try? FileManager.default.removeItem(at: fileTransfer.file.fileURL)
  }

  nonisolated func sessionReachabilityDidChange(_ session: WCSession) {
    Task { @MainActor in self.updateReachability() }
  }

  nonisolated func session(_ session: WCSession, didReceiveApplicationContext applicationContext: [String: Any]) {
    guard let data = applicationContext[WatchCoding.contextKey] as? Data else { return }
    Task { @MainActor in self.received(data) }
  }

  nonisolated func session(_ session: WCSession, didReceiveMessageData messageData: Data) {
    Task { @MainActor in self.received(messageData) }
  }
}
