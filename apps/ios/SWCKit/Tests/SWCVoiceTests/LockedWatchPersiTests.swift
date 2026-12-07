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
  }

  func make(_ rpc: AskReplyVoiceRpc?) -> (LockedWatchPersi, Box) {
    let box = Box()
    let adapter = LockedWatchPersi(isLocked: { box.locked }, enabled: { box.enabled }, route: { box.routeCalls += 1; return rpc }, released: { box.released.append($0) })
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
}
