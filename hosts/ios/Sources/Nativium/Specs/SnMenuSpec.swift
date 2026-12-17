// Generated from menu.native.ts by Nativium. Edits are overwritten.

import Foundation
import SwiftUI
import UIKit

struct MenuItem: Sendable, Equatable {
  var kind: String
  var id: String
  var title: String
  var parent: Int
  var disabled: Bool
  var destructive: Bool
  var checked: Bool
  var shortcut: String
  var icon: NativeNode?

  init(kind: String, id: String, title: String, parent: Int, disabled: Bool, destructive: Bool, checked: Bool, shortcut: String, icon: NativeNode? = nil) {
    self.kind = kind
    self.id = id
    self.title = title
    self.parent = parent
    self.disabled = disabled
    self.destructive = destructive
    self.checked = checked
    self.shortcut = shortcut
    self.icon = icon
  }
}

extension MenuItem: NativeRecord {
  init(reading r: inout NativeReader) throws {
    self.kind = try r.string()
    self.id = try r.string()
    self.title = try r.string()
    self.parent = try r.int()
    self.disabled = try r.bool()
    self.destructive = try r.bool()
    self.checked = try r.bool()
    self.shortcut = try r.string()
    self.icon = try r.optional { (r: inout NativeReader) throws in try r.node() }
  }

  func write(to w: inout NativeWriter) throws {
    w.string(self.kind)
    w.string(self.id)
    w.string(self.title)
    try w.int(self.parent)
    w.bool(self.disabled)
    w.bool(self.destructive)
    w.bool(self.checked)
    w.string(self.shortcut)
    try w.optional(self.icon) { (w: inout NativeWriter, x) throws in try w.unsupported() }
  }
}

struct MenuSelection: Sendable, Equatable {
  var id: String

  init(id: String) {
    self.id = id
  }
}

extension MenuSelection: NativeRecord {
  init(reading r: inout NativeReader) throws {
    self.id = try r.string()
  }

  func write(to w: inout NativeWriter) throws {
    w.string(self.id)
  }
}

struct MenuReply: Sendable, Equatable {
  var keep: Bool
  var items: [MenuItem]

  init(keep: Bool, items: [MenuItem]) {
    self.keep = keep
    self.items = items
  }
}

extension MenuReply: NativeRecord {
  init(reading r: inout NativeReader) throws {
    self.keep = try r.bool()
    self.items = try r.array { (r: inout NativeReader) throws in try MenuItem(reading: &r) }
  }

  func write(to w: inout NativeWriter) throws {
    w.bool(self.keep)
    try w.array(self.items) { (w: inout NativeWriter, x) throws in try x.write(to: &w) }
  }
}

struct SnMenuProps: Sendable, Equatable {
  var anchor: NativeNode?
  var mode: String

  init(anchor: NativeNode? = nil, mode: String) {
    self.anchor = anchor
    self.mode = mode
  }
}

extension SnMenuProps: NativeRecord {
  init(reading r: inout NativeReader) throws {
    self.anchor = try r.optional { (r: inout NativeReader) throws in try r.node() }
    self.mode = try r.string()
  }

  func write(to w: inout NativeWriter) throws {
    try w.optional(self.anchor) { (w: inout NativeWriter, x) throws in try w.unsupported() }
    w.string(self.mode)
  }
}

struct SnMenuSize: Sendable, Equatable {
  var width: Double
  var height: Double

  init(width: Double, height: Double) {
    self.width = width
    self.height = height
  }
}

extension SnMenuSize: NativeRecord {
  init(reading r: inout NativeReader) throws {
    self.width = try r.f64()
    self.height = try r.f64()
  }

  func write(to w: inout NativeWriter) throws {
    w.f64(self.width)
    w.f64(self.height)
  }
}

/// Shows a dropdown menu, a context menu, or a picker with the platform's own menus.
@MainActor
protocol SnMenuSpec: NativeModule {

}

extension SnMenuSpec {
  static var nativeName: String { "sn.menu" }

  static var nativeHash: String { "c972d4667462a5e4" }

