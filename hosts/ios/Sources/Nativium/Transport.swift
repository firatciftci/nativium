import Foundation
import NativiumEngine
import Synchronization
import UniformTypeIdentifiers

private let reasons: Dictionary<Int, String> = [
  100: "Continue", 101: "Switching Protocols", 200: "OK", 201: "Created", 202: "Accepted",
  203: "Non-Authoritative Information", 204: "No Content", 205: "Reset Content", 206: "Partial Content",
  300: "Multiple Choices", 301: "Moved Permanently", 302: "Found", 303: "See Other", 304: "Not Modified",
  307: "Temporary Redirect", 308: "Permanent Redirect", 400: "Bad Request", 401: "Unauthorized",
  402: "Payment Required", 403: "Forbidden", 404: "Not Found", 405: "Method Not Allowed", 406: "Not Acceptable",
  408: "Request Timeout", 409: "Conflict", 410: "Gone", 411: "Length Required", 412: "Precondition Failed",
  413: "Payload Too Large", 414: "URI Too Long", 415: "Unsupported Media Type", 416: "Range Not Satisfiable",
  417: "Expectation Failed", 418: "I'm a teapot", 421: "Misdirected Request", 422: "Unprocessable Entity",
  425: "Too Early", 426: "Upgrade Required", 428: "Precondition Required", 429: "Too Many Requests",
  431: "Request Header Fields Too Large", 451: "Unavailable For Legal Reasons", 500: "Internal Server Error",
  501: "Not Implemented", 502: "Bad Gateway", 503: "Service Unavailable", 504: "Gateway Timeout",
  505: "HTTP Version Not Supported",
]

private final class SyncResult: @unchecked Sendable {
  var data: Data?
  var response: URLResponse?
  var error: (any Error)?
}

private final class ManualRedirects: NSObject, URLSessionTaskDelegate, Sendable {
  func urlSession(
    _ session: URLSession, task: URLSessionTask, willPerformHTTPRedirection response: HTTPURLResponse,
    newRequest request: URLRequest, completionHandler: @escaping @Sendable (URLRequest?) -> Void
  ) {
    completionHandler(nil)
  }
}

enum LocalRoute: Sendable {
  case file(URL)
  case missing
}

@MainActor
final class Connections: NSObject, URLSessionDataDelegate {
  private var session: URLSession?
  private var owners: Dictionary<Int, Transport> = [:]

  func task(_ request: URLRequest, for owner: Transport) -> URLSessionDataTask {
    let session =
      self.session ?? URLSession(configuration: .default, delegate: self, delegateQueue: OperationQueue.main)
    self.session = session
    let task = session.dataTask(with: request)
    owners[task.taskIdentifier] = owner
    return task
  }

  func invalidate() {
    session?.finishTasksAndInvalidate()
    session = nil
  }

  nonisolated func urlSession(
    _ session: URLSession, dataTask: URLSessionDataTask, didReceive response: URLResponse,
    completionHandler: @escaping @Sendable (URLSession.ResponseDisposition) -> Void
  ) {
    completionHandler(MainActor.assumeIsolated { owners[dataTask.taskIdentifier]?.responded(dataTask, response) ?? .cancel })
  }

  nonisolated func urlSession(
    _ session: URLSession, task: URLSessionTask, willPerformHTTPRedirection response: HTTPURLResponse,
    newRequest request: URLRequest, completionHandler: @escaping @Sendable (URLRequest?) -> Void
  ) {
    completionHandler(nil)
  }

  nonisolated func urlSession(_ session: URLSession, dataTask: URLSessionDataTask, didReceive data: Data) {
    MainActor.assumeIsolated { owners[dataTask.taskIdentifier]?.received(dataTask, data) }
  }

  nonisolated func urlSession(_ session: URLSession, task: URLSessionTask, didCompleteWithError error: (any Error)?) {
    MainActor.assumeIsolated { owners.removeValue(forKey: task.taskIdentifier)?.completed(task, error) }
  }
}

