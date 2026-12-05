import Foundation

// Shared wire primitives. Every other wire type builds on these.
//
// The server speaks Effect RPC over a WebSocket with the Schema JSON codec:
// one JSON value per UTF-8 text frame, `DateTimeUtc` as ISO strings with
// milliseconds, optional keys omitted (or null), extra keys ignored.

// MARK: - JSONValue

/// Any JSON value. Used for payloads the app does not model and for raw passthrough.
public enum JSONValue: Sendable, Hashable, Codable {
  case null
  case bool(Bool)
  case number(Double)
  case string(String)
  case array([JSONValue])
  case object([String: JSONValue])

  public init(from decoder: Decoder) throws {
    let c = try decoder.singleValueContainer()
    if c.decodeNil() { self = .null }
    else if let b = try? c.decode(Bool.self) { self = .bool(b) }
    else if let n = try? c.decode(Double.self) { self = .number(n) }
    else if let s = try? c.decode(String.self) { self = .string(s) }
    else if let a = try? c.decode([JSONValue].self) { self = .array(a) }
    else { self = .object(try c.decode([String: JSONValue].self)) }
  }

  public func encode(to encoder: Encoder) throws {
    var c = encoder.singleValueContainer()
    switch self {
    case .null: try c.encodeNil()
    case let .bool(b): try c.encode(b)
    case let .number(n):
      if n.rounded() == n, abs(n) < 1e15 { try c.encode(Int64(n)) } else { try c.encode(n) }
    case let .string(s): try c.encode(s)
    case let .array(a): try c.encode(a)
    case let .object(o): try c.encode(o)
    }
  }

  public subscript(key: String) -> JSONValue? {
    if case let .object(o) = self { return o[key] }
    return nil
  }

  public var stringValue: String? { if case let .string(s) = self { return s }; return nil }
  public var intValue: Int? { if case let .number(n) = self { return Int(n) }; return nil }
  public var boolValue: Bool? { if case let .bool(b) = self { return b }; return nil }
  public var isNull: Bool { if case .null = self { return true }; return false }

  /// Re-decode this value as a typed model.
  public func decode<T: Decodable>(_ type: T.Type = T.self) throws -> T {
    try WireCoding.decoder.decode(T.self, from: WireCoding.encoder.encode(self))
  }

  public static func from<T: Encodable>(_ value: T) throws -> JSONValue {
    try WireCoding.decoder.decode(JSONValue.self, from: WireCoding.encoder.encode(value))
  }
}

// MARK: - Open string enums

/// A string literal union the server may extend. Unknown values never fail a decode.
public protocol OpenStringEnum: RawRepresentable, Codable, Hashable, Sendable where RawValue == String {
  associatedtype Known: RawRepresentable & Sendable where Known.RawValue == String
}

public extension OpenStringEnum {
  var known: Known? { Known(rawValue: rawValue) }
  init(_ known: Known) { self.init(rawValue: known.rawValue)! }
  init(from decoder: Decoder) throws {
    self.init(rawValue: try decoder.singleValueContainer().decode(String.self))!
  }
  func encode(to encoder: Encoder) throws {
    var c = encoder.singleValueContainer()
    try c.encode(rawValue)
  }
}

// MARK: - Coding

public enum WireCoding {
  nonisolated(unsafe) static let isoFractional: ISO8601DateFormatter = {
    let f = ISO8601DateFormatter()
    f.formatOptions = [.withInternetDateTime, .withFractionalSeconds]
    return f
  }()

  nonisolated(unsafe) static let isoPlain: ISO8601DateFormatter = {
    let f = ISO8601DateFormatter()
    f.formatOptions = [.withInternetDateTime]
    return f
  }()

  private static let lock = NSLock()

  /// Fast lock-free parser for standard ISO-8601 UTC / offset timestamps
  /// (`YYYY-MM-DDTHH:MM:SS[.fff...][Z|±HH:MM]`). Falls back to `ISO8601DateFormatter`
  /// only for non-standard forms.
  public static func parseDate(_ s: String) -> Date? {
    if let fast = parseISO8601Fast(s) { return fast }
    lock.lock(); defer { lock.unlock() }
    return isoFractional.date(from: s) ?? isoPlain.date(from: s)
  }

