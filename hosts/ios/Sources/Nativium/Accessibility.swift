import NativiumCore
import NativiumEngine
import UIKit

private enum Kind: UInt8 {
  case none = 0
  case text
  case button
  case link
  case heading
  case image
  case checkbox
  case radio
  case toggle
  case textField
  case searchField
  case adjustable
  case progress
  case popupButton
  case tab
  case option
  case menuItem
  case embedded

  var name: String {
    switch self {
    case .none: "none"
    case .text: "text"
    case .button: "button"
    case .link: "link"
    case .heading: "heading"
    case .image: "image"
    case .checkbox: "checkbox"
    case .radio: "radio"
    case .toggle: "switch"
    case .textField: "textField"
    case .searchField: "searchField"
    case .adjustable: "adjustable"
    case .progress: "progress"
    case .popupButton: "popupButton"
    case .tab: "tab"
    case .option: "option"
    case .menuItem: "menuItem"
    case .embedded: "embedded"
    }
  }
}

private let flagDisabled: UInt32 = 1
private let flagModal: UInt32 = 1 << 4
private let flagSurface: UInt32 = 1 << 8
private let flagAriaRole: UInt32 = 1 << 9
private let flagInline: UInt32 = 1 << 11
private let flagStitchBreak: UInt32 = 1 << 12
private let flagListItem: UInt32 = 1 << 13
private let flagEditable: UInt32 = 1 << 14
private let gaugeShift: UInt32 = 16
private let gaugeLevels = ["optimal value", "suboptimal value", "critical value"]
private let pseudoBit: UInt32 = 0x4000_0000
private let actionFocus: UInt32 = 1 << 1
private let actionScrollDown: UInt32 = 1 << 11
private let actionScrollUp: UInt32 = 1 << 14
private let actionShowContextMenu: UInt32 = 1 << 21
private let relevantAdditions: UInt8 = 1
private let relevantRemovals: UInt8 = 2
private let relevantText: UInt8 = 4
private let relevantAll: UInt8 = 8
private let listRoles: Set<String> = ["list", "listbox", "menu", "menubar", "tree", "tablist", "radiogroup"]
private let landmarkRoles: Set<String> = [
  "banner", "navigation", "main", "complementary", "contentinfo", "region", "form", "search",
]
private let roleDescriptions: Dictionary<String, String> = [
  "banner": "banner", "navigation": "navigation", "main": "main", "region": "region", "article": "article",
  "complementary": "complementary", "form": "form", "search": "search", "note": "note",
  "contentinfo": "content information", "tabpanel": "tab panel", "dialog": "web dialog", "alert": "alert",
  "status": "application status", "log": "log", "timer": "timer", "tooltip": "tooltip",
  "sectionheader": "section header", "sectionfooter": "section footer", "application": "web application",
  "document": "document", "alertdialog": "web alert dialog", "marquee": "marquee",
]
private let cellRoles: Set<String> = ["cell", "gridcell", "columnheader", "rowheader"]
private let headingNamedRoles: Set<String> = ["dialog", "alertdialog", "article"]
private let liveRoles: Set<String> = ["alert", "status", "log", "marquee", "timer"]
private let docRoles: Dictionary<String, String> = [
  "doc-abstract": "group", "doc-colophon": "group", "doc-credit": "group", "doc-dedication": "group",
  "doc-epigraph": "group", "doc-example": "group", "doc-pullquote": "group", "doc-qna": "group",
  "doc-acknowledgments": "region", "doc-afterword": "region", "doc-appendix": "region", "doc-bibliography": "region",
  "doc-chapter": "region", "doc-conclusion": "region", "doc-credits": "region", "doc-endnotes": "region",
  "doc-epilogue": "region", "doc-errata": "region", "doc-foreword": "region", "doc-glossary": "region",
  "doc-introduction": "region", "doc-part": "region", "doc-preface": "region", "doc-prologue": "region",
  "doc-index": "navigation", "doc-pagelist": "navigation", "doc-toc": "navigation",
  "doc-notice": "note", "doc-tip": "note", "doc-biblioentry": "listitem", "doc-endnote": "listitem",
  "doc-pagebreak": "separator", "doc-backlink": "link", "doc-biblioref": "link", "doc-glossref": "link",
  "doc-noteref": "link", "doc-cover": "img", "doc-subtitle": "heading",
]
private let tableRoles: Set<String> = ["table", "grid", "treegrid"]
private let namedGroupRoles: Set<String> = [
  "Abbr", "group", "toolbar", "table", "grid", "treegrid", "figure", "generic", "SvgRoot",
]
private let webCore = Bundle(identifier: "com.apple.WebCore")

private func webKitString(_ key: String) -> String {
  webCore?.localizedString(forKey: key, value: key, table: nil) ?? key
}
let traitTextEntry = UIAccessibilityTraits(rawValue: 1 << 18)
private let traitRadio = UIAccessibilityTraits(rawValue: 1 << 20)
private let traitPopUp = UIAccessibilityTraits(rawValue: 1 << 40)
private let traitMenuItem = UIAccessibilityTraits(rawValue: 1 << 52)
private let traitTextArea = UIAccessibilityTraits(rawValue: 1 << 47)
private let nameFromContents: UInt8 = 4
private let nameFromPlaceholder: UInt8 = 6
private let noFile = "No file chosen"
private let pickerRoles: Set<String> = ["Date", "DateTime", "InputTime"]

private func colorName(_ value: String) -> String? {
  guard value.count == 7, value.hasPrefix("#"), let rgb = UInt32(value.dropFirst(), radix: 16) else { return nil }
  let channel = { (shift: UInt32) in CGFloat(rgb >> shift & 0xFF) / 255 }
  return UIColor(red: channel(16), green: channel(8), blue: channel(0), alpha: 1).accessibilityName
}

private func pickerValue(_ value: String, role: String) -> String {
  let week = value.split(separator: "-W")
  if role == "DateTime", week.count == 2, let year = Int32(week[0]), let number = Int32(week[1]) {
    return String(format: webKitString("Week %1$d, %2$d"), number, year)
  }
  let parse = DateFormatter()
  parse.locale = Locale(identifier: "en_US_POSIX")
  parse.timeZone = TimeZone(identifier: "UTC")
  let show = DateFormatter()
  show.timeZone = parse.timeZone
  switch role {
  case "Date":
    parse.dateFormat = "yyyy-MM-dd"
    show.dateStyle = .medium
  case "InputTime":
    parse.dateFormat = value.count > 5 ? "HH:mm:ss" : "HH:mm"
    show.timeStyle = .short
  case _ where value.count == 7:
    parse.dateFormat = "yyyy-MM"
    show.setLocalizedDateFormatFromTemplate("MMMMyyyy")
  default:
    parse.dateFormat = value.count > 16 ? "yyyy-MM-dd'T'HH:mm:ss" : "yyyy-MM-dd'T'HH:mm"
    show.dateStyle = .medium
    show.timeStyle = .short
  }
  return parse.date(from: value).map(show.string) ?? value
}
private let showMenuName = Bundle(for: UIView.self).localizedString(forKey: "Show Menu", value: "Show Menu", table: nil)

struct AXCustomAction: Equatable {
  var id: UInt32
  var name: String
}

struct AXItem: Equatable {
  var role: UInt8 = 0
  var toggled: UInt8 = 0
  var expanded: UInt8 = 0
  var selected: UInt8 = 0
  var actions: UInt32 = 0
  var flags: UInt32 = 0
  var bounds: CGRect?
  var children: Array<UInt32> = []
  var label = ""
  var raw = ""
  var description = ""
  var value = ""
  var numeric: Double?
  var live: UInt8 = 0
  var translate = CGPoint.zero
  var scroll: Array<CGFloat>?
  var kind: UInt8 = 0
  var relevant: UInt8 = 0
  var source: UInt8 = 0
  var roleDescription = ""
  var block: UInt32 = 0
  var rowSpan = 1
  var columnSpan = 1
  var level: UInt32 = 0
  var hasPopup: UInt8 = 0
  var customActions: Array<AXCustomAction> = []

