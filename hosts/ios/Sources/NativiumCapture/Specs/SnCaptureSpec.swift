// Generated from capture.native.ts by Nativium. Edits are overwritten.

import Foundation
import Nativium

enum CaptureKind: String, NativeEnum {
  case audioinput = "audioinput"
  case videoinput = "videoinput"
}

enum CaptureState: String, NativeEnum {
  case granted = "granted"
  case denied = "denied"
  case prompt = "prompt"
}

enum CapturePermission: String, NativeEnum {
  case camera = "camera"
  case microphone = "microphone"
}

struct CaptureSource: Sendable, Equatable {
  var kind: CaptureKind
  var id: String
  var label: String
  var group: String
  var facing: String
  var formats: [[Double]]

  init(kind: CaptureKind, id: String, label: String, group: String, facing: String, formats: [[Double]]) {
    self.kind = kind
    self.id = id
    self.label = label
    self.group = group
    self.facing = facing
    self.formats = formats
  }
}

extension CaptureSource: NativeRecord {
  init(reading r: inout NativeReader) throws {
    self.kind = try r.enumeration(CaptureKind.self)
    self.id = try r.string()
    self.label = try r.string()
    self.group = try r.string()
    self.facing = try r.string()
    self.formats = try r.array { (r: inout NativeReader) throws in try r.array { (r: inout NativeReader) throws in try r.f64() } }
  }

  func write(to w: inout NativeWriter) throws {
    w.enumeration(self.kind)
    w.string(self.id)
    w.string(self.label)
    w.string(self.group)
    w.string(self.facing)
    try w.array(self.formats) { (w: inout NativeWriter, x) throws in try w.array(x) { (w: inout NativeWriter, x) throws in w.f64(x) } }
  }
}

struct CaptureRequest: Sendable, Equatable {
  var width: Int
  var height: Int
  var sourceWidth: Int
  var sourceHeight: Int
  var frameRate: Double
  var sampleRate: Int
  var channelCount: Int
  var isProcessed: Bool

  init(width: Int, height: Int, sourceWidth: Int, sourceHeight: Int, frameRate: Double, sampleRate: Int, channelCount: Int, isProcessed: Bool) {
    self.width = width
    self.height = height
    self.sourceWidth = sourceWidth
    self.sourceHeight = sourceHeight
    self.frameRate = frameRate
    self.sampleRate = sampleRate
    self.channelCount = channelCount
    self.isProcessed = isProcessed
  }
}

extension CaptureRequest: NativeRecord {
  init(reading r: inout NativeReader) throws {
    self.width = try r.int()
    self.height = try r.int()
    self.sourceWidth = try r.int()
    self.sourceHeight = try r.int()
    self.frameRate = try r.f64()
    self.sampleRate = try r.int()
    self.channelCount = try r.int()
    self.isProcessed = try r.bool()
  }

  func write(to w: inout NativeWriter) throws {
    try w.int(self.width)
    try w.int(self.height)
    try w.int(self.sourceWidth)
    try w.int(self.sourceHeight)
    w.f64(self.frameRate)
    try w.int(self.sampleRate)
    try w.int(self.channelCount)
    w.bool(self.isProcessed)
  }
}

enum SnCaptureObservable: Sendable {
  case changed
}

@MainActor
protocol SnCaptureSpec: NativeModule {
  func sources() throws -> [CaptureSource]
  func `open`(id: String, request: CaptureRequest) throws -> Int
  func reconfigure(track: Int, request: CaptureRequest) throws -> Bool
  @concurrent func permission(name: CapturePermission, isAsking: Bool) async throws -> CaptureState
  func observe(_ member: SnCaptureObservable, active: Bool)
}

extension SnCaptureSpec {
  static var nativeName: String { "sn.capture" }

  static var nativeHash: String { "f33148853285bb92" }

  func nativeSlots() -> [NativeSlot] {
    [
    .sync { a in
      let value = try self.sources()
      var w = self.nativeWriter()
      try w.array(value) { (w: inout NativeWriter, x) throws in try x.write(to: &w) }
      return .bytes(w.bytes)
    },
    .sync { a in
      var r = a.reader
      let p0 = try a.string(0)
      let p1 = try CaptureRequest(reading: &r)
      return .number(Double(try self.`open`(id: p0, request: p1)))
    },
    .sync { a in
      var r = a.reader
      let p0 = try a.int(0)
      let p1 = try CaptureRequest(reading: &r)
      return .bool(try self.reconfigure(track: p0, request: p1))
    },
    .async { a in
      let p0 = try a.enumeration(1, CapturePermission.self)
      let p1 = try a.bool(2)
      return {
        return .number(Double(try await self.permission(name: p0, isAsking: p1).nativeIndex))
      }
    },
    .event { active, _ in self.observe(.changed, active: active) },
    ]
  }

  func observe(_ member: SnCaptureObservable, active: Bool) {}

  func emitChanged(_ detail: Int) {
    var w = nativeWriter()
    do {
      try w.int(detail)
    } catch {
      nativeFailed(error)
      return
    }
    nativeEmit(4, w)
  }
}
