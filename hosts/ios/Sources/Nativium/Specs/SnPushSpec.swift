// Generated from push.native.ts by Nativium. Edits are overwritten.

import Foundation

struct PushDelivery: Sendable, Equatable {
  var id: String
  var subscription: String
  var payload: String

  init(id: String, subscription: String, payload: String) {
    self.id = id
    self.subscription = subscription
    self.payload = payload
  }
}

extension PushDelivery: NativeRecord {
  init(reading r: inout NativeReader) throws {
    self.id = try r.string()
    self.subscription = try r.string()
    self.payload = try r.string()
  }

  func write(to w: inout NativeWriter) throws {
    w.string(self.id)
    w.string(self.subscription)
    w.string(self.payload)
  }
}

enum SnPushObservable: Sendable {
  case received
}

@MainActor
protocol SnPushSpec: NativeModule {
  @concurrent func register() async throws -> String
  @concurrent func unregister() async throws
  func finish(id: String) throws
  func observe(_ member: SnPushObservable, active: Bool)
}

extension SnPushSpec {
  static var nativeName: String { "sn.push" }

  static var nativeHash: String { "f060149f6dbd405f" }

  func nativeSlots() -> [NativeSlot] {
    [
    .async { a in
      return {
        return .string(try await self.register())
      }
    },
    .async { a in
      return {
        try await self.unregister()
        return .void
      }
    },
    .sync { a in
      let p0 = try a.string(0)
      try self.finish(id: p0)
      return .void
    },
    .event { active, _ in self.observe(.received, active: active) },
    ]
  }

  func observe(_ member: SnPushObservable, active: Bool) {}

  func emitReceived(_ detail: PushDelivery) {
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
