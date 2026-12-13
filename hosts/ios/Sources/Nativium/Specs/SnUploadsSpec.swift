// Generated from uploads.native.ts by Nativium. Edits are overwritten.

import Foundation

@MainActor
protocol SnUploadsSpec: NativeModule {
  func start(id: Double, method: String, url: String, headers: [[String]], hasCredentials: Bool) throws
  func write(id: Double, data: RawSpan) throws
  func end(id: Double) throws
}

extension SnUploadsSpec {
  static var nativeName: String { "sn.uploads" }

  static var nativeHash: String { "acc484c4fd02a63c" }

  func nativeSlots() -> [NativeSlot] {
    [
    .sync { a in
      var r = a.reader
      let p0 = try a.number(0)
      let p1 = try a.string(1)
      let p2 = try a.string(2)
      let p3 = try r.array { (r: inout NativeReader) throws in try r.array { (r: inout NativeReader) throws in try r.string() } }
      let p4 = try a.bool(3)
      try self.start(id: p0, method: p1, url: p2, headers: p3, hasCredentials: p4)
      return .void
    },
    .sync { a in
      let p0 = try a.number(0)
      try a.withSpan(1) { p1 in try self.write(id: p0, data: p1) }
      return .void
    },
    .sync { a in
      let p0 = try a.number(0)
      try self.end(id: p0)
      return .void
    },
    ]
  }
}
