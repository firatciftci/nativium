// Generated from launch.native.ts by Nativium. Edits are overwritten.

import Foundation

struct LaunchFile: Sendable, Equatable {
  var path: String
  var name: String
  var type: String

  init(path: String, name: String, type: String) {
    self.path = path
    self.name = name
    self.type = type
  }
}

extension LaunchFile: NativeRecord {
  init(reading r: inout NativeReader) throws {
    self.path = try r.string()
    self.name = try r.string()
    self.type = try r.string()
  }

  func write(to w: inout NativeWriter) throws {
    w.string(self.path)
    w.string(self.name)
    w.string(self.type)
  }
}

struct LaunchRecord: Sendable, Equatable {
  var url: String
  var isShare: Bool
  var title: String
  var text: String
  var files: [LaunchFile]
  var target: String

  init(url: String, isShare: Bool, title: String, text: String, files: [LaunchFile], target: String) {
    self.url = url
    self.isShare = isShare
    self.title = title
    self.text = text
    self.files = files
    self.target = target
  }
}

extension LaunchRecord: NativeRecord {
  init(reading r: inout NativeReader) throws {
    self.url = try r.string()
    self.isShare = try r.bool()
    self.title = try r.string()
    self.text = try r.string()
    self.files = try r.array { (r: inout NativeReader) throws in try LaunchFile(reading: &r) }
    self.target = try r.string()
  }

  func write(to w: inout NativeWriter) throws {
    w.string(self.url)
    w.bool(self.isShare)
    w.string(self.title)
    w.string(self.text)
    try w.array(self.files) { (w: inout NativeWriter, x) throws in try x.write(to: &w) }
    w.string(self.target)
  }
}

enum SnLaunchObservable: Sendable {
  case focused
}

@MainActor
protocol SnLaunchSpec: NativeModule {
  @concurrent func take() async throws -> [LaunchRecord]
  func observe(_ member: SnLaunchObservable, active: Bool)
}

extension SnLaunchSpec {
  static var nativeName: String { "sn.launch" }

  static var nativeHash: String { "7fb2d2a0233ce692" }

  func nativeSlots() -> [NativeSlot] {
    [
    .async { a in
      return {
        let value = try await self.take()
        var w = self.nativeWriter()
        try w.array(value) { (w: inout NativeWriter, x) throws in try x.write(to: &w) }
        return .bytes(w.bytes)
      }
    },
    .event { active, _ in self.observe(.focused, active: active) },
    ]
  }

  func observe(_ member: SnLaunchObservable, active: Bool) {}

  func emitFocused(_ detail: LaunchRecord) {
    var w = nativeWriter()
    do {
      try detail.write(to: &w)
    } catch {
      nativeFailed(error)
      return
    }
    nativeEmit(1, w)
  }
}
