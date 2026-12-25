import CoreText
import NativiumCore
import NativiumEngine
import UIKit

@MainActor
protocol TextControlOwner: AnyObject {
  func textControlDidChange(_ control: any TextControl)
  func textControlDidChangeSelection(_ control: any TextControl)
  func textControlDidReturn(_ control: any TextControl)
  func textControlShouldReturn(_ control: any TextControl) -> Bool
  func textControlDidBeginEditing(_ control: any TextControl)
  func textControlDidEndEditing(_ control: any TextControl)
  func textControlShouldPaste(_ control: any TextControl) -> Bool
}

private func autofillField(_ autocomplete: String?) -> String? {
  let tokens = (autocomplete ?? "").lowercased().split(whereSeparator: { " \t\n\r\u{0C}".contains($0) }).map(String.init)
  if tokens == ["webauthn"] { return "username" }
  return (tokens.count > 1 && tokens.last == "webauthn" ? tokens.dropLast() : tokens[...]).last
}

private let contentTypes: Dictionary<String, UITextContentType> = [
  "name": .name,
  "honorific-prefix": .namePrefix,
  "given-name": .givenName,
  "additional-name": .middleName,
  "family-name": .familyName,
  "honorific-suffix": .nameSuffix,
  "nickname": .nickname,
  "organization-title": .jobTitle,
  "organization": .organizationName,
  "street-address": .fullStreetAddress,
  "address-line1": .streetAddressLine1,
  "address-line2": .streetAddressLine2,
  "address-level3": .sublocality,
  "address-level2": .addressCity,
  "address-level1": .addressState,
  "country-name": .countryName,
  "postal-code": .postalCode,
  "tel": .telephoneNumber,
  "email": .emailAddress,
  "url": .URL,
  "username": .username,
  "one-time-code": .oneTimeCode,
  "current-password": .password,
  "new-password": .newPassword,
  "cc-name": .creditCardName,
  "cc-given-name": .creditCardGivenName,
  "cc-additional-name": .creditCardMiddleName,
  "cc-family-name": .creditCardFamilyName,
  "cc-number": .creditCardNumber,
  "cc-exp": .creditCardExpiration,
  "cc-exp-month": .creditCardExpirationMonth,
  "cc-exp-year": .creditCardExpirationYear,
  "cc-csc": .creditCardSecurityCode,
  "cc-type": .creditCardType,
  "bday": .birthdate,
  "bday-day": .birthdateDay,
  "bday-month": .birthdateMonth,
  "bday-year": .birthdateYear,
]

struct FieldConfig: Equatable {
  var font: UIFont
  var color: UIColor
  var align: NSTextAlignment
  var kern: CGFloat
  var language: String
  var caret: UIColor
  var placeholder: String
  var placeholderColor: UIColor
  var placeholderFont: UIFont
  var placeholderKern: CGFloat
  var keyboard: UIKeyboardType
  var returnKey: UIReturnKeyType
  var isSecure: Bool
  var capitalization: UITextAutocapitalizationType
  var correction: UITextAutocorrectionType
  var spellChecking: UITextSpellCheckingType
  var contentType: UITextContentType?
  var hidesKeyboard: Bool
  var isReadOnly: Bool
  var isDisabled: Bool
  var maxLength: Int?
  var label: String?

