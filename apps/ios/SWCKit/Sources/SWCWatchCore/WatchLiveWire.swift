import Foundation
import SWCWire

/// Starts and ends always use the original format. An older Watch ignores
/// the extra key beside "started". Only exchanges can opt into version 2.
public enum WatchLiveWire {
  private struct Offer: Decodable { var watchVersion: Int? }
  private struct Request: Codable { var number: Int; var packet: WatchLivePacket }
  private struct Response: Codable { var number: Int; var answer: WatchLiveAnswer }
  private static let prefix = Data("WLV2".utf8)

  private static func encode<T: Encodable>(_ value: T) throws -> Data {
    let encoder = PropertyListEncoder()
    encoder.userInfo[watchBinaryPCM] = true
    return prefix + (try encoder.encode(value))
  }

  private static func decode<T: Decodable>(_ type: T.Type, _ data: Data) throws -> T {
    guard data.starts(with: prefix) else { throw LiveUnavailable.phoneIncompatible }
    let decoder = PropertyListDecoder()
    decoder.userInfo[watchBinaryPCM] = true
    return try decoder.decode(type, from: data.dropFirst(prefix.count))
  }

  public static func offered(_ data: Data) -> Bool {
    (try? PropertyListDecoder().decode(Offer.self, from: data).watchVersion) == 2
  }

  public static func request(_ packet: WatchLivePacket, number: Int?) throws -> Data {
    if case .exchange = packet, let number { return try encode(Request(number: number, packet: packet)) }
    return try PropertyListEncoder().encode(packet)
  }

  public static func read(_ data: Data) throws -> (WatchLivePacket, Int?) {
    if data.starts(with: prefix) {
      let request = try decode(Request.self, data)
      guard case .exchange = request.packet, request.number >= 0 else { throw LiveUnavailable.phoneIncompatible }
      return (request.packet, request.number)
    }
    return (try PropertyListDecoder().decode(WatchLivePacket.self, from: data), nil)
  }

  public static func reply(_ answer: WatchLiveAnswer, number: Int?) throws -> Data {
    if let number { return try encode(Response(number: number, answer: answer)) }
    let bytes = try PropertyListEncoder().encode(answer)
    guard case .started = answer,
          var root = try PropertyListSerialization.propertyList(from: bytes, format: nil) as? [String: Any] else { return bytes }
    root["watchVersion"] = 2
    return try PropertyListSerialization.data(fromPropertyList: root, format: .binary, options: 0)
  }

  public static func answer(_ data: Data, number: Int?) throws -> WatchLiveAnswer {
    guard let number else { return try PropertyListDecoder().decode(WatchLiveAnswer.self, from: data) }
    let response = try decode(Response.self, data)
    guard number == response.number else { throw LiveUnavailable.phoneIncompatible }
    return response.answer
  }
}
