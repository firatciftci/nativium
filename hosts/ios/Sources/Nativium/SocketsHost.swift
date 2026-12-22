import Foundation

private final class SocketDelegate: NSObject, URLSessionWebSocketDelegate {
  weak let owner: SocketsHost?

  init(owner: SocketsHost) {
    self.owner = owner
  }

  func urlSession(
    _ session: URLSession, webSocketTask: URLSessionWebSocketTask, didOpenWithProtocol protocol: String?
  ) {
    MainActor.assumeIsolated { owner?.opened(webSocketTask, protocol: `protocol` ?? "") }
  }

  func urlSession(
    _ session: URLSession, webSocketTask: URLSessionWebSocketTask,
    didCloseWith closeCode: URLSessionWebSocketTask.CloseCode, reason: Data?
  ) {
    MainActor.assumeIsolated { owner?.finished(webSocketTask, code: closeCode.rawValue, reason: reason, error: nil) }
  }

  func urlSession(_ session: URLSession, task: URLSessionTask, didCompleteWithError error: (any Error)?) {
    let socket = task as? URLSessionWebSocketTask
    MainActor.assumeIsolated {
      owner?.finished(task, code: socket?.closeCode.rawValue ?? 1006, reason: socket?.closeReason, error: error)
    }
  }
}

final class SocketsHost: SnSocketsSpec {
  private static let window = 1 << 20

  private var sockets: Dictionary<Double, URLSessionWebSocketTask> = [:]
  private var ids: Dictionary<Int, Double> = [:]
  private var unread: Dictionary<Double, Int> = [:]
  private var session: URLSession?

  isolated deinit {
    for task in sockets.values { task.cancel(with: .goingAway, reason: nil) }
    session?.invalidateAndCancel()
  }

  func `open`(id: Double, url: String, protocols: [String]) {
    guard let target = URL(string: url) else {
      emitFailed(SocketRef(id: id))
      emitClosed(SocketClosed(id: id, code: 1006, reason: "", wasClean: false))
      return
    }
    let session = session ?? makeSession()
    let task = protocols.isEmpty ? session.webSocketTask(with: target) : session.webSocketTask(with: target, protocols: protocols)
    sockets[id] = task
    ids[task.taskIdentifier] = id
    task.resume()
    listen(task, id)
  }

  func sendText(id: Double, text: String) {
    send(id, .string(text), size: text.utf8.count)
  }

  func sendBytes(id: Double, data: RawSpan) {
    let bytes = data.withUnsafeBytes { Data($0) }
    send(id, .data(bytes), size: bytes.count)
  }

  func close(id: Double, code: Double?, reason: String) {
    guard let task = sockets[id] else { return }
    let closeCode = code.flatMap { URLSessionWebSocketTask.CloseCode(rawValue: Int($0)) } ?? .normalClosure
    task.cancel(with: closeCode, reason: reason.data(using: .utf8))
  }

  func opened(_ task: URLSessionWebSocketTask, protocol name: String) {
    guard let id = ids[task.taskIdentifier] else { return }
    emitOpened(SocketOpened(id: id, protocol: name, extensions: ""))
  }

  func finished(_ task: URLSessionTask, code: Int, reason: Data?, error: (any Error)?) {
    guard let id = ids.removeValue(forKey: task.taskIdentifier) else { return }
    sockets[id] = nil
    unread[id] = nil
    let isClean = error == nil && code != 1006
    if !isClean { emitFailed(SocketRef(id: id)) }
    emitClosed(
      SocketClosed(
        id: id, code: Double(isClean ? code : 1006),
        reason: reason.flatMap { String(data: $0, encoding: .utf8) } ?? "", wasClean: isClean))
  }

  private func makeSession() -> URLSession {
    let session = URLSession(
      configuration: .default, delegate: SocketDelegate(owner: self), delegateQueue: OperationQueue.main)
    self.session = session
    return session
  }

  private func send(_ id: Double, _ message: URLSessionWebSocketTask.Message, size: Int) {
    guard let task = sockets[id] else { return }
    task.send(message) { [weak self] _ in
      Task { @MainActor in self?.emitSent(SocketSent(id: id, size: Double(size))) }
    }
  }

  private func listen(_ task: URLSessionWebSocketTask, _ id: Double) {
    task.receive { [weak self] result in
      Task { @MainActor in
        guard let self, self.sockets[id] === task else { return }
        var size = 256
        switch result {
        case .success(.string(let text)):
          size += text.utf8.count
          self.emitReceived(SocketMessage(id: id, text: text))
        case .success(.data(let data)):
          size += data.count
          self.emitReceived(SocketMessage(id: id, data: data))
        case .success: break
        case .failure: return
        }
        let waiting = self.unread[id, default: 0] + size
        self.unread[id] = waiting
        self.nativeDelivered { [weak self] in self?.delivered(size, task, id) }
        if waiting < Self.window { self.listen(task, id) }
      }
    }
  }

  private func delivered(_ size: Int, _ task: URLSessionWebSocketTask, _ id: Double) {
    guard sockets[id] === task, let waiting = unread[id] else { return }
    unread[id] = waiting - size
    if waiting >= Self.window, waiting - size < Self.window { listen(task, id) }
  }
}
