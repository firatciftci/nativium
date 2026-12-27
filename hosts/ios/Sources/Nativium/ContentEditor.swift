import UIKit

private final class EditorPosition: UITextPosition {
  let offset: Int

  init(_ offset: Int) {
    self.offset = offset
  }
}

private final class EditorRange: UITextRange {
  let lower: Int
  let upper: Int

  init(_ lower: Int, _ upper: Int) {
    self.lower = min(lower, upper)
    self.upper = max(lower, upper)
  }

  override var start: UITextPosition { EditorPosition(lower) }
  override var end: UITextPosition { EditorPosition(upper) }
  override var isEmpty: Bool { lower == upper }
}

private final class EditorSelectionRect: UITextSelectionRect {
  private let frame: CGRect
  private let isStart: Bool
  private let isEnd: Bool

  init(_ frame: CGRect, isStart: Bool, isEnd: Bool) {
    self.frame = frame
    self.isStart = isStart
    self.isEnd = isEnd
  }

  override var rect: CGRect { frame }
  override var writingDirection: NSWritingDirection { .natural }
  override var containsStart: Bool { isStart }
  override var containsEnd: Bool { isEnd }
  override var isVertical: Bool { false }
}

private func offsetOf(_ position: UITextPosition?) -> Int {
  (position as? EditorPosition)?.offset ?? 0
}

private final class EditorUndoManager: UndoManager {
  weak var editor: ContentEditor?

  override var canUndo: Bool { editor?.hasUndo ?? false }
  override var canRedo: Bool { editor?.hasRedo ?? false }
  override func undo() { editor?.edit { $0.emitUndo() } }
  override func redo() { editor?.edit { $0.emitRedo() } }
  override func registerUndo(withTarget target: Any, selector: Selector, object anObject: Any?) {}
}

final class ContentEditor: UIView, UITextInput {
  var module: () -> EditorHost? = { nil }
  private(set) var isEditing = false
  private(set) var hasUndo = false
  private(set) var hasRedo = false
  private var text: NSString = ""
  private var lower = 0
  private var upper = 0
  private var composition: NSRange?
  private var shown = 0.0
  private var replaced: Array<Double>?
  private var hidesKeyboard = false
  private let noKeyboard = UIView()
  private lazy var undoHistory: EditorUndoManager = {
    let manager = EditorUndoManager()
    manager.editor = self
    return manager
  }()

  weak var inputDelegate: UITextInputDelegate?
  lazy var tokenizer: UITextInputTokenizer = UITextInputStringTokenizer(textInput: self)
  var markedTextStyle: Dictionary<NSAttributedString.Key, Any>?
  var autocapitalizationType: UITextAutocapitalizationType = .sentences
  var autocorrectionType: UITextAutocorrectionType = .default
  var spellCheckingType: UITextSpellCheckingType = .default
  var keyboardType: UIKeyboardType = .default
  var returnKeyType: UIReturnKeyType = .default

  override init(frame: CGRect) {
    super.init(frame: frame)
    isUserInteractionEnabled = false
    isAccessibilityElement = false
  }

  required init?(coder: NSCoder) { fatalError("init(coder:) is not supported") }

  override var canBecomeFirstResponder: Bool { isEditing }
  override var undoManager: UndoManager? { undoHistory }

  override func copy(_ sender: Any?) { edit { $0.emitCopy() } }

  override func cut(_ sender: Any?) {
    write("", over: NSRange(location: lower, length: upper - lower))
    edit { $0.emitCut() }
  }

  override func paste(_ sender: Any?) { edit { $0.emitPaste(Clipboard.pasteValue()) } }

  override func pressesBegan(_ presses: Set<UIPress>, with event: UIPressesEvent?) {
    let rest = unroutedPresses(presses, down: true, isComposing: markedTextRange != nil)
    if !rest.isEmpty { super.pressesBegan(rest, with: event) }
  }

  override func pressesEnded(_ presses: Set<UIPress>, with event: UIPressesEvent?) {
    let rest = unroutedPresses(presses, down: false, isComposing: markedTextRange != nil)
    if !rest.isEmpty { super.pressesEnded(rest, with: event) }
  }

  override func pressesCancelled(_ presses: Set<UIPress>, with event: UIPressesEvent?) {
    let rest = unroutedPresses(presses, down: false, isComposing: markedTextRange != nil)
    if !rest.isEmpty { super.pressesCancelled(rest, with: event) }
  }

  override var inputView: UIView? { hidesKeyboard ? noKeyboard : nil }

