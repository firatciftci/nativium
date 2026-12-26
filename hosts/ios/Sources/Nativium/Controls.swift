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
  var isArea: Bool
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

    self.isArea = isArea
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
    if !isArea { style.lineBreakMode = .byClipping }
    return style
  }

  var attributes: Dictionary<NSAttributedString.Key, Any> {
    styled(font, color, kern)
  }

  var placeholderAttributes: Dictionary<NSAttributedString.Key, Any> {
    styled(placeholderFont, placeholderColor, placeholderKern)
  }

  private func styled(
    _ font: UIFont, _ color: UIColor, _ kern: CGFloat
  ) -> Dictionary<NSAttributedString.Key, Any> {
    var attributes: Dictionary<NSAttributedString.Key, Any> = [
      .font: font, .foregroundColor: color, .paragraphStyle: paragraph,
    ]
    if kern != 0 { attributes[.kern] = kern }
    if !language.isEmpty { attributes[NSAttributedString.Key(kCTLanguageAttributeName as String)] = language }
    return attributes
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
  fileprivate var boxFrame: CGRect {
    superview.map { UIAccessibility.convertToScreenCoordinates($0.bounds, in: $0) } ?? .zero
  }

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
    clipsToBounds = true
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

  override var accessibilityFrame: CGRect {
    get { boxFrame }
    set {}
  }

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
    clipsToBounds = false
    owner?.textControlDidBeginEditing(self)
  }

  func textFieldDidEndEditing(_ textField: UITextField) {
    clipsToBounds = true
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

  override var accessibilityFrame: CGRect {
    get { boxFrame }
    set {}
  }

  override var accessibilityTraits: UIAccessibilityTraits {
    get {
      isUsable
        ? super.accessibilityTraits
        : super.accessibilityTraits.subtracting(.staticText).union([.notEnabled, traitTextEntry])
    }
    set { super.accessibilityTraits = newValue }
  }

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
  var size: CGSize
  var scale: CGFloat
  var isRadio: Bool
  var isChecked: Bool
  var isMixed: Bool
  var isDisabled: Bool
  var isDark: Bool
  var hasDarkMark: Bool
  var accent: CGColor
}

final class ToggleLayer: CALayer {
  private let box = CALayer()
  private let mark = CAShapeLayer()

  var look: ToggleLook? {
    didSet {
      if look != oldValue { update() }
    }
  }

  override init() {
    super.init()
    mark.lineCap = .round
    mark.lineJoin = .round
    addSublayer(box)
    addSublayer(mark)
  }

  override init(layer: Any) {
    super.init(layer: layer)
  }

  @available(*, unavailable)
  required init?(coder: NSCoder) {
    fatalError("init(coder:) is not supported")
  }

  private func update() {
    guard let look else { return }
    let side = min(look.size.width, look.size.height)
    let ground: CGFloat = look.isDark ? 0 : 1
    let strength = look.isDisabled ? 0.5 : 1
    let isOn = look.isChecked || look.isMixed
    let border = systemColor(.secondaryLabel, isDark: look.isDark)
    CATransaction.begin()
    CATransaction.setDisableActions(true)
    box.frame = CGRect(
      x: (look.size.width - side) / 2, y: (look.size.height - side) / 2, width: side, height: side)
    box.contentsScale = look.scale
    box.cornerCurve = look.isRadio ? .circular : .continuous
    box.cornerRadius = look.isRadio ? side / 2 : side * 5.5 / 16
    box.backgroundColor = isOn ? blend(look.accent, over: ground, by: strength) : CGColor(gray: ground, alpha: 1)
    box.borderWidth = isOn ? 0 : 1.5
    box.borderColor = border.copy(alpha: border.alpha * strength)
    mark.frame = box.frame
    mark.contentsScale = look.scale
    mark.path = isOn ? path(look, side: side) : nil
    mark.lineWidth = side * 0.11055
    let color = CGColor(gray: look.hasDarkMark ? 0 : 1, alpha: strength)
    let isStroked = !look.isMixed && !look.isRadio
    mark.fillColor = isStroked ? nil : color
    mark.strokeColor = isStroked ? color : nil
    CATransaction.commit()
  }

  private func path(_ look: ToggleLook, side: CGFloat) -> CGPath {
    let box = CGRect(x: 0, y: 0, width: side, height: side)
    if look.isMixed {
      let dash = box.insetBy(dx: side * 0.296875, dy: side * 0.421875)
      return CGPath(
        roundedRect: dash, cornerWidth: dash.height / 2, cornerHeight: dash.height / 2, transform: nil)
    }
    if look.isRadio { return CGPath(ellipseIn: box.insetBy(dx: side * 0.35, dy: side * 0.35), transform: nil) }
    let check = CGMutablePath()
    check.addLines(
      between: [CGPoint(x: 0.265, y: 0.5405), CGPoint(x: 0.439, y: 0.746), CGPoint(x: 0.735, y: 0.2998)],
      transform: CGAffineTransform(scaleX: side, y: side))
    return check
  }
}

