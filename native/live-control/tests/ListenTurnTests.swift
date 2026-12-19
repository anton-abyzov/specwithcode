import AVFoundation

extension AgentTests {
  /// Exercise the production level reader, endpoint and utterance assembler without a device.
  @available(macOS 14, *)
  static func listenTurn() {
    var turn = ListenTurn()
    let access: AgentPermissionMap = [.microphone: .granted, .speech: .granted]
    for permission in [AgentPermission.microphone, .speech] {
      var blocked = access
      blocked[permission] = .denied
      expect(!turn.begin(.once, at: 0, access: blocked), "denied input stays off")
      expect(turn.status == (permission == .speech ? .speech : .microphone), "name the missing grant")
    }
    expect(turn.clickMode == .once, "a retry after a deferred grant must not pin the mic")
    let reconnect = CompanionLine.make(.init(voiceNotice: "Reconnecting microphone…", mic: .paused))
    expect(reconnect.title == "Mic paused" && reconnect.detail == "Reconnecting microphone…",
           "retain the route recovery message with the actual input state")
    let warning = MicStatus.failure(MicRoute.bluetooth.failure, access: access)
    expect(warning.detail == MicRoute.bluetooth.failure && warning.warning, "keep the device-specific fix")
    let hint = CompanionLine.make(.init(voiceNotice: "Try speaking or type.", mic: .listening))
    expect(hint.title == "Listening" && hint.detail == "Try speaking or type.", "keep the early silence hint")
    expect(turn.begin(.once, at: 0, access: access) && !turn.status.live, "wait for audio")
    turn.engine(true, at: 1)
    expect(!turn.begin(.once, at: 6, access: access), "repeated press never extends the turn")
    turn.expire(at: 8.99)
    expect(turn.status == .listening, "eight seconds from actual listening")
    turn.expire(at: 9)
    expect(turn.status == .timeout && turn.mode == nil, "silence closes the mic")
    expect(turn.status.detail.contains("your shortcut") && turn.status.detail.contains("type"),
           "timeout offers the shortcut and typing")
    expect(MicStatus.diagnostic("Audio unavailable").detail == "Audio unavailable. Retry or type.",
           "an unexpected audio failure still offers typing")
    for state in [CompanionState.thinking, .working, .paused] {
      let warning = CompanionLine.make(.init(state: state, mic: .microphone))
      expect(warning.tone == .warn && warning.detail == MicStatus.microphone.detail,
             "show the mic fix during active and paused requests")
    }
    let question = CompanionLine.make(.init(override: "Which app?", mic: .timeout))
    expect(question.detail.contains("Which app?") && question.detail.contains(MicStatus.timeout.detail),
           "a timeout must not hide the question or the retry")
    let approval = CompanionLine.make(.init(state: .waiting, override: "Approve?", mic: .timeout))
    expect(approval.detail == "Approve?", "do not replace an approval with a mic warning")
    let escape = CompanionLine.make(.init(mic: .timeout, escapeHint: true))
    expect(escape.keys == 2, "keep the Esc hint visible")
    turn.engine(true, at: 10)
    expect(!turn.status.live, "late resume cannot reopen a timed out mic")
    turn.begin(.once, at: 11, access: access)
    turn.engine(true, at: 11)
    turn.typed()
    turn.heard(at: 11.2)
    expect(turn.status == .off && turn.mode == nil, "typing wins over late audio")
    turn.begin(.once, at: 11.3, access: access)
    turn.engine(true, at: 11.4)
    turn.heard(at: 11.5)
    turn.engine(false, at: 11.6)
    turn.final(empty: true)
    expect(turn.mode == .once && turn.status == .paused, "route cancellation keeps the turn paused")
    turn.engine(true, at: 11.7)
    turn.final(empty: true)
    expect(turn.status == .listening, "a stale cancellation cannot close a restarted mic")
    turn.engine(false, at: 11.8)
    turn.typed()
    turn.engine(true, at: 11.9)
    expect(turn.status == .off, "typing during recovery prevents a restart")
    turn.begin(.once, at: 12, access: access)
    turn.engine(true, at: 12)
    turn.heard(at: 12.3)
    turn.final(empty: true)
    expect(turn.status == .recognition && turn.mode == nil, "empty recognition cannot keep a turn open")

    let format = AVAudioFormat(standardFormatWithSampleRate: 16_000, channels: 1)!
    let buffer = AVAudioPCMBuffer(pcmFormat: format, frameCapacity: 320)!
    buffer.frameLength = 320
    var endpoint = SpeechEndpoint()
    var log = SpeechUtterances()
    var finals = [String]()
    turn.begin(.once, at: 13, access: access)
    turn.engine(true, at: 13)
    for frame in 0..<110 {
      for sample in 0..<320 {
        buffer.floatChannelData![0][sample] = (25..<65).contains(frame)
          ? Float(0.2 * sin(Double(sample) * .pi / 20)) : 0
      }
      let time = 13 + Double(frame) / 50
      switch endpoint.feed(LiveAgentSpeech.level(buffer), at: time) {
      case .start:
        turn.heard(at: time)
        expect(turn.status == .hearing, "real endpoint drives the hearing state")
        _ = log.speechStarted()
        for result in log.result(1, text: "Open", isFinal: false) {
          if case .partial = result { turn.heard(at: time, words: true) }
        }
        expect(turn.status == .words && finals.isEmpty, "partial words never run")
      case .end:
        _ = log.speechEnded()
        for result in log.result(1, text: "Open Calendar", isFinal: true) {
          if case .final(_, _, let text) = result {
            finals.append(text)
            turn.final(empty: text.isEmpty)
          }
        }
      default: break
      }
    }
    expect(finals == ["Open Calendar"] && turn.status == .off, "one final, then off")
    turn.begin(.continuous, at: 16, access: access)
    turn.engine(true, at: 16)
    turn.typed()
    expect(!turn.begin(.once, at: 16.1, access: access), "a shortcut cannot downgrade explicit voice")
    turn.engine(false, at: 16.2)
    turn.engine(true, at: 16.3)
    turn.final(empty: false)
    turn.expire(at: 26)
    expect(turn.status == .continuous, "only a deliberate mic click stays on")
    turn.end()
    turn.engine(true, at: 27)
    expect(turn.status == .off && turn.mode == nil, "Stop prevents a late engine restart")

    // An input another device took still starts and sends zeros: say so, never "No speech heard".
    let zeros = AVAudioPCMBuffer(pcmFormat: format, frameCapacity: 320)!
    zeros.frameLength = 320
    for sample in 0..<320 { zeros.floatChannelData![0][sample] = 0 }
    let dead = LiveAgentSpeech.level(zeros)
    expect(dead <= ListenTurn.deadLevel, "digital silence reads as a dead input")
    turn.begin(.once, at: 30, access: access)
    turn.level(dead, at: 30)
    expect(turn.deadSince == nil, "a reading before the engine runs is not counted")
    turn.engine(true, at: 30)
    for tenth in 1...58 { turn.level(dead, at: 30 + Double(tenth) / 10) }
    expect(!turn.due(at: 36), "under six seconds of zeros is still a start-up gap")
    for tenth in 59...62 { turn.level(dead, at: 30 + Double(tenth) / 10) }
    expect(turn.due(at: 36.2), "six seconds of zeros ends the turn before its deadline")
    turn.expire(at: 36.2)
    expect(turn.status == .noSound && turn.mode == nil && turn.status.warning, "a dead input is named")
    expect(turn.status.title != MicStatus.timeout.title && turn.status.detail.contains("Sound → Input")
      && turn.status.detail.contains("type"), "the fix and typing are offered")
    expect(turn.clickMode == .once, "the retry after a dead input listens once")
    // The same mic working again: real sound, words, then off, with no warning left over.
    turn.begin(.once, at: 40, access: access)
    turn.engine(true, at: 40)
    turn.level(-60, at: 40.1)
    turn.heard(at: 40.5)
    turn.final(empty: false)
    expect(turn.status == .off && !turn.status.warning, "a working mic after a dead one ends clean")
    // Room noise after a silent start is a working mic.
    turn.begin(.once, at: 50, access: access)
    turn.engine(true, at: 50)
    for tenth in 1...30 { turn.level(dead, at: 50 + Double(tenth) / 10) }
    turn.level(-70, at: 53.1)
    for tenth in 32...79 { turn.level(-70, at: 50 + Double(tenth) / 10) }
    expect(!turn.due(at: 57.9), "a mic that wakes up is not dead")
    turn.expire(at: 58)
    expect(turn.status == .timeout, "a quiet room on a working mic is still no speech heard")
    // A mic that stays on has no deadline; an input that is dead from its start closes it.
    turn.begin(.continuous, at: 60, access: access)
    turn.engine(true, at: 60)
    turn.level(LiveAgentSpeech.level(AVAudioPCMBuffer(pcmFormat: format, frameCapacity: 320)!), at: 60.1)
    expect(turn.deadSince == nil, "a buffer that cannot be read is not a reading")
    for tenth in 2...70 { turn.level(dead, at: 60 + Double(tenth) / 10) }
    expect(turn.due(at: 66.3), "a dead input closes a mic that stays on")
    turn.expire(at: 66.3)
    expect(turn.status == .noSound && turn.mode == nil, "and says why")
    // A gated or virtual mic sends zeros between sentences: once it has sounded it is not dead.
    turn.begin(.continuous, at: 70, access: access)
    turn.engine(true, at: 70)
    turn.level(-65, at: 70.1)
    var changes = [Bool]()
    for tenth in 2...400 {
      if let silent = turn.level(dead, at: 70 + Double(tenth) / 10) { changes.append(silent) }
    }
    expect(!turn.due(at: 600), "zeros after real sound never close the mic")
    // Another device taking the input mid-session looks the same: one warning, cleared by sound.
    expect(changes == [true] && turn.wentSilent, "long zeros after sound warn once")
    expect(turn.level(-65, at: 111) == false && !turn.wentSilent, "sound again clears the warning")
    turn.end()
    // A spoken reply or route change stops the engine: the count starts again.
    turn.begin(.continuous, at: 80, access: access)
    turn.engine(true, at: 80)
    for tenth in 1...50 { turn.level(dead, at: 80 + Double(tenth) / 10) }
    turn.engine(false, at: 85)
    expect(!turn.due(at: 200), "a paused mic is not a dead one")
    turn.engine(true, at: 90)
    turn.level(dead, at: 90.1)
    expect(!turn.due(at: 95) && turn.due(at: 96.1), "the count restarts with the engine")
    turn.end()
    heardAfterZeros(dead, access: access)
    replyPause(dead, access: access)
    sentencePause(dead, access: access)
    routeChange(dead, access: access)
    nextTurn(access: access)
  }