  func changes(from previous: AXItem) -> UInt8 {
    let before = Set(previous.children)
    let after = Set(children)
    var kinds: UInt8 = 0
    if !after.subtracting(before).isEmpty { kinds |= relevantAdditions }
    if !before.subtracting(after).isEmpty { kinds |= relevantRemovals }
    if kinds == 0 || label != previous.label || value != previous.value || description != previous.description {
      kinds |= relevantText
    }
    return kinds
  }

  func sameContent(as other: AXItem) -> Bool {
    var mine = self
    mine.bounds = other.bounds
    mine.translate = other.translate
    mine.scroll = other.scroll
    mine.actions = other.actions
    return mine == other
  }
}

private struct Reader {
  let bytes: UnsafeRawBufferPointer
  var at = 0

  mutating func u8() -> UInt8 {
    defer { at += 1 }
    return bytes[at]
  }

  mutating func u32() -> UInt32 {
    defer { at += 4 }
    return UInt32(littleEndian: bytes.loadUnaligned(fromByteOffset: at, as: UInt32.self))
  }

  mutating func f32() -> CGFloat {
    CGFloat(Float(bitPattern: u32()))
  }

  mutating func f64() -> Double {
    defer { at += 8 }
    return Double(bitPattern: UInt64(littleEndian: bytes.loadUnaligned(fromByteOffset: at, as: UInt64.self)))
  }

  mutating func text() -> String {
    let count = Int(u32())
    defer { at += count }
    return String(decoding: UnsafeRawBufferPointer(rebasing: bytes[at..<at + count]), as: UTF8.self)
  }

  mutating func item() -> (UInt32, AXItem) {
    let id = u32()
    var item = AXItem()
    item.role = u8()
    item.toggled = u8()
    item.expanded = u8()
    item.selected = u8()
    item.actions = u32()
    item.flags = u32()
    let rect = [f32(), f32(), f32(), f32()]
    if !rect[0].isNaN { item.bounds = CGRect(x: rect[0], y: rect[1], width: rect[2], height: rect[3]) }
    item.children = (0..<u32()).map { _ in u32() }
    while true {
      switch u8() {
      case 0:
        if item.kind == Kind.text.rawValue {
          if item.label.isEmpty {
            item.label = item.value
            item.value = ""
          }
          item.raw = item.label
          item.label = item.label.trimmingCharacters(in: .whitespacesAndNewlines)
        }
        return (id, item)
      case 1: item.label = text()
      case 2: item.description = text()
      case 3: item.value = text()
      case 4, 5: _ = text()
      case 6: item.numeric = f64()
      case 7, 8, 9: _ = f64()
      case 10: item.level = u32()
      case 11, 12: _ = u32()
      case 13: item.live = u8()
      case 15: item.hasPopup = u8()
      case 14, 16, 17: _ = u8()
      case 18: at += 4 * Int(u32())
      case 19:
        let coefficients = (0..<6).map { _ in f32() }
        item.translate = CGPoint(x: coefficients[4], y: coefficients[5])
      case 20: item.scroll = (0..<4).map { _ in f32() }
      case 21: item.kind = u8()
      case 22: item.relevant = u8()
      case 23: _ = u8()
      case 25: item.source = u8()
      case 26: item.roleDescription = text()
      case 27: item.block = u32()
      case 28:
        item.rowSpan = Int(u32())
        item.columnSpan = Int(u32())
      case 24:
        item.customActions = (0..<u32()).map { _ in
          let target = u32()
          return AXCustomAction(id: target, name: text())
        }
      default: return (id, item)
      }
    }
  }
}

@MainActor
final class AXElement: UIAccessibilityElement {
  let id: UInt32
  fileprivate unowned let model: Accessibility

  fileprivate init(id: UInt32, model: Accessibility, container: Any) {
    self.id = id
    self.model = model
    super.init(accessibilityContainer: container)
  }

  private var item: AXItem { model.items[id] ?? AXItem() }
  private var kind: Kind { Kind(rawValue: item.kind) ?? .none }
  private var isSeparator: Bool { kind == .none && model.roleName(item.role) == "separator" }

  override var isAccessibilityElement: Bool {
    get { true }
    set {}
  }

  override var accessibilityLabel: String? {
    get {
      let item = item
      if let text = model.stitched[id] { return text }
      if isSeparator && item.label.isEmpty { return webKitString("separator") }
      if kind == .none, let text = model.listItemText(item) ?? model.labelText(item) { return text }
      if kind == .none, model.roleName(item.role) == "ListMarker" { return markerText(item.label) }
      if kind == .menuItem, let text = model.ownText(item) { return text }
      return item.label
    }
    set {}
  }

  override var accessibilityHint: String? {
    get { item.description.isEmpty ? nil : item.description }
    set {}
  }

  override var accessibilityValue: String? {
    get {
      let item = item
      switch kind {
      case .checkbox, .toggle, .radio:
        return ["0", "0", "1", "2"][Int(min(item.toggled, 3))]
      case .heading:
        return String(item.level)
      case .adjustable, .progress:
        if !item.value.isEmpty { return item.value }
        guard let number = item.numeric else { return kind == .progress ? "0" : nil }
        let text = number.rounded() == number ? String(Int(number)) : String(number)
        let level = Int(item.flags >> gaugeShift & 3)
        return level == 0 ? text : "\(text), \(webKitString(gaugeLevels[level - 1]))"
      case .none where model.isPopupList(item):
        return model.firstSelected(item)
      case .button where model.roleName(item.role) == "ColorWell":
        return colorName(item.value) ?? item.value
      case .button where item.value == noFile:
        return webKitString("no file selected")
      case .textField where pickerRoles.contains(model.roleName(item.role)):
        return item.value.isEmpty ? nil : pickerValue(item.value, role: model.roleName(item.role))
      case .link where model.headingLevel(id) != nil:
        return model.headingLevel(id).map { String($0) }
      case .none where isSeparator || model.roleName(item.role) == "scrollbar":
        guard let number = item.numeric else { return nil }
        return number.rounded() == number ? String(Int(number)) : String(number)
      default:
        if item.toggled != 0, kind == .button { return ["0", "0", "1", "2"][Int(min(item.toggled, 3))] }
        return item.value.isEmpty ? nil : item.value
      }
    }
    set {}
  }

  override var accessibilityExpandedStatus: UIAccessibility.ExpandedStatus {
    get { [.unsupported, .collapsed, .expanded][Int(min(item.expanded, 2))] }
    set {}
  }

