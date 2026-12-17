// Generated from canvas.native.ts by Nativium. Edits are overwritten.

import Foundation
import SwiftUI
import UIKit

struct SnCanvasProps: Sendable, Equatable {
  var canvas: Int
  var live: Bool
  var gpu: Bool
  var direct: Bool
  var width: Int
  var height: Int
  var fit: String
  var position: [Double]
  var rendering: String

  init(canvas: Int, live: Bool, gpu: Bool, direct: Bool, width: Int, height: Int, fit: String, position: [Double], rendering: String) {
    self.canvas = canvas
    self.live = live
    self.gpu = gpu
    self.direct = direct
    self.width = width
    self.height = height
    self.fit = fit
    self.position = position
    self.rendering = rendering
  }
}

extension SnCanvasProps: NativeRecord {
  init(reading r: inout NativeReader) throws {
    self.canvas = try r.int()
    self.live = try r.bool()
    self.gpu = try r.bool()
    self.direct = try r.bool()
    self.width = try r.int()
    self.height = try r.int()
    self.fit = try r.string()
    self.position = try r.array { (r: inout NativeReader) throws in try r.f64() }
    self.rendering = try r.string()
  }

  func write(to w: inout NativeWriter) throws {
    try w.int(self.canvas)
    w.bool(self.live)
    w.bool(self.gpu)
    w.bool(self.direct)
    try w.int(self.width)
    try w.int(self.height)
    w.string(self.fit)
    try w.array(self.position) { (w: inout NativeWriter, x) throws in w.f64(x) }
    w.string(self.rendering)
  }
}

struct SnCanvasSize: Sendable, Equatable {
  var width: Double
  var height: Double

  init(width: Double, height: Double) {
    self.width = width
    self.height = height
  }
}

extension SnCanvasSize: NativeRecord {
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
protocol SnCanvasSpec: NativeModule {

}

extension SnCanvasSpec {
  static var nativeName: String { "sn.canvas" }

  static var nativeHash: String { "f9baec05ae7bb31f" }

  func nativeSlots() -> [NativeSlot] {
    [
    .sync { a in
      var r = a.reader
      let p0 = try a.int(0)
      let p1 = try SnCanvasProps(reading: &r)
      let type: any SnCanvasInstanceSpec.Type = SnCanvasInstance.self
      return .number(try self.nativeSend(try type.init(node: p0, props: p1)))
    },
    .sync { a in
      let o: any SnCanvasInstanceSpec = try a.object(0, SnCanvasInstance.self)
      var r = a.reader
      let p0 = try a.int(1)
      let p1 = try SnCanvasProps(reading: &r)
      let value = try o.update(changed: p0, props: p1)
      var w = self.nativeWriter()
      try value.write(to: &w)
      return .bytes(w.bytes)
    },
    .sync { a in
      let o: any SnCanvasInstanceSpec = try a.object(0, SnCanvasInstance.self)
      try o.close()
      return .void
    },
    .sync { a in
      let o: any SnCanvasInstanceSpec = try a.object(0, SnCanvasInstance.self)
      try o.draw()
      return .void
    },
    .sync { a in
      let o: any SnCanvasInstanceSpec = try a.object(0, SnCanvasInstance.self)
      try o.presented()
      return .void
    },
    .event { active, o in (o as? SnCanvasInstance)?.observe(.resize, active: active) },
    ]
  }
}

enum SnCanvasInstanceObservable: Sendable {
  case resize
}

@MainActor
protocol SnCanvasInstanceSpec: NativeObject, NativeClass {
  init(node: Int, props: SnCanvasProps) throws
  func update(changed: Int, props: SnCanvasProps) throws -> SnCanvasSize
  func close() throws
  func draw() throws
  func presented() throws
  func observe(_ member: SnCanvasInstanceObservable, active: Bool)
}

extension SnCanvasInstanceSpec {
  nonisolated static var nativeModuleName: String { "sn.canvas" }