  /// Speaking again after a turn: one action re-arms the mic, Persi's own voice never fails or
  /// opens it, and the bar says how. Simulated clock and callbacks: no device is opened.
  @available(macOS 14, *)
  static func nextTurn(access: AgentPermissionMap) {
    var turn = ListenTurn()
    // One-shot: every shortcut press gives exactly one more request.
    for request in 0..<3 {
      let t = Double(request) * 10
      expect(turn.begin(.once, at: t, access: access), "press \(request + 1) re-arms the mic")
      turn.engine(true, at: t + 0.3)
      turn.heard(at: t + 1, words: true)
      turn.final(empty: false)
      expect(turn.status == .off && turn.mode == nil && turn.clickMode == .continuous,
             "request \(request + 1) ends with the mic off and no warning")
    }
    // Kept on: requests follow each other, and Persi's reply pauses the engine without a deadline.
    turn.begin(.continuous, at: 40, access: access)
    turn.engine(true, at: 40.2)
    for request in 0..<3 {
      let t = 41 + Double(request) * 30
      turn.heard(at: t, words: true)
      turn.final(empty: false)
      turn.hold(true, at: t + 1)
      turn.engine(false, at: t + 1)
      turn.expire(at: t + 21)
      expect(turn.status == .paused && turn.mode == .continuous, "a 20 s reply never closes a kept-on mic")
      turn.hold(false, at: t + 21)
      turn.engine(true, at: t + 21.6)
      expect(turn.status == .continuous, "request \(request + 1) leaves the mic on after the reply")
    }
    // The session ends: kept-on listening is gone, and a late engine cannot reopen it.
    turn.end()
    turn.engine(true, at: 140)
    expect(turn.mode == nil && turn.status == .off, "session end clears kept-on listening")

    // A press during a long spoken reply waits for it: it is not "Mic failed".
    turn.hold(true, at: 200)
    expect(turn.held, "playback holds the engine across turns")
    turn.begin(.once, at: 201, access: access)
    turn.expire(at: 215)
    expect(turn.status == .starting, "a turn held by playback is not failing to start")
    turn.hold(false, at: 216)
    turn.expire(at: 223.9)
    expect(turn.status == .starting, "it gets the usual start-up bound after the line")
    turn.engine(true, at: 223.95)
    expect(turn.status == .listening, "and then listens")
    turn.end()
    // In either order, a once-turn paused by the reply waits past eight seconds.
    turn.begin(.once, at: 230, access: access)
    turn.engine(true, at: 230.2)
    turn.engine(false, at: 231)
    turn.hold(true, at: 231)
    turn.expire(at: 245)
    expect(turn.status == .paused && turn.mode == .once, "a paused once-turn waits for the reply")
    turn.hold(false, at: 246)
    turn.expire(at: 254)
    expect(turn.status == .failed, "an engine that never returns after the line still fails")
    // A line that never reports its end cannot hold a turn in "Starting mic" for good.
    turn.hold(true, at: 300)
    turn.begin(.once, at: 300, access: access)
    turn.expire(at: 300 + ListenTurn.heldLimit)
    expect(turn.status == .failed && turn.mode == nil, "the hold has a hard bound")
    expect(turn.held, "ending a turn leaves the playback hold to the voice")
    turn.hold(false, at: 361)

    // After a failure, the click or the shortcut retries one request, which listens.
    expect(turn.clickMode == .once, "a retry after a failure listens once")
    turn.begin(turn.clickMode, at: 370, access: access)
    turn.engine(true, at: 370.3)
    expect(turn.status == .listening, "the retry listens")
    turn.final(empty: false)
    expect(turn.status == .off && turn.clickMode == .continuous, "and ends clean")

    // The listen request: a press while listening keeps it, typed words win, a grant is named.
    let decisions: [(Bool, Bool, MicStatus?, Bool, ListenTurn.Request)] = [
      (true, false, nil, false, .enable), (true, true, nil, true, .keep), (true, false, nil, true, .draft),
      (true, false, .microphone, false, .missing(.microphone)), (false, true, nil, false, .off),
      (false, false, .speech, false, .missing(.speech)), (true, true, .microphone, false, .missing(.microphone)),
    ]
    for (on, listening, missing, draft, want) in decisions {
      expect(ListenTurn.request(on: on, listening: listening, missing: missing, draft: draft) == want,
             "listen on=\(on) listening=\(listening) draft=\(draft) -> \(want)")
    }
    expect(ListenTurn.draftNotice.contains("Send or clear"), "a refused press says what to do")

    // The keep-on line is owed once per kept-on turn, at its first running engine, even when the
    // first start failed or the route changed before it ran. A once-turn never gets it.
    var keptOn = ListenTurn()
    keptOn.begin(.continuous, at: 500, access: access)
    expect(!keptOn.engine(false, at: 500.1), "a failed start owes no line")
    expect(keptOn.status == .paused, "the retry starts from a paused mic")
    expect(keptOn.engine(true, at: 501), "the retried start says the mic stays on")
    expect(!keptOn.engine(false, at: 510) && !keptOn.engine(true, at: 511), "a reply's pause does not say it again")
    keptOn.end()
    keptOn.begin(.continuous, at: 520, access: access)
    expect(keptOn.engine(true, at: 520.3), "a new kept-on turn says it again")
    keptOn.end()
    keptOn.begin(.once, at: 530, access: access)
    expect(!keptOn.engine(true, at: 530.3), "a once-turn never says the mic stays on")
    keptOn.end()

    // A mic kept on and paused by Persi's line is bounded, in either order of the two events:
    // a line end that never comes cannot leave "Mic paused" up for good.
    for lineFirst in [true, false] {
      keptOn.begin(.continuous, at: 600, access: access)
      keptOn.engine(true, at: 600.2)
      if lineFirst { keptOn.hold(true, at: 601); keptOn.engine(false, at: 601) }
      else { keptOn.engine(false, at: 601); keptOn.hold(true, at: 601) }
      keptOn.expire(at: 601 + ListenTurn.heldLimit - 0.1)
      expect(keptOn.status == .paused, "a long reply still keeps the mic on (line first: \(lineFirst))")
      keptOn.expire(at: 601 + ListenTurn.heldLimit)
      expect(keptOn.mode == nil && keptOn.status == .failed, "a lost line end turns a kept-on mic off (line first: \(lineFirst))")
      keptOn.hold(false, at: 700)
    }
    // After the line, a kept-on engine that never comes back fails like a first start.
    keptOn.begin(.continuous, at: 800, access: access)
    keptOn.hold(true, at: 800.1)
    keptOn.engine(false, at: 800.1)
    keptOn.hold(false, at: 810)
    keptOn.expire(at: 810 + ListenTurn.startLimit - 0.1)
    expect(keptOn.status == .paused, "the engine gets its start-up time after the line")
    keptOn.expire(at: 810 + ListenTurn.startLimit)
    expect(keptOn.mode == nil && keptOn.status == .failed, "then a kept-on mic that never restarts is off")
    // A device change with no line playing leaves a kept-on mic to its recovery, as before.
    keptOn.begin(.continuous, at: 900, access: access)
    keptOn.engine(true, at: 900.2)
    keptOn.engine(false, at: 901)
    expect(!keptOn.due(at: 2000), "a recovering kept-on mic has no deadline")
    keptOn.end()

    // A mic notice gives way to anything newer the line must show, and only to that.
    let keep = ListenTurn.keepOnNotice, draft = ListenTurn.draftNotice
    expect(CompanionLine.ends(keep, on: .state(.done, label: "Calendar is open.", was: .thinking, wasLabel: nil)),
           "a reply ends the keep-on line")
    expect(!CompanionLine.ends(keep, on: .state(.done, label: "Calendar is open.", was: .done, wasLabel: "Calendar is open.")),
           "a re-sent reply does not end it")
    expect(CompanionLine.ends(keep, on: .state(.waiting, label: nil, was: .working, wasLabel: nil))
           && CompanionLine.ends(keep, on: .state(.error, label: nil, was: .working, wasLabel: nil)),
           "a click Persi needs or an error ends it")
    expect(!CompanionLine.ends(keep, on: .state(.working, label: nil, was: .thinking, wasLabel: nil)),
           "Persi working does not end it")
    expect(CompanionLine.ends(keep, on: .words), "dictated words end it")
    expect(!CompanionLine.ends(keep, on: .draftGone), "clearing typed words does not end the keep-on line")
    expect(CompanionLine.ends(draft, on: .draftGone) && CompanionLine.ends(draft, on: .micOn),
           "clearing or sending the words, or the mic listening, ends the typed-words line")
    expect(CompanionLine.ends(keep, on: .warning) && CompanionLine.ends(draft, on: .warning), "a mic warning ends either line")
    expect(!CompanionLine.ends("Approved by you", on: .words) && !CompanionLine.ends("Text size 120 percent", on: .micOn)
           && !CompanionLine.ends("Approved by you", on: .warning), "other flashes keep their time")

    // The mic control names what a click does: in Voice Check it starts the mic once.
    expect(CompanionLine.micControl(practicing: true, on: false, retry: false).label == "Start microphone",
           "Voice Check never says the mic stays on")
    expect(CompanionLine.micControl(practicing: false, on: false, retry: false).label == "Keep microphone on"
           && CompanionLine.micControl(practicing: false, on: true, retry: false).label == "Turn microphone off"
           && CompanionLine.micControl(practicing: false, on: false, retry: true).label == "Try listening again",
           "and in a session what the click changes")
    for practicing in [true, false] { for on in [true, false] { for retry in [true, false] {
      expect(CompanionLine.micControl(practicing: practicing, on: on, retry: retry).label.count <= 24,
             "the mic menu item stays short")
    } } }

    // Esc: a listening mic turns off, and a click waiting on a grant is cancelled, so the grant
    // cannot turn the mic on afterwards.
    expect(ListenTurn.escape(listening: true, requested: true) == .end, "Esc ends listening")
    expect(ListenTurn.escape(listening: false, requested: true) == .cancel, "Esc cancels a mic waiting on a grant")
    expect(ListenTurn.escape(listening: false, requested: false) == .none, "Esc leaves an off mic alone")
    // Reproduce a setup launch, the first audio callback and the first final. The bar opens
    // expanded on launch, where the input field normally replaces the secondary line.
    var first = ListenTurn()
    expect(first.begin(.once, at: 0, access: access) && first.status == .starting, "consent waits for audio")
    first.engine(true, at: 2)
    first.expire(at: 7)
    expect(first.status == .listening && first.mode == .once, "still listening before the first word")
    first.heard(at: 7, words: true)
    first.final(empty: false)
    expect(first.mode == nil && first.status == .off, "a final ends capture before the action finishes")
    let next = CompanionLine.make(.init(state: .done, mic: first.status))
    expect(next.showsMicAction && next.detail.contains("click the mic"), "expanded bar keeps the next action visible")
    expect(first.begin(first.clickMode, at: 11, access: access) && first.mode == .continuous,
           "only an explicit mic click keeps listening after the first request")

    // The bar after a request: the mic is off, and it says how to speak again.
    for state in [CompanionState.done, .error, .idle] {
      let line = CompanionLine.make(.init(state: state, mic: .off))
      expect(line.title.hasSuffix("Mic off") && line.detail == MicStatus.off.detail && !line.detail.contains("Talk"),
             "\(state) with the mic off names the next step, never \"Talk\"")
    }
    expect(MicStatus.off.detail.contains("shortcut") && MicStatus.off.detail.contains("click the mic"),
           "the off hint names the shortcut and the mic")
    let reply = CompanionLine.make(.init(state: .done, override: "Calendar is open.", mic: .off))
    expect(!reply.showsMicAction && reply.title == "Done · Mic off" && reply.detail == "Calendar is open.", "a reply keeps its line")
    let kept = CompanionLine.make(.init(state: .done, notice: ListenTurn.keepOnNotice, mic: .continuous))
    expect(kept.title == "Done · Mic stays on" && kept.detail.contains("session ends"),
           "keeping the mic on says until when")
    let listening = CompanionLine.make(.init(state: .working, mic: .continuous))
    expect(listening.title.hasSuffix("Mic stays on"), "a kept-on mic stays named while Persi works")
    expect(MicStatus.continuous.detail.contains("Esc"), "and says how to end it")
    expect(MicStatus.off.invites(.done) && MicStatus.timeout.invites(.idle) && MicStatus.noSound.invites(.error),
           "the mic control stands out when it is the way to speak again")
    expect(!MicStatus.continuous.invites(.done) && !MicStatus.off.invites(.working) && !MicStatus.off.invites(.waiting),
           "and not while it listens or Persi works")

    // Persi's own voice: only a hold that no line and no tail explains is cleared.
    expect(LiveAgentSpeech.staleHold(speaking: true, tailPending: false, playing: false), "a lost line end is cleared")
    expect(!LiveAgentSpeech.staleHold(speaking: true, tailPending: true, playing: false), "the echo tail is kept")
    expect(!LiveAgentSpeech.staleHold(speaking: true, tailPending: false, playing: true), "a playing line is kept")
  }

