// Generated from apple-sign-in.native.ts by Nativium. Edits are overwritten.

import Foundation
import Nativium

struct AppleSignInRecord: Sendable, Equatable {
  var code: String
  var idToken: String
  var state: String
  var email: String
  var givenName: String
  var familyName: String

  init(code: String, idToken: String, state: String, email: String, givenName: String, familyName: String) {
    self.code = code
    self.idToken = idToken
    self.state = state
    self.email = email
    self.givenName = givenName
    self.familyName = familyName
  }
}

extension AppleSignInRecord: NativeRecord {
  init(reading r: inout NativeReader) throws {
    self.code = try r.string()
    self.idToken = try r.string()
    self.state = try r.string()
    self.email = try r.string()
    self.givenName = try r.string()
    self.familyName = try r.string()
  }

  func write(to w: inout NativeWriter) throws {
    w.string(self.code)
    w.string(self.idToken)
    w.string(self.state)
    w.string(self.email)
    w.string(self.givenName)
    w.string(self.familyName)
  }
}

struct AppleSignInRequest: Sendable, Equatable {
  var scopes: [String]
  var state: String
  var nonce: String

  init(scopes: [String], state: String, nonce: String) {
    self.scopes = scopes
    self.state = state
    self.nonce = nonce
  }
}

extension AppleSignInRequest: NativeRecord {
  init(reading r: inout NativeReader) throws {
    self.scopes = try r.array { (r: inout NativeReader) throws in try r.string() }
    self.state = try r.string()
    self.nonce = try r.string()
  }

  func write(to w: inout NativeWriter) throws {
    try w.array(self.scopes) { (w: inout NativeWriter, x) throws in w.string(x) }
    w.string(self.state)
    w.string(self.nonce)
  }
}

@MainActor
protocol SnAppleSignInSpec: NativeModule {
  @concurrent func signInWithApple(request: AppleSignInRequest) async throws -> AppleSignInRecord
  func cancel() throws
}

extension SnAppleSignInSpec {
  static var nativeName: String { "sn.appleSignIn" }

  static var nativeHash: String { "c1008e5d024e8c43" }

  func nativeSlots() -> [NativeSlot] {
    [
    .async { a in
      var r = a.reader
      let p0 = try AppleSignInRequest(reading: &r)
      return {
        let value = try await self.signInWithApple(request: p0)
        var w = self.nativeWriter()
        try value.write(to: &w)
        return .bytes(w.bytes)
      }
    },
    .sync { a in
      try self.cancel()
      return .void
    },
    ]
  }
}
