// Generated from media.native.ts by Nativium. Edits are overwritten.

import Foundation
import SwiftUI
import UIKit

struct MediaCueShadow: Sendable, Equatable {
  var x: Double
  var y: Double
  var blur: Double
  var color: [Double]

  init(x: Double, y: Double, blur: Double, color: [Double]) {
    self.x = x
    self.y = y
    self.blur = blur
    self.color = color
  }
}

extension MediaCueShadow: NativeRecord {
  init(reading r: inout NativeReader) throws {
    self.x = try r.f64()
    self.y = try r.f64()
    self.blur = try r.f64()
    self.color = try r.array { (r: inout NativeReader) throws in try r.f64() }
  }

  func write(to w: inout NativeWriter) throws {
    w.f64(self.x)
    w.f64(self.y)
    w.f64(self.blur)
    try w.array(self.color) { (w: inout NativeWriter, x) throws in w.f64(x) }
  }
}

struct MediaCueRun: Sendable, Equatable {
  var text: String
  var bold: Bool
  var italic: Bool
  var underline: Bool
  var through: Bool
  var color: [Double]
  var background: [Double]
  var size: Double
  var family: String
  var shadows: [MediaCueShadow]

  init(text: String, bold: Bool, italic: Bool, underline: Bool, through: Bool, color: [Double], background: [Double], size: Double, family: String, shadows: [MediaCueShadow]) {
    self.text = text
    self.bold = bold
    self.italic = italic
    self.underline = underline
    self.through = through
    self.color = color
    self.background = background
    self.size = size
    self.family = family
    self.shadows = shadows
  }
}

extension MediaCueRun: NativeRecord {
  init(reading r: inout NativeReader) throws {
    self.text = try r.string()
    self.bold = try r.bool()
    self.italic = try r.bool()
    self.underline = try r.bool()
    self.through = try r.bool()
    self.color = try r.array { (r: inout NativeReader) throws in try r.f64() }
    self.background = try r.array { (r: inout NativeReader) throws in try r.f64() }
    self.size = try r.f64()
    self.family = try r.string()
    self.shadows = try r.array { (r: inout NativeReader) throws in try MediaCueShadow(reading: &r) }
  }

  func write(to w: inout NativeWriter) throws {
    w.string(self.text)
    w.bool(self.bold)
    w.bool(self.italic)
    w.bool(self.underline)
    w.bool(self.through)
    try w.array(self.color) { (w: inout NativeWriter, x) throws in w.f64(x) }
    try w.array(self.background) { (w: inout NativeWriter, x) throws in w.f64(x) }
    w.f64(self.size)
    w.string(self.family)
    try w.array(self.shadows) { (w: inout NativeWriter, x) throws in try x.write(to: &w) }
  }
}

struct MediaCueOutline: Sendable, Equatable {
  var start: Double
  var end: Double
  var width: Double
  var offset: Double
  var style: String
  var color: [Double]

  init(start: Double, end: Double, width: Double, offset: Double, style: String, color: [Double]) {
    self.start = start
    self.end = end
    self.width = width
    self.offset = offset
    self.style = style
    self.color = color
  }
}

extension MediaCueOutline: NativeRecord {
  init(reading r: inout NativeReader) throws {
    self.start = try r.f64()
    self.end = try r.f64()
    self.width = try r.f64()
    self.offset = try r.f64()
    self.style = try r.string()
    self.color = try r.array { (r: inout NativeReader) throws in try r.f64() }
  }

  func write(to w: inout NativeWriter) throws {
    w.f64(self.start)
    w.f64(self.end)
    w.f64(self.width)
    w.f64(self.offset)
    w.string(self.style)
    try w.array(self.color) { (w: inout NativeWriter, x) throws in w.f64(x) }
  }
}

struct MediaCue: Sendable, Equatable {
  var runs: [MediaCueRun]
  var outlines: [MediaCueOutline]
  var left: Double
  var width: Double
  var textAlign: String
  var line: Double
  var snapToLines: Bool
  var lineAlign: String

  init(runs: [MediaCueRun], outlines: [MediaCueOutline], left: Double, width: Double, textAlign: String, line: Double, snapToLines: Bool, lineAlign: String) {
    self.runs = runs
    self.outlines = outlines
    self.left = left
    self.width = width
    self.textAlign = textAlign
    self.line = line
    self.snapToLines = snapToLines
    self.lineAlign = lineAlign
  }
}