  init(_ node: Node, font: UIFont, placeholderFont: UIFont, inForm: Bool, attribute: (String) -> String?) {
    let isArea = node.control == 2
    let type = isArea ? "textarea" : (attribute("type") ?? "text").lowercased()
    let mode = attribute("inputmode")?.lowercased()
    let hint = attribute("enterkeyhint")?.lowercased()
    let plain = ["email", "url", "password"].contains(type)

    self.font = font
    color = UIColor(snColor: node.color)
    align = [.natural, .center, .right, .justified][Int(min(node.textAlign, 3))]
    kern = node.textStyle.letterSpacing
    language = node.textStyle.language
    caret = UIColor(snColor: node.caretColor)
    placeholder = attribute("placeholder").map { isArea ? $0 : $0.replacingOccurrences(of: "\n", with: "") } ?? ""
    placeholderColor = UIColor(snColor: node.placeholderColor)
    self.placeholderFont = placeholderFont
    placeholderKern = node.placeholderStyle.letterSpacing
    keyboard =
      switch mode ?? type {
      case "email": .emailAddress
      case "url": .URL
      case "tel": .phonePad
      case "numeric": .numberPad
      case "decimal": .decimalPad
      case "number": .numbersAndPunctuation
      case "search": .webSearch
      default: .default
      }
    returnKey =
      switch hint {
      case "done": .done
      case "go": .go
      case "next": .next
      case "search": .search
      case "send": .send
      case "enter", "previous": .default
      default: isArea ? .default : type == "search" || mode == "search" ? .search : inForm ? .go : .default
      }
    isSecure = type == "password"
    capitalization =
      switch attribute("autocapitalize")?.lowercased() {
      case "off", "none": .none
      case "on", "sentences": .sentences
      case "words": .words
      case "characters": .allCharacters
      default: plain ? .none : .sentences
      }
    correction =
      switch attribute("autocorrect")?.lowercased() {
      case "off": .no
      case "on", "": .yes
      default: plain ? .no : .default
      }
    spellChecking = attribute("spellcheck")?.lowercased() == "false" ? .no : .default
    contentType = autofillField(attribute("autocomplete")).flatMap { contentTypes[$0] } ?? (isSecure ? .password : nil)
    hidesKeyboard = mode == "none" || node.readonly
    isReadOnly = node.readonly
    isDisabled = node.disabled
    maxLength = attribute("maxlength").flatMap { Int($0.trimmingCharacters(in: .whitespaces)) }.flatMap {
      $0 >= 0 ? $0 : nil
    }
    label = attribute("aria-label") ?? (placeholder.isEmpty ? nil : placeholder)
  }

  var paragraph: NSParagraphStyle {
    let style = NSMutableParagraphStyle()
    style.alignment = align
    return style
  }

  var attributes: Dictionary<NSAttributedString.Key, Any> {
    localized([.font: font, .foregroundColor: color, .kern: kern, .paragraphStyle: paragraph])
  }

  var placeholderAttributes: Dictionary<NSAttributedString.Key, Any> {
    localized([.font: placeholderFont, .foregroundColor: placeholderColor, .kern: placeholderKern, .paragraphStyle: paragraph])
  }

  private func localized(_ attributes: Dictionary<NSAttributedString.Key, Any>) -> Dictionary<NSAttributedString.Key, Any> {
    guard !language.isEmpty else { return attributes }
    return attributes.merging([NSAttributedString.Key(kCTLanguageAttributeName as String): language]) { $1 }
  }

  func keyboardDiffers(from other: FieldConfig?) -> Bool {
    guard let other else { return true }
    return keyboard != other.keyboard || returnKey != other.returnKey || isSecure != other.isSecure
      || capitalization != other.capitalization || correction != other.correction
      || spellChecking != other.spellChecking || contentType != other.contentType
      || hidesKeyboard != other.hidesKeyboard
  }
}

@MainActor
final class FieldLink {
  var known = SNFieldText(text: "", selection: NSRange(), marked: NSRange(location: NSNotFound, length: 0))
  var unanswered = 0
  #if DEBUG
    static var planted = ""
    var takesCommits: Bool { unanswered == 0 || Self.planted == "stale" }
  #else
    var takesCommits: Bool { unanswered == 0 }
  #endif
}

@MainActor
protocol TextControl: UIView, UITextInput {
  var nodeID: UInt32 { get }
  var owner: TextControlOwner? { get set }
  var value: String { get set }
  var requestedSelection: NSRange? { get set }
  var link: FieldLink { get }
  var isSilent: Bool { get set }
  var isUsable: Bool { get }
  func configure(_ config: FieldConfig)
  func insert(_ text: String)
  func pressReturn()
}

extension TextControl {
  var marked: NSRange {
    guard let range = markedTextRange else { return NSRange(location: NSNotFound, length: 0) }
    return NSRange(
      location: offset(from: beginningOfDocument, to: range.start),
      length: offset(from: range.start, to: range.end))
  }

  func compose(_ text: String, marked: Array<String>) {
    for step in marked {
      setMarkedText(step, selectedRange: NSRange(location: (step as NSString).length, length: 0))
    }
    if text.isEmpty {
      unmarkText()
    } else {
      insertText(text)
    }
  }

  var current: SNFieldText {
    let start = selectedTextRange.map { offset(from: beginningOfDocument, to: $0.start) } ?? 0
    let end = selectedTextRange.map { offset(from: beginningOfDocument, to: $0.end) } ?? 0
    return SNFieldText(text: value, selection: NSRange(location: start, length: end - start), marked: marked)
  }

