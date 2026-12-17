// Generated from credentials.native.ts by Nativium. Edits are overwritten.

import Foundation
import Nativium

enum OtpStatus: String, NativeEnum {
  case received = "received"
  case declined = "declined"
  case timeout = "timeout"
  case unavailable = "unavailable"
}

struct OtpReceipt: Sendable, Equatable {
  var status: OtpStatus
  var message: String

  init(status: OtpStatus, message: String) {
    self.status = status
    self.message = message
  }
}

extension OtpReceipt: NativeRecord {
  init(reading r: inout NativeReader) throws {
    self.status = try r.enumeration(OtpStatus.self)
    self.message = try r.string()
  }

  func write(to w: inout NativeWriter) throws {
    w.enumeration(self.status)
    w.string(self.message)
  }
}

@MainActor
protocol SnCredentialsSpec: NativeModule {
  @concurrent func isAvailable() async throws -> Bool
  @concurrent func create(request: String) async throws -> String
  @concurrent func get(request: String) async throws -> String
  func cancel() throws
  @concurrent func googleIdToken(clientId: String, nonce: String, isAutoSelect: Bool, isAuthorizedOnly: Bool) async throws -> String
  @concurrent func receiveOtp() async throws -> OtpReceipt
  func stopOtp() throws
}

extension SnCredentialsSpec {
  static var nativeName: String { "sn.credentials" }

  static var nativeHash: String { "7e04773c80375e34" }

  func nativeSlots() -> [NativeSlot] {
    [
    .async { a in
      return {
        return .bool(try await self.isAvailable())
      }
    },
    .async { a in
      let p0 = try a.string(1)
      return {
        return .string(try await self.create(request: p0))
      }
    },
    .async { a in
      let p0 = try a.string(1)
      return {
        return .string(try await self.get(request: p0))
      }
    },
    .sync { a in
      try self.cancel()
      return .void
    },
    .async { a in
      let p0 = try a.string(1)
      let p1 = try a.string(2)
      let p2 = try a.bool(3)
      let p3 = try a.bool(4)
      return {
        return .string(try await self.googleIdToken(clientId: p0, nonce: p1, isAutoSelect: p2, isAuthorizedOnly: p3))
      }
    },
    .async { a in
      return {
        let value = try await self.receiveOtp()
        var w = self.nativeWriter()
        try value.write(to: &w)
        return .bytes(w.bytes)
      }
    },
    .sync { a in
      try self.stopOtp()
      return .void
    },
    ]
  }
}