extension MediaCue: NativeRecord {
  init(reading r: inout NativeReader) throws {
    self.runs = try r.array { (r: inout NativeReader) throws in try MediaCueRun(reading: &r) }
    self.outlines = try r.array { (r: inout NativeReader) throws in try MediaCueOutline(reading: &r) }
    self.left = try r.f64()
    self.width = try r.f64()
    self.textAlign = try r.string()
    self.line = try r.f64()
    self.snapToLines = try r.bool()
    self.lineAlign = try r.string()
  }

  func write(to w: inout NativeWriter) throws {
    try w.array(self.runs) { (w: inout NativeWriter, x) throws in try x.write(to: &w) }
    try w.array(self.outlines) { (w: inout NativeWriter, x) throws in try x.write(to: &w) }
    w.f64(self.left)
    w.f64(self.width)
    w.string(self.textAlign)
    w.f64(self.line)
    w.bool(self.snapToLines)
    w.string(self.lineAlign)
  }
}

struct MediaMetadata: Sendable, Equatable {
  var duration: Double
  var live: Bool
  var width: Double
  var height: Double

  init(duration: Double, live: Bool, width: Double, height: Double) {
    self.duration = duration
    self.live = live
    self.width = width
    self.height = height
  }
}

extension MediaMetadata: NativeRecord {
  init(reading r: inout NativeReader) throws {
    self.duration = try r.f64()
    self.live = try r.bool()
    self.width = try r.f64()
    self.height = try r.f64()
  }

  func write(to w: inout NativeWriter) throws {
    w.f64(self.duration)
    w.bool(self.live)
    w.f64(self.width)
    w.f64(self.height)
  }
}

struct MediaLevel: Sendable, Equatable {
  var level: Int

  init(level: Int) {
    self.level = level
  }
}

extension MediaLevel: NativeRecord {
  init(reading r: inout NativeReader) throws {
    self.level = try r.int()
  }

  func write(to w: inout NativeWriter) throws {
    try w.int(self.level)
  }
}

struct MediaBuffered: Sendable, Equatable {
  var buffered: [[Double]]
  var seekable: [[Double]]
  var done: Bool

  init(buffered: [[Double]], seekable: [[Double]], done: Bool) {
    self.buffered = buffered
    self.seekable = seekable
    self.done = done
  }
}

extension MediaBuffered: NativeRecord {
  init(reading r: inout NativeReader) throws {
    self.buffered = try r.array { (r: inout NativeReader) throws in try r.array { (r: inout NativeReader) throws in try r.f64() } }
    self.seekable = try r.array { (r: inout NativeReader) throws in try r.array { (r: inout NativeReader) throws in try r.f64() } }
    self.done = try r.bool()
  }

  func write(to w: inout NativeWriter) throws {
    try w.array(self.buffered) { (w: inout NativeWriter, x) throws in try w.array(x) { (w: inout NativeWriter, x) throws in w.f64(x) } }
    try w.array(self.seekable) { (w: inout NativeWriter, x) throws in try w.array(x) { (w: inout NativeWriter, x) throws in w.f64(x) } }
    w.bool(self.done)
  }
}

struct MediaTime: Sendable, Equatable {
  var time: Double

  init(time: Double) {
    self.time = time
  }
}

extension MediaTime: NativeRecord {
  init(reading r: inout NativeReader) throws {
    self.time = try r.f64()
  }

  func write(to w: inout NativeWriter) throws {
    w.f64(self.time)
  }
}

struct MediaFailure: Sendable, Equatable {
  var code: Int
  var message: String

  init(code: Int, message: String) {
    self.code = code
    self.message = message
  }
}

extension MediaFailure: NativeRecord {
  init(reading r: inout NativeReader) throws {
    self.code = try r.int()
    self.message = try r.string()
  }

  func write(to w: inout NativeWriter) throws {
    try w.int(self.code)
    w.string(self.message)
  }
}

struct MediaAction: Sendable, Equatable {
  var action: String

  init(action: String) {
    self.action = action
  }
}

extension MediaAction: NativeRecord {
  init(reading r: inout NativeReader) throws {
    self.action = try r.string()
  }