  func nativeSlots() -> [NativeSlot] {
    [
    .sync { a in
      var r = a.reader
      let p0 = try a.int(0)
      let p1 = try SnMenuProps(reading: &r)
      let type: any SnMenuInstanceSpec.Type = SnMenuInstance.self
      return .number(try self.nativeSend(try type.init(node: p0, props: p1)))
    },
    .sync { a in
      let o: any SnMenuInstanceSpec = try a.object(0, SnMenuInstance.self)
      var r = a.reader
      let p0 = try a.int(1)
      let p1 = try SnMenuProps(reading: &r)
      let value = try o.update(changed: p0, props: p1)
      var w = self.nativeWriter()
      try value.write(to: &w)
      return .bytes(w.bytes)
    },
    .sync { a in
      let o: any SnMenuInstanceSpec = try a.object(0, SnMenuInstance.self)
      try o.close()
      return .void
    },
    .sync { a in
      let o: any SnMenuInstanceSpec = try a.object(0, SnMenuInstance.self)
      var r = a.reader
      let p0 = try r.array { (r: inout NativeReader) throws in try MenuItem(reading: &r) }
      try o.show(items: p0)
      return .void
    },
    .sync { a in
      let o: any SnMenuInstanceSpec = try a.object(0, SnMenuInstance.self)
      try o.dismiss()
      return .void
    },
    .sync { a in
      let o: any SnMenuInstanceSpec = try a.object(0, SnMenuInstance.self)
      try o.userOpen()
      return .void
    },
    .sync { a in
      let o: any SnMenuInstanceSpec = try a.object(0, SnMenuInstance.self)
      let p0 = try a.string(1)
      let p1 = try a.string(2)
      try o.userSelect(id: p0, title: p1)
      return .void
    },
    .sync { a in
      let o: any SnMenuInstanceSpec = try a.object(0, SnMenuInstance.self)
      return .bool(try o.userDismiss())
    },
    .event { active, o in (o as? SnMenuInstance)?.observe(.request, active: active) },
    .event { active, o in (o as? SnMenuInstance)?.observe(.select, active: active) },
    .event { active, o in (o as? SnMenuInstance)?.observe(.dismissed, active: active) },
    .event { active, o in (o as? SnMenuInstance)?.observe(.resize, active: active) },
    ]
  }
}

enum SnMenuInstanceObservable: Sendable {
  case request
  case select
  case dismissed
  case resize
}

@MainActor
protocol SnMenuInstanceSpec: NativeObject, NativeClass {
  init(node: Int, props: SnMenuProps) throws
  func update(changed: Int, props: SnMenuProps) throws -> SnMenuSize
  func close() throws
  /// Opens the menu with these items.
  func show(items: [MenuItem]) throws
  /// Closes the menu.
  func dismiss() throws
  /// Acts out a long press or a tap that opens the menu, for the driver.
  func userOpen() throws
  /// Acts out choosing an item, by id or else by title, for the driver.
  func userSelect(id: String, title: String) throws
  /// Acts out a user's dismissal for the driver.
  func userDismiss() throws -> Bool
  func observe(_ member: SnMenuInstanceObservable, active: Bool)
}

extension SnMenuInstanceSpec {
  nonisolated static var nativeModuleName: String { "sn.menu" }

  func observe(_ member: SnMenuInstanceObservable, active: Bool) {}

  @discardableResult
  func emitRequest() -> [MenuItem]? {
    return nativeAnswer(nativeEmit(8, nil)) { (r: inout NativeReader) throws in try r.array { (r: inout NativeReader) throws in try MenuItem(reading: &r) } }
  }

  @discardableResult
  func emitSelect(_ detail: MenuSelection) -> MenuReply? {
    var w = nativeWriter()
    do {
      try detail.write(to: &w)
    } catch {
      nativeFailed(error)
      return nil
    }
    return nativeAnswer(nativeEmit(9, w)) { (r: inout NativeReader) throws in try MenuReply(reading: &r) }
  }

  func emitDismissed() {
    nativeEmit(10, nil)
  }

  func emitResize(_ detail: SnMenuSize) {
    var w = nativeWriter()
    do {
      try detail.write(to: &w)
    } catch {
      nativeFailed(error)
      return
    }
    nativeEmit(11, w)
  }
}

extension SnMenuProps {
  struct Changed: OptionSet, Sendable {
    let rawValue: Int

