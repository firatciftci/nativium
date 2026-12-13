// Generated from files.native.ts by Nativium. Edits are overwritten.

import Foundation

struct PickedFiles: Sendable, Equatable {
  var node: Double
  var files: [BlobRef]?

  init(node: Double, files: [BlobRef]? = nil) {
    self.node = node
    self.files = files
  }
}

extension PickedFiles: NativeRecord {
  init(reading r: inout NativeReader) throws {
    self.node = try r.f64()
    self.files = try r.optional { (r: inout NativeReader) throws in try r.array { (r: inout NativeReader) throws in try r.file() } }
  }

  func write(to w: inout NativeWriter) throws {
    w.f64(self.node)
    try w.optional(self.files) { (w: inout NativeWriter, x) throws in try w.array(x) { (w: inout NativeWriter, x) throws in w.file(x) } }
  }
}

enum SnFilesObservable: Sendable {
  case picked
}

@MainActor
protocol SnFilesSpec: NativeModule {
  func pick(node: Double, accept: String, isMultiple: Bool, capture: String?) throws
  func complete(files: [BlobRef]) throws -> Bool
  func save(file: BlobRef) throws
  func observe(_ member: SnFilesObservable, active: Bool)
}

extension SnFilesSpec {
  static var nativeName: String { "sn.files" }

  static var nativeHash: String { "8b4cca50b20ec548" }

  func nativeSlots() -> [NativeSlot] {
    [
    .sync { a in
      var r = a.reader
      let p0 = try a.number(0)
      let p1 = try a.string(1)
      let p2 = try a.bool(2)
      let p3 = try r.optional { (r: inout NativeReader) throws in try r.string() }
      try self.pick(node: p0, accept: p1, isMultiple: p2, capture: p3)
      return .void
    },
    .sync { a in
      var r = a.reader
      let p0 = try r.array { (r: inout NativeReader) throws in try r.file() }
      return .bool(try self.complete(files: p0))
    },
    .sync { a in
      var r = a.reader
      let p0 = try r.file()
      try self.save(file: p0)
      return .void
    },
    .event { active, _ in self.observe(.picked, active: active) },
    ]
  }

  func observe(_ member: SnFilesObservable, active: Bool) {}

  func emitPicked(_ detail: PickedFiles) {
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