  func write(to w: inout NativeWriter) throws {
    w.string(self.action)
  }
}

struct MediaVolume: Sendable, Equatable {
  var volume: Double
  var muted: Bool

  init(volume: Double, muted: Bool) {
    self.volume = volume
    self.muted = muted
  }
}

extension MediaVolume: NativeRecord {
  init(reading r: inout NativeReader) throws {
    self.volume = try r.f64()
    self.muted = try r.bool()
  }

  func write(to w: inout NativeWriter) throws {
    w.f64(self.volume)
    w.bool(self.muted)
  }
}

struct MediaFullscreen: Sendable, Equatable {
  var active: Bool

  init(active: Bool) {
    self.active = active
  }
}

extension MediaFullscreen: NativeRecord {
  init(reading r: inout NativeReader) throws {
    self.active = try r.bool()
  }

  func write(to w: inout NativeWriter) throws {
    w.bool(self.active)
  }
}

struct MediaPoster: Sendable, Equatable {
  var width: Double
  var height: Double

  init(width: Double, height: Double) {
    self.width = width
    self.height = height
  }
}

extension MediaPoster: NativeRecord {
  init(reading r: inout NativeReader) throws {
    self.width = try r.f64()
    self.height = try r.f64()
  }

  func write(to w: inout NativeWriter) throws {
    w.f64(self.width)
    w.f64(self.height)
  }
}

struct MediaPicture: Sendable, Equatable {
  var active: Bool
  var width: Double
  var height: Double

  init(active: Bool, width: Double, height: Double) {
    self.active = active
    self.width = width
    self.height = height
  }
}

extension MediaPicture: NativeRecord {
  init(reading r: inout NativeReader) throws {
    self.active = try r.bool()
    self.width = try r.f64()
    self.height = try r.f64()
  }

  func write(to w: inout NativeWriter) throws {
    w.bool(self.active)
    w.f64(self.width)
    w.f64(self.height)
  }
}

struct MediaFrame: Sendable, Equatable {
  var id: Int
  var width: Int
  var height: Int

  init(id: Int, width: Int, height: Int) {
    self.id = id
    self.width = width
    self.height = height
  }
}

extension MediaFrame: NativeRecord {
  init(reading r: inout NativeReader) throws {
    self.id = try r.int()
    self.width = try r.int()
    self.height = try r.int()
  }

  func write(to w: inout NativeWriter) throws {
    try w.int(self.id)
    try w.int(self.width)
    try w.int(self.height)
  }
}

struct MediaQuality: Sendable, Equatable {
  var total: Int
  var dropped: Int

  init(total: Int, dropped: Int) {
    self.total = total
    self.dropped = dropped
  }
}

extension MediaQuality: NativeRecord {
  init(reading r: inout NativeReader) throws {
    self.total = try r.int()
    self.dropped = try r.int()
  }

  func write(to w: inout NativeWriter) throws {
    try w.int(self.total)
    try w.int(self.dropped)
  }
}

struct MediaSourceFormat: Sendable, Equatable {
  var kind: String
  var codec: String
  var config: Data
  var width: Double
  var height: Double
  var channels: Double
  var rate: Double

  init(kind: String, codec: String, config: Data, width: Double, height: Double, channels: Double, rate: Double) {
    self.kind = kind
    self.codec = codec
    self.config = config
    self.width = width
    self.height = height
    self.channels = channels
    self.rate = rate
  }
}

extension MediaSourceFormat: NativeRecord {
  init(reading r: inout NativeReader) throws {
    self.kind = try r.string()
    self.codec = try r.string()
    self.config = try r.buffer()
    self.width = try r.f64()
    self.height = try r.f64()
    self.channels = try r.f64()
    self.rate = try r.f64()
  }

  func write(to w: inout NativeWriter) throws {
    w.string(self.kind)
    w.string(self.codec)
    w.buffer(self.config)
    w.f64(self.width)
    w.f64(self.height)
    w.f64(self.channels)
    w.f64(self.rate)
  }
}