@MainActor
final class Transport: NSObject, SNRequests {
  nonisolated static let detachedSession = URLSession(
    configuration: .default, delegate: ManualRedirects(), delegateQueue: nil)
  private static let keptFor = DispatchTimeInterval.seconds(30)
  weak var engine: SNEngine?
  var local: (URL, String) -> LocalRoute? = { _, _ in nil }
  private let connections: Connections
  private var deadline: DispatchTime?
  private var isFinished = false
  private var files: Set<UInt32> = []
  private var requests: Dictionary<Int, UInt32> = [:]
  private var tasks: Dictionary<UInt32, URLSessionDataTask> = [:]
  private var keepalives: Dictionary<Int, String> = [:]
  private var hops: Dictionary<UInt32, KeepaliveHop> = [:]

  init(_ connections: Connections) {
    self.connections = connections
  }

  func engineRequest(
    _ id: UInt32, method: String, url: String, headers: Array<Array<String>>, body: Data?, credentials: Bool,
    keepalive: String?
  ) {
    guard let target = URL(string: url) else {
      engine?.completed(id, error: "Failed to fetch: \(url) is not a valid URL")
      return
    }
    switch local(target, method) {
    case .file(let file):
      files.insert(id)
      DispatchQueue.main.async { [weak self] in self?.serve(id, file: file, url: url, method: method) }
      return
    case .missing:
      files.insert(id)
      DispatchQueue.main.async { [weak self] in self?.notFound(id, url: url) }
      return
    case nil:
      break
    }
    var request = Self.request(target, method: method, headers: headers, credentials: credentials)
    request.httpBody = body
    let task = connections.task(request, for: self)
    requests[task.taskIdentifier] = id
    keepalives[task.taskIdentifier] = keepalive
    tasks[id] = task
    if let deadline { Self.cancel(task, at: deadline) }
    task.resume()
  }

  func startStream(
    _ id: UInt32, method: String, url: String, headers: Array<Array<String>>, credentials: Bool
  ) -> OutputStream? {
    guard let target = URL(string: url) else {
      engine?.completed(id, error: "Failed to fetch: \(url) is not a valid URL")
      return nil
    }
    if case .missing = local(target, method) {
      files.insert(id)
      DispatchQueue.main.async { [weak self] in self?.notFound(id, url: url) }
      return OutputStream.toMemory()
    }
    var input: InputStream?
    var output: OutputStream?
    Stream.getBoundStreams(withBufferSize: 65536, inputStream: &input, outputStream: &output)
    guard let input, let output else { return nil }
    var request = Self.request(target, method: method, headers: headers, credentials: credentials)
    request.httpBodyStream = input
    let task = connections.task(request, for: self)
    requests[task.taskIdentifier] = id
    tasks[id] = task
    task.resume()
    return output
  }

  nonisolated static func request(
    _ target: URL, method: String, headers: Array<Array<String>>, credentials: Bool
  ) -> URLRequest {
    var request = URLRequest(url: target)
    request.httpMethod = method
    for pair in headers where pair.count == 2 {
      request.addValue(pair[1], forHTTPHeaderField: pair[0])
    }
    let isCrossSite = isCrossSite(request)
    request.httpShouldHandleCookies = credentials && !isCrossSite
    if credentials, isCrossSite {
      let sent = (HTTPCookieStorage.shared.cookies(for: target) ?? []).filter { $0.sameSitePolicy != .sameSiteStrict }
      for (name, value) in HTTPCookie.requestHeaderFields(with: sent) {
        request.setValue(value, forHTTPHeaderField: name)
      }
    }
    return request
  }

  private nonisolated static func isCrossSite(_ request: URLRequest?) -> Bool {
    request?.value(forHTTPHeaderField: "Sec-Fetch-Site") == "cross-site"
  }

  private nonisolated static func storeCookies(_ response: URLResponse) {
    guard let response = response as? HTTPURLResponse, let url = response.url,
      let fields = response.allHeaderFields as? Dictionary<String, String>
    else { return }
    let cookies = HTTPCookie.cookies(withResponseHeaderFields: fields, for: url)
    HTTPCookieStorage.shared.setCookies(cookies, for: url, mainDocumentURL: url)
  }

  private static let creation = Mutex<(next: Int, order: Dictionary<String, Int>)>((0, [:]))

  private static func cookieKey(_ cookie: HTTPCookie) -> String {
    "\(cookie.name)\n\(cookie.domain)\n\(cookie.path)"
  }

