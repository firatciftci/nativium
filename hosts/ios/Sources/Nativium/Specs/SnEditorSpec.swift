// Generated from editor.native.ts by Nativium. Edits are overwritten.

import Foundation

struct EditorTraits: Sendable, Equatable {
  var inputmode: String?
  var enterkeyhint: String?
  var autocapitalize: String?
  var autocorrect: String?
  var spellcheck: String?

  init(inputmode: String? = nil, enterkeyhint: String? = nil, autocapitalize: String? = nil, autocorrect: String? = nil, spellcheck: String? = nil) {
    self.inputmode = inputmode
    self.enterkeyhint = enterkeyhint
    self.autocapitalize = autocapitalize
    self.autocorrect = autocorrect
    self.spellcheck = spellcheck
  }
}

extension EditorTraits: NativeRecord {
  init(reading r: inout NativeReader) throws {
    self.inputmode = try r.optional { (r: inout NativeReader) throws in try r.string() }
    self.enterkeyhint = try r.optional { (r: inout NativeReader) throws in try r.string() }
    self.autocapitalize = try r.optional { (r: inout NativeReader) throws in try r.string() }
    self.autocorrect = try r.optional { (r: inout NativeReader) throws in try r.string() }
    self.spellcheck = try r.optional { (r: inout NativeReader) throws in try r.string() }
  }

  func write(to w: inout NativeWriter) throws {
    try w.optional(self.inputmode) { (w: inout NativeWriter, x) throws in w.string(x) }
    try w.optional(self.enterkeyhint) { (w: inout NativeWriter, x) throws in w.string(x) }
    try w.optional(self.autocapitalize) { (w: inout NativeWriter, x) throws in w.string(x) }
    try w.optional(self.autocorrect) { (w: inout NativeWriter, x) throws in w.string(x) }
    try w.optional(self.spellcheck) { (w: inout NativeWriter, x) throws in w.string(x) }
  }
}

struct EditorState: Sendable, Equatable {
  var text: String
  var start: Double
  var end: Double
  var composition: [Double]?

  init(text: String, start: Double, end: Double, composition: [Double]? = nil) {
    self.text = text
    self.start = start
    self.end = end
    self.composition = composition
  }
}

extension EditorState: NativeRecord {
  init(reading r: inout NativeReader) throws {
    self.text = try r.string()
    self.start = try r.f64()
    self.end = try r.f64()
    self.composition = try r.optional { (r: inout NativeReader) throws in try r.array { (r: inout NativeReader) throws in try r.f64() } }
  }

  func write(to w: inout NativeWriter) throws {
    w.string(self.text)
    w.f64(self.start)
    w.f64(self.end)
    try w.optional(self.composition) { (w: inout NativeWriter, x) throws in try w.array(x) { (w: inout NativeWriter, x) throws in w.f64(x) } }
  }
}

struct EditorInput: Sendable, Equatable {
  var key: String?
  var text: String
  var marked: [String]

  init(key: String? = nil, text: String, marked: [String]) {
    self.key = key
    self.text = text
    self.marked = marked
  }
}

extension EditorInput: NativeRecord {
  init(reading r: inout NativeReader) throws {
    self.key = try r.optional { (r: inout NativeReader) throws in try r.string() }
    self.text = try r.string()
    self.marked = try r.array { (r: inout NativeReader) throws in try r.string() }
  }

  func write(to w: inout NativeWriter) throws {
    try w.optional(self.key) { (w: inout NativeWriter, x) throws in w.string(x) }
    w.string(self.text)
    try w.array(self.marked) { (w: inout NativeWriter, x) throws in w.string(x) }
  }
}

struct HighlightPiece: Sendable, Equatable {
  var x: Double
  var y: Double
  var width: Double
  var height: Double
  var background: String?
  var color: String?
  var fragment: Double
  var left: Double
  var top: Double
  var baseline: Double
  var text: String

  init(x: Double, y: Double, width: Double, height: Double, background: String? = nil, color: String? = nil, fragment: Double, left: Double, top: Double, baseline: Double, text: String) {
    self.x = x
    self.y = y
    self.width = width
    self.height = height
    self.background = background
    self.color = color
    self.fragment = fragment
    self.left = left
    self.top = top
    self.baseline = baseline
    self.text = text
  }
}

