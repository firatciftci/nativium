// Generated from speech.native.ts by Nativium. Edits are overwritten.

import Foundation

enum SpeechProgressKind: String, NativeEnum {
  case start = "start"
  case end = "end"
  case error = "error"
  case word = "word"
  case sentence = "sentence"
  case pause = "pause"
  case resume = "resume"
}

struct SpeechVoice: Sendable, Equatable {
  var voiceURI: String
  var name: String
  var lang: String
  var isLocal: Bool
  var isDefault: Bool

  init(voiceURI: String, name: String, lang: String, isLocal: Bool, isDefault: Bool) {
    self.voiceURI = voiceURI
    self.name = name
    self.lang = lang
    self.isLocal = isLocal
    self.isDefault = isDefault
  }
}

extension SpeechVoice: NativeRecord {
  init(reading r: inout NativeReader) throws {
    self.voiceURI = try r.string()
    self.name = try r.string()
    self.lang = try r.string()
    self.isLocal = try r.bool()
    self.isDefault = try r.bool()
  }

  func write(to w: inout NativeWriter) throws {
    w.string(self.voiceURI)
    w.string(self.name)
    w.string(self.lang)
    w.bool(self.isLocal)
    w.bool(self.isDefault)
  }
}

struct SpeechRequest: Sendable, Equatable {
  var id: Double
  var text: String
  var lang: String
  var voiceURI: String
  var volume: Double
  var rate: Double
  var pitch: Double

  init(id: Double, text: String, lang: String, voiceURI: String, volume: Double, rate: Double, pitch: Double) {
    self.id = id
    self.text = text
    self.lang = lang
    self.voiceURI = voiceURI
    self.volume = volume
    self.rate = rate
    self.pitch = pitch
  }
}

extension SpeechRequest: NativeRecord {
  init(reading r: inout NativeReader) throws {
    self.id = try r.f64()
    self.text = try r.string()
    self.lang = try r.string()
    self.voiceURI = try r.string()
    self.volume = try r.f64()
    self.rate = try r.f64()
    self.pitch = try r.f64()
  }

  func write(to w: inout NativeWriter) throws {
    w.f64(self.id)
    w.string(self.text)
    w.string(self.lang)
    w.string(self.voiceURI)
    w.f64(self.volume)
    w.f64(self.rate)
    w.f64(self.pitch)
  }
}

struct SpeechProgress: Sendable, Equatable {
  var id: Double
  var kind: SpeechProgressKind
  var charIndex: Double
  var charLength: Double

  init(id: Double, kind: SpeechProgressKind, charIndex: Double, charLength: Double) {
    self.id = id
    self.kind = kind
    self.charIndex = charIndex
    self.charLength = charLength
  }
}

extension SpeechProgress: NativeRecord {
  init(reading r: inout NativeReader) throws {
    self.id = try r.f64()
    self.kind = try r.enumeration(SpeechProgressKind.self)
    self.charIndex = try r.f64()
    self.charLength = try r.f64()
  }

  func write(to w: inout NativeWriter) throws {
    w.f64(self.id)
    w.enumeration(self.kind)
    w.f64(self.charIndex)
    w.f64(self.charLength)
  }
}

enum SnSpeechObservable: Sendable {
  case voicesChanged
  case progress
}

@MainActor
protocol SnSpeechSpec: NativeModule {
  func voices() throws -> [SpeechVoice]
  func speak(request: SpeechRequest) throws
  func stop() throws
  func pause() throws
  func resume() throws
  func observe(_ member: SnSpeechObservable, active: Bool)
}

extension SnSpeechSpec {
  static var nativeName: String { "sn.speech" }

  static var nativeHash: String { "ea5d1558b8d4af8a" }

  func nativeSlots() -> [NativeSlot] {
    [
    .sync { a in
      let value = try self.voices()
      var w = self.nativeWriter()
      try w.array(value) { (w: inout NativeWriter, x) throws in try x.write(to: &w) }
      return .bytes(w.bytes)
    },
    .sync { a in
      var r = a.reader
      let p0 = try SpeechRequest(reading: &r)
      try self.speak(request: p0)
      return .void
    },
    .sync { a in
      try self.stop()
      return .void
    },
    .sync { a in
      try self.pause()
      return .void
    },
    .sync { a in
      try self.resume()
      return .void
    },
    .event { active, _ in self.observe(.voicesChanged, active: active) },
    .event { active, _ in self.observe(.progress, active: active) },
    ]
  }

  func observe(_ member: SnSpeechObservable, active: Bool) {}

  func emitVoicesChanged() {
    nativeEmit(5, nil)
  }

  func emitProgress(_ detail: SpeechProgress) {
    var w = nativeWriter()
    do {
      try detail.write(to: &w)
    } catch {
      nativeFailed(error)
      return
    }
    nativeEmit(6, w)
  }
}
