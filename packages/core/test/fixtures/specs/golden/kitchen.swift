// Generated from kitchen.native.ts by Nativium. Edits are overwritten.

import Foundation
import Nativium

enum Mode: String, NativeEnum {
  case fast = "fast"
  case slowMotion = "slow-motion"
}

struct Point: Sendable, Equatable {
  var x: Double
  var y: Double

  init(x: Double, y: Double) {
    self.x = x
    self.y = y
  }
}

extension Point: NativeRecord {
  init(reading r: inout NativeReader) throws {
    self.x = try r.f64()
    self.y = try r.f64()
  }

  func write(to w: inout NativeWriter) throws {
    w.f64(self.x)
    w.f64(self.y)
  }
}

struct ShapeCircle: Sendable, Equatable {
  var center: Point
  var radius: Double

  init(center: Point, radius: Double) {
    self.center = center
    self.radius = radius
  }
}

extension ShapeCircle: NativeRecord {
  init(reading r: inout NativeReader) throws {
    self.center = try Point(reading: &r)
    self.radius = try r.f64()
  }

  func write(to w: inout NativeWriter) throws {
    try self.center.write(to: &w)
    w.f64(self.radius)
  }
}

struct ShapeSquare: Sendable, Equatable {
  var side: Double

  init(side: Double) {
    self.side = side
  }
}

extension ShapeSquare: NativeRecord {
  init(reading r: inout NativeReader) throws {
    self.side = try r.f64()
  }

  func write(to w: inout NativeWriter) throws {
    w.f64(self.side)
  }
}

struct Take: Sendable, Equatable {
  var session: Session
  var marks: [Session]

  init(session: Session, marks: [Session]) {
    self.session = session
    self.marks = marks
  }
}

extension Take: NativeRecord {
  init(reading r: inout NativeReader) throws {
    self.session = try r.object(Session.self)
    self.marks = try r.array { (r: inout NativeReader) throws in try r.object(Session.self) }
  }

  func write(to w: inout NativeWriter) throws {
    try w.object(self.session)
    try w.array(self.marks) { (w: inout NativeWriter, x) throws in try w.object(x) }
  }
}

enum Shape: Sendable, Equatable {
  case circle(ShapeCircle)
  case square(ShapeSquare)
}

extension Shape: NativeRecord {
  init(reading r: inout NativeReader) throws {
    switch try r.u8() {
    case 0: self = .circle(try ShapeCircle(reading: &r))
    case 1: self = .square(try ShapeSquare(reading: &r))
    default: throw DOMError.data("Shape has no such kind")
    }
  }

  func write(to w: inout NativeWriter) throws {
    switch self {
    case .circle(let value):
      w.u8(0)
      try value.write(to: &w)
    case .square(let value):
      w.u8(1)
      try value.write(to: &w)
    }
  }
}

enum KitchenObservable: Sendable {
  case level
  case moved
  case ready
  case cut
}

/// Exercises every type the generators handle.
@MainActor
protocol KitchenSpec: NativeModule {
  /// Adds two numbers.
  func add(a: Double, b: Double) throws -> Double
  func count(items: [String]) throws -> Int
  func mode() throws -> Mode
  func setMode(mode: Mode, isStrict: Bool) throws
  func area(shape: Shape) throws -> Double
  func shapes() throws -> [Shape]
  func lookup(table: [String: Double], key: String?) throws -> Double?
  func bytes(data: RawSpan) throws -> Data
  func echo(value: JSONValue) throws -> JSONValue
  @concurrent func load(url: String) async throws -> [Point]
  @concurrent func pause(ms: Double) async throws
  func ticks(interval: Double) throws -> AsyncThrowingStream<Int, Error>
  func headings() throws -> AsyncThrowingStream<Point, Error>
  func each(items: [String], isKept: JSFunction<String, Bool>) throws -> Int
  @concurrent func ping(done: JSFunction<Void, Void>) async throws
  func big(value: Int64) throws -> Int64
  func `open`(name: String) throws -> Session
  func join(first: Session, second: Session?) throws -> Int
  @concurrent func stamp(file: BlobRef, when: Date, at: URL) async throws -> BlobRef
  @concurrent func takes(all: [String: Session]) async throws -> [Take]
  var version: String { get }
  var volume: Double { get set }
  var level: Double { get }
  func observe(_ member: KitchenObservable, active: Bool)
}