  private static func parseISO8601Fast(_ s: String) -> Date? {
    let utf8 = s.utf8
    let count = utf8.count
    // Minimum valid: "YYYY-MM-DDTHH:MM:SSZ" (20 bytes)
    guard count >= 20 else { return nil }
    return s.utf8.withContiguousStorageIfAvailable { buf -> Date? in
      parseISO8601Bytes(buf)
    } ?? parseISO8601Bytes(Array(utf8))
  }

  private static func parseISO8601Bytes<C: RandomAccessCollection>(_ buf: C) -> Date? where C.Element == UInt8, C.Index == Int {
    let n = buf.count
    guard n >= 20 else { return nil }
    // Check separators: YYYY-MM-DD[T|t| ]HH:MM:SS
    guard buf[4] == 0x2D, buf[7] == 0x2D,
          buf[10] == 0x54 || buf[10] == 0x74 || buf[10] == 0x20,
          buf[13] == 0x3A, buf[16] == 0x3A else { return nil }

    @inline(__always) func digit(_ i: Int) -> Int? {
      let c = buf[i]
      guard c >= 0x30 && c <= 0x39 else { return nil }
      return Int(c - 0x30)
    }
    @inline(__always) func two(_ i: Int) -> Int? {
      guard let a = digit(i), let b = digit(i + 1) else { return nil }
      return a * 10 + b
    }
    @inline(__always) func four(_ i: Int) -> Int? {
      guard let a = two(i), let b = two(i + 2) else { return nil }
      return a * 100 + b
    }

    guard let year = four(0),
          let month = two(5), month >= 1 && month <= 12,
          let day = two(8), day >= 1 && day <= 31,
          let hour = two(11), hour <= 23,
          let minute = two(14), minute <= 59,
          let second = two(17), second <= 59 else { return nil }

    // Validate day against month length (including Gregorian leap years).
    let maxDay: Int
    switch month {
    case 2:
      let isLeap = (year % 4 == 0 && year % 100 != 0) || (year % 400 == 0)
      maxDay = isLeap ? 29 : 28
    case 4, 6, 9, 11:
      maxDay = 30
    default:
      maxDay = 31
    }
    guard day <= maxDay else { return nil }

    var idx = 19
    var fractional = 0.0
    if idx < n && (buf[idx] == 0x2E || buf[idx] == 0x2C) {
      idx += 1
      var scale = 0.1
      var digits = 0
      while idx < n, let d = digit(idx) {
        if digits < 9 {
          fractional += Double(d) * scale
          scale *= 0.1
        }
        digits += 1
        idx += 1
      }
      guard digits > 0 else { return nil }
    }

    guard idx < n else { return nil }
    var offsetSeconds = 0
    let tz = buf[idx]
    if tz == 0x5A || tz == 0x7A { // 'Z' or 'z'
      idx += 1
      guard idx == n else { return nil }
    } else if tz == 0x2B || tz == 0x2D { // '+' or '-'
      let sign = tz == 0x2B ? 1 : -1
      idx += 1
      guard idx + 2 <= n, let tzHour = two(idx), tzHour <= 23 else { return nil }
      idx += 2
      var tzMin = 0
      if idx < n {
        if buf[idx] == 0x3A { idx += 1 }
        guard idx + 2 == n, let m = two(idx), m <= 59 else { return nil }
        tzMin = m
      }
      offsetSeconds = sign * (tzHour * 3600 + tzMin * 60)
    } else {
      return nil
    }

    // Howard Hinnant days-from-civil (Gregorian days since 1970-01-01).
    let y = month <= 2 ? year - 1 : year
    let era = (y >= 0 ? y : y - 399) / 400
    let yoe = y - era * 400
    let mAdj = month + (month > 2 ? -3 : 9)
    let doy = (153 * mAdj + 2) / 5 + day - 1
    let doe = yoe * 365 + yoe / 4 - yoe / 100 + doy
    let days = Int64(era * 146_097 + doe - 719_468)

    let epochSeconds = days * 86_400 + Int64(hour * 3600 + minute * 60 + second - offsetSeconds)
    return Date(timeIntervalSince1970: Double(epochSeconds) + fractional)
  }