struct SnMediaProps: Sendable, Equatable {
  var kind: String
  var src: String
  var track: Int
  var controls: Bool
  var controlsList: String
  var poster: String
  var showPoster: Bool
  var playing: Bool
  var muted: Bool
  var volume: Double
  var rate: Double
  var preload: String
  var fit: String
  var position: [Double]
  var rendering: String
  var cues: [MediaCue]
  var source: Int
  var tap: Int
  var sourceDuration: Double
  var sourceEnded: Bool
  var sourceTracks: Int

  init(kind: String, src: String, track: Int, controls: Bool, controlsList: String, poster: String, showPoster: Bool, playing: Bool, muted: Bool, volume: Double, rate: Double, preload: String, fit: String, position: [Double], rendering: String, cues: [MediaCue], source: Int, tap: Int, sourceDuration: Double, sourceEnded: Bool, sourceTracks: Int) {
    self.kind = kind
    self.src = src
    self.track = track
    self.controls = controls
    self.controlsList = controlsList
    self.poster = poster
    self.showPoster = showPoster
    self.playing = playing
    self.muted = muted
    self.volume = volume
    self.rate = rate
    self.preload = preload
    self.fit = fit
    self.position = position
    self.rendering = rendering
    self.cues = cues
    self.source = source
    self.tap = tap
    self.sourceDuration = sourceDuration
    self.sourceEnded = sourceEnded
    self.sourceTracks = sourceTracks
  }
}

extension SnMediaProps: NativeRecord {
  init(reading r: inout NativeReader) throws {
    self.kind = try r.string()
    self.src = try r.string()
    self.track = try r.int()
    self.controls = try r.bool()
    self.controlsList = try r.string()
    self.poster = try r.string()
    self.showPoster = try r.bool()
    self.playing = try r.bool()
    self.muted = try r.bool()
    self.volume = try r.f64()
    self.rate = try r.f64()
    self.preload = try r.string()
    self.fit = try r.string()
    self.position = try r.array { (r: inout NativeReader) throws in try r.f64() }
    self.rendering = try r.string()
    self.cues = try r.array { (r: inout NativeReader) throws in try MediaCue(reading: &r) }
    self.source = try r.int()
    self.tap = try r.int()
    self.sourceDuration = try r.f64()
    self.sourceEnded = try r.bool()
    self.sourceTracks = try r.int()
  }

  func write(to w: inout NativeWriter) throws {
    w.string(self.kind)
    w.string(self.src)
    try w.int(self.track)
    w.bool(self.controls)
    w.string(self.controlsList)
    w.string(self.poster)
    w.bool(self.showPoster)
    w.bool(self.playing)
    w.bool(self.muted)
    w.f64(self.volume)
    w.f64(self.rate)
    w.string(self.preload)
    w.string(self.fit)
    try w.array(self.position) { (w: inout NativeWriter, x) throws in w.f64(x) }
    w.string(self.rendering)
    try w.array(self.cues) { (w: inout NativeWriter, x) throws in try x.write(to: &w) }
    try w.int(self.source)
    try w.int(self.tap)
    w.f64(self.sourceDuration)
    w.bool(self.sourceEnded)
    try w.int(self.sourceTracks)
  }
}

struct SnMediaSize: Sendable, Equatable {
  var width: Double
  var height: Double

  init(width: Double, height: Double) {
    self.width = width
    self.height = height
  }
}

extension SnMediaSize: NativeRecord {
  init(reading r: inout NativeReader) throws {
    self.width = try r.f64()
    self.height = try r.f64()
  }

  func write(to w: inout NativeWriter) throws {
    w.f64(self.width)
    w.f64(self.height)
  }
}

@MainActor
protocol SnMediaSpec: NativeModule {

}

extension SnMediaSpec {
  static var nativeName: String { "sn.media" }

  static var nativeHash: String { "7354f1d152af64d6" }