extension KitchenSpec {
  static var nativeName: String { "Kitchen" }

  static var nativeHash: String { "f08fff355e868ef2" }

  func nativeSlots() -> [NativeSlot] {
    [
    .sync { a in
      let p0 = try a.number(0)
      let p1 = try a.number(1)
      return .number(try self.add(a: p0, b: p1))
    },
    .sync { a in
      var r = a.reader
      let p0 = try r.array { (r: inout NativeReader) throws in try r.string() }
      return .number(Double(try self.count(items: p0)))
    },
    .sync { a in
      return .number(Double(try self.mode().nativeIndex))
    },
    .sync { a in
      let p0 = try a.enumeration(0, Mode.self)
      let p1 = try a.bool(1)
      try self.setMode(mode: p0, isStrict: p1)
      return .void
    },
    .sync { a in
      var r = a.reader
      let p0 = try Shape(reading: &r)
      return .number(try self.area(shape: p0))
    },
    .sync { a in
      let value = try self.shapes()
      var w = self.nativeWriter()
      try w.array(value) { (w: inout NativeWriter, x) throws in try x.write(to: &w) }
      return .bytes(w.bytes)
    },
    .sync { a in
      var r = a.reader
      let p0 = try r.map { (r: inout NativeReader) throws in try r.f64() }
      let p1 = try r.optional { (r: inout NativeReader) throws in try r.string() }
      let value = try self.lookup(table: p0, key: p1)
      var w = self.nativeWriter()
      try w.optional(value) { (w: inout NativeWriter, x) throws in w.f64(x) }
      return .bytes(w.bytes)
    },
    .sync { a in
      let value = try a.withSpan(0) { p0 in try self.bytes(data: p0) }
      var w = self.nativeWriter()
      w.buffer(value)
      return .bytes(w.bytes)
    },
    .sync { a in
      var r = a.reader
      let p0 = try r.json()
      let value = try self.echo(value: p0)
      var w = self.nativeWriter()
      w.json(value)
      return .bytes(w.bytes)
    },
    .async { a in
      let p0 = try a.string(1)
      return {
        let value = try await self.load(url: p0)
        var w = self.nativeWriter()
        try w.array(value) { (w: inout NativeWriter, x) throws in try x.write(to: &w) }
        return .bytes(w.bytes)
      }
    },
    .async { a in
      let p0 = try a.number(1)
      return {
        try await self.pause(ms: p0)
        return .void
      }
    },
    .stream { a in
      let p0 = try a.number(1)
      return NativeStream(try self.ticks(interval: p0), latest: false) { item in
        return .number(Double(item))
      }
    },
    .stream { a in
      return NativeStream(try self.headings(), latest: true) { item in
        let value = item
        var w = self.nativeWriter()
        try value.write(to: &w)
        return .bytes(w.bytes)
      }
    },
    .sync { a in
      var r = a.reader
      let p0 = try r.array { (r: inout NativeReader) throws in try r.string() }
      let p1 = try a.callback(0, encode: { (w: inout NativeWriter, x) throws in w.string(x) }, decode: { (r: inout NativeReader) throws in try r.bool() })
      return .number(Double(try self.each(items: p0, isKept: p1)))
    },
    .async { a in
      let p0 = try a.callback(1, encode: { _, _ in }, decode: { _ in })
      return {
        try await self.ping(done: p0)
        return .void
      }
    },
    .sync { a in
      var r = a.reader
      let p0 = try r.i64()
      let value = try self.big(value: p0)
      var w = self.nativeWriter()
      w.i64(value)
      return .bytes(w.bytes)
    },
    .sync { a in
      let p0 = try a.string(0)
      return .number(try self.nativeSend(try self.`open`(name: p0)))
    },
    .sync { a in
      let p0 = try a.object(0, Session.self)
      let p1 = try a.optionalObject(1, Session.self)
      return .number(Double(try self.join(first: p0, second: p1)))
    },
    .async { a in
      var r = a.reader
      let p0 = try r.file()
      let p1 = try r.date()
      let p2 = try r.url()
      return {
        let value = try await self.stamp(file: p0, when: p1, at: p2)
        var w = self.nativeWriter()
        w.file(value)
        return .bytes(w.bytes)
      }
    },
    .async { a in
      var r = a.reader
      let p0 = try r.map { (r: inout NativeReader) throws in try r.object(Session.self) }
      return {
        let value = try await self.takes(all: p0)
        var w = self.nativeWriter()
        try w.array(value) { (w: inout NativeWriter, x) throws in try x.write(to: &w) }
        return .bytes(w.bytes)
      }
    },
    .sync { _ in
      return .string(self.version)
    },
    .sync { _ in
      return .number(self.volume)
    },
    .sync { a in
      self.volume = try a.number(0)
      return .void
    },
    .sync { _ in
      return .number(self.level)
    },
    .event { active, _ in self.observe(.level, active: active) },
    .event { active, _ in self.observe(.moved, active: active) },
    .event { active, _ in self.observe(.ready, active: active) },
    .event { active, _ in self.observe(.cut, active: active) },
    .sync { a in
      var r = a.reader
      let p0 = try a.string(0)
      let p1 = try r.optional { (r: inout NativeReader) throws in try r.int() }
      let type: any SessionSpec.Type = Session.self
      return .number(try self.nativeSend(try type.init(name: p0, limit: p1)))
    },
    .sync { a in
      let o: any SessionSpec = try a.object(0, Session.self)
      return .string(o.name)
    },
    .sync { a in
      let o: any SessionSpec = try a.object(0, Session.self)
      return .number(o.rate)
    },
    .sync { a in
      let o: any SessionSpec = try a.object(0, Session.self)
      o.rate = try a.number(1)
      return .void
    },
    .sync { a in
      let o: any SessionSpec = try a.object(0, Session.self)
      return .number(Double(o.state.nativeIndex))
    },
    .event { active, o in (o as? Session)?.observe(.state, active: active) },
    .event { active, o in (o as? Session)?.observe(.level, active: active) },
    .async { a in
      let o: any SessionSpec = try a.object(1, Session.self)
      var r = a.reader
      let p0 = try r.buffer()
      return {
        try await o.start(data: p0)
        return .void
      }
    },
    .async { a in
      let o: any SessionSpec = try a.object(1, Session.self)
      return {
        let value = try await o.stop()
        var w = self.nativeWriter()
        w.blob(value)
        return .bytes(w.bytes)
      }
    },
    .sync { a in
      let o: any SessionSpec = try a.object(0, Session.self)
      return .number(try self.nativeSend(try o.next()))
    },
    .sync { a in
      let o: any SessionSpec = try a.object(0, Session.self)
      let value = try o.siblings()
      var w = self.nativeWriter()
      try w.array(value) { (w: inout NativeWriter, x) throws in try w.object(x) }
      return .bytes(w.bytes)
    },
    .sync { a in
      let o: any SessionSpec = try a.object(0, Session.self)
      try o.close()
      return .void
    },
    ]
  }