  private static func scriptCookies(for url: String) -> Array<HTTPCookie> {
    guard let target = URL(string: url), let cookies = HTTPCookieStorage.shared.cookies(for: target) else { return [] }
    let created = HTTPCookiePropertyKey("Created")
    let order = creation.withLock { $0.order }
    func rank(_ cookie: HTTPCookie) -> (Int, Double) {
      if let index = order[cookieKey(cookie)] { return (1, Double(index)) }
      return (0, cookie.properties?[created] as? Double ?? 0)
    }
    return cookies.filter { !$0.isHTTPOnly }.enumerated().sorted { a, b in
      if a.element.path.count != b.element.path.count { return a.element.path.count > b.element.path.count }
      let first = rank(a.element)
      let second = rank(b.element)
      return first != second ? first < second : a.offset < b.offset
    }.map(\.element)
  }

  static func cookie(for url: String) -> String {
    scriptCookies(for: url).map { "\($0.name)=\($0.value)" }.joined(separator: "; ")
  }

  static func cookieList(for url: String) -> String {
    let items: Array<Dictionary<String, Any>> = scriptCookies(for: url).map { cookie in
      var item: Dictionary<String, Any> = [
        "name": cookie.name, "value": cookie.value, "path": cookie.path, "secure": cookie.isSecure,
        "domain": cookie.domain.hasPrefix(".") ? String(cookie.domain.dropFirst()) : NSNull(),
        "expires": cookie.expiresDate.map { $0.timeIntervalSince1970 * 1000 } ?? NSNull(),
      ]
      if let policy = cookie.properties?[.sameSitePolicy] as? String { item["sameSite"] = policy.lowercased() }
      return item
    }
    let data = try? JSONSerialization.data(withJSONObject: items)
    return data.flatMap { String(data: $0, encoding: .utf8) } ?? "[]"
  }

  static func setCookie(_ line: String, for url: String) {
    guard let target = URL(string: url),
      let cookie = HTTPCookie.cookies(withResponseHeaderFields: ["Set-Cookie": line], for: target).first,
      !cookie.isHTTPOnly
    else { return }
    let storage = HTTPCookieStorage.shared
    let previous = storage.cookies?.first {
      $0.name == cookie.name && $0.domain == cookie.domain && $0.path == cookie.path
    }
    if previous?.isHTTPOnly == true { return }
    let key = cookieKey(cookie)
    if let expires = cookie.expiresDate, expires <= Date() {
      if let previous { storage.deleteCookie(previous) }
      creation.withLock { _ = $0.order.removeValue(forKey: key) }
    } else {
      storage.setCookie(cookie)
      creation.withLock { state in
        if state.order[key] == nil {
          state.order[key] = state.next
          state.next += 1
        }
      }
    }
  }

  nonisolated static func requestSync(
    _ method: String, url: String, headers: Array<Array<String>>, body: Data?, timeout: Double, credentials: Bool,
    local: LocalRoute?
  ) -> Array<Any> {
    func reply(_ fields: Dictionary<String, Any>, _ data: Data = Data()) -> Array<Any> {
      let json = (try? JSONSerialization.data(withJSONObject: fields)).flatMap { String(data: $0, encoding: .utf8) }
      return [json ?? "{\"error\":\"unreadable reply\"}", data]
    }
    switch local {
    case .file(let file):
      guard let data = try? Data(contentsOf: file, options: .alwaysMapped) else {
        return reply(["error": "\(url) could not be read"])
      }
      return reply(
        ["status": 200, "statusText": "OK", "url": url, "headers": fileHeaders(file, size: data.count)],
        method == "GET" ? data : Data())
    case .missing:
      return reply(["status": 404, "statusText": "Not Found", "url": url, "headers": [["content-length", "0"]]])
    case nil:
      break
    }
    guard let target = URL(string: url) else { return reply(["error": "\(url) is not a valid URL"]) }
    var request = request(target, method: method, headers: headers, credentials: credentials)
    request.httpBody = body
    let result = SyncResult()
    let done = DispatchSemaphore(value: 0)
    let task = detachedSession.dataTask(with: request) { data, response, error in
      result.data = data
      result.response = response
      result.error = error
      done.signal()
    }
    task.resume()
    if timeout > 0 {
      if done.wait(timeout: .now() + .milliseconds(Int(timeout))) == .timedOut {
        task.cancel()
        return reply(["error": "timed out", "isTimeout": true])
      }
    } else {
      done.wait()
    }
    guard let response = result.response, result.error == nil else {
      return reply(["error": result.error?.localizedDescription ?? "no response"])
    }
    let status = (response as? HTTPURLResponse)?.statusCode ?? 200
    return reply(
      [
        "status": status, "statusText": reasons[status] ?? "", "url": response.url?.absoluteString ?? url,
        "headers": headerList(response),
      ], result.data ?? Data())
  }