  /// Formats like JavaScript `Date.toISOString()`: UTC with milliseconds.
  public static func formatDate(_ d: Date) -> String {
    let t = d.timeIntervalSince1970
    guard t.isFinite else {
      lock.lock(); defer { lock.unlock() }
      return isoFractional.string(from: d)
    }
    let totalMs = Int64((t * 1000.0).rounded())
    var sec = totalMs / 1000
    var ms = Int(totalMs % 1000)
    if ms < 0 { ms += 1000; sec -= 1 }
    var days = sec / 86_400
    var rem = Int(sec % 86_400)
    if rem < 0 { rem += 86_400; days -= 1 }

    // Howard Hinnant civil-from-days.
    let z = days + 719_468
    let era = (z >= 0 ? z : z - 146_096) / 146_097
    let doe = Int(z - era * 146_097)
    let yoe = (doe - doe / 1460 + doe / 36_524 - doe / 146_096) / 365
    var year = Int(era) * 400 + yoe
    let doy = doe - (365 * yoe + yoe / 4 - yoe / 100)
    let mp = (5 * doy + 2) / 153
    let day = doy - (153 * mp + 2) / 5 + 1
    let month = mp + (mp < 10 ? 3 : -9)
    if month <= 2 { year += 1 }
    guard year >= 0 && year <= 9999 else {
      lock.lock(); defer { lock.unlock() }
      return isoFractional.string(from: d)
    }
    let hour = rem / 3600
    let minute = (rem % 3600) / 60
    let second = rem % 60
    return String(format: "%04d-%02d-%02dT%02d:%02d:%02d.%03dZ", year, month, day, hour, minute, second, ms)
  }

  public static var decoder: JSONDecoder {
    let d = JSONDecoder()
    d.dateDecodingStrategy = .custom { dec in
      let s = try dec.singleValueContainer().decode(String.self)
      guard let date = parseDate(s) else {
        throw DecodingError.dataCorrupted(.init(codingPath: dec.codingPath, debugDescription: "Unparseable date \(s)"))
      }
      return date
    }
    return d
  }

  public static var encoder: JSONEncoder {
    let e = JSONEncoder()
    e.dateEncodingStrategy = .custom { date, enc in
      var c = enc.singleValueContainer()
      try c.encode(formatDate(date))
    }
    e.outputFormatting = [.withoutEscapingSlashes]
    return e
  }
}

// MARK: - RPC envelopes

/// Request id chosen by the client and echoed by the server.
public typealias RpcRequestID = Int

/// Client to server frames.
public enum RpcClientMessage: Sendable, Encodable {
  case request(id: RpcRequestID, tag: String, payload: JSONValue)
  case ack(requestId: RpcRequestID)
  case interrupt(requestId: RpcRequestID)
  case ping

  enum K: String, CodingKey { case _tag, id, tag, payload, headers, requestId }

  public func encode(to encoder: Encoder) throws {
    var c = encoder.container(keyedBy: K.self)
    switch self {
    case let .request(id, tag, payload):
      try c.encode("Request", forKey: ._tag)
      try c.encode(id, forKey: .id)
      try c.encode(tag, forKey: .tag)
      try c.encode(payload, forKey: .payload)
      try c.encode([[String]](), forKey: .headers)
    case let .ack(requestId):
      try c.encode("Ack", forKey: ._tag)
      try c.encode(requestId, forKey: .requestId)
    case let .interrupt(requestId):
      try c.encode("Interrupt", forKey: ._tag)
      try c.encode(requestId, forKey: .requestId)
    case .ping:
      try c.encode("Ping", forKey: ._tag)
    }
  }
}

/// One entry of an Effect `Cause` in a failed exit.
public enum RpcCause: Sendable, Decodable {
  /// A typed error the handler declared (`_tag` names it, e.g. `ProjectWorkspaceError`).
  case fail(JSONValue)
  /// An unexpected defect, usually a message string.
  case die(JSONValue)
  case interrupt