  override var accessibilityTraits: UIAccessibilityTraits {
    get {
      let item = item
      let isMenuItem = model.roleName(item.role).hasPrefix("menuitem")
      var traits: UIAccessibilityTraits =
        switch kind {
        case .text: .staticText
        case .button: item.hasPopup != 0 || model.roleName(item.role) == "ColorWell" ? traitPopUp : .button
        case .popupButton: item.flags & flagAriaRole != 0 ? [] : traitPopUp
        case .menuItem: [.button, traitMenuItem]
        case .option: []
        case .tab: .button
        case .link: .link
        case .heading: .header
        case .image: model.linkedImages.contains(id) ? [.link, .image] : .image
        case .checkbox, .toggle: isMenuItem ? [.toggleButton, traitMenuItem] : [.button, .toggleButton]
        case .radio: isMenuItem ? [.toggleButton, traitMenuItem] : [.toggleButton, traitRadio]
        case .textField: pickerRoles.contains(model.roleName(item.role)) ? traitPopUp : [traitTextEntry, traitTextArea]
        case .searchField: [.searchField, traitTextEntry]
        case .adjustable: .adjustable
        case .progress: []
        case .none:
          model.stitched[id] != nil ? .staticText : isSeparator && item.flags & flagAriaRole == 0 ? .notEnabled : model.isPopupList(item) ? traitPopUp : []
        case .embedded: []
        }
      if kind == .button, item.toggled != 0 { traits.insert(.toggleButton) }
      if item.flags & flagEditable != 0 { traits = [traitTextEntry, traitTextArea] }
      if model.editedLinks.contains(id) { traits.insert(.link) }
      if kind != .heading, model.headingLevel(id) != nil { traits.insert(.header) }
      if item.selected == 2 || (accessibilityContainer as? AXList)?.accessibilityTraits.contains(.selected) == true {
        traits.insert(.selected)
      }
      if item.flags & flagDisabled != 0 { traits.insert(.notEnabled) }
      return traits
    }
    set {}
  }

  override var accessibilityFrame: CGRect {
    get { model.screenFrame(id) }
    set {}
  }

  override var accessibilityCustomActions: Array<UIAccessibilityCustomAction>? {
    get { model.customActions(model.actionOwners[id] ?? id) }
    set {}
  }

  override func accessibilityActivate() -> Bool {
    model.perform(id, "click")
  }

  override func accessibilityIncrement() {
    _ = model.perform(id, "increment")
  }

  override func accessibilityDecrement() {
    _ = model.perform(id, "decrement")
  }

  override func accessibilityScroll(_ direction: UIAccessibilityScrollDirection) -> Bool {
    model.scroll(from: id, direction)
  }

  override func accessibilityPerformEscape() -> Bool {
    model.perform(id, "escape")
  }

  override func accessibilityElementDidBecomeFocused() {
    model.reveal(id)
  }
}

@MainActor
final class AXValueText: UIAccessibilityElement {
  let id: UInt32
  fileprivate unowned let model: Accessibility

  fileprivate init(id: UInt32, model: Accessibility, container: Any) {
    self.id = id
    self.model = model
    super.init(accessibilityContainer: container)
  }

  override var isAccessibilityElement: Bool {
    get { true }
    set {}
  }

  override var accessibilityLabel: String? {
    get { model.items[id].map { pickerValue($0.value, role: model.roleName($0.role)) } }
    set {}
  }

  override var accessibilityTraits: UIAccessibilityTraits {
    get { .staticText }
    set {}
  }

  override var accessibilityFrame: CGRect {
    get { model.screenFrame(id) }
    set {}
  }
}

@MainActor
final class AXList: UIAccessibilityElement {
  let id: UInt32
  fileprivate unowned let model: Accessibility
  fileprivate var elements: Array<Any> = []

  fileprivate init(id: UInt32, model: Accessibility, container: Any) {
    self.id = id
    self.model = model
    super.init(accessibilityContainer: container)
  }

  override var isAccessibilityElement: Bool {
    get { false }
    set {}
  }

  override var accessibilityElements: Array<Any>? {
    get { elements }
    set {}
  }

  override var accessibilityContainerType: UIAccessibilityContainerType {
    get { model.items[id].flatMap(model.containerType) ?? .none }
    set {}
  }

  override var accessibilityLabel: String? {
    get { model.containerLabel(id) }
    set {}
  }

  override var accessibilityTraits: UIAccessibilityTraits {
    get {
      guard let item = model.items[id] else { return [] }
      if model.roleName(item.role) == "tablist" { return .tabBar }
      return item.selected == 2 ? .selected : []
    }
    set {}
  }

  override var accessibilityFrame: CGRect {
    get { model.screenFrame(id) }
    set {}
  }
}

extension AXList: UIAccessibilityContainerDataTable, UIAccessibilityContainerDataTableCell {
  func accessibilityDataTableCellElement(forRow row: Int, column: Int) -> (any UIAccessibilityContainerDataTableCell)? {
    model.tableCell(table: id, row: row, column: column, in: self)
  }

  func accessibilityRowCount() -> Int { model.tableGrid(id)?.rows ?? 0 }

  func accessibilityColumnCount() -> Int { model.tableGrid(id)?.columns ?? 0 }

  func accessibilityHeaderElements(forRow row: Int) -> Array<any UIAccessibilityContainerDataTableCell>? {
    model.tableHeaders(table: id, in: self) { $0.role == "rowheader" && $0.rows.contains(row) }
  }

  func accessibilityHeaderElements(forColumn column: Int) -> Array<any UIAccessibilityContainerDataTableCell>? {
    model.tableHeaders(table: id, in: self) { $0.role == "columnheader" && $0.columns.contains(column) }
  }

  func accessibilityRowRange() -> NSRange { model.cellRange(id, rows: true) }

  func accessibilityColumnRange() -> NSRange { model.cellRange(id, rows: false) }
}

extension AXElement: UIAccessibilityContainerDataTableCell {
  func accessibilityRowRange() -> NSRange { model.cellRange(id, rows: true) }

  func accessibilityColumnRange() -> NSRange { model.cellRange(id, rows: false) }
}

struct AXTableCell {
  var id: UInt32
  var role: String
  var rows: Range<Int>
  var columns: Range<Int>
}

struct AXTableGrid {
  var rows = 0
  var columns = 0
  var cells: Array<AXTableCell> = []
}

@MainActor
final class Accessibility {
  private let commit: () -> Void
  private let engine: () -> SNEngine?
  private let later: (@escaping @Sendable (OpaquePointer) -> Void) -> Void
  private let find: (UInt32, String, Bool) -> UInt32
  private let control: (UInt32) -> (any TextControl)?
  private let keep: (Set<UInt32>) -> Void
  private let embedded: (UInt32) -> UIView?
  private let container: (UInt32) -> UIView?
  private var embeddedIDs: Dictionary<ObjectIdentifier, UInt32> = [:]
  fileprivate var items: Dictionary<UInt32, AXItem> = [:]
  private var parents: Dictionary<UInt32, UInt32> = [:]
  private var elements: Dictionary<UInt32, AXElement> = [:]
  private var valueTexts: Dictionary<UInt32, AXValueText> = [:]
  private var listContainers: Dictionary<UInt32, AXList> = [:]
  fileprivate var linkedImages: Set<UInt32> = []
  fileprivate var editedLinks: Set<UInt32> = []
  fileprivate var stitched: Dictionary<UInt32, String> = [:]
  private var members: Dictionary<UInt32, Array<UInt32>> = [:]
  private var run: (leader: UInt32?, block: UInt32, breaker: UInt32, parts: Array<String>, ids: Array<UInt32>)?
  private var pendingMarker: String?
  private var parentOf: Dictionary<ObjectIdentifier, AnyObject> = [:]
  fileprivate var actionOwners: Dictionary<UInt32, UInt32> = [:]
  fileprivate lazy var roleNames: Array<String> = (0...255).map { String(sn_core_a11y_role_name(UInt8($0))) }
  private var lists: Dictionary<UInt32, Array<Any>> = [:]
  private var root: UInt32 = 0
  private var focus: UInt32 = 0
  private var surfaces: Set<UInt32> = []
  private(set) var isActive = false
  private var refreshes = 0
  private var pending: Array<Data> = []
  private var refreshSeconds = 0.0
  var isForced = false
  private var voiceOver: (any NSObjectProtocol)?

