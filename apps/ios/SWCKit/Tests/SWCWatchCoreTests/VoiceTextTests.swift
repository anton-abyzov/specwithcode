import Foundation
import Testing
@testable import SWCWatchCore

@Suite struct VoiceTextTests {
  @Test func detailRequestReadsPastBothWatchAndPhoneBriefLimits() {
    let reply = String(repeating: "Registration now waits for the device token. ", count: 24) + "The next push succeeds."
    #expect(SpokenText.forListening(reply, answering: "Tell me more") == reply)
    #expect(SpokenText.forListening(reply, limit: 700, answering: "Расскажи подробнее") == reply)
    #expect(SpokenText.forListening(reply, answering: "What needs me?").hasSuffix(SpokenText.more))
  }

  @Test func productWordsAreSpelledRight() {
    #expect(HeardText.corrected("ask percy to open a work tree in spec weave") == "ask Persi to open a worktree in SpecWeave")
    #expect(HeardText.corrected("Spec with code and spec wave use two work trees") == "SpecWithCode and SpecWeave use two worktrees")
    #expect(HeardText.corrected("run ultra code with codex over mcp on git hub") == "run Ultracode with Codex over MCP on GitHub")
  }

  @Test func ordinaryWordsAreLeftAlone() {
    #expect(HeardText.corrected("the homework tree is specific, not codexes") == "the homework tree is specific, not codexes")
    #expect(HeardText.corrected("  keep my words  ") == "keep my words")
  }

  @Test func projectNamesTakeTheAppsSpelling() {
    #expect(HeardText.corrected("tell field notes app to ship", names: ["Field Notes app", "EasyChamp"]) == "tell Field Notes app to ship")
    #expect(HeardText.corrected("how is easychamp doing", names: ["EasyChamp"]) == "how is EasyChamp doing")
    // Two-letter names are too short to match safely.
    #expect(HeardText.corrected("go to it", names: ["IT"]) == "go to it")
  }

  @Test func russianPassesThroughWithProductWordsFixed() {
    #expect(HeardText.corrected("спроси percy что с spec weave") == "спроси Persi что с SpecWeave")
  }

  @Test func namesWithRegexCharactersAreSafe() {
    #expect(HeardText.corrected("open c++ (new) now", names: ["C++ (New)"]) == "open C++ (New) now")
    #expect(HeardText.corrected("price is $1", names: ["$1 Shop"]) == "price is $1")
  }

  @Test func aShortReplyIsReadWhole() {
    #expect(SpokenText.forListening("Three threads are working.\nOne needs you") == "Three threads are working. One needs you.")
    #expect(SpokenText.forListening("") == "")
  }

  @Test func codeAndLinksAreNotReadOut() {
    let reply = "Done\n\n(code block)\n\n• see https://example.com/run/1 for the log"
    #expect(SpokenText.forListening(reply) == "Done. see a link for the log. " + SpokenText.more)
  }

  @Test func aLongReplyStopsAtASentence() {
    let sentence = "This sentence is exactly long enough to count."
    let reply = Array(repeating: sentence, count: 20).joined(separator: " ")
    let spoken = SpokenText.forListening(reply, limit: 100)
    #expect(spoken == "\(sentence) \(sentence) " + SpokenText.more)
  }

  @Test func oneEndlessSentenceIsCutAtAWord() {
    let spoken = SpokenText.forListening(String(repeating: "word ", count: 200), limit: 42)
    #expect(spoken.hasSuffix("… " + SpokenText.more))
    #expect(spoken.count < 42 + SpokenText.more.count + 4)
    #expect(!spoken.contains("wor…"))
  }

  @Test func whatThePersonSpelledWithHyphensOrDotsIsLeftAlone() {
    #expect(HeardText.corrected("Open work-tree and remove the literal git-hub key") == "Open work-tree and remove the literal git-hub key")
    #expect(HeardText.corrected("edit codex.toml in spec-weave/config") == "edit codex.toml in spec-weave/config")
    #expect(HeardText.corrected("ask codex. Then stop") == "ask Codex. Then stop")
  }

  @Test func tableRowsAreNotReadOut() {
    let spoken = SpokenText.forListening("Here is the status.\n| Project | State |\n|---|---|\n| SpecWeave | green |")
    #expect(!spoken.contains("|"))
    #expect(spoken == "Here is the status. The rest is on your iPhone.")
  }

  @Test func aRussianReplyEndsInRussian() {
    #expect(SpokenText.forListening("Готово.\n(code block)") == "Готово. Остальное на iPhone.")
    #expect(SpokenText.listeningNote(for: "Что сейчас запущено?").hasPrefix("(Сказано"))
    #expect(SpokenText.listeningNote(for: "What is running?") == SpokenText.listeningNote)
  }

  @Test func russianNamesAreSpelledAsTheAppSpellsThem() {
    #expect(HeardText.corrected("спроси у перси про спеквив и спек виз код") == "спроси у Persi про SpecWeave и SpecWithCode")
  }

