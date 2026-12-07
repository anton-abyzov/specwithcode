import Foundation
import Testing
@testable import SWCWatchCore

@Suite struct SessionPhaseTests {
  let target = WatchTarget(kind: .aide, environmentId: "env-1", itemId: "percy")

  func chat(running: Bool = false, replyId: String? = nil, reply: String? = nil, approval: WatchApproval? = nil, problem: String? = nil, loaded: Bool = true) -> WatchConversation {
    WatchConversation(target: target, title: "Persi", isLoaded: loaded, isRunning: running, replyId: replyId, reply: reply, approval: approval, problem: problem)
  }

  let approval = WatchApproval(requestId: "r1", title: "Command approval", summary: "git push", details: "git push origin HEAD", choices: [WatchChoice(decision: "approve", label: "Approve"), WatchChoice(decision: "deny", label: "Deny")])

  @Test func recoveredPhoneClearsItsWarningAndPreservesANewerWatchError() {
    var state = SessionState()
    let warning = chat(problem: "M1 is offline.")
    _ = state.apply(warning, speaks: false)
    _ = state.apply(chat(), speaks: false)
    #expect(state.problem == nil)
    _ = state.apply(warning, speaks: false)
    state.failed("No words were heard.")
    _ = state.apply(chat(), speaks: false)
    #expect(state.problem == "No words were heard.")
  }

  @Test func anOldReplyIsNeverSpoken() {
    var state = SessionState()
    #expect(state.apply(chat(replyId: "a1", reply: "Earlier answer"), speaks: true) == nil)
    #expect(state.phase == .ready)
    #expect(state.shownReply == "Earlier answer")
  }

  @Test func sendThinkThenSpeakOnce() {
    var state = SessionState()
    _ = state.apply(chat(replyId: "a1", reply: "Earlier"), speaks: true)
    #expect(state.willSend("What is running?") == nil)
    #expect(state.phase == .thinking)
    #expect(state.shownReply == nil)
    #expect(state.apply(chat(running: true, replyId: "a1", reply: "Earlier"), speaks: true) == nil)
    #expect(state.phase == .thinking)
    // A reply that is still streaming is not spoken.
    #expect(state.apply(chat(running: true, replyId: "a2", reply: "Two thr"), speaks: true) == nil)
    let effect = state.apply(chat(replyId: "a2", reply: "Two threads are running."), speaks: true)
    #expect(effect == .speak(text: "Two threads are running.", replyId: "a2"))
    #expect(state.phase == .talking)
    #expect(state.apply(chat(replyId: "a2", reply: "Two threads are running."), speaks: true) == nil)
    state.speechFinished()
    #expect(state.phase == .ready)
  }

  @Test func aFastReplyWithoutARunningUpdateStillLands() {
    var state = SessionState()
    _ = state.apply(chat(replyId: "a1", reply: "Earlier"), speaks: true)
    _ = state.willSend("Hi")
    let effect = state.apply(chat(replyId: "a2", reply: "Hello."), speaks: true)
    #expect(effect == .speak(text: "Hello.", replyId: "a2"))
  }

  @Test func silentWhenSpokenRepliesAreOff() {
    var state = SessionState()
    _ = state.apply(chat(), speaks: false)
    _ = state.willSend("Hi")
    #expect(state.apply(chat(replyId: "a2", reply: "Hello."), speaks: false) == nil)
    #expect(state.phase == .ready)
    #expect(state.shownReply == "Hello.")
  }

  @Test func anUnloadedChatDoesNotSetTheBaseline() {
    var state = SessionState()
    _ = state.apply(chat(loaded: false), speaks: true)
    // The first loaded picture is the baseline, so its reply stays silent.
    #expect(state.apply(chat(replyId: "a1", reply: "Earlier"), speaks: true) == nil)
  }

  @Test func anApprovalTakesTheScreenAndStopsSpeech() {
    var state = SessionState()
    _ = state.apply(chat(), speaks: true)
    _ = state.willSend("Push it")
    _ = state.apply(chat(replyId: "a2", reply: "Pushing."), speaks: true)
    #expect(state.phase == .talking)
    #expect(state.apply(chat(running: true, replyId: "a2", reply: "Pushing.", approval: approval), speaks: true) == .stopSpeaking)
    #expect(state.phase == .needsYou)
    _ = state.apply(chat(running: true, replyId: "a2", reply: "Pushing."), speaks: true)
    #expect(state.phase == .thinking)
  }