  func ask(_ message: (@escaping SNFieldAnswer) -> Void) {
    link.unanswered += 1
    message { [weak self] in self?.answered($0) }
  }

  func send(_ message: (SNFieldText, SNFieldText, @escaping SNFieldAnswer) -> Void) {
    let base = link.known
    let next = current
    link.known = next
    ask { message(base, next, $0) }
  }

  private func answered(_ field: SNFieldText?) {
    link.unanswered -= 1
    guard let field else { return }
    let selection = field.selection.location == NSNotFound ? nil : field.selection
    show(field.text, selection: selection)
    if link.unanswered == 0, markedTextRange == nil, isFirstResponder, let selection, selection != current.selection {
      select(selection)
    }
  }

  func show(_ next: String, selection: NSRange? = nil) {
    guard link.takesCommits, markedTextRange == nil, value != next else { return }
    isSilent = true
    defer { isSilent = false }
    let fromEnd = selectedTextRange.map { offset(from: $0.end, to: endOfDocument) }
    value = next
    if let undoManager, undoManager !== superview?.undoManager { undoManager.removeAllActions() }
    if let wanted = selection ?? requestedSelection {
      select(wanted)
    } else if isFirstResponder, let fromEnd {
      let target = max(0, (next as NSString).length - fromEnd)
      select(NSRange(location: target, length: 0))
    }
    remember()
  }

  func remember() {
    if link.unanswered == 0 { link.known = current }
  }

  func select(_ range: NSRange) {
    let length = (value as NSString).length
    let start = min(range.location, length)
    let end = min(range.location + range.length, length)
    guard let from = position(from: beginningOfDocument, offset: start),
      let to = position(from: beginningOfDocument, offset: end)
    else { return }
    let wasSilent = isSilent
    isSilent = true
    selectedTextRange = textRange(from: from, to: to)
    isSilent = wasSilent
    remember()
  }

  func textDidChange() {
    guard !isSilent else { return }
    owner?.textControlDidChange(self)
  }

  func selectionDidChange() {
    guard !isSilent else { return }
    requestedSelection = nil
    guard value == link.known.text else { return }
    owner?.textControlDidChangeSelection(self)
  }

  fileprivate func accepts(_ range: NSRange, _ replacement: String, config: FieldConfig?) -> Bool {
    guard let config, !config.isReadOnly else { return config == nil }
    guard let maxLength = config.maxLength, markedTextRange == nil, link.unanswered == 0 else { return true }
    let added = (replacement as NSString).length
    return added == 0 || (value as NSString).length - range.length + added <= maxLength
  }
}

final class TextField: UITextField, UITextFieldDelegate, TextControl {
  let nodeID: UInt32
  weak var owner: TextControlOwner?
  var requestedSelection: NSRange?
  let link = FieldLink()
  var isSilent = false
  private var config: FieldConfig?

