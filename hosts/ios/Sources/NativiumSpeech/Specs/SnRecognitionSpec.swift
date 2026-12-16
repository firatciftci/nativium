// Generated from recognition.native.ts by Nativium. Edits are overwritten.

import Foundation
import Nativium

enum RecognitionQuality: String, NativeEnum {
  case command = "command"
  case dictation = "dictation"
  case conversation = "conversation"
}

enum RecognitionAvailability: String, NativeEnum {
  case unavailable = "unavailable"
  case downloadable = "downloadable"
  case downloading = "downloading"
  case available = "available"
}

enum MicrophoneState: String, NativeEnum {
  case granted = "granted"
  case denied = "denied"
  case prompt = "prompt"
}

enum RecognitionStage: String, NativeEnum {
  case start = "start"
  case audiostart = "audiostart"
  case soundstart = "soundstart"
  case soundend = "soundend"
  case audioend = "audioend"
  case result = "result"
  case error = "error"
  case end = "end"
}

struct RecognitionPhrase: Sendable, Equatable {
  var phrase: String
  var boost: Double

  init(phrase: String, boost: Double) {
    self.phrase = phrase
    self.boost = boost
  }
}

extension RecognitionPhrase: NativeRecord {
  init(reading r: inout NativeReader) throws {
    self.phrase = try r.string()
    self.boost = try r.f64()
  }

  func write(to w: inout NativeWriter) throws {
    w.string(self.phrase)
    w.f64(self.boost)
  }
}

struct RecognitionRequest: Sendable, Equatable {
  var id: Double
  var lang: String
  var isContinuous: Bool
  var hasInterimResults: Bool
  var maxAlternatives: Double
  var isLocal: Bool
  var hasPunctuation: Bool
  var quality: RecognitionQuality
  var phrases: [RecognitionPhrase]

  init(id: Double, lang: String, isContinuous: Bool, hasInterimResults: Bool, maxAlternatives: Double, isLocal: Bool, hasPunctuation: Bool, quality: RecognitionQuality, phrases: [RecognitionPhrase]) {
    self.id = id
    self.lang = lang
    self.isContinuous = isContinuous
    self.hasInterimResults = hasInterimResults
    self.maxAlternatives = maxAlternatives
    self.isLocal = isLocal
    self.hasPunctuation = hasPunctuation
    self.quality = quality
    self.phrases = phrases
  }
}

extension RecognitionRequest: NativeRecord {
  init(reading r: inout NativeReader) throws {
    self.id = try r.f64()
    self.lang = try r.string()
    self.isContinuous = try r.bool()
    self.hasInterimResults = try r.bool()
    self.maxAlternatives = try r.f64()
    self.isLocal = try r.bool()
    self.hasPunctuation = try r.bool()
    self.quality = try r.enumeration(RecognitionQuality.self)
    self.phrases = try r.array { (r: inout NativeReader) throws in try RecognitionPhrase(reading: &r) }
  }

  func write(to w: inout NativeWriter) throws {
    w.f64(self.id)
    w.string(self.lang)
    w.bool(self.isContinuous)
    w.bool(self.hasInterimResults)
    w.f64(self.maxAlternatives)
    w.bool(self.isLocal)
    w.bool(self.hasPunctuation)
    w.enumeration(self.quality)
    try w.array(self.phrases) { (w: inout NativeWriter, x) throws in try x.write(to: &w) }
  }
}

struct RecognitionAlternative: Sendable, Equatable {
  var transcript: String
  var confidence: Double

  init(transcript: String, confidence: Double) {
    self.transcript = transcript
    self.confidence = confidence
  }
}

extension RecognitionAlternative: NativeRecord {
  init(reading r: inout NativeReader) throws {
    self.transcript = try r.string()
    self.confidence = try r.f64()
  }

  func write(to w: inout NativeWriter) throws {
    w.string(self.transcript)
    w.f64(self.confidence)
  }
}

struct RecognitionResult: Sendable, Equatable {
  var isFinal: Bool
  var alternatives: [RecognitionAlternative]

  init(isFinal: Bool, alternatives: [RecognitionAlternative]) {
    self.isFinal = isFinal
    self.alternatives = alternatives
  }
}

extension RecognitionResult: NativeRecord {
  init(reading r: inout NativeReader) throws {
    self.isFinal = try r.bool()
    self.alternatives = try r.array { (r: inout NativeReader) throws in try RecognitionAlternative(reading: &r) }
  }

  func write(to w: inout NativeWriter) throws {
    w.bool(self.isFinal)
    try w.array(self.alternatives) { (w: inout NativeWriter, x) throws in try x.write(to: &w) }
  }
}

struct RecognitionUpdate: Sendable, Equatable {
  var id: Double
  var stage: RecognitionStage
  var error: String
  var results: [RecognitionResult]

  init(id: Double, stage: RecognitionStage, error: String, results: [RecognitionResult]) {
    self.id = id
    self.stage = stage
    self.error = error
    self.results = results
  }
}

extension RecognitionUpdate: NativeRecord {
  init(reading r: inout NativeReader) throws {
    self.id = try r.f64()
    self.stage = try r.enumeration(RecognitionStage.self)
    self.error = try r.string()
    self.results = try r.array { (r: inout NativeReader) throws in try RecognitionResult(reading: &r) }
  }

  func write(to w: inout NativeWriter) throws {
    w.f64(self.id)
    w.enumeration(self.stage)
    w.string(self.error)
    try w.array(self.results) { (w: inout NativeWriter, x) throws in try x.write(to: &w) }
  }
}

enum SnRecognitionObservable: Sendable {
  case update
}

@MainActor
protocol SnRecognitionSpec: NativeModule {
  func start(request: RecognitionRequest) throws
  func stop(id: Double) throws
  func abort(id: Double) throws
  @concurrent func available(langs: [String], quality: RecognitionQuality) async throws -> RecognitionAvailability
  @concurrent func install(langs: [String], quality: RecognitionQuality) async throws -> Bool
  @concurrent func microphone(isAsking: Bool) async throws -> MicrophoneState
  func observe(_ member: SnRecognitionObservable, active: Bool)
}

extension SnRecognitionSpec {
  static var nativeName: String { "sn.recognition" }

  static var nativeHash: String { "c811da737302852b" }

  func nativeSlots() -> [NativeSlot] {
    [
    .sync { a in
      var r = a.reader
      let p0 = try RecognitionRequest(reading: &r)
      try self.start(request: p0)
      return .void
    },
    .sync { a in
      let p0 = try a.number(0)
      try self.stop(id: p0)
      return .void
    },
    .sync { a in
      let p0 = try a.number(0)
      try self.abort(id: p0)
      return .void
    },
    .async { a in
      var r = a.reader
      let p0 = try r.array { (r: inout NativeReader) throws in try r.string() }
      let p1 = try a.enumeration(1, RecognitionQuality.self)
      return {
        return .number(Double(try await self.available(langs: p0, quality: p1).nativeIndex))
      }
    },
    .async { a in
      var r = a.reader
      let p0 = try r.array { (r: inout NativeReader) throws in try r.string() }
      let p1 = try a.enumeration(1, RecognitionQuality.self)
      return {
        return .bool(try await self.install(langs: p0, quality: p1))
      }
    },
    .async { a in
      let p0 = try a.bool(1)
      return {
        return .number(Double(try await self.microphone(isAsking: p0).nativeIndex))
      }
    },
    .event { active, _ in self.observe(.update, active: active) },
    ]
  }

  func observe(_ member: SnRecognitionObservable, active: Bool) {}

  func emitUpdate(_ detail: RecognitionUpdate) {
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
