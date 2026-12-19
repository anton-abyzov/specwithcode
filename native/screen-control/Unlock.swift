// The unlock line and the typing of the password at the session's own lock screen (1958, D-19),
// kept free of AppKit, Carbon and event posting so `GateTests.swift` can run it with what is on
// screen stubbed. main.swift reads the keyboard layout, posts the events and keeps the timers.
//
// The password never becomes a String, a Data or a JSON value here: the line is matched and
// decoded from its raw bytes into a 256-byte buffer the caller owns and zeroes, and the typer
// reads one scalar at a time from that buffer.

import Foundation

/// The unlock record's size and its longest password, in bytes (`SCREEN_SHARE_UNLOCK_RECORD_BYTES`
/// and `SCREEN_SHARE_UNLOCK_MAX_BYTES` in the app): byte 0 is the UTF-8 length, then the password,
/// then zeros.
let unlockRecordBytes = 256
let unlockMaxBytes = 200

/// The unlock line is exactly `{"t":"unlock","h":"` + 512 lowercase hex characters (the record) +
/// `"}` + a newline: `unlockLineBytes` bytes. The reader matches it before anything parses a line.
let unlockLinePrefix: [UInt8] = Array(#"{"t":"unlock","h":""#.utf8)
let unlockLineSuffix: [UInt8] = Array(#""}"#.utf8)
let unlockLineBytes = unlockLinePrefix.count + 2 * unlockRecordBytes + unlockLineSuffix.count + 1

/// Match the command name on the raw line before the JSON reader sees any payload.
/// The bridge emits compact JSON. Even a malformed line with whitespace or a missing
/// command name must not take its hex field through JSONSerialization.
func mentionsUnlock(_ line: UnsafeRawBufferPointer) -> Bool {
  for start in line.indices where line[start] == 0x22 && start + 2 < line.count && line[start + 2] == 0x22 {
    let key = line[start + 1]
    guard key == 0x74 || key == 0x68 else { continue } // "t" or "h"
    var index = start + 3
    while index < line.count && (line[index] == 32 || line[index] == 9 || line[index] == 13) { index += 1 }
    guard index < line.count, line[index] == 0x3A else { continue }
    if key == 0x68 { return true }
    index += 1
    while index < line.count && (line[index] == 32 || line[index] == 9 || line[index] == 13) { index += 1 }
    if line[index...].starts(with: #""unlock""#.utf8) { return true }
  }
  return false
}

/// Whether a line (without its newline) has the unlock line's exact length, prefix and suffix.
func isUnlockLine(_ line: UnsafeRawBufferPointer) -> Bool {
  guard line.count == unlockLineBytes - 1 else { return false }
  for index in 0..<unlockLinePrefix.count where line[index] != unlockLinePrefix[index] { return false }
  let tail = line.count - unlockLineSuffix.count
  for index in 0..<unlockLineSuffix.count where line[tail + index] != unlockLineSuffix[index] {
    return false
  }
  return true
}

/// One lowercase hex digit's value, or nil.
func hexNibble(_ byte: UInt8) -> UInt8? {
  switch byte {
  case 0x30...0x39: return byte - 0x30
  case 0x61...0x66: return byte - 0x61 + 10
  default: return nil
  }
}

/// Zeroes memory so the compiler cannot drop the write (`memset_s`).
func wipeBytes(_ buffer: UnsafeMutableRawBufferPointer) {
  guard let base = buffer.baseAddress, buffer.count > 0 else { return }
  _ = memset_s(base, buffer.count, 0, buffer.count)
}

/// Decodes the unlock line into `secret` (at least `unlockRecordBytes` long) and returns the
/// password's length, or nil when the line is malformed: wrong shape, a character that is not
/// lowercase hex, a length outside 1 to 200, padding that is not zero, or a password that is not
/// UTF-8 text without control characters. On nil `secret` is all zeros.
func decodeUnlockLine(_ line: UnsafeRawBufferPointer, into secret: UnsafeMutableRawBufferPointer) -> Int? {
  guard secret.count >= unlockRecordBytes, isUnlockLine(line) else {
    wipeBytes(secret)
    return nil
  }
  let start = unlockLinePrefix.count
  for index in 0..<unlockRecordBytes {
    guard let high = hexNibble(line[start + 2 * index]), let low = hexNibble(line[start + 2 * index + 1])
    else {
      wipeBytes(secret)
      return nil
    }
    secret[index] = high << 4 | low
  }
  let length = Int(secret[0])
  var padded = true
  if length >= 1 && length <= unlockMaxBytes {
    for index in (1 + length)..<unlockRecordBytes where secret[index] != 0 { padded = false }
  }
  guard length >= 1, length <= unlockMaxBytes, padded,
    unlockPasswordIsText(UnsafeRawBufferPointer(secret), length: length)
  else {
    wipeBytes(secret)
    return nil
  }
  return length
}

/// The next scalar of the password at byte `offset` of the record, and its width in bytes; nil for
/// bytes that are not UTF-8. Decodes in place: nothing is copied out of the record.
func unlockScalar(_ secret: UnsafeRawBufferPointer, offset: Int, end: Int) -> (scalar: UInt32, width: Int)? {
  guard offset < end, end <= secret.count else { return nil }
  var iterator = UnsafeRawBufferPointer(rebasing: secret[offset..<end]).makeIterator()
  var decoder = UTF8()
  switch decoder.decode(&iterator) {
  case .scalarValue(let scalar): return (scalar.value, UTF8.width(scalar))
  default: return nil
  }
}

/// Whether the password is UTF-8 with no control character: a Return or Tab inside it would
/// submit or move focus at the lock screen halfway through.
func unlockPasswordIsText(_ secret: UnsafeRawBufferPointer, length: Int) -> Bool {
  var offset = 1
  let end = 1 + length
  while offset < end {
    guard let (scalar, width) = unlockScalar(secret, offset: offset, end: end),
      scalar >= 0x20, scalar != 0x7F, !(0x80...0x9F).contains(scalar)
    else { return false }
    offset += width
  }
  return true
}

/// The inverse gate (AC-61): the unlock handler types only into the session's own lock screen,
/// read positively: the session read, on the console, logged in, the lock key set, and the login
/// window in front. A screen saver in front or anything else stops it.
func unlockGateOpen(_ facts: ScreenFacts) -> Bool {
  facts.sessionReadable && facts.onConsole && facts.loginDone && facts.screenLocked == true
    && facts.front == "com.apple.loginwindow"
}

/// Whether the Mac reads unlocked after Return: the session read, on the console and the lock
/// key false. An unreadable session never counts as unlocked.
func unlockedNow(_ facts: ScreenFacts) -> Bool {
  facts.sessionReadable && facts.onConsole && facts.loginDone && facts.screenLocked == false
}

/// Where a character goes on the keyboard: a key code and the flags it is posted with.
struct UnlockKey: Equatable {
  let code: UInt16
  let flags: UInt64
}

/// The modifier states the layout is read with (Carbon modifier bits >> 8, as `UCKeyTranslate`
/// takes them) and the flags each is posted with: none, Shift, Option.
let unlockLayoutModifiers: [(state: UInt32, flags: UInt64)] = [
  (0, 0),
  (0x02, modifierBits["ShiftLeft"]!),
  (0x08, modifierBits["AltLeft"]!),
]

/// The key codes read for characters: the main block (letters, digits, punctuation, Space) and
/// the two JIS keys. The keypad is left out, so a digit or a sign goes by its main key.
func unlockLayoutCodeUsable(_ code: UInt16) -> Bool {
  (code <= 0x32 && code != 0x24 && code != 0x30) || code == 0x5D || code == 0x5E
}

/// The character map from a layout: for each scalar the first key and modifier state that types
/// it, keys in code order within each state, states in `unlockLayoutModifiers` order. `translate`
/// gives what a key types under a state (one scalar, or nil). Control characters are left out.
func buildUnlockMap(translate: (_ code: UInt16, _ state: UInt32) -> UInt32?) -> [UInt32: UnlockKey] {
  var map: [UInt32: UnlockKey] = [:]
  for modifier in unlockLayoutModifiers {
    for code in UInt16(0)..<128 where unlockLayoutCodeUsable(code) {
      guard let scalar = translate(code, modifier.state), scalar >= 0x20, scalar != 0x7F, map[scalar] == nil
      else { continue }
      map[scalar] = UnlockKey(code: code, flags: modifier.flags)
    }
  }
  return map
}

/// One stroke, always posted as a down and up pair by the caller.
enum UnlockStroke: Equatable {
  case key(UnlockKey)
  case unicode(UInt32)
  static let backspace = UnlockStroke.key(UnlockKey(code: 0x33, flags: 0))
  static let enter = UnlockStroke.key(UnlockKey(code: 0x24, flags: 0))
}

enum UnlockProgress: Equatable {
  case wait(Double)
  case success
  case failure(String)
}

/// One run on the main queue. Each call can emit at most one stroke. The main run loop gets a
/// turn to refresh the front app before the next one. Time is monotonic and measured from the
/// instant the reader received the record, including any wait in the queue.
final class UnlockRun {
  private enum Stage { case waking, clearing, typing, checking }
  private var stage = Stage.waking
  private var clears = 32
  private var offset = 1
  private var checkUntil = 0.0
  private let began: Double
  private let secret: UnlockSecret
  private(set) var result: UnlockProgress?
  private var layout: [UInt32: UnlockKey] = [:]

  init(_ secret: UnlockSecret, at: Double) {
    self.secret = secret
    began = at
  }

  private func finish(_ outcome: UnlockProgress) -> UnlockProgress {
    secret.wipe()
    result = outcome
    return outcome
  }

  @discardableResult
  func abort(_ reason: String) -> UnlockProgress {
    result ?? finish(.failure(reason))
  }

  func advance(
    now: Double, allowed: Bool, capsLock: Bool, facts: ScreenFacts,
    readLayout: () -> [UInt32: UnlockKey], post: (UnlockStroke) -> Bool
  ) -> UnlockProgress {
    if let result { return result }
    let elapsed = now - began
    guard elapsed < 10 else { return abort("timeout") }
    if stage == .checking {
      if unlockedNow(facts) {
        // Dispatch can deliver the last poll late. Past five seconds we cannot
        // attribute the unlock to this submission, but the Mac is no longer
        // locked. Report the non-counting result and let the gate report the transition.
        return now <= checkUntil ? finish(.success) : abort("not_lock_screen")
      }
      if lockState(facts) == "locked" { return abort("changed") }
      if now >= checkUntil { return abort("still_locked") }
      return .wait(min(0.1, checkUntil - now))
    }
    guard allowed else { return abort(stage == .waking ? "not_lock_screen" : "changed") }
    if capsLock { return abort("caps_lock") }
    if stage == .waking {
      guard lockState(facts) == "lock_screen" else { return abort("changed") }
      guard elapsed < 2 else { return abort("not_lock_screen") }
      if !unlockGateOpen(facts) { return .wait(min(0.05, 2 - elapsed)) }
      // Backspace opens the collapsed field. Escape could switch to the user picker.
      guard post(.backspace) else { return abort("changed") }
      stage = .clearing
      layout = readLayout()
      return .wait(0.3)
    }

    // No further character or Return after the session, grant or front application changes.
    guard unlockGateOpen(facts) else { return abort("changed") }
    if stage == .clearing {
      guard post(.backspace) else { return abort("changed") }
      clears -= 1
      if clears == 0 { stage = .typing }
      return .wait(0.001)
    }
    let end = 1 + Int(secret.view[0])
    if offset == end {
      guard post(.enter) else { return abort("changed") }
      secret.wipe()
      stage = .checking
      checkUntil = now + 5
      return .wait(0.1)
    }
    guard let (scalar, width) = unlockScalar(secret.view, offset: offset, end: end) else {
      return abort("malformed")
    }
    let stroke = layout[scalar].map(UnlockStroke.key) ?? .unicode(scalar)
    guard post(stroke) else { return abort("changed") }
    offset += width
    // Reserve five seconds for macOS to report the result, even for a 200-byte record.
    return .wait(min(0.02, max(0.001, (4.8 - elapsed) / Double(end - offset + 1))))
  }
}

/// The reply to an unlock line: only whether it worked and a fixed reason, never anything from
/// the line.
func unlockReply(ok: Bool, reason: String? = nil) -> [String: Any] {
  var reply: [String: Any] = ["t": "unlock", "ok": ok]
  if let reason { reply["reason"] = reason }
  return reply
}

/// The reply to `lock_state`: the lock key (null when the session cannot be read or the key is
/// not a number) and whether the gate reads the session's own lock screen.
func lockStateReply(_ facts: ScreenFacts) -> [String: Any] {
  let valid = facts.sessionReadable && facts.onConsole && facts.loginDone
  let key: Any = valid ? (facts.screenLocked.map { $0 as Any } ?? NSNull()) : NSNull()
  return ["t": "lock_state", "screenLocked": key, "lockScreen": lockState(facts) == "lock_screen"]
}

/// The 256-byte buffer one unlock record lives in, zeroed with `memset_s` and freed on every
/// exit. Made by the stdin reader, then used and wiped on the main queue only.
final class UnlockSecret: @unchecked Sendable {
  let bytes: UnsafeMutableRawBufferPointer

  init() {
    bytes = UnsafeMutableRawBufferPointer.allocate(byteCount: unlockRecordBytes, alignment: 1)
    wipeBytes(bytes)
  }

  var view: UnsafeRawBufferPointer { UnsafeRawBufferPointer(bytes) }

  func wipe() {
    wipeBytes(bytes)
  }

  deinit { wipe(); bytes.deallocate() }
}

/// An unlock line travels in a single owned, wipeable buffer. Normal commands alone go to
/// JSONSerialization. The reader never hands out a slice of its reusable line or input chunk.
enum ControlLine {
  case command(Data)
  case unlock(UnlockSecret)
  case malformed
}

final class ControlLineReader {
  private let line: UnsafeMutableRawBufferPointer
  private var used = 0
  private var overflow = false

  init(limit: Int = 128 * 1024) {
    line = .allocate(byteCount: limit, alignment: 1)
  }

  deinit { wipeBytes(line); line.deallocate() }

  private func readLine() -> ControlLine? {
    defer {
      wipeBytes(UnsafeMutableRawBufferPointer(rebasing: line[..<used]))
      used = 0
      overflow = false
    }
    guard used > 0 else { return nil }
    let raw = UnsafeRawBufferPointer(rebasing: line[..<used])
    if mentionsUnlock(raw) {
      guard !overflow else { return .malformed }
      let secret = UnlockSecret()
      guard decodeUnlockLine(raw, into: secret.bytes) != nil else { return .malformed }
      return .unlock(secret)
    }
    return overflow ? nil : .command(Data(raw))
  }

  func consume(_ chunk: UnsafeMutableRawBufferPointer, receive: (ControlLine) -> Void) {
    for index in chunk.indices {
      let byte = chunk[index]
      chunk[index] = 0
      if byte == 0x0A {
        if let message = readLine() { receive(message) }
      } else if used < line.count {
        line[used] = byte
        used += 1
      } else {
        overflow = true
      }
    }
    wipeBytes(chunk)
  }
}

/// A successful unlock arms a local fallback independent of host config. Only an explicit
/// leave_unlocked clears that fallback. Remember a submitted Return too, in case the pipe
/// closes between submission and the first observation of the unlocked desktop.
struct ExitRelock {
  private(set) var armed = false
  private var allowedWhileLocked = false
  private var pendingUntil = -Double.infinity

  mutating func submittedReturn(now: Double) { pendingUntil = now + 5 }
  mutating func unlocked() { armed = true; pendingUntil = -Double.infinity }
  mutating func clear() { self = ExitRelock() }

  mutating func observe(_ facts: ScreenFacts, allowed: Bool) {
    if allowed && allowedWhileLocked && unlockedNow(facts) { unlocked() }
    allowedWhileLocked = allowed && facts.screenLocked == true && lockState(facts) == "lock_screen"
  }

  func waitingForResult(now: Double, facts: ScreenFacts) -> Bool {
    now <= pendingUntil && facts.screenLocked == true && lockState(facts) == "lock_screen"
  }

  func needed(config: LockConfig, now: Double, facts: ScreenFacts) -> Bool {
    let responsible = armed || allowedWhileLocked || now <= pendingUntil || config.relockOnExit
    return responsible && unlockedNow(facts) && lockState(facts) != "locked"
  }
}