  func observe(_ member: SnCanvasInstanceObservable, active: Bool) {}

  func emitResize(_ detail: SnCanvasSize) {
    var w = nativeWriter()
    do {
      try detail.write(to: &w)
    } catch {
      nativeFailed(error)
      return
    }
    nativeEmit(5, w)
  }
}

extension SnCanvasProps {
  struct Changed: OptionSet, Sendable {
    let rawValue: Int

    static let canvas = Changed(rawValue: 1)
    static let live = Changed(rawValue: 2)
    static let gpu = Changed(rawValue: 4)
    static let direct = Changed(rawValue: 8)
    static let width = Changed(rawValue: 16)
    static let height = Changed(rawValue: 32)
    static let fit = Changed(rawValue: 64)
    static let position = Changed(rawValue: 128)
    static let rendering = Changed(rawValue: 256)
    static let all = Changed(rawValue: 511)
  }
}

@MainActor
@Observable
final class SnCanvasObservableProps {
  var canvas: Int
  var live: Bool
  var gpu: Bool
  var direct: Bool
  var width: Int
  var height: Int
  var fit: String
  var position: [Double]
  var rendering: String

  init(_ props: SnCanvasProps) {
    canvas = props.canvas
    live = props.live
    gpu = props.gpu
    direct = props.direct
    width = props.width
    height = props.height
    fit = props.fit
    position = props.position
    rendering = props.rendering
  }

  func update(_ props: SnCanvasProps, changed: SnCanvasProps.Changed) {
    if changed.contains(.canvas) { canvas = props.canvas }
    if changed.contains(.live) { live = props.live }
    if changed.contains(.gpu) { gpu = props.gpu }
    if changed.contains(.direct) { direct = props.direct }
    if changed.contains(.width) { width = props.width }
    if changed.contains(.height) { height = props.height }
    if changed.contains(.fit) { fit = props.fit }
    if changed.contains(.position) { position = props.position }
    if changed.contains(.rendering) { rendering = props.rendering }
  }
}

@MainActor
final class SnCanvasEvents {
  weak var instance: SnCanvasInstance?

  init(_ instance: SnCanvasInstance) {
    self.instance = instance
  }

  func invalidateSize() {
    instance?.invalidateSize()
  }
}

@MainActor
protocol SnCanvasViewSpec: UIView {
  init(events: SnCanvasEvents)
  func update(_ props: SnCanvasProps, changed: SnCanvasProps.Changed)
  func close()
  func draw() throws
  func presented() throws
}

extension SnCanvasViewSpec {
  func close() {}
}

@MainActor
protocol SnCanvasContentSpec: View {
  init(props: SnCanvasObservableProps, events: SnCanvasEvents)
  static func draw(props: SnCanvasObservableProps, events: SnCanvasEvents) throws
  static func presented(props: SnCanvasObservableProps, events: SnCanvasEvents) throws
}

final class SnCanvasViewModule: SnCanvasSpec {
  init() {}
}

final class SnCanvasInstance: NativeObject, SnCanvasInstanceSpec, NativeViewInstance {
  private let node: Int
  private var view: SnCanvasView?
  private lazy var events = SnCanvasEvents(self)

  init(node: Int, props: SnCanvasProps) throws {
    self.node = node
  }

  func update(changed: Int, props: SnCanvasProps) throws -> SnCanvasSize {
    if let view {
      view.update(props, changed: SnCanvasProps.Changed(rawValue: changed))
    } else {
      let created = SnCanvasView(events: events)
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

  private func measured() -> SnCanvasSize {
    guard let view else { return SnCanvasSize(width: 0, height: 0) }
    let size = nativeMeasure(view)
    return SnCanvasSize(width: size.width, height: size.height)
  }

  private func mounted() throws -> SnCanvasView {
    guard let view else { throw DOMError.invalidState("the sn.canvas view isn't mounted") }
    return view
  }

  func draw() throws {
    try mounted().draw()
  }

  func presented() throws {
    try mounted().presented()
  }
}