  @Test func aLinkInARussianReplyIsNamedInRussian() {
    #expect(SpokenText.forListening("Готово, смотри https://example.com/x") == "Готово, смотри ссылка.")
  }

  @Test func codeTablesAndNamesDoNotMakeARussianReplyEnglish() {
    #expect(SpokenText.forListening("Готово: https://example.com/a\n(code block)") == "Готово: ссылка. Остальное на iPhone.")
    #expect(SpokenText.forListening("Готово.\n| Project | State |\n|---|---|\n| SpecWeave | green |") == "Готово. Остальное на iPhone.")
    #expect(SpokenText.listeningNote(for: "Спроси Persi про SpecWithCode").hasPrefix("(Сказано"))
    #expect(SpokenText.listeningNote(for: "Ask Persi about the word привет") == SpokenText.listeningNote)
    #expect(SpokenText.forListening("Done. The label says Привет мир.\n(code block)") == "Done. The label says Привет мир. The rest is on your iPhone.")
  }
}

/// Short answers on Apple Watch do not depend on reading aloud (1702 AC-07).
@Suite struct WatchQuickQuestionsTests {
  @Test func shortAnswersAreAskedForEvenWhenTheWatchIsMuted() {
    #expect(WatchQuickQuestions.asksShortAnswer(shortAnswers: true, speaksReplies: false))
    #expect(WatchQuickQuestions.asksShortAnswer(shortAnswers: true, speaksReplies: true))
    #expect(!WatchQuickQuestions.asksShortAnswer(shortAnswers: false, speaksReplies: true))
  }

  @Test func theNoteAsksForTheAnswerFirstAndDetailOnlyWhenAsked() {
    for note in [SpokenText.listeningNote, SpokenText.listeningNote(for: "Что сейчас запущено?")] {
      #expect(note.count < 400)
    }
    #expect(SpokenText.listeningNote.contains("Answer first"))
    #expect(SpokenText.listeningNote.contains("give detail only when asked"))
    #expect(SpokenText.listeningNote.contains("name the best match or ask one clarifying question"))
    #expect(SpokenText.listeningNote(for: "Что сейчас запущено?").contains("подробности давай, только когда попросят"))
  }

  @Test func quickQuestionsAreFewAndShort() {
    #expect((1...4).contains(WatchQuickQuestions.all.count))
    #expect(Set(WatchQuickQuestions.all.map(\.id)).count == WatchQuickQuestions.all.count)
    #expect(WatchQuickQuestions.all.allSatisfy { $0.label.count <= 22 && !$0.words.isEmpty })
  }
}

/// Asking for more gets the whole answer (1702 AC-07).
@Suite struct DetailRequestTests {
  @Test func detailRequestsAreRecognized() {
    for words in ["Tell me more", "Give me the full answer", "Explain the release failure", "Расскажи подробнее", "more detail please"] {
      #expect(SpokenText.asksForDetail(words), "\(words)")
    }
    for words in ["What needs me?", "What is going on with the release?", "Find the notifications thread"] {
      #expect(!SpokenText.asksForDetail(words), "\(words)")
    }
  }

  @Test func aDetailRequestGoesWithoutTheShortNoteEvenWhenShortAnswersAreOn() {
    #expect(!WatchQuickQuestions.asksShortAnswer(shortAnswers: true, speaksReplies: false, words: "Tell me more"))
    #expect(WatchQuickQuestions.asksShortAnswer(shortAnswers: true, speaksReplies: false, words: "What needs me?"))
  }

  @Test func marksAVoiceWouldReadAsSymbolsAreLeftOut() {
    let reply = """
    ## Board status
    - **3 items** are idle, see [the board](https://example.com/board).
    1. `release_build` is _green_.
    > Nothing needs you.
    ---
    ```
    """
    #expect(SpokenText.forListening(reply, limit: 700) == "Board status. 3 items are idle, see the board. release_build is green. Nothing needs you.")
    #expect(SpokenText.withoutMarks("2 * 3 = 6 and a_b_c stay") == "2 * 3 = 6 and a_b_c stay")
  }

  @Test func aVoiceMessageShowsOnlyThePersonsWords() {
    let english = "How many items are idle?\n\n" + SpokenText.listeningNote
    #expect(SpokenText.withoutListeningNote(english) == "How many items are idle?")
    let phone = "Is it green?\n\n(Sent by voice from iPhone. Answer first in two or three short sentences that work read aloud; give detail only when asked. To find a thread or project, search for it, then name the best match or ask one clarifying question.)"
    #expect(SpokenText.withoutListeningNote(phone) == "Is it green?")
    let russian = "Что нового?\n\n" + SpokenText.listeningNote(for: "Что нового?")
    #expect(SpokenText.withoutListeningNote(russian) == "Что нового?")
    #expect(SpokenText.withoutListeningNote("Typed (with a note in brackets).") == "Typed (with a note in brackets).")
  }
}