  init(nodeID: UInt32) {
    self.nodeID = nodeID
    super.init(frame: .zero)
    delegate = self
    smartInsertDeleteType = .no
    borderStyle = .none
    backgroundColor = .clear
    addTarget(self, action: #selector(changed), for: .editingChanged)
  }

  @available(*, unavailable)
  required init?(coder: NSCoder) {
    fatalError("init(coder:) is not supported")
  }

  var value: String {
    get { text ?? "" }
    set { text = newValue }
  }

  var isUsable: Bool { isEnabled }

  override var accessibilityValue: String? {
    get {
      guard text?.isEmpty ?? true, let placeholder, !placeholder.isEmpty else { return super.accessibilityValue }
      return placeholder
    }
    set { super.accessibilityValue = newValue }
  }

  func configure(_ next: FieldConfig) {
    guard next != config else { return }
    let previous = config
    config = next
    defaultTextAttributes = next.attributes
    attributedPlaceholder = NSAttributedString(string: next.placeholder, attributes: next.placeholderAttributes)
    tintColor = next.caret
    isEnabled = !next.isDisabled
    accessibilityLabel = next.label
    applyKeyboard(next, previous: previous)
  }

  private func applyKeyboard(_ next: FieldConfig, previous: FieldConfig?) {
    guard next.keyboardDiffers(from: previous) else { return }
    keyboardType = next.keyboard
    returnKeyType = next.returnKey
    isSecureTextEntry = next.isSecure
    autocapitalizationType = next.capitalization
    autocorrectionType = next.correction
    spellCheckingType = next.spellChecking
    textContentType = next.contentType
    inputView = next.hidesKeyboard ? UIView() : nil
    if isFirstResponder { reloadInputViews() }
  }

  func insert(_ text: String) {
    guard let selection = selectedTextRange else { return }
    let start = offset(from: beginningOfDocument, to: selection.start)
    let range = NSRange(location: start, length: offset(from: selection.start, to: selection.end))
    guard textField(self, shouldChangeCharactersIn: range, replacementString: text) else { return }
    insertText(text)
  }

  func pressReturn() {
    owner?.textControlDidReturn(self)
  }

  override func unmarkText() {
    super.unmarkText()
    textDidChange()
  }

  override func paste(_ sender: Any?) {
    guard owner?.textControlShouldPaste(self) ?? true, let text = UIPasteboard.general.string else { return }
    insertText(text)
  }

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

  @objc private func changed() {
    textDidChange()
  }

  func textField(_ textField: UITextField, shouldChangeCharactersIn range: NSRange, replacementString string: String)
    -> Bool
  {
    accepts(range, string, config: config)
  }

  func textFieldShouldReturn(_ textField: UITextField) -> Bool {
    pressReturn()
    return false
  }

  func textFieldDidChangeSelection(_ textField: UITextField) {
    selectionDidChange()
  }

  func textFieldDidBeginEditing(_ textField: UITextField) {
    owner?.textControlDidBeginEditing(self)
  }

  func textFieldDidEndEditing(_ textField: UITextField) {
    owner?.textControlDidEndEditing(self)
  }
}

final class TextArea: UITextView, UITextViewDelegate, TextControl {
  let nodeID: UInt32
  weak var owner: TextControlOwner?
  var requestedSelection: NSRange?
  let link = FieldLink()
  var isSilent = false
  private var config: FieldConfig?
  private let placeholderLabel = UILabel()

  init(nodeID: UInt32) {
    self.nodeID = nodeID
    super.init(frame: .zero, textContainer: nil)
    delegate = self
    smartInsertDeleteType = .no
    backgroundColor = .clear
    textContainerInset = .zero
    textContainer.lineFragmentPadding = 0
    contentInsetAdjustmentBehavior = .never
    placeholderLabel.numberOfLines = 0
    placeholderLabel.isAccessibilityElement = false
    addSubview(placeholderLabel)
  }

  @available(*, unavailable)
  required init?(coder: NSCoder) {
    fatalError("init(coder:) is not supported")
  }

  var value: String {
    get { text ?? "" }
    set {
      text = newValue
      placeholderLabel.isHidden = !newValue.isEmpty
    }
  }

  var isUsable: Bool { config?.isDisabled != true }

  override var accessibilityValue: String? {
    get {
      guard text.isEmpty, let placeholder = config?.placeholder, !placeholder.isEmpty else { return super.accessibilityValue }
      return placeholder
    }
    set { super.accessibilityValue = newValue }
  }

  override var automationElements: Array<Any>? {
    get { [] }
    set {}
  }

  override func paste(_ sender: Any?) {
    guard owner?.textControlShouldPaste(self) ?? true, let text = UIPasteboard.general.string else { return }
    insertText(text)
  }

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

  override func layoutSubviews() {
    super.layoutSubviews()
    let size = placeholderLabel.sizeThatFits(CGSize(width: bounds.width, height: .greatestFiniteMagnitude))
    placeholderLabel.frame = CGRect(x: 0, y: 0, width: bounds.width, height: size.height)
  }

  func configure(_ next: FieldConfig) {
    guard next != config else { return }
    let previous = config
    config = next
    font = next.font
    textColor = next.color
    textAlignment = next.align
    typingAttributes = next.attributes
    placeholderLabel.attributedText = NSAttributedString(
      string: next.placeholder, attributes: next.placeholderAttributes)
    placeholderLabel.isHidden = !value.isEmpty
    tintColor = next.caret
    isEditable = !next.isDisabled
    isSelectable = !next.isDisabled
    accessibilityLabel = next.label
    applyKeyboard(next, previous: previous)
    setNeedsLayout()
  }

  private func applyKeyboard(_ next: FieldConfig, previous: FieldConfig?) {
    guard next.keyboardDiffers(from: previous) else { return }
    keyboardType = next.keyboard
    returnKeyType = next.returnKey
    isSecureTextEntry = next.isSecure
    autocapitalizationType = next.capitalization
    autocorrectionType = next.correction
    spellCheckingType = next.spellChecking
    textContentType = next.contentType
    inputView = next.hidesKeyboard ? UIView() : nil
    if isFirstResponder { reloadInputViews() }
  }