  enum K: String, CodingKey { case _tag, error, defect }

  public init(from decoder: Decoder) throws {
    let c = try decoder.container(keyedBy: K.self)
    switch try c.decode(String.self, forKey: ._tag) {
    case "Fail": self = .fail(try c.decodeIfPresent(JSONValue.self, forKey: .error) ?? .null)
    case "Die": self = .die(try c.decodeIfPresent(JSONValue.self, forKey: .defect) ?? .null)
    default: self = .interrupt
    }
  }
}

public enum RpcExit: Sendable, Decodable {
  case success(JSONValue)
  case failure([RpcCause])

  enum K: String, CodingKey { case _tag, value, cause }

  public init(from decoder: Decoder) throws {
    let c = try decoder.container(keyedBy: K.self)
    if try c.decode(String.self, forKey: ._tag) == "Success" {
      self = .success(try c.decodeIfPresent(JSONValue.self, forKey: .value) ?? .null)
    } else {
      self = .failure(try c.decodeIfPresent([RpcCause].self, forKey: .cause) ?? [])
    }
  }
}

/// Server to client frames. Values stay raw JSON so the socket can route them
/// to the decoder registered for each request.
public enum RpcServerMessage: Sendable, Decodable {
  case chunk(requestId: RpcRequestID, values: [JSONValue])
  case exit(requestId: RpcRequestID, exit: RpcExit)
  case pong
  case defect(JSONValue)
  case unknown(String)

  enum K: String, CodingKey { case _tag, requestId, values, exit, defect }

  public init(from decoder: Decoder) throws {
    let c = try decoder.container(keyedBy: K.self)
    let tag = try c.decode(String.self, forKey: ._tag)
    switch tag {
    case "Chunk":
      self = .chunk(requestId: try Self.decodeId(c), values: try c.decode([JSONValue].self, forKey: .values))
    case "Exit":
      self = .exit(requestId: try Self.decodeId(c), exit: try c.decode(RpcExit.self, forKey: .exit))
    case "Pong": self = .pong
    case "Defect": self = .defect(try c.decodeIfPresent(JSONValue.self, forKey: .defect) ?? .null)
    default: self = .unknown(tag)
    }
  }

  private static func decodeId(_ c: KeyedDecodingContainer<K>) throws -> RpcRequestID {
    if let i = try? c.decode(Int.self, forKey: .requestId) { return i }
    // Effect may echo numeric ids as strings.
    let s = try c.decode(String.self, forKey: .requestId)
    guard let i = Int(s) else {
      throw DecodingError.dataCorruptedError(forKey: .requestId, in: c, debugDescription: "Non-numeric request id \(s)")
    }
    return i
  }
}

/// Decoded RPC server frame where `Chunk` items stay as raw UTF-8 JSON slices,
/// avoiding decoding large snapshots into `JSONValue` and re-encoding them.
public enum RpcDecodedServerFrame: Sendable {
  case rawChunk(requestId: RpcRequestID, rawValues: [Data])
  case message(RpcServerMessage)

  /// Parses one JSON object or an array of JSON objects from a WebSocket text frame.
  public static func decode(from data: Data) throws -> [RpcDecodedServerFrame] {
    if let scanned = RpcFrameScanner.scan(data) {
      return scanned
    }
    let decoder = WireCoding.decoder
    if let batch = try? decoder.decode([RpcServerMessage].self, from: data) {
      return batch.map(RpcDecodedServerFrame.message)
    }
    return [.message(try decoder.decode(RpcServerMessage.self, from: data))]
  }
}

