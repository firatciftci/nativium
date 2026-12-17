// Generated from gauge.native.ts by Nativium. Edits are overwritten.

import Foundation
import Nativium
import SwiftUI
import UIKit

enum GaugeTone: String, NativeEnum {
  case calm = "calm"
  case loud = "loud"
}

struct GaugeChange: Sendable, Equatable {
  var level: Double

  init(level: Double) {
    self.level = level
  }
}

extension GaugeChange: NativeRecord {
  init(reading r: inout NativeReader) throws {
    self.level = try r.f64()
  }

  func write(to w: inout NativeWriter) throws {
    w.f64(self.level)
  }
}

struct GaugeProps: @unchecked Sendable, Equatable {
  var level: Double
  var tone: GaugeTone
  var caption: String?
  var legend: NativeSurface?
  var pointer: NativeNode?

  init(level: Double, tone: GaugeTone, caption: String? = nil, legend: NativeSurface? = nil, pointer: NativeNode? = nil) {
    self.level = level
    self.tone = tone
    self.caption = caption
    self.legend = legend
    self.pointer = pointer
  }
}

extension GaugeProps: NativeRecord {
  init(reading r: inout NativeReader) throws {
    self.level = try r.f64()
    self.tone = try r.enumeration(GaugeTone.self)
    self.caption = try r.optional { (r: inout NativeReader) throws in try r.string() }
    self.legend = try r.optional { (r: inout NativeReader) throws in try r.surface() }
    self.pointer = try r.optional { (r: inout NativeReader) throws in try r.node() }
  }

  func write(to w: inout NativeWriter) throws {
    w.f64(self.level)
    w.enumeration(self.tone)
    try w.optional(self.caption) { (w: inout NativeWriter, x) throws in w.string(x) }
    try w.optional(self.legend) { (w: inout NativeWriter, x) throws in try w.unsupported() }
    try w.optional(self.pointer) { (w: inout NativeWriter, x) throws in try w.unsupported() }
  }
}

struct GaugeSize: Sendable, Equatable {
  var width: Double
  var height: Double

  init(width: Double, height: Double) {
    self.width = width
    self.height = height
  }
}

extension GaugeSize: NativeRecord {
  init(reading r: inout NativeReader) throws {
    self.width = try r.f64()
    self.height = try r.f64()
  }

  func write(to w: inout NativeWriter) throws {
    w.f64(self.width)
    w.f64(self.height)
  }
}

/// A gauge drawn by the platform.
@MainActor
protocol GaugeSpec: NativeModule {

}

extension GaugeSpec {
  static var nativeName: String { "Gauge" }

  static var nativeHash: String { "dafb5219e2678fc4" }

  func nativeSlots() -> [NativeSlot] {
    [
    .sync { a in
      var r = a.reader
      let p0 = try a.int(0)
      let p1 = try GaugeProps(reading: &r)
      let type: any GaugeInstanceSpec.Type = GaugeInstance.self
      return .number(try self.nativeSend(try type.init(node: p0, props: p1)))
    },
    .sync { a in
      let o: any GaugeInstanceSpec = try a.object(0, GaugeInstance.self)
      var r = a.reader
      let p0 = try a.int(1)
      let p1 = try GaugeProps(reading: &r)
      let value = try o.update(changed: p0, props: p1)
      var w = self.nativeWriter()
      try value.write(to: &w)
      return .bytes(w.bytes)
    },
    .sync { a in
      let o: any GaugeInstanceSpec = try a.object(0, GaugeInstance.self)
      try o.close()
      return .void
    },
    .sync { a in
      let o: any GaugeInstanceSpec = try a.object(0, GaugeInstance.self)
      let p0 = try a.int(1)
      try o.nudge(by: p0)
      return .void
    },
    .async { a in
      let o: any GaugeInstanceSpec = try a.object(1, GaugeInstance.self)
      return {
        return .number(try await o.measure())
      }
    },
    .event { active, o in (o as? GaugeInstance)?.observe(.settle, active: active) },
    .event { active, o in (o as? GaugeInstance)?.observe(.check, active: active) },
    .event { active, o in (o as? GaugeInstance)?.observe(.tapped, active: active) },
    .event { active, o in (o as? GaugeInstance)?.observe(.resize, active: active) },
    ]
  }
}

enum GaugeInstanceObservable: Sendable {
  case settle
  case check
  case tapped
  case resize
}

@MainActor
protocol GaugeInstanceSpec: NativeObject, NativeClass {
  init(node: Int, props: GaugeProps) throws
  func update(changed: Int, props: GaugeProps) throws -> GaugeSize
  func close() throws
  /// Moves the needle.
  func nudge(by: Int) throws
  func measure() async throws -> Double
  func observe(_ member: GaugeInstanceObservable, active: Bool)
}

extension GaugeInstanceSpec {
  nonisolated static var nativeModuleName: String { "Gauge" }

  func observe(_ member: GaugeInstanceObservable, active: Bool) {}

  func emitSettle(_ detail: GaugeChange) {
    var w = nativeWriter()
    do {
      try detail.write(to: &w)
    } catch {
      nativeFailed(error)
      return
    }
    nativeEmit(5, w)
  }