  func insert(_ text: String) {
    guard textView(self, shouldChangeTextIn: selectedRange, replacementText: text) else { return }
    insertText(text)
  }

  func pressReturn() {
    insert("\n")
  }

  override func unmarkText() {
    super.unmarkText()
    textDidChange()
  }

  func textView(_ textView: UITextView, shouldChangeTextIn range: NSRange, replacementText text: String) -> Bool {
    guard accepts(range, text, config: config) else { return false }
    guard text == "\n", markedTextRange == nil, let owner else { return true }
    let before = current
    guard owner.textControlShouldReturn(self) else { return false }
    guard current.text != before.text || current.selection != before.selection else { return true }
    insertText(text)
    return false
  }

  func textViewDidChange(_ textView: UITextView) {
    placeholderLabel.isHidden = !value.isEmpty
    textDidChange()
  }

  func textViewDidChangeSelection(_ textView: UITextView) {
    selectionDidChange()
  }

  func textViewDidBeginEditing(_ textView: UITextView) {
    owner?.textControlDidBeginEditing(self)
  }

  func textViewDidEndEditing(_ textView: UITextView) {
    owner?.textControlDidEndEditing(self)
  }
}

struct ToggleLook: Equatable {
  var isRadio: Bool
  var isChecked: Bool
  var isMixed: Bool
  var isDisabled: Bool
  var isDark: Bool
  var accent: CGColor
}

final class ToggleLayer: CALayer {
  var look: ToggleLook? {
    didSet {
      if look != oldValue { setNeedsDisplay() }
    }
  }

  override func draw(in context: CGContext) {
    guard let look else { return }
    let side = min(bounds.width, bounds.height)
    guard side > 0 else { return }
    let box = CGRect(x: (bounds.width - side) / 2, y: (bounds.height - side) / 2, width: side, height: side)
    let stroke = side * 0.096
    let radius = side * 0.31
    let gray = CGColor(srgbRed: 138 / 255, green: 138 / 255, blue: 142 / 255, alpha: 1)
    let well =
      look.isDark ? CGColor(srgbRed: 0, green: 0, blue: 0, alpha: 1) : CGColor(srgbRed: 1, green: 1, blue: 1, alpha: 1)
    let white = CGColor(srgbRed: 1, green: 1, blue: 1, alpha: 1)

    UIGraphicsPushContext(context)
    defer { UIGraphicsPopContext() }
    context.setAlpha(look.isDisabled ? 0.5 : 1)
    let shape = { (rect: CGRect, corner: CGFloat) in
      look.isRadio ? UIBezierPath(ovalIn: rect) : UIBezierPath(roundedRect: rect, cornerRadius: corner)
    }
    if look.isChecked || look.isMixed {
      context.setFillColor(look.accent)
      shape(box, radius).fill()
      context.setFillColor(white)
      if look.isMixed {
        let dash = UIBezierPath()
        dash.move(to: CGPoint(x: box.minX + side * 0.26, y: box.midY))
        dash.addLine(to: CGPoint(x: box.maxX - side * 0.26, y: box.midY))
        dash.lineWidth = side * 0.13
        dash.lineCapStyle = .round
        context.setStrokeColor(white)
        dash.stroke()
      } else if look.isRadio {
        let dot = side * 0.3
        UIBezierPath(ovalIn: CGRect(x: box.midX - dot / 2, y: box.midY - dot / 2, width: dot, height: dot)).fill()
      } else {
        let check = UIBezierPath()
        check.move(to: CGPoint(x: box.minX + side * 0.24, y: box.minY + side * 0.54))
        check.addLine(to: CGPoint(x: box.minX + side * 0.43, y: box.minY + side * 0.76))
        check.addLine(to: CGPoint(x: box.minX + side * 0.76, y: box.minY + side * 0.27))
        check.lineWidth = side * 0.13
        check.lineCapStyle = .round
        check.lineJoinStyle = .round
        context.setStrokeColor(white)
        check.stroke()
      }
    } else {
      let ring = shape(box.insetBy(dx: stroke / 2, dy: stroke / 2), radius - stroke / 2)
      context.setFillColor(well)
      ring.fill()
      context.setStrokeColor(gray)
      ring.lineWidth = stroke
      ring.stroke()
    }
  }
}

struct SwitchLook: Equatable {
  var size: CGSize
  var isOn: Bool
  var isDisabled: Bool
  var isDark: Bool
  var isMirrored: Bool
  var isVertical: Bool
  var accent: SnColor
}

final class SwitchLayer: CALayer {
  private static let duration = 0.488
  private let track = CALayer()
  private let thumb = CALayer()

