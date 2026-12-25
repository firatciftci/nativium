import Foundation
import NativiumCore

struct KeepaliveHop: Decodable {
  let method: String
  let url: URL
  let headers: Array<Array<String>>
  let body: Data?
  let hasCredentials: Bool
  let state: String

  static func after(_ state: String, _ response: URLResponse) -> KeepaliveHop? {
    guard let http = response as? HTTPURLResponse,
      let list = try? JSONEncoder().encode(Transport.headerList(response))
    else { return nil }
    var state = state
    var headers = String(decoding: list, as: UTF8.self)
    let next = state.withUTF8 { state in
      headers.withUTF8 { headers in
        let next = sn_keepalive_next(
          SnStr(ptr: state.baseAddress, len: state.count), UInt16(clamping: http.statusCode),
          SnStr(ptr: headers.baseAddress, len: headers.count))
        return Data(UnsafeBufferPointer(start: next.ptr, count: next.len))
      }
    }
    return try? JSONDecoder().decode(KeepaliveHop.self, from: next)
  }

  func send(until deadline: DispatchTime) {
    let sending = Task.detached {
      var next: KeepaliveHop? = self
      while let hop = next, !Task.isCancelled {
        guard let (body, response) = try? await Transport.detachedSession.bytes(for: hop.request) else { return }
        body.task.cancel()
        next = Self.after(hop.state, response)
      }
    }
    DispatchQueue.global().asyncAfter(deadline: deadline) { sending.cancel() }
  }

  private var request: URLRequest {
    var request = Transport.request(url, method: method, headers: headers, credentials: hasCredentials)
    request.httpBody = body
    return request
  }
}