/// Minimal iterative UTF-8 JSON scanner that extracts raw `values` slices from
/// Effect RPC `"Chunk"` envelopes without parsing their payloads into `JSONValue`.
private enum RpcFrameScanner {
  static func scan(_ data: Data) -> [RpcDecodedServerFrame]? {
    data.withUnsafeBytes { raw in
      guard let ptr = raw.bindMemory(to: UInt8.self).baseAddress else { return nil }
      let n = raw.count
      var i = 0
      skipWS(ptr, n, &i)
      guard i < n else { return nil }
      if ptr[i] == 0x5B { // '[' batch of frames
        i += 1
        skipWS(ptr, n, &i)
        var frames: [RpcDecodedServerFrame] = []
        if i < n && ptr[i] == 0x5D {
          i += 1
          skipWS(ptr, n, &i)
          return i == n ? frames : nil
        }
        while i < n {
          guard let frame = scanSingleObject(ptr, n, &i, data: data) else { return nil }
          frames.append(frame)
          skipWS(ptr, n, &i)
          guard i < n else { return nil }
          if ptr[i] == 0x2C { // ','
            i += 1
            skipWS(ptr, n, &i)
            continue
          }
          if ptr[i] == 0x5D { // ']'
            i += 1
            skipWS(ptr, n, &i)
            return i == n ? frames : nil
          }
          return nil
        }
        return nil
      } else if ptr[i] == 0x7B { // '{' single frame
        guard let frame = scanSingleObject(ptr, n, &i, data: data) else { return nil }
        skipWS(ptr, n, &i)
        return i == n ? [frame] : nil
      }
      return nil
    }
  }

  private static func scanSingleObject(_ ptr: UnsafePointer<UInt8>, _ n: Int, _ i: inout Int, data: Data) -> RpcDecodedServerFrame? {
    let objStart = i
    guard i < n && ptr[i] == 0x7B else { return nil }
    i += 1
    skipWS(ptr, n, &i)
    guard i < n else { return nil }
    if ptr[i] == 0x7D {
      i += 1
      return nil // empty object cannot be valid RpcServerMessage
    }

    var isChunk: Bool?
    var requestId: Int?
    var rawValues: [Data]?

    while i < n {
      guard let key = scanSimpleString(ptr, n, &i) else { return nil }
      skipWS(ptr, n, &i)
      guard i < n && ptr[i] == 0x3A else { return nil } // ':'
      i += 1
      skipWS(ptr, n, &i)
      guard i < n else { return nil }

      switch key {
      case "_tag":
        guard let tag = scanSimpleString(ptr, n, &i) else { return nil }
        if tag == "Chunk" {
          isChunk = true
        } else {
          // Non-chunk frame: skip to the end of this object and decode normally.
          i = objStart
          guard skipValue(ptr, n, &i) else { return nil }
          let slice = data.subdata(in: objStart..<i)
          guard let msg = try? WireCoding.decoder.decode(RpcServerMessage.self, from: slice) else { return nil }
          return .message(msg)
        }
      case "requestId":
        guard let id = scanRequestId(ptr, n, &i) else { return nil }
        requestId = id
      case "values":
        if isChunk == false {
          guard skipValue(ptr, n, &i) else { return nil }
        } else {
          guard let slices = scanArrayElementSlices(ptr, n, &i, data: data) else { return nil }
          rawValues = slices
        }
      default:
        guard skipValue(ptr, n, &i) else { return nil }
      }

      skipWS(ptr, n, &i)
      guard i < n else { return nil }
      if ptr[i] == 0x2C { // ','
        i += 1
        skipWS(ptr, n, &i)
        continue
      }
      if ptr[i] == 0x7D { // '}'
        i += 1
        if isChunk == true, let id = requestId, let values = rawValues {
          return .rawChunk(requestId: id, rawValues: values)
        }
        return nil
      }
      return nil
    }
    return nil
  }

  private static func scanArrayElementSlices(_ ptr: UnsafePointer<UInt8>, _ n: Int, _ i: inout Int, data: Data) -> [Data]? {
    guard i < n && ptr[i] == 0x5B else { return nil } // '['
    i += 1
    skipWS(ptr, n, &i)
    var slices: [Data] = []
    if i < n && ptr[i] == 0x5D {
      i += 1
      return slices
    }
    while i < n {
      let elemStart = i
      guard skipValue(ptr, n, &i) else { return nil }
      slices.append(data.subdata(in: elemStart..<i))
      skipWS(ptr, n, &i)
      guard i < n else { return nil }
      if ptr[i] == 0x2C {
        i += 1
        skipWS(ptr, n, &i)
        continue
      }
      if ptr[i] == 0x5D {
        i += 1
        return slices
      }
      return nil
    }
    return nil
  }