  func begin(_ traits: EditorTraits, _ initial: EditorState) {
    keyboardType =
      switch traits.inputmode?.lowercased() {
      case "email": .emailAddress
      case "url": .URL
      case "tel": .phonePad
      case "numeric": .numberPad
      case "decimal": .decimalPad
      case "search": .webSearch
      default: .default
      }
    returnKeyType =
      switch traits.enterkeyhint?.lowercased() {
      case "done": .done
      case "next": .next
      case "send": .send
      case "search": .search
      case "go": .go
      default: .default
      }
    autocapitalizationType =
      switch traits.autocapitalize?.lowercased() {
      case "off", "none": .none
      case "words": .words
      case "characters": .allCharacters
      default: .sentences
      }
    autocorrectionType =
      switch traits.autocorrect?.lowercased() {
      case "off": .no
      case "on", "": .yes
      default: .default
      }
    spellCheckingType = traits.spellcheck?.lowercased() == "false" ? .no : .default
    hidesKeyboard = traits.inputmode?.lowercased() == "none"
    let wasEditing = isEditing
    isEditing = true
    apply(initial, notify: wasEditing)
    if isFirstResponder { reloadInputViews() } else { _ = becomeFirstResponder() }
  }

  func end() {
    guard isEditing else { return }
    isEditing = false
    composition = nil
    if isFirstResponder { _ = resignFirstResponder() }
  }

  func state(_ next: EditorState) {
    if isEditing { apply(next, notify: true) }
  }

  private func apply(_ state: EditorState, notify: Bool) {
    let next = state.text as NSString
    let length = next.length
    let start = min(max(Int(state.start), 0), length)
    let end = min(max(Int(state.end), 0), length)
    let marked = state.composition.flatMap { pair -> NSRange? in
      guard pair.count == 2 else { return nil }
      return NSRange(location: Int(pair[0]), length: Int(pair[1] - pair[0]))
    }
    let isTextChanged = next != text || marked != composition
    let isSelectionChanged = start != lower || end != upper
    if notify, isTextChanged { inputDelegate?.textWillChange(self) }
    if notify, isSelectionChanged { inputDelegate?.selectionWillChange(self) }
    shown = state.number
    text = next
    lower = start
    upper = end
    composition = marked
    hasUndo = state.undo
    hasRedo = state.redo
    if notify, isSelectionChanged { inputDelegate?.selectionDidChange(self) }
    if notify, isTextChanged { inputDelegate?.textDidChange(self) }
  }

  private func ask<Answer>(_ send: (EditorHost) -> Answer?) -> Answer? {
    guard isEditing, let module = module() else { return nil }
    return send(module)
  }

  func edit(_ send: (EditorHost) -> Void) {
    if isEditing { module()?.edit(Typed(state: shown, replaced: replaced), send) }
    replaced = nil
  }

  private var edited: NSRange { composition ?? NSRange(location: lower, length: upper - lower) }

  private func write(_ value: String, over range: NSRange) {
    text = text.replacingCharacters(in: range, with: value) as NSString
    let length = (value as NSString).length
    replaced = [Double(range.location), Double(range.location + range.length), Double(length)]
    lower = range.location + length
    upper = lower
    composition = nil
  }

  private func place(_ range: EditorRange) -> TextRange {
    let length = text.length
    return TextRange(start: Double(min(range.lower, length)), end: Double(min(range.upper, length)))
  }

  func drive(_ input: EditorInput) {
    guard isEditing else { return }
    switch input.key {
    case "Backspace": deleteBackward(); return
    case "Undo": undoManager?.undo(); return
    case "Redo": undoManager?.redo(); return
    default: break
    }
    let marked = input.marked
    let value = input.text
    for step in marked {
      setMarkedText(step, selectedRange: NSRange(location: (step as NSString).length, length: 0))
    }
    if !marked.isEmpty {
      insertText(value)
      return
    }
    for character in value { insertText(String(character)) }
  }

  var hasText: Bool { text.length > 0 }

  func insertText(_ value: String) {
    write(value, over: edited)
    edit { $0.emitInsert(value) }
  }

  func deleteBackward() {
    let marked = composition
    let range =
      lower == upper && lower > 0
      ? text.rangeOfComposedCharacterSequence(at: lower - 1) : NSRange(location: lower, length: upper - lower)
    write("", over: range)
    if let marked, marked.length > range.length {
      composition = NSRange(location: marked.location, length: marked.length - range.length)
    }
    edit { $0.emitKey(KeyPress(key: "Backspace", shift: false)) }
  }

  func text(in range: UITextRange) -> String? {
    guard let range = range as? EditorRange else { return nil }
    let lower = min(range.lower, text.length)
    return text.substring(with: NSRange(location: lower, length: min(range.upper, text.length) - lower))
  }

  func replace(_ range: UITextRange, withText value: String) {
    guard let range = range as? EditorRange else { return }
    let edited = place(range)
    write(value, over: NSRange(location: Int(edited.start), length: Int(edited.end - edited.start)))
    edit { $0.emitReplace(Replacement(start: edited.start, end: edited.end, text: value)) }
  }

