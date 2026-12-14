// Compiled only into the build that carries the watch app (project-watch.yml).
#if SWC_WATCH
import Foundation
import OSLog
import SWCFeatures
import SWCSync
import SWCVoice
import SWCWatchCore
import UIKit
import WatchConnectivity

/// The iPhone end of the Apple Watch app (1613): hands watch commands to
/// `WatchBridge` and sends its changes back. Inert when no watch is paired.
@MainActor
final class WatchLink: NSObject {
  static let shared = WatchLink()

  private var deferredRefresh = false
  private var lastContext: WatchSnapshot?
  private var contextTime: ContinuousClock.Instant?
  private var queuedContext: Task<Void, Never>?
  private var snapshotRevision = 0
  private var live: WatchLiveBridge?
  /// Persi's chat while this iPhone is locked, over the voice-only login (1702 AC-07).
  private var locked: LockedWatchPersi?
  private var bridge: WatchBridge?
  private var engine: (any AppEngine)?
  private var backgroundTask: UIBackgroundTaskIdentifier = .invalid
  private let windDown = WatchDeadline()
  private var lockWatch: [any NSObjectProtocol] = []
  /// How long the engine stays up for the watch after its last command
  /// while the app is in the background.
  private static let backgroundWindow: Duration = .seconds(25)

  func start(model: AppModel) {
    guard WCSession.isSupported(), bridge == nil else { return }
    let bridge = WatchBridge(model: model)
    bridge.onPush = { [weak self] in self?.push($0) }
    bridge.transcriber = { audio, language, hints in await WatchTranscriber.transcribe(audio, language: language, hints: hints) }
    // Persi's live voice (1705): the iPhone keeps the choice; the watch shows and changes it.
    bridge.voices = { VoiceSettings.shared.watchVoices }
    bridge.chooseVoice = { VoiceSettings.shared.liveVoiceId = $0 }
    bridge.refreshVoices = { [weak model] in
      // The voice list comes over the full session, so never while locked:
      // the watch keeps the last list and the chosen voice (1702 T-08).
      guard !VoiceTalk.shared.isLocked() else { return }
      // The voice machine (1719), as the settings card reads it: Persi's own
      // may run an older app that answers no or fails (1795 AC-02).
      guard let model, let rpc = VoiceTalk.machineRoute(model) else { return }
      await VoiceSettings.shared.refresh(from: RpcVoiceStatusSource(rpc: rpc))
    }
    bridge.synthesizeReply = { [weak model] environment, words in
      guard let engine = model?.engine as? LiveEngine, !VoiceTalk.shared.isLocked() else { return nil }
      return try await ComputerVoiceSpeaker.audio(for: words, rpc: engine.voiceRpc(environment),
                                                   unlocked: { !VoiceTalk.shared.isLocked() })
    }
    self.live = WatchLiveBridge(model: model)
    live?.onIdle = { [weak self] in
      guard let self, self.deferredRefresh else { return }
      self.deferredRefresh = false
      self.sendEverything()
    }
    // Locking: the watch's engine holds go before the full session's
    // logins become unreadable, and are not taken again until unlocked (1795 AC-04).
    lockWatch = [
      NotificationCenter.default.addObserver(forName: UIApplication.didEnterBackgroundNotification, object: nil, queue: .main) { [weak self] _ in
        MainActor.assumeIsolated {
          self?.flushContext()
          guard let self, self.live?.isActive == true else { return }
          self.keepEngineUpInBackground()
          if self.backgroundTask == .invalid { self.live?.suspend() }
        }
      },
      NotificationCenter.default.addObserver(forName: UIApplication.didBecomeActiveNotification, object: nil, queue: .main) { [weak self] _ in
        MainActor.assumeIsolated { self?.endBackgroundWindow() }
      },
      NotificationCenter.default.addObserver(forName: UIApplication.protectedDataWillBecomeUnavailableNotification, object: nil, queue: .main) { _ in
        MainActor.assumeIsolated { EngineHolds.shared.protectedData(going: true) }
      },
      NotificationCenter.default.addObserver(forName: UIApplication.protectedDataDidBecomeAvailableNotification, object: nil, queue: .main) { _ in
        MainActor.assumeIsolated { EngineHolds.shared.protectedData(going: false) }
      },
    ]
    let talk = VoiceTalk.shared
    let locked = LockedWatchPersi(
      isLocked: { talk.isLocked() },
      enabled: { talk.settings.worksWhenLocked },
      route: { await talk.lockedRouteWhenReady(model) },
      released: { talk.lockedEnded(model, $0) }
    )
    locked.onPush = { [weak self] in self?.push($0) }
    self.locked = locked
    self.bridge = bridge
    engine = model.engine
    WCSession.default.delegate = self
    WCSession.default.activate()
  }