  /// Asks the app whether a level is allowed.
  @discardableResult
  func emitCheck(_ detail: GaugeChange) -> Bool? {
    var w = nativeWriter()
    do {
      try detail.write(to: &w)
    } catch {
      nativeFailed(error)
      return nil
    }
    return nativeAnswer(nativeEmit(6, w)) { (r: inout NativeReader) throws in try r.bool() }
  }

  func emitTapped() {
    nativeEmit(7, nil)
  }

  func emitResize(_ detail: GaugeSize) {
    var w = nativeWriter()
    do {
      try detail.write(to: &w)
    } catch {
      nativeFailed(error)
      return
    }
    nativeEmit(8, w)
  }
}

extension GaugeProps {
  struct Changed: OptionSet, Sendable {
    let rawValue: Int

    static let level = Changed(rawValue: 1)
    static let tone = Changed(rawValue: 2)
    static let caption = Changed(rawValue: 4)
    static let legend = Changed(rawValue: 8)
    static let pointer = Changed(rawValue: 16)
    static let all = Changed(rawValue: 31)
  }
}

@MainActor
@Observable
final class GaugeObservableProps {
  var level: Double
  var tone: GaugeTone
  var caption: String?
  var legend: NativeSurface?
  var pointer: NativeNode?

  init(_ props: GaugeProps) {
    level = props.level
    tone = props.tone
    caption = props.caption
    legend = props.legend
    pointer = props.pointer
  }

  func update(_ props: GaugeProps, changed: GaugeProps.Changed) {
    if changed.contains(.level) { level = props.level }
    if changed.contains(.tone) { tone = props.tone }
    if changed.contains(.caption) { caption = props.caption }
    if changed.contains(.legend) { legend = props.legend }
    if changed.contains(.pointer) { pointer = props.pointer }
  }
}

@MainActor
final class GaugeEvents {
  weak var instance: GaugeInstance?

  init(_ instance: GaugeInstance) {
    self.instance = instance
  }

  func settle(_ detail: GaugeChange) {
    instance?.emitSettle(detail)
  }

  /// Asks the app whether a level is allowed.
  @discardableResult
  func check(_ detail: GaugeChange) -> Bool? {
    instance?.emitCheck(detail)
  }

  func tapped() {
    instance?.emitTapped()
  }

  func invalidateSize() {
    instance?.invalidateSize()
  }
}

/// A gauge drawn by the platform.
@MainActor
protocol GaugeViewSpec: UIView {
  init(events: GaugeEvents)
  func update(_ props: GaugeProps, changed: GaugeProps.Changed)
  func close()
  /// Moves the needle.
  func nudge(by: Int) throws
  func measure() async throws -> Double
}

extension GaugeViewSpec {
  func close() {}
}

/// A gauge drawn by the platform.
@MainActor
protocol GaugeContentSpec: View {
  init(props: GaugeObservableProps, events: GaugeEvents)
  /// Moves the needle.
  static func nudge(props: GaugeObservableProps, events: GaugeEvents, by: Int) throws
  static func measure(props: GaugeObservableProps, events: GaugeEvents) async throws -> Double
}

final class GaugeViewModule: GaugeSpec {
  init() {}
}

final class GaugeInstance: NativeObject, GaugeInstanceSpec, NativeViewInstance {
  private let node: Int
  @MainActor private static var pool: Array<(GaugeObservableProps, HostingView<GaugeContent>)> = []
  private var model: GaugeObservableProps?
  private var view: HostingView<GaugeContent>?
  private lazy var events = GaugeEvents(self)

  init(node: Int, props: GaugeProps) throws {
    self.node = node
  }

  func update(changed: Int, props: GaugeProps) throws -> GaugeSize {
    if let model {
      model.update(props, changed: GaugeProps.Changed(rawValue: changed))
    } else if let (model, created) = Self.pool.popLast() {
      model.update(props, changed: .all)
      created.rootView = GaugeContent(props: model, events: events)
      self.model = model
      view = created
      nativeEmbed(created, node: node)
    } else {
      let model = GaugeObservableProps(props)
      let created = HostingView(GaugeContent(props: model, events: events))
      self.model = model
      view = created
      nativeEmbed(created, node: node)
    }
    return measured()
  }

  func close() throws {
    nativeEmbed(nil, node: node)
    if let model, let view, Self.pool.count < 8 { Self.pool.append((model, view)) }
    model = nil
    view = nil
  }

  func invalidateSize() {
    emitResize(measured())
  }

  private func measured() -> GaugeSize {
    guard let view else { return GaugeSize(width: 0, height: 0) }
    let size = nativeMeasure(view)
    return GaugeSize(width: size.width, height: size.height)
  }

  private func mounted() throws -> GaugeObservableProps {
    guard let model else { throw DOMError.invalidState("the Gauge view isn't mounted") }
    return model
  }

  func nudge(by: Int) throws {
    try GaugeContent.nudge(props: mounted(), events: events, by: by)
  }

  func measure() async throws -> Double {
    try await GaugeContent.measure(props: mounted(), events: events)
  }
}
