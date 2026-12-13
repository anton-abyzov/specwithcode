import Foundation
import Testing
import SWCSync
import SWCTransport
import SWCWatchCore
import SWCWire
@testable import SWCVoice

/// Apple Watch with the iPhone locked in a pocket (1702 AC-07): only Persi's
/// chat, only over the voice-only login, and only while locked.
@MainActor @Suite struct LockedWatchPersiTests {
  let persi = WatchTarget(kind: .aide, environmentId: "m4", itemId: "persi-project")
  let project = WatchTarget(kind: .project, environmentId: "m4", itemId: "app")

  final class Box {
    var locked = true
    var enabled = true
    var released: [LiveUnavailable?] = []
    var pushes: [WatchPush] = []
    var routeCalls = 0
    /// Holds the route like a cold wake still loading Persi's machine.
    var hold = false
    var waiting: [CheckedContinuation<Void, Never>] = []
    func load() { let all = waiting; waiting = []; all.forEach { $0.resume() } }
  }

  func make(_ rpc: AskReplyVoiceRpc?) -> (LockedWatchPersi, Box) {
    let box = Box()
    let adapter = LockedWatchPersi(isLocked: { box.locked }, enabled: { box.enabled }, route: {
      box.routeCalls += 1
      if box.hold { await withCheckedContinuation { box.waiting.append($0) } }
      return rpc
    }, released: { box.released.append($0) })
    adapter.onPush = { box.pushes.append($0) }
    return (adapter, box)
  }

  func lastReply(_ box: Box) -> WatchConversation? {
    for push in box.pushes.reversed() { if case let .conversation(chat) = push { return chat } }
    return nil
  }

  @Test func anUnlockedIPhoneKeepsTheFullSession() async {
    let rpc = AskReplyVoiceRpc()
    let (adapter, box) = make(rpc)
    box.locked = false
    #expect(await adapter.handle(.open(persi)) == nil)
    #expect(await adapter.handle(.say(text: "What needs me?", to: persi, spoken: true, id: "id-000000001")) == nil)
    #expect(rpc.methods.isEmpty)
  }

  @Test func onlyPersiGoesOverTheVoiceLogin() async {
    let rpc = AskReplyVoiceRpc()
    let (adapter, _) = make(rpc)
    #expect(await adapter.handle(.snapshot) == nil)
    #expect(await adapter.handle(.open(project)) == nil)
    #expect(await adapter.handle(.say(text: "Ship it", to: project, spoken: true, id: nil)) == nil)
    #expect(await adapter.handle(.findThreads("notifications")) == nil)
    #expect(rpc.methods.isEmpty, "No other call, and nothing about other chats, over the voice-only login")
  }

  @Test func aQuestionFromThePocketIsAnsweredOnTheWatch() async {
    let rpc = AskReplyVoiceRpc()
    rpc.replies = [.success(AskReplyVoiceRpc.answer("done", "Two threads need you."))]
    let (adapter, box) = make(rpc)
    let opened = await adapter.handle(.open(persi))
    #expect(opened?.ok == true && opened?.conversation?.target == persi && opened?.conversation?.isLoaded == true)
    let before = opened?.conversation?.revision ?? 0
    let sent = await adapter.handle(.say(text: "What needs me?", to: persi, spoken: true, id: "WATCH-UTTERANCE-1"))
    #expect(sent?.ok == true)
    #expect(rpc.asked == [VoiceAskInput(utteranceId: "WATCH-UTTERANCE-1", text: "What needs me?", surface: .watch)])
    for _ in 0..<2_000 where lastReply(box)?.reply == nil { await Task.yield() }
    let reply = lastReply(box)
    #expect(reply?.reply == "Two threads need you." && reply?.target == persi && reply?.isRunning == false)
    #expect((reply?.revision ?? 0) > before)
    // The watch's next look shows the same answer.
    #expect(await adapter.handle(.open(persi))?.conversation?.reply == "Two threads need you.")
  }

  @Test func picturesAreNeverOlderThanTheFullSessions() async {
    let (adapter, _) = make(AskReplyVoiceRpc())
    let opened = await adapter.handle(.open(persi))
    #expect((opened?.conversation?.revision ?? 0) >= Int(Date().timeIntervalSince1970 * 1000) - 60_000)
  }

  @Test func talkWhileLockedOffSaysHowToTurnItOn() async {
    let rpc = AskReplyVoiceRpc()
    let (adapter, box) = make(rpc)
    box.enabled = false
    let reply = await adapter.handle(.open(persi))
    #expect(reply?.ok == false && reply?.message == VoiceLockedPhone.offNotice)
    #expect(rpc.methods.isEmpty)
  }