  func observe(_ member: KitchenObservable, active: Bool) {}

  func levelDidChange() {
    nativeEmit(24, nil)
  }

  func emitMoved(_ detail: Point) {
    var w = nativeWriter()
    do {
      try detail.write(to: &w)
    } catch {
      nativeFailed(error)
      return
    }
    nativeEmit(25, w)
  }

  func emitReady() {
    nativeEmit(26, nil)
  }

  func emitCut(_ detail: Take) {
    var w = nativeWriter()
    do {
      try detail.write(to: &w)
    } catch {
      nativeFailed(error)
      return
    }
    nativeEmit(27, w)
  }
}

enum SessionObservable: Sendable {
  case state
  case level
}

/// A recording session.
@MainActor
protocol SessionSpec: NativeObject, NativeClass {
  init(name: String, limit: Int?) throws
  var name: String { get }
  var rate: Double { get set }
  var state: Mode { get }
  @concurrent func start(data: Data) async throws
  @concurrent func stop() async throws -> BlobRef
  func next() throws -> Session?
  func siblings() throws -> [Session]
  func close() throws
  func observe(_ member: SessionObservable, active: Bool)
}

extension SessionSpec {
  nonisolated static var nativeModuleName: String { "Kitchen" }

  func observe(_ member: SessionObservable, active: Bool) {}

  func stateDidChange() {
    nativeEmit(33, nil)
  }

  func emitLevel(_ detail: Double) {
    var w = nativeWriter()
    w.f64(detail)
    nativeEmit(34, w)
  }
}
