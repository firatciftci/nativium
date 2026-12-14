// Generated from background-fetch.native.ts by Nativium. Edits are overwritten.

import Foundation

struct BackgroundFetchDownload: Sendable, Equatable {
  var url: String
  var method: String
  var headers: [[String]]
  var body: Data?

  init(url: String, method: String, headers: [[String]], body: Data? = nil) {
    self.url = url
    self.method = method
    self.headers = headers
    self.body = body
  }
}

extension BackgroundFetchDownload: NativeRecord {
  init(reading r: inout NativeReader) throws {
    self.url = try r.string()
    self.method = try r.string()
    self.headers = try r.array { (r: inout NativeReader) throws in try r.array { (r: inout NativeReader) throws in try r.string() } }
    self.body = try r.optional { (r: inout NativeReader) throws in try r.buffer() }
  }

  func write(to w: inout NativeWriter) throws {
    w.string(self.url)
    w.string(self.method)
    try w.array(self.headers) { (w: inout NativeWriter, x) throws in try w.array(x) { (w: inout NativeWriter, x) throws in w.string(x) } }
    try w.optional(self.body) { (w: inout NativeWriter, x) throws in w.buffer(x) }
  }
}

struct BackgroundFetchJob: Sendable, Equatable {
  var key: String
  var title: String
  var icon: String
  var downloadTotal: Double
  var requests: [BackgroundFetchDownload]

  init(key: String, title: String, icon: String, downloadTotal: Double, requests: [BackgroundFetchDownload]) {
    self.key = key
    self.title = title
    self.icon = icon
    self.downloadTotal = downloadTotal
    self.requests = requests
  }
}

extension BackgroundFetchJob: NativeRecord {
  init(reading r: inout NativeReader) throws {
    self.key = try r.string()
    self.title = try r.string()
    self.icon = try r.string()
    self.downloadTotal = try r.f64()
    self.requests = try r.array { (r: inout NativeReader) throws in try BackgroundFetchDownload(reading: &r) }
  }

  func write(to w: inout NativeWriter) throws {
    w.string(self.key)
    w.string(self.title)
    w.string(self.icon)
    w.f64(self.downloadTotal)
    try w.array(self.requests) { (w: inout NativeWriter, x) throws in try x.write(to: &w) }
  }
}

struct BackgroundFetchOutcome: Sendable, Equatable {
  var status: Double
  var url: String
  var headers: [[String]]
  var error: String

  init(status: Double, url: String, headers: [[String]], error: String) {
    self.status = status
    self.url = url
    self.headers = headers
    self.error = error
  }
}

extension BackgroundFetchOutcome: NativeRecord {
  init(reading r: inout NativeReader) throws {
    self.status = try r.f64()
    self.url = try r.string()
    self.headers = try r.array { (r: inout NativeReader) throws in try r.array { (r: inout NativeReader) throws in try r.string() } }
    self.error = try r.string()
  }

  func write(to w: inout NativeWriter) throws {
    w.f64(self.status)
    w.string(self.url)
    try w.array(self.headers) { (w: inout NativeWriter, x) throws in try w.array(x) { (w: inout NativeWriter, x) throws in w.string(x) } }
    w.string(self.error)
  }
}

struct BackgroundFetchState: Sendable, Equatable {
  var key: String
  var downloaded: Double
  var uploaded: Double
  var isFinished: Bool
  var failure: String
  var outcomes: [BackgroundFetchOutcome]

  init(key: String, downloaded: Double, uploaded: Double, isFinished: Bool, failure: String, outcomes: [BackgroundFetchOutcome]) {
    self.key = key
    self.downloaded = downloaded
    self.uploaded = uploaded
    self.isFinished = isFinished
    self.failure = failure
    self.outcomes = outcomes
  }
}

extension BackgroundFetchState: NativeRecord {
  init(reading r: inout NativeReader) throws {
    self.key = try r.string()
    self.downloaded = try r.f64()
    self.uploaded = try r.f64()
    self.isFinished = try r.bool()
    self.failure = try r.string()
    self.outcomes = try r.array { (r: inout NativeReader) throws in try BackgroundFetchOutcome(reading: &r) }
  }

  func write(to w: inout NativeWriter) throws {
    w.string(self.key)
    w.f64(self.downloaded)
    w.f64(self.uploaded)
    w.bool(self.isFinished)
    w.string(self.failure)
    try w.array(self.outcomes) { (w: inout NativeWriter, x) throws in try x.write(to: &w) }
  }
}

enum SnBackgroundFetchObservable: Sendable {
  case progressed
  case clicked
}

@MainActor
protocol SnBackgroundFetchSpec: NativeModule {
  @concurrent func start(job: BackgroundFetchJob) async throws
  func abort(key: String) throws
  @concurrent func states() async throws -> [BackgroundFetchState]
  @concurrent func body(key: String, index: Double) async throws -> Data
  func update(key: String, title: String, icon: String) throws
  func discard(key: String) throws
  func observe(_ member: SnBackgroundFetchObservable, active: Bool)
}

extension SnBackgroundFetchSpec {
  static var nativeName: String { "sn.backgroundFetch" }

  static var nativeHash: String { "50e0b1fbbfd60834" }

  func nativeSlots() -> [NativeSlot] {
    [
    .async { a in
      var r = a.reader
      let p0 = try BackgroundFetchJob(reading: &r)
      return {
        try await self.start(job: p0)
        return .void
      }
    },
    .sync { a in
      let p0 = try a.string(0)
      try self.abort(key: p0)
      return .void
    },
    .async { a in
      return {
        let value = try await self.states()
        var w = self.nativeWriter()
        try w.array(value) { (w: inout NativeWriter, x) throws in try x.write(to: &w) }
        return .bytes(w.bytes)
      }
    },
    .async { a in
      let p0 = try a.string(1)
      let p1 = try a.number(2)
      return {
        let value = try await self.body(key: p0, index: p1)
        var w = self.nativeWriter()
        w.buffer(value)
        return .bytes(w.bytes)
      }
    },
    .sync { a in
      let p0 = try a.string(0)
      let p1 = try a.string(1)
      let p2 = try a.string(2)
      try self.update(key: p0, title: p1, icon: p2)
      return .void
    },
    .sync { a in
      let p0 = try a.string(0)
      try self.discard(key: p0)
      return .void
    },
    .event { active, _ in self.observe(.progressed, active: active) },
    .event { active, _ in self.observe(.clicked, active: active) },
    ]
  }

  func observe(_ member: SnBackgroundFetchObservable, active: Bool) {}

  func emitProgressed(_ detail: BackgroundFetchState) {
    var w = nativeWriter()
    do {
      try detail.write(to: &w)
    } catch {
      nativeFailed(error)
      return
    }
    nativeEmit(6, w)
  }

  func emitClicked(_ detail: String) {
    var w = nativeWriter()
    w.string(detail)
    nativeEmit(7, w)
  }
}
