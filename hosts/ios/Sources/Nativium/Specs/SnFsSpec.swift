// Generated from file-system.native.ts by Nativium. Edits are overwritten.

import Foundation

struct FileEntry: Sendable, Equatable {
  var name: String
  var isDirectory: Bool

  init(name: String, isDirectory: Bool) {
    self.name = name
    self.isDirectory = isDirectory
  }
}

extension FileEntry: NativeRecord {
  init(reading r: inout NativeReader) throws {
    self.name = try r.string()
    self.isDirectory = try r.bool()
  }

  func write(to w: inout NativeWriter) throws {
    w.string(self.name)
    w.bool(self.isDirectory)
  }
}

protocol SnFsSpec: NativeWorkerModule {
  func kind(origin: String, path: String) throws -> String?
  func list(origin: String, path: String) throws -> [FileEntry]
  func createDirectory(origin: String, path: String) throws
  func createFile(origin: String, path: String) throws
  func remove(origin: String, path: String) throws
  func move(origin: String, from: String, to: String) throws
  func copy(origin: String, from: String, to: String) throws
  func modified(origin: String, path: String) throws -> Double
  func `open`(origin: String, path: String) throws -> Int
  func close(file: Int) throws
  func read(file: Int, offset: Double, length: Int) throws -> Data
  func write(file: Int, offset: Double, data: RawSpan) throws
  func truncate(file: Int, size: Double) throws
  func size(file: Int) throws -> Double
  func flush(file: Int) throws
  func lock(origin: String, path: String, mode: String) throws -> Int
  func unlock(token: Int) throws
  func isLocked(origin: String, path: String) throws -> Bool
}

extension SnFsSpec {
  static var nativeName: String { "sn.fs" }

  static var nativeHash: String { "76c334a6012e33fa" }

  func nativeSlots() -> [NativeWorkerSlot] {
    [
    .sync { a in
      let p0 = try a.string(0)
      let p1 = try a.string(1)
      let value = try self.kind(origin: p0, path: p1)
      var w = self.nativeWriter()
      try w.optional(value) { (w: inout NativeWriter, x) throws in w.string(x) }
      return .bytes(w.bytes)
    },
    .sync { a in
      let p0 = try a.string(0)
      let p1 = try a.string(1)
      let value = try self.list(origin: p0, path: p1)
      var w = self.nativeWriter()
      try w.array(value) { (w: inout NativeWriter, x) throws in try x.write(to: &w) }
      return .bytes(w.bytes)
    },
    .sync { a in
      let p0 = try a.string(0)
      let p1 = try a.string(1)
      try self.createDirectory(origin: p0, path: p1)
      return .void
    },
    .sync { a in
      let p0 = try a.string(0)
      let p1 = try a.string(1)
      try self.createFile(origin: p0, path: p1)
      return .void
    },
    .sync { a in
      let p0 = try a.string(0)
      let p1 = try a.string(1)
      try self.remove(origin: p0, path: p1)
      return .void
    },
    .sync { a in
      let p0 = try a.string(0)
      let p1 = try a.string(1)
      let p2 = try a.string(2)
      try self.move(origin: p0, from: p1, to: p2)
      return .void
    },
    .sync { a in
      let p0 = try a.string(0)
      let p1 = try a.string(1)
      let p2 = try a.string(2)
      try self.copy(origin: p0, from: p1, to: p2)
      return .void
    },
    .sync { a in
      let p0 = try a.string(0)
      let p1 = try a.string(1)
      return .number(try self.modified(origin: p0, path: p1))
    },
    .sync { a in
      let p0 = try a.string(0)
      let p1 = try a.string(1)
      return .number(Double(try self.`open`(origin: p0, path: p1)))
    },
    .sync { a in
      let p0 = try a.int(0)
      try self.close(file: p0)
      return .void
    },
    .sync { a in
      let p0 = try a.int(0)
      let p1 = try a.number(1)
      let p2 = try a.int(2)
      let value = try self.read(file: p0, offset: p1, length: p2)
      var w = self.nativeWriter()
      w.buffer(value)
      return .bytes(w.bytes)
    },
    .sync { a in
      let p0 = try a.int(0)
      let p1 = try a.number(1)
      try a.withSpan(2) { p2 in try self.write(file: p0, offset: p1, data: p2) }
      return .void
    },
    .sync { a in
      let p0 = try a.int(0)
      let p1 = try a.number(1)
      try self.truncate(file: p0, size: p1)
      return .void
    },
    .sync { a in
      let p0 = try a.int(0)
      return .number(try self.size(file: p0))
    },
    .sync { a in
      let p0 = try a.int(0)
      try self.flush(file: p0)
      return .void
    },
    .sync { a in
      let p0 = try a.string(0)
      let p1 = try a.string(1)
      let p2 = try a.string(2)
      return .number(Double(try self.lock(origin: p0, path: p1, mode: p2)))
    },
    .sync { a in
      let p0 = try a.int(0)
      try self.unlock(token: p0)
      return .void
    },
    .sync { a in
      let p0 = try a.string(0)
      let p1 = try a.string(1)
      return .bool(try self.isLocked(origin: p0, path: p1))
    },
    ]
  }
}