  private func push(_ push: WatchPush) {
    let session = WCSession.default
    guard session.activationState == .activated, session.isPaired, session.isWatchAppInstalled else { return }
    if live?.isActive == true {
      switch push {
      case .snapshot, .conversation: deferredRefresh = true; return
      case .closed: break
      }
    }
    if case let .snapshot(value) = push {
      snapshotRevision += 1
      let revision = snapshotRevision
      if session.isReachable {
        queuedContext?.cancel()
        queuedContext = nil
        session.sendMessageData(WatchCoding.encode(push), replyHandler: nil) { [weak self] _ in
          Task { @MainActor in
            guard let self, self.snapshotRevision == revision else { return }
            self.storeContext(value)
          }
        }
      } else {
        storeContext(value)
      }
    } else if session.isReachable {
      session.sendMessageData(WatchCoding.encode(push), replyHandler: nil, errorHandler: nil)
    }
  }

  /// Keep the latest lists for a sleeping Watch. Urgent changes bypass
  /// the throttle. A delayed flush reads fresh state instead of stale data.
  private func flushContext() {
    guard queuedContext != nil, let bridge else { return }
    queuedContext?.cancel()
    queuedContext = nil
    storeContext(bridge.snapshot(), immediate: true)
  }

  private func storeContext(_ value: WatchSnapshot, immediate: Bool = false) {
    let session = WCSession.default
    guard session.activationState == .activated, session.isPaired, session.isWatchAppInstalled else { return }
    if lastContext == value {
      queuedContext?.cancel()
      queuedContext = nil
      return
    }
    if !immediate, let old = lastContext, let time = contextTime,
       old.needsYou.map(\.target) == value.needsYou.map(\.target),
       old.machinesOnline == value.machinesOnline, old.machinesTotal == value.machinesTotal,
       old.signedOut == value.signedOut, old.isLoading == value.isLoading,
       ContinuousClock.now < time + .seconds(30) {
      guard queuedContext == nil else { return }
      queuedContext = Task { [weak self] in
        do { try await Task.sleep(until: time + .seconds(30), clock: .continuous) } catch { return }
        guard !Task.isCancelled, let self, let bridge = self.bridge else { return }
        self.queuedContext = nil
        self.push(.snapshot(bridge.snapshot()))
      }
      return
    }
    queuedContext?.cancel()
    queuedContext = nil
    do {
      try session.updateApplicationContext([WatchCoding.contextKey: WatchCoding.encode(WatchPush.snapshot(value))])
      lastContext = value
      contextTime = .now
    } catch { contextTime = nil }
  }

  private func answer(_ data: Data) async -> Data {
    guard let bridge else { return WatchCoding.encode(WatchReply.refused("Open Persi on your iPhone.")) }
    if data.starts(with: Data("bplist".utf8)),
       let packet = try? PropertyListDecoder().decode(WatchReplyAudioRequest.self, from: data) {
      guard !VoiceTalk.shared.isLocked() else { return Data() }
      keepEngineUpInBackground()
      return await bridge.replyAudio(packet, unlocked: { !VoiceTalk.shared.isLocked() })
    }
    if WatchSoundPacket.valid(data) { return data }
    if let live, let (packet, number) = try? WatchLiveWire.read(data) {
      // The Watch acknowledges a pause with End. Never open a new window for it.
      switch packet {
      case .end: break
      case .start, .exchange: keepEngineUpInBackground()
      }
      let app = UIApplication.shared
      let canRun = app.applicationState != .background || (backgroundTask != .invalid && app.backgroundTimeRemaining > 1)
      let answer = await live.handle(packet, canRun: canRun, number: number)
      return (try? WatchLiveWire.reply(answer, number: number)) ?? Data()
    }
    guard let command = WatchCoding.decode(WatchCommand.self, from: data) else {
      return WatchCoding.encode(WatchReply.refused("Update Persi on your iPhone."))
    }
    keepEngineUpInBackground()
    // Locked in a pocket: Persi answers over the voice-only login; the rest waits for an unlock.
    if let locked, let reply = await locked.handle(command) { return WatchCoding.encode(reply) }
    return WatchCoding.encode(await bridge.handle(command))
  }

