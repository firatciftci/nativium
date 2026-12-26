import Foundation
import NativiumServiceExtension
import UIKit

private struct FetchRequest: Codable {
  var url: String
  var method: String
  var headers: [[String]]
  var hasBody: Bool
}

private struct FetchOutcome: Codable {
  var status: Double = -1
  var url = ""
  var headers: [[String]] = []
  var error = ""
}

private struct FetchRecord: Codable {
  var key: String
  var title: String
  var icon: String
  var downloadTotal: Double
  var requests: [FetchRequest]
  var downloaded: Double = 0
  var uploaded: Double = 0
  var isFinished = false
  var failure = ""
  var outcomes: [FetchOutcome]

  var state: BackgroundFetchState {
    BackgroundFetchState(
      key: key, downloaded: downloaded, uploaded: uploaded, isFinished: isFinished, failure: failure,
      outcomes: outcomes.map { BackgroundFetchOutcome(status: $0.status, url: $0.url, headers: $0.headers, error: $0.error) })
  }

  var isSettled: Bool {
    outcomes.allSatisfy { $0.status > 0 || !$0.error.isEmpty }
  }

  var snapshot: Data? {
    try? JSONEncoder().encode(
      FetchSnapshot(
        key: key, downloaded: downloaded, uploaded: uploaded, isFinished: isFinished, failure: failure, outcomes: outcomes))
  }
}

private struct FetchSnapshot: Codable {
  var key: String
  var downloaded: Double
  var uploaded: Double
  var isFinished: Bool
  var failure: String
  var outcomes: [FetchOutcome]
}

final class BackgroundFetches: NSObject, URLSessionDownloadDelegate, URLSessionDataDelegate, @unchecked Sendable {
  static let shared = BackgroundFetches()

  private let lock = NSLock()
  private var records: [String: FetchRecord] = [:]
  private var inFlight: [String: [Int: Double]] = [:]
  private var lastEmit: [String: Date] = [:]
  private let listeners = Listeners<BackgroundFetchState>(isQueued: false)
  private var finishers: [() -> Void] = []
  private var wakes: SyncWakes?
  private var isLoaded = false
  private lazy var session: URLSession = {
    let identifier = "\(Bundle.main.bundleIdentifier ?? "dev.nativium").nativium-background-fetch"
    let configuration = URLSessionConfiguration.background(withIdentifier: identifier)
    configuration.isDiscretionary = false
    configuration.sessionSendsLaunchEvents = true
    let queue = OperationQueue()
    queue.maxConcurrentOperationCount = 1
    return URLSession(configuration: configuration, delegate: self, delegateQueue: queue)
  }()

  private static let root: URL = {
    let base =
      (try? FileManager.default.url(for: .applicationSupportDirectory, in: .userDomainMask, appropriateFor: nil, create: true))
      ?? FileManager.default.temporaryDirectory
    let root = base.appendingPathComponent("nativium-background-fetch", isDirectory: true)
    Backups.exclude(root)
    return root
  }()

  private static func folder(_ key: String) -> URL { root.appendingPathComponent(key, isDirectory: true) }

  static func bodyURL(_ key: String, _ index: Int) -> URL { folder(key).appendingPathComponent("\(index)") }

  private static func uploadURL(_ key: String, _ index: Int) -> URL { folder(key).appendingPathComponent("upload-\(index)") }

  private func loadIfNeeded() {
    lock.lock()
    defer { lock.unlock() }
    guard !isLoaded else { return }
    isLoaded = true
    let folders = (try? FileManager.default.contentsOfDirectory(at: Self.root, includingPropertiesForKeys: nil)) ?? []
    for folder in folders {
      guard let data = try? Data(contentsOf: folder.appendingPathComponent("job.json")),
        let record = try? JSONDecoder().decode(FetchRecord.self, from: data)
      else { continue }
      records[record.key] = record
    }
  }