  @Test func noSavedLoginSaysHowToRenewIt() async {
    let (adapter, _) = make(nil)
    let reply = await adapter.handle(.say(text: "What needs me?", to: persi, spoken: true, id: nil))
    #expect(reply?.ok == false && reply?.message == VoiceLockedPhone.renewNotice)
  }

  @Test func closingAndUnlockingLetTheConnectionGoOnce() async {
    let rpc = AskReplyVoiceRpc()
    rpc.replies = [.success(AskReplyVoiceRpc.answer("done", "Done."))]
    let (adapter, box) = make(rpc)
    _ = await adapter.handle(.open(persi))
    #expect(await adapter.handle(.close(persi))?.ok == true)
    #expect(box.released.count == 1)
    _ = await adapter.handle(.open(persi))
    box.locked = false
    #expect(await adapter.handle(.open(persi)) == nil, "Unlocked: the full session takes the chat back")
    #expect(box.released.count == 2)
  }

  @Test func aRefusedLoginIsDroppedAtOnceAndTheNextAttemptStartsOver() async {
    let rpc = AskReplyVoiceRpc()
    rpc.askError = ServerError(kind: .authorization(requiredScope: "voice:converse"), message: "No.")
    let (adapter, box) = make(rpc)
    _ = await adapter.handle(.open(persi))
    let reply = await adapter.handle(.say(text: "What needs me?", to: persi, spoken: true, id: nil))
    #expect(reply?.message == VoiceLockedPhone.renewNotice)
    #expect(box.released == [.needsUnlock], "Released, and so forgotten, on the refusal itself")
    let routes = box.routeCalls
    _ = await adapter.handle(.say(text: "What needs me?", to: persi, spoken: true, id: nil))
    #expect(box.routeCalls == routes + 1, "The dead link is not reused")
  }

  @Test func theSwitchOffOnTheMachineLetsTheLinkGo() async {
    let rpc = AskReplyVoiceRpc()
    rpc.askError = ServerError(kind: .authorization(requiredScope: nil), message: VoiceLockedPhone.switchedOffNotice)
    let (adapter, box) = make(rpc)
    let reply = await adapter.handle(.say(text: "Hi", to: persi, spoken: true, id: nil))
    #expect(reply?.message == VoiceLockedPhone.switchedOffNotice)
    #expect(box.released == [.lockedOff])
  }

  @Test func anOfflineComputerKeepsTheLinkForARetry() async {
    let rpc = AskReplyVoiceRpc()
    rpc.askError = TransportError.unreachable("No voice connection")
    let (adapter, box) = make(rpc)
    let reply = await adapter.handle(.say(text: "Hi", to: persi, spoken: true, id: nil))
    #expect(reply?.message == VoiceLockedPhone.retryNotice)
    #expect(box.released.isEmpty)
  }

  @Test func theSwitchOffOnThisIPhoneIsSaidWithoutWaiting() async {
    let (adapter, box) = make(AskReplyVoiceRpc())
    box.enabled = false
    let reply = await adapter.handle(.say(text: "Hi", to: persi, spoken: true, id: nil))
    #expect(reply?.message == VoiceLockedPhone.offNotice)
    #expect(box.routeCalls == 0)
  }

  @Test func aLateAnswerFromAClosedChatIsNotShown() async {
    let rpc = AskReplyVoiceRpc()
    rpc.replies = [.success(AskReplyVoiceRpc.answer("working", nil))]
    let (adapter, box) = make(rpc)
    _ = await adapter.handle(.say(text: "Hi", to: persi, spoken: true, id: nil))
    _ = await adapter.handle(.close(persi))
    let pushes = box.pushes.count
    for _ in 0..<200 { await Task.yield() }
    #expect(box.pushes.count == pushes)
  }

  // 1702 T-15: opt-out on a kept chat, overlapping and stale requests, late
  // answers after opt-out, and a login refused while the answer was awaited.

  func waitForRoute(_ box: Box, _ count: Int = 1) async {
    for _ in 0..<2_000 where box.waiting.count < count { await Task.yield() }
    #expect(box.waiting.count == count)
  }

  @Test func aKeptChatIsNotReusedOnceTalkWhileLockedIsOff() async {
    let rpc = AskReplyVoiceRpc()
    rpc.replies = [.success(AskReplyVoiceRpc.answer("done", "Two threads need you."))]
    let (adapter, box) = make(rpc)
    _ = await adapter.handle(.say(text: "What needs me?", to: persi, spoken: true, id: "id-000000001"))
    for _ in 0..<2_000 where lastReply(box)?.reply == nil { await Task.yield() }
    box.enabled = false
    let opened = await adapter.handle(.open(persi))
    #expect(opened?.ok == false && opened?.message == VoiceLockedPhone.offNotice, "Not the kept answer")
    #expect(box.released == [nil], "The kept link is let go")
    let asks = rpc.asked.count
    let said = await adapter.handle(.say(text: "And now?", to: persi, spoken: true, id: "id-000000002"))
    #expect(said?.message == VoiceLockedPhone.offNotice)
    #expect(rpc.asked.count == asks, "Nothing goes over the kept connection")
  }