  /// A watch message wakes the app in the background, where the engine has
  /// closed its machine connections. Open them for a short window, then put
  /// the engine back as the scene left it.
  private func keepEngineUpInBackground() {
    guard UIApplication.shared.applicationState == .background else { return }
    if backgroundTask == .invalid {
      // iOS takes the time back when it ends: a live session says so to the
      // watch, which can start again; the time is never extended (1702 T-08).
      backgroundTask = UIApplication.shared.beginBackgroundTask(withName: "watch") { [weak self] in
        MainActor.assumeIsolated {
          // Never extend a grant or use phone audio to keep a Watch call alive.
          if UIApplication.shared.applicationState == .background { self?.live?.suspend() }
          self?.endBackgroundWindow()
        }
      }
      // No background time granted: leave the engine as the scene left it.
      guard backgroundTask != .invalid else { return }
      // Locked or locking, the full session's logins are unreadable: its
      // machines stay parked; locked requests open only the voice-only connection.
      EngineHolds.shared.holdUnlocked("watch", locked: VoiceTalk.shared.isLocked())
    }
    windDown.arm(after: Self.backgroundWindow) { [weak self] in
      self?.endBackgroundWindow()
    }
  }

  private func endBackgroundWindow() {
    windDown.cancel()
    guard backgroundTask != .invalid else { return }
    flushContext()
    // A no-op when the window opened locked and took no hold.
    EngineHolds.shared.release("watch")
    UIApplication.shared.endBackgroundTask(backgroundTask)
    backgroundTask = .invalid
  }

  private func sendEverything(reachabilityChange: Bool = false) {
    let session = WCSession.default
    guard let bridge, session.activationState == .activated else { return }
    guard session.isPaired, session.isWatchAppInstalled else {
      snapshotRevision += 1
      queuedContext?.cancel()
      queuedContext = nil
      lastContext = nil
      contextTime = nil
      bridge.stopFollowing()
      return
    }
    bridge.start()
    // The Watch requests the current snapshot on each reachable edge.
    // Older clients ignore the conversation in that reply, so still
    // deliver an open chat. On loss, cache the latest lists only once.
    if !reachabilityChange || !session.isReachable {
      push(.snapshot(bridge.snapshotForDelivery()))
    }
    guard session.isReachable else { return }
    if let chat = bridge.numberedConversation() { push(.conversation(chat)) }
  }
}

/// Carries a reply handler, which WatchConnectivity calls on any thread, across to the main actor.
private nonisolated struct ReplyHandler: @unchecked Sendable {
  let send: (Data) -> Void
}

extension WatchLink: WCSessionDelegate {
  nonisolated func session(_ session: WCSession, didReceiveApplicationContext context: [String: Any]) {
    guard let data = context["watchLiveTrace"] as? Data, data.count < 32768,
          let trace = try? JSONDecoder().decode(WatchLiveTrace.self, from: data),
          trace.events.count <= 192, let clean = try? JSONEncoder().encode(trace) else { return }
    UserDefaults.standard.set(clean, forKey: "lastWatchLiveTrace")
    let log = Logger(subsystem: "com.specwithcode.live", category: "watch-trace")
    for group in stride(from: 0, to: trace.events.count, by: 12) {
      let line = trace.events.dropFirst(group).prefix(12).map { "\($0.ms) \($0.kind.rawValue) \($0.value)" }.joined(separator: ", ")
      log.notice("Watch trace \(group, privacy: .public) \(line, privacy: .public)")
    }
  }

  nonisolated func session(_ session: WCSession, didReceive file: WCSessionFile) {
    guard file.metadata?["persiMemo"] as? Bool == true,
          let size = try? file.fileURL.resourceValues(forKeys: [.fileSizeKey]).fileSize,
          size > 0, size <= 10 * 1024 * 1024,
          let data = try? Data(contentsOf: file.fileURL) else { return }
    Task { @MainActor in WatchMemo.shared.replace(data) }
  }

  nonisolated func session(_ session: WCSession, activationDidCompleteWith activationState: WCSessionActivationState, error: (any Error)?) {
    Task { @MainActor in self.sendEverything() }
  }

  nonisolated func sessionWatchStateDidChange(_ session: WCSession) {
    Task { @MainActor in self.sendEverything() }
  }

  nonisolated func sessionDidBecomeInactive(_ session: WCSession) {}

  // Another watch took over: activate again for it.
  nonisolated func sessionDidDeactivate(_ session: WCSession) {
    Task { @MainActor in self.live?.end() }
    session.activate()
  }

  nonisolated func sessionReachabilityDidChange(_ session: WCSession) {
    Task { @MainActor in self.sendEverything(reachabilityChange: true) }
  }

  nonisolated func session(_ session: WCSession, didReceiveMessageData messageData: Data, replyHandler: @escaping (Data) -> Void) {
    let reply = ReplyHandler(send: replyHandler)
    Task { @MainActor in
      let data = await self.answer(messageData)
      reply.send(data)
    }
  }
}
#endif