private func systemColor(_ color: UIColor, isDark: Bool) -> CGColor {
  color.resolvedColor(with: UITraitCollection(userInterfaceStyle: isDark ? .dark : .light)).cgColor
}

private func blend(_ color: CGColor, over ground: CGFloat, by opacity: CGFloat) -> CGColor {
  var (red, green, blue, alpha): (CGFloat, CGFloat, CGFloat, CGFloat) = (0, 0, 0, 0)
  UIColor(cgColor: color).getRed(&red, green: &green, blue: &blue, alpha: &alpha)
  let share = alpha * opacity
  let mix = { (value: CGFloat) in value * share + ground * (1 - share) }
  return CGColor(srgbRed: mix(red), green: mix(green), blue: mix(blue), alpha: 1)
}

struct ControlGlyph {
  var path: CGPath
  var width: CGFloat
  var color: CGColor

  @MainActor
  init?(_ node: Node, size: CGSize) {
    let em = node.textStyle.size
    let inset = node.contentInset
    let drawn = CGMutablePath()
    switch node.control {
    case 5, 6:
      let scale = em * 0.55 / 14.4618
      let x = node.rtl ? inset.left : size.width - inset.right - em * 0.55
      let at = CGAffineTransform(translationX: x, y: size.height / 2 - 10.08615 * scale).scaledBy(x: scale, y: scale)
      for (end, tip) in [(6.72, 1.19), (13.44, 18.97)] {
        drawn.addLines(
          between: [CGPoint(x: 1.32, y: end), CGPoint(x: 7.05, y: tip), CGPoint(x: 12.78, y: end)], transform: at)
      }
      width = 2.645 * scale
      color = systemColor(node.disabled ? .tertiaryLabel : .label, isDark: node.isDark)
    case 9:
      let scale = em / 73
      let x = node.rtl ? size.width - inset.right + em * 0.36 : inset.left - em * 1.36
      let at = CGAffineTransform(translationX: x, y: (inset.top + size.height - inset.bottom - em) / 2)
        .scaledBy(x: scale, y: scale)
      drawn.addEllipse(in: CGRect(x: 3.6377, y: 3.6377, width: 52.0997, height: 52.0997), transform: at)
      drawn.addLines(between: [CGPoint(x: 49, y: 49.6), CGPoint(x: 67.4, y: 68)], transform: at)
      width = 8 * scale
      let shade: CGFloat = node.isDark ? 1 : 76 / 255
      color = CGColor(srgbRed: shade, green: shade, blue: shade, alpha: node.disabled ? 0.5 : 1)
    default: return nil
    }
    path = drawn
  }
}

@MainActor
enum ColorRing {
  private static let width: CGFloat = 3
  private static let stops: Array<Array<CGFloat>> = [
    [1, 0, 0, 1], [0.98, 0, 1, 1], [0, 0.64, 1, 1], [0.26, 1, 0, 1], [1, 0.96, 0, 1], [1, 0, 0, 1],
  ]

  static func make() -> CAGradientLayer {
    let ring = CAGradientLayer()
    ring.type = .conic
    ring.startPoint = CGPoint(x: 0.5, y: 0.5)
    ring.endPoint = CGPoint(x: 1, y: 0.5)
    if let space = CGColorSpace(name: CGColorSpace.displayP3) {
      ring.colors = stops.compactMap { CGColor(colorSpace: space, components: $0) }
    }
    let mask = CAShapeLayer()
    mask.fillColor = nil
    mask.strokeColor = CGColor(gray: 0, alpha: 1)
    mask.lineWidth = width
    mask.masksToBounds = true
    ring.mask = mask
    return ring
  }

  static func fit(_ ring: CAGradientLayer, to size: CGSize) {
    let side = max(size.width, size.height)
    let origin = CGPoint(x: (size.width - side) / 2, y: (size.height - side) / 2)
    ring.frame = CGRect(origin: origin, size: CGSize(width: side, height: side))
    guard let mask = ring.mask as? CAShapeLayer else { return }
    mask.frame = CGRect(origin: CGPoint(x: -origin.x, y: -origin.y), size: size)
    mask.contentsScale = ring.contentsScale
    let turned = CGRect(
      x: (size.width - size.height) / 2, y: (size.height - size.width) / 2, width: size.height, height: size.width)
    mask.path = CGPath(ellipseIn: turned.insetBy(dx: width / 2, dy: width / 2), transform: nil)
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
    let ground: CGFloat = look.isDark ? 0 : 1
    let fill = look.isOn ? look.accent.cgColor ?? systemColor(.systemGreen, isDark: look.isDark)
      : systemColor(.tertiaryLabel, isDark: look.isDark)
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
}

extension UIColor {
  convenience init(snColor color: SnColor) {
    self.init(
      cgColor: color.cgColor ?? CGColor(srgbRed: 0, green: 0, blue: 0, alpha: 0))
  }
}