extension HighlightPiece: NativeRecord {
  init(reading r: inout NativeReader) throws {
    self.x = try r.f64()
    self.y = try r.f64()
    self.width = try r.f64()
    self.height = try r.f64()
    self.background = try r.optional { (r: inout NativeReader) throws in try r.string() }
    self.color = try r.optional { (r: inout NativeReader) throws in try r.string() }
    self.fragment = try r.f64()
    self.left = try r.f64()
    self.top = try r.f64()
    self.baseline = try r.f64()
    self.text = try r.string()
  }

  func write(to w: inout NativeWriter) throws {
    w.f64(self.x)
    w.f64(self.y)
    w.f64(self.width)
    w.f64(self.height)
    try w.optional(self.background) { (w: inout NativeWriter, x) throws in w.string(x) }
    try w.optional(self.color) { (w: inout NativeWriter, x) throws in w.string(x) }
    w.f64(self.fragment)
    w.f64(self.left)
    w.f64(self.top)
    w.f64(self.baseline)
    w.string(self.text)
  }
}

struct SelectionCaret: Sendable, Equatable {
  var rect: [Double]
  var color: String

  init(rect: [Double], color: String) {
    self.rect = rect
    self.color = color
  }
}

extension SelectionCaret: NativeRecord {
  init(reading r: inout NativeReader) throws {
    self.rect = try r.array { (r: inout NativeReader) throws in try r.f64() }
    self.color = try r.string()
  }

  func write(to w: inout NativeWriter) throws {
    try w.array(self.rect) { (w: inout NativeWriter, x) throws in w.f64(x) }
    w.string(self.color)
  }
}

struct SelectionView: Sendable, Equatable {
  var pieces: [HighlightPiece]
  var handles: [[Double]]?
  var menu: [String]?
  var text: String
  var caret: SelectionCaret?

  init(pieces: [HighlightPiece], handles: [[Double]]? = nil, menu: [String]? = nil, text: String, caret: SelectionCaret? = nil) {
    self.pieces = pieces
    self.handles = handles
    self.menu = menu
    self.text = text
    self.caret = caret
  }
}

extension SelectionView: NativeRecord {
  init(reading r: inout NativeReader) throws {
    self.pieces = try r.array { (r: inout NativeReader) throws in try HighlightPiece(reading: &r) }
    self.handles = try r.optional { (r: inout NativeReader) throws in try r.array { (r: inout NativeReader) throws in try r.array { (r: inout NativeReader) throws in try r.f64() } } }
    self.menu = try r.optional { (r: inout NativeReader) throws in try r.array { (r: inout NativeReader) throws in try r.string() } }
    self.text = try r.string()
    self.caret = try r.optional { (r: inout NativeReader) throws in try SelectionCaret(reading: &r) }
  }

  func write(to w: inout NativeWriter) throws {
    try w.array(self.pieces) { (w: inout NativeWriter, x) throws in try x.write(to: &w) }
    try w.optional(self.handles) { (w: inout NativeWriter, x) throws in try w.array(x) { (w: inout NativeWriter, x) throws in try w.array(x) { (w: inout NativeWriter, x) throws in w.f64(x) } } }
    try w.optional(self.menu) { (w: inout NativeWriter, x) throws in try w.array(x) { (w: inout NativeWriter, x) throws in w.string(x) } }
    w.string(self.text)
    try w.optional(self.caret) { (w: inout NativeWriter, x) throws in try x.write(to: &w) }
  }
}

struct Marked: Sendable, Equatable {
  var text: String
  var start: Double
  var end: Double

  init(text: String, start: Double, end: Double) {
    self.text = text
    self.start = start
    self.end = end
  }
}

extension Marked: NativeRecord {
  init(reading r: inout NativeReader) throws {
    self.text = try r.string()
    self.start = try r.f64()
    self.end = try r.f64()
  }

  func write(to w: inout NativeWriter) throws {
    w.string(self.text)
    w.f64(self.start)
    w.f64(self.end)
  }
}

struct EditHistory: Sendable, Equatable {
  var undo: Bool
  var redo: Bool

  init(undo: Bool, redo: Bool) {
    self.undo = undo
    self.redo = redo
  }
}

extension EditHistory: NativeRecord {
  init(reading r: inout NativeReader) throws {
    self.undo = try r.bool()
    self.redo = try r.bool()
  }

  func write(to w: inout NativeWriter) throws {
    w.bool(self.undo)
    w.bool(self.redo)
  }
}

struct TextRange: Sendable, Equatable {
  var start: Double
  var end: Double

  init(start: Double, end: Double) {
    self.start = start
    self.end = end
  }
}

