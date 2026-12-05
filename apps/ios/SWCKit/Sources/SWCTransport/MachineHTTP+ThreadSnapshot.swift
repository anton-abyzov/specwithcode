import Foundation
import SWCWire

/// Result of `GET /api/orchestration/threads/:threadId/bounded`.
public enum BoundedThreadSnapshotResponse: Sendable {
  case snapshot(ThreadSnapshot, etag: String?)
  case notModified(etag: String?)
  case missing
  case unsupported
}

extension MachineHTTP {
  /// Fetches a compact, bounded thread snapshot over HTTP with optional `If-None-Match`
  /// validation so warm opens can short-circuit on `304 Not Modified`.
  public func threadBoundedSnapshot(
    threadId: String,
    credential: ConnectDevicesCredential,
    at httpBase: URL,
    ifNoneMatch: String? = nil,
    maxUserTurns: Int = 5,
    maxTurnItems: Int = 150,
    compact: Bool = true
  ) async throws -> BoundedThreadSnapshotResponse {
    var queryItems = [
      URLQueryItem(name: "boundLongTurns", value: "1"),
      URLQueryItem(name: "maxUserTurns", value: String(maxUserTurns)),
      URLQueryItem(name: "maxTurnItems", value: String(maxTurnItems)),
    ]
    if compact {
      queryItems.append(URLQueryItem(name: "compact", value: "1"))
    }
    var request = try makeThreadRequest(
      httpBase,
      threadId: threadId,
      suffix: "bounded",
      queryItems: queryItems,
      timeout: requestTimeout
    )
    request.httpMethod = "GET"
    request.setValue("gzip", forHTTPHeaderField: "Accept-Encoding")
    request.setValue(String(OrchestrationProtocol.version), forHTTPHeaderField: OrchestrationProtocol.header)
    if let ifNoneMatch, !ifNoneMatch.isEmpty {
      request.setValue(ifNoneMatch, forHTTPHeaderField: "If-None-Match")
    }
    try applyCredential(credential, to: &request)

    let (data, http) = try await performRaw(request, timeout: requestTimeout)
    let etag = http.value(forHTTPHeaderField: "ETag")
    switch http.statusCode {
    case 200..<300:
      do {
        let snapshot = try WireCoding.decoder.decode(ThreadSnapshot.self, from: data)
        return .snapshot(snapshot, etag: etag)
      } catch {
        throw TransportError.invalidResponse("Could not decode bounded thread snapshot: \(error.localizedDescription)")
      }
    case 304:
      return .notModified(etag: etag ?? ifNoneMatch)
    case 404:
      return Self.isResourceNotFoundBody(data) ? .missing : .unsupported
    case 405, 501:
      return .unsupported
    case 401:
      throw TransportError.needsRepair
    default:
      throw TransportError.http(status: http.statusCode, code: nil)
    }
  }

  /// Fetches an older page of thread history using the cursor returned by the bounded
  /// snapshot or a previous history page.
  public func threadHistoryPage(
    threadId: String,
    cursor: String,
    limit: Int? = nil,
    credential: ConnectDevicesCredential,
    at httpBase: URL
  ) async throws -> ThreadHistoryPage? {
    var queryItems = [URLQueryItem(name: "cursor", value: cursor)]
    if let limit {
      queryItems.append(URLQueryItem(name: "limit", value: String(limit)))
    }
    var request = try makeThreadRequest(
      httpBase,
      threadId: threadId,
      suffix: "history",
      queryItems: queryItems,
      timeout: requestTimeout
    )
    request.httpMethod = "GET"
    request.setValue("gzip", forHTTPHeaderField: "Accept-Encoding")
    request.setValue(String(OrchestrationProtocol.version), forHTTPHeaderField: OrchestrationProtocol.header)
    try applyCredential(credential, to: &request)

    let (data, http) = try await performRaw(request, timeout: requestTimeout)
    switch http.statusCode {
    case 200..<300:
      do {
        return try WireCoding.decoder.decode(ThreadHistoryPage.self, from: data)
      } catch {
        throw TransportError.invalidResponse("Could not decode thread history page: \(error.localizedDescription)")
      }
    case 404, 405, 501:
      return nil
    case 401:
      throw TransportError.needsRepair
    default:
      throw TransportError.http(status: http.statusCode, code: nil)
    }
  }

  private func makeThreadRequest(
    _ base: URL,
    threadId: String,
    suffix: String,
    queryItems: [URLQueryItem],
    timeout: Duration
  ) throws -> URLRequest {
    guard var components = URLComponents(url: base, resolvingAgainstBaseURL: false) else {
      throw TransportError.invalidAddress(base.absoluteString)
    }
    let allowed = CharacterSet.urlPathAllowed.subtracting(CharacterSet(charactersIn: "/"))
    let encodedId = threadId.addingPercentEncoding(withAllowedCharacters: allowed) ?? threadId
    components.percentEncodedPath = "/api/orchestration/threads/\(encodedId)/\(suffix)"
    components.queryItems = queryItems
    components.fragment = nil
    guard let url = components.url else {
      throw TransportError.invalidAddress(base.absoluteString)
    }
    var request = URLRequest(url: url, cachePolicy: .reloadIgnoringLocalCacheData, timeoutInterval: timeout.timeInterval)
    request.setValue("application/json", forHTTPHeaderField: "Accept")
    request.setPhoneUserAgent()
    return request
  }

  private func applyCredential(_ credential: ConnectDevicesCredential, to request: inout URLRequest) throws {
    switch credential {
    case let .bearer(token):
      request.setValue("Bearer \(token)", forHTTPHeaderField: "Authorization")
    case let .dpop(token, key):
      request.setValue("DPoP \(token)", forHTTPHeaderField: "Authorization")
      request.setValue(
        try DpopProof.make(key: key, method: request.httpMethod ?? "GET", url: request.url!, accessToken: token, now: now()),
        forHTTPHeaderField: "DPoP"
      )
    }
  }

  private static let notFoundTag = "EnvironmentResourceNotFoundError"

  private struct TaggedErrorBody: Decodable {
    let _tag: String?
  }

  private static func isResourceNotFoundBody(_ data: Data) -> Bool {
    guard !data.isEmpty,
          let decoded = try? WireCoding.decoder.decode(TaggedErrorBody.self, from: data) else {
      return false
    }
    return decoded._tag == notFoundTag
  }

  private func performRaw(_ request: URLRequest, timeout: Duration) async throws -> (Data, HTTPURLResponse) {
    let transport = self.transport
    do {
      return try await withDeadline(timeout) { try await transport.send(request) }
    } catch is CancellationError {
      throw CancellationError()
    } catch let error as TransportError {
      throw error
    } catch let urlError as URLError where urlError.code == .timedOut {
      throw TransportError.timedOut
    } catch {
      throw TransportError.unreachable(error.localizedDescription)
    }
  }
}
