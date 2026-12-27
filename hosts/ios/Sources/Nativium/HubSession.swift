import Foundation
import OSLog
import UIKit

private let log = Logger(subsystem: "dev.nativium", category: "hub")

private let tokenKey = "token"

@_spi(Dev) extension URL {
  public var withoutToken: URL {
    guard var components = URLComponents(url: self, resolvingAgainstBaseURL: false) else { return self }
    let kept = components.queryItems?.filter { $0.name != tokenKey } ?? []
    components.queryItems = kept.isEmpty ? nil : kept
    return components.url ?? self
  }

  public var origin: String? {
    guard let components = URLComponents(url: self, resolvingAgainstBaseURL: true), let scheme = components.scheme,
      let host = components.encodedHost, !host.isEmpty
    else { return nil }
    return "\(scheme)://\(host)\(components.port.map { ":\($0)" } ?? "")"
  }
}

@MainActor
@_spi(Dev) public final class HubSession: NSObject, URLSessionWebSocketDelegate {
  public let view: NativiumView

  private let server: URL
  private let script: @MainActor (URLSession) async throws -> (Data, String)
  private var session: URLSession!
  private var socket: URLSessionWebSocketTask?
  private var isOpen = false
  private var queue: Array<String> = []
  private var generation = 0
  private var delay = Duration.milliseconds(250)

  public init(
    server: URL, view: NativiumView,
    script: @escaping @MainActor (URLSession) async throws -> (Data, String)
  ) {
    self.server = server
    self.view = view
    self.script = script
    super.init()
    let delegateQueue = OperationQueue()
    delegateQueue.maxConcurrentOperationCount = 1
    session = URLSession(configuration: .default, delegate: self, delegateQueue: delegateQueue)
    view.onSend = { [weak self] text in self?.send(text) }
    view.onReload = { [weak self] in self?.start() }
  }

  public func start() {
    generation += 1
    let current = generation
    Task {
      do {
        let (data, sourceURL) = try await script(session)
        guard current == generation else { return }
        connect()
        view.reset()
        view.load(data, sourceURL: sourceURL)
      } catch {
        log.info("\(self.server.withoutToken, privacy: .public) is unreachable: \(error.localizedDescription, privacy: .public)")
        retry(current)
      }
    }
  }

  func stop() {
    generation += 1
    socket?.cancel(with: .goingAway, reason: nil)
    socket = nil
    isOpen = false
    queue = []
    session.invalidateAndCancel()
  }

  private func connect() {
    socket?.cancel(with: .goingAway, reason: nil)
    isOpen = false
    queue = []
    var components = URLComponents(url: server, resolvingAgainstBaseURL: false)
    components?.scheme = server.scheme == "https" ? "wss" : "ws"
    components?.path = "/__nativium"
    let token = components?.queryItems?.filter { $0.name == tokenKey }
    components?.queryItems = token
    guard let url = components?.url else { return }
    let task = session.webSocketTask(with: url)
    task.maximumMessageSize = 256 * 1024 * 1024
    socket = task
    task.resume()
    listen(task)
  }

  private func listen(_ task: URLSessionWebSocketTask) {
    receive(task, view.inspector)
  }

  private nonisolated func receive(_ task: URLSessionWebSocketTask, _ inspector: Inspector) {
    task.receive { [weak self] result in
      guard let self else { return }
      let text: String?
      switch result {
      case .success(.string(let string)): text = string
      case .success(.data(let data)): text = String(decoding: data, as: UTF8.self)
      case .success: text = nil
      case .failure:
        self.onMain {
          guard task === self.socket else { return }
          self.drop(task)
        }
        return
      }
      self.receive(task, inspector)
      guard let text, !inspector.inspect(text) else { return }
      self.onMain {
        guard task === self.socket else { return }
        self.view.receive(text)
      }
    }
  }

  private func send(_ text: String) {
    guard isOpen, let socket else {
      queue.append(text)
      return
    }
    socket.send(.string(text)) { _ in }
  }

  private func drop(_ task: URLSessionWebSocketTask) {
    guard task === socket else { return }
    socket = nil
    isOpen = false
    retry(generation)
  }

  private func retry(_ attempt: Int) {
    guard attempt == generation else { return }
    let wait = delay
    delay = min(delay * 2, .seconds(4))
    Task {
      try? await Task.sleep(for: wait)
      guard attempt == generation else { return }
      start()
    }
  }

  private func opened(_ task: URLSessionWebSocketTask) {
    guard task === socket else { return }
    isOpen = true
    delay = .milliseconds(250)
    let pending = queue
    queue = []
    for text in pending { send(text) }
  }

  private nonisolated func onMain(_ body: @escaping @MainActor () -> Void) {
    let loop = CFRunLoopGetMain()
    CFRunLoopPerformBlock(loop, CFRunLoopMode.commonModes.rawValue) { MainActor.assumeIsolated(body) }
    CFRunLoopWakeUp(loop)
  }

  public nonisolated func urlSession(
    _ session: URLSession, webSocketTask: URLSessionWebSocketTask, didOpenWithProtocol protocol: String?
  ) {
    onMain { self.opened(webSocketTask) }
  }

  public nonisolated func urlSession(
    _ session: URLSession, webSocketTask: URLSessionWebSocketTask,
    didCloseWith closeCode: URLSessionWebSocketTask.CloseCode, reason: Data?
  ) {
    onMain { self.drop(webSocketTask) }
  }

  public nonisolated func urlSession(_ session: URLSession, task: URLSessionTask, didCompleteWithError error: (any Error)?) {
    guard let webSocketTask = task as? URLSessionWebSocketTask else { return }
    onMain { self.drop(webSocketTask) }
  }
}

@MainActor
@_spi(Dev) public final class HubSessions {
  private var sessions: [ObjectIdentifier: HubSession] = [:]
  private let server: URL
  private let script: @MainActor (URLSession) async throws -> (Data, String)
  private var prerenders: Prerenders?

  public init(
    server: URL, controller: NativiumHostController, make: @escaping (URL) -> NativiumView,
    script: @escaping @MainActor (URLSession) async throws -> (Data, String)
  ) {
    self.server = server
    self.script = script
    let prerenders = Prerenders(
      controller: controller,
      make: { [unowned self] url in open(make(url)) },
      load: { [unowned self] view in sessions[ObjectIdentifier(view)]?.start() },
      discard: { [unowned self] view in sessions.removeValue(forKey: ObjectIdentifier(view))?.stop() })
    self.prerenders = prerenders
    controller.prerenders = prerenders
  }

  @discardableResult private func open(_ view: NativiumView) -> NativiumView {
    sessions[ObjectIdentifier(view)] = HubSession(server: server, view: view, script: script)
    return view
  }

  public func start(_ view: NativiumView) {
    open(view)
    prerenders?.attach(view)
    sessions[ObjectIdentifier(view)]?.start()
  }

  public func stop() {
    prerenders?.cancelAll()
    for session in sessions.values { session.stop() }
    sessions.removeAll()
  }
}