  @Test func overlappingRequestsDuringAColdWakeOpenOneLink() async {
    let rpc = AskReplyVoiceRpc()
    rpc.replies = [.success(AskReplyVoiceRpc.answer("working", nil))]
    let (adapter, box) = make(rpc)
    box.hold = true
    let open = Task { await adapter.handle(.open(persi)) }
    await waitForRoute(box)
    let say = Task { await adapter.handle(.say(text: "Hi", to: persi, spoken: true, id: "id-000000001")) }
    for _ in 0..<200 { await Task.yield() }
    #expect(box.routeCalls == 1, "The second request joins the first start")
    box.load()
    #expect(await open.value?.ok == true)
    #expect(await say.value?.ok == true)
    #expect(rpc.asked.count == 1)
    _ = await adapter.handle(.close(persi))
    #expect(box.released.count == 1, "One link, let go once")
  }

  @Test func closingDuringAColdWakeOpensNothing() async {
    let rpc = AskReplyVoiceRpc()
    let (adapter, box) = make(rpc)
    box.hold = true
    let say = Task { await adapter.handle(.say(text: "Hi", to: persi, spoken: true, id: nil)) }
    await waitForRoute(box)
    #expect(await adapter.handle(.close(persi))?.ok == true)
    box.load()
    #expect(await say.value?.message == LockedWatchPersi.closedNotice)
    #expect(rpc.methods.isEmpty && box.released.isEmpty)
    box.hold = false
    #expect(await adapter.handle(.open(persi))?.ok == true, "A fresh open works")
  }

  @Test func turningItOffOrUnlockingDuringAColdWakeOpensNothing() async {
    let rpc = AskReplyVoiceRpc()
    let (adapter, box) = make(rpc)
    box.hold = true
    let open = Task { await adapter.handle(.open(persi)) }
    await waitForRoute(box)
    box.enabled = false
    box.load()
    #expect(await open.value?.message == VoiceLockedPhone.offNotice)
    box.enabled = true
    let again = Task { await adapter.handle(.open(persi)) }
    await waitForRoute(box)
    box.locked = false
    box.load()
    #expect(await again.value == nil, "Unlocked meanwhile: the full session answers")
    #expect(rpc.methods.isEmpty && box.released.isEmpty)
  }

  @Test func aLateAnswerAfterTurningItOffIsNotShown() async {
    let rpc = AskReplyVoiceRpc()
    rpc.replies = [.success(AskReplyVoiceRpc.answer("working", nil))]
    let (adapter, box) = make(rpc)
    #expect(await adapter.handle(.say(text: "Hi", to: persi, spoken: true, id: nil))?.ok == true)
    box.enabled = false
    let pushes = box.pushes.count
    for _ in 0..<2_000 where box.released.isEmpty { await Task.yield() }
    #expect(box.pushes.count == pushes, "Nothing more reaches the watch")
    #expect(box.released == [nil], "The link goes with the late answer")
  }

  @Test func aLoginRefusedWhileTheAnswerIsAwaitedIsDropped() async {
    let rpc = AskReplyVoiceRpc()
    rpc.replies = [.failure(ServerError(kind: .authorization(requiredScope: "voice:converse"), message: "No."))]
    let (adapter, box) = make(rpc)
    #expect(await adapter.handle(.say(text: "Hi", to: persi, spoken: true, id: nil))?.ok == true)
    for _ in 0..<2_000 where box.released.isEmpty { await Task.yield() }
    #expect(lastReply(box)?.reply == VoiceLockedPhone.renewNotice, "The watch hears how to renew it")
    #expect(box.released == [.needsUnlock], "Released, and so forgotten")
    let routes = box.routeCalls
    _ = await adapter.handle(.say(text: "Again", to: persi, spoken: true, id: nil))
    #expect(box.routeCalls == routes + 1, "The dead link is not reused")
  }

  @Test func theMachineSwitchingOffWhileTheAnswerIsAwaitedLetsTheLinkGo() async {
    let rpc = AskReplyVoiceRpc()
    rpc.replies = [.failure(ServerError(kind: .authorization(requiredScope: nil), message: VoiceLockedPhone.switchedOffNotice))]
    let (adapter, box) = make(rpc)
    _ = await adapter.handle(.say(text: "Hi", to: persi, spoken: true, id: nil))
    for _ in 0..<2_000 where box.released.isEmpty { await Task.yield() }
    #expect(lastReply(box)?.reply == VoiceLockedPhone.switchedOffNotice)
    #expect(box.released == [.lockedOff])
  }
}