  private func save(_ record: FetchRecord) {
    let folder = Self.folder(record.key)
    try? FileManager.default.createDirectory(at: folder, withIntermediateDirectories: true)
    if let data = try? JSONEncoder().encode(record) { try? data.write(to: folder.appendingPathComponent("job.json"), options: .atomic) }
  }

  private func emit(_ state: BackgroundFetchState) {
    listeners.broadcast(state)
  }

  private func mutate(_ key: String, _ change: (inout FetchRecord) -> Void) -> FetchRecord? {
    lock.lock()
    guard var record = records[key] else {
      lock.unlock()
      return nil
    }
    change(&record)
    records[key] = record
    lock.unlock()
    save(record)
    return record
  }

  func resume(completion: @escaping () -> Void) {
    loadIfNeeded()
    lock.lock()
    finishers.append(completion)
    lock.unlock()
    _ = session
  }

  func listen(_ owner: AnyObject, _ next: (@Sendable (BackgroundFetchState) -> Void)?) {
    loadIfNeeded()
    listeners.listen(owner, next)
    _ = session
  }

  func start(_ job: BackgroundFetchJob) throws {
    loadIfNeeded()
    let record = FetchRecord(
      key: job.key, title: job.title, icon: job.icon, downloadTotal: job.downloadTotal,
      requests: job.requests.map { FetchRequest(url: $0.url, method: $0.method, headers: $0.headers, hasBody: $0.body != nil) },
      outcomes: job.requests.map { _ in FetchOutcome() })
    save(record)
    lock.lock()
    records[job.key] = record
    lock.unlock()
    for (index, request) in job.requests.enumerated() {
      guard let url = URL(string: request.url) else {
        finishRequest(job.key, index) { $0.error = "fetch-error" }
        continue
      }
      var outgoing = URLRequest(url: url)
      outgoing.httpMethod = request.method
      for pair in request.headers where pair.count == 2 { outgoing.addValue(pair[1], forHTTPHeaderField: pair[0]) }
      let task: URLSessionTask
      if let body = request.body {
        let file = Self.uploadURL(job.key, index)
        try body.write(to: file, options: .atomic)
        task = session.uploadTask(with: outgoing, fromFile: file)
      } else {
        task = session.downloadTask(with: outgoing)
      }
      task.taskDescription = "\(job.key) \(index)"
      task.resume()
    }
  }

  func abort(_ key: String) {
    guard
      mutate(key, {
        guard !$0.isFinished else { return }
        $0.isFinished = true
        $0.failure = "aborted"
      }) != nil
    else { return }
    cancelTasks(key)
  }

  private func cancelTasks(_ key: String) {
    session.getAllTasks { tasks in
      for task in tasks where task.taskDescription?.hasPrefix("\(key) ") == true { task.cancel() }
    }
  }

  func states() -> [BackgroundFetchState] {
    loadIfNeeded()
    _ = session
    lock.lock()
    defer { lock.unlock() }
    return records.values.map(\.state)
  }

  func update(_ key: String, title: String) {
    _ = mutate(key) { $0.title = title }
  }

  func discard(_ key: String) {
    lock.lock()
    records.removeValue(forKey: key)
    inFlight.removeValue(forKey: key)
    lock.unlock()
    cancelTasks(key)
    try? FileManager.default.removeItem(at: Self.folder(key))
  }

  private func identity(_ task: URLSessionTask) -> (String, Int)? {
    guard let parts = task.taskDescription?.split(separator: " "), parts.count == 2, let index = Int(parts[1]) else { return nil }
    return (String(parts[0]), index)
  }

  private func finishRequest(_ key: String, _ index: Int, _ change: (inout FetchOutcome) -> Void) {
    let record = mutate(key) { record in
      guard !record.isFinished, index < record.outcomes.count else { return }
      change(&record.outcomes[index])
      if record.isSettled || !record.failure.isEmpty { record.isFinished = true }
    }
    lock.lock()
    inFlight[key]?.removeValue(forKey: index)
    lock.unlock()
    if let record { emit(record.state) }
  }

