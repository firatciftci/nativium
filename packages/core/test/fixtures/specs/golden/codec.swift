// Generated from codec.native.ts by Nativium. Edits are overwritten.

import Foundation
import Nativium

struct Quaternion: Sendable, Equatable {
  var x: Double
  var y: Double
  var z: Double
  var w: Double

  init(x: Double, y: Double, z: Double, w: Double) {
    self.x = x
    self.y = y
    self.z = z
    self.w = w
  }
}

extension Quaternion: NativeRecord {
  init(reading r: inout NativeReader) throws {
    self.x = try r.f64()
    self.y = try r.f64()
    self.z = try r.f64()
    self.w = try r.f64()
  }

  func write(to w: inout NativeWriter) throws {
    w.f64(self.x)
    w.f64(self.y)
    w.f64(self.z)
    w.f64(self.w)
  }
}

struct Sample: Sendable, Equatable {
  var r: String
  var w: [Double]
  var x: Quaternion?
  var value: Bool

  init(r: String, w: [Double], x: Quaternion? = nil, value: Bool) {
    self.r = r
    self.w = w
    self.x = x
    self.value = value
  }
}

extension Sample: NativeRecord {
  init(reading r: inout NativeReader) throws {
    self.r = try r.string()
    self.w = try r.array { (r: inout NativeReader) throws in try r.f64() }
    self.x = try r.optional { (r: inout NativeReader) throws in try Quaternion(reading: &r) }
    self.value = try r.bool()
  }

  func write(to w: inout NativeWriter) throws {
    w.string(self.r)
    try w.array(self.w) { (w: inout NativeWriter, x) throws in w.f64(x) }
    try w.optional(self.x) { (w: inout NativeWriter, x) throws in try x.write(to: &w) }
    w.bool(self.value)
  }
}

enum CodecObservable: Sendable {
  case sampled
}

@MainActor
protocol CodecSpec: NativeModule {
  func echo(sample: Sample) throws -> Sample
  @concurrent func mix(r: Double, w: String, value: Quaternion) async throws -> Quaternion
  func observe(_ member: CodecObservable, active: Bool)
}

extension CodecSpec {
  static var nativeName: String { "Codec" }

  static var nativeHash: String { "f3a3adef4ab1f16b" }

  func nativeSlots() -> [NativeSlot] {
    [
    .sync { a in
      var r = a.reader
      let p0 = try Sample(reading: &r)
      let value = try self.echo(sample: p0)
      var w = self.nativeWriter()
      try value.write(to: &w)
      return .bytes(w.bytes)
    },
    .async { a in
      var r = a.reader
      let p0 = try a.number(1)
      let p1 = try a.string(2)
      let p2 = try Quaternion(reading: &r)
      return {
        let value = try await self.mix(r: p0, w: p1, value: p2)
        var w = self.nativeWriter()
        try value.write(to: &w)
        return .bytes(w.bytes)
      }
    },
    .event { active, _ in self.observe(.sampled, active: active) },
    ]
  }

  func observe(_ member: CodecObservable, active: Bool) {}

  func emitSampled(_ detail: Sample) {
    var w = nativeWriter()
    do {
      try detail.write(to: &w)
    } catch {
      nativeFailed(error)
      return
    }
    nativeEmit(2, w)
  }
}