  /// The bar ends a mic notice when newer words, a reply or a warning arrive. Offscreen: no window
  /// is ordered, and nothing listens or speaks.
  @MainActor
  static func micNotices() {
    let words = LiveCompanion()
    words.notice(ListenTurn.keepOnNotice)
    expect(words.line.detail == ListenTurn.keepOnNotice, "the keep-on line shows")
    words.setPartial("Open Cal", utterance: 1)
    expect(words.line.detail != ListenTurn.keepOnNotice, "dictated words replace the keep-on line")
    let reply = LiveCompanion()
    reply.setState("done", label: "Calendar is open.", transcript: nil, recipient: nil)
    reply.notice(ListenTurn.keepOnNotice)
    reply.setState("done", label: "Calendar is open.", transcript: nil, recipient: nil)
    expect(reply.line.detail == ListenTurn.keepOnNotice, "a re-sent reply leaves the keep-on line up")
    reply.setState("idle", label: "Which app?", transcript: nil, recipient: nil)
    expect(reply.line.detail == "Which app?", "a new question replaces it")
    let error = LiveCompanion()
    error.notice(ListenTurn.keepOnNotice)
    error.setState("error", label: nil, transcript: nil, recipient: nil)
    expect(error.line.tone == .warn && error.line.detail != ListenTurn.keepOnNotice, "an error keeps its warning")
    let draft = LiveCompanion()
    draft.notice(ListenTurn.draftNotice)
    draft.endNotice(on: .micOn)
    expect(draft.line.detail == ListenTurn.draftNotice, "the caller renders after ending a notice")
    draft.showMic(ListenTurn())
    expect(draft.line.detail != ListenTurn.draftNotice, "the next render drops the ended typed-words line")

    // "Show what Persi Jarvis heard" off: the person's words never show, partial or sent back.
    let shown = LiveCompanion()
    shown.setState("thinking", label: nil, transcript: "Open Calendar", recipient: nil)
    expect(shown.line.detail.contains("Open Calendar"), "the words show by default: \(shown.line.detail)")
    shown.setShowsHeard(false)
    expect(!shown.line.detail.contains("Open Calendar"), "turning it off clears the words shown")
    let hidden = LiveCompanion()
    hidden.setShowsHeard(false)
    hidden.setPartial("Open Calendar", utterance: 1)
    hidden.setState("thinking", label: nil, transcript: nil, recipient: nil)
    expect(!hidden.line.detail.contains("Open Calendar"), "a partial stays hidden: \(hidden.line.detail)")
    let sent = LiveCompanion()
    sent.setShowsHeard(false)
    sent.setState("thinking", label: nil, transcript: "Open Calendar", recipient: nil)
    expect(!sent.line.detail.contains("Open Calendar"), "a request sent back stays hidden")

    // A mic warning is newer than a mic notice: it shows with its tone, never behind the notice.
    let access: AgentPermissionMap = [.microphone: .granted, .speech: .granted]
    let silent = LiveCompanion()
    var kept = ListenTurn()
    kept.begin(.continuous, at: 1, access: access)
    kept.engine(true, at: 1.2)
    silent.showMic(kept)
    silent.setListening(true)
    silent.notice(ListenTurn.keepOnNotice)
    silent.setMicSilent(true)
    expect(silent.line.tone == .warn && silent.line.detail == CompanionLine.micSilent, "no audio shows over the keep-on line")
    let refused = LiveCompanion()
    refused.notice(ListenTurn.draftNotice)
    var denied = ListenTurn()
    denied.begin(.once, at: 1, access: [.microphone: .denied, .speech: .granted])
    refused.showMic(denied)
    expect(refused.line.tone == .warn && refused.line.detail == MicStatus.microphone.detail,
           "a refused mic shows over the typed-words line")
  }

