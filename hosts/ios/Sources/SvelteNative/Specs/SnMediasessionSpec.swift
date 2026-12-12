// Generated from media-session.native.ts by Svelte Native. Edits are overwritten.

import Foundation

struct MediaSessionImage: Sendable, Equatable {
  var src: String
  var sizes: String
  var type: String

  init(src: String, sizes: String, type: String) {
    self.src = src
    self.sizes = sizes
    self.type = type
  }
}

extension MediaSessionImage: NativeRecord {
  init(reading r: inout NativeReader) throws {
    self.src = try r.string()
    self.sizes = try r.string()
    self.type = try r.string()
  }

  func write(to w: inout NativeWriter) throws {
    w.string(self.src)
    w.string(self.sizes)
    w.string(self.type)
  }
}

struct MediaSessionState: Sendable, Equatable {
  var isActive: Bool
  var isPlaying: Bool
  var title: String
  var artist: String
  var album: String
  var artwork: [MediaSessionImage]
  var actions: [String]
  var duration: Double
  var position: Double
  var rate: Double

  init(isActive: Bool, isPlaying: Bool, title: String, artist: String, album: String, artwork: [MediaSessionImage], actions: [String], duration: Double, position: Double, rate: Double) {
    self.isActive = isActive
    self.isPlaying = isPlaying
    self.title = title
    self.artist = artist
    self.album = album
    self.artwork = artwork
    self.actions = actions
    self.duration = duration
    self.position = position
    self.rate = rate
  }
}

extension MediaSessionState: NativeRecord {
  init(reading r: inout NativeReader) throws {
    self.isActive = try r.bool()
    self.isPlaying = try r.bool()
    self.title = try r.string()
    self.artist = try r.string()
    self.album = try r.string()
    self.artwork = try r.array { (r: inout NativeReader) throws in try MediaSessionImage(reading: &r) }
    self.actions = try r.array { (r: inout NativeReader) throws in try r.string() }
    self.duration = try r.f64()
    self.position = try r.f64()
    self.rate = try r.f64()
  }

  func write(to w: inout NativeWriter) throws {
    w.bool(self.isActive)
    w.bool(self.isPlaying)
    w.string(self.title)
    w.string(self.artist)
    w.string(self.album)
    try w.array(self.artwork) { (w: inout NativeWriter, x) throws in try x.write(to: &w) }
    try w.array(self.actions) { (w: inout NativeWriter, x) throws in w.string(x) }
    w.f64(self.duration)
    w.f64(self.position)
    w.f64(self.rate)
  }
}

struct MediaSessionCommand: Sendable, Equatable {
  var action: String
  var seekTime: Double
  var seekOffset: Double

  init(action: String, seekTime: Double, seekOffset: Double) {
    self.action = action
    self.seekTime = seekTime
    self.seekOffset = seekOffset
  }
}

extension MediaSessionCommand: NativeRecord {
  init(reading r: inout NativeReader) throws {
    self.action = try r.string()
    self.seekTime = try r.f64()
    self.seekOffset = try r.f64()
  }

  func write(to w: inout NativeWriter) throws {
    w.string(self.action)
    w.f64(self.seekTime)
    w.f64(self.seekOffset)
  }
}

enum SnMediasessionObservable: Sendable {
  case action
}

@MainActor
protocol SnMediasessionSpec: NativeModule {
  func update(state: MediaSessionState) throws
  func observe(_ member: SnMediasessionObservable, active: Bool)
}

extension SnMediasessionSpec {
  static var nativeName: String { "sn.mediasession" }

  static var nativeHash: String { "0182e4c6ce14a07b" }

  func nativeSlots() -> [NativeSlot] {
    [
    .sync { a in
      var r = a.reader
      let p0 = try MediaSessionState(reading: &r)
      try self.update(state: p0)
      return .void
    },
    .event { active, _ in self.observe(.action, active: active) },
    ]
  }

  func observe(_ member: SnMediasessionObservable, active: Bool) {}

  func emitAction(_ detail: MediaSessionCommand) {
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
