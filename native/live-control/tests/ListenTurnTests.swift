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
  }
}