  /// The endpoint and the recognizer read every buffer, the meter one in five: either is sound.
  @available(macOS 14, *)
  static func heardAfterZeros(_ dead: Float, access: AgentPermissionMap) {
    var turn = ListenTurn()
    turn.begin(.once, at: 100, access: access)
    turn.engine(true, at: 100)
    turn.level(dead, at: 100.1)
    turn.heard(at: 105.95, words: true)
    expect(!turn.due(at: 106.1), "words after a silent start are not a dead mic")
    turn.expire(at: 106.1)
    expect(turn.status == .words && turn.mode == .once, "the utterance keeps going")
    turn.end()
    turn.begin(.continuous, at: 110, access: access)
    turn.engine(true, at: 110)
    for tenth in 1...30 { turn.level(dead, at: 110 + Double(tenth) / 10) }
    turn.heard(at: 113)
    turn.final(empty: false)
    for tenth in 31...200 { turn.level(dead, at: 110 + Double(tenth) / 10) }
    expect(!turn.due(at: 130), "a mic that stays on and was heard is not dead")
    turn.end()
  }

  /// A spoken reply stops and restarts the engine on the same input: it has still sounded.
  @available(macOS 14, *)
  static func replyPause(_ dead: Float, access: AgentPermissionMap) {
    var turn = ListenTurn()
    turn.begin(.continuous, at: 0, access: access)
    turn.engine(true, at: 0)
    turn.level(-30, at: 0.5)
    turn.heard(at: 0.5, words: true)
    turn.final(empty: false)
    turn.engine(false, at: 2)
    turn.engine(true, at: 4)
    for tenth in 41...200 { turn.level(dead, at: Double(tenth) / 10) }
    expect(!turn.due(at: 20), "a pause after a spoken reply does not close the mic")
    turn.expire(at: 20)
    expect(turn.status == .continuous && turn.mode == .continuous, "the mic stays on")
    turn.end()
  }