  /// Scans an ASCII string with no backslash escapes (used for `_tag` and top-level keys).
  private static func scanSimpleString(_ ptr: UnsafePointer<UInt8>, _ n: Int, _ i: inout Int) -> String? {
    guard i < n && ptr[i] == 0x22 else { return nil } // '"'
    i += 1
    let start = i
    while i < n {
      let c = ptr[i]
      if c == 0x22 {
        let str = String(decoding: UnsafeBufferPointer(start: ptr + start, count: i - start), as: UTF8.self)
        i += 1
        return str
      }
      if c == 0x5C || c < 0x20 { return nil } // fall back on escapes/control chars
      i += 1
    }
    return nil
  }

  private static func scanRequestId(_ ptr: UnsafePointer<UInt8>, _ n: Int, _ i: inout Int) -> Int? {
    guard i < n else { return nil }
    if ptr[i] == 0x22 {
      guard let s = scanSimpleString(ptr, n, &i) else { return nil }
      return Int(s)
    }
    var sign = 1
    if ptr[i] == 0x2D { sign = -1; i += 1 }
    let start = i
    var value = 0
    while i < n {
      let c = ptr[i]
      guard c >= 0x30 && c <= 0x39 else { break }
      let (mul, o1) = value.multipliedReportingOverflow(by: 10)
      let (add, o2) = mul.addingReportingOverflow(Int(c - 0x30))
      if o1 || o2 { return nil }
      value = add
      i += 1
    }
    guard i > start else { return nil }
    return sign * value
  }

  @inline(__always)
  private static func skipWS(_ ptr: UnsafePointer<UInt8>, _ n: Int, _ i: inout Int) {
    while i < n {
      let c = ptr[i]
      if c == 0x20 || c == 0x09 || c == 0x0A || c == 0x0D { i += 1 } else { break }
    }
  }

  /// Iteratively skips any valid JSON value.
  private static func skipValue(_ ptr: UnsafePointer<UInt8>, _ n: Int, _ i: inout Int) -> Bool {
    guard i < n else { return false }
    let first = ptr[i]
    if first == 0x22 { return skipString(ptr, n, &i) }
    if first != 0x7B && first != 0x5B {
      // Primitive: number, true, false, null.
      while i < n {
        let c = ptr[i]
        if c == 0x2C || c == 0x5D || c == 0x7D || c == 0x20 || c == 0x09 || c == 0x0A || c == 0x0D { break }
        i += 1
      }
      return true
    }
    var depth = 0
    while i < n {
      let c = ptr[i]
      if c == 0x22 {
        guard skipString(ptr, n, &i) else { return false }
        continue
      }
      if c == 0x7B || c == 0x5B {
        depth += 1
      } else if c == 0x7D || c == 0x5D {
        depth -= 1
        i += 1
        if depth == 0 { return true }
        continue
      }
      i += 1
    }
    return false
  }

  @inline(__always)
  private static func skipString(_ ptr: UnsafePointer<UInt8>, _ n: Int, _ i: inout Int) -> Bool {
    i += 1 // skip opening '"'
    while i < n {
      let c = ptr[i]
      if c == 0x22 { i += 1; return true }
      if c == 0x5C { i += 2; continue }
      i += 1
    }
    return false
  }
}

// MARK: - Typed server errors

/// A failure the UI can explain. Built from an `RpcCause` list.
public struct ServerError: Error, Sendable, Hashable, CustomStringConvertible {
  public enum Kind: Sendable, Hashable {
    /// Token lacks a scope, e.g. `orchestration:operate`.
    case authorization(requiredScope: String?)
    /// Command rejected by the orchestrator.
    case dispatch(commandType: String?)
    /// `ProjectWorkspaceError` with its `code` (paused, archived, model_required, busy, ...).
    case projectWorkspace(code: String)
    case projectMutation
    case serverSettings
    /// Some other typed error, identified by its `_tag`.
    case other(tag: String)
    case defect
    case interrupted
  }