  init(
    commit: @escaping () -> Void, engine: @escaping () -> SNEngine?,
    later: @escaping (@escaping @Sendable (OpaquePointer) -> Void) -> Void,
    find: @escaping (UInt32, String, Bool) -> UInt32,
    control: @escaping (UInt32) -> (any TextControl)?, keep: @escaping (Set<UInt32>) -> Void,
    embedded: @escaping (UInt32) -> UIView?, container: @escaping (UInt32) -> UIView?
  ) {
    self.commit = commit
    self.engine = engine
    self.later = later
    self.find = find
    self.control = control
    self.keep = keep
    self.embedded = embedded
    self.container = container
    voiceOver = NotificationCenter.default.addObserver(
      forName: UIAccessibility.voiceOverStatusDidChangeNotification, object: nil, queue: .main
    ) { [weak self] _ in
      MainActor.assumeIsolated {
        guard let self, !UIAccessibility.isVoiceOverRunning, !self.isForced else { return }
        self.deactivate()
      }
    }
  }

  isolated deinit {
    if let voiceOver { NotificationCenter.default.removeObserver(voiceOver) }
  }

  private func activate() {
    guard !isActive else { return }
    isActive = true
    items = [:]
    parents = [:]
    lists = [:]
    linkedImages = []
    editedLinks = []
    pending = []
    later { core in sn_core_set_reader(core, true) }
    commit()
  }

  private func keepControls() {
    let kinds: Set<UInt8> = [Kind.textField.rawValue, Kind.searchField.rawValue, Kind.adjustable.rawValue]
    keep(Set(items.filter { kinds.contains($0.value.kind) }.keys))
  }

  func deactivate() {
    isActive = false
    later { core in sn_core_set_reader(core, false) }
    pending = []
    keep([])
    items = [:]
    parents = [:]
    elements = [:]
    valueTexts = [:]
    stitched = [:]
    members = [:]
    listContainers = [:]
    parentOf = [:]
    lists = [:]
    linkedImages = []
    editedLinks = []
    surfaces = []
  }

  func reset() {
    guard isActive else { return }
    deactivate()
    activate()
  }

  var stats: Dictionary<String, NSNumber> {
    [
      "readerActive": NSNumber(value: isActive),
      "readerRefreshes": NSNumber(value: refreshes),
      "readerMilliseconds": NSNumber(value: refreshSeconds * 1000),
    ]
  }

  func take(_ commit: OpaquePointer) {
    let bytes = sn_commit_a11y(commit)
    guard isActive, let base = bytes.ptr, bytes.len > 0 else { return }
    pending.append(Data(bytes: base, count: bytes.len))
  }

  private func catchUp() {
    if !pending.isEmpty { refresh() }
  }

  func refresh() {
    guard isActive, !pending.isEmpty else { return }
    let updates = pending
    pending = []
    let start = CACurrentMediaTime()
    defer {
      refreshes += 1
      refreshSeconds += CACurrentMediaTime() - start
    }
    let previousFocus = focus
    let previousSurfaces = surfaces
    var changed = (structure: false, announcements: Array<(String, Bool)>())
    var isFull = false
    for update in updates {
      let next = update.withUnsafeBytes { raw in
        apply(SnBytes(ptr: raw.baseAddress?.assumingMemoryBound(to: UInt8.self), len: raw.count))
      }
      isFull = isFull || next.isFull
      changed.structure = changed.structure || next.structure
      changed.announcements += next.announcements
    }
    guard isFull || changed.structure || focus != previousFocus else { return }
    keepControls()
    lists = [:]
    linkedImages = []
    editedLinks = []
    if isFull {
      UIAccessibility.post(notification: .layoutChanged, argument: nil)
      return
    }
    let opened = surfaces.subtracting(previousSurfaces)
    if let surface = opened.first, let first = list(surface).first {
      UIAccessibility.post(notification: .screenChanged, argument: first)
      return
    }
    if focus != previousFocus, focus != root, let target = target(focus) {
      UIAccessibility.post(notification: .layoutChanged, argument: target)
    } else if !previousSurfaces.subtracting(surfaces).isEmpty {
      UIAccessibility.post(notification: .screenChanged, argument: nil)
    } else if changed.structure {
      UIAccessibility.post(notification: .layoutChanged, argument: nil)
    }
    for (text, isAssertive) in changed.announcements {
      let message = NSAttributedString(
        string: text, attributes: [.accessibilitySpeechQueueAnnouncement: !isAssertive])
      UIAccessibility.post(notification: .announcement, argument: message)
    }
  }

  private func apply(_ bytes: SnBytes) -> (
    structure: Bool, announcements: Array<(String, Bool)>, isFull: Bool
  ) {
    guard let base = bytes.ptr, bytes.len >= 24 else { return (false, [], false) }
    var reader = Reader(bytes: UnsafeRawBufferPointer(start: base, count: bytes.len))
    _ = reader.u32()
    let isFull = reader.u32() != 0
    root = reader.u32()
    focus = reader.u32()
    let count = reader.u32()
    let removed = (0..<reader.u32()).map { _ in reader.u32() }
    if isFull {
      items = [:]
      parents = [:]
    }
    var structure = isFull || !removed.isEmpty
    var live: Array<(UInt32, UInt8)> = []
    for id in removed {
      items[id] = nil
      elements[id] = nil
      valueTexts[id] = nil
      stitched[id] = nil
      listContainers[id] = nil
    }
    for _ in 0..<count {
      let (id, item) = reader.item()
      let previous = items[id]
      if previous == nil || !(previous?.sameContent(as: item) ?? false) {
        structure = true
        if let previous { live.append((id, item.changes(from: previous))) }
      }
      items[id] = item
      for child in item.children { parents[child] = id }
    }
    syncTitle()
    surfaces = Set(items.compactMap { $0.value.flags & flagSurface != 0 ? $0.key : nil })
    return (structure, announcements(live), isFull)
  }

  private func syncTitle() {
    guard let view = container(noNode) else { return }
    let title = items[root].flatMap { $0.label.isEmpty ? nil : $0.label }
    var responder: UIResponder? = view
    while let current = responder, !(current is UIViewController) { responder = current.next }
    guard let controller = responder as? UIViewController, controller.title != title else { return }
    controller.title = title
  }

  private func announcements(_ changes: Array<(UInt32, UInt8)>) -> Array<(String, Bool)> {
    var out: Array<(String, Bool)> = []
    var regions: Set<UInt32> = []
    for (id, kinds) in changes {
      var current: UInt32? = id
      while let node = current, let item = items[node] {
        if item.live != 0 {
          let relevant = item.relevant == 0 ? relevantAdditions | relevantText : item.relevant
          if relevant & (kinds | relevantAll) != 0, regions.insert(node).inserted {
            out.append((text(node), item.live == 2))
          }
          break
        }
        current = parents[node]
      }
    }
    return out.filter { !$0.0.isEmpty }
  }

  private func text(_ id: UInt32) -> String {
    guard let item = items[id] else { return "" }
    if item.kind != 0 { return item.label }
    return item.children.map(text).filter { !$0.isEmpty }.joined(separator: " ")
  }

  func list(_ surface: UInt32) -> Array<Any> {
    activate()
    catchUp()
    if let cached = lists[surface], cached.allSatisfy({ entry in
      if let field = entry as? any TextControl { return control(field.nodeID) === field }
      if let view = entry as? UIView, let id = embeddedIDs[ObjectIdentifier(view)] { return embedded(id) === view }
      return true
    }) {
      return cached
    }
    guard let view = container(surface) else { return [] }
    var out: Array<Any> = []
    let start = surface == noNode ? root : surface
    run = nil
    collect(start, start: start, container: view, owner: 0, into: &out)
    closeRun()
    if surface != noNode {
      view.accessibilityViewIsModal = isModal(surface)
      view.accessibilityLabel = items[surface].flatMap { roleDescriptions[roleName($0.role)] } == nil ? nil : containerLabel(surface)
    }
    if view.accessibilityCustomRotors?.isEmpty ?? true { view.accessibilityCustomRotors = rotors() }
    lists[surface] = out
    return out
  }