  func nativeSlots() -> [NativeSlot] {
    [
    .sync { a in
      var r = a.reader
      let p0 = try a.int(0)
      let p1 = try SnMediaProps(reading: &r)
      let type: any SnMediaInstanceSpec.Type = SnMediaInstance.self
      return .number(try self.nativeSend(try type.init(node: p0, props: p1)))
    },
    .sync { a in
      let o: any SnMediaInstanceSpec = try a.object(0, SnMediaInstance.self)
      var r = a.reader
      let p0 = try a.int(1)
      let p1 = try SnMediaProps(reading: &r)
      let value = try o.update(changed: p0, props: p1)
      var w = self.nativeWriter()
      try value.write(to: &w)
      return .bytes(w.bytes)
    },
    .sync { a in
      let o: any SnMediaInstanceSpec = try a.object(0, SnMediaInstance.self)
      try o.close()
      return .void
    },
    .sync { a in
      let o: any SnMediaInstanceSpec = try a.object(0, SnMediaInstance.self)
      let p0 = try a.number(1)
      try o.seek(time: p0)
      return .void
    },
    .sync { a in
      let o: any SnMediaInstanceSpec = try a.object(0, SnMediaInstance.self)
      let p0 = try a.bool(1)
      try o.fullscreen(isActive: p0)
      return .void
    },
    .sync { a in
      let o: any SnMediaInstanceSpec = try a.object(0, SnMediaInstance.self)
      let p0 = try a.int(1)
      let value = try o.frame(previous: p0)
      var w = self.nativeWriter()
      try w.optional(value) { (w: inout NativeWriter, x) throws in try x.write(to: &w) }
      return .bytes(w.bytes)
    },
    .sync { a in
      let o: any SnMediaInstanceSpec = try a.object(0, SnMediaInstance.self)
      let p0 = try a.bool(1)
      try o.pictureInPicture(isActive: p0)
      return .void
    },
    .sync { a in
      let o: any SnMediaInstanceSpec = try a.object(0, SnMediaInstance.self)
      let value = try o.quality()
      var w = self.nativeWriter()
      try value.write(to: &w)
      return .bytes(w.bytes)
    },
    .sync { a in
      let o: any SnMediaInstanceSpec = try a.object(0, SnMediaInstance.self)
      var r = a.reader
      let p0 = try a.int(1)
      let p1 = try a.int(2)
      let p2 = try MediaSourceFormat(reading: &r)
      try o.sourceFormat(track: p0, format: p1, described: p2)
      return .void
    },
    .sync { a in
      let o: any SnMediaInstanceSpec = try a.object(0, SnMediaInstance.self)
      let p0 = try a.int(1)
      try a.withSpan(2) { p1 in try o.sourceFrames(track: p0, packed: p1) }
      return .void
    },
    .sync { a in
      let o: any SnMediaInstanceSpec = try a.object(0, SnMediaInstance.self)
      let p0 = try a.int(1)
      try a.withSpan(2) { p1 in try o.sourceRemove(track: p0, ids: p1) }
      return .void
    },
    .event { active, o in (o as? SnMediaInstance)?.observe(.metadata, active: active) },
    .event { active, o in (o as? SnMediaInstance)?.observe(.ready, active: active) },
    .event { active, o in (o as? SnMediaInstance)?.observe(.buffered, active: active) },
    .event { active, o in (o as? SnMediaInstance)?.observe(.time, active: active) },
    .event { active, o in (o as? SnMediaInstance)?.observe(.seeked, active: active) },
    .event { active, o in (o as? SnMediaInstance)?.observe(.ended, active: active) },
    .event { active, o in (o as? SnMediaInstance)?.observe(.error, active: active) },
    .event { active, o in (o as? SnMediaInstance)?.observe(.user, active: active) },
    .event { active, o in (o as? SnMediaInstance)?.observe(.volume, active: active) },
    .event { active, o in (o as? SnMediaInstance)?.observe(.seek, active: active) },
    .event { active, o in (o as? SnMediaInstance)?.observe(.fullscreen, active: active) },
    .event { active, o in (o as? SnMediaInstance)?.observe(.poster, active: active) },
    .event { active, o in (o as? SnMediaInstance)?.observe(.picture, active: active) },
    .event { active, o in (o as? SnMediaInstance)?.observe(.resize, active: active) },
    ]
  }
}

enum SnMediaInstanceObservable: Sendable {
  case metadata
  case ready
  case buffered
  case time
  case seeked
  case ended
  case error
  case user
  case volume
  case seek
  case fullscreen
  case poster
  case picture
  case resize
}