  @Test func aReplyThatComesWithAnApprovalIsNotSpoken() {
    var state = SessionState()
    _ = state.apply(chat(), speaks: true)
    _ = state.willSend("Push it")
    #expect(state.apply(chat(replyId: "a2", reply: "I need your OK.", approval: approval), speaks: true) == nil)
    #expect(state.phase == .needsYou)
  }

  @Test func aRefusalShowsAndReturnsToReady() {
    var state = SessionState()
    _ = state.apply(chat(), speaks: true)
    _ = state.willSend("Hi")
    state.failed("M5 is offline, so the message wasn't sent.")
    #expect(state.phase == .ready)
    #expect(state.problem == "M5 is offline, so the message wasn't sent.")
    _ = state.willSend("Hi again")
    #expect(state.problem == nil)
  }

  @Test func speakingAgainInterruptsSpeech() {
    var state = SessionState()
    _ = state.apply(chat(), speaks: true)
    _ = state.willSend("Hi")
    _ = state.apply(chat(replyId: "a2", reply: "Hello."), speaks: true)
    #expect(state.willSend("One more thing") == .stopSpeaking)
    #expect(state.phase == .thinking)
  }

  @Test func tappingTheMarkStopsSpeech() {
    var state = SessionState()
    #expect(state.interrupt() == nil)
    _ = state.apply(chat(), speaks: true)
    _ = state.willSend("Hi")
    _ = state.apply(chat(replyId: "a2", reply: "Hello."), speaks: true)
    #expect(state.interrupt() == .stopSpeaking)
    #expect(state.phase == .ready)
  }

  @Test func heardWordsWaitUntilSent() {
    var state = SessionState()
    _ = state.apply(chat(), speaks: true)
    #expect(state.heard("  open a worktree  ") == nil)
    #expect(state.phase == .heard)
    #expect(state.draft == "open a worktree")
    #expect(state.willSend("open a worktree") == nil)
    #expect(state.draft == nil)
    #expect(state.phase == .thinking)
  }

  @Test func heardWordsCanBeDropped() {
    var state = SessionState()
    _ = state.apply(chat(), speaks: true)
    _ = state.heard("delete everything")
    state.discardDraft()
    #expect(state.phase == .ready)
    #expect(state.draft == nil)
    #expect(state.heard("   ") == nil)
    #expect(state.phase == .ready)
  }

  @Test func hearingStopsSpeechAndAnApprovalStillWins() {
    var state = SessionState()
    _ = state.apply(chat(), speaks: true)
    _ = state.willSend("Hi")
    _ = state.apply(chat(replyId: "a2", reply: "Hello."), speaks: true)
    #expect(state.heard("one more") == .stopSpeaking)
    #expect(state.phase == .heard)
    _ = state.apply(chat(running: true, replyId: "a2", reply: "Hello.", approval: approval), speaks: true)
    #expect(state.phase == .needsYou)
  }

  @Test func aReplyThatArrivesAfterAProblemClearsIt() {
    var state = SessionState()
    _ = state.apply(chat(replyId: "a0", reply: "Earlier."), speaks: true)
    _ = state.willSend("hello")
    state.failed("No reply yet. Check the chat on your iPhone.")
    #expect(state.problem != nil)
    _ = state.apply(chat(replyId: "a1", reply: "Fresh reply."), speaks: true)
    #expect(state.problem == nil)
    #expect(state.shownReply == "Fresh reply.")
  }

  @Test func aPictureThatArrivesLateChangesNothing() {
    var state = SessionState()
    var first = chat(replyId: "a0", reply: "Earlier."); first.revision = 10
    _ = state.apply(first, speaks: true)
    _ = state.willSend("hello")
    var answer = chat(replyId: "a1", reply: "Fresh."); answer.revision = 30
    #expect(state.apply(answer, speaks: true) == .speak(text: "Fresh.", replyId: "a1"))
    state.speechFinished()
    var late = chat(running: true, replyId: "a0", reply: "Earlier."); late.revision = 20
    #expect(state.apply(late, speaks: true) == nil)
    #expect(state.phase == .ready)
    #expect(state.shownReply == "Fresh.")
  }