  private func rotors() -> Array<UIAccessibilityCustomRotor> {
    let types: Array<(UIAccessibilityCustomRotor.SystemRotorType, String)> = [
      (.heading, "HEADING"), (.headingLevel1, "H1"), (.headingLevel2, "H2"), (.headingLevel3, "H3"),
      (.headingLevel4, "H4"), (.headingLevel5, "H5"), (.headingLevel6, "H6"), (.link, "LINK"),
      (.visitedLink, "VISITED_LINK"), (.landmark, "LANDMARK"), (.list, "LIST"), (.table, "TABLE"),
      (.textField, "TEXT_FIELD"), (.image, "GRAPHIC"),
    ]
    return types.map { type, key in
      UIAccessibilityCustomRotor(systemType: type) { [weak self] predicate in
        guard let self else { return nil }
        let current = (predicate.currentItem.targetElement as? NSObject).map(self.nodeID) ?? 0
        return self.search(from: current == 0 ? self.root : current, key: key, forward: predicate.searchDirection == .next)
          .map { UIAccessibilityCustomRotorItemResult(targetElement: $0, targetRange: nil) }
      }
    }
  }

  private func search(from start: UInt32, key: String, forward: Bool) -> NSObjectProtocol? {
    let origin = (target(start) as? NSObject).map(nodeID) ?? start
    var from = start
    while true {
      let found = find(from, key, forward)
      guard found != 0 else { return nil }
      if let element = target(found) as? NSObject, nodeID(element) != origin { return element }
      from = found
    }
  }

  private func collect(
    _ id: UInt32, start: UInt32, container: AnyObject, owner: UInt32, into out: inout Array<Any>
  ) {
    guard let item = items[id] else { return }
    if item.flags & flagSurface != 0, id != start { return }
    if roleName(item.role) == "LineBreak", isEdited(id) { return }
    let owner = item.actions & actionShowContextMenu != 0 || !item.customActions.isEmpty ? id : owner
    actionOwners[id] = owner == 0 ? nil : owner
    if item.kind == Kind.embedded.rawValue {
      closeRun()
      if let view = embedded(id) {
        if view is SnFrameView { view.accessibilityLabel = item.label.isEmpty ? nil : item.label }
        embeddedIDs[ObjectIdentifier(view)] = id
        parentOf[ObjectIdentifier(view)] = container
        out.append(view)
      }
      for child in item.children { collect(child, start: start, container: container, owner: owner, into: &out) }
      return
    }
    if item.kind == Kind.text.rawValue {
      stitch(id, item, container: container, into: &out)
      return
    }
    if item.kind == Kind.none.rawValue, item.flags & flagInline != 0, labelText(item) == nil, !isPopupList(item),
      isInlineGroup(item), id == start || containerType(item) == nil || roleName(item.role) == "Abbr"
    {
      if !item.label.isEmpty, item.source != nameFromContents { out.append(element(id, in: container)) }
      for child in item.children { collect(child, start: start, container: container, owner: owner, into: &out) }
      return
    }
    closeRun()
    if item.kind == Kind.none.rawValue, ["separator", "scrollbar"].contains(roleName(item.role)) && item.children.isEmpty {
      out.append(element(id, in: container))
      return
    }
    if item.flags & flagEditable != 0 {
      out.append(element(id, in: container))
      for child in item.children { collect(child, start: start, container: container, owner: owner, into: &out) }
      closeRun()
      return
    }
    if item.kind == Kind.none.rawValue, roleName(item.role) == "math" && !item.label.isEmpty {
      out.append(element(id, in: container))
      for child in item.children { collect(child, start: start, container: container, owner: owner, into: &out) }
      closeRun()
      return
    }
    if labelText(item) != nil || isPopupList(item) {
      out.append(element(id, in: container))
      return
    }
    if let text = listItemText(item) {
      out.append(element(id, in: container))
      guard item.children.allSatisfy({ isPhrasing($0, skipping: "ListMarker") }) else {
        for child in item.children {
          if let marker = items[child], roleName(marker.role) == "ListMarker" {
            if !markerText(marker.label).isEmpty { pendingMarker = marker.label }
            continue
          }
          collect(child, start: start, container: container, owner: owner, into: &out)
        }
        closeRun()
        pendingMarker = nil
        return
      }
      for child in item.children {
        if let marker = items[child], roleName(marker.role) == "ListMarker", !markerText(marker.label).isEmpty {
          stitched[child] = collapse(marker.label + " " + text)
          out.append(element(child, in: container))
        }
      }
      return
    }
    if let kind = Kind(rawValue: item.kind), kind != .none {
      if kind == .textField || kind == .searchField || kind == .adjustable, let field = control(id) {
        field.accessibilityLabel = item.source == nameFromPlaceholder ? nil : item.label
        if kind == .searchField, !field.accessibilityTraits.contains(.searchField) {
          field.accessibilityTraits = field.accessibilityTraits.union(.searchField)
        }
        field.accessibilityHint = item.description.isEmpty ? nil : item.description
        field.accessibilityCustomActions = customActions(owner == 0 ? id : owner)
        parentOf[ObjectIdentifier(field)] = container
        out.append(field)
      } else {
        out.append(element(id, in: container))
        if kind == .textField, pickerRoles.contains(roleName(item.role)), !item.value.isEmpty {
          out.append(valueText(id, in: container))
        }
        if kind == .popupButton, item.flags & flagAriaRole != 0 {
          for child in item.children { collect(child, start: start, container: container, owner: owner, into: &out) }
          closeRun()
        }
        if kind == .menuItem || kind == .heading {
          collectInner(id, start: start, container: container, owner: owner, into: &out)
        }
        if roleName(item.role) == "treeitem" {
          for child in item.children where items[child]?.kind != Kind.text.rawValue {
            collect(child, start: start, container: container, owner: owner, into: &out)
          }
          closeRun()
        }
        if kind == .link {
          for image in descendants(id) where items[image]?.kind == Kind.image.rawValue {
            linkedImages.insert(image)
            out.append(element(image, in: container))
          }
          if isEdited(id) {
            for text in item.children where items[text]?.kind == Kind.text.rawValue {
              editedLinks.insert(text)
              out.append(element(text, in: container))
            }
          }
        }
      }
      return
    }
    if id != start, containerType(item) != nil {
      let list = listContainer(id, in: container)
      var inner: Array<Any> = []
      let isAriaTable = tableRoles.contains(roleName(item.role)) && item.flags & flagAriaRole != 0
      for child in item.children where !isAriaTable || items[child].map({ roleName($0.role) != "caption" }) ?? true {
        collect(child, start: start, container: list, owner: owner, into: &inner)
      }
      closeRun()
      guard !inner.isEmpty || liveRoles.contains(roleName(item.role)) || landmarkRoles.contains(roleName(item.role)) else {
        if ["generic", "SvgRoot"].contains(roleName(item.role)), item.source != nameFromContents {
          out.append(element(id, in: container))
        }
        return
      }
      list.elements = inner
      out.append(list)
      return
    }
    for child in item.children { collect(child, start: start, container: container, owner: owner, into: &out) }
  }

  fileprivate func roleName(_ role: UInt8) -> String {
    let name = roleNames[Int(role)]
    return docRoles[name] ?? name
  }

  private func isInlineGroup(_ item: AXItem) -> Bool {
    !["listitem", "list", "table", "grid", "dialog", "alertdialog", "group", "region", "navigation", "main", "form", "search"]
      .contains(roleName(item.role))
  }