  private func exceeded(_ key: String, _ index: Int, _ task: URLSessionTask) {
    let result = task.response is HTTPURLResponse ? outcome(of: task) : nil
    guard
      let record = mutate(key, {
        guard !$0.isFinished else { return }
        $0.isFinished = true
        $0.failure = "download-total-exceeded"
        if let result, index < $0.outcomes.count { $0.outcomes[index] = result }
      })
    else { return }
    cancelTasks(key)
    emit(record.state)
  }

  private func progress(_ key: String, _ index: Int, _ task: URLSessionTask, written: Double, expected: Double) {
    lock.lock()
    guard let record = records[key], !record.isFinished else {
      lock.unlock()
      return
    }
    inFlight[key, default: [:]][index] = written
    let total = record.downloadTotal
    let current = record.downloaded + (inFlight[key]?.values.reduce(0, +) ?? 0)
    let isOver = total > 0 && (current > total || (expected > 0 && record.downloaded + expected > total))
    let now = Date()
    let isDue = now.timeIntervalSince(lastEmit[key] ?? .distantPast) > 0.25
    if isDue { lastEmit[key] = now }
    var state = record.state
    state.downloaded = current
    lock.unlock()
    if isOver { return exceeded(key, index, task) }
    if isDue { emit(state) }
  }

  private func outcome(of task: URLSessionTask) -> FetchOutcome {
    guard let http = task.response as? HTTPURLResponse else { return FetchOutcome(error: "fetch-error") }
    let headers = http.allHeaderFields.map { [String(describing: $0.key).lowercased(), String(describing: $0.value)] }
    return FetchOutcome(status: Double(http.statusCode), url: http.url?.absoluteString ?? "", headers: headers)
  }

  private static func isOk(_ status: Double) -> Bool { status >= 200 && status <= 299 }

  func urlSession(
    _ session: URLSession, downloadTask: URLSessionDownloadTask, didWriteData bytesWritten: Int64, totalBytesWritten: Int64,
    totalBytesExpectedToWrite: Int64
  ) {
    guard let (key, index) = identity(downloadTask) else { return }
    progress(key, index, downloadTask, written: Double(totalBytesWritten), expected: Double(max(0, totalBytesExpectedToWrite)))
  }

  func urlSession(_ session: URLSession, downloadTask: URLSessionDownloadTask, didFinishDownloadingTo location: URL) {
    guard let (key, index) = identity(downloadTask) else { return }
    let result = outcome(of: downloadTask)
    let size = Double((try? FileManager.default.attributesOfItem(atPath: location.path)[.size] as? NSNumber)?.doubleValue ?? 0)
    lock.lock()
    let record = records[key]
    lock.unlock()
    guard let record, !record.isFinished else { return }
    if Self.isOk(result.status) {
      if record.downloadTotal > 0 && record.downloaded + size > record.downloadTotal { return exceeded(key, index, downloadTask) }
      let target = Self.bodyURL(key, index)
      try? FileManager.default.createDirectory(at: target.deletingLastPathComponent(), withIntermediateDirectories: true)
      try? FileManager.default.removeItem(at: target)
      try? FileManager.default.moveItem(at: location, to: target)
      _ = mutate(key) { $0.downloaded += size }
    }
    finishRequest(key, index) { $0 = result }
  }

  func urlSession(_ session: URLSession, dataTask: URLSessionDataTask, didReceive data: Data) {
    guard let (key, index) = identity(dataTask) else { return }
    let target = Self.bodyURL(key, index)
    if let handle = try? FileHandle(forWritingTo: target) {
      handle.seekToEndOfFile()
      handle.write(data)
      try? handle.close()
    } else {
      try? data.write(to: target)
    }
    let written = Double((try? FileManager.default.attributesOfItem(atPath: target.path)[.size] as? NSNumber)?.doubleValue ?? 0)
    progress(key, index, dataTask, written: written, expected: Double(max(0, dataTask.countOfBytesExpectedToReceive)))
  }

