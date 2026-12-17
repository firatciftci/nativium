// Generated from frame.native.ts by Nativium. Edits are overwritten.

import Foundation
import SwiftUI
import UIKit

struct FrameMessage: Sendable, Equatable {
  var data: String

  init(data: String) {
    self.data = data
  }
}

extension FrameMessage: NativeRecord {
  init(reading r: inout NativeReader) throws {
    self.data = try r.string()
  }

  func write(to w: inout NativeWriter) throws {
    w.string(self.data)
  }
}

struct FrameLink: Sendable, Equatable {
  var url: String

  init(url: String) {
    self.url = url
  }
}

extension FrameLink: NativeRecord {
  init(reading r: inout NativeReader) throws {
    self.url = try r.string()
  }

  func write(to w: inout NativeWriter) throws {
    w.string(self.url)
  }
}

struct SnFrameProps: Sendable, Equatable {
  var page: [String]

  init(page: [String]) {
    self.page = page
  }
}

extension SnFrameProps: NativeRecord {
  init(reading r: inout NativeReader) throws {
    self.page = try r.array { (r: inout NativeReader) throws in try r.string() }
  }

  func write(to w: inout NativeWriter) throws {
    try w.array(self.page) { (w: inout NativeWriter, x) throws in w.string(x) }
  }
}

struct SnFrameSize: Sendable, Equatable {
  var width: Double
  var height: Double

  init(width: Double, height: Double) {
    self.width = width
    self.height = height
  }
}

extension SnFrameSize: NativeRecord {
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
protocol SnFrameSpec: NativeModule {

}

extension SnFrameSpec {
  static var nativeName: String { "sn.frame" }

  static var nativeHash: String { "7f8ab6c57211d0a6" }

  func nativeSlots() -> [NativeSlot] {
    [
    .sync { a in
      var r = a.reader
      let p0 = try a.int(0)
      let p1 = try SnFrameProps(reading: &r)
      let type: any SnFrameInstanceSpec.Type = SnFrameInstance.self
      return .number(try self.nativeSend(try type.init(node: p0, props: p1)))
    },
    .sync { a in
      let o: any SnFrameInstanceSpec = try a.object(0, SnFrameInstance.self)
      var r = a.reader
      let p0 = try a.int(1)
      let p1 = try SnFrameProps(reading: &r)
      let value = try o.update(changed: p0, props: p1)
      var w = self.nativeWriter()
      try value.write(to: &w)
      return .bytes(w.bytes)
    },
    .sync { a in
      let o: any SnFrameInstanceSpec = try a.object(0, SnFrameInstance.self)
      try o.close()
      return .void
    },
    .sync { a in
      let o: any SnFrameInstanceSpec = try a.object(0, SnFrameInstance.self)
      let p0 = try a.string(1)
      try o.run(script: p0)
      return .void
    },
    .async { a in
      let o: any SnFrameInstanceSpec = try a.object(1, SnFrameInstance.self)
      let p0 = try a.string(2)
      return {
        return .string(try await o.evaluate(script: p0))
      }
    },
    .event { active, o in (o as? SnFrameInstance)?.observe(.message, active: active) },
    .event { active, o in (o as? SnFrameInstance)?.observe(.`open`, active: active) },
    .event { active, o in (o as? SnFrameInstance)?.observe(.navigate, active: active) },
    .event { active, o in (o as? SnFrameInstance)?.observe(.resize, active: active) },
    ]
  }
}

enum SnFrameInstanceObservable: Sendable {
  case message
  case `open`
  case navigate
  case resize
}

@MainActor
protocol SnFrameInstanceSpec: NativeObject, NativeClass {
  init(node: Int, props: SnFrameProps) throws
  func update(changed: Int, props: SnFrameProps) throws -> SnFrameSize
  func close() throws
  func run(script: String) throws
  func evaluate(script: String) async throws -> String
  func observe(_ member: SnFrameInstanceObservable, active: Bool)
}

extension SnFrameInstanceSpec {
  nonisolated static var nativeModuleName: String { "sn.frame" }

  func observe(_ member: SnFrameInstanceObservable, active: Bool) {}

  func emitMessage(_ detail: FrameMessage) {
    var w = nativeWriter()
    do {
      try detail.write(to: &w)
    } catch {
      nativeFailed(error)
      return
    }
    nativeEmit(5, w)
  }

  func emitOpen(_ detail: FrameLink) {
    var w = nativeWriter()
    do {
      try detail.write(to: &w)
    } catch {
      nativeFailed(error)
      return
    }
    nativeEmit(6, w)
  }

  func emitNavigate(_ detail: FrameLink) {
    var w = nativeWriter()
    do {
      try detail.write(to: &w)
    } catch {
      nativeFailed(error)
      return
    }
    nativeEmit(7, w)
  }

  func emitResize(_ detail: SnFrameSize) {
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

extension SnFrameProps {
  struct Changed: OptionSet, Sendable {
    let rawValue: Int

    static let page = Changed(rawValue: 1)
    static let all = Changed(rawValue: 1)
  }
}

@MainActor
@Observable
final class SnFrameObservableProps {
  var page: [String]

  init(_ props: SnFrameProps) {
    page = props.page
  }

  func update(_ props: SnFrameProps, changed: SnFrameProps.Changed) {
    if changed.contains(.page) { page = props.page }
  }
}

@MainActor
final class SnFrameEvents {
  weak var instance: SnFrameInstance?

  init(_ instance: SnFrameInstance) {
    self.instance = instance
  }

  func message(_ detail: FrameMessage) {
    instance?.emitMessage(detail)
  }

  func `open`(_ detail: FrameLink) {
    instance?.emitOpen(detail)
  }

  func navigate(_ detail: FrameLink) {
    instance?.emitNavigate(detail)
  }

  func invalidateSize() {
    instance?.invalidateSize()
  }
}

@MainActor
protocol SnFrameViewSpec: UIView {
  init(events: SnFrameEvents)
  func update(_ props: SnFrameProps, changed: SnFrameProps.Changed)
  func close()
  func run(script: String) throws
  func evaluate(script: String) async throws -> String
}

extension SnFrameViewSpec {
  func close() {}
}

@MainActor
protocol SnFrameContentSpec: View {
  init(props: SnFrameObservableProps, events: SnFrameEvents)
  static func run(props: SnFrameObservableProps, events: SnFrameEvents, script: String) throws
  static func evaluate(props: SnFrameObservableProps, events: SnFrameEvents, script: String) async throws -> String
}

final class SnFrameViewModule: SnFrameSpec {
  init() {}
}

final class SnFrameInstance: NativeObject, SnFrameInstanceSpec, NativeViewInstance {
  private let node: Int
  private var view: SnFrameView?
  private lazy var events = SnFrameEvents(self)

  init(node: Int, props: SnFrameProps) throws {
    self.node = node
  }

  func update(changed: Int, props: SnFrameProps) throws -> SnFrameSize {
    if let view {
      view.update(props, changed: SnFrameProps.Changed(rawValue: changed))
    } else {
      let created = SnFrameView(events: events)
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

  private func measured() -> SnFrameSize {
    guard let view else { return SnFrameSize(width: 0, height: 0) }
    let size = nativeMeasure(view)
    return SnFrameSize(width: size.width, height: size.height)
  }

  private func mounted() throws -> SnFrameView {
    guard let view else { throw DOMError.invalidState("the sn.frame view isn't mounted") }
    return view
  }

  func run(script: String) throws {
    try mounted().run(script: script)
  }

  func evaluate(script: String) async throws -> String {
    try await mounted().evaluate(script: script)
  }
}