extension TextRange: NativeRecord {
  init(reading r: inout NativeReader) throws {
    self.start = try r.f64()
    self.end = try r.f64()
  }

  func write(to w: inout NativeWriter) throws {
    w.f64(self.start)
    w.f64(self.end)
  }
}

struct KeyPress: Sendable, Equatable {
  var key: String
  var shift: Bool

  init(key: String, shift: Bool) {
    self.key = key
    self.shift = shift
  }
}

extension KeyPress: NativeRecord {
  init(reading r: inout NativeReader) throws {
    self.key = try r.string()
    self.shift = try r.bool()
  }

  func write(to w: inout NativeWriter) throws {
    w.string(self.key)
    w.bool(self.shift)
  }
}

struct Surrounding: Sendable, Equatable {
  var before: Double
  var after: Double

  init(before: Double, after: Double) {
    self.before = before
    self.after = after
  }
}

extension Surrounding: NativeRecord {
  init(reading r: inout NativeReader) throws {
    self.before = try r.f64()
    self.after = try r.f64()
  }

  func write(to w: inout NativeWriter) throws {
    w.f64(self.before)
    w.f64(self.after)
  }
}

struct Replacement: Sendable, Equatable {
  var start: Double
  var end: Double
  var text: String

  init(start: Double, end: Double, text: String) {
    self.start = start
    self.end = end
    self.text = text
  }
}

extension Replacement: NativeRecord {
  init(reading r: inout NativeReader) throws {
    self.start = try r.f64()
    self.end = try r.f64()
    self.text = try r.string()
  }

  func write(to w: inout NativeWriter) throws {
    w.f64(self.start)
    w.f64(self.end)
    w.string(self.text)
  }
}

struct EditPoint: Sendable, Equatable {
  var x: Double
  var y: Double

  init(x: Double, y: Double) {
    self.x = x
    self.y = y
  }
}

extension EditPoint: NativeRecord {
  init(reading r: inout NativeReader) throws {
    self.x = try r.f64()
    self.y = try r.f64()
  }

  func write(to w: inout NativeWriter) throws {
    w.f64(self.x)
    w.f64(self.y)
  }
}

struct Press: Sendable, Equatable {
  var x: Double
  var y: Double
  var claimed: Bool

  init(x: Double, y: Double, claimed: Bool) {
    self.x = x
    self.y = y
    self.claimed = claimed
  }
}

extension Press: NativeRecord {
  init(reading r: inout NativeReader) throws {
    self.x = try r.f64()
    self.y = try r.f64()
    self.claimed = try r.bool()
  }

  func write(to w: inout NativeWriter) throws {
    w.f64(self.x)
    w.f64(self.y)
    w.bool(self.claimed)
  }
}

struct HandleDrag: Sendable, Equatable {
  var handle: String
  var x: Double
  var y: Double
  var phase: String

  init(handle: String, x: Double, y: Double, phase: String) {
    self.handle = handle
    self.x = x
    self.y = y
    self.phase = phase
  }
}

extension HandleDrag: NativeRecord {
  init(reading r: inout NativeReader) throws {
    self.handle = try r.string()
    self.x = try r.f64()
    self.y = try r.f64()
    self.phase = try r.string()
  }

  func write(to w: inout NativeWriter) throws {
    w.string(self.handle)
    w.f64(self.x)
    w.f64(self.y)
    w.string(self.phase)
  }
}

enum SnEditorObservable: Sendable {
  case sync
  case insert
  case mark
  case unmark
  case history
  case undo
  case copy
  case cut
  case paste
  case redo
  case region
  case key
  case surrounding
  case select
  case replace
  case rects
  case caret
  case closest
  case press
  case drag
  case action
  case dismiss
}

@MainActor
protocol SnEditorSpec: NativeModule {
  func focus(traits: EditorTraits, state: EditorState?) throws
  func update(state: EditorState) throws
  func blur() throws
  func drive(input: EditorInput) throws
  func showSelection(view: SelectionView?) throws
  func observe(_ member: SnEditorObservable, active: Bool)
}

extension SnEditorSpec {
  static var nativeName: String { "sn.editor" }

  static var nativeHash: String { "a889f9afccbaa79a" }

