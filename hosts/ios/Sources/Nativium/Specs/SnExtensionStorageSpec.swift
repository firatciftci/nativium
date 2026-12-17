// Generated from extension-storage.native.ts by Nativium. Edits are overwritten.

import Foundation

@MainActor
protocol SnExtensionStorageSpec: NativeModule {
  func get(key: String) throws -> JSONValue
  func set(key: String, value: JSONValue) throws
  func delete(key: String) throws
  func keys() throws -> [String]
  func reloadWidgets(kind: String) throws
}

extension SnExtensionStorageSpec {
  static var nativeName: String { "sn.extensionStorage" }

  static var nativeHash: String { "617dbcf05de87be9" }

  func nativeSlots() -> [NativeSlot] {
    [
    .sync { a in
      let p0 = try a.string(0)
      let value = try self.get(key: p0)
      var w = self.nativeWriter()
      w.json(value)
      return .bytes(w.bytes)
    },
    .sync { a in
      var r = a.reader
      let p0 = try a.string(0)
      let p1 = try r.json()
      try self.set(key: p0, value: p1)
      return .void
    },
    .sync { a in
      let p0 = try a.string(0)
      try self.delete(key: p0)
      return .void
    },
    .sync { a in
      let value = try self.keys()
      var w = self.nativeWriter()
      try w.array(value) { (w: inout NativeWriter, x) throws in w.string(x) }
      return .bytes(w.bytes)
    },
    .sync { a in
      let p0 = try a.string(0)
      try self.reloadWidgets(kind: p0)
      return .void
    },
    ]
  }
}