  func urlSession(_ session: URLSession, task: URLSessionTask, didCompleteWithError error: Error?) {
    guard let (key, index) = identity(task) else { return }
    lock.lock()
    let record = records[key]
    lock.unlock()
    guard let record, !record.isFinished, record.outcomes[index].status <= 0 else { return }
    if error != nil {
      try? FileManager.default.removeItem(at: Self.bodyURL(key, index))
      return finishRequest(key, index) { $0.error = "fetch-error" }
    }
    let result = outcome(of: task)
    let target = Self.bodyURL(key, index)
    let size = Double((try? FileManager.default.attributesOfItem(atPath: target.path)[.size] as? NSNumber)?.doubleValue ?? 0)
    let sent = Double(task.countOfBytesSent)
    if Self.isOk(result.status) {
      _ = mutate(key) {
        $0.downloaded += size
        $0.uploaded += sent
      }
    } else {
      try? FileManager.default.removeItem(at: target)
      _ = mutate(key) { $0.uploaded += sent }
    }
    finishRequest(key, index) { $0 = result }
  }

  func urlSessionDidFinishEvents(forBackgroundURLSession session: URLSession) {
    lock.lock()
    var states: [String: Data] = [:]
    for record in records.values where record.isFinished { states[record.key] = record.snapshot }
    lock.unlock()
    Task { @MainActor in
      guard !states.isEmpty else { return self.complete() }
      guard BackgroundSync.pages == 0 else { return self.awaitPage(Set(states.keys), until: .now() + Self.grace) }
      let wakes = SyncWakes()
      self.lock.withLock { self.wakes = wakes }
      DispatchQueue.main.asyncAfter(deadline: .now() + Self.grace) { wakes.stop() }
      wakes.runFetches(states, body: { key, index in try? Data(contentsOf: Self.bodyURL(key, index)) }) {
        DispatchQueue.main.async { self.complete() }
      }
    }
  }

  @MainActor private func awaitPage(_ keys: Set<String>, until deadline: DispatchTime) {
    guard !SyncWakes.isHandled(keys), DispatchTime.now() < deadline else { return complete() }
    Task { @MainActor in
      try? await Task.sleep(for: .milliseconds(500))
      self.awaitPage(keys, until: deadline)
    }
  }

  private func complete() {
    lock.lock()
    let all = finishers
    finishers = []
    wakes = nil
    lock.unlock()
    for done in all { done() }
  }

  private static let grace: TimeInterval = 25
}

final class BackgroundFetchHost: SnBackgroundFetchSpec {
  isolated deinit {
    BackgroundFetches.shared.listen(self, nil)
  }

  @concurrent func start(job: BackgroundFetchJob) async throws {
    try BackgroundFetches.shared.start(job)
  }

  func abort(key: String) throws {
    BackgroundFetches.shared.abort(key)
  }

  @concurrent func states() async throws -> [BackgroundFetchState] {
    BackgroundFetches.shared.states()
  }

  @concurrent func body(key: String, index: Double) async throws -> Data {
    (try? Data(contentsOf: BackgroundFetches.bodyURL(key, Int(index)))) ?? Data()
  }

  func update(key: String, title: String, icon: String) throws {
    BackgroundFetches.shared.update(key, title: title)
  }

  func discard(key: String) throws {
    BackgroundFetches.shared.discard(key)
  }

  func observe(_ member: SnBackgroundFetchObservable, active: Bool) {
    switch member {
    case .progressed:
      guard active else { return BackgroundFetches.shared.listen(self, nil) }
      BackgroundFetches.shared.listen(self) { [weak self] state in
        Task { @MainActor in self?.emitProgressed(state) }
      }
    case .clicked:
      break
    }
  }
}