@MainActor
protocol SnMediaInstanceSpec: NativeObject, NativeClass {
  init(node: Int, props: SnMediaProps) throws
  func update(changed: Int, props: SnMediaProps) throws -> SnMediaSize
  func close() throws
  func seek(time: Double) throws
  func fullscreen(isActive: Bool) throws
  func frame(previous: Int) throws -> MediaFrame?
  func pictureInPicture(isActive: Bool) throws
  func quality() throws -> MediaQuality
  func sourceFormat(track: Int, format: Int, described: MediaSourceFormat) throws
  func sourceFrames(track: Int, packed: RawSpan) throws
  func sourceRemove(track: Int, ids: RawSpan) throws
  func observe(_ member: SnMediaInstanceObservable, active: Bool)
}

extension SnMediaInstanceSpec {
  nonisolated static var nativeModuleName: String { "sn.media" }

  func observe(_ member: SnMediaInstanceObservable, active: Bool) {}

  func emitMetadata(_ detail: MediaMetadata) {
    var w = nativeWriter()
    do {
      try detail.write(to: &w)
    } catch {
      nativeFailed(error)
      return
    }
    nativeEmit(11, w)
  }

  func emitReady(_ detail: MediaLevel) {
    var w = nativeWriter()
    do {
      try detail.write(to: &w)
    } catch {
      nativeFailed(error)
      return
    }
    nativeEmit(12, w)
  }

  func emitBuffered(_ detail: MediaBuffered) {
    var w = nativeWriter()
    do {
      try detail.write(to: &w)
    } catch {
      nativeFailed(error)
      return
    }
    nativeEmit(13, w)
  }

  func emitTime(_ detail: MediaTime) {
    var w = nativeWriter()
    do {
      try detail.write(to: &w)
    } catch {
      nativeFailed(error)
      return
    }
    nativeEmit(14, w)
  }

  func emitSeeked(_ detail: MediaTime) {
    var w = nativeWriter()
    do {
      try detail.write(to: &w)
    } catch {
      nativeFailed(error)
      return
    }
    nativeEmit(15, w)
  }

  func emitEnded() {
    nativeEmit(16, nil)
  }

  func emitError(_ detail: MediaFailure) {
    var w = nativeWriter()
    do {
      try detail.write(to: &w)
    } catch {
      nativeFailed(error)
      return
    }
    nativeEmit(17, w)
  }

  func emitUser(_ detail: MediaAction) {
    var w = nativeWriter()
    do {
      try detail.write(to: &w)
    } catch {
      nativeFailed(error)
      return
    }
    nativeEmit(18, w)
  }

  func emitVolume(_ detail: MediaVolume) {
    var w = nativeWriter()
    do {
      try detail.write(to: &w)
    } catch {
      nativeFailed(error)
      return
    }
    nativeEmit(19, w)
  }

  func emitSeek(_ detail: MediaTime) {
    var w = nativeWriter()
    do {
      try detail.write(to: &w)
    } catch {
      nativeFailed(error)
      return
    }
    nativeEmit(20, w)
  }

  func emitFullscreen(_ detail: MediaFullscreen) {
    var w = nativeWriter()
    do {
      try detail.write(to: &w)
    } catch {
      nativeFailed(error)
      return
    }
    nativeEmit(21, w)
  }

  func emitPoster(_ detail: MediaPoster) {
    var w = nativeWriter()
    do {
      try detail.write(to: &w)
    } catch {
      nativeFailed(error)
      return
    }
    nativeEmit(22, w)
  }

  func emitPicture(_ detail: MediaPicture) {
    var w = nativeWriter()
    do {
      try detail.write(to: &w)
    } catch {
      nativeFailed(error)
      return
    }
    nativeEmit(23, w)
  }

  func emitResize(_ detail: SnMediaSize) {
    var w = nativeWriter()
    do {
      try detail.write(to: &w)
    } catch {
      nativeFailed(error)
      return
    }
    nativeEmit(24, w)
  }
}

extension SnMediaProps {
  struct Changed: OptionSet, Sendable {
    let rawValue: Int

