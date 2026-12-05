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
  static let outOfReach = "Your iPhone is out of reach. Bring it near and open SpecWithCode."
  static let noAnswer = "Your iPhone did not answer. Open SpecWithCode on it and try again."
  static let unconfirmed = "Your iPhone did not confirm. Say it again: it will not run twice."
  static let noListening = "This iPhone cannot recognize speech for the watch."
  static let allowSpeech = "Allow Speech Recognition for SpecWithCode on your iPhone, then try again."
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
    WCSession.default.delegate = self
    WCSession.default.activate()
  }

  func send(_ command: WatchCommand) async -> WatchReply {
    let session = WCSession.default
    guard session.activationState == .activated, session.isReachable else { return .refused(PhoneLinkCopy.outOfReach) }
    return await Self.exchange(WatchCoding.encode(command), over: session)
  }

  /// WatchConnectivity calls these handlers on its own queue, so they must
  /// not inherit the main actor.
  private nonisolated static func exchange(_ data: Data, over session: WCSession) async -> WatchReply {
    await withCheckedContinuation { continuation in
      session.sendMessageData(data) { answer in
        continuation.resume(returning: WatchCoding.decode(WatchReply.self, from: answer) ?? .refused(PhoneLinkCopy.noAnswer))
      } errorHandler: { _ in
        continuation.resume(returning: .refused(PhoneLinkCopy.noAnswer))
      }
    }
  }

  private func reachabilityChanged(_ reachable: Bool) {
    isReachable = reachable
    onReachability?(reachable)
  }

  private func received(_ data: Data) {
    guard let push = WatchCoding.decode(WatchPush.self, from: data) else { return }
    onPush?(push)
  }

  nonisolated func session(_ session: WCSession, activationDidCompleteWith activationState: WCSessionActivationState, error: (any Error)?) {
    let reachable = session.isReachable
    let context = session.receivedApplicationContext[WatchCoding.contextKey] as? Data
    Task { @MainActor in
      if let context { self.received(context) }
      self.reachabilityChanged(reachable)
    }
  }

  nonisolated func sessionReachabilityDidChange(_ session: WCSession) {
    let reachable = session.isReachable
    Task { @MainActor in self.reachabilityChanged(reachable) }
  }

  nonisolated func session(_ session: WCSession, didReceiveApplicationContext applicationContext: [String: Any]) {
    guard let data = applicationContext[WatchCoding.contextKey] as? Data else { return }
    Task { @MainActor in self.received(data) }
  }

  nonisolated func session(_ session: WCSession, didReceiveMessageData messageData: Data) {
    Task { @MainActor in self.received(messageData) }
  }
}