    static let anchor = Changed(rawValue: 1)
    static let mode = Changed(rawValue: 2)
    static let all = Changed(rawValue: 3)
  }
}

@MainActor
@Observable
final class SnMenuObservableProps {
  var anchor: NativeNode?
  var mode: String

  init(_ props: SnMenuProps) {
    anchor = props.anchor
    mode = props.mode
  }

  func update(_ props: SnMenuProps, changed: SnMenuProps.Changed) {
    if changed.contains(.anchor) { anchor = props.anchor }
    if changed.contains(.mode) { mode = props.mode }
  }
}

@MainActor
final class SnMenuEvents {
  weak var instance: SnMenuInstance?

  init(_ instance: SnMenuInstance) {
    self.instance = instance
  }

  @discardableResult
  func request() -> [MenuItem]? {
    instance?.emitRequest()
  }

  @discardableResult
  func select(_ detail: MenuSelection) -> MenuReply? {
    instance?.emitSelect(detail)
  }

  func dismissed() {
    instance?.emitDismissed()
  }

  func invalidateSize() {
    instance?.invalidateSize()
  }
}

/// Shows a dropdown menu, a context menu, or a picker with the platform's own menus.
@MainActor
protocol SnMenuViewSpec: UIView {
  init(events: SnMenuEvents)
  func update(_ props: SnMenuProps, changed: SnMenuProps.Changed)
  func close()
  /// Opens the menu with these items.
  func show(items: [MenuItem]) throws
  /// Closes the menu.
  func dismiss() throws
  /// Acts out a long press or a tap that opens the menu, for the driver.
  func userOpen() throws
  /// Acts out choosing an item, by id or else by title, for the driver.
  func userSelect(id: String, title: String) throws
  /// Acts out a user's dismissal for the driver.
  func userDismiss() throws -> Bool
}

extension SnMenuViewSpec {
  func close() {}
}

/// Shows a dropdown menu, a context menu, or a picker with the platform's own menus.
@MainActor
protocol SnMenuContentSpec: View {
  init(props: SnMenuObservableProps, events: SnMenuEvents)
  /// Opens the menu with these items.
  static func show(props: SnMenuObservableProps, events: SnMenuEvents, items: [MenuItem]) throws
  /// Closes the menu.
  static func dismiss(props: SnMenuObservableProps, events: SnMenuEvents) throws
  /// Acts out a long press or a tap that opens the menu, for the driver.
  static func userOpen(props: SnMenuObservableProps, events: SnMenuEvents) throws
  /// Acts out choosing an item, by id or else by title, for the driver.
  static func userSelect(props: SnMenuObservableProps, events: SnMenuEvents, id: String, title: String) throws
  /// Acts out a user's dismissal for the driver.
  static func userDismiss(props: SnMenuObservableProps, events: SnMenuEvents) throws -> Bool
}

final class SnMenuViewModule: SnMenuSpec {
  init() {}
}

final class SnMenuInstance: NativeObject, SnMenuInstanceSpec, NativeViewInstance {
  private let node: Int
  private var view: SnMenuView?
  private lazy var events = SnMenuEvents(self)

  init(node: Int, props: SnMenuProps) throws {
    self.node = node
  }

  func update(changed: Int, props: SnMenuProps) throws -> SnMenuSize {
    if let view {
      view.update(props, changed: SnMenuProps.Changed(rawValue: changed))
    } else {
      let created = SnMenuView(events: events)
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

  private func measured() -> SnMenuSize {
    guard let view else { return SnMenuSize(width: 0, height: 0) }
    let size = nativeMeasure(view)
    return SnMenuSize(width: size.width, height: size.height)
  }

  private func mounted() throws -> SnMenuView {
    guard let view else { throw DOMError.invalidState("the sn.menu view isn't mounted") }
    return view
  }

  func show(items: [MenuItem]) throws {
    try mounted().show(items: items)
  }

  func dismiss() throws {
    try mounted().dismiss()
  }

  func userOpen() throws {
    try mounted().userOpen()
  }

  func userSelect(id: String, title: String) throws {
    try mounted().userSelect(id: id, title: title)
  }

  func userDismiss() throws -> Bool {
    try mounted().userDismiss()
  }
}