  private nonisolated static func fileHeaders(_ file: URL, size: Int) -> Array<Array<String>> {
    let type = UTType(filenameExtension: file.pathExtension)?.preferredMIMEType ?? "application/octet-stream"
    return [["content-length", String(size)], ["content-type", type]]
  }

  nonisolated static func headerList(_ response: URLResponse) -> Array<Array<String>> {
    let http = response as? HTTPURLResponse
    var headers: Array<Array<String>> = []
    for (name, value) in http?.allHeaderFields ?? [:] {
      headers.append(["\(name)".lowercased(), "\(value)"])
    }
    if http == nil, let type = response.mimeType { headers.append(["content-type", type]) }
    headers.sort { $0[0] < $1[0] }
    return headers
  }

  private func serve(_ id: UInt32, file: URL, url: String, method: String) {
    guard files.remove(id) != nil, let engine else { return }
    guard let data = try? Data(contentsOf: file, options: .alwaysMapped) else {
      engine.completed(id, error: "Failed to fetch: \(url) could not be read")
      return
    }
    engine.responded(id, status: 200, statusText: "OK", url: url, headers: Self.fileHeaders(file, size: data.count))
    if method == "GET", !data.isEmpty { engine.received(id, data: data) }
    engine.completed(id, error: nil)
  }

  private func notFound(_ id: UInt32, url: String) {
    guard files.remove(id) != nil, let engine else { return }
    engine.responded(id, status: 404, statusText: "Not Found", url: url, headers: [["content-length", "0"]])
    engine.completed(id, error: nil)
  }

  func engineCancelRequest(_ id: UInt32) {
    files.remove(id)
    hops[id] = nil
    guard let task = tasks.removeValue(forKey: id) else { return }
    requests[task.taskIdentifier] = nil
    keepalives[task.taskIdentifier] = nil
    task.cancel()
  }

  private static func cancel(_ task: URLSessionTask, at deadline: DispatchTime) {
    DispatchQueue.global().asyncAfter(deadline: deadline) { [weak task] in task?.cancel() }
  }

  func stop() {
    files.removeAll()
    for (id, task) in tasks where keepalives[task.taskIdentifier] == nil {
      tasks[id] = nil
      requests[task.taskIdentifier] = nil
      task.cancel()
    }
  }

  func leave() {
    let deadline = DispatchTime.now() + Self.keptFor
    self.deadline = deadline
    for task in tasks.values { Self.cancel(task, at: deadline) }
  }

  func finish() {
    isFinished = true
    stop()
    for hop in hops.values { send(hop) }
    hops = [:]
  }

  private func send(_ hop: KeepaliveHop) {
    if let deadline { hop.send(until: deadline) }
  }

  fileprivate func responded(_ task: URLSessionDataTask, _ response: URLResponse) -> URLSession.ResponseDisposition {
    if Self.isCrossSite(task.originalRequest) { Self.storeCookies(response) }
    let kept = keepalives.removeValue(forKey: task.taskIdentifier)
    let hop = kept.flatMap { KeepaliveHop.after($0, response) }
    guard !isFinished, let id = requests[task.taskIdentifier] else {
      if isFinished, let hop { send(hop) }
      return .cancel
    }
    hops[id] = hop
    let status = (response as? HTTPURLResponse)?.statusCode ?? 200
    engine?.responded(
      id, status: status, statusText: reasons[status] ?? "", url: response.url?.absoluteString ?? "",
      headers: Self.headerList(response))
    return .allow
  }

  fileprivate func received(_ task: URLSessionDataTask, _ data: Data) {
    guard let id = requests[task.taskIdentifier] else { return }
    engine?.received(id, data: data)
  }

  fileprivate func completed(_ task: URLSessionTask, _ error: (any Error)?) {
    keepalives[task.taskIdentifier] = nil
    guard let id = requests.removeValue(forKey: task.taskIdentifier) else { return }
    tasks[id] = nil
    engine?.completed(id, error: error.map { "Failed to fetch: \($0.localizedDescription)" })
  }
}