  public let kind: Kind
  public let message: String
  public let raw: JSONValue

  public init(kind: Kind, message: String, raw: JSONValue = .null) {
    self.kind = kind
    self.message = message
    self.raw = raw
  }

  public var description: String { message }

  public static func from(causes: [RpcCause]) -> ServerError {
    for cause in causes {
      switch cause {
      case let .fail(error):
        let tag = error["_tag"]?.stringValue ?? "UnknownError"
        // A tagged error's `message` is a getter, so it never crosses the wire:
        // a Team rules refusal travels in its own field.
        let message = error["teamRulesRefusal"]?["message"]?.stringValue ?? error["teamRulesMessage"]?.stringValue ?? error["message"]?.stringValue
        switch tag {
        case "EnvironmentAuthorizationError":
          let scope = error["requiredScope"]?.stringValue
          return ServerError(kind: .authorization(requiredScope: scope), message: message ?? "This machine did not grant the app permission for that.", raw: error)
        case "OrchestrationV2DispatchCommandError":
          return ServerError(kind: .dispatch(commandType: error["commandType"]?.stringValue), message: message ?? "The machine rejected the command.", raw: error)
        case "ProjectWorkspaceError":
          let code = error["code"]?.stringValue ?? "unknown"
          // `provider_unavailable` may name the provider and why; older servers send only the code.
          let text = error["detail"]?.stringValue ?? ProjectWorkspaceErrorText.message(for: code)
          return ServerError(kind: .projectWorkspace(code: code), message: text, raw: error)
        case "ProjectMutationError":
          return ServerError(kind: .projectMutation, message: message ?? "The project could not be saved.", raw: error)
        case "ServerSettingsError":
          return ServerError(kind: .serverSettings, message: message ?? "The setting could not be saved.", raw: error)
        case "AccessRequestError":
          return ServerError(kind: .other(tag: tag), message: AccessRequestErrorText.message(for: error["reason"]?.stringValue), raw: error)
        default:
          return ServerError(kind: .other(tag: tag), message: message ?? tag, raw: error)
        }
      case let .die(defect):
        let text = defect.stringValue ?? defect["message"]?.stringValue ?? "The machine hit an unexpected error."
        return ServerError(kind: .defect, message: text, raw: defect)
      case .interrupt:
        continue
      }
    }
    return ServerError(kind: .interrupted, message: "The request was cancelled.")
  }
}

/// User-facing text for `ProjectWorkspaceError.code`, used when the server sends no `detail`.
public enum ProjectWorkspaceErrorText {
  public static func message(for code: String) -> String {
    switch code {
    case "not_found": "This project no longer exists on that machine."
    case "conflict": "Someone else changed this project. Reload and try again."
    case "paused": "This project is paused. Resume it to send messages."
    case "archived": "This project is archived."
    case "model_required": "Choose a model for the coordinator first."
    case "unsupported_provider": "The coordinator's provider is not available on that machine."
    case "busy": "The coordinator is busy. Try again in a moment."
    case "transferred": "This project moved to another machine."
    case "update_in_progress": "That machine is updating. Try again shortly."
    case "invalid_coordinator": "The coordinator thread is in a bad state on that machine."
    case "invalid": "The project memory name or content is invalid, or the project is at its memory limit."
    case "empty_message": "Enter a message or attach a file first."
    case "invalid_attachments": "These attachments cannot be sent. Attach the files again and retry."
    case "attachment_unavailable": "These uploaded files have expired. Attach them again and retry."
    case "attachment_limit": "The attachments exceed the message limits. Send fewer or smaller files."
    case "invalid_source_thread": "The selected worker is no longer in this project. Choose a current thread."
    case "provider_unavailable": "The coordinator's model can't run on that machine. Choose another coordinator model, or set up its provider there in Settings > Providers."
    case "coordinator_tools_required": "This model can't call tools to coordinate work. Choose a coordinator model with tool support."
    case "operation_failed": "That didn't work on the machine. Reload and try again."
    case "moving": "This project is moving to another machine. Try again when the move finishes."
    default: "The project could not do that (\(code))."
    }
  }
}