  @Test func noReplyIsReadTwice() {
    var state = SessionState()
    _ = state.apply(chat(replyId: "a0", reply: "Earlier."), speaks: true)
    _ = state.willSend("hello")
    #expect(state.apply(chat(replyId: "a1", reply: "Fresh."), speaks: true) != nil)
    state.speechFinished()
    _ = state.apply(chat(replyId: "a0", reply: "Earlier."), speaks: true)
    #expect(state.apply(chat(replyId: "a1", reply: "Fresh."), speaks: true) == nil)
  }

  @Test func aReplyThatCameWithARequestIsReadOnceTheRequestIsAnswered() {
    var state = SessionState()
    _ = state.apply(chat(replyId: "a0", reply: "Earlier."), speaks: true)
    _ = state.willSend("publish it")
    #expect(state.apply(chat(replyId: "a1", reply: "I need your OK.", approval: approval), speaks: true) == nil)
    #expect(state.phase == .needsYou)
    #expect(state.apply(chat(replyId: "a1", reply: "I need your OK."), speaks: true) == .speak(text: "I need your OK.", replyId: "a1"))
  }

  @Test func theFirstLoadedPictureIsNeverTheAnswer() {
    var state = SessionState()
    _ = state.apply(chat(loaded: false), speaks: true)
    _ = state.willSend("hello")
    #expect(state.apply(chat(replyId: "a0", reply: "Earlier."), speaks: true) == nil)
    #expect(state.phase == .thinking)
    #expect(state.apply(chat(replyId: "a1", reply: "Fresh."), speaks: true) == .speak(text: "Fresh.", replyId: "a1"))
  }

  @Test func anOfflineComputerIsItsOwnState() {
    var state = SessionState()
    var offline = chat(); offline.machineOnline = false
    _ = state.apply(offline, speaks: true)
    #expect(state.isOffline)
  }

  @Test func listeningStopsSpeechAndEndsInHeardOrReady() {
    var state = SessionState()
    _ = state.apply(chat(replyId: "a0", reply: "Earlier."), speaks: true)
    _ = state.willSend("hello")
    #expect(state.apply(chat(replyId: "a1", reply: "Fresh."), speaks: true) != nil)
    #expect(state.startListening() == .stopSpeaking)
    #expect(state.phase == .listening)
    state.stopListening()
    #expect(state.phase == .ready)
    _ = state.startListening()
    _ = state.heard("what is running")
    #expect(state.phase == .heard && !state.isListening)
    _ = state.startListening()
    #expect(state.apply(chat(replyId: "a1", reply: "Fresh.", approval: approval), speaks: true) == nil)
    #expect(state.phase == .needsYou)
  }
  @Test func aRequestClosesListening() {
    var state = SessionState()
    _ = state.apply(chat(), speaks: true)
    _ = state.startListening()
    _ = state.apply(chat(approval: approval), speaks: true)
    #expect(state.phase == .needsYou && !state.isListening)
    // Answered: the screen does not go back to a microphone that was closed.
    _ = state.apply(chat(), speaks: true)
    #expect(state.phase == .ready)
  }

  @Test func givingUpLeavesThinkingUntilTheChatMovesAgain() {
    var state = SessionState()
    _ = state.apply(chat(replyId: "a0", reply: "Earlier."), speaks: true)
    _ = state.willSend("hello")
    var running = chat(running: true, replyId: "a0", reply: "Earlier."); running.revision = 5
    _ = state.apply(running, speaks: true)
    state.gaveUp("Still no reply.")
    #expect(state.phase == .ready && state.problem == "Still no reply.")
    // The same picture read again changes nothing.
    running.revision = 6
    _ = state.apply(running, speaks: true)
    #expect(state.phase == .ready && state.problem == "Still no reply.")
    // Nor does the computer going offline with the same old run.
    running.revision = 7; running.machineOnline = false
    _ = state.apply(running, speaks: true)
    #expect(state.phase == .ready && state.problem == "Still no reply.")
    // A new one does.
    var moved = chat(running: true, replyId: "a1", reply: "Wor"); moved.revision = 8
    _ = state.apply(moved, speaks: true)
    #expect(state.phase == .thinking)
  }
}
