// Generated from deck.native.ts by Nativium. Edits are overwritten.

import Foundation
import Nativium

struct Shelf: Sendable, Equatable {
  var sessions: [Session]

  init(sessions: [Session]) {
    self.sessions = sessions
  }
}

extension Shelf: NativeRecord {
  init(reading r: inout NativeReader) throws {
    self.sessions = try r.array { (r: inout NativeReader) throws in try r.object(Session.self) }
  }

  func write(to w: inout NativeWriter) throws {
    try w.array(self.sessions) { (w: inout NativeWriter, x) throws in try w.object(x) }
  }
}

/// Holds sessions that another spec declares.
@MainActor
protocol DeckSpec: NativeModule {
  func hold(session: Session) throws -> Int
  func shelf() throws -> Shelf
  @concurrent func first() async throws -> Session?
}

extension DeckSpec {
  static var nativeName: String { "Deck" }

  static var nativeHash: String { "f2d0db79933241fe" }

  func nativeSlots() -> [NativeSlot] {
    [
    .sync { a in
      let p0 = try a.object(0, Session.self)
      return .number(Double(try self.hold(session: p0)))
    },
    .sync { a in
      let value = try self.shelf()
      var w = self.nativeWriter()
      try value.write(to: &w)
      return .bytes(w.bytes)
    },
    .async { a in
      return {
        return .number(try self.nativeSend(try await self.first()))
      }
    },
    ]
  }
}