    static let kind = Changed(rawValue: 1)
    static let src = Changed(rawValue: 2)
    static let track = Changed(rawValue: 4)
    static let controls = Changed(rawValue: 8)
    static let controlsList = Changed(rawValue: 16)
    static let poster = Changed(rawValue: 32)
    static let showPoster = Changed(rawValue: 64)
    static let playing = Changed(rawValue: 128)
    static let muted = Changed(rawValue: 256)
    static let volume = Changed(rawValue: 512)
    static let rate = Changed(rawValue: 1024)
    static let preload = Changed(rawValue: 2048)
    static let fit = Changed(rawValue: 4096)
    static let position = Changed(rawValue: 8192)
    static let rendering = Changed(rawValue: 16384)
    static let cues = Changed(rawValue: 32768)
    static let source = Changed(rawValue: 65536)
    static let tap = Changed(rawValue: 131072)
    static let sourceDuration = Changed(rawValue: 262144)
    static let sourceEnded = Changed(rawValue: 524288)
    static let sourceTracks = Changed(rawValue: 1048576)
    static let all = Changed(rawValue: 2097151)
  }
}

@MainActor
@Observable
final class SnMediaObservableProps {
  var kind: String
  var src: String
  var track: Int
  var controls: Bool
  var controlsList: String
  var poster: String
  var showPoster: Bool
  var playing: Bool
  var muted: Bool
  var volume: Double
  var rate: Double
  var preload: String
  var fit: String
  var position: [Double]
  var rendering: String
  var cues: [MediaCue]
  var source: Int
  var tap: Int
  var sourceDuration: Double
  var sourceEnded: Bool
  var sourceTracks: Int

  init(_ props: SnMediaProps) {
    kind = props.kind
    src = props.src
    track = props.track
    controls = props.controls
    controlsList = props.controlsList
    poster = props.poster
    showPoster = props.showPoster
    playing = props.playing
    muted = props.muted
    volume = props.volume
    rate = props.rate
    preload = props.preload
    fit = props.fit
    position = props.position
    rendering = props.rendering
    cues = props.cues
    source = props.source
    tap = props.tap
    sourceDuration = props.sourceDuration
    sourceEnded = props.sourceEnded
    sourceTracks = props.sourceTracks
  }

  func update(_ props: SnMediaProps, changed: SnMediaProps.Changed) {
    if changed.contains(.kind) { kind = props.kind }
    if changed.contains(.src) { src = props.src }
    if changed.contains(.track) { track = props.track }
    if changed.contains(.controls) { controls = props.controls }
    if changed.contains(.controlsList) { controlsList = props.controlsList }
    if changed.contains(.poster) { poster = props.poster }
    if changed.contains(.showPoster) { showPoster = props.showPoster }
    if changed.contains(.playing) { playing = props.playing }
    if changed.contains(.muted) { muted = props.muted }
    if changed.contains(.volume) { volume = props.volume }
    if changed.contains(.rate) { rate = props.rate }
    if changed.contains(.preload) { preload = props.preload }
    if changed.contains(.fit) { fit = props.fit }
    if changed.contains(.position) { position = props.position }
    if changed.contains(.rendering) { rendering = props.rendering }
    if changed.contains(.cues) { cues = props.cues }
    if changed.contains(.source) { source = props.source }
    if changed.contains(.tap) { tap = props.tap }
    if changed.contains(.sourceDuration) { sourceDuration = props.sourceDuration }
    if changed.contains(.sourceEnded) { sourceEnded = props.sourceEnded }
    if changed.contains(.sourceTracks) { sourceTracks = props.sourceTracks }
  }
}

@MainActor
final class SnMediaEvents {
  weak var instance: SnMediaInstance?

  init(_ instance: SnMediaInstance) {
    self.instance = instance
  }

  func metadata(_ detail: MediaMetadata) {
    instance?.emitMetadata(detail)
  }

  func ready(_ detail: MediaLevel) {
    instance?.emitReady(detail)
  }

  func buffered(_ detail: MediaBuffered) {
    instance?.emitBuffered(detail)
  }

  func time(_ detail: MediaTime) {
    instance?.emitTime(detail)
  }

  func seeked(_ detail: MediaTime) {
    instance?.emitSeeked(detail)
  }

  func ended() {
    instance?.emitEnded()
  }

  func error(_ detail: MediaFailure) {
    instance?.emitError(detail)
  }

  func user(_ detail: MediaAction) {
    instance?.emitUser(detail)
  }

  func volume(_ detail: MediaVolume) {
    instance?.emitVolume(detail)
  }

  func seek(_ detail: MediaTime) {
    instance?.emitSeek(detail)
  }

  func fullscreen(_ detail: MediaFullscreen) {
    instance?.emitFullscreen(detail)
  }

