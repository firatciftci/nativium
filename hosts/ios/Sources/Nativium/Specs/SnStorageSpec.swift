// Generated from storage.native.ts by Nativium. Edits are overwritten.

import Foundation

struct StoreEstimate: Sendable, Equatable {
  var usage: Double
  var quota: Double

  init(usage: Double, quota: Double) {
    self.usage = usage
    self.quota = quota
  }
}

extension StoreEstimate: NativeRecord {
  init(reading r: inout NativeReader) throws {
    self.usage = try r.f64()
    self.quota = try r.f64()
  }

  func write(to w: inout NativeWriter) throws {
    w.f64(self.usage)
    w.f64(self.quota)
  }
}

@MainActor
protocol SnStorageSpec: NativeModule {
  func session(origin: String) throws -> [String: String]
  func setSession(origin: String, key: String, value: String?) throws
  func clearSession(origin: String) throws
  func sessionVersion(origin: String) throws -> Double
  @concurrent func read(origin: String, ranges: Data, limit: Double?, isReverse: Bool) async throws -> Data
  @concurrent func write(origin: String, ops: Data) async throws
  func estimate(origin: String) throws -> StoreEstimate
}

extension SnStorageSpec {
  static var nativeName: String { "sn.storage" }

  static var nativeHash: String { "1ccc64d1a87889c1" }

  func nativeSlots() -> [NativeSlot] {
    [
    .sync { a in
      let p0 = try a.string(0)
      let value = try self.session(origin: p0)
      var w = self.nativeWriter()
      try w.map(value) { (w: inout NativeWriter, x) throws in w.string(x) }
      return .bytes(w.bytes)
    },
    .sync { a in
      var r = a.reader
      let p0 = try a.string(0)
      let p1 = try a.string(1)
      let p2 = try r.optional { (r: inout NativeReader) throws in try r.string() }
      try self.setSession(origin: p0, key: p1, value: p2)
      return .void
    },
    .sync { a in
      let p0 = try a.string(0)
      try self.clearSession(origin: p0)
      return .void
    },
    .sync { a in
      let p0 = try a.string(0)
      return .number(try self.sessionVersion(origin: p0))
    },
    .async { a in
      var r = a.reader
      let p0 = try a.string(1)
      let p1 = try r.buffer()
      let p2 = try r.optional { (r: inout NativeReader) throws in try r.f64() }
      let p3 = try a.bool(2)
      return {
        let value = try await self.read(origin: p0, ranges: p1, limit: p2, isReverse: p3)
        var w = self.nativeWriter()
        w.buffer(value)
        return .bytes(w.bytes)
      }
    },
    .async { a in
      var r = a.reader
      let p0 = try a.string(1)
      let p1 = try r.buffer()
      return {
        try await self.write(origin: p0, ops: p1)
        return .void
      }
    },
    .sync { a in
      let p0 = try a.string(0)
      let value = try self.estimate(origin: p0)
      var w = self.nativeWriter()
      try value.write(to: &w)
      return .bytes(w.bytes)
    },
    ]
  }
}
