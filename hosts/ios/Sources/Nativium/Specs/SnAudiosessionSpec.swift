// Generated from audio-session.native.ts by Nativium. Edits are overwritten.

import Foundation

enum AudioSessionType: String, NativeEnum {
  case auto = "auto"
  case playback = "playback"
  case transient = "transient"
  case transientSolo = "transient-solo"
  case ambient = "ambient"
  case playAndRecord = "play-and-record"
}

enum AudioSessionState: String, NativeEnum {
  case inactive = "inactive"
  case active = "active"
  case interrupted = "interrupted"
}

struct AudioSessionChange: Sendable, Equatable {
  var state: AudioSessionState

  init(state: AudioSessionState) {
    self.state = state
  }
}

extension AudioSessionChange: NativeRecord {
  init(reading r: inout NativeReader) throws {
    self.state = try r.enumeration(AudioSessionState.self)
  }

  func write(to w: inout NativeWriter) throws {
    w.enumeration(self.state)
  }
}

enum SnAudiosessionObservable: Sendable {
  case state
}

@MainActor
protocol SnAudiosessionSpec: NativeModule {
  func setType(type: AudioSessionType) throws
  func setActive(isActive: Bool) throws
  func observe(_ member: SnAudiosessionObservable, active: Bool)
}

extension SnAudiosessionSpec {
  static var nativeName: String { "sn.audiosession" }

  static var nativeHash: String { "c7ec4532502946f5" }

  func nativeSlots() -> [NativeSlot] {
    [
    .sync { a in
      let p0 = try a.enumeration(0, AudioSessionType.self)
      try self.setType(type: p0)
      return .void
    },
    .sync { a in
      let p0 = try a.bool(0)
      try self.setActive(isActive: p0)
      return .void
    },
    .event { active, _ in self.observe(.state, active: active) },
    ]
  }

  func observe(_ member: SnAudiosessionObservable, active: Bool) {}

  func emitState(_ detail: AudioSessionChange) {
    var w = nativeWriter()
    do {
      try detail.write(to: &w)
    } catch {
      nativeFailed(error)
      return
    }
    nativeEmit(2, w)
  }
}