  private func closeRun() {
    if let run, let leader = run.leader {
      stitched[leader] = collapse((pendingMarker.map { $0 + " " } ?? "") + run.parts.joined())
      members[leader] = run.ids.filter { $0 != leader }
      pendingMarker = nil
    }
    run = nil
  }

  private func stitch(_ id: UInt32, _ item: AXItem, container: AnyObject, into out: inout Array<Any>) {
    if id & pseudoBit != 0 {
      if item.label.trimmingCharacters(in: quoteMarks).isEmpty { return }
      closeRun()
      out.append(element(id, in: container))
      return
    }
    var breaker: UInt32 = 0
    var current = parents[id]
    while let node = current, let parent = items[node] {
      if parent.flags & flagStitchBreak != 0 {
        breaker = node
        break
      }
      if parent.flags & flagInline == 0 { break }
      current = parents[node]
    }
    let block = item.block
    guard block != 0 else {
      closeRun()
      run = nil
      if !item.label.isEmpty {
        if let marker = pendingMarker {
          stitched[id] = collapse(marker + " " + item.label)
          pendingMarker = nil
        }
        out.append(element(id, in: container))
      }
      return
    }
    if run == nil || run?.block != block || run?.breaker != breaker {
      closeRun()
      run = (nil, block, breaker, [], [])
    }
    run?.parts.append(item.raw)
    run?.ids.append(id)
    if run?.leader == nil, !item.label.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty {
      run?.leader = id
      out.append(element(id, in: container))
    }
  }

  fileprivate func listItemText(_ item: AXItem) -> String? {
    guard item.kind == Kind.none.rawValue, roleName(item.role) == "listitem", item.flags & flagAriaRole == 0,
      item.flags & flagListItem != 0
    else {
      return nil
    }
    if let text = childText(item, skipping: "ListMarker") { return text }
    var parts: Array<String> = []
    var block: UInt32?
    func visit(_ id: UInt32) {
      guard let child = items[id], roleName(child.role) != "ListMarker", !listRoles.contains(roleName(child.role)),
        child.actions & actionFocus == 0
      else { return }
      if child.kind == Kind.text.rawValue {
        if block != nil, block != child.block { parts.append(" ") }
        block = child.block
        parts.append(child.raw)
        return
      }
      if !child.label.isEmpty && child.source != nameFromContents {
        parts.append(" \(child.label) ")
        return
      }
      let separator = child.flags & flagInline == 0 ? " " : ""
      parts.append(separator)
      for next in child.children { visit(next) }
      parts.append(separator)
    }
    for child in item.children { visit(child) }
    let text = collapse(parts.joined())
    return text.isEmpty ? nil : text
  }

  private func collectInner(
    _ id: UInt32, start: UInt32, container: AnyObject, owner: UInt32, into out: inout Array<Any>
  ) {
    var stack = Array((items[id]?.children ?? []).reversed())
    while let next = stack.popLast() {
      guard let child = items[next] else { continue }
      if child.kind == Kind.image.rawValue {
        out.append(element(next, in: container))
      } else if child.actions & actionFocus != 0 {
        collect(next, start: start, container: container, owner: owner, into: &out)
        closeRun()
      } else {
        stack.append(contentsOf: child.children.reversed())
      }
    }
  }

  fileprivate func ownText(_ item: AXItem) -> String? {
    var parts: Array<String> = []
    var skipped = false
    var stack = Array(item.children.reversed())
    while let next = stack.popLast() {
      guard let child = items[next] else { continue }
      if child.actions & actionFocus != 0 {
        skipped = true
      } else if child.kind == Kind.text.rawValue {
        parts.append(child.raw)
      } else if child.kind == Kind.image.rawValue {
        parts.append(" \(child.label) ")
      } else {
        stack.append(contentsOf: child.children.reversed())
      }
    }
    return skipped ? collapse(parts.joined()) : nil
  }

  private func isEdited(_ id: UInt32) -> Bool {
    var current = parents[id]
    while let node = current, let item = items[node] {
      if item.flags & flagEditable != 0 { return true }
      current = parents[node]
    }
    return false
  }

  fileprivate func headingLevel(_ id: UInt32) -> UInt32? {
    var current = parents[id]
    while let node = current, let item = items[node] {
      if item.kind == Kind.heading.rawValue { return item.level }
      current = parents[node]
    }
    return nil
  }

  fileprivate func labelText(_ item: AXItem) -> String? {
    guard item.kind == Kind.none.rawValue, roleName(item.role) == "StaticText" else { return nil }
    return childText(item)
  }

  private func childText(_ item: AXItem, skipping skipped: String? = nil) -> String? {
    let ids = item.children.filter { id in items[id].map { roleName($0.role) != skipped } ?? true }
    let texts = ids.compactMap { items[$0] }
    guard !texts.isEmpty, texts.count == ids.count, texts.allSatisfy({ $0.kind == Kind.text.rawValue }) else {
      return nil
    }
    return texts.map { $0.label.trimmingCharacters(in: .whitespacesAndNewlines) }.filter { !$0.isEmpty }
      .joined(separator: " ")
  }

  private func isPhrasing(_ id: UInt32, skipping skipped: String? = nil) -> Bool {
    guard let item = items[id] else { return false }
    if roleName(item.role) == skipped || item.kind == Kind.text.rawValue { return true }
    return item.kind == Kind.none.rawValue && item.flags & flagInline != 0 && item.actions & actionFocus == 0
      && item.children.allSatisfy { isPhrasing($0) }
  }

  fileprivate func isPopupList(_ item: AXItem) -> Bool {
    item.kind == Kind.none.rawValue && roleName(item.role) == "listbox" && item.flags & flagAriaRole == 0
  }

  fileprivate func firstSelected(_ item: AXItem) -> String? {
    descendants(item).lazy.compactMap { self.items[$0] }.first { $0.selected == 2 }?.label
  }

  private func descendants(_ id: UInt32) -> Array<UInt32> {
    items[id].map(descendants) ?? []
  }

  private func descendants(_ item: AXItem) -> Array<UInt32> {
    var out: Array<UInt32> = []
    var stack = Array(item.children.reversed())
    while let next = stack.popLast() {
      out.append(next)
      stack.append(contentsOf: (items[next]?.children ?? []).reversed())
    }
    return out
  }

  fileprivate func tableGrid(_ table: UInt32) -> AXTableGrid? {
    guard let item = items[table], tableRoles.contains(roleName(item.role)) else { return nil }
    var rows: Array<UInt32> = []
    func findRows(_ id: UInt32) {
      guard let item = items[id] else { return }
      let role = roleName(item.role)
      if role == "row" { rows.append(id); return }
      if tableRoles.contains(role) || cellRoles.contains(role) { return }
      for child in item.children { findRows(child) }
    }
    for child in item.children { findRows(child) }
    var grid = AXTableGrid()
    var taken: Set<Array<Int>> = []
    for (row, id) in rows.enumerated() {
      var column = 0
      for child in items[id]?.children ?? [] {
        guard let cell = items[child], cellRoles.contains(roleName(cell.role)) else { continue }
        while taken.contains([row, column]) { column += 1 }
        let span = AXTableCell(
          id: child, role: roleName(cell.role), rows: row..<(row + max(cell.rowSpan, 1)),
          columns: column..<(column + max(cell.columnSpan, 1))
        )
        for r in span.rows { for c in span.columns { taken.insert([r, c]) } }
        grid.cells.append(span)
        grid.rows = max(grid.rows, span.rows.upperBound)
        grid.columns = max(grid.columns, span.columns.upperBound)
        column = span.columns.upperBound
      }
      grid.rows = max(grid.rows, row + 1)
    }
    return grid
  }

  private func enclosing(_ id: UInt32, roles: Set<String>) -> UInt32? {
    var current: UInt32? = id
    while let node = current {
      if let item = items[node], roles.contains(roleName(item.role)) { return node }
      current = parents[node]
    }
    return nil
  }