  func poster(_ detail: MediaPoster) {
    instance?.emitPoster(detail)
  }

  func picture(_ detail: MediaPicture) {
    instance?.emitPicture(detail)
  }

  func invalidateSize() {
    instance?.invalidateSize()
  }
}

@MainActor
protocol SnMediaViewSpec: UIView {
  init(events: SnMediaEvents)
  func update(_ props: SnMediaProps, changed: SnMediaProps.Changed)
  func close()
  func seek(time: Double) throws
  func fullscreen(isActive: Bool) throws
  func frame(previous: Int) throws -> MediaFrame?
  func pictureInPicture(isActive: Bool) throws
  func quality() throws -> MediaQuality
  func sourceFormat(track: Int, format: Int, described: MediaSourceFormat) throws
  func sourceFrames(track: Int, packed: RawSpan) throws
  func sourceRemove(track: Int, ids: RawSpan) throws
}

extension SnMediaViewSpec {
  func close() {}
}

@MainActor
protocol SnMediaContentSpec: View {
  init(props: SnMediaObservableProps, events: SnMediaEvents)
  static func seek(props: SnMediaObservableProps, events: SnMediaEvents, time: Double) throws
  static func fullscreen(props: SnMediaObservableProps, events: SnMediaEvents, isActive: Bool) throws
  static func frame(props: SnMediaObservableProps, events: SnMediaEvents, previous: Int) throws -> MediaFrame?
  static func pictureInPicture(props: SnMediaObservableProps, events: SnMediaEvents, isActive: Bool) throws
  static func quality(props: SnMediaObservableProps, events: SnMediaEvents) throws -> MediaQuality
  static func sourceFormat(props: SnMediaObservableProps, events: SnMediaEvents, track: Int, format: Int, described: MediaSourceFormat) throws
  static func sourceFrames(props: SnMediaObservableProps, events: SnMediaEvents, track: Int, packed: Data) throws
  static func sourceRemove(props: SnMediaObservableProps, events: SnMediaEvents, track: Int, ids: Data) throws
}

final class SnMediaViewModule: SnMediaSpec {
  init() {}
}

final class SnMediaInstance: NativeObject, SnMediaInstanceSpec, NativeViewInstance {
  private let node: Int
  private var view: SnMediaView?
  private lazy var events = SnMediaEvents(self)

  init(node: Int, props: SnMediaProps) throws {
    self.node = node
  }

  func update(changed: Int, props: SnMediaProps) throws -> SnMediaSize {
    if let view {
      view.update(props, changed: SnMediaProps.Changed(rawValue: changed))
    } else {
      let created = SnMediaView(events: events)
      created.update(props, changed: .all)
      view = created
      nativeEmbed(created, node: node)
    }
    return measured()
  }

  func close() throws {
    nativeEmbed(nil, node: node)
    view?.close()
    view = nil
  }

  func invalidateSize() {
    emitResize(measured())
  }

  private func measured() -> SnMediaSize {
    guard let view else { return SnMediaSize(width: 0, height: 0) }
    let size = nativeMeasure(view)
    return SnMediaSize(width: size.width, height: size.height)
  }

  private func mounted() throws -> SnMediaView {
    guard let view else { throw DOMError.invalidState("the sn.media view isn't mounted") }
    return view
  }

  func seek(time: Double) throws {
    try mounted().seek(time: time)
  }

  func fullscreen(isActive: Bool) throws {
    try mounted().fullscreen(isActive: isActive)
  }

  func frame(previous: Int) throws -> MediaFrame? {
    try mounted().frame(previous: previous)
  }

  func pictureInPicture(isActive: Bool) throws {
    try mounted().pictureInPicture(isActive: isActive)
  }

  func quality() throws -> MediaQuality {
    try mounted().quality()
  }

  func sourceFormat(track: Int, format: Int, described: MediaSourceFormat) throws {
    try mounted().sourceFormat(track: track, format: format, described: described)
  }

  func sourceFrames(track: Int, packed: RawSpan) throws {
    try mounted().sourceFrames(track: track, packed: packed)
  }

  func sourceRemove(track: Int, ids: RawSpan) throws {
    try mounted().sourceRemove(track: track, ids: ids)
  }
}