  var selectedTextRange: UITextRange? {
    get { EditorRange(lower, upper) }
    set {
      guard let range = newValue as? EditorRange, range.lower != lower || range.upper != upper else { return }
      let edited = place(range)
      lower = Int(edited.start)
      upper = Int(edited.end)
      edit { $0.emitSelect(edited) }
    }
  }

  var markedTextRange: UITextRange? {
    composition.map { EditorRange($0.location, $0.location + $0.length) }
  }

  func setMarkedText(_ markedText: String?, selectedRange: NSRange) {
    let value = markedText ?? ""
    let start = edited.location
    write(value, over: edited)
    let length = lower - start
    if length > 0 {
      composition = NSRange(location: start, length: length)
      lower = start + min(selectedRange.location, length)
      upper = start + min(selectedRange.location + selectedRange.length, length)
    }
    edit {
      $0.emitMark(
        Marked(
          text: value, start: Double(selectedRange.location),
          end: Double(selectedRange.location + selectedRange.length)))
    }
  }

  func unmarkText() {
    guard composition != nil else { return }
    composition = nil
    edit { $0.emitUnmark() }
  }

  var beginningOfDocument: UITextPosition { EditorPosition(0) }
  var endOfDocument: UITextPosition { EditorPosition(text.length) }

  func textRange(from fromPosition: UITextPosition, to toPosition: UITextPosition) -> UITextRange? {
    EditorRange(offsetOf(fromPosition), offsetOf(toPosition))
  }

  func position(from position: UITextPosition, offset delta: Int) -> UITextPosition? {
    let next = offsetOf(position) + delta
    guard next >= 0, next <= text.length else { return nil }
    return EditorPosition(next)
  }

  func position(from position: UITextPosition, in direction: UITextLayoutDirection, offset delta: Int)
    -> UITextPosition?
  {
    switch direction {
    case .left, .up: self.position(from: position, offset: -delta)
    default: self.position(from: position, offset: delta)
    }
  }

  func compare(_ position: UITextPosition, to other: UITextPosition) -> ComparisonResult {
    let first = offsetOf(position)
    let second = offsetOf(other)
    return first < second ? .orderedAscending : first > second ? .orderedDescending : .orderedSame
  }

  func offset(from: UITextPosition, to toPosition: UITextPosition) -> Int {
    offsetOf(toPosition) - offsetOf(from)
  }

  func position(within range: UITextRange, farthestIn direction: UITextLayoutDirection) -> UITextPosition? {
    switch direction {
    case .left, .up: range.start
    default: range.end
    }
  }

  func characterRange(byExtending position: UITextPosition, in direction: UITextLayoutDirection) -> UITextRange? {
    let at = offsetOf(position)
    switch direction {
    case .left, .up: return EditorRange(max(at - 1, 0), at)
    default: return EditorRange(at, min(at + 1, text.length))
    }
  }

  func baseWritingDirection(for position: UITextPosition, in direction: UITextStorageDirection)
    -> NSWritingDirection
  {
    .natural
  }

  func setBaseWritingDirection(_ writingDirection: NSWritingDirection, for range: UITextRange) {}

  private func rects(_ range: EditorRange) -> Array<CGRect> {
    let found = ask { $0.emitRects(TextRange(start: Double(range.lower), end: Double(range.upper))) } ?? []
    return found.compactMap { values in
      guard values.count == 4 else { return nil }
      return CGRect(x: values[0], y: values[1], width: values[2], height: values[3])
    }
  }

  func firstRect(for range: UITextRange) -> CGRect {
    guard let range = range as? EditorRange else { return .null }
    return rects(range).first ?? caretRect(for: range.start)
  }

  func caretRect(for position: UITextPosition) -> CGRect {
    guard case let values?? = ask({ $0.emitCaret(Double(offsetOf(position))) }), values.count == 4 else { return .null }
    return CGRect(x: values[0] - 1, y: values[1], width: 2, height: values[3])
  }

  func selectionRects(for range: UITextRange) -> Array<UITextSelectionRect> {
    guard let range = range as? EditorRange else { return [] }
    let found = rects(range)
    return found.enumerated().map { index, rect in
      EditorSelectionRect(rect, isStart: index == 0, isEnd: index == found.count - 1)
    }
  }

  func closestPosition(to point: CGPoint) -> UITextPosition? {
    let found = ask { $0.emitClosest(EditPoint(x: point.x, y: point.y)) }
    return EditorPosition(min(max(Int((found ?? nil) ?? 0), 0), text.length))
  }

  func closestPosition(to point: CGPoint, within range: UITextRange) -> UITextPosition? {
    guard let range = range as? EditorRange else { return nil }
    let found = offsetOf(closestPosition(to: point))
    return EditorPosition(min(max(found, range.lower), range.upper))
  }

  func characterRange(at point: CGPoint) -> UITextRange? {
    let at = offsetOf(closestPosition(to: point))
    return EditorRange(at, min(at + 1, text.length))
  }
}