  fileprivate func cellRange(_ id: UInt32, rows: Bool) -> NSRange {
    guard let cell = enclosing(id, roles: cellRoles), let table = enclosing(cell, roles: tableRoles),
      let found = tableGrid(table)?.cells.first(where: { $0.id == cell })
    else { return NSRange(location: NSNotFound, length: 0) }
    let range = rows ? found.rows : found.columns
    return NSRange(location: range.lowerBound, length: range.count)
  }

  private func element(for cell: UInt32, in elements: Array<Any>) -> (any UIAccessibilityContainerDataTableCell)? {
    for element in elements {
      if let list = element as? AXList {
        if list.id == cell { return list }
        if let found = self.element(for: cell, in: list.elements) { return found }
      } else if let leaf = element as? AXElement, enclosing(leaf.id, roles: cellRoles) == cell {
        return leaf
      }
    }
    return nil
  }

  fileprivate func tableCell(table: UInt32, row: Int, column: Int, in list: AXList)
    -> (any UIAccessibilityContainerDataTableCell)?
  {
    guard let cell = tableGrid(table)?.cells.first(where: { $0.rows.contains(row) && $0.columns.contains(column) })
    else { return nil }
    return element(for: cell.id, in: list.elements)
  }

  fileprivate func tableHeaders(table: UInt32, in list: AXList, where matches: (AXTableCell) -> Bool)
    -> Array<any UIAccessibilityContainerDataTableCell>
  {
    (tableGrid(table)?.cells ?? []).filter(matches).compactMap { element(for: $0.id, in: list.elements) }
  }

  fileprivate func containerType(_ item: AXItem) -> UIAccessibilityContainerType? {
    let role = roleName(item.role)
    if listRoles.contains(role) { return .list }
    if cellRoles.contains(role), item.selected == 2 { return UIAccessibilityContainerType.none }
    if tableRoles.contains(role) { return .dataTable }
    if landmarkRoles.contains(role) { return .landmark }
    if roleDescriptions[role] != nil || (namedGroupRoles.contains(role) && !item.label.isEmpty) {
      return .semanticGroup
    }
    return nil
  }

  fileprivate func containerLabel(_ id: UInt32) -> String? {
    guard let item = items[id] else { return nil }
    let description = item.roleDescription.isEmpty ? roleDescriptions[roleName(item.role)].map(webKitString) : nil
    let role = roleName(item.role)
    let output = role == "status" && item.flags & flagAriaRole == 0 && item.label.isEmpty ? childText(item) : nil
    let heading = item.label.isEmpty && headingNamedRoles.contains(role) ? firstHeading(item) : nil
    let name = role == "tooltip" || cellRoles.contains(role) ? "" : output ?? heading ?? item.label
    let parts = [name, description ?? ""].filter { !$0.isEmpty }
    return parts.isEmpty ? nil : parts.joined(separator: ", ")
  }

  private func firstHeading(_ item: AXItem) -> String? {
    for child in item.children {
      guard let inner = items[child] else { continue }
      if roleName(inner.role) == "heading", !inner.label.isEmpty { return inner.label }
      if let found = firstHeading(inner) { return found }
    }
    return nil
  }

  private func listContainer(_ id: UInt32, in container: AnyObject) -> AXList {
    if let existing = listContainers[id], existing.accessibilityContainer as AnyObject? === container {
      return existing
    }
    let made = AXList(id: id, model: self, container: container)
    listContainers[id] = made
    return made
  }

  fileprivate func customActions(_ id: UInt32) -> Array<UIAccessibilityCustomAction>? {
    guard let item = items[id] else { return nil }
    var out: Array<UIAccessibilityCustomAction> = []
    if item.actions & actionShowContextMenu != 0 {
      out.append(
        UIAccessibilityCustomAction(name: showMenuName) { [weak self] _ in
          self?.perform(id, "showContextMenu") ?? false
        })
    }
    for action in item.customActions {
      out.append(
        UIAccessibilityCustomAction(name: action.name) { [weak self] _ in
          self?.perform(id, "customAction", String(action.id)) ?? false
        })
    }
    return out.isEmpty ? nil : out
  }

  private func isModal(_ surface: UInt32) -> Bool {
    guard let item = items[surface] else { return false }
    return item.flags & flagModal != 0 || item.children.contains { (items[$0]?.flags ?? 0) & flagModal != 0 }
  }

  private func valueText(_ id: UInt32, in container: AnyObject) -> AXValueText {
    if let existing = valueTexts[id], existing.accessibilityContainer as AnyObject? === container { return existing }
    let made = AXValueText(id: id, model: self, container: container)
    valueTexts[id] = made
    return made
  }

  private func element(_ id: UInt32, in container: AnyObject) -> AXElement {
    if let existing = elements[id], existing.accessibilityContainer as AnyObject? === container { return existing }
    let made = AXElement(id: id, model: self, container: container)
    elements[id] = made
    return made
  }

  private func target(_ id: UInt32) -> Any? {
    var current: UInt32? = id
    while let node = current, items[node] != nil {
      if let item = items[node], item.kind != 0 {
        if item.kind == Kind.textField.rawValue || item.kind == Kind.searchField.rawValue, let field = control(node) {
          return field
        }
        if item.kind == Kind.embedded.rawValue, let view = embedded(node) { return view }
        return elements[node]
      }
      current = parents[node]
    }
    return nil
  }

  private func surface(of id: UInt32) -> UInt32 {
    var current: UInt32? = id
    while let node = current, let item = items[node] {
      if item.flags & flagSurface != 0 { return node }
      current = parents[node]
    }
    return noNode
  }

  func frame(_ id: UInt32) -> CGRect {
    guard let bounds = items[id]?.bounds else { return .zero }
    var offset = CGPoint.zero
    var current: UInt32? = id
    while let node = current, let item = items[node] {
      offset.x += item.translate.x
      offset.y += item.translate.y
      if item.flags & flagSurface != 0 { break }
      current = parents[node]
    }
    return bounds.offsetBy(dx: offset.x, dy: offset.y)
  }

  fileprivate func screenFrame(_ id: UInt32) -> CGRect {
    catchUp()
    guard let view = container(surface(of: id)) else { return .zero }
    guard let screen = view.window?.windowScene?.screen else { return .zero }
    return view.convert(frame(id), to: screen.coordinateSpace)
  }

  fileprivate func reveal(_ id: UInt32) {
    let surface = surface(of: id)
    guard let view = container(surface) else { return }
    let rect = frame(id)
    if !view.bounds.contains(CGPoint(x: rect.midX, y: rect.midY)) { _ = perform(id, "scrollIntoView") }
  }

  fileprivate func perform(_ id: UInt32, _ action: String, _ value: String = "") -> Bool {
    engine()?.action(id, name: action, value: value) ?? false
  }

  fileprivate func scroll(from id: UInt32, _ direction: UIAccessibilityScrollDirection) -> Bool {
    let (action, bit): (String, UInt32) =
      switch direction {
      case .up: ("scrollUp", actionScrollUp)
      case .down: ("scrollDown", actionScrollDown)
      case .left: ("scrollLeft", 1 << 12)
      case .right: ("scrollRight", 1 << 13)
      default: ("", 0)
      }
    var current: UInt32? = id
    while let node = current, let item = items[node] {
      if item.actions & bit != 0, let scroll = item.scroll, perform(node, action) {
        let page = max(1, (frame(node).height).rounded())
        let index = Int((scroll[1] / page).rounded()) + (direction == .down ? 2 : direction == .up ? 0 : 1)
        let total = Int(((scroll[3] + page) / page).rounded(.up))
        UIAccessibility.post(notification: .pageScrolled, argument: "\(max(1, index)) / \(max(1, total))")
        return true
      }
      current = parents[node]
    }
    return false
  }