  func nativeSlots() -> [NativeSlot] {
    [
    .sync { a in
      var r = a.reader
      let p0 = try EditorTraits(reading: &r)
      let p1 = try r.optional { (r: inout NativeReader) throws in try EditorState(reading: &r) }
      try self.focus(traits: p0, state: p1)
      return .void
    },
    .sync { a in
      var r = a.reader
      let p0 = try EditorState(reading: &r)
      try self.update(state: p0)
      return .void
    },
    .sync { a in
      try self.blur()
      return .void
    },
    .sync { a in
      var r = a.reader
      let p0 = try EditorInput(reading: &r)
      try self.drive(input: p0)
      return .void
    },
    .sync { a in
      var r = a.reader
      let p0 = try r.optional { (r: inout NativeReader) throws in try SelectionView(reading: &r) }
      try self.showSelection(view: p0)
      return .void
    },
    .event { active, _ in self.observe(.sync, active: active) },
    .event { active, _ in self.observe(.insert, active: active) },
    .event { active, _ in self.observe(.mark, active: active) },
    .event { active, _ in self.observe(.unmark, active: active) },
    .event { active, _ in self.observe(.history, active: active) },
    .event { active, _ in self.observe(.undo, active: active) },
    .event { active, _ in self.observe(.copy, active: active) },
    .event { active, _ in self.observe(.cut, active: active) },
    .event { active, _ in self.observe(.paste, active: active) },
    .event { active, _ in self.observe(.redo, active: active) },
    .event { active, _ in self.observe(.region, active: active) },
    .event { active, _ in self.observe(.key, active: active) },
    .event { active, _ in self.observe(.surrounding, active: active) },
    .event { active, _ in self.observe(.select, active: active) },
    .event { active, _ in self.observe(.replace, active: active) },
    .event { active, _ in self.observe(.rects, active: active) },
    .event { active, _ in self.observe(.caret, active: active) },
    .event { active, _ in self.observe(.closest, active: active) },
    .event { active, _ in self.observe(.press, active: active) },
    .event { active, _ in self.observe(.drag, active: active) },
    .event { active, _ in self.observe(.action, active: active) },
    .event { active, _ in self.observe(.dismiss, active: active) },
    ]
  }

  func observe(_ member: SnEditorObservable, active: Bool) {}

  @discardableResult
  func emitSync() -> EditorState?? {
    return nativeAnswer(nativeEmit(5, nil)) { (r: inout NativeReader) throws in try r.optional { (r: inout NativeReader) throws in try EditorState(reading: &r) } }
  }

  @discardableResult
  func emitInsert(_ detail: String) -> EditorState?? {
    var w = nativeWriter()
    w.string(detail)
    return nativeAnswer(nativeEmit(6, w)) { (r: inout NativeReader) throws in try r.optional { (r: inout NativeReader) throws in try EditorState(reading: &r) } }
  }

  @discardableResult
  func emitMark(_ detail: Marked) -> EditorState?? {
    var w = nativeWriter()
    do {
      try detail.write(to: &w)
    } catch {
      nativeFailed(error)
      return nil
    }
    return nativeAnswer(nativeEmit(7, w)) { (r: inout NativeReader) throws in try r.optional { (r: inout NativeReader) throws in try EditorState(reading: &r) } }
  }

  @discardableResult
  func emitUnmark() -> EditorState?? {
    return nativeAnswer(nativeEmit(8, nil)) { (r: inout NativeReader) throws in try r.optional { (r: inout NativeReader) throws in try EditorState(reading: &r) } }
  }

  @discardableResult
  func emitHistory() -> EditHistory? {
    return nativeAnswer(nativeEmit(9, nil)) { (r: inout NativeReader) throws in try EditHistory(reading: &r) }
  }

  @discardableResult
  func emitUndo() -> EditorState?? {
    return nativeAnswer(nativeEmit(10, nil)) { (r: inout NativeReader) throws in try r.optional { (r: inout NativeReader) throws in try EditorState(reading: &r) } }
  }

  @discardableResult
  func emitCopy() -> EditorState?? {
    return nativeAnswer(nativeEmit(11, nil)) { (r: inout NativeReader) throws in try r.optional { (r: inout NativeReader) throws in try EditorState(reading: &r) } }
  }

  @discardableResult
  func emitCut() -> EditorState?? {
    return nativeAnswer(nativeEmit(12, nil)) { (r: inout NativeReader) throws in try r.optional { (r: inout NativeReader) throws in try EditorState(reading: &r) } }
  }

  @discardableResult
  func emitPaste(_ detail: String) -> EditorState?? {
    var w = nativeWriter()
    w.string(detail)
    return nativeAnswer(nativeEmit(13, w)) { (r: inout NativeReader) throws in try r.optional { (r: inout NativeReader) throws in try EditorState(reading: &r) } }
  }

