// Generated from hasher.native.ts by Nativium. Edits are overwritten.

import Foundation
import Nativium

struct Digest: Sendable, Equatable {
  var hex: String
  var length: Int

  init(hex: String, length: Int) {
    self.hex = hex
    self.length = length
  }
}

extension Digest: NativeRecord {
  init(reading r: inout NativeReader) throws {
    self.hex = try r.string()
    self.length = try r.int()
  }

  func write(to w: inout NativeWriter) throws {
    w.string(self.hex)
    try w.int(self.length)
  }
}

struct HasherProgressDetail: Sendable, Equatable {
  var done: Double

  init(done: Double) {
    self.done = done
  }
}

extension HasherProgressDetail: NativeRecord {
  init(reading r: inout NativeReader) throws {
    self.done = try r.f64()
  }

  func write(to w: inout NativeWriter) throws {
    w.f64(self.done)
  }
}

enum HasherObservable: Sendable {
  case progress
}

/// Hashes bytes off the main thread.
protocol HasherSpec: NativeWorkerModule {
  var thread: String { get }
  func sum(values: [Double]) throws -> Double
  @concurrent func digest(data: Data) async throws -> Digest
  func observe(_ member: HasherObservable, active: Bool)
}

extension HasherSpec {
  static var nativeName: String { "Hasher" }

  static var nativeHash: String { "26199e748be5e1f8" }

  func nativeSlots() -> [NativeWorkerSlot] {
    [
    .sync { _ in
      return .string(self.thread)
    },
    .sync { a in
      var r = a.reader
      let p0 = try r.array { (r: inout NativeReader) throws in try r.f64() }
      return .number(try self.sum(values: p0))
    },
    .async { a in
      var r = a.reader
      let p0 = try r.buffer()
      return {
        let value = try await self.digest(data: p0)
        var w = self.nativeWriter()
        try value.write(to: &w)
        return .bytes(w.bytes)
      }
    },
    .event { active, _ in self.observe(.progress, active: active) },
    ]
  }

  func observe(_ member: HasherObservable, active: Bool) {}

  func emitProgress(_ detail: HasherProgressDetail) {
    var w = nativeWriter()
    do {
      try detail.write(to: &w)
    } catch {
      nativeFailed(error)
      return
    }
    nativeEmit(3, w)
  }
}