  var look: SwitchLook? {
    didSet {
      if look != oldValue { update(from: oldValue) }
    }
  }

  override init() {
    super.init()
    track.masksToBounds = true
    track.cornerCurve = .continuous
    thumb.cornerCurve = .continuous
    thumb.shadowColor = CGColor(gray: 0, alpha: 1)
    thumb.shadowOffset = CGSize(width: 0, height: 2.5)
    thumb.shadowRadius = 3
    track.addSublayer(thumb)
    addSublayer(track)
  }

  override init(layer: Any) {
    super.init(layer: layer)
  }

  @available(*, unavailable)
  required init?(coder: NSCoder) {
    fatalError("init(coder:) is not supported")
  }

  private func update(from old: SwitchLook?) {
    guard let look else { return }
    let (length, breadth) =
      look.isVertical ? (look.size.height, look.size.width) : (look.size.width, look.size.height)
    let height = min(length * 28 / 64, breadth)
    let width = height * 64 / 28
    let margin = height / 14
    let size = CGSize(width: width * 36 / 64, height: height - 2 * margin)
    let isAtEnd = look.isOn != look.isMirrored
    let along = isAtEnd ? width - margin - size.width / 2 : margin + size.width / 2
    let traits = UITraitCollection.current.modifyingTraits {
      $0.userInterfaceStyle = look.isDark ? .dark : .light
    }
    let ground: CGFloat = look.isDark ? 0 : 1
    let color = { (value: UIColor) in value.resolvedColor(with: traits).cgColor }
    let fill = look.isOn ? look.accent.cgColor ?? color(.systemGreen) : color(.tertiaryLabel)
    let shown = blend(fill, over: ground, by: look.isDisabled ? 0.5 : 1)
    let position = look.isVertical ? CGPoint(x: height / 2, y: along) : CGPoint(x: along, y: height / 2)
    if let old, old.isOn != look.isOn {
      let move = CASpringAnimation(keyPath: "position")
      move.mass = 1
      move.stiffness = 438.649
      move.damping = 31.4159
      move.fromValue = thumb.presentation()?.position ?? thumb.position
      move.duration = Self.duration
      thumb.add(move, forKey: "position")
      let tint = CABasicAnimation(keyPath: "backgroundColor")
      tint.fromValue = track.presentation()?.backgroundColor ?? track.backgroundColor
      tint.timingFunction = CAMediaTimingFunction(name: .easeInEaseOut)
      tint.duration = Self.duration
      track.add(tint, forKey: "backgroundColor")
    }
    CATransaction.begin()
    CATransaction.setDisableActions(true)
    track.frame =
      look.isVertical
      ? CGRect(x: (look.size.width - height) / 2, y: 0, width: height, height: width)
      : CGRect(x: 0, y: (look.size.height - height) / 2, width: width, height: height)
    track.cornerRadius = height / 2
    track.backgroundColor = shown
    thumb.bounds.size = look.isVertical ? CGSize(width: size.height, height: size.width) : size
    thumb.cornerRadius = size.height / 2
    thumb.backgroundColor = CGColor(gray: look.isDisabled && look.isDark ? 0.5 : 1, alpha: 1)
    thumb.position = position
    thumb.shadowOpacity = look.isOn && look.isDark && look.accent.a > 0 && look.accent.luminance > 0.505 ? 0.72 : 0.12
    CATransaction.commit()
  }

  private func blend(_ color: CGColor, over ground: CGFloat, by opacity: CGFloat) -> CGColor {
    var (red, green, blue, alpha): (CGFloat, CGFloat, CGFloat, CGFloat) = (0, 0, 0, 0)
    UIColor(cgColor: color).getRed(&red, green: &green, blue: &blue, alpha: &alpha)
    let share = alpha * opacity
    let mix = { (value: CGFloat) in value * share + ground * (1 - share) }
    return CGColor(srgbRed: mix(red), green: mix(green), blue: mix(blue), alpha: 1)
  }
}

extension UIColor {
  convenience init(snColor color: SnColor) {
    self.init(
      cgColor: color.cgColor ?? CGColor(srgbRed: 0, green: 0, blue: 0, alpha: 0))
  }
}