  private func nodeID(_ object: NSObject) -> UInt32 {
    if let element = object as? AXElement { return element.id }
    if let field = object as? any TextControl { return field.nodeID }
    if let view = object as? UIView, let found = embeddedIDs[ObjectIdentifier(view)] { return found }
    return 0
  }

  private func containerOf(_ entry: AnyObject) -> AnyObject? {
    if let element = entry as? UIAccessibilityElement { return element.accessibilityContainer as AnyObject? }
    return parentOf[ObjectIdentifier(entry)]
  }

  private func children(of container: AnyObject) -> Array<AnyObject> {
    if let list = container as? AXList { return list.elements.map { $0 as AnyObject } }
    if let view = container as? UIView { return (view.accessibilityElements ?? []).map { $0 as AnyObject } }
    return []
  }

  private func edge(_ entry: AnyObject, first: Bool) -> AnyObject? {
    guard let list = entry as? AXList else { return entry }
    let inner = list.elements.map { $0 as AnyObject }
    for element in first ? inner : inner.reversed() {
      if let found = edge(element, first: first) { return found }
    }
    return nil
  }

  private func step(from entry: AnyObject, forward: Bool) -> AnyObject? {
    var current = entry
    while let container = containerOf(current) {
      let siblings = children(of: container)
      guard let index = siblings.firstIndex(where: { $0 === current }) else { return nil }
      let rest = forward ? Array(siblings[(index + 1)...]) : Array(siblings[..<index].reversed())
      for sibling in rest {
        if let found = edge(sibling, first: forward) { return found }
      }
      if container is UIView { return nil }
      current = container
    }
    return nil
  }

  private func walk(_ entries: Array<AnyObject>, forward: Bool) -> Array<UInt32> {
    var out: Array<UInt32> = []
    let ordered = forward ? entries : entries.reversed()
    var current = ordered.lazy.compactMap { self.edge($0, first: forward) }.first
    while let entry = current, out.count <= 4096 {
      if let object = entry as? NSObject { out.append(nodeID(object)) }
      current = step(from: entry, forward: forward)
    }
    return out
  }

  private func leaves(_ entries: Array<Any>) -> Array<Any> {
    var out: Array<Any> = []
    for entry in entries {
      if let list = entry as? AXList { out.append(contentsOf: leaves(list.elements)) } else { out.append(entry) }
    }
    return out
  }

  private func dataTables(_ entries: Array<Any>) -> Array<AXList> {
    entries.flatMap { entry -> Array<AXList> in
      guard let list = entry as? AXList else { return [] }
      return (list.accessibilityContainerType == .dataTable ? [list] : []) + dataTables(list.elements)
    }
  }

  private func tableJSON(_ table: AXList) -> Dictionary<String, Any> {
    let rows = table.accessibilityRowCount()
    let columns = table.accessibilityColumnCount()
    func label(_ cell: (any UIAccessibilityContainerDataTableCell)?) -> String {
      (cell as? NSObject)?.accessibilityLabel ?? ""
    }
    func range(_ value: NSRange) -> Array<Int> { value.location == NSNotFound ? [] : [value.location, value.length] }
    let grid = (0..<rows).map { row in
      (0..<columns).map { column in label(table.accessibilityDataTableCellElement(forRow: row, column: column)) }
    }
    var cells: Array<Dictionary<String, Any>> = []
    for row in grid.indices {
      for column in grid[row].indices {
        guard let cell = table.accessibilityDataTableCellElement(forRow: row, column: column),
          !cells.contains(where: { ($0["object"] as AnyObject?) === (cell as AnyObject) })
        else { continue }
        cells.append([
          "object": cell as AnyObject, "label": label(cell), "rows": range(cell.accessibilityRowRange()),
          "columns": range(cell.accessibilityColumnRange()),
        ])
      }
    }
    return [
      "label": table.accessibilityLabel ?? "", "rows": rows, "columns": columns, "grid": grid,
      "cells": cells.map { $0.filter { $0.key != "object" } },
      "rowHeaders": (0..<rows).map { (table.accessibilityHeaderElements(forRow: $0) ?? []).map(label) },
      "columnHeaders": (0..<columns).map { (table.accessibilityHeaderElements(forColumn: $0) ?? []).map(label) },
    ]
  }

  func readerJSON() -> String {
    isForced = true
    activate()
    var containers: Array<Dictionary<String, Any>> = []
    for surface in [noNode] + surfaces.sorted() where container(surface) != nil {
      let top = list(surface)
      let entries: Array<Dictionary<String, Any>> = leaves(top).compactMap { entry in
        guard let object = entry as? NSObject else { return nil }
        let id = (object as? AXValueText)?.id ?? nodeID(object)
        let kind = object is AXValueText ? .text : Kind(rawValue: items[id]?.kind ?? 0) ?? .none
        let traits = object.accessibilityTraits
        var out: Dictionary<String, Any> = [
          "id": id, "kind": kind.name, "label": object.accessibilityLabel ?? "",
        ]
        if object is AXValueText { out["extra"] = true }
        if object is AXElement, stitched[id] != nil {
          out["stitched"] = true
          if let joined = members[id], !joined.isEmpty { out["members"] = joined }
        }
        var frame = object.accessibilityFrame
        if let view = object as? UIView, let screen = view.window?.windowScene?.screen {
          frame = view.convert(view.bounds, to: screen.coordinateSpace)
        }
        out["frame"] = [frame.minX, frame.minY, frame.width, frame.height]
        if let type = (object as? UITextField)?.textContentType ?? (object as? UITextView)?.textContentType {
          out["contentType"] = type.rawValue
        }
        if let value = object.accessibilityValue, !value.isEmpty { out["value"] = value }
        if traits.contains(.toggleButton) {
          out["checked"] = ["0": "false", "1": "true", "2": "mixed"][object.accessibilityValue ?? "0"] ?? "false"
        }
        if traits.contains(.selected) { out["selected"] = true }
        if traits.contains(.notEnabled) { out["disabled"] = true }
        switch object.accessibilityExpandedStatus {
        case .expanded: out["expanded"] = true
        case .collapsed: out["expanded"] = false
        default: break
        }
        if let field = object as? UIControl, !field.isEnabled { out["disabled"] = true }
        if let list = containerOf(object) as? AXList, list.accessibilityContainerType == .list { out["list"] = list.id }
        let actions = (object.accessibilityCustomActions ?? []).map(\.name)
        if !actions.isEmpty { out["actions"] = actions }
        return out
      }
      let objects = top.map { $0 as AnyObject }
      containers.append([
        "surface": surface == noNode ? 0 : surface, "elements": entries,
        "next": walk(objects, forward: true), "previous": walk(objects, forward: false),
        "tables": dataTables(top).map(tableJSON),
      ])
    }
    let title = items[root]?.label ?? ""
    let data =
      (try? JSONSerialization.data(withJSONObject: [
        "active": isActive, "title": title, "trimsText": true, "containers": containers,
      ]))
      ?? Data()
    return String(decoding: data, as: UTF8.self)
  }
}

private let quoteMarks = CharacterSet(charactersIn: "\u{201C}\u{201D}\u{2018}\u{2019}\u{201E}\u{00AB}\u{00BB}\"'").union(.whitespacesAndNewlines)

private func collapse(_ text: String) -> String {
  text.split(whereSeparator: { $0.isWhitespace }).joined(separator: " ")
}

private func markerText(_ label: String) -> String {
  let trimmed = label.trimmingCharacters(in: .whitespacesAndNewlines)
  return trimmed.count > 1 && trimmed.hasSuffix(".") ? String(trimmed.dropLast()) : trimmed
}