  @discardableResult
  func emitRedo() -> EditorState?? {
    return nativeAnswer(nativeEmit(14, nil)) { (r: inout NativeReader) throws in try r.optional { (r: inout NativeReader) throws in try EditorState(reading: &r) } }
  }

  @discardableResult
  func emitRegion(_ detail: TextRange) -> EditorState?? {
    var w = nativeWriter()
    do {
      try detail.write(to: &w)
    } catch {
      nativeFailed(error)
      return nil
    }
    return nativeAnswer(nativeEmit(15, w)) { (r: inout NativeReader) throws in try r.optional { (r: inout NativeReader) throws in try EditorState(reading: &r) } }
  }

  @discardableResult
  func emitKey(_ detail: KeyPress) -> EditorState?? {
    var w = nativeWriter()
    do {
      try detail.write(to: &w)
    } catch {
      nativeFailed(error)
      return nil
    }
    return nativeAnswer(nativeEmit(16, w)) { (r: inout NativeReader) throws in try r.optional { (r: inout NativeReader) throws in try EditorState(reading: &r) } }
  }

  @discardableResult
  func emitSurrounding(_ detail: Surrounding) -> EditorState?? {
    var w = nativeWriter()
    do {
      try detail.write(to: &w)
    } catch {
      nativeFailed(error)
      return nil
    }
    return nativeAnswer(nativeEmit(17, w)) { (r: inout NativeReader) throws in try r.optional { (r: inout NativeReader) throws in try EditorState(reading: &r) } }
  }

  @discardableResult
  func emitSelect(_ detail: TextRange) -> EditorState?? {
    var w = nativeWriter()
    do {
      try detail.write(to: &w)
    } catch {
      nativeFailed(error)
      return nil
    }
    return nativeAnswer(nativeEmit(18, w)) { (r: inout NativeReader) throws in try r.optional { (r: inout NativeReader) throws in try EditorState(reading: &r) } }
  }

  @discardableResult
  func emitReplace(_ detail: Replacement) -> EditorState?? {
    var w = nativeWriter()
    do {
      try detail.write(to: &w)
    } catch {
      nativeFailed(error)
      return nil
    }
    return nativeAnswer(nativeEmit(19, w)) { (r: inout NativeReader) throws in try r.optional { (r: inout NativeReader) throws in try EditorState(reading: &r) } }
  }

  @discardableResult
  func emitRects(_ detail: TextRange) -> [[Double]]? {
    var w = nativeWriter()
    do {
      try detail.write(to: &w)
    } catch {
      nativeFailed(error)
      return nil
    }
    return nativeAnswer(nativeEmit(20, w)) { (r: inout NativeReader) throws in try r.array { (r: inout NativeReader) throws in try r.array { (r: inout NativeReader) throws in try r.f64() } } }
  }

  @discardableResult
  func emitCaret(_ detail: Double) -> [Double]?? {
    var w = nativeWriter()
    w.f64(detail)
    return nativeAnswer(nativeEmit(21, w)) { (r: inout NativeReader) throws in try r.optional { (r: inout NativeReader) throws in try r.array { (r: inout NativeReader) throws in try r.f64() } } }
  }

  @discardableResult
  func emitClosest(_ detail: EditPoint) -> Double?? {
    var w = nativeWriter()
    do {
      try detail.write(to: &w)
    } catch {
      nativeFailed(error)
      return nil
    }
    return nativeAnswer(nativeEmit(22, w)) { (r: inout NativeReader) throws in try r.optional { (r: inout NativeReader) throws in try r.f64() } }
  }

  @discardableResult
  func emitPress(_ detail: Press) -> Bool? {
    var w = nativeWriter()
    do {
      try detail.write(to: &w)
    } catch {
      nativeFailed(error)
      return nil
    }
    return nativeAnswer(nativeEmit(23, w)) { (r: inout NativeReader) throws in try r.bool() }
  }

  func emitDrag(_ detail: HandleDrag) {
    var w = nativeWriter()
    do {
      try detail.write(to: &w)
    } catch {
      nativeFailed(error)
      return
    }
    nativeEmit(24, w)
  }

  func emitAction(_ detail: String) {
    var w = nativeWriter()
    w.string(detail)
    nativeEmit(25, w)
  }

  func emitDismiss() {
    nativeEmit(26, nil)
  }
}
