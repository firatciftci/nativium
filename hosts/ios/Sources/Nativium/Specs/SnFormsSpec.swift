// Generated from forms.native.ts by Nativium. Edits are overwritten.

import Foundation

struct FieldBox: Sendable, Equatable {
  var x: Double
  var y: Double
  var width: Double
  var height: Double

  init(x: Double, y: Double, width: Double, height: Double) {
    self.x = x
    self.y = y
    self.width = width
    self.height = height
  }
}

extension FieldBox: NativeRecord {
  init(reading r: inout NativeReader) throws {
    self.x = try r.f64()
    self.y = try r.f64()
    self.width = try r.f64()
    self.height = try r.f64()
  }

  func write(to w: inout NativeWriter) throws {
    w.f64(self.x)
    w.f64(self.y)
    w.f64(self.width)
    w.f64(self.height)
  }
}

struct Suggestion: Sendable, Equatable {
  var value: String
  var label: String

  init(value: String, label: String) {
    self.value = value
    self.label = label
  }
}

extension Suggestion: NativeRecord {
  init(reading r: inout NativeReader) throws {
    self.value = try r.string()
    self.label = try r.string()
  }

  func write(to w: inout NativeWriter) throws {
    w.string(self.value)
    w.string(self.label)
  }
}

struct PickerRequest: Sendable, Equatable {
  var type: String
  var value: String
  var min: String
  var max: String
  var step: String
  var box: FieldBox

  init(type: String, value: String, min: String, max: String, step: String, box: FieldBox) {
    self.type = type
    self.value = value
    self.min = min
    self.max = max
    self.step = step
    self.box = box
  }
}

extension PickerRequest: NativeRecord {
  init(reading r: inout NativeReader) throws {
    self.type = try r.string()
    self.value = try r.string()
    self.min = try r.string()
    self.max = try r.string()
    self.step = try r.string()
    self.box = try FieldBox(reading: &r)
  }

  func write(to w: inout NativeWriter) throws {
    w.string(self.type)
    w.string(self.value)
    w.string(self.min)
    w.string(self.max)
    w.string(self.step)
    try self.box.write(to: &w)
  }
}

struct FieldSelection: Sendable, Equatable {
  var node: Double
  var anchor: Double
  var focus: Double

  init(node: Double, anchor: Double, focus: Double) {
    self.node = node
    self.anchor = anchor
    self.focus = focus
  }
}

extension FieldSelection: NativeRecord {
  init(reading r: inout NativeReader) throws {
    self.node = try r.f64()
    self.anchor = try r.f64()
    self.focus = try r.f64()
  }

  func write(to w: inout NativeWriter) throws {
    w.f64(self.node)
    w.f64(self.anchor)
    w.f64(self.focus)
  }
}

struct FieldValue: Sendable, Equatable {
  var node: Double
  var value: String

  init(node: Double, value: String) {
    self.node = node
    self.value = value
  }
}

extension FieldValue: NativeRecord {
  init(reading r: inout NativeReader) throws {
    self.node = try r.f64()
    self.value = try r.string()
  }

  func write(to w: inout NativeWriter) throws {
    w.f64(self.node)
    w.string(self.value)
  }
}

struct FieldChoice: Sendable, Equatable {
  var node: Double
  var value: String?

  init(node: Double, value: String? = nil) {
    self.node = node
    self.value = value
  }
}

extension FieldChoice: NativeRecord {
  init(reading r: inout NativeReader) throws {
    self.node = try r.f64()
    self.value = try r.optional { (r: inout NativeReader) throws in try r.string() }
  }

  func write(to w: inout NativeWriter) throws {
    w.f64(self.node)
    try w.optional(self.value) { (w: inout NativeWriter, x) throws in w.string(x) }
  }
}

enum SnFormsObservable: Sendable {
  case selected
  case suggested
  case chosen
}

@MainActor
protocol SnFormsSpec: NativeModule {
  func select(node: Double, start: Double, end: Double, direction: String) throws
  func showBubble(node: Double, message: String, box: FieldBox, limit: Double) throws
  func hideBubble(node: Double) throws
  func showSuggestions(node: Double, options: [Suggestion], box: FieldBox) throws
  func hideSuggestions(node: Double) throws
  func openPicker(node: Double, request: PickerRequest) throws
  func completePicker(value: String?) throws -> Bool
  func observe(_ member: SnFormsObservable, active: Bool)
}

extension SnFormsSpec {
  static var nativeName: String { "sn.forms" }

  static var nativeHash: String { "a164068532e3c98b" }

  func nativeSlots() -> [NativeSlot] {
    [
    .sync { a in
      let p0 = try a.number(0)
      let p1 = try a.number(1)
      let p2 = try a.number(2)
      let p3 = try a.string(3)
      try self.select(node: p0, start: p1, end: p2, direction: p3)
      return .void
    },
    .sync { a in
      var r = a.reader
      let p0 = try a.number(0)
      let p1 = try a.string(1)
      let p2 = try FieldBox(reading: &r)
      let p3 = try a.number(2)
      try self.showBubble(node: p0, message: p1, box: p2, limit: p3)
      return .void
    },
    .sync { a in
      let p0 = try a.number(0)
      try self.hideBubble(node: p0)
      return .void
    },
    .sync { a in
      var r = a.reader
      let p0 = try a.number(0)
      let p1 = try r.array { (r: inout NativeReader) throws in try Suggestion(reading: &r) }
      let p2 = try FieldBox(reading: &r)
      try self.showSuggestions(node: p0, options: p1, box: p2)
      return .void
    },
    .sync { a in
      let p0 = try a.number(0)
      try self.hideSuggestions(node: p0)
      return .void
    },
    .sync { a in
      var r = a.reader
      let p0 = try a.number(0)
      let p1 = try PickerRequest(reading: &r)
      try self.openPicker(node: p0, request: p1)
      return .void
    },
    .sync { a in
      var r = a.reader
      let p0 = try r.optional { (r: inout NativeReader) throws in try r.string() }
      return .bool(try self.completePicker(value: p0))
    },
    .event { active, _ in self.observe(.selected, active: active) },
    .event { active, _ in self.observe(.suggested, active: active) },
    .event { active, _ in self.observe(.chosen, active: active) },
    ]
  }

  func observe(_ member: SnFormsObservable, active: Bool) {}

  func emitSelected(_ detail: FieldSelection) {
    var w = nativeWriter()
    do {
      try detail.write(to: &w)
    } catch {
      nativeFailed(error)
      return
    }
    nativeEmit(7, w)
  }

  func emitSuggested(_ detail: FieldValue) {
    var w = nativeWriter()
    do {
      try detail.write(to: &w)
    } catch {
      nativeFailed(error)
      return
    }
    nativeEmit(8, w)
  }

  func emitChosen(_ detail: FieldChoice) {
    var w = nativeWriter()
    do {
      try detail.write(to: &w)
    } catch {
      nativeFailed(error)
      return
    }
    nativeEmit(9, w)
  }
}
