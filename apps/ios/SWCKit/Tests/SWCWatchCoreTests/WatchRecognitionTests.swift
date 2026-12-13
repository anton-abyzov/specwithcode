import Foundation
import Testing
@testable import SWCWatchCore

struct WatchRecognitionTests {
  @Test func silentPhoneReturnsRetryWithoutASecondCallback() async {
    let reply = await WatchRecognition.reply(within: .milliseconds(5)) { _ in }
    #expect(!reply.ok)
    #expect(reply.message == WatchRecognition.timedOut)
  }

  @Test func onlyFirstPhoneCallbackCanReturnWords() async {
    let reply = await WatchRecognition.reply { finish in
      finish(WatchReply(ok: true, heard: "What needs me?"))
      finish(.refused("Late callback"))
    }
    #expect(reply.heard == "What needs me?")
  }

  @Test func generalTalkNeverPicksTheFirstProject() {
    let project = WatchCoordinator(target: .init(kind: .project, environmentId: "test", itemId: "amc"), title: "AMC Theater", machine: "test", online: true)
    let persi = WatchCoordinator(target: .init(kind: .aide, environmentId: "test", itemId: "personal"), title: "Persi", machine: "test", online: true)
    var snapshot = WatchSnapshot(coordinators: [project, persi])
    #expect(snapshot.talkDestination(selectedId: nil) == persi)
    #expect(snapshot.talkDestination(selectedId: project.id) == project)
    #expect(snapshot.talkDestination(selectedId: "removed") == nil)
    snapshot.coordinators = [project]
    #expect(snapshot.talkDestination(selectedId: nil) == nil)
  }

  @Test func listeningNeverShowsThePreviousAnswerAsItsDestination() {
    var state = SessionState()
    let target = WatchTarget(kind: .aide, environmentId: "test", itemId: "personal")
    let previous = WatchConversation(target: target, title: "Persi", isLoaded: true, replyId: "previous", reply: "The answer will be in the AMC Theater thread.")
    _ = state.apply(previous, speaks: false)
    #expect(state.shownReply == previous.reply)
    _ = state.startListening()
    #expect(state.shownReply == nil)
  }
}