  /// A gated or virtual mic sends zeros through a normal pause between sentences.
  @available(macOS 14, *)
  static func sentencePause(_ dead: Float, access: AgentPermissionMap) {
    var turn = ListenTurn()
    turn.begin(.continuous, at: 0, access: access)
    turn.engine(true, at: 0)
    turn.level(-65, at: 0.5)
    var changes = [Bool]()
    for tenth in 6...200 {
      if let silent = turn.level(dead, at: Double(tenth) / 10) { changes.append(silent) }
    }
    expect(changes.isEmpty && !turn.wentSilent, "a pause between sentences is not a stopped mic")
    expect(!turn.due(at: 20), "and does not close it")
    turn.end()
  }

  /// A route change or recovery may bring another device: whether it sounded starts again.
  @available(macOS 14, *)
  static func routeChange(_ dead: Float, access: AgentPermissionMap) {
    var turn = ListenTurn()
    turn.begin(.continuous, at: 0, access: access)
    turn.engine(true, at: 0)
    turn.level(-30, at: 0.5)
    turn.engine(false, at: 2)
    turn.rerouted()
    turn.engine(true, at: 3)
    for tenth in 31...91 { turn.level(dead, at: Double(tenth) / 10) }
    expect(turn.due(at: 9.1), "a new route that sends only zeros is dead")
    turn.expire(at: 9.1)
    expect(turn.status == .noSound, "and is named")
    // Words also end a warning the meter raised, so the pill and the desktop clear it.
    turn.begin(.continuous, at: 20, access: access)
    turn.engine(true, at: 20)
    turn.level(-30, at: 20.1)
    for tenth in 202...505 { turn.level(dead, at: Double(tenth) / 10) }
    expect(turn.wentSilent && turn.heard(at: 51) && !turn.wentSilent, "words clear the warning")
    turn.end()
  }
}
